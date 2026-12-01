"""Озвучка длинного мультфильма (cartoon/lines.json) голосом Gemini Enceladus.

Реплики собираются в группы по целым битам (до ~1200 символов): одна группа = один запрос,
потом дорожка режется на реплики по паузам. Готовые группы лежат в voice/ (ветка cartoon-voice)
и повторно не запрашиваются, поэтому при ошибке лимита workflow можно просто перезапустить.
Результат: voice/<id>.wav (24 кГц, моно) и voice/voice.json {id: {"dur": сек}}.
"""
import base64, hashlib, json, os, shutil, subprocess, sys, time, wave
import numpy as np
import requests

KEY = os.environ.get("GEMINI_API_KEY", "")
VOICE = os.environ.get("GEMINI_VOICE", "Enceladus")
TEMPO = os.environ.get("CARTOON_TEMPO", "1.1")
MODELS = ["gemini-3.8-flash-tts", "gemini-2.5-flash-preview-tts"]
OUT = "voice"
SR = 24000
MAXC = int(os.environ.get("CARTOON_GROUP", "1200"))
FFMPEG = shutil.which("ffmpeg")
if not FFMPEG:
    import imageio_ffmpeg
    FFMPEG = imageio_ffmpeg.get_ffmpeg_exe()


def groups(lines):
    beats, order = {}, []
    for l in lines:
        if l["beat"] not in beats:
            beats[l["beat"]] = []
            order.append(l["beat"])
        beats[l["beat"]].append(l)
    out, cur = [], []
    for b in order:
        n = sum(len(x["text"]) for x in cur)
        if cur and n + sum(len(x["text"]) for x in beats[b]) > MAXC:
            out.append(cur)
            cur = []
        cur += beats[b]
    if cur:
        out.append(cur)
    return out


def gemini(text):
    body = {"contents": [{"parts": [{"text": text}]}],
            "generationConfig": {"responseModalities": ["AUDIO"], "speechConfig": {
                "voiceConfig": {"prebuiltVoiceConfig": {"voiceName": VOICE}}}}}
    for model in MODELS:
        for attempt in range(4):
            try:
                r = requests.post("https://generativelanguage.googleapis.com/v1beta/models/%s:generateContent" % model,
                                  params={"key": KEY}, json=body, timeout=300)
                if r.status_code == 200:
                    return base64.b64decode(r.json()["candidates"][0]["content"]["parts"][0]["inlineData"]["data"]), model
                print("  %s: %s %s" % (model, r.status_code, r.text[:160]))
                if r.status_code not in (429, 500, 503):
                    break
            except Exception as e:
                print("  %s: %s" % (model, e))
            time.sleep(30 * (attempt + 1))
    return None, None


def split_by_pauses(a, sr, lens):
    n = len(lens)
    if n == 1:
        return [a]
    hop = int(0.02 * sr)
    rms = np.sqrt(np.convolve(a ** 2, np.ones(hop) / hop, mode="same")[::hop])
    loud = np.percentile(rms, 80) if len(rms) else 0
    quiet = rms < max(0.004, loud * 0.12)
    runs, i = [], 0
    while i < len(quiet):
        if quiet[i]:
            j = i
            while j < len(quiet) and quiet[j]:
                j += 1
            if (j - i) * 0.02 >= 0.12:
                runs.append(((i + j) / 2 * 0.02, (j - i) * 0.02))
            i = j
        else:
            i += 1
    total = len(a) / sr
    exp = list(np.cumsum(lens)[:-1] / sum(lens) * total)
    m = len(runs)
    NEG = -1e9
    best = [[NEG] * m for _ in range(n - 1)]
    back = [[-1] * m for _ in range(n - 1)]

    def sc(k, r):
        pos, ln = runs[r]
        dev = abs(pos - exp[k])
        return NEG if dev > total * 0.15 else min(ln, 1.0) * 1.5 - dev * 0.3
    for r in range(m):
        best[0][r] = sc(0, r)
    for k in range(1, n - 1):
        for r in range(m):
            s = sc(k, r)
            if s <= NEG / 2:
                continue
            for q in range(r):
                if best[k - 1][q] > NEG / 2 and runs[r][0] - runs[q][0] > 0.4 and best[k - 1][q] + s > best[k][r]:
                    best[k][r], back[k][r] = best[k - 1][q] + s, q
    if not m or max(best[n - 2]) <= NEG / 2:
        return None
    r = int(np.argmax(best[n - 2]))
    cuts = []
    for k in range(n - 2, -1, -1):
        cuts.append(runs[r][0])
        r = back[k][r]
    bounds = [0.0] + cuts[::-1] + [total]
    return [a[int(bounds[k] * sr): int(bounds[k + 1] * sr)] for k in range(n)]


def save(path, a):
    pcm = (np.clip(a, -1, 1) * 32767).astype(np.int16)
    with wave.open(path, "wb") as wf:
        wf.setnchannels(1); wf.setsampwidth(2); wf.setframerate(SR); wf.writeframes(pcm.tobytes())


def main():
    lines = json.load(open("cartoon/lines.json", encoding="utf-8"))
    os.makedirs(OUT, exist_ok=True)
    meta_p = os.path.join(OUT, "voice.json")
    meta = json.load(open(meta_p)) if os.path.exists(meta_p) else {}
    done_p = os.path.join(OUT, "groups.json")
    done = json.load(open(done_p)) if os.path.exists(done_p) else {}
    gs = groups(lines)
    print("Групп: %d, символов: %d" % (len(gs), sum(len(l["text"]) for l in lines)))
    failed = 0
    for gi, grp in enumerate(gs):
        h = hashlib.sha1((VOICE + TEMPO + "\n".join(l["id"] + l["text"] for l in grp)).encode()).hexdigest()[:12]
        if done.get(h) and all(os.path.exists(os.path.join(OUT, l["id"] + ".wav")) for l in grp):
            print("Группа %d (%s…): уже есть" % (gi, grp[0]["id"]))
            continue
        text = "\n\n".join(l["text"] for l in grp)
        print("Группа %d: %d реплик, %d символов" % (gi, len(grp), len(text)))
        rawp = os.path.join(OUT, "raw", h + ".pcm")
        if os.path.exists(rawp):
            pcm, model = open(rawp, "rb").read(), "кэш"
        else:
            pcm, model = gemini(text)
            if pcm:
                os.makedirs(os.path.dirname(rawp), exist_ok=True)
                open(rawp, "wb").write(pcm)
        if not pcm:
            print("  не получилось, пропускаю (перезапусти позже)")
            failed += 1
            continue
        raw = "/tmp/g.wav"
        with wave.open(raw, "wb") as wf:
            wf.setnchannels(1); wf.setsampwidth(2); wf.setframerate(SR); wf.writeframes(pcm)
        subprocess.run([FFMPEG, "-loglevel", "error", "-y", "-i", raw, "-af", "atempo=%s,highpass=f=60" % TEMPO,
                        "-ar", str(SR), "-ac", "1", "/tmp/gf.wav"], check=True)
        with wave.open("/tmp/gf.wav", "rb") as wf:
            a = np.frombuffer(wf.readframes(wf.getnframes()), dtype=np.int16).astype(np.float32) / 32768
        parts = split_by_pauses(a, SR, [len(l["text"]) for l in grp])
        if not parts:
            print("  не нашёл паузы, пропускаю группу")
            failed += 1
            continue
        rates = []
        for l, p in zip(grp, parts):
            nz = np.where(np.abs(p) > 0.012)[0]
            if len(nz):
                p = p[max(0, nz[0] - 480): nz[-1] + 2400]
            save(os.path.join(OUT, l["id"] + ".wav"), p)
            meta[l["id"]] = {"dur": round(len(p) / SR, 3)}
            rates.append(len(l["text"]) / max(0.1, len(p) / SR))
        med = float(np.median(rates))
        odd = [l["id"] for l, r in zip(grp, rates) if r < med * 0.55 or r > med * 1.8]
        print("  %s: %.1f с, %.1f симв/с%s" % (model, len(a) / SR, med, (", подозрительно: " + " ".join(odd)) if odd else ""))
        done[h] = {"model": model, "odd": odd}
        json.dump(meta, open(meta_p, "w"), ensure_ascii=False, indent=1)
        json.dump(done, open(done_p, "w"), ensure_ascii=False, indent=1)
        time.sleep(25)
    print("Готово, не вышло групп: %d" % failed)


if __name__ == "__main__":
    main()
