// Демо-бот для заказчиков: в одном боте собраны примеры для разных ниш (см. niches.js).
//
// После /start человек выбирает, какое демо посмотреть: барбершоп, маникюр, детейлинг
// (онлайн-запись), груминг, клининг, тату (калькулятор и заявка) или кафе (колесо подарков).
// Ссылка t.me/<бот>?start=<ниша> сразу открывает нужное демо, так делают кнопки на сайтах.
//
// Владелец получает уведомление о каждой записи, заявке и выигрыше, а клиент после действия
// видит, как это уведомление выглядит у владельца. Записи с сайтов ниш приходят сюда же через /api.
// Данные лежат в Cloudflare KV, напоминания о записях рассылает будильник (класс Reminder ниже).

import { NICHES, ORDER, calcPrice } from "./niches.js";

const TZ = 3; // Москва, UTC+3
const DAY = 24 * 3600;
const MAX_ACTIVE = 3; // сколько будущих записей может быть у одного человека в одной нише

const WEEK = ["Вс", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб"];
const MONTHS = ["янв", "фев", "мар", "апр", "мая", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) {
      ctx.waitUntil(kickReminder(env).catch(() => {}));
      return siteApi(request, env, url).catch((e) => {
        console.error("API", e.stack || e);
        return json({ ok: false, error: "Что-то пошло не так. Попробуйте ещё раз или напишите нам в Telegram." }, 500);
      });
    }
    if (request.method !== "POST") return new Response("Демо-бот работает");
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
const dateKey = (d) => d.toISOString().slice(0, 10);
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
  const day = nextDays(3).find((d) => d.key === key);
  if (day && (day.label === "Сегодня" || day.label === "Завтра")) return day.label.toLowerCase();
  const d = new Date(key + "T00:00:00Z");
  return `${WEEK[d.getUTCDay()].toLowerCase()} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}
const hh = (h) => `${String(h).padStart(2, "0")}:00`;
const rub = (n) => `${Number(n).toLocaleString("ru-RU")} ₽`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- хранилище ----------

async function getJSON(env, k, def) {
  return JSON.parse((await env.STATE.get(k)) || "null") ?? def;
}
const putJSON = (env, k, v, ttl) => env.STATE.put(k, JSON.stringify(v), ttl ? { expirationTtl: ttl } : undefined);

const dayKey = (niche, date) => `day:${niche}:${date}`;
const draftKey = (uid) => `draft:${uid}`;
const userKey = (uid) => `user:${uid}`;
const nicheKey = (uid) => `niche:${uid}`;

const dayBookings = (env, niche, date) => getJSON(env, dayKey(niche, date), []);
// Записи дня живут 9 дней: после визита они больше не нужны.
const saveDay = (env, niche, date, list) => putJSON(env, dayKey(niche, date), list, 9 * DAY);

// ---------- запись (booking) ----------

function freeStaff(n, list, hour, staffId) {
  const ids = staffId === "any" ? n.staff.map((m) => m.id) : [staffId];
  return ids.filter((id) => !list.some((b) => b.hour === hour && b.master === id));
}
function freeHours(n, list, date, staffId) {
  const now = msk();
  const today = dateKey(now) === date;
  return n.slots.filter((h) => (!today || h > now.getUTCHours()) && freeStaff(n, list, h, staffId).length);
}
function bookingDays(n) {
  const now = msk();
  return nextDays(7).filter((d, i) => i > 0 || now.getUTCHours() < n.slots[n.slots.length - 1]);
}

async function myBookings(env, uid, niche) {
  const refs = await getJSON(env, userKey(uid), []);
  const today = dateKey(msk());
  const nowHour = msk().getUTCHours();
  const out = [];
  for (const r of refs) {
    if (r.niche !== niche || r.date < today) continue;
    const b = (await dayBookings(env, niche, r.date)).find((x) => x.id === r.id);
    if (!b || (r.date === today && b.hour <= nowHour)) continue;
    out.push({ ...b, date: r.date });
  }
  return out.sort((a, b) => (a.date + hh(a.hour)).localeCompare(b.date + hh(b.hour)));
}

// Сохраняет запись, если время ещё свободно. Возвращает запись или null.
async function addBooking(env, nid, data) {
  const n = NICHES[nid];
  const list = await dayBookings(env, nid, data.date);
  const staff = freeStaff(n, list, data.hour, data.master);
  if (!staff.length || !freeHours(n, list, data.date, data.master).includes(data.hour)) return null;
  const booking = {
    id: Math.random().toString(36).slice(2, 8),
    uid: data.uid || 0, chat: data.chat || null, source: data.source || "bot",
    name: data.name, username: data.username || "", phone: data.phone || "", comment: data.comment || "",
    svc: data.svc, master: staff[0], hour: data.hour, reminded: false,
  };
  list.push(booking);
  await saveDay(env, nid, data.date, list);
  if (booking.uid) {
    const refs = await getJSON(env, userKey(booking.uid), []);
    refs.push({ niche: nid, date: data.date, id: booking.id });
    await putJSON(env, userKey(booking.uid), refs.slice(-30), 30 * DAY);
  }
  return { ...booking, date: data.date };
}

// ---------- обработка Telegram ----------

async function handle(env, update) {
  const tg = (method, params) => call(env, method, params);
  if (update.callback_query) return onButton(env, tg, update.callback_query);
  const msg = update.message;
  if (msg?.chat?.type !== "private") return;
  const uid = msg.from.id;
  const chat = msg.chat.id;
  const text = (msg.text || "").trim();

  if (text.startsWith("/")) await env.STATE.delete(draftKey(uid));
  const draft = text.startsWith("/") ? null : await getJSON(env, draftKey(uid), null);

  // Телефон для записи или заявки
  if (draft?.step === "phone" && (msg.contact || text)) {
    if (msg.contact) draft.phone = msg.contact.phone_number;
    else if (/^[+\d][\d\s()-]{8,}$/.test(text)) draft.phone = text;
    else if (text !== "Без номера") {
      return send(tg, chat, "Пришлите номер кнопкой ниже или напишите его, например +7 900 123-45-67.", phoneKeyboard(draft.kind === "lead"));
    }
    const n = NICHES[draft.niche];
    if (draft.kind === "lead") {
      if (!draft.phone) return send(tg, chat, "Без номера мастер не сможет с вами связаться. Пришлите номер кнопкой ниже.", phoneKeyboard(true));
      await env.STATE.delete(draftKey(uid));
      await send(tg, chat, "Спасибо!", { remove_keyboard: true });
      const lead = { name: fullName(msg.from), username: msg.from.username || "", phone: draft.phone, ...leadSummary(n, draft) };
      await send(tg, chat, `✅ <b>Заявка отправлена!</b>\n\n${lead.lines}\n\nМы перезвоним в течение 15 минут в рабочее время.`, {
        inline_keyboard: [[{ text: "‹ В меню", callback_data: `${draft.niche}|menu` }]],
      });
      const note = leadNote(n, "🆕 Новая заявка", lead);
      await notifyOwners(env, tg, n, note, uid);
      return send(tg, chat, `👀 <i>Так эта заявка пришла владельцу:</i>\n\n${note}`);
    }
    draft.step = "confirm";
    await putJSON(env, draftKey(uid), draft, 3600);
    await send(tg, chat, "Спасибо!", { remove_keyboard: true });
    return send(tg, chat, confirmText(n, draft), {
      inline_keyboard: [[{ text: "✅ Подтвердить запись", callback_data: `${draft.niche}|ok` }], [{ text: "✖️ Отменить", callback_data: `${draft.niche}|menu` }]],
    });
  }

  // Площадь (или другое число) в калькуляторе
  if (draft?.step === "num" && text) {
    const n = NICHES[draft.niche];
    const f = n.fields[draft.fi];
    const v = Math.round(Number(text.replace(",", ".").replace(/[^\d.]/g, "")));
    if (!v || v < f.number.min || v > f.number.max) {
      return send(tg, chat, `Напишите число от ${f.number.min} до ${f.number.max}.`);
    }
    draft.sel[f.id] = v;
    draft.fi++;
    draft.step = "calc";
    await putJSON(env, draftKey(uid), draft, 3600);
    const view = calcView(n, draft);
    return send(tg, chat, view.text, view.markup);
  }

  const start = text.match(/^\/start(?:\s+(\w+))?/);
  if (start) {
    if (start[1] && NICHES[start[1]]) {
      await env.STATE.put(nicheKey(uid), start[1], { expirationTtl: 90 * DAY });
      return send(tg, chat, welcomeText(NICHES[start[1]], msg.from), mainMenu(start[1]));
    }
    return send(tg, chat, pickerText(msg.from), pickerMenu());
  }
  if (text === "/demo") return send(tg, chat, pickerText(msg.from), pickerMenu());

  const nid = (await env.STATE.get(nicheKey(uid))) || "";
  if (!NICHES[nid]) return send(tg, chat, pickerText(msg.from), pickerMenu());
  if (text === "/my" && NICHES[nid].type === "booking") return showMy(env, tg, chat, uid, nid);
  if (text === "/admin" && isOwner(env, uid)) return send(tg, chat, await ownerPanel(env, nid, null), backButton(nid));
  return send(tg, chat, welcomeText(NICHES[nid], msg.from), mainMenu(nid));
}

async function onButton(env, tg, q) {
  const chat = q.message.chat.id;
  const mid = q.message.message_id;
  const uid = q.from.id;
  const [nid, rest = ""] = q.data.split("|");
  const [cmd, a, b] = rest.split(":");
  const edit = (text, markup) =>
    tg("editMessageText", { chat_id: chat, message_id: mid, text, parse_mode: "HTML", reply_markup: markup, disable_web_page_preview: true }).catch(() => {});
  const toast = (text, alert = false) => tg("answerCallbackQuery", { callback_query_id: q.id, text, show_alert: alert }).catch(() => {});

  if (nid === "pick") {
    await toast();
    if (!rest) return edit(pickerText(q.from), pickerMenu());
    if (!NICHES[rest]) return;
    await env.STATE.put(nicheKey(uid), rest, { expirationTtl: 90 * DAY });
    await env.STATE.delete(draftKey(uid));
    return edit(welcomeText(NICHES[rest], q.from), mainMenu(rest));
  }
  const n = NICHES[nid];
  if (!n) return toast();
  if (!["ok", "x", "spin"].includes(cmd)) await toast();

  // Общие экраны
  if (cmd === "menu") {
    await env.STATE.delete(draftKey(uid));
    await env.STATE.put(nicheKey(uid), nid, { expirationTtl: 90 * DAY });
    return edit(welcomeText(n, q.from), mainMenu(nid));
  }
  if (cmd === "prices") return edit(pricesText(n), { inline_keyboard: [[mainAction(nid)], [{ text: "‹ В меню", callback_data: `${nid}|menu` }]] });
  if (cmd === "contacts") return edit(`📍 <b>${n.name}</b>\n\n${n.address}\n${n.phone}\nРаботаем ${n.hours}`, backButton(nid));
  if (cmd === "about") return edit(aboutText(n), backButton(nid));

  if (n.type === "booking") return bookingButton(env, tg, q, n, nid, cmd, a, b, edit, toast);
  if (n.type === "calc") return calcButton(env, tg, q, n, nid, cmd, a, b, edit);
  if (n.type === "wheel") return wheelButton(env, tg, q, n, nid, cmd, edit, toast);
}

// ---------- запись: кнопки ----------

async function bookingButton(env, tg, q, n, nid, cmd, a, b, edit, toast) {
  const chat = q.message.chat.id;
  const uid = q.from.id;
  const W = n.staffWord;

  if (cmd === "my") return showMy(env, tg, chat, uid, nid, edit);
  if (cmd === "owner") return edit(await ownerPanel(env, nid, isOwner(env, uid) ? null : uid), backButton(nid));

  if (cmd === "x") {
    const list = await dayBookings(env, nid, a);
    const bk = list.find((x) => x.id === b && x.uid === uid);
    if (!bk) {
      await toast("Запись не найдена");
      return showMy(env, tg, chat, uid, nid, edit);
    }
    await saveDay(env, nid, a, list.filter((x) => x !== bk));
    await toast("Запись отменена");
    await notifyOwners(env, tg, n, ownerNote(n, "❌ Запись отменена", { ...bk, date: a }), uid);
    return showMy(env, tg, chat, uid, nid, edit);
  }

  if (cmd === "book") {
    if ((await myBookings(env, uid, nid)).length >= MAX_ACTIVE) {
      return edit(`У вас уже ${MAX_ACTIVE} записи. Отмените одну из них, чтобы записаться снова.`, {
        inline_keyboard: [[{ text: "📋 Мои записи", callback_data: `${nid}|my` }], [{ text: "‹ В меню", callback_data: `${nid}|menu` }]],
      });
    }
    await putJSON(env, draftKey(uid), { niche: nid, step: "svc" }, 3600);
    return edit("✂️ <b>Шаг 1 из 4.</b> Выберите услугу:", {
      inline_keyboard: [
        ...n.services.map((s) => [{ text: `${s.name} · ${rub(s.price)}`, callback_data: `${nid}|s:${s.id}` }]),
        [{ text: "‹ В меню", callback_data: `${nid}|menu` }],
      ],
    });
  }

  const draft = await getJSON(env, draftKey(uid), null);
  if (!draft || draft.niche !== nid) return edit("Запись устарела, начните заново.", mainMenu(nid));

  if (cmd === "s") {
    draft.svc = a;
    await putJSON(env, draftKey(uid), draft, 3600);
    return edit(`👤 <b>Шаг 2 из 4.</b> Выберите ${W.acc}:`, {
      inline_keyboard: [
        ...n.staff.map((m) => [{ text: `${m.name} — ${m.about}`, callback_data: `${nid}|m:${m.id}` }]),
        [{ text: `🎲 ${W.any}`, callback_data: `${nid}|m:any` }],
        [{ text: "‹ Назад", callback_data: `${nid}|book` }],
      ],
    });
  }
  if (cmd === "m") {
    draft.master = a;
    await putJSON(env, draftKey(uid), draft, 3600);
    return showDays(env, edit, n, nid, draft);
  }
  if (cmd === "d") {
    draft.date = a;
    await putJSON(env, draftKey(uid), draft, 3600);
    const hours = freeHours(n, await dayBookings(env, nid, a), a, draft.master);
    if (!hours.length) return showDays(env, edit, n, nid, draft, "На этот день мест нет, выберите другой.");
    const rows = [];
    for (let i = 0; i < hours.length; i += 4) rows.push(hours.slice(i, i + 4).map((h) => ({ text: hh(h), callback_data: `${nid}|t:${h}` })));
    rows.push([{ text: "‹ Другой день", callback_data: `${nid}|m:${draft.master}` }]);
    return edit(`🕐 <b>Шаг 4 из 4.</b> Свободное время на ${dateLabel(a)}:`, { inline_keyboard: rows });
  }
  if (cmd === "t") {
    draft.hour = Number(a);
    draft.step = "phone";
    draft.kind = "booking";
    await putJSON(env, draftKey(uid), draft, 3600);
    await edit(`Вы выбрали: <b>${svcOf(n, draft.svc).name}</b>, ${staffName(n, draft.master)}, ${dateLabel(draft.date)} в ${hh(draft.hour)}`);
    return send(tg, chat, `📱 Оставьте номер телефона, чтобы ${n.staffWord.one === "бокс" ? "администратор" : "мастер"} мог связаться с вами, если что-то изменится.`, phoneKeyboard(false));
  }
  if (cmd === "ok") {
    if (draft.step !== "confirm") return toast();
    const bk = await addBooking(env, nid, {
      uid, chat, name: fullName(q.from), username: q.from.username, phone: draft.phone,
      svc: draft.svc, master: draft.master, date: draft.date, hour: draft.hour,
    });
    if (!bk) {
      await toast("Это время только что заняли. Выберите другое.", true);
      return showDays(env, edit, n, nid, draft);
    }
    await toast("Готово!");
    await env.STATE.delete(draftKey(uid));
    await edit(
      `✅ <b>Вы записаны!</b>\n\n${bookingLine(n, bk)}\n\n📍 ${n.address}\n\nЗа 2 часа до визита пришлю напоминание. ` +
        "Отменить или посмотреть запись можно в «Мои записи».",
      { inline_keyboard: [[{ text: "📋 Мои записи", callback_data: `${nid}|my` }], [{ text: "‹ В меню", callback_data: `${nid}|menu` }]] },
    );
    const note = ownerNote(n, "🆕 Новая запись", bk);
    await notifyOwners(env, tg, n, note, uid);
    return send(tg, chat, `👀 <i>Так эта запись пришла владельцу:</i>\n\n${note}`);
  }
}

async function showDays(env, edit, n, nid, draft, note = "") {
  const btns = [];
  for (const d of bookingDays(n)) {
    if (freeHours(n, await dayBookings(env, nid, d.key), d.key, draft.master).length) btns.push({ text: d.label, callback_data: `${nid}|d:${d.key}` });
  }
  const kb = [];
  for (let i = 0; i < btns.length; i += 2) kb.push(btns.slice(i, i + 2));
  kb.push([{ text: `‹ Другой ${n.staffWord.one}`, callback_data: `${nid}|s:${draft.svc}` }]);
  return edit(`${note ? note + "\n\n" : ""}📅 <b>Шаг 3 из 4.</b> Выберите день:`, { inline_keyboard: kb });
}

async function showMy(env, tg, chat, uid, nid, edit) {
  const n = NICHES[nid];
  const list = await myBookings(env, uid, nid);
  const text = list.length ? `📋 <b>Ваши записи</b>\n\n${list.map((b) => bookingLine(n, b)).join("\n\n")}` : "📋 У вас пока нет записей.";
  const kb = list.map((b) => [{ text: `✖️ Отменить ${dateLabel(b.date)} ${hh(b.hour)}`, callback_data: `${nid}|x:${b.date}:${b.id}` }]);
  kb.push([{ text: "✂️ Записаться", callback_data: `${nid}|book` }], [{ text: "‹ В меню", callback_data: `${nid}|menu` }]);
  if (edit) return edit(text, { inline_keyboard: kb });
  return send(tg, chat, text, { inline_keyboard: kb });
}

// Панель владельца: расписание на неделю. Посетителям демо показывает только их записи.
async function ownerPanel(env, nid, onlyUid) {
  const n = NICHES[nid];
  if (n.type !== "booking") return `👑 Панель владельца есть в демо с онлайн-записью.`;
  const parts = [];
  for (const [i, d] of nextDays(7).entries()) {
    let list = (await dayBookings(env, nid, d.key)).sort((x, y) => x.hour - y.hour);
    if (onlyUid) list = list.filter((x) => x.uid === onlyUid);
    if (i > 1 && !list.length) continue;
    const lines = list.map(
      (x) => `${x.source === "site" ? "🌐 " : ""}${hh(x.hour)} · ${staffName(n, x.master)} · ${svcOf(n, x.svc).name} · ${esc(x.name)}${x.phone ? " · " + esc(x.phone) : ""}`,
    );
    const total = list.reduce((s, x) => s + svcOf(n, x.svc).price, 0);
    parts.push(`<b>${d.label}</b> (${list.length} зап., ${rub(total)})\n${lines.join("\n") || "записей нет"}`);
  }
  const head = onlyUid
    ? `👑 <b>Панель владельца (демо)</b>\nТак владелец ${n.name} видит расписание. В демо здесь только ваши записи.\n\n`
    : `👑 <b>Панель владельца · ${n.name}</b>\n\n`;
  return head + parts.join("\n\n");
}

// ---------- калькулятор ----------

async function calcButton(env, tg, q, n, nid, cmd, a, b, edit) {
  const uid = q.from.id;
  const chat = q.message.chat.id;
  if (cmd === "calc") {
    const draft = { niche: nid, step: "calc", fi: 0, sel: {}, extras: [] };
    await putJSON(env, draftKey(uid), draft, 3600);
    const v = calcView(n, draft);
    return edit(v.text, v.markup);
  }
  const draft = await getJSON(env, draftKey(uid), null);
  if (!draft || draft.niche !== nid) return edit("Расчёт устарел, начните заново.", mainMenu(nid));

  if (cmd === "c") {
    const fi = Number(a);
    const f = n.fields[fi];
    if (!f) return;
    draft.sel[f.id] = f.number ? Number(b) : b;
    draft.fi = fi + 1;
    draft.step = "calc";
  } else if (cmd === "back") {
    draft.fi = Math.max(0, draft.fi - 1);
    draft.step = "calc";
  } else if (cmd === "e") {
    draft.extras = draft.extras.includes(a) ? draft.extras.filter((x) => x !== a) : [...draft.extras, a];
  } else if (cmd === "ce") {
    draft.fi = n.fields.length + 1;
  } else if (cmd === "lead") {
    draft.step = "phone";
    draft.kind = "lead";
    await putJSON(env, draftKey(uid), draft, 3600);
    await edit(`${resultText(n, draft)}\n\n📝 Оформляем заявку.`);
    return send(tg, chat, "📱 Оставьте номер телефона, и мы перезвоним, чтобы договориться о времени.", phoneKeyboard(true));
  }
  const v = calcView(n, draft);
  if (n.fields[draft.fi]?.number) draft.step = "num";
  await putJSON(env, draftKey(uid), draft, 3600);
  return edit(v.text, v.markup);
}

// Экран калькулятора для текущего шага: поле, доп. услуги или итог.
function calcView(n, draft) {
  const nid = draft.niche;
  const total = n.fields.length + (n.extras.length ? 1 : 0);
  const back = draft.fi > 0 ? [{ text: "‹ Назад", callback_data: `${nid}|back` }] : [{ text: "‹ В меню", callback_data: `${nid}|menu` }];
  const f = n.fields[draft.fi];
  if (f && f.number) {
    const p = f.number.presets;
    const rows = [];
    for (let i = 0; i < p.length; i += 3) rows.push(p.slice(i, i + 3).map((v) => ({ text: `${v} м²`, callback_data: `${nid}|c:${draft.fi}:${v}` })));
    rows.push(back);
    return { text: `🧮 <b>Шаг ${draft.fi + 1} из ${total}.</b> ${f.label}\n\nВыберите или напишите число сообщением.`, markup: { inline_keyboard: rows } };
  }
  if (f) {
    return {
      text: `🧮 <b>Шаг ${draft.fi + 1} из ${total}.</b> ${f.label}`,
      markup: { inline_keyboard: [...f.options.map((o) => [{ text: o.name, callback_data: `${nid}|c:${draft.fi}:${o.id}` }]), back] },
    };
  }
  if (draft.fi === n.fields.length && n.extras.length) {
    const p = calcPrice(n, draft.sel, draft.extras);
    return {
      text: `🧮 <b>Шаг ${total} из ${total}.</b> Что-то добавить?\n\nСейчас: <b>${priceText(n, p)}</b>`,
      markup: {
        inline_keyboard: [
          ...n.extras.map((e) => [{ text: `${draft.extras.includes(e.id) ? "✅" : "▫️"} ${e.name} · +${rub(e.price)}`, callback_data: `${nid}|e:${e.id}` }]),
          [{ text: "Готово ➜", callback_data: `${nid}|ce` }],
          back,
        ],
      },
    };
  }
  return {
    text: resultText(n, draft),
    markup: {
      inline_keyboard: [
        [{ text: `📝 ${n.leadAction}`, callback_data: `${nid}|lead` }],
        [{ text: "🔁 Посчитать заново", callback_data: `${nid}|calc` }],
        [{ text: "‹ В меню", callback_data: `${nid}|menu` }],
      ],
    },
  };
}

function priceText(n, p) {
  return p.lo === p.hi ? rub(p.price) : `${rub(p.lo)} – ${rub(p.hi)}`;
}
function selLines(n, sel, extras) {
  const lines = n.fields.map((f) => {
    if (f.number) return `${f.label.replace(/,.*$/, "")}: ${sel[f.id]} м²`;
    return `${f.label.replace(/\?$/, "")}: ${f.options.find((o) => o.id === sel[f.id])?.name || "—"}`;
  });
  const ex = n.extras.filter((e) => extras.includes(e.id)).map((e) => e.name);
  if (ex.length) lines.push(`Дополнительно: ${ex.join(", ")}`);
  return lines;
}
function resultText(n, draft) {
  const p = calcPrice(n, draft.sel, draft.extras);
  return `💰 <b>${n.spread ? "Примерная стоимость" : "Стоимость"}: ${priceText(n, p)}</b>\n\n${selLines(n, draft.sel, draft.extras).join("\n")}\n\n<i>${n.note}</i>`;
}
function leadSummary(n, d) {
  const p = calcPrice(n, d.sel, d.extras || []);
  const lines = selLines(n, d.sel, d.extras || []);
  return { lines: `${lines.join("\n")}\n💰 ${priceText(n, p)}`, price: priceText(n, p), comment: d.comment || "" };
}
function leadNote(n, title, l) {
  const who = esc(l.name) + (l.username ? ` (@${esc(l.username)})` : "");
  return `<b>${title}</b>\n\n👤 ${who}\n📱 ${esc(l.phone)}\n\n${esc(l.lines)}` + (l.comment ? `\n💬 ${esc(l.comment)}` : "");
}

// ---------- колесо подарков ----------

function spinPrize(n) {
  const total = n.prizes.reduce((s, p) => s + p.w, 0);
  let r = Math.random() * total;
  for (const p of n.prizes) if ((r -= p.w) < 0) return p;
  return n.prizes[0];
}
const prizeCode = () => `DEMO-${Math.floor(1000 + Math.random() * 9000)}`;
function untilLabel(n) {
  const d = new Date(msk().getTime() + (n.validDays - 1) * DAY * 1000);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}
function prizeText(n, s) {
  if (s.empty) return `🎡 Сегодня без приза. Повезёт завтра — колесо снова будет ждать вас!`;
  return (
    `🎉 <b>Ваш приз: ${s.prize}!</b>\n\nКод: <code>${s.code}</code>\nПокажите код на кассе при заказе от ${rub(n.minOrder)}. ` +
    `Действует до ${s.until} включительно.`
  );
}

async function wheelButton(env, tg, q, n, nid, cmd, edit, toast) {
  const uid = q.from.id;
  const chat = q.message.chat.id;
  if (cmd !== "spin") return;
  const key = `spin:${nid}:${uid}:${dateKey(msk())}`;
  const already = await getJSON(env, key, null);
  if (already) {
    await toast("Сегодня вы уже крутили колесо");
    return edit(`${prizeText(n, already)}\n\n<i>Колесо можно крутить раз в день. Приходите завтра!</i>`, backButton(nid));
  }
  await toast();
  const p = spinPrize(n);
  const s = { prize: p.name, empty: !!p.empty, code: p.empty ? "" : prizeCode(), until: untilLabel(n) };
  await putJSON(env, key, s, 2 * DAY);
  await edit("🎡 Колесо крутится…");
  await sleep(1200);
  await edit("🎡 Колесо крутится… ещё чуть-чуть…");
  await sleep(1000);
  await edit(prizeText(n, s), backButton(nid));
  if (s.empty) return;
  const note = `<b>🎁 Выигрыш в колесе</b>\n\n👤 ${esc(fullName(q.from))}${q.from.username ? ` (@${esc(q.from.username)})` : ""}\n🎁 ${s.prize}\n🔑 Код: <code>${s.code}</code>\n📅 Действует до ${s.until}`;
  await notifyOwners(env, tg, n, note, uid);
  return send(tg, chat, `👀 <i>Так выигрыш видит владелец кафе (чтобы проверить код на кассе):</i>\n\n${note}`);
}

// ---------- API для сайтов ----------
// Сайт каждой ниши берёт отсюда услуги и свободное время и отправляет сюда запись, заявку или вращение колеса.
// Пути: /api/<ниша>/config, /api/<ниша>/slots, /api/<ниша>/book, /api/<ниша>/lead, /api/<ниша>/spin.
// Старые пути без ниши (/api/config и т. д.) относятся к барбершопу.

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
  const parts = url.pathname.replace(/\/+$/, "").split("/").slice(2); // ["barber","config"] или ["config"]
  const nid = NICHES[parts[0]] ? parts.shift() : "barber";
  const action = parts[0] || "";
  const n = NICHES[nid];
  const bad = (error, status = 400) => json({ ok: false, error }, status);
  // Сайты ходят сюда через прокси Vercel, поэтому настоящий адрес посетителя в x-forwarded-for.
  const ip = (request.headers.get("x-forwarded-for") || "").split(",")[0].trim() || request.headers.get("cf-connecting-ip") || "unknown";

  if (action === "config" && request.method === "GET") {
    const pub = { ...n, id: nid, bot: env.BOT_USERNAME || "" };
    if (n.type === "booking") pub.days = bookingDays(n);
    if (n.type === "wheel") pub.prizes = n.prizes.map(({ id, name, empty }) => ({ id, name, empty: !!empty }));
    return json(pub);
  }

  if (action === "slots" && request.method === "GET" && n.type === "booking") {
    const date = url.searchParams.get("date") || "";
    const staff = url.searchParams.get("master") || "any";
    if (!bookingDays(n).some((d) => d.key === date) || !validStaff(n, staff)) return bad("Неверный день");
    return json({ ok: true, hours: freeHours(n, await dayBookings(env, nid, date), date, staff) });
  }

  if (request.method !== "POST") return bad("Не найдено", 404);
  const body = await request.json().catch(() => ({}));
  if (body.website) return json({ ok: true }); // ловушка для спам-ботов: людям это поле не видно

  if (action === "spin" && n.type === "wheel") {
    const key = `spin:${nid}:ip:${ip}:${dateKey(msk())}`;
    const already = await getJSON(env, key, null);
    if (already) return json({ ok: true, again: true, ...already });
    const p = spinPrize(n);
    const s = { prize: p.name, id: p.id, empty: !!p.empty, code: p.empty ? "" : prizeCode(), until: untilLabel(n) };
    await putJSON(env, key, s, 2 * DAY);
    if (!s.empty) {
      await notifyOwners(env, (m, pr) => call(env, m, pr), n,
        `<b>🌐 Выигрыш в колесе на сайте</b>\n\n🎁 ${s.prize}\n🔑 Код: <code>${s.code}</code>\n📅 Действует до ${s.until}`, 0);
    }
    return json({ ok: true, ...s });
  }

  // Запись и заявка: имя, телефон и защита от спама
  const name = String(body.name || "").trim().slice(0, 60);
  const phone = String(body.phone || "").trim().slice(0, 30);
  const comment = String(body.comment || "").trim().slice(0, 300);
  if (name.length < 2) return bad("Напишите, как к вам обращаться");
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 10 || digits.length > 15) return bad("Проверьте номер телефона");

  if (action === "book" && n.type === "booking") {
    const hour = Number(body.hour);
    if (!n.services.some((x) => x.id === body.svc)) return bad("Выберите услугу");
    if (!validStaff(n, body.master)) return bad(`Выберите: ${n.staffWord.acc}`);
    if (!bookingDays(n).some((d) => d.key === body.date)) return bad("Выберите день");
    if (!n.slots.includes(hour)) return bad("Выберите время");
    if (!(await rateOk(env, ip))) return bad("Слишком много заявок подряд. Попробуйте позже.", 429);
    const bk = await addBooking(env, nid, { source: "site", name, phone, comment, svc: body.svc, master: body.master, date: body.date, hour });
    if (!bk) return json({ ok: false, taken: true, error: "Это время только что заняли. Выберите другое." }, 409);
    await notifyOwners(env, (m, p) => call(env, m, p), n, ownerNote(n, "🌐 Запись с сайта", bk), 0);
    return json({
      ok: true,
      booking: { service: svcOf(n, bk.svc).name, price: svcOf(n, bk.svc).price, master: staffName(n, bk.master), date: dateLabel(bk.date), time: hh(bk.hour) },
    });
  }

  if (action === "lead" && n.type === "calc") {
    const sel = body.sel && typeof body.sel === "object" ? body.sel : {};
    const extras = Array.isArray(body.extras) ? body.extras.filter((e) => n.extras.some((x) => x.id === e)) : [];
    const p = calcPrice(n, sel, extras);
    if (!p) return bad("Выберите все параметры");
    if (!(await rateOk(env, ip))) return bad("Слишком много заявок подряд. Попробуйте позже.", 429);
    const lead = { name, phone, ...leadSummary(n, { sel, extras, comment }) };
    await notifyOwners(env, (m, pp) => call(env, m, pp), n, leadNote(n, "🌐 Заявка с сайта", lead), 0);
    return json({ ok: true, price: priceText(n, p) });
  }
  return bad("Не найдено", 404);
}

const validStaff = (n, id) => id === "any" || n.staff.some((m) => m.id === id);
// Не больше 5 записей или заявок в час с одного адреса, чтобы демо не забили спамом.
async function rateOk(env, ip) {
  const k = `rl:${ip}`;
  const c = Number((await env.STATE.get(k)) || 0);
  if (c >= 5) return false;
  await env.STATE.put(k, String(c + 1), { expirationTtl: 3600 });
  return true;
}

// ---------- напоминания ----------

async function remind(env) {
  const now = msk();
  const date = dateKey(now);
  const minutes = now.getUTCHours() * 60 + now.getUTCMinutes();
  for (const nid of ORDER) {
    const n = NICHES[nid];
    if (n.type !== "booking") continue;
    const list = await dayBookings(env, nid, date);
    let changed = false;
    for (const b of list) {
      const left = b.hour * 60 - minutes;
      if (!b.chat || b.reminded || left <= 0 || left > 120) continue;
      await call(env, "sendMessage", {
        chat_id: b.chat,
        parse_mode: "HTML",
        text: `⏰ <b>Напоминание · ${n.name}</b>\n\nСегодня в ${hh(b.hour)}: ${svcOf(n, b.svc).name}, ${staffName(n, b.master)}.\n📍 ${n.address}`,
        reply_markup: { inline_keyboard: [[{ text: "📋 Мои записи", callback_data: `${nid}|my` }]] },
      }).catch((e) => console.error("Не отправилось напоминание", e.message));
      b.reminded = true;
      changed = true;
    }
    if (changed) await saveDay(env, nid, date, list);
  }
}

// ---------- тексты и кнопки ----------

function pickerText(from) {
  const name = esc(from?.first_name || "");
  return (
    `Здравствуйте${name ? ", " + name : ""}! 👋\n\nЭто демо-бот от <b>hazzerdev.ru</b>. Здесь собраны примеры ботов для разных бизнесов: ` +
    "онлайн-запись, калькулятор стоимости с заявкой и колесо подарков.\n\n<b>Какое демо показать?</b>"
  );
}
function pickerMenu() {
  const btns = ORDER.map((id) => ({ text: `${NICHES[id].emoji} ${NICHES[id].title}`, callback_data: `pick|${id}` }));
  const rows = [];
  for (let i = 0; i < btns.length; i += 2) rows.push(btns.slice(i, i + 2));
  return { inline_keyboard: rows };
}

function welcomeText(n, from) {
  const name = esc(from?.first_name || "");
  const what =
    n.type === "booking" ? `Выберите услугу, ${n.staffWord.acc} и удобное время, это займёт меньше минуты.`
    : n.type === "calc" ? "Ответьте на пару вопросов, и бот сразу посчитает стоимость. Понравится — оставьте заявку."
    : `Крутите колесо подарков раз в день и забирайте приз при заказе от ${rub(n.minOrder)}.`;
  return (
    `${n.emoji} <b>${n.name}</b>\n\nЗдравствуйте${name ? ", " + name : ""}! ${what}\n\n` +
    `<i>Демо: так может работать бот для вашего бизнеса.</i>`
  );
}

function mainAction(nid) {
  const t = NICHES[nid].type;
  if (t === "booking") return { text: "✂️ Записаться", callback_data: `${nid}|book` };
  if (t === "calc") return { text: "🧮 Рассчитать стоимость", callback_data: `${nid}|calc` };
  return { text: "🎡 Крутить колесо", callback_data: `${nid}|spin` };
}
function mainMenu(nid) {
  const n = NICHES[nid];
  const rows = [[mainAction(nid)]];
  if (n.type === "booking") {
    rows.push([{ text: "📋 Мои записи", callback_data: `${nid}|my` }, { text: "💰 Цены", callback_data: `${nid}|prices` }]);
    rows.push([{ text: "📍 Контакты", callback_data: `${nid}|contacts` }, { text: "👑 Панель владельца", callback_data: `${nid}|owner` }]);
  } else {
    rows.push([
      { text: n.type === "wheel" ? "🎁 Призы и условия" : "💰 Цены", callback_data: `${nid}|prices` },
      { text: "📍 Контакты", callback_data: `${nid}|contacts` },
    ]);
  }
  rows.push([{ text: "🤖 Хочу такого бота", callback_data: `${nid}|about` }]);
  rows.push([{ text: "🔄 Другое демо", callback_data: "pick|" }]);
  return { inline_keyboard: rows };
}
const backButton = (nid) => ({ inline_keyboard: [[{ text: "‹ В меню", callback_data: `${nid}|menu` }]] });
const phoneKeyboard = (required) => ({
  keyboard: required ? [[{ text: "📱 Отправить номер", request_contact: true }]] : [[{ text: "📱 Отправить номер", request_contact: true }], [{ text: "Без номера" }]],
  resize_keyboard: true,
  one_time_keyboard: true,
});

function pricesText(n) {
  if (n.type === "booking") {
    return `💰 <b>Услуги и цены</b>\n\n${n.services.map((s) => `${s.name} — <b>${rub(s.price)}</b>`).join("\n")}\n\n${n.note}`;
  }
  if (n.type === "wheel") {
    return (
      `🎁 <b>Что можно выиграть</b>\n\n${n.prizes.filter((p) => !p.empty).map((p) => "• " + p.name).join("\n")}\n\n` +
      `Крутить колесо можно раз в день. Приз действует ${n.validDays} дня при заказе от ${rub(n.minOrder)}.`
    );
  }
  const lines = [];
  for (const f of n.fields) {
    if (f.number) continue;
    const o = f.options.filter((x) => x.base || x.rate);
    if (o.length) lines.push(`<b>${f.label.replace(/\?$/, "")}</b>\n` + o.map((x) => `${x.name} — ${x.base ? "от " + rub(x.base) : rub(x.rate) + " за м²"}`).join("\n"));
  }
  if (n.extras.length) lines.push("<b>Дополнительно</b>\n" + n.extras.map((e) => `${e.name} — ${rub(e.price)}`).join("\n"));
  return `💰 <b>Цены</b>\n\n${lines.join("\n\n")}\n\n<i>${n.note}</i>`;
}

function aboutText(n) {
  const W = n.staffWord || { acc: "" };
  const can = {
    booking: [
      "запись по услугам, " + W.acc.replace("мастера", "мастерам").replace("бокс", "боксам") + " и свободному времени",
      "та же запись на сайте, всё в одном расписании",
      "уведомление владельцу о каждой записи и отмене",
      "напоминание клиенту за 2 часа до визита",
      "панель владельца с расписанием и выручкой",
    ],
    calc: [
      "клиент сам считает стоимость по вашим ценам",
      "тот же калькулятор на сайте",
      "заявка с расчётом и телефоном сразу приходит вам",
      "меньше вопросов «а сколько стоит» в переписке",
    ],
    wheel: [
      "гость раз в день крутит колесо и получает приз",
      "призы и шансы выбираете вы",
      "приз только при заказе от нужной суммы",
      "код выигрыша приходит вам, его легко проверить на кассе",
    ],
  }[n.type];
  return (
    `🤖 <b>Это демо</b>\n\nТакой бот и сайт можно сделать под ваш бизнес: ваши цены, услуги и оформление.\n\nЧто умеет:\n` +
    can.map((c) => "• " + c).join("\n") +
    "\n\nХотите такой же? Пишите @hazzer_h\nhazzerdev.ru"
  );
}

const svcOf = (n, id) => n.services.find((s) => s.id === id) || { name: id, price: 0 };
const staffName = (n, id) => (id === "any" ? n.staffWord.any.toLowerCase() : n.staff.find((m) => m.id === id)?.name || id);
const fullName = (u) => [u.first_name, u.last_name].filter(Boolean).join(" ");

function confirmText(n, d) {
  const s = svcOf(n, d.svc);
  return (
    "Проверьте запись:\n\n" +
    `${n.emoji} ${s.name} · ${rub(s.price)}\n👤 ${staffName(n, d.master)}\n📅 ${dateLabel(d.date)}, ${hh(d.hour)}\n` +
    `📱 ${d.phone ? esc(d.phone) : "без номера"}`
  );
}
function bookingLine(n, b) {
  const s = svcOf(n, b.svc);
  return `${n.emoji} <b>${s.name}</b> · ${rub(s.price)}\n👤 ${staffName(n, b.master)} · 📅 ${dateLabel(b.date)}, ${hh(b.hour)}`;
}
function ownerNote(n, title, b) {
  const who = esc(b.name) + (b.username ? ` (@${esc(b.username)})` : "");
  const s = svcOf(n, b.svc);
  return (
    `<b>${title}</b>\n\n👤 ${who}\n📱 ${b.phone ? esc(b.phone) : "номер не оставил"}\n` +
    `${n.emoji} ${s.name} · ${rub(s.price)}\n👤 ${n.staffWord.one[0].toUpperCase() + n.staffWord.one.slice(1)}: ${staffName(n, b.master)}\n📅 ${dateLabel(b.date)}, ${hh(b.hour)}` +
    (b.comment ? `\n💬 ${esc(b.comment)}` : "")
  );
}

function isOwner(env, uid) {
  return String(env.OWNER_ID || "").split(",").map((s) => s.trim()).includes(String(uid));
}
async function notifyOwners(env, tg, n, text, fromUid) {
  for (const id of String(env.OWNER_ID || "").split(",").map((s) => s.trim()).filter(Boolean)) {
    if (id === String(fromUid)) continue; // владелец сам себе дубль не получает, он и так видит превью
    await tg("sendMessage", { chat_id: id, text: `🧪 Демо · ${n.emoji} ${n.title}\n\n${text}`, parse_mode: "HTML" }).catch(() => {});
  }
}

function esc(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

// ---------- Telegram ----------

function send(tg, chat, text, markup) {
  return tg("sendMessage", { chat_id: chat, text, parse_mode: "HTML", reply_markup: markup, disable_web_page_preview: true });
}

async function call(env, method, params) {
  const res = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(params),
  });
  const data = await res.json();
  if (!data.ok) throw new Error(`${method}: ${data.description}`);
  return data.result;
}

async function webhookSecret(token) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 32);
}
