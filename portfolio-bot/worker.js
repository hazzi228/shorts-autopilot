// Бывший бот-портфолио на Cloudflare Workers: работает круглосуточно и бесплатно.
//
// Портфолио переехало на сайт (data.json → site). Клиенту на любое сообщение и любую кнопку
// бот отвечает одним сообщением «Портфолио переехало на сайт» с кнопкой на сайт.
// Для владельца бот по-прежнему присылает уведомления автопилота и по таймеру запускает
// в GitHub ролики и поиск заказов.

import data from "./data.json";
import * as tiktok from "./tiktok.js";

const DAY = 24 * 3600;

export default {
  async fetch(request, env) {
    // Ролики для Instagram: автопилот кладёт файл в память на час, Instagram скачивает его отсюда.
    const { pathname, origin } = new URL(request.url);
    const reel = pathname.match(/^\/ig\/(reel-[0-9a-f]{32}\.mp4)$/);
    if (reel && request.method === "GET") {
      const video = await env.STATE.get(reel[1], { type: "arrayBuffer" });
      if (!video) return new Response("not found", { status: 404 });
      return new Response(video, { headers: { "content-type": "video/mp4", "access-control-allow-origin": "*" } });
    }
    // Сайт канала и вход в TikTok (страницы нужны для заявки на аудит приложения TikTok).
    if (request.method === "GET" && pathname === "/tiktok/callback") return tiktok.callback(request, env);
    if (request.method === "GET" && pathname === "/neznal/icon.jpg") {
      const icon = await env.ASSETS.fetch("https://assets/neznal-icon.jpg");
      return new Response(icon.body, { headers: { "content-type": "image/jpeg", "access-control-allow-origin": "*" } });
    }
    // Описание для черновика TikTok: автопилот кладёт текст в KV и просит бота прислать его владельцу.
    // Писать в KV может только автопилот, поэтому чужой запрос сюда ничего не отправит.
    const note = pathname.match(/^\/tiktok\/note\/(tt_note-[0-9a-f]{32})$/);
    if (note && request.method === "POST") {
      const text = await env.STATE.get(note[1]);
      if (!text) return new Response("not found", { status: 404 });
      await env.STATE.delete(note[1]);
      const bot = new Bot(env, origin);
      return deliver(bot, (owner) =>
        bot.send(owner, `🎬 В TikTok пришёл новый черновик. Описание к нему (нажми на текст, чтобы скопировать):\n\n<pre>${esc(text)}</pre>`));
    }
    // Ролик не дошёл до TikTok: автопилот кладёт ролик и описание в KV, бот присылает их владельцу для ручной загрузки.
    const fail = pathname.match(/^\/tiktok\/fail\/([0-9a-f]{32})$/);
    if (fail && request.method === "POST") {
      const meta = await env.STATE.get(`tt_fail-${fail[1]}`);
      const video = await env.STATE.get(`tt_vid-${fail[1]}`, "arrayBuffer");
      if (!meta || !video) return new Response("not found", { status: 404 });
      await env.STATE.delete(`tt_fail-${fail[1]}`);
      await env.STATE.delete(`tt_vid-${fail[1]}`);
      const { why, caption } = JSON.parse(meta);
      const bot = new Bot(env, origin);
      return deliver(bot, async (owner) => {
        const form = new FormData();
        form.append("chat_id", String(owner));
        form.append("caption", `⚠️ ${why}. Загрузи ролик в TikTok вручную, описание ниже.`);
        form.append("supports_streaming", "true");
        form.append("video", new Blob([video], { type: "video/mp4" }), "tiktok.mp4");
        await bot.call("sendVideo", null, form);
        await bot.send(owner, `Описание (нажми на текст, чтобы скопировать):\n\n<pre>${esc(caption)}</pre>`);
      });
    }
    if (request.method === "GET") return tiktok.sitePage(pathname) || new Response("Бот работает");
    if (request.method !== "POST") return new Response("Бот работает");
    if (request.headers.get("X-Telegram-Bot-Api-Secret-Token") !== (await webhookSecret(env.BOT_TOKEN))) {
      return new Response("forbidden", { status: 403 });
    }
    const update = await request.json();
    try {
      const bot = new Bot(env, origin);
      if (update.callback_query) await onButton(bot, update.callback_query);
      else if (update.message?.chat?.type === "private") await onMessage(bot, update.message);
    } catch (e) {
      console.error("Ошибка при обработке обновления", e.stack || e);
    }
    // Всегда 200, иначе Telegram будет повторять одно и то же сообщение.
    return new Response("ok");
  },

  // Расписание GitHub Actions на бесплатном тарифе почти не срабатывает, а таймер Cloudflare
  // точный. Поэтому по таймеру (wrangler.toml) бот сам запускает в GitHub ролики и поиск заказов.
  async scheduled(event, env) {
    const job = CRON_JOBS[event.cron];
    if (!job || !env.GH_DISPATCH_TOKEN) return;
    const res = await fetch(`https://api.github.com/repos/${REPO}/actions/workflows/${job.workflow}/dispatches`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${env.GH_DISPATCH_TOKEN}`,
        accept: "application/vnd.github+json",
        "user-agent": "portfolio-bot",
      },
      body: JSON.stringify({ ref: "main", inputs: job.inputs }),
    });
    if (res.ok) return;
    const why = `${res.status} ${(await res.text()).slice(0, 200)}`;
    console.error(`Не удалось запустить ${job.workflow}: ${why}`);
    // Предупреждаем владельца не чаще раза в сутки: скорее всего, истёк или неверный токен GitHub.
    const bot = new Bot(env);
    if (await bot.kv.get("dispatch_warned")) return;
    await bot.kv.put("dispatch_warned", "1", { expirationTtl: DAY });
    for (const owner of await bot.ownerIds()) {
      await bot.send(owner, `⚠️ Не получилось запустить ${esc(job.workflow)} в GitHub (${esc(why)}). ` +
        "Скорее всего, истёк токен GH_DISPATCH_TOKEN: создай новый и замени секрет в GitHub.").catch(() => {});
    }
  },
};

const REPO = "hazzi228/shorts-autopilot";
// Время по UTC (Москва = UTC+3), строки должны совпадать с [triggers] в wrangler.toml.
const CRON_JOBS = {
  // Ролики в 11:00, 14:00 (реклама), 17:00 и 20:00 по Москве; check: true пропускает запуск, если ролик в этом слоте уже вышел.
  "5 8-19 * * *": { workflow: "autopilot.yml", inputs: { check: "true" } },
  // Поиск заказов каждый час с 8:17 до 23:17 по Москве.
  "17 5-20 * * *": { workflow: "leads.yml" },
};

export async function webhookSecret(token) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 32);
}

class Bot {
  constructor(env, origin) {
    this.env = env;
    this.origin = origin;
    this.kv = env.STATE;
  }

  async call(method, params, form) {
    const url = `https://api.telegram.org/bot${this.env.BOT_TOKEN}/${method}`;
    const res = form
      ? await fetch(url, { method: "POST", body: form })
      : await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(params) });
    const json = await res.json();
    if (!json.ok) throw new Error(`${method}: ${json.description}`);
    return json.result;
  }

  send(chat_id, text, reply_markup) {
    return this.call("sendMessage", { chat_id, text, reply_markup, parse_mode: "HTML", disable_web_page_preview: true });
  }

  async sendPhoto(chat_id, image, caption, reply_markup) {
    const base = { chat_id, caption, parse_mode: "HTML", reply_markup };
    if (/^https?:\/\//.test(image)) return this.call("sendPhoto", { ...base, photo: image });
    // Файл загружается в Telegram один раз, дальше отправляем его по file_id.
    // file_id у каждого бота свой, поэтому в ключе id бота: после смены токена картинки загрузятся заново.
    const key = `img:${String(this.env.BOT_TOKEN).split(":")[0]}:${image}`;
    const cached = await this.kv.get(key);
    if (cached) return this.call("sendPhoto", { ...base, photo: cached });
    const form = new FormData();
    for (const [k, v] of Object.entries(base)) if (v !== undefined) form.append(k, typeof v === "object" ? JSON.stringify(v) : String(v));
    const file = await this.env.ASSETS.fetch(`https://assets/${encodeURIComponent(image)}`);
    if (!file.ok) throw new Error(`Нет картинки images/${image}`);
    form.append("photo", await file.blob(), image);
    const msg = await this.call("sendPhoto", null, form);
    await this.kv.put(key, msg.photo.at(-1).file_id);
    return msg;
  }

  // Владельцев может быть несколько: основной ник owner.telegram и дополнительные owner.extra_owners.
  // id узнаём, когда владелец впервые пишет боту, и храним в KV.
  async ownerIds(user) {
    const fixed = String(this.env.OWNER_ID || "").split(",").map((s) => Number(s.trim())).filter(Boolean);
    if (fixed.length) return fixed;
    let ids = JSON.parse((await this.kv.get("owner_ids")) || "[]");
    if (!ids.length) {
      const old = await this.kv.get("owner_id");
      if (old) ids = [Number(old)];
    }
    const nicks = [data.owner?.telegram, ...(data.owner?.extra_owners || [])]
      .map((n) => String(n || "").replace(/^@/, "").toLowerCase()).filter(Boolean);
    if (user?.username && nicks.includes(user.username.toLowerCase()) && !ids.includes(user.id)) {
      ids.push(user.id);
      await this.kv.put("owner_ids", JSON.stringify(ids));
    }
    return ids;
  }
}

// Отправляет владельцам по очереди: ошибка у одного (например, старый замороженный аккаунт) не мешает остальным,
// а автопилот получает понятную причину вместо страницы ошибки Cloudflare.
async function deliver(bot, sendTo) {
  const owners = await bot.ownerIds();
  const errors = [];
  let sent = 0;
  for (const owner of owners) {
    try { await sendTo(owner); sent++; } catch (e) { errors.push(`${owner}: ${e.message}`); }
  }
  if (!owners.length) return new Response("владелец ещё не написал боту /start", { status: 502 });
  if (!sent) return new Response(errors.join("; "), { status: 502 });
  return new Response(errors.length ? `ok, но не всем: ${errors.join("; ")}` : "ok");
}

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const kb = (rows) => ({ inline_keyboard: rows.map((row) => row.map(([text, btn]) => ({ text, ...btn }))) });
// Единственный экран для клиентов: портфолио переехало на сайт.
function movedScreen() {
  const rows = data.site ? [[["🌐 Открыть сайт", { url: data.site }]]] : [];
  return ["<b>💼 Портфолио переехало на сайт</b>\n\n" +
    "Там все работы с фото, описанием и статусом, отзывы заказчиков, цены и калькулятор стоимости.", kb(rows)];
}

// Показывает экран: редактирует текущее сообщение или шлёт новое.
async function show(bot, chatId, message, text, markup) {
  if (message && message.text !== undefined) {
    try {
      return await bot.call("editMessageText", { chat_id: chatId, message_id: message.message_id, text,
        reply_markup: markup, parse_mode: "HTML", disable_web_page_preview: true });
    } catch (e) {
      if (/not modified/i.test(e.message)) return;
    }
  }
  // Старые сообщения с фото (карточки работ) нельзя превратить в текст: удаляем и шлём новое.
  if (message) await bot.call("deleteMessage", { chat_id: chatId, message_id: message.message_id }).catch(() => {});
  return bot.send(chatId, text, markup);
}

// Любая кнопка, в том числе старые («Портфолио», «Заказать», карточки работ), ведёт на экран о переезде.
async function onButton(bot, query) {
  await bot.call("answerCallbackQuery", { callback_query_id: query.id }).catch(() => {});
  const chatId = query.message?.chat.id ?? query.from.id;
  return show(bot, chatId, query.message, ...movedScreen());
}

async function onMessage(bot, msg) {
  const user = msg.from;
  if ((await bot.ownerIds(user)).includes(user.id)) {
    if (msg.text === "/tiktok") {
      const link = await tiktok.loginLink(bot.env, bot.origin);
      return bot.send(msg.chat.id, link
        ? `Чтобы ролики приходили в черновики TikTok, войди в аккаунт канала по ссылке (действует 15 минут):\n${esc(link)}`
        : "TikTok ещё не настроен: нет секрета TIKTOK_CLIENT_KEY.");
    }
    await bot.send(msg.chat.id, "👋 Ты владелец бота. Клиенты видят только сообщение, что портфолио переехало на сайт. " +
      "Сюда приходят уведомления автопилота (TikTok, ошибки запуска).");
    return bot.send(msg.chat.id, ...movedScreen());
  }
  // Клиенту на /start и на любое сообщение — экран о переезде.
  return bot.send(msg.chat.id, ...movedScreen());
}
