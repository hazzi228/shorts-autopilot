"""Присылает рекламный ролик Playerok и его текст (заголовок, описание, хэштеги) админам бота @PortfolioHazzer_bot.

Админы те же, что у бота: OWNER_ID в portfolio-bot/wrangler.toml (Telegram ID через запятую).
Токен бота берётся из секрета PORTFOLIO_BOT_TOKEN. Ошибка отправки не ломает выкладку ролика.
"""
import os, re, html

S = os.path.dirname(os.path.abspath(__file__))


def admin_ids():
    with open(os.path.join(S, "portfolio-bot", "wrangler.toml"), encoding="utf-8") as f:
        m = re.search(r'^\s*OWNER_ID\s*=\s*"([^"]*)"', f.read(), re.M)
    return [int(x) for x in re.findall(r"\d+", m.group(1))] if m else []


def ad_text(sc):
    tags = " ".join("#" + re.sub(r"\s+", "", t) for t in sc.get("tags", []))
    parts = ["Заголовок:", sc["yt_title"], "", "Описание:", sc["description"].strip()]
    if tags:
        parts += ["", "Теги YouTube:", tags]
    return "\n".join(parts)


def send_ad(path, sc, log, video_id=None, err=None, head=None):
    import requests
    token = os.environ.get("PORTFOLIO_BOT_TOKEN", "").strip()
    if not token:
        log("Реклама в бота не отправлена: нет секрета PORTFOLIO_BOT_TOKEN")
        return 0
    api = "https://api.telegram.org/bot%s/" % token
    if head:
        pass
    elif video_id:
        head = "🎮 Вышла реклама Playerok: https://youtube.com/shorts/" + video_id
    else:
        head = "⚠️ Реклама Playerok не загрузилась на YouTube (%s). Можно выложить вручную." % (err or "ошибка")[:200]
    text = ad_text(sc)
    if len(text) < 3900:
        msg = {"text": "Текст к ролику (нажми, чтобы скопировать):\n\n<pre>%s</pre>" % html.escape(text), "parse_mode": "HTML"}
    else:
        msg = {"text": "Текст к ролику:\n\n" + text[:4000]}
    sent = 0
    for chat in admin_ids():
        try:
            with open(path, "rb") as f:
                r = requests.post(api + "sendVideo", timeout=300,
                                  data={"chat_id": chat, "caption": head[:1000], "supports_streaming": "true"},
                                  files={"video": (sc["id"] + ".mp4", f, "video/mp4")})
            if not r.json().get("ok"):
                raise RuntimeError(r.text[:200])
            r = requests.post(api + "sendMessage", timeout=60, data=dict(msg, chat_id=chat))
            if not r.json().get("ok"):
                raise RuntimeError(r.text[:200])
            sent += 1
        except Exception as e:
            log("Не удалось отправить рекламу в бота админу %s: %s" % (chat, str(e)[:200]))
    if sent:
        log("Реклама отправлена в бота админам: %d" % sent)
    return sent
