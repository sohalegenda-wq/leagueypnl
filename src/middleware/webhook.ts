import { now, one, run, type Env, type User } from '../database/db.ts'
import { bot } from '../handlers/bot.ts'
import { context } from '../handlers/context.ts'
import { secureEqual } from '../services/access.ts'
import { api, TelegramError, type Update } from '../services/telegram.ts'

export async function webhook(request: Request, env: Env) {
  if (request.method !== 'POST') return new Response('Method not allowed', { status: 405, headers: { Allow: 'POST' } })
  if (!secureEqual(request.headers.get('X-Telegram-Bot-Api-Secret-Token') ?? '', env.WEBHOOK_SECRET)) {
    return new Response('Forbidden', { status: 403 })
  }
  if (Number(request.headers.get('content-length')) > 100000) return new Response('Payload too large', { status: 413 })
  let update: Update
  try {
    const body = await request.text()
    if (body.length > 100000) return new Response('Payload too large', { status: 413 })
    update = JSON.parse(body)
  } catch {
    return new Response('Invalid JSON', { status: 400 })
  }
  if (!update || !Number.isSafeInteger(update.update_id)) return new Response('Invalid update', { status: 400 })
  const callback = update.callback_query
  const message = callback ? callback.message : update.message
  const from = callback ? callback.from : message?.from
  if (message?.chat?.type !== 'private' || !from || !Number.isSafeInteger(from.id) || from.id <= 0 || message.chat.id !== from.id) {
    return new Response('OK')
  }
  const actor = String(from.id)
  const at = now()
  if (await one(env, 'SELECT 1 FROM processed_updates WHERE update_id=? AND done=1', update.update_id)) return new Response('OK')
  const token = crypto.randomUUID()
  const lock = await run(env, `INSERT INTO user_locks(telegram_id,token,expires_at) VALUES(?,?,?)
    ON CONFLICT(telegram_id) DO UPDATE SET token=excluded.token,expires_at=excluded.expires_at WHERE user_locks.expires_at<=?`, actor, token, at + 100, at)
  if (!lock.meta.changes) return new Response('Retry', { status: 503 })
  try {
    const claim = await run(env, `INSERT INTO processed_updates(update_id,started_at) VALUES(?,?)
      ON CONFLICT(update_id) DO UPDATE SET started_at=excluded.started_at WHERE processed_updates.done=0`, update.update_id, at)
    if (!claim.meta.changes) return new Response('OK')
    const user = await one<User>(env, `INSERT INTO users(telegram_id,username,rate_window,rate_count) VALUES(?,?,?,1)
      ON CONFLICT(telegram_id) DO UPDATE SET username=excluded.username,rate_window=excluded.rate_window,
      rate_count=CASE WHEN users.rate_window=excluded.rate_window THEN users.rate_count+1 ELSE 1 END RETURNING *`,
    actor, typeof from.username === 'string' ? from.username.slice(0, 64) : null, Math.floor(at / 60))
    if (!user) throw new Error('Unable to load Telegram profile')
    const throttled = user.rate_count > 60
    if (!throttled && callback && typeof callback.id === 'string') {
      try { await api(env, 'answerCallbackQuery', { callback_query_id: callback.id }) } catch { /* expired callbacks need no acknowledgement */ }
    }
    if (!throttled) {
      const data = typeof callback?.data === 'string' && callback.data.length <= 64 ? callback.data : undefined
      try {
        await bot(context(env, user, new URL(request.url).origin, update.update_id, callback ? undefined : message), data)
      } catch (error) {
        if (!(error instanceof TelegramError)) throw error
        console.warn(error.message)
      }
    }
    await run(env, 'UPDATE processed_updates SET done=1 WHERE update_id=?', update.update_id)
    return new Response('OK')
  } finally {
    await run(env, 'DELETE FROM user_locks WHERE telegram_id=? AND token=?', actor, token)
  }
}
