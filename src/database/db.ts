export interface Env {
  DB: D1Database
  BOT_TOKEN: string
  OWNER_ID: string
  WEBHOOK_SECRET: string
  PUBLIC_URL?: string
  CHANNEL_ID?: string
  SUPPORT_URL?: string
}

export interface User {
  id: number
  telegram_id: string
  name: string | null
  username: string | null
  experience: string | null
  club: string | null
  registered_at: number | null
  consent: number
  blocked: number
  state: string
  state_data: string
  rate_window: number
  rate_count: number
}

export type Param = string | number | null

export const stmt = (env: Env, sql: string, ...args: Param[]) => env.DB.prepare(sql).bind(...args)
export const one = <T>(env: Env, sql: string, ...args: Param[]) => stmt(env, sql, ...args).first<T>()
export const all = async <T>(env: Env, sql: string, ...args: Param[]) =>
  (await stmt(env, sql, ...args).all<T>()).results
export const run = (env: Env, sql: string, ...args: Param[]) => stmt(env, sql, ...args).run()
export const searchKey = (value: string) => value.normalize('NFKC').toLocaleLowerCase('ru-RU')
export const now = () => Math.floor(Date.now() / 1000)
export const date = (ts: number) => new Date(ts * 1000).toLocaleString('ru-RU', { timeZone: 'UTC' }) + ' UTC'
export const number = (course: string, id: number) => 'TPNL-' + course + '-' + String(id).padStart(6, '0')

export async function setState(env: Env, user: User, state = '', data = '') {
  await run(env, 'UPDATE users SET state=?,state_data=? WHERE id=?', state, data, user.id)
}
