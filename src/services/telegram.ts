import type { Env } from '../database/db.ts'

export interface Button { text: string; callback_data?: string; url?: string }
export interface Person { id: number; username?: string }
export interface Message {
  message_id: number
  from?: Person
  chat: { id: number; type: string }
  text?: string
  caption?: string
  photo?: { file_id: string }[]
  document?: { file_id: string }
}
export interface Update {
  update_id: number
  message?: Message
  callback_query?: { id: string; from: Person; data?: string; message?: Message }
}

export class TelegramError extends Error {
  readonly code: number
  readonly retryAfter: number
  constructor(code: number, retryAfter: number) {
    super('Telegram API HTTP/API ' + code)
    this.code = code
    this.retryAfter = retryAfter
  }
}

export async function api<T>(env: Env, method: string, data: object): Promise<T> {
  let response: Response
  let payload: { ok: boolean; result: T; error_code?: number; parameters?: { retry_after?: number } }
  const multipart = data instanceof FormData
  try {
    response = await fetch('https://api.telegram.org/bot' + env.BOT_TOKEN + '/' + method, {
      method: 'POST', headers: multipart ? undefined : { 'Content-Type': 'application/json' },
      body: multipart ? data : JSON.stringify(data), signal: AbortSignal.timeout(9000),
    })
    payload = await response.json() as typeof payload
  } catch {
    throw new TelegramError(0, 0)
  }
  if (!response.ok || !payload.ok) {
    throw new TelegramError(payload.error_code ?? response.status, payload.parameters?.retry_after ?? 0)
  }
  return payload.result
}

export function pages(text: string, limit = 3600) {
  const result: string[] = []
  let rest = text
  while (rest.length > limit) {
    let at = rest.lastIndexOf('\n', limit)
    if (at < limit / 2) at = rest.lastIndexOf(' ', limit)
    if (at < limit / 2) at = limit
    if (/[\uD800-\uDBFF]/.test(rest.charAt(at - 1))) at--
    result.push(rest.slice(0, at))
    rest = rest.slice(at).trimStart()
  }
  if (rest) result.push(rest)
  return result
}

export const btn = (text: string, callback_data: string): Button => ({ text, callback_data })
export const link = (text: string, url: string): Button => ({ text, url })
export const inline = (buttons: Button[][]) => ({ inline_keyboard: buttons })

export async function send(env: Env, chat: string, text: string, buttons?: Button[][]) {
  const chunks = pages(text)
  for (const [index, chunk] of chunks.entries()) {
    await api(env, 'sendMessage', {
      chat_id: chat, text: chunk, link_preview_options: { is_disabled: true },
      reply_markup: index === chunks.length - 1 && buttons?.length ? inline(buttons) : undefined,
    })
  }
}
