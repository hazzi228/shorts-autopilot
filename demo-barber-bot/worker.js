// Демо-бот онлайн-записи в барбершоп. Его показывают заказчикам как пример работы.
//
// Клиент выбирает услугу, мастера, день и время, оставляет номер, и запись сохраняется.
// Владелец сразу получает уведомление, а клиент за 2 часа до визита получает напоминание.
// Это демо, поэтому клиент после записи видит и то, как уведомление выглядит у владельца.
// Записи хранятся в Cloudflare KV, напоминания рассылает будильник (класс Reminder ниже).

const TZ = 3; // Москва, UTC+3
const DAY = 24 * 3600;
const MAX_ACTIVE = 3; // сколько будущих записей может быть у одного человека

const SHOP = {
  name: "Demo Barber",
  address: "ул. Примерная, 12 (демо-адрес)",
  phone: "+7 900 000-00-00",
  hours: "ежедневно 10:00–21:00",
};

const SERVICES = [
  { id: "cut", name: "Мужская стрижка", price: 1500 },
  { id: "combo", name: "Стрижка + борода", price: 2200 },
  { id: "beard", name: "Оформление бороды", price: 900 },
  { id: "kids", name: "Детская стрижка", price: 1100 },
  { id: "fade", name: "Fade / Skin fade", price: 1800 },
];

const MASTERS = [
  { id: "artem", name: "Артём", about: "топ-барбер, 7 лет опыта" },
  { id: "dima", name: "Дмитрий", about: "барбер, 3 года опыта" },
];

const HOURS = [10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20];
const WEEK = ["Вс", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб"];
const MONTHS = ["янв", "фев", "мар", "апр", "мая", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) {
      ctx.waitUntil(kickReminder(env).catch(() => {}));
      return siteApi(request, env, url).catch((e) => {
        console.error("API", e.stack || e);
        return json({ ok: false, error: "Что-то пошло не так. Попробуйте ещё раз или запишитесь через Telegram." }, 500);
      });
    }
    if (request.method !== "POST") return new Response("Демо-бот записи работает");
    if (request.headers.get("X-Telegram-Bot-Api-Secret-Token") !== (await webhookSecret(env.BOT_TOKEN))) {
      return new Response("forbidden", { status: 403 });
    }
    const update = await request.json();
    ctx.waitUntil(handle(env, update).catch((e) => console.error("Ошибка", e.stack || e)));
    ctx.waitUntil(kickReminder(env).catch((e) => console.error("Будильник", e.stack || e)));
    return new Response("ok");
  },
};

// Бесплатные cron-триггеры на аккаунте заняты другими ботами, поэтому напоминания
// рассылает будильник Durable Object: он срабатывает каждые 15 минут и сам себя переставляет.
// Завести его достаточно один раз, это делает любое сообщение боту.
const TICK = 15 * 60 * 1000;
export class Reminder {
  constructor(state, env) {
    this.state = state;
    this.env = env;
  }
  async fetch() {
    if (!(await this.state.storage.getAlarm())) await this.state.storage.setAlarm(Date.now() + 5000);
    return new Response("ok");
  }
  async alarm() {
    await this.state.storage.setAlarm(Date.now() + TICK);
    await remind(this.env).catch((e) => console.error("Напоминания", e.stack || e));
  }
}
function kickReminder(env) {
  if (!env.REMINDER) return Promise.resolve();
  return env.REMINDER.get(env.REMINDER.idFromName("main")).fetch("https://reminder/");
}

// ---------- время ----------

function msk(ts = Date.now()) {
  return new Date(ts + TZ * 3600e3); // читать только через getUTC*
}
function dateKey(d) {
  return d.toISOString().slice(0, 10);
}
function nextDays(n = 7) {
  const out = [];
  const base = msk();
  for (let i = 0; i < n; i++) {
    const d = new Date(base.getTime() + i * DAY * 1000);
    const label = i === 0 ? "Сегодня" : i === 1 ? "Завтра" : `${WEEK[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
    out.push({ key: dateKey(d), label });
  }
  return out;
}
function dateLabel(key) {
  const day = nextDays(14).find((d) => d.key === key);
  if (day && (day.label === "Сегодня" || day.label === "Завтра")) return day.label.toLowerCase();
  const d = new Date(key + "T00:00:00Z");
  return `${WEEK[d.getUTCDay()].toLowerCase()} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}
const hh = (h) => `${String(h).padStart(2, "0")}:00`;

// ---------- хранилище ----------

async function getJSON(env, k, def) {
  return JSON.parse((await env.STATE.get(k)) || "null") ?? def;
}
const putJSON = (env, k, v, ttl) => env.STATE.put(k, JSON.stringify(v), ttl ? { expirationTtl: ttl } : undefined);

const dayKey = (date) => `day:${date}`;
const draftKey = (uid) => `draft:${uid}`;
const userKey = (uid) => `user:${uid}`;

async function dayBookings(env, date) {
  return getJSON(env, dayKey(date), []);
}
async function saveDay(env, date, list) {
  // Запись дня живёт 9 дней: после визита она больше не нужна.
  return putJSON(env, dayKey(date), list, 9 * DAY);
}

// Свободные мастера на час. masterId = "any" значит любой.
function freeMasters(list, hour, masterId) {
  const ids = masterId === "any" ? MASTERS.map((m) => m.id) : [masterId];
  return ids.filter((id) => !list.some((b) => b.hour === hour && b.master === id));
}

function freeHours(list, date, masterId) {
  const now = msk();
  const today = dateKey(now) === date;
  return HOURS.filter((h) => (!today || h > now.getUTCHours()) && freeMasters(list, h, masterId).length);
}

async function myBookings(env, uid) {
  const refs = await getJSON(env, userKey(uid), []);
  const today = dateKey(msk());
  const nowHour = msk().getUTCHours();
  const out = [];
  for (const r of refs) {
    if (r.date < today) continue;
    const b = (await dayBookings(env, r.date)).find((x) => x.id === r.id);
    if (!b) continue;
    if (r.date === today && b.hour <= nowHour) continue;
    out.push({ ...b, date: r.date });
  }
  return out.sort((a, b) => (a.date + hh(a.hour)).localeCompare(b.date + hh(b.hour)));
}

// ---------- обработка ----------

async function handle(env, update) {
  const tg = (method, params) => call(env, method, params);
  if (update.callback_query) return onButton(env, tg, update.callback_query);
  const msg = update.message;
  if (msg?.chat?.type !== "private") return;
  const uid = msg.from.id;
  const text = (msg.text || "").trim();

  const draft = await getJSON(env, draftKey(uid), null);
  if (draft?.step === "phone" && (msg.contact || (text && !text.startsWith("/")))) {
    if (msg.contact) draft.phone = msg.contact.phone_number;
    else if (/^[+\d][\d\s()-]{8,}$/.test(text)) draft.phone = text;
    else if (text !== "Без номера") {
      return send(tg, msg.chat.id, "Пришлите номер кнопкой ниже или напишите его, например +7 900 123-45-67.", phoneKeyboard());
    }
    draft.step = "confirm";
    await putJSON(env, draftKey(uid), draft, 3600);
    await send(tg, msg.chat.id, "Спасибо!", { remove_keyboard: true });
    return send(tg, msg.chat.id, confirmText(draft), {
      inline_keyboard: [[{ text: "✅ Подтвердить запись", callback_data: "ok" }], [{ text: "✖️ Отменить", callback_data: "menu" }]],
    });
  }

  if (text.startsWith("/")) await env.STATE.delete(draftKey(uid));
  if (text === "/my") return showMy(env, tg, msg.chat.id, uid);
  if (text === "/admin" && isOwner(env, uid)) return send(tg, msg.chat.id, await ownerPanel(env, null), backButton());
  return send(tg, msg.chat.id, welcomeText(msg.from), mainMenu());
}

async function onButton(env, tg, q) {
  const chat = q.message.chat.id;
  const mid = q.message.message_id;
  const uid = q.from.id;
  const [cmd, a, b] = q.data.split(":");
  const edit = (text, markup) => tg("editMessageText", { chat_id: chat, message_id: mid, text, parse_mode: "HTML", reply_markup: markup }).catch(() => {});
  const toast = (text, alert = false) => tg("answerCallbackQuery", { callback_query_id: q.id, text, show_alert: alert }).catch(() => {});

  if (cmd !== "ok" && cmd !== "x") await toast();

  if (cmd === "menu") {
    await env.STATE.delete(draftKey(uid));
    return edit(welcomeText(q.from), mainMenu());
  }
  if (cmd === "prices") {
    const lines = SERVICES.map((s) => `${s.name} — <b>${s.price} ₽</b>`).join("\n");
    return edit(`💈 <b>Услуги и цены</b>\n\n${lines}\n\nКаждая услуга занимает около часа.`, {
      inline_keyboard: [[{ text: "✂️ Записаться", callback_data: "book" }], [{ text: "‹ Назад", callback_data: "menu" }]],
    });
  }
  if (cmd === "contacts") {
    return edit(`📍 <b>${SHOP.name}</b>\n\n${SHOP.address}\n${SHOP.phone}\nРаботаем ${SHOP.hours}`, backButton());
  }
  if (cmd === "my") return showMy(env, tg, chat, uid, edit);
  if (cmd === "owner") return edit(await ownerPanel(env, isOwner(env, uid) ? null : uid), backButton());
  if (cmd === "about") return edit(aboutText(), backButton());

  // Шаги записи
  if (cmd === "book") {
    if ((await myBookings(env, uid)).length >= MAX_ACTIVE) {
      return edit(`У вас уже ${MAX_ACTIVE} записи. Отмените одну из них, чтобы записаться снова.`, {
        inline_keyboard: [[{ text: "📋 Мои записи", callback_data: "my" }], [{ text: "‹ В меню", callback_data: "menu" }]],
      });
    }
    await putJSON(env, draftKey(uid), { step: "svc" }, 3600);
    return edit("✂️ <b>Шаг 1 из 4.</b> Выберите услугу:", {
      inline_keyboard: [
        ...SERVICES.map((s) => [{ text: `${s.name} · ${s.price} ₽`, callback_data: `s:${s.id}` }]),
        [{ text: "‹ В меню", callback_data: "menu" }],
      ],
    });
  }

  if (cmd === "x") {
    const list = await dayBookings(env, a);
    const bk = list.find((x) => x.id === b && x.uid === uid);
    if (!bk) {
      await toast("Запись не найдена");
      return showMy(env, tg, chat, uid, edit);
    }
    await saveDay(env, a, list.filter((x) => x !== bk));
    await toast("Запись отменена");
    await notifyOwners(env, tg, ownerNote("❌ Запись отменена", { ...bk, date: a }), uid);
    return showMy(env, tg, chat, uid, edit);
  }

  const draft = await getJSON(env, draftKey(uid), null);
  if (!draft) return edit("Запись устарела, начните заново.", mainMenu());

  if (cmd === "s") {
    draft.svc = a;
    await putJSON(env, draftKey(uid), draft, 3600);
    return edit(`👤 <b>Шаг 2 из 4.</b> Выберите мастера:`, {
      inline_keyboard: [
        ...MASTERS.map((m) => [{ text: `${m.name} — ${m.about}`, callback_data: `m:${m.id}` }]),
        [{ text: "🎲 Любой свободный мастер", callback_data: "m:any" }],
        [{ text: "‹ Назад", callback_data: "book" }],
      ],
    });
  }
  if (cmd === "m") {
    draft.master = a;
    await putJSON(env, draftKey(uid), draft, 3600);
    return showDays(env, edit, draft);
  }
  if (cmd === "d") {
    draft.date = a;
    await putJSON(env, draftKey(uid), draft, 3600);
    const hours = freeHours(await dayBookings(env, a), a, draft.master);
    if (!hours.length) return showDays(env, edit, draft, "На этот день мест нет, выберите другой.");
    const rows = [];
    for (let i = 0; i < hours.length; i += 4) {
      rows.push(hours.slice(i, i + 4).map((h) => ({ text: hh(h), callback_data: `t:${h}` })));
    }
    rows.push([{ text: "‹ Другой день", callback_data: `m:${draft.master}` }]);
    return edit(`🕐 <b>Шаг 4 из 4.</b> Свободное время на ${dateLabel(a)}:`, { inline_keyboard: rows });
  }
  if (cmd === "t") {
    draft.hour = Number(a);
    draft.step = "phone";
    await putJSON(env, draftKey(uid), draft, 3600);
    await edit(`Вы выбрали: ${summary(draft)}`);
    return send(tg, chat, "📱 Оставьте номер телефона, чтобы мастер мог связаться с вами, если что-то изменится.", phoneKeyboard());
  }
  if (cmd === "ok") {
    if (draft.step !== "confirm") return toast();
    const list = await dayBookings(env, draft.date);
    const masters = freeMasters(list, draft.hour, draft.master);
    if (!masters.length || !freeHours(list, draft.date, draft.master).includes(draft.hour)) {
      await toast("Это время только что заняли. Выберите другое.", true);
      return showDays(env, edit, draft);
    }
    await toast("Готово!");
    const booking = {
      id: Math.random().toString(36).slice(2, 8),
      uid, chat,
      name: [q.from.first_name, q.from.last_name].filter(Boolean).join(" "),
      username: q.from.username || "",
      phone: draft.phone || "",
      svc: draft.svc,
      master: masters[0],
      hour: draft.hour,
      reminded: false,
    };
    list.push(booking);
    await saveDay(env, draft.date, list);
    const refs = await getJSON(env, userKey(uid), []);
    refs.push({ date: draft.date, id: booking.id });
    await putJSON(env, userKey(uid), refs.slice(-20), 30 * DAY);
    await env.STATE.delete(draftKey(uid));

    const b = { ...booking, date: draft.date };
    await edit(
      `✅ <b>Вы записаны!</b>\n\n${bookingLine(b)}\n\n📍 ${SHOP.address}\n\nЗа 2 часа до визита пришлю напоминание. ` +
        "Отменить или посмотреть запись можно в «Мои записи».",
      { inline_keyboard: [[{ text: "📋 Мои записи", callback_data: "my" }], [{ text: "‹ В меню", callback_data: "menu" }]] },
    );
    const note = ownerNote("🆕 Новая запись", b);
    await notifyOwners(env, tg, note, uid);
    // Демо: показываем клиенту, что увидит владелец.
    return send(tg, chat, `👀 <i>Так эта запись пришла владельцу барбершопа:</i>\n\n${note}`);
  }
}

async function showDays(env, edit, draft, note = "") {
  const rows = [];
  const days = nextDays(7);
  for (const d of days) {
    const free = freeHours(await dayBookings(env, d.key), d.key, draft.master).length;
    if (free) rows.push({ text: d.label, callback_data: `d:${d.key}` });
  }
  const kb = [];
  for (let i = 0; i < rows.length; i += 2) kb.push(rows.slice(i, i + 2));
  kb.push([{ text: "‹ Другой мастер", callback_data: `s:${draft.svc}` }]);
  return edit(`${note ? note + "\n\n" : ""}📅 <b>Шаг 3 из 4.</b> Выберите день:`, { inline_keyboard: kb });
}

async function showMy(env, tg, chat, uid, edit) {
  const list = await myBookings(env, uid);
  const text = list.length
    ? `📋 <b>Ваши записи</b>\n\n${list.map(bookingLine).join("\n\n")}`
    : "📋 У вас пока нет записей.";
  const kb = list.map((b) => [{ text: `✖️ Отменить ${dateLabel(b.date)} ${hh(b.hour)}`, callback_data: `x:${b.date}:${b.id}` }]);
  kb.push([{ text: "✂️ Записаться", callback_data: "book" }], [{ text: "‹ В меню", callback_data: "menu" }]);
  if (edit) return edit(text, { inline_keyboard: kb });
  return send(tg, chat, text, { inline_keyboard: kb });
}

// Панель владельца: расписание на неделю. Посетителям демо показывает только их собственные записи.
async function ownerPanel(env, onlyUid) {
  const parts = [];
  // Сегодня и завтра показываем всегда, дальше на неделю вперёд только дни с записями.
  for (const [i, d] of nextDays(7).entries()) {
    let list = (await dayBookings(env, d.key)).sort((a, b) => a.hour - b.hour);
    if (onlyUid) list = list.filter((b) => b.uid === onlyUid);
    if (i > 1 && !list.length) continue;
    const lines = list.map((b) => `${b.source === "site" ? "🌐 " : ""}${hh(b.hour)} · ${masterName(b.master)} · ${svc(b.svc).name} · ${esc(b.name)}${b.phone ? " · " + esc(b.phone) : ""}`);
    const total = list.reduce((s, b) => s + svc(b.svc).price, 0);
    parts.push(`<b>${d.label}</b> (${list.length} зап., ${total} ₽)\n${lines.join("\n") || "записей нет"}`);
  }
  const head = onlyUid
    ? "👑 <b>Панель владельца (демо)</b>\nТак владелец видит расписание. В демо здесь только ваши записи.\n\n"
    : "👑 <b>Панель владельца</b>\n\n";
  return head + parts.join("\n\n");
}

// ---------- API для сайта ----------
// Сайт барбершопа берёт отсюда услуги, мастеров и свободное время, и сюда же отправляет запись.
// Запись с сайта попадает в то же расписание, что и записи из бота, а владельцу приходит уведомление.

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "content-type",
};
function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", ...CORS } });
}

async function siteApi(request, env, url) {
  if (request.method === "OPTIONS") return new Response(null, { headers: CORS });
  const path = url.pathname.replace(/\/+$/, "");

  if (path === "/api/config" && request.method === "GET") {
    // «Сегодня» не показываем, если рабочий день уже закончился.
    const days = nextDays(7).filter((d, i) => i > 0 || msk().getUTCHours() < HOURS[HOURS.length - 1]);
    return json({ shop: SHOP, services: SERVICES, masters: MASTERS, days, bot: env.BOT_USERNAME || "" });
  }

  if (path === "/api/slots" && request.method === "GET") {
    const date = url.searchParams.get("date") || "";
    const master = url.searchParams.get("master") || "any";
    if (!nextDays(7).some((d) => d.key === date) || !validMaster(master)) return json({ ok: false, error: "Неверный день" }, 400);
    return json({ ok: true, hours: freeHours(await dayBookings(env, date), date, master) });
  }

  if (path === "/api/book" && request.method === "POST") {
    const body = await request.json().catch(() => ({}));
    if (body.website) return json({ ok: true }); // ловушка для спам-ботов: людям это поле не видно
    const name = String(body.name || "").trim().slice(0, 60);
    const phone = String(body.phone || "").trim().slice(0, 30);
    const comment = String(body.comment || "").trim().slice(0, 300);
    const hour = Number(body.hour);
    const { svc: svcId, master, date } = body;
    const bad = (error) => json({ ok: false, error }, 400);
    if (!SERVICES.some((x) => x.id === svcId)) return bad("Выберите услугу");
    if (!validMaster(master)) return bad("Выберите мастера");
    if (!nextDays(7).some((d) => d.key === date)) return bad("Выберите день");
    if (!HOURS.includes(hour)) return bad("Выберите время");
    if (name.length < 2) return bad("Напишите, как к вам обращаться");
    const digits = phone.replace(/\D/g, "");
    if (digits.length < 10 || digits.length > 15) return bad("Проверьте номер телефона");

    // Не больше 5 записей в час с одного адреса, чтобы расписание не забили.
    // Сайт ходит сюда через прокси Vercel, поэтому настоящий адрес посетителя в x-forwarded-for.
    const ip = (request.headers.get("x-forwarded-for") || "").split(",")[0].trim() || request.headers.get("cf-connecting-ip") || "unknown";
    const rl = Number((await env.STATE.get(`rl:${ip}`)) || 0);
    if (rl >= 5) return json({ ok: false, error: "Слишком много записей подряд. Попробуйте позже." }, 429);
    await env.STATE.put(`rl:${ip}`, String(rl + 1), { expirationTtl: 3600 });

    const list = await dayBookings(env, date);
    const masters = freeMasters(list, hour, master);
    if (!masters.length || !freeHours(list, date, master).includes(hour)) {
      return json({ ok: false, taken: true, error: "Это время только что заняли. Выберите другое." }, 409);
    }
    const booking = {
      id: Math.random().toString(36).slice(2, 8),
      uid: 0, chat: null, source: "site",
      name, username: "", phone, comment,
      svc: svcId, master: masters[0], hour, reminded: false,
    };
    list.push(booking);
    await saveDay(env, date, list);
    const b = { ...booking, date };
    await notifyOwners(env, (m, p) => call(env, m, p), ownerNote("🌐 Запись с сайта", b), 0);
    return json({
      ok: true,
      booking: { service: svc(svcId).name, price: svc(svcId).price, master: masterName(b.master), date: dateLabel(date), time: hh(hour) },
    });
  }
  return json({ ok: false, error: "Не найдено" }, 404);
}

const validMaster = (id) => id === "any" || MASTERS.some((m) => m.id === id);

// ---------- напоминания ----------

async function remind(env) {
  const now = msk();
  const date = dateKey(now);
  const minutes = now.getUTCHours() * 60 + now.getUTCMinutes();
  const list = await dayBookings(env, date);
  let changed = false;
  for (const b of list) {
    const left = b.hour * 60 - minutes;
    if (!b.chat || b.reminded || left <= 0 || left > 120) continue;
    await call(env, "sendMessage", {
      chat_id: b.chat,
      parse_mode: "HTML",
      text: `⏰ <b>Напоминание</b>\n\nСегодня в ${hh(b.hour)} вас ждёт ${masterName(b.master)}: ${svc(b.svc).name}.\n📍 ${SHOP.address}`,
      reply_markup: { inline_keyboard: [[{ text: "📋 Мои записи", callback_data: "my" }]] },
    }).catch((e) => console.error("Не отправилось напоминание", e.message));
    b.reminded = true;
    changed = true;
  }
  if (changed) await saveDay(env, date, list);
}

// ---------- тексты ----------

function welcomeText(from) {
  const name = esc(from?.first_name || "");
  return (
    `Здравствуйте${name ? ", " + name : ""}! 👋\n\nЭто бот записи в <b>${SHOP.name}</b>.\n` +
    "Выберите услугу, мастера и удобное время, это займёт меньше минуты.\n\n" +
    "<i>Демо-версия: так может работать бот для вашего бизнеса.</i>"
  );
}

function aboutText() {
  return (
    "🤖 <b>Это демо-бот</b>\n\n" +
    "Такой бот можно сделать для барбершопа, салона, студии маникюра, автосервиса, репетитора — для любого бизнеса с записью.\n\n" +
    "Что умеет:\n" +
    "• запись по услугам, мастерам и свободному времени\n" +
    "• уведомление владельцу о каждой записи и отмене\n" +
    "• напоминание клиенту за 2 часа до визита\n" +
    "• клиент сам отменяет запись\n" +
    "• панель владельца с расписанием и выручкой по дням\n\n" +
    "Хотите такой же? Пишите @hazzer_h\nhazzerdev.ru"
  );
}

function mainMenu() {
  return {
    inline_keyboard: [
      [{ text: "✂️ Записаться", callback_data: "book" }],
      [{ text: "📋 Мои записи", callback_data: "my" }, { text: "💈 Цены", callback_data: "prices" }],
      [{ text: "📍 Контакты", callback_data: "contacts" }, { text: "👑 Панель владельца", callback_data: "owner" }],
      [{ text: "🤖 Хочу такого бота", callback_data: "about" }],
    ],
  };
}
const backButton = () => ({ inline_keyboard: [[{ text: "‹ В меню", callback_data: "menu" }]] });
const phoneKeyboard = () => ({
  keyboard: [[{ text: "📱 Отправить номер", request_contact: true }], [{ text: "Без номера" }]],
  resize_keyboard: true,
  one_time_keyboard: true,
});

const svc = (id) => SERVICES.find((s) => s.id === id) || { name: id, price: 0 };
const masterName = (id) => (id === "any" ? "любой мастер" : MASTERS.find((m) => m.id === id)?.name || id);

function summary(d) {
  return `<b>${svc(d.svc).name}</b>, ${masterName(d.master)}, ${dateLabel(d.date)} в ${hh(d.hour)}`;
}
function confirmText(d) {
  return (
    "Проверьте запись:\n\n" +
    `✂️ ${svc(d.svc).name} · ${svc(d.svc).price} ₽\n👤 ${masterName(d.master)}\n📅 ${dateLabel(d.date)}, ${hh(d.hour)}\n` +
    `📱 ${d.phone ? esc(d.phone) : "без номера"}`
  );
}
function bookingLine(b) {
  return `✂️ <b>${svc(b.svc).name}</b> · ${svc(b.svc).price} ₽\n👤 ${masterName(b.master)} · 📅 ${dateLabel(b.date)}, ${hh(b.hour)}`;
}
function ownerNote(title, b) {
  const who = esc(b.name) + (b.username ? ` (@${esc(b.username)})` : "");
  return (
    `<b>${title}</b>\n\n👤 ${who}\n📱 ${b.phone ? esc(b.phone) : "номер не оставил"}\n` +
    `✂️ ${svc(b.svc).name} · ${svc(b.svc).price} ₽\n💈 Мастер: ${masterName(b.master)}\n📅 ${dateLabel(b.date)}, ${hh(b.hour)}` +
    (b.comment ? `
💬 ${esc(b.comment)}` : "")
  );
}

function isOwner(env, uid) {
  return String(env.OWNER_ID || "").split(",").map((s) => s.trim()).includes(String(uid));
}
async function notifyOwners(env, tg, text, fromUid) {
  for (const id of String(env.OWNER_ID || "").split(",").map((s) => s.trim()).filter(Boolean)) {
    if (id === String(fromUid)) continue; // владелец сам себе дубль не получает, он и так видит превью
    await tg("sendMessage", { chat_id: id, text: "🧪 Демо-бот\n\n" + text, parse_mode: "HTML" }).catch(() => {});
  }
}

function esc(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

// ---------- Telegram ----------

function send(tg, chat, text, markup) {
  return tg("sendMessage", { chat_id: chat, text, parse_mode: "HTML", reply_markup: markup });
}

async function call(env, method, params) {
  const res = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(params),
  });
  const json = await res.json();
  if (!json.ok) throw new Error(`${method}: ${json.description}`);
  return json.result;
}

async function webhookSecret(token) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 32);
}
