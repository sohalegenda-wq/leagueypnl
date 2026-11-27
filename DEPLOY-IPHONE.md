# Развёртывание TPNL с iPhone

Все действия выполняются в Safari. GitHub запускает команды на своём стандартном Linux-раннере. В публичном репозитории этого проекта для такого workflow не нужен Codespaces. Подойдёт бесплатный план Cloudflare Workers и D1 в пределах его лимитов.

Если в Safari спрятана часть меню, откройте меню страницы слева от адреса и выберите «Запросить настольный веб-сайт». Убедитесь, что вошли в аккаунты, которым принадлежат репозиторий и база D1.

## 1. Найдите Account ID и адрес Worker

1. Войдите в [Cloudflare Dashboard](https://dash.cloudflare.com/) и выберите аккаунт, где создана D1.
2. Откройте **Compute & AI → Workers & Pages**. В разделе сведений об аккаунте скопируйте **Account ID** из 32 символов. В конфигурации проекта уже задан ID базы `99a552f9-d9eb-4104-9519-45a0a5057126` для `tpnl-coach-academy`. Для GitHub нужен именно **Account ID**.
3. Если Worker уже работает, на странице Worker скопируйте его действующий HTTPS-адрес из **Settings → Domains & Routes**. Если Worker ещё не создан, найдите или зарегистрируйте бесплатный поддомен аккаунта `workers.dev` в разделе **Workers & Pages**. Будущий адрес Worker будет вида `https://tpnl-coach-academy.<ваш-поддомен>.workers.dev`. Вставляйте только HTTPS-адрес, без пути `/telegram/webhook`. Workflow создаст Worker при первом развёртывании.

## 2. Создайте Cloudflare API Token

1. Откройте [Cloudflare API Tokens](https://dash.cloudflare.com/profile/api-tokens).
2. Нажмите **Create Token** → **Create Custom Token** → **Get started**.
3. Назовите токен, например `TPNL GitHub Actions`. В **Permissions** добавьте следующие строки. В зависимости от интерфейса уровень записи называется **Edit** или **Write**.

   | Область | Разрешение | Доступ |
   | --- | --- | --- |
   | Account | Account Settings | Read |
   | Account | Workers Scripts | Edit |
   | Account | D1 | Edit |

4. В **Account Resources** выберите **Include → Specific account** и укажите аккаунт с D1. Для адреса `workers.dev` разрешение на зоны не требуется. Поле ограничения по IP оставьте пустым, поскольку запуск будет идти с инфраструктуры GitHub.
5. Нажмите **Continue to summary** → **Create Token**. Скопируйте значение в GitHub Secret на следующем шаге. Cloudflare показывает значение при создании.

[Инструкция Cloudflare по созданию токена](https://developers.cloudflare.com/fundamentals/api/get-started/create-token/) · [Список разрешений](https://developers.cloudflare.com/fundamentals/api/reference/permissions/)

## 3. Добавьте GitHub Actions Secrets

Откройте [Secrets репозитория](https://github.com/sohalegenda-wq/leagueypnl/settings/secrets/actions). Для каждого значения нажмите **New repository secret**, заполните **Name** и **Secret**, затем нажмите **Add secret**. Существующие записи можно обновить кнопкой редактирования.

| Name | Что вставить |
| --- | --- |
| `CLOUDFLARE_API_TOKEN` | Только что созданный Cloudflare API Token |
| `CLOUDFLARE_ACCOUNT_ID` | Account ID аккаунта Cloudflare |
| `BOT_TOKEN` | Токен вашего бота от BotFather |
| `OWNER_ID` | Ваш числовой Telegram ID без @ и без пробелов |
| `PUBLIC_URL` | Публичный HTTPS-адрес Worker из шага 1 |
| `WEBHOOK_SECRET` | Если webhook уже настроен, укажите его действующий секрет. При первом запуске можно пропустить — workflow вычислит стабильный секрет из токена бота, сохраняя его только в Cloudflare и при настройке Telegram. |
| `CHANNEL_ID` | По желанию. Публичный `@username` канала или числовой ID `-100…`. Боту нужны права публикации. |
| `SUPPORT_URL` | По желанию. HTTPS-адрес страницы поддержки. |

Первые пять записей обязательны. Если `CHANNEL_ID` и `SUPPORT_URL` уже настроены в Cloudflare, пустые поля в GitHub сохранят существующие значения. Канал, заданный через команду «канал» в боте, по-прежнему имеет приоритет.

Если бота ещё нет, откройте [Telegram Web](https://web.telegram.org/), найдите официальный `@BotFather` и отправьте `/newbot`. Для нового бота с ещё не подключённым webhook можно узнать `OWNER_ID` через официальный Telegram API:

1. В Telegram Web отправьте новому боту `/start` со своего аккаунта.
2. В отдельной приватной вкладке Safari откройте `https://api.telegram.org/bot<ТОКЕН>/getUpdates`. Замените `<ТОКЕН>` своим токеном, включая двоеточие и без угловых скобок. Проверьте, что домен именно `api.telegram.org`.
3. Найдите сообщение `/start` от своего аккаунта и возьмите число из `message.from.id`. Закройте приватную вкладку. Не пересылайте адрес или снимок экрана с токеном.
4. Если у действующего бота уже есть webhook, возьмите числовой ID из своей сохранённой настройки `OWNER_ID`. Удалять webhook ради этой проверки не нужно.

[GitHub Actions Secrets](https://docs.github.com/en/actions/how-tos/write-workflows/choose-what-workflows-do/use-secrets) · [Telegram getUpdates](https://core.telegram.org/bots/api#getupdates)

## 4. Запустите и проверьте

1. Откройте [Deploy TPNL to Cloudflare](https://github.com/sohalegenda-wq/leagueypnl/actions/workflows/deploy.yml).
2. Нажмите **Run workflow**, выберите ветку **main** и подтвердите **Run workflow**. Если кнопки нет, проверьте, что вы вошли с правом записи. Если GitHub предлагает включить Actions для этого репозитория, включите их и откройте workflow снова.
3. Когда появится новый запуск, откройте его и нажмите **deploy**, чтобы увидеть шаги. Успешный запуск завершается зелёным значком. Перед миграциями workflow запускает TypeScript и тесты. После применения миграций он добавляет недостающие учебные записи, развёртывает Worker, проверяет реестр и запрашивает у Telegram подтверждение адреса webhook.
4. Откройте `PUBLIC_URL` в Safari. Должен отобразиться «Реестр тренеров». Затем отправьте боту `/start` в Telegram Web.

Повторный запуск применяет только новые миграции. Наполнение сохраняет прогресс и существующие записи. При развёртывании сохраняются переменные и секреты Cloudflare за пределами явно переданных значений. Строгий режим Wrangler останавливает развёртывание при конфликтах с удалённой конфигурацией. Telegram получает настройку webhook с сохранением ожидающих обновлений.

## Если запуск остановился

| Шаг | Что проверить в Safari |
| --- | --- |
| Check deployment settings | Сверьте названия обязательных Secrets и токен от BotFather. |
| Apply D1 migrations или Seed academy content | Сверьте Account ID, права D1 и принадлежность базы выбранному аккаунту. |
| Deploy Worker | Проверьте права Workers Scripts и наличие поддомена `workers.dev`. Если Wrangler сообщает о различиях с настройками Dashboard, сначала сравните их с `wrangler.toml`, чтобы сохранить действующую конфигурацию. |
| Register and verify Telegram webhook | Проверьте публичный адрес и что реестр открывается напрямую, без страницы авторизации или перенаправления. После исправления снова запустите workflow. |

[Запуск вручную в GitHub Actions](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow)
