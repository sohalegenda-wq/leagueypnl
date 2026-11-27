import { one, type Env, type User } from '../database/db.ts'

export const isOwner = (env: Env, user: User) => user.telegram_id === env.OWNER_ID

export async function access(env: Env, user: User, role: 'admin' | 'reviewer') {
  if (!user.registered_at || user.blocked) return false
  if (role === 'admin' && isOwner(env, user)) return true
  return Boolean(await one(env, 'SELECT 1 FROM user_roles WHERE user_id=? AND role=?', user.id, role))
}

export function secureEqual(left: string, right: string) {
  if (!left || !right || left.length !== right.length) return false
  let diff = 0
  for (let i = 0; i < left.length; i++) diff |= left.charCodeAt(i) ^ right.charCodeAt(i)
  return diff === 0
}

export function publicBase(env: Env, fallback: string) {
  return (env.PUBLIC_URL || fallback).replace(/\/+$/, '')
}
