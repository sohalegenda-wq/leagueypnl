# Запуск TPNL — Coach Academy

Нужны Git, Node.js 22.13 или новее и аккаунты Telegram, Cloudflare и GitHub. Команды предназначены для PowerShell на Windows.

## 1. Бот и канал в Telegram

1. Откройте [@BotFather](https://t.me/BotFather), отправьте `/newbot` и задайте название и уникальный username. Сохраните выданный токен в защищённом месте.
2. Отправьте новому боту `/start`. Если не знаете свой числовой Telegram ID, выполните команды до подключения webhook. Последняя команда выводит только ID отправителей. Выберите ID своего сообщения.

```powershell
$tpnlToken = [System.Net.NetworkCredential]::new('', (Read-Host 'Токен бота' -AsSecureString)).Password
$tpnlApi = "https://api.telegram.org/bot$tpnlToken"
$tpnlUpdates = Invoke-RestMethod "$tpnlApi/getUpdates"
$tpnlUpdates.result | ForEach-Object { $_.message.from.id } | Where-Object { $_ } | Select-Object -Unique
```

3. Создайте отдельный канал академии. В настройках канала откройте «Администраторы» и добавьте бота с правами публиковать и удалять сообщения. Для публичного канала подходит `@имя_канала`. Для закрытого нужен числовой ID `-100…`. Его можно найти в `channel_post.chat.id` ответа `getUpdates` после пробной записи в канале, пока webhook не подключён.

[Документация Telegram](https://core.telegram.org/bots/tutorial)

## 2. Репозиторий GitHub

```powershell
git clone https://github.com/sohalegenda-wq/leagueypnl.git
Set-Location leagueypnl
npm ci
npm run typecheck
npm test
```

Для своего репозитория нажмите **New repository** на GitHub, выберите видимость и создайте пустой репозиторий. Скопируйте HTTPS-адрес, добавьте его как второй remote и загрузите исходники.

```powershell
git remote add academy https://github.com/YOUR-ACCOUNT/YOUR-REPOSITORY.git
git push academy main
```

## 3. База, привязка и Worker

Создайте аккаунт в [Cloudflare Dashboard](https://dash.cloudflare.com/). Затем из папки проекта выполните:

```powershell
npx wrangler login
npx wrangler d1 create tpnl-coach-academy
```

В `wrangler.toml` замените `database_id` на ID базы из ответа. Оставьте имя базы `tpnl-coach-academy` и привязку `DB`. Если выбрали другое имя базы, обновите его также в командах `seed:local` и `seed:remote` в package.json.

```powershell
npx wrangler d1 migrations apply tpnl-coach-academy --remote
npm run seed:remote
npm run deploy
```

Последняя команда создаёт Worker и печатает его HTTPS-адрес. Сохраните адрес без завершающего слеша. Повторное наполнение добавляет отсутствующие учебные записи и сохраняет пользовательские данные и правки.

### Действия в Dashboard

- **Storage & databases → D1 → Create database**. Укажите `tpnl-coach-academy` и скопируйте ID базы.
- **Workers & Pages → Create application → Worker**. Можно импортировать существующий репозиторий из GitHub и указать `npm run deploy` как команду публикации. При импорте в ветке должна быть конфигурация с ID базы.
- **Worker → Bindings → Add binding → D1 database**. Имя переменной `DB`, значение — созданная база. Wrangler задаёт ту же привязку из конфигурации.
- Для миграций и наполнения запустите команды Wrangler из этого раздела. Для фоновых публикаций проверьте **Triggers → Cron Triggers**. В проекте используется `*/5 * * * *`.

[Руководство Cloudflare D1](https://developers.cloudflare.com/d1/get-started/) · [Команды Wrangler](https://developers.cloudflare.com/d1/wrangler-commands/)

## 4. Секреты и настройки

Команды запрашивают значения интерактивно. `BOT_TOKEN` — токен BotFather, `OWNER_ID` — ваш Telegram ID. Для `WEBHOOK_SECRET` сгенерируйте строку командой `[Guid]::NewGuid().ToString('N')`. В `PUBLIC_URL` запишите HTTPS-адрес Worker, в `CHANNEL_ID` — адрес или ID канала.

```powershell
npx wrangler secret put BOT_TOKEN
npx wrangler secret put OWNER_ID
npx wrangler secret put WEBHOOK_SECRET
npx wrangler secret put PUBLIC_URL
npx wrangler secret put CHANNEL_ID
```

В Dashboard используйте **Worker → Settings → Variables and Secrets → Add** и тип **Secret**. По желанию добавьте `SUPPORT_URL` для отдельной страницы поддержки. Без него владелец получает обращения в боте. Локальные значения можно хранить в игнорируемом Git файле `.dev.vars`, созданном из `.dev.vars.example`. [Cloudflare Secrets](https://developers.cloudflare.com/workers/configuration/secrets/)

## 5. Webhook Telegram

Введите те же токен и секрет, которые сохранили в Worker.

```powershell
$tpnlToken = [System.Net.NetworkCredential]::new('', (Read-Host 'Токен бота' -AsSecureString)).Password
$tpnlSecret = [System.Net.NetworkCredential]::new('', (Read-Host 'WEBHOOK_SECRET' -AsSecureString)).Password
$tpnlWorker = (Read-Host 'Публичный HTTPS-адрес Worker').TrimEnd('/')
$tpnlApi = "https://api.telegram.org/bot$tpnlToken"
$tpnlWebhook = @{
  url = "$tpnlWorker/telegram/webhook"
  secret_token = $tpnlSecret
  allowed_updates = @('message', 'callback_query')
  max_connections = 1
} | ConvertTo-Json -Compress
Invoke-RestMethod -Method Post -Uri "$tpnlApi/setWebhook" -ContentType 'application/json' -Body $tpnlWebhook
Invoke-RestMethod -Uri "$tpnlApi/getWebhookInfo"
Remove-Variable tpnlToken,tpnlSecret,tpnlWebhook,tpnlApi
```

[Telegram Bot API · setWebhook](https://core.telegram.org/bots/api#setwebhook)

## 6. Проверка и назначение лицензера

1. Откройте HTTPS-адрес Worker. Должна появиться форма поиска в реестре.
2. Отправьте `/start` в личном чате с ботом. Зарегистрируйтесь, откройте категорию D и отметьте урок изученным. Для допуска должны потребоваться все уроки и три одобренные работы.
3. Владелец увидит «Административную панель». Первый лицензер регистрируется и сообщает вам число из своего TPNL ID. В панели откройте «Команды управления» и введите `роль | 7 | reviewer | 1`, заменив `7` на его число. После `/menu` он увидит «Кабинет лицензера».
4. Для проверки публикации воспользуйтесь тестовым профилем и тестовым каналом. Выдайте тестовую D с причиной, включите согласие и дождитесь Cron. Проверьте ссылку, затем отзовите согласие и убедитесь, что запись исчезла из реестра.

## 7. Обновления и журналы

```powershell
git pull --ff-only
npm ci
npm run typecheck
npm test
npx wrangler d1 migrations apply tpnl-coach-academy --remote
npm run seed:remote
npm run deploy
npx wrangler tail
```

Сохраняйте ID своей D1 в локальном `wrangler.toml` при обновлении. В Dashboard журнал находится в **Worker → Observability → Logs**.

- **Webhook 403**. Сверьте секрет Telegram с секретом Worker.
- **Telegram не отвечает**. Проверьте `getWebhookInfo`, путь `/telegram/webhook`, значение `BOT_TOKEN` и журналы.
- **503 от Worker**. Проверьте привязку `DB`, ID базы и удалённые миграции.
- **Курсов нет**. Проверьте имя D1 и запустите `npm run seed:remote`.
- **Публикация не появляется**. Проверьте согласие, `PUBLIC_URL`, `CHANNEL_ID`, права бота и очередь. Для неопределённой отправки сначала проверьте сам канал. Если запись есть, введите `публикация | TPNL-D-000001 | подтвердить | 123` с ID сообщения. Если записи нет, используйте `публикация | TPNL-D-000001 | повтор`.

## 8. Резервная копия

```powershell
$tpnlBackup = "tpnl-d1-$(Get-Date -Format yyyy-MM-dd-HHmm).sql"
npx wrangler d1 export tpnl-coach-academy --remote --output=$tpnlBackup
```

Храните архив отдельно от GitHub с ограниченным доступом. Для проверки восстановления примените архив на отдельной тестовой D1 командой `npx wrangler d1 execute ИМЯ-ТЕСТОВОЙ-БАЗЫ --remote --file=ПУТЬ-К-АРХИВУ`. Cloudflare также предоставляет историю восстановления D1 Time Travel. [Экспорт D1](https://developers.cloudflare.com/d1/wrangler-commands/#d1-export)
