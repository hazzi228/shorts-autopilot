// Ниши демо-бота. Каждая ниша — один вид бизнеса из базы холодных сообщений.
// type: "booking" — онлайн-запись по услуге, мастеру и времени;
//       "calc"    — калькулятор стоимости и заявка;
//       "wheel"   — колесо подарков для кафе.
// Отсюда же берёт данные сайт каждой ниши (через /api/<ниша>/config).

const PHONE = "+7 900 000-00-00";

export const NICHES = {
  barber: {
    type: "booking",
    emoji: "💈",
    title: "Барбершоп",
    name: "Demo Barber",
    address: "ул. Примерная, 12 (демо-адрес)",
    phone: PHONE,
    hours: "ежедневно 10:00–21:00",
    slots: [10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20],
    staffWord: { one: "мастер", acc: "мастера", many: "Мастера", any: "Любой свободный мастер" },
    staff: [
      { id: "artem", name: "Артём", about: "топ-барбер, 7 лет опыта" },
      { id: "dima", name: "Дмитрий", about: "барбер, 3 года опыта" },
    ],
    services: [
      { id: "cut", name: "Мужская стрижка", price: 1500 },
      { id: "combo", name: "Стрижка + борода", price: 2200 },
      { id: "beard", name: "Оформление бороды", price: 900 },
      { id: "kids", name: "Детская стрижка", price: 1100 },
      { id: "fade", name: "Fade / Skin fade", price: 1800 },
    ],
    note: "Каждая услуга занимает около часа.",
  },

  nails: {
    type: "booking",
    emoji: "💅",
    title: "Маникюр",
    name: "Demo Nails",
    address: "ул. Примерная, 8 (демо-адрес)",
    phone: PHONE,
    hours: "ежедневно 9:00–21:00",
    slots: [9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19],
    staffWord: { one: "мастер", acc: "мастера", many: "Мастера", any: "Любой свободный мастер" },
    staff: [
      { id: "anna", name: "Анна", about: "топ-мастер, 6 лет опыта" },
      { id: "maria", name: "Мария", about: "мастер, 3 года опыта" },
    ],
    services: [
      { id: "mani", name: "Маникюр с покрытием", price: 2000 },
      { id: "mani0", name: "Маникюр без покрытия", price: 1200 },
      { id: "redo", name: "Снятие + новое покрытие", price: 1700 },
      { id: "pedi", name: "Педикюр с покрытием", price: 2600 },
      { id: "ext", name: "Наращивание", price: 3200 },
    ],
    note: "Дизайн, френч и стразы обсуждаются на месте.",
  },

  detailing: {
    type: "booking",
    emoji: "🚗",
    title: "Детейлинг",
    name: "Demo Detailing",
    address: "ул. Примерная, 40 (демо-адрес)",
    phone: PHONE,
    hours: "ежедневно 9:00–21:00",
    slots: [9, 11, 13, 15, 17, 19],
    staffWord: { one: "бокс", acc: "бокс", many: "Боксы", any: "Любой свободный бокс" },
    staff: [
      { id: "box1", name: "Бокс 1", about: "мойка и химчистка" },
      { id: "box2", name: "Бокс 2", about: "полировка и керамика" },
    ],
    services: [
      { id: "wash", name: "Комплексная мойка", price: 1500 },
      { id: "dry", name: "Химчистка салона", price: 9000 },
      { id: "polish", name: "Полировка кузова", price: 12000 },
      { id: "ceramic", name: "Керамическое покрытие", price: 25000 },
      { id: "film", name: "Бронеплёнка на фары", price: 6000 },
    ],
    note: "Время записи — время приезда. Сроки работ мастер назовёт на осмотре.",
  },

  grooming: {
    type: "calc",
    emoji: "🐶",
    title: "Груминг",
    name: "Demo Grooming",
    address: "ул. Примерная, 3 (демо-адрес)",
    phone: PHONE,
    hours: "ежедневно 10:00–20:00",
    fields: [
      {
        id: "pet", label: "Кто у вас?", options: [
          { id: "s", name: "Собака до 10 кг", k: 1 },
          { id: "m", name: "Собака 10–25 кг", k: 1.5 },
          { id: "l", name: "Собака от 25 кг", k: 2 },
          { id: "cat", name: "Кошка", k: 1.2 },
        ],
      },
      {
        id: "svc", label: "Что сделать?", options: [
          { id: "full", name: "Комплекс: мытьё, стрижка, когти", base: 2500 },
          { id: "hyg", name: "Гигиеническая стрижка", base: 1500 },
          { id: "wash", name: "Мытьё и сушка", base: 1200 },
          { id: "trim", name: "Тримминг", base: 3000 },
        ],
      },
    ],
    extras: [
      { id: "claws", name: "Стрижка когтей", price: 300 },
      { id: "ears", name: "Чистка ушей", price: 300 },
      { id: "knots", name: "Вычёсывание колтунов", price: 500 },
      { id: "spa", name: "SPA-маска для шерсти", price: 600 },
    ],
    min: 1000,
    leadAction: "Записаться на груминг",
    note: "Точную цену мастер подтвердит, когда увидит питомца.",
  },

  cleaning: {
    type: "calc",
    emoji: "🧽",
    title: "Клининг",
    name: "Demo Clean",
    address: "работаем по всему городу (демо)",
    phone: PHONE,
    hours: "ежедневно 8:00–22:00",
    fields: [
      {
        id: "type", label: "Какая уборка?", options: [
          { id: "light", name: "Поддерживающая", rate: 70 },
          { id: "deep", name: "Генеральная", rate: 140 },
          { id: "reno", name: "После ремонта", rate: 200 },
        ],
      },
      { id: "area", label: "Площадь, м²", number: { min: 20, max: 300, step: 5, def: 50, presets: [30, 45, 60, 80, 100, 130] } },
    ],
    extras: [
      { id: "windows", name: "Мытьё окон (до 4 шт.)", price: 1200 },
      { id: "fridge", name: "Холодильник внутри", price: 600 },
      { id: "oven", name: "Духовка", price: 600 },
      { id: "balcony", name: "Балкон", price: 800 },
      { id: "iron", name: "Глажка, 1 час", price: 700 },
    ],
    min: 3000,
    leadAction: "Заказать уборку",
    note: "Средства и инвентарь привозим с собой. Минимальный заказ 3 000 ₽.",
  },

  tattoo: {
    type: "calc",
    emoji: "🖋",
    title: "Тату",
    name: "Demo Tattoo",
    address: "ул. Примерная, 21 (демо-адрес)",
    phone: PHONE,
    hours: "ежедневно 11:00–21:00",
    fields: [
      {
        id: "size", label: "Размер", options: [
          { id: "xs", name: "До 5 см", base: 3000 },
          { id: "s", name: "5–10 см", base: 6000 },
          { id: "m", name: "10–20 см", base: 11000 },
          { id: "l", name: "20–30 см", base: 18000 },
          { id: "xl", name: "Больше 30 см", base: 30000 },
        ],
      },
      {
        id: "style", label: "Стиль", options: [
          { id: "line", name: "Лайн, минимализм", k: 1 },
          { id: "graph", name: "Графика, дотворк", k: 1.25 },
          { id: "color", name: "Цветная", k: 1.5 },
          { id: "real", name: "Реализм", k: 1.8 },
        ],
      },
      {
        id: "place", label: "Место", options: [
          { id: "arm", name: "Рука или нога", k: 1 },
          { id: "back", name: "Спина или грудь", k: 1.1 },
          { id: "hard", name: "Рёбра, шея, кисть", k: 1.3 },
        ],
      },
    ],
    extras: [],
    min: 3000,
    spread: 0.15,
    leadAction: "Записаться на консультацию",
    note: "Это примерная цена. Точную мастер назовёт на бесплатной консультации, когда увидит эскиз.",
  },

  cafe: {
    type: "wheel",
    emoji: "☕",
    title: "Кафе",
    name: "Demo Café",
    address: "ул. Примерная, 5 (демо-адрес)",
    phone: PHONE,
    hours: "ежедневно 8:00–22:00",
    minOrder: 500,
    validDays: 3,
    prizes: [
      { id: "coffee", name: "Кофе в подарок", w: 10 },
      { id: "dessert", name: "Десерт в подарок", w: 8 },
      { id: "d10", name: "Скидка 10%", w: 30 },
      { id: "d15", name: "Скидка 15%", w: 12 },
      { id: "syrup", name: "Сироп бесплатно", w: 25 },
      { id: "none", name: "Повезёт завтра", w: 15, empty: true },
    ],
    menu: [
      { id: "capp", name: "Капучино", price: 220 },
      { id: "raf", name: "Раф", price: 260 },
      { id: "cheese", name: "Чизкейк", price: 290 },
      { id: "croiss", name: "Круассан", price: 180 },
    ],
    note: "Крутить колесо можно раз в день. Приз действует 3 дня при заказе от 500 ₽.",
  },
};

export const ORDER = ["barber", "nails", "detailing", "grooming", "cleaning", "tattoo", "cafe"];

// Стоимость для калькулятора. Та же формула стоит на сайте (calc.js), чтобы цена совпадала.
// (сумма base + площадь × сумма rate) × произведение k + доп. услуги, не меньше min.
export function calcPrice(n, sel = {}, extras = []) {
  let base = 0, rate = 0, k = 1, num = 0;
  for (const f of n.fields) {
    if (f.number) {
      num = Math.min(f.number.max, Math.max(f.number.min, Number(sel[f.id]) || f.number.def));
      continue;
    }
    const o = f.options.find((x) => x.id === sel[f.id]);
    if (!o) return null;
    base += o.base || 0;
    rate += o.rate || 0;
    k *= o.k || 1;
  }
  let price = (base + rate * num) * k;
  for (const e of n.extras) if (extras.includes(e.id)) price += e.price;
  price = Math.max(n.min || 0, Math.round(price / 50) * 50);
  if (!n.spread) return { price, lo: price, hi: price };
  const r = (v) => Math.round(v / 500) * 500;
  return { price, lo: Math.max(n.min || 0, r(price * (1 - n.spread))), hi: r(price * (1 + n.spread)) };
}
