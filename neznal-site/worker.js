// Сайт Neznal (neznal.<имя>.workers.dev) для проверки TikTok: полноценный сайт канала «Не знал? | IT-факты».
// TikTok требует: имя приложения = заголовок сайта, одна и та же иконка в приложении, на сайте и во вкладке (фавикон),
// политика и условия на том же домене. Иконка: public/icon.jpg (её же загружать в приложение на developers.tiktok.com).
// Выкладывает .github/workflows/neznal-site.yml.
const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const YT = "https://www.youtube.com/channel/UC0CHfaa8i4Zol2eXAHFpGRQ";
const IG = "https://www.instagram.com/neznal.fact/";
const TT = "https://www.tiktok.com/@neznal.fact";
const TG = "https://t.me/PortfolioHazzer_bot";
const SITE = "https://hazzerdev.ru";

const NAV = [["/", "Home"], ["/videos", "Videos"], ["/about", "About"], ["/contact", "Contact"], ["/privacy", "Privacy"], ["/terms", "Terms"]];

// Свежие выпуски (реальные ролики канала).
const EPISODES = [
  ["Why the Google homepage is always so empty", "Почему главная страница Google всегда пустая", "uMSJW1NVJqQ"],
  ["The secret of the clouds in Mario nobody noticed", "Секрет облаков в Марио, который никто не замечал", "9xAviqjnlII"],
  ["What the Apple Command key symbol really means", "Что на самом деле значит значок Command у Apple", "lN8Vn2U3lfw"],
  ["The first phone photo was taken for one baby", "Первое фото с телефона сделали ради одного младенца", "6Pbz_tVBYpU"],
  ["The Game Boy that survived a bomb", "Game Boy, который пережил бомбу", "Md0pCZKMDb0"],
  ["JavaScript was written in 10 days", "JavaScript написали за 10 дней", "A3iUw3WhHPA"],
];

const CSS = `*{box-sizing:border-box}body{margin:0;font:16px/1.6 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#e9e9f2;background:#0d0b1f}
a{color:#9d8cff}nav{display:flex;gap:18px;flex-wrap:wrap}header{position:sticky;top:0;background:rgba(13,11,31,.92);backdrop-filter:blur(8px);border-bottom:1px solid #26224a;z-index:2}
.wrap{max-width:980px;margin:0 auto;padding:0 20px}.bar{display:flex;align-items:center;gap:18px;flex-wrap:wrap;padding:12px 0}
.brand{display:flex;align-items:center;gap:10px;font-weight:800;font-size:20px;color:#fff;text-decoration:none;margin-right:auto}
.brand img{width:36px;height:36px;border-radius:9px}nav a{color:#c9c6e8;text-decoration:none;font-size:15px}nav a.on,nav a:hover{color:#fff}
.hero{display:flex;gap:36px;align-items:center;padding:56px 0 40px;flex-wrap:wrap}.hero img{width:200px;height:200px;border-radius:40px;box-shadow:0 10px 50px rgba(120,90,255,.35)}
.hero div{flex:1;min-width:280px}h1{font-size:40px;line-height:1.15;margin:0 0 14px;color:#fff}h2{font-size:26px;margin:44px 0 14px;color:#fff}h3{margin:0 0 6px;color:#fff}
.lead{font-size:19px;color:#c9c6e8}.btns{display:flex;gap:12px;flex-wrap:wrap;margin-top:22px}
.btn{display:inline-block;padding:11px 20px;border-radius:12px;background:#6c4dff;color:#fff;text-decoration:none;font-weight:600}.btn.alt{background:#1d1940;border:1px solid #3a3470}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:16px}.card{background:#15122d;border:1px solid #26224a;border-radius:16px;padding:20px}
.card p{margin:0;color:#c9c6e8}.ep a{color:#fff;text-decoration:none;font-weight:600}.ep small{display:block;color:#8f8ab8;margin-top:4px}
.stats{display:flex;gap:16px;flex-wrap:wrap}.stats .card{flex:1;min-width:160px;text-align:center}.stats b{display:block;font-size:30px;color:#fff}
main{padding-bottom:40px}footer{border-top:1px solid #26224a;color:#8f8ab8;font-size:14px;padding:24px 0 40px}footer a{color:#b3a8ff;margin-right:14px}
.doc{max-width:760px}.doc h2{font-size:21px;margin-top:30px}`;

function page(path, title, body) {
  const nav = NAV.map(([h, t]) => `<a href="${h}"${h === (path || "/") ? ' class="on"' : ""}>${t}</a>`).join("");
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)}</title>
<meta name="description" content="Neznal – short videos about surprising facts from the history of technology, games and the internet.">
<link rel="icon" href="/favicon.ico" sizes="any"><link rel="icon" type="image/png" href="/icon-512.png">
<link rel="apple-touch-icon" href="/apple-touch-icon.png"><meta property="og:image" content="/icon-512.png"><meta property="og:title" content="Neznal">
<style>${CSS}</style></head><body>
<header><div class="wrap bar"><a class="brand" href="/"><img src="/icon.jpg" alt="Neznal">Neznal</a><nav>${nav}</nav></div></header>
<main class="wrap">${body}</main>
<footer><div class="wrap"><p><a href="/about">About</a><a href="/contact">Contact</a><a href="/privacy">Privacy Policy</a><a href="/terms">Terms of Service</a></p>
<p>© 2026 Neznal · «Не знал? | IT-факты». Short videos about technology history.</p></div></footer></body></html>`,
    { headers: { "content-type": "text/html; charset=utf-8" } });
}

const episodes = (n) => `<div class="grid">${EPISODES.slice(0, n).map(([en, ru, id]) => `
<div class="card ep"><a href="https://youtube.com/shorts/${id}" target="_blank" rel="noopener">${esc(en)}</a><small>${esc(ru)}</small></div>`).join("")}</div>`;

const platforms = `<div class="grid">
<div class="card"><h3>YouTube Shorts</h3><p>New episodes every day.</p><p><a href="${YT}">Open channel →</a></p></div>
<div class="card"><h3>TikTok</h3><p>The same stories in TikTok format.</p><p><a href="${TT}">@neznal.fact →</a></p></div>
<div class="card"><h3>Instagram Reels</h3><p>Short facts in your feed.</p><p><a href="${IG}">@neznal.fact →</a></p></div></div>`;

const CONTACT_BLOCK = `<p>Telegram: <a href="${TG}">@PortfolioHazzer_bot</a><br>Website of the author: <a href="${SITE}">hazzerdev.ru</a></p>`;

const PAGES = {
  "": ["Neznal", `
<section class="hero"><img src="/icon.jpg" alt="Neznal icon"><div>
<h1>Neznal – things you didn't know about technology</h1>
<p class="lead">«Не знал? | IT-факты» is a channel of short animated videos about surprising facts from the history of
computers, smartphones, video games and the internet. Each episode is 30–60 seconds: a question at the start,
the answer at the end.</p>
<div class="btns"><a class="btn" href="${YT}">Watch on YouTube</a><a class="btn alt" href="${TT}">TikTok</a><a class="btn alt" href="${IG}">Instagram</a></div></div></section>
<div class="stats"><div class="card"><b>3–4</b>new videos a day</div><div class="card"><b>100+</b>episodes published</div><div class="card"><b>3</b>platforms</div></div>
<h2>Latest episodes</h2>${episodes(6)}
<p><a href="/videos">All videos →</a></p>
<h2>Where to watch</h2>${platforms}
<h2>How it is made</h2>
<div class="grid"><div class="card"><h3>1. Research</h3><p>Every episode starts from a real, verifiable fact from tech history.</p></div>
<div class="card"><h3>2. Animation</h3><p>Stories are drawn as short cartoon scenes with a hero, voice-over and subtitles.</p></div>
<div class="card"><h3>3. Publishing</h3><p>Finished videos are uploaded to our own YouTube, Instagram and TikTok accounts through the official APIs.</p></div></div>`],

  "/videos": ["Neznal – Videos", `
<h1 style="margin-top:40px">Videos</h1><p class="lead">Recent episodes of «Не знал? | IT-факты». New videos come out every day at 11:00, 14:00, 17:00 and 20:00 Moscow time.</p>
${episodes(EPISODES.length)}
<h2>Series</h2><div class="grid">
<div class="card"><h3>«Internet switched off for a year»</h3><p>A cartoon mini-series in 7 parts about a world that suddenly lost the internet.</p></div>
<div class="card"><h3>IT facts</h3><p>Stand-alone episodes about gadgets, games, programming languages and famous companies.</p></div></div>
<h2>Subscribe</h2>${platforms}`],

  "/about": ["Neznal – About", `<div class="doc">
<h1 style="margin-top:40px">About Neznal</h1>
<p class="lead">Neznal («Не знал?» – Russian for "Didn't know?") is an independent educational video project about technology history.</p>
<p>We make short vertical videos that explain one surprising fact at a time: why a famous logo looks the way it does,
how the first camera phone appeared, what hides inside classic video games. The goal is to make the history of
technology easy and fun to learn in under a minute.</p>
<h2>The team</h2><p>The project is created and run by an independent developer, Hazzer (<a href="${SITE}">hazzerdev.ru</a>),
who writes the stories and builds the animation and publishing tools.</p>
<h2>Our publishing tool</h2>
<p>To publish the same episode on several platforms we use our own tool, also called Neznal. It uploads finished videos
only to our own accounts. For TikTok it uses the official TikTok Content Posting API: it sends each video to the
@neznal.fact account and does not access any other TikTok accounts or any viewer data.
See the <a href="/privacy">Privacy Policy</a> and <a href="/terms">Terms of Service</a>.</p>
<h2>Contact</h2>${CONTACT_BLOCK}</div>`],

  "/contact": ["Neznal – Contact", `<div class="doc">
<h1 style="margin-top:40px">Contact</h1>
<p class="lead">Questions, corrections, collaboration or data requests – write to us.</p>
${CONTACT_BLOCK}
<p>Social accounts: <a href="${YT}">YouTube</a> · <a href="${TT}">TikTok @neznal.fact</a> · <a href="${IG}">Instagram @neznal.fact</a></p>
<p>We usually reply within 1–2 days.</p></div>`],

  "/privacy": ["Neznal – Privacy Policy", `<div class="doc">
<h1 style="margin-top:40px">Privacy Policy</h1>
<p>Last updated: December 10, 2026.</p>
<p>This policy describes how Neznal ("we", "the app") handles data. The website and the app are operated by the
owner of the channel «Не знал? | IT-факты» for publishing their own videos.</p>
<h2>Website visitors</h2><p>This website does not use cookies, analytics or ads and does not collect personal data from visitors.</p>
<h2>Data received from TikTok</h2>
<p>When the channel owner connects their TikTok account, the app receives an access token, a refresh token and the account's
open ID from TikTok (scopes <code>user.info.basic</code>, <code>video.upload</code> and, after approval, <code>video.publish</code>).
No other data is collected. The app does not collect data from viewers or from any other TikTok users.</p>
<h2>How we use it</h2><p>The tokens are used only to upload and publish the owner's own videos to the owner's own TikTok account.</p>
<h2>Storage and sharing</h2>
<p>Tokens are stored in private, access-controlled storage (Cloudflare Workers KV) and are never sold or shared
with third parties. Videos are hosted temporarily only for the time needed to upload them.</p>
<h2>Deleting data</h2>
<p>Access can be revoked at any time in TikTok settings (Security → Manage app permissions); the stored tokens
then stop working and are deleted. You can also ask for deletion via the <a href="/contact">contact page</a>.</p>
<h2>Contact</h2>${CONTACT_BLOCK}</div>`],

  "/terms": ["Neznal – Terms of Service", `<div class="doc">
<h1 style="margin-top:40px">Terms of Service</h1>
<p>Last updated: December 10, 2026.</p>
<h2>1. The service</h2><p>Neznal is a video project and a publishing tool for the channel «Не знал? | IT-факты».
By connecting a TikTok account you allow the app to upload and publish videos on that account.</p>
<h2>2. Content</h2><p>All videos are original works of the channel. You may share links to them; re-uploading them as your own is not allowed.</p>
<h2>3. No warranty</h2><p>The website and the app are provided as is, free of charge, without warranties of any kind.</p>
<h2>4. TikTok</h2><p>Use of TikTok is also governed by the <a href="https://www.tiktok.com/legal/terms-of-service">TikTok Terms of Service</a>.
Access can be revoked at any time in TikTok settings.</p>
<h2>5. Changes</h2><p>We may update these terms; the date above shows the latest version.</p>
<h2>Contact</h2>${CONTACT_BLOCK}</div>`],
};

// Файл подтверждения адреса для TikTok (URL properties): /tiktok<код>.txt -> "tiktok-developers-site-verification=<код>".
const VERIFY = /^\/tiktok([A-Za-z0-9]{16,64})\.txt$/;

export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname.replace(/\/$/, "");
    const v = path.match(VERIFY);
    if (v) return new Response(`tiktok-developers-site-verification=${v[1]}`, { headers: { "content-type": "text/plain" } });
    const p = PAGES[path];
    if (p) return page(path, ...p);
    if (path === "/robots.txt") return new Response("User-agent: *\nAllow: /\n", { headers: { "content-type": "text/plain" } });
    const r = await env.ASSETS.fetch(request);
    if (r.status === 404) return page(path, "Neznal – Page not found", `<h1 style="margin-top:40px">Page not found</h1><p><a href="/">Back to Neznal</a></p>`);
    return r;
  },
};
