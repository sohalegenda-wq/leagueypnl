import { all, date, now, number, one, run, stmt, type Env } from '../database/db.ts'
import { api, link, TelegramError } from './telegram.ts'

export interface License {
  id: number; course: string; holder: string; issued_at: number; theory: number; practical: number
  total: number; reviewer: string; status: 'valid' | 'revoked'
}
export const publicFields = `l.id,l.course,l.holder,l.issued_at,l.theory,l.practical,l.total,l.status,
  CASE WHEN l.manual_reason IS NOT NULL THEN 'Администрация TPNL' ELSE 'Лицензер TPNL' END AS reviewer`
export const statusText = (status: License['status']) => status === 'valid' ? 'Действительна' : 'Отозвана'
export const licensePath = (license: License) => '/license/' + number(license.course, license.id)
export const licenseText = (license: License) => [
  'Тренер: ' + license.holder, 'Категория: ' + license.course, 'Теория: ' + license.theory + '/100',
  'Практика: ' + license.practical + '/100', 'Итоговый результат: ' + license.total + '/100',
  'Номер: ' + number(license.course, license.id), 'Лицензер: ' + license.reviewer,
  'Дата выдачи: ' + date(license.issued_at), 'Статус: ' + statusText(license.status),
].join('\n')

export async function changeConsent(env: Env, userId: number, consent: boolean) {
  await env.DB.batch([
    stmt(env, 'UPDATE users SET consent=? WHERE id=?', Number(consent), userId),
    consent
      ? stmt(env, `INSERT INTO publication_outbox(license_id,next_at) SELECT id,? FROM licenses WHERE user_id=? AND status='valid'
          ON CONFLICT(license_id) DO UPDATE SET status='queued',next_at=excluded.next_at
          WHERE publication_outbox.status='cancelled' AND publication_outbox.message_id IS NULL`, now(), userId)
      : stmt(env, `UPDATE publication_outbox SET status='cancelled' WHERE status='queued'
          AND license_id IN (SELECT id FROM licenses WHERE user_id=?)`, userId),
  ])
}

export async function removeChannelPosts(env: Env, userId: number) {
  const posts = await all<{ license_id: number; channel: string; message_id: number }>(env, `SELECT p.license_id,p.channel,p.message_id
    FROM publication_outbox p JOIN licenses l ON l.id=p.license_id WHERE l.user_id=? AND p.status='sent'`, userId)
  let unresolved = 0
  for (const post of posts) {
    try {
      await api(env, 'deleteMessage', { chat_id: post.channel, message_id: post.message_id })
      await run(env, "UPDATE publication_outbox SET status='cancelled' WHERE license_id=? AND status='sent'", post.license_id)
    } catch {
      unresolved++
    }
  }
  return unresolved
}

export async function publish(env: Env) {
  const at = now()
  await run(env, `UPDATE publication_outbox SET status='uncertain',last_error='Истёк срок подтверждения отправки'
    WHERE status='sending' AND started_at<?`, at - 120)
  const channel = (await one<{ value: string }>(env, "SELECT value FROM settings WHERE key='channel'"))?.value || env.CHANNEL_ID
  if (!channel || !env.PUBLIC_URL?.startsWith('https://')) return
  const ready = await all<{ license_id: number }>(env, `SELECT p.license_id FROM publication_outbox p JOIN licenses l ON l.id=p.license_id
    JOIN users u ON u.id=l.user_id WHERE p.status='queued' AND p.next_at<=? AND l.status='valid' AND u.consent=1 ORDER BY p.next_at LIMIT 8`, at)
  for (const item of ready) {
    const claim = await run(env, `UPDATE publication_outbox SET status='sending',started_at=?,tries=tries+1,channel=?
      WHERE license_id=? AND status='queued' AND next_at<=?
      AND EXISTS(SELECT 1 FROM licenses l JOIN users u ON u.id=l.user_id
        WHERE l.id=license_id AND l.status='valid' AND u.consent=1)`, at, channel, item.license_id, at)
    if (!claim.meta.changes) continue
    const license = await one<License>(env, `SELECT ${publicFields} FROM licenses l JOIN users u ON u.id=l.user_id WHERE l.id=? AND l.status='valid' AND u.consent=1`, item.license_id)
    if (!license) {
      await run(env, "UPDATE publication_outbox SET status='cancelled' WHERE license_id=?", item.license_id)
      continue
    }
    try {
      const message = await api<{ message_id: number }>(env, 'sendMessage', {
        chat_id: channel,
        text: 'TPNL — COACH ACADEMY\n\nОФИЦИАЛЬНАЯ ВЫДАЧА ЛИЦЕНЗИИ TPNL\n\n' + licenseText(license) +
          '\n\nЛицензия внесена в реестр TPNL Coach Academy.',
        reply_markup: { inline_keyboard: [[link('Проверить подлинность', env.PUBLIC_URL.replace(/\/+$/, '') + licensePath(license))]] },
      })
      await run(env, "UPDATE publication_outbox SET status='sent',message_id=?,last_error=NULL WHERE license_id=?", message.message_id, item.license_id)
      if (!await one(env, `SELECT 1 FROM licenses l JOIN users u ON u.id=l.user_id WHERE l.id=? AND u.consent=1`, item.license_id)) {
        await api(env, 'deleteMessage', { chat_id: channel, message_id: message.message_id })
        await run(env, "UPDATE publication_outbox SET status='cancelled' WHERE license_id=?", item.license_id)
      }
    } catch (error) {
      const confirmedRejection = error instanceof TelegramError && [400, 401, 403, 404, 429].includes(error.code)
      const delay = error instanceof TelegramError ? Math.max(300, error.retryAfter) : 300
      await run(env, `UPDATE publication_outbox SET status=?,next_at=?,last_error=? WHERE license_id=? AND status='sending'`,
        confirmedRejection ? 'queued' : 'uncertain', at + delay, error instanceof TelegramError ? error.message : 'Отправка не подтверждена', item.license_id)
    }
  }
}
