import { createHmac } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { setTimeout } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'

export function required(env, name) {
  const value = env[name]?.trim()
  if (!value) throw new Error('Добавьте GitHub Actions Secret ' + name + '.')
  return value
}

export function httpsUrl(value, name, originOnly = false) {
  let url
  try {
    url = new URL(value)
  } catch {
    throw new Error(name + ' должен быть корректным HTTPS-адресом.')
  }
  if (url.protocol !== 'https:' || url.username || url.password ||
      (originOnly && (url.pathname !== '/' || url.search || url.hash))) {
    throw new Error(name + (originOnly ? ' должен содержать только HTTPS-адрес Worker без пути и параметров.' : ' должен быть HTTPS-адресом без логина и пароля.'))
  }
  return originOnly ? url.origin : url.href
}

export function telegramSettings(env) {
  const token = required(env, 'BOT_TOKEN')
  if (!/^\d+:[A-Za-z0-9_-]+$/.test(token)) throw new Error('Проверьте формат BOT_TOKEN.')
  const secret = env.WEBHOOK_SECRET?.trim() ||
    createHmac('sha256', token).update('tpnl-coach-academy:telegram-webhook:v1').digest('hex')
  if (!/^[A-Za-z0-9_-]{1,256}$/.test(secret)) {
    throw new Error('WEBHOOK_SECRET должен содержать от 1 до 256 латинских букв, цифр, дефисов или подчёркиваний.')
  }
  const origin = httpsUrl(required(env, 'PUBLIC_URL'), 'PUBLIC_URL', true)
  return { token, secret, origin, webhook: origin + '/telegram/webhook' }
}

export function deploymentSettings(env) {
  required(env, 'CLOUDFLARE_API_TOKEN')
  if (!/^[a-f0-9]{32}$/i.test(required(env, 'CLOUDFLARE_ACCOUNT_ID'))) {
    throw new Error('CLOUDFLARE_ACCOUNT_ID должен содержать 32 шестнадцатеричных символа.')
  }
  const telegram = telegramSettings(env)
  const owner = required(env, 'OWNER_ID')
  if (!/^[1-9]\d*$/.test(owner) || !Number.isSafeInteger(Number(owner))) {
    throw new Error('OWNER_ID должен быть числовым Telegram ID.')
  }
  const secrets = {
    BOT_TOKEN: telegram.token,
    OWNER_ID: owner,
    WEBHOOK_SECRET: telegram.secret,
    PUBLIC_URL: telegram.origin,
  }
  const channel = env.CHANNEL_ID?.trim()
  if (channel) {
    if (!/^(@[A-Za-z0-9_]{5,32}|-100\d{5,16})$/.test(channel)) throw new Error('Проверьте формат CHANNEL_ID.')
    secrets.CHANNEL_ID = channel
  }
  const support = env.SUPPORT_URL?.trim()
  if (support) secrets.SUPPORT_URL = httpsUrl(support, 'SUPPORT_URL')
  return secrets
}

export async function telegramApi(token, method, body, request = fetch) {
  let res
  let data
  try {
    res = await request('https://api.telegram.org/bot' + token + '/' + method, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(12000),
      redirect: 'error',
    })
    data = await res.json()
  } catch {
    throw new Error('Telegram API ' + method + ': не удалось прочитать ответ.')
  }
  if (!res.ok || !data?.ok) {
    throw new Error('Telegram API ' + method + ': HTTP ' + res.status + '. Проверьте токен, URL и настройки бота.')
  }
  return data.result
}

export async function configureWebhook(settings, request = fetch, sleep = setTimeout) {
  let ready = false
  for (let attempt = 0; attempt < 5 && !ready; attempt++) {
    try {
      const response = await request(settings.origin + '/', {
        signal: AbortSignal.timeout(8000), redirect: 'error', cache: 'no-store',
      })
      ready = response.ok && (await response.text()).includes('Реестр тренеров')
    } catch {
      ready = false
    }
    if (!ready && attempt < 4) await sleep(5000)
  }
  if (!ready) throw new Error('Реестр не ответил на PUBLIC_URL. Проверьте адрес и доступность Worker. Webhook не менялся.')
  await telegramApi(settings.token, 'setWebhook', {
    url: settings.webhook,
    secret_token: settings.secret,
    allowed_updates: ['message', 'callback_query'],
    max_connections: 1,
    drop_pending_updates: false,
  }, request)
  const info = await telegramApi(settings.token, 'getWebhookInfo', {}, request)
  if (info?.url !== settings.webhook) throw new Error('Telegram подтвердил другой адрес webhook.')
  console.log('Реестр доступен. Telegram подтвердил адрес webhook.')
}

function deploy(secrets) {
  const work = mkdtempSync(join(process.env.RUNNER_TEMP || tmpdir(), 'tpnl-deploy-'))
  try {
    const secretsFile = join(work, 'worker-secrets.json')
    writeFileSync(secretsFile, JSON.stringify(secrets), { mode: 0o600 })
    const result = spawnSync('node', [
      'node_modules/wrangler/bin/wrangler.js', 'deploy', '--strict', '--keep-vars', '--secrets-file', secretsFile,
    ], { stdio: 'inherit' })
    if (result.error || result.status !== 0) throw new Error('Cloudflare Worker не развёрнут. Проверьте предыдущие строки журнала.')
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

async function main(env, action) {
  if (action === 'check') {
    const secrets = deploymentSettings(env)
    await telegramApi(secrets.BOT_TOKEN, 'getMe', {})
    console.log('Настройки проверены. Токен бота принят Telegram.')
  } else if (action === 'deploy') {
    deploy(deploymentSettings(env))
  } else if (action === 'webhook') {
    await configureWebhook(telegramSettings(env))
  } else {
    throw new Error('Укажите check, deploy или webhook.')
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await main(process.env, process.argv[2])
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'Неизвестная ошибка развёртывания.')
    process.exitCode = 1
  }
}
