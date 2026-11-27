import type { Env, User } from '../database/db.ts'
import { send, type Button, type Message } from '../services/telegram.ts'

export interface Context {
  env: Env
  user: User
  message?: Message
  origin: string
  updateId: number
  say: (text: string, buttons?: Button[][]) => Promise<void>
}

export function context(env: Env, user: User, origin: string, updateId: number, message?: Message): Context {
  return { env, user, origin, updateId, message, say: (text, buttons) => send(env, user.telegram_id, text, buttons) }
}

export const positiveId = (value = '') => /^\d{1,12}$/.test(value) ? Number(value) : 0
