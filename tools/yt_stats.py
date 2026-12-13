"""Публичная статистика роликов канала: просмотры/лайки/комментарии по каждому ролику из log.txt.
Пробует YouTube Data API (ключ YT_API_KEY, если появится), иначе читает публичную страницу ролика.
Пишет stats/yt_stats.csv."""
import csv, json, os, re, sys, time, urllib.request, urllib.parse

rows, cur = [], None
for line in open("log.txt", encoding="utf-8"):
    m = re.match(r"\[(.+?)\] Собираю (рекламный )?ролик: (\S+) \((.*)\)", line)
    if m:
        cur = {"time_utc": m[1], "kind": "ad" if m[2] else "video", "id": m[3], "title": m[4]}
        continue
    m = re.match(r"\[(.+?)\] Загружен на YouTube: https://youtube.com/shorts/([\w-]+)", line)
    if m:
        r = dict(cur) if cur and cur["time_utc"][:13] == m[1][:13] else {"time_utc": m[1], "kind": "series", "id": "", "title": ""}
        r["yt"] = m[2]
        rows.append(r)
        cur = None
print("роликов в логе:", len(rows))

UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36",
      "Accept-Language": "ru-RU,ru;q=0.9"}
def get(url):
    return urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=30).read().decode("utf-8", "replace")

stats = {}
key = os.environ.get("YT_API_KEY")
if key:
    try:
        ids = [r["yt"] for r in rows]
        for i in range(0, len(ids), 50):
            q = urllib.parse.urlencode({"part": "statistics,contentDetails,snippet", "id": ",".join(ids[i:i+50]), "key": key})
            d = json.loads(get("https://www.googleapis.com/youtube/v3/videos?" + q))
            for it in d.get("items", []):
                s = it["statistics"]
                stats[it["id"]] = {"views": s.get("viewCount"), "likes": s.get("likeCount"), "comments": s.get("commentCount"),
                                   "duration": it["contentDetails"]["duration"], "yt_title": it["snippet"]["title"]}
        print("API: получено", len(stats))
    except Exception as e:
        print("API недоступен:", str(e)[:300])

for r in rows:
    if r["yt"] in stats:
        continue
    try:
        h = get("https://www.youtube.com/watch?v=" + r["yt"])
        v = re.search(r'"viewCount":"(\d+)"', h)
        t = re.search(r'<meta name="title" content="([^"]*)"', h)
        l = re.search(r'"likeCount":"?(\d+)', h) or re.search(r'ещё (\d[\d\s]*) пользовател', h)
        d = re.search(r'"lengthSeconds":"(\d+)"', h)
        ps = re.search(r'"playabilityStatus":\{"status":"(\w+)"(?:,"reason":"([^"]*)")?', h)
        pub = re.search(r'"publishDate":"([^"]+)"', h)
        stats[r["yt"]] = {"views": v and v[1], "likes": l and l[1], "duration": d and d[1], "yt_title": t and t[1],
                          "status": ps and (ps[1] + (" " + ps[2] if ps[2] else "")), "published": pub and pub[1]}
        if not v:
            print("нет viewCount", r["yt"], len(h), ps and ps[0][:200])
    except Exception as e:
        print("ошибка", r["yt"], e)
    time.sleep(0.7)

os.makedirs("stats", exist_ok=True)
with open("stats/yt_stats.csv", "w", newline="", encoding="utf-8") as f:
    w = csv.writer(f)
    w.writerow(["time_utc", "kind", "id", "yt", "views", "likes", "comments", "duration", "status", "published", "title", "yt_title"])
    for r in rows:
        s = stats.get(r["yt"], {})
        w.writerow([r["time_utc"], r["kind"], r["id"], r["yt"], s.get("views"), s.get("likes"), s.get("comments"),
                    s.get("duration"), s.get("status"), s.get("published"), r["title"], s.get("yt_title")])
print(open("stats/yt_stats.csv", encoding="utf-8").read())
