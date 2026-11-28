# Бот заявок 24/7 (Cloudflare Workers)

Бот работает на серверах Cloudflare круглосуточно и бесплатно: ПК может быть выключен.
Бесплатного тарифа хватает с запасом (100 000 сообщений в день).

## Что умеет

- Портфолио переехало на сайт. Клиенту на /start, на любое сообщение и на любую старую кнопку бот отвечает
  одним сообщением «Портфолио переехало на сайт» с кнопкой «🌐 Открыть сайт» (адрес в `data.json`, поле `site`).
- Заявки и переписку с клиентами бот больше не принимает: они идут через сайт.
- Для владельца бот по-прежнему присылает уведомления автопилота (TikTok) и по таймеру запускает ролики и поиск заказов.

## Настройка (один раз, минут 10)

1. Зарегистрируйся на [dash.cloudflare.com](https://dash.cloudflare.com/sign-up) (только почта, карта не нужна).
2. Слева открой **Workers & Pages** один раз: Cloudflare создаст тебе адрес вида `имя.workers.dev`.
3. **ID аккаунта:** на той же странице справа есть **Account ID**, скопируй его.
4. **Токен:** справа вверху значок профиля → **Profile → API Tokens → Create Token** →
   шаблон **Edit Cloudflare Workers** → **Use template** → внизу **Continue to summary → Create Token**. Скопируй токен.
5. В GitHub: **Settings → Secrets and variables → Actions → New repository secret**, три секрета:
   - `CLOUDFLARE_API_TOKEN` — токен из шага 4;
   - `CLOUDFLARE_ACCOUNT_ID` — ID из шага 3;
   - `PORTFOLIO_BOT_TOKEN` — токен бота-портфолио (строка после `BOT_TOKEN=` в файле `.env` в папке `telegram-bot` на рабочем столе).
6. **Actions → Бот-портфолио → Run workflow**. Через минуту бот заработает в облаке.
7. Закрой окно бота на ПК: теперь он не нужен, а два бота с одним токеном мешают друг другу.
8. Открой бота в Telegram со своего аккаунта и нажми **/start**: он ответит «Ты владелец бота».

## Как менять адрес сайта

Открой `portfolio-bot/data.json` в GitHub → значок карандаша → поправь → **Commit changes**.
Через минуту бот сам обновится.
Если в `data.json` ошибка (пропущена запятая или кавычка), GitHub пришлёт письмо, а бот продолжит работать со старой версией.

Владельца бот узнаёт по нику из `data.json` (`owner.telegram`). Если сменишь ник в Telegram, поменяй его и там.
Ещё владельцы: впиши их ники в `owner.extra_owners`, например `"extra_owners": ["второй_ник"]`,
потом с того аккаунта открой бота и нажми /start. Заявки будут приходить всем владельцам, ответить может любой.

## Таймер для роликов и поиска заказов

Расписание GitHub Actions на бесплатном тарифе почти не срабатывает, поэтому ролики (11:00, 14:00, 17:00, 20:00 МСК)
и поиск заказов (каждый час с 8:17 до 23:17) запускает таймер Cloudflare в этом же боте. Ему нужен токен GitHub:

1. github.com → Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token.
2. Repository access: Only select repositories → `shorts-autopilot`.
3. Permissions → Repository permissions → Actions: Read and write. Больше ничего не нужно.
4. Скопировать токен и добавить его в репозиторий: Settings → Secrets and variables → Actions → New repository secret,
   имя `GH_DISPATCH_TOKEN`.
5. Actions → «Бот-портфолио» → Run workflow, чтобы бот получил токен.

Когда срок токена закончится, бот напишет в Telegram. Тогда надо создать новый токен и заменить секрет.
