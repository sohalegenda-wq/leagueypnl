import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { after, before, test } from 'node:test'
import { Miniflare } from 'miniflare'
import worker from '../src/index.ts'
import { all, now, one, run, type Env } from '../src/database/db.ts'
import { exactAnswer, grade, startExam, type Answer, type Course } from '../src/services/exams.ts'
import { publish } from '../src/services/publication.ts'
import { pages } from '../src/services/telegram.ts'

const runtime = new Miniflare({
  enableDevRegistry: false,
  workers: [{ config: {
    name: 'tpnl-test',
    compatibilityDate: '2026-01-01',
    env: { DB: { type: 'd1', id: 'tpnl-test' } },
    manifest: { mainModule: 'test.mjs', modules: {
      'test.mjs': { type: 'esm', contents: 'export default { fetch() { return new Response("ok") } }' },
    } },
  } }],
})
const originalFetch = globalThis.fetch
const sent: { method: string; chat_id?: string; text?: string; message_id?: number }[] = []
let simulate: '429' | 'unknown' | null = null
let id = 1000
let env: Env
const origin = 'https://academy.example'
const owner = 10
const reviewer = 20
const otherReviewer = 21
const student = 30
const rejected = 40

before(async () => {
  execFileSync(process.execPath, ['scripts/seed.mjs'])
  env = { DB: await runtime.getD1Database('DB') as unknown as D1Database,
    BOT_TOKEN: 'test-token', OWNER_ID: String(owner), WEBHOOK_SECRET: 'test-secret',
    CHANNEL_ID: '@test_channel', PUBLIC_URL: origin }
  const migration = readFileSync('migrations/0001_academy.sql', 'utf8').trim()
  const units = migration.split(/;(?=\s*(?:CREATE|INSERT INTO roles|$))/).map(unit => unit.trim()).filter(Boolean)
  await env.DB.batch(units.map(unit => env.DB.prepare(unit)))
  await seed()
  globalThis.fetch = async (input, init) => {
    const url = String(input)
    if (!url.startsWith('https://api.telegram.org/')) return originalFetch(input, init)
    const method = url.split('/').at(-1) ?? ''
    const data = init?.body instanceof FormData ? { chat_id: String(init.body.get('chat_id')) } : JSON.parse(String(init?.body))
    sent.push({ method, ...data })
    if (data.chat_id === '@test_channel' && method === 'sendMessage') {
      if (simulate === '429') return Response.json({ ok: false, error_code: 429, parameters: { retry_after: 30 } }, { status: 429 })
      if (simulate === 'unknown') throw new Error('simulated lost response')
    }
    return Response.json({ ok: true, result: { message_id: sent.length } })
  }
})

after(async () => {
  globalThis.fetch = originalFetch
  await runtime.dispose()
})

async function seed() {
  const statements = readFileSync('.generated/seed.sql', 'utf8').trim().split(/;\n(?=INSERT INTO)/)
  for (let i = 0; i < statements.length; i += 50) await env.DB.batch(statements.slice(i, i + 50).map(sql => env.DB.prepare(sql)))
}

const dispatch = (path: string, init?: RequestInit) => worker.fetch(new Request(origin + path, init), env)
const from = (telegram: number) => ({ id: telegram, username: 'test_user' + telegram })
const userId = async (telegram: number) => (await one<{ id: number }>(env, 'SELECT id FROM users WHERE telegram_id=?', String(telegram)))!.id
const last = () => sent.filter(record => record.method === 'sendMessage').at(-1)?.text ?? ''
const callback = (telegram: number, data: string, updateId?: number) => update(telegram, undefined, data, updateId)
const message = (telegram: number, text: string, updateId?: number) => update(telegram, text, undefined, updateId)

async function update(telegram: number, text?: string, data?: string, updateId = ++id, photo?: { file_id: string }[]) {
  const msg = { from: from(telegram), message_id: updateId, chat: { id: telegram, type: 'private' }, text, photo }
  const payload = { update_id: updateId, ...(data ? { callback_query: { id: String(updateId), from: from(telegram), message: msg, data } } : { message: msg }) }
  const response = await dispatch('/telegram/webhook', {
    method: 'POST', headers: { 'X-Telegram-Bot-Api-Secret-Token': env.WEBHOOK_SECRET }, body: JSON.stringify(payload),
  })
  assert.equal(response.status, 200, 'update ' + JSON.stringify(payload))
}

async function register(telegram: number, name: string) {
  await message(telegram, '/start')
  await message(telegram, name)
  await message(telegram, 'Начинающий тренер')
  await callback(telegram, 'skipclub')
  assert.match(last(), /Регистрация завершена/)
}

async function adminCommand(text: string) {
  await callback(owner, 'admininput')
  await message(owner, text)
}

test('банк, правила оценки, экранирование и идемпотентное наполнение', async () => {
  const counts = await one<Record<string, number>>(env, `SELECT (SELECT count(*) FROM lessons) lessons,
    (SELECT count(*) FROM questions) questions,(SELECT count(*) FROM practical_tasks) practice`)
  assert.deepEqual(counts, { lessons: 50, questions: 200, practice: 15 })
  await run(env, "UPDATE courses SET exam_minutes=55 WHERE id='D'")
  await seed()
  assert.equal((await one<Course>(env, "SELECT * FROM courses WHERE id='D'"))?.exam_minutes, 55)
  assert.deepEqual(grade(85, 95, 80), { total: 91, passed: true })
  assert.equal(grade(49, 100, 60).passed, false)
  assert.equal(grade(100, 49, 60).passed, false)
  assert.equal(exactAnswer([2, 0], [0, 2]), true)
  assert.equal(exactAnswer([2, 2], [0, 2]), false)
  assert.ok(pages('⚽'.repeat(11000)).every(p => p.length <= 3600))
})

test('регистрация, защита webhook, роли, повторные updates и курс', async () => {
  assert.equal((await dispatch('/telegram/webhook', { method: 'POST' })).status, 403)
  await register(owner, 'Администратор')
  await register(reviewer, 'Тактик')
  await register(otherReviewer, 'Аналитик')
  await register(student, 'ЛЕВ <Тренер>')
  await register(rejected, 'Новый тренер')
  const before = sent.length
  await message(student, '/start', 500)
  await message(student, '/start', 500)
  assert.equal(sent.length, before + 1)
  assert.equal((await one<{ count: number }>(env, 'SELECT count(*) count FROM users'))?.count, 5)
  await callback(student, 'admin')
  assert.match(last(), /Требуются права/)
  await callback(student, 'course:C')
  assert.match(last(), /недоступна/)
  await callback(student, 'start:D')
  assert.match(last(), /Для допуска/)
  await callback(student, 'lesson:1001:0')
  assert.match(last(), /Мяч в игре и за линией/)
  assert.match(last(), /Первоисточники/)
  for (let i = 1; i <= 10; i++) await callback(student, 'learned:' + (1000 + i) + ':0')
  await callback(student, 'learned:1001:0')
  await callback(student, 'profile')
  assert.match(last(), /D · 10\/10 \(100%\)/)
  await adminCommand('роль | ' + await userId(reviewer) + ' | reviewer | 1')
  await adminCommand('роль | ' + await userId(otherReviewer) + ' | reviewer | 1')
  await adminCommand('роль | ' + await userId(owner) + ' | reviewer | 1')
  await adminCommand('блок | ' + await userId(owner) + ' | 1')
  assert.match(last(), /недоступен/)
})

test('практика, вложения, эксклюзивная проверка, возврат и допуск', async () => {
  for (let t = 1001; t <= 1003; t++) {
    await callback(student, 'draft:' + t)
    let submission = (await one<{ id: number }>(env, 'SELECT max(id) id FROM submissions'))!.id
    await message(student, 'Расстановка и роли игроков')
    await update(student, undefined, undefined, ++id, [{ file_id: 'test-picture' }])
    await callback(student, 'sendwork:' + submission)
    await callback(reviewer, 'claimwork:' + submission)
    await callback(otherReviewer, 'claimwork:' + submission)
    assert.match(last(), /закреплена за другим/)
    await callback(reviewer, 'reviewpart:' + submission + ':2')
    assert.ok(sent.some(record => record.method === 'sendPhoto'))
    if (t === 1001) {
      await callback(reviewer, 'scorework:' + submission)
      await message(reviewer, 'доработать 15 10 10 10 5\nПокажите второй маршрут передачи.')
      await callback(student, 'task:' + t)
      assert.match(last(), /На доработке/)
      await callback(student, 'draft:' + t)
      submission = (await one<{ id: number }>(env, 'SELECT max(id) id FROM submissions'))!.id
      await message(student, 'Скорректированная работа и второй маршрут')
      await callback(student, 'sendwork:' + submission)
      await callback(reviewer, 'claimwork:' + submission)
    }
    await callback(reviewer, 'scorework:' + submission)
    await message(reviewer, 'принять 30 25 20 15 10\nАргументы, роли и критерии описаны.')
  }
  await callback(student, 'start:D')
  assert.match(last(), /вопрос 1\/12/)
})

test('экзамен, ручное оценивание, уникальная лицензия и апелляция', async () => {
  await run(env, 'UPDATE users SET rate_window=0,rate_count=0')
  const person = await userId(student)
  const attempt = (await one<{ id: number }>(env, 'SELECT id FROM exam_attempts WHERE user_id=?', person))!.id
  const answers = await all<Answer>(env, 'SELECT * FROM exam_answers WHERE attempt_id=? ORDER BY position', attempt)
  assert.equal(answers.length, 12)
  for (const answer of answers) {
    const base = attempt + ':' + answer.position + ':'
    const keys: number[] = JSON.parse(answer.answer_key)
    assert.doesNotMatch(last(), /Правильный ответ/)
    if (answer.kind === 'open') await message(student, 'Развёрнутый тактический ответ с условиями смены решения.')
    else if (answer.kind === 'multi') {
      for (const key of keys) await callback(student, 'toggle:' + base + key)
      await callback(student, 'pick:' + base + 'multi')
    } else await callback(student, 'pick:' + base + keys[0])
  }
  await callback(student, 'submitexam:' + attempt)
  assert.match(last(), /Ожидает проверки/)
  await callback(student, 'answers:' + attempt + ':1')
  assert.match(last(), /доступен после/)
  await callback(reviewer, 'claimexam:' + attempt)
  await callback(reviewer, 'scoreexam:' + attempt)
  await message(reviewer, 'одобрить 90 90\nАргументированная тренерская работа.')
  await callback(student, 'attempt:' + attempt)
  assert.match(last(), /Итог: 97\/100/)
  await callback(student, 'course:C')
  assert.match(last(), /Категория C/)
  await adminCommand('выдать | ' + person + ' | D | 100 | 100 | Повторный запрос')
  assert.equal((await one<{ count: number }>(env, 'SELECT count(*) count FROM licenses WHERE user_id=?', person))?.count, 1)
  await callback(student, 'appeal:' + attempt)
  assert.match(last(), /Опишите спорный результат/)
  await message(student, 'Прошу пояснить оценку открытого вопроса.')
  assert.match(last(), /Апелляция отправлена/)
  const appeal = (await one<{ id: number }>(env, 'SELECT id FROM appeals WHERE user_id=?', person))!.id
  await adminCommand('решить | ' + appeal + ' | Оценка подтверждена после разбора.')
  await callback(student, 'appeals')
  assert.match(last(), /Оценка подтверждена после разбора/)
})

test('реестр, согласие, сертификат и очередь публикаций', async () => {
  const person = await userId(student)
  const record = (await one<{ id: number }>(env, 'SELECT id FROM licenses WHERE user_id=?', person))!
  const path = '/license/TPNL-D-' + String(record.id).padStart(6, '0')
  assert.equal((await dispatch(path)).status, 404)
  await callback(student, 'privatecert:' + record.id)
  assert.equal(sent.at(-1)?.method, 'sendDocument')
  await publish(env)
  assert.equal(sent.filter(item => item.chat_id === '@test_channel').length, 0)
  await callback(student, 'consent:yes')
  const html = await (await dispatch('/?q=' + encodeURIComponent('лев') + '&category=D')).text()
  assert.match(html, /ЛЕВ &lt;Тренер&gt;/)
  assert.doesNotMatch(html, /test_user|<Тренер>/)
  const svg = await dispatch(path + '/certificate.svg')
  assert.equal(svg.headers.get('Content-Type'), 'image/svg+xml; charset=utf-8')
  assert.match(await svg.text(), /ЛЕВ &lt;Тренер&gt;/)
  assert.equal((await dispatch(path, { method: 'HEAD' })).body, null)
  simulate = '429'
  await publish(env)
  assert.equal((await one<{ status: string }>(env, 'SELECT status FROM publication_outbox WHERE license_id=?', record.id))?.status, 'queued')
  await run(env, 'UPDATE publication_outbox SET next_at=? WHERE license_id=?', now() - 1, record.id)
  simulate = 'unknown'
  await publish(env)
  assert.equal((await one<{ status: string }>(env, 'SELECT status FROM publication_outbox WHERE license_id=?', record.id))?.status, 'uncertain')
  simulate = null
  await adminCommand('публикация | ' + path.slice('/license/'.length) + ' | повтор')
  await Promise.all([publish(env), publish(env)])
  assert.equal(sent.filter(item => item.chat_id === '@test_channel' && item.method === 'sendMessage').length, 3)
  await publish(env)
  assert.equal(sent.filter(item => item.chat_id === '@test_channel' && item.method === 'sendMessage').length, 3)
  await adminCommand('статус | ' + path.slice('/license/'.length) + ' | revoked | Тест отзыва')
  assert.match(await (await dispatch(path)).text(), /Отозвана/)
  await callback(student, 'consent:no')
  assert.equal((await dispatch(path + '/certificate.svg')).status, 404)
  assert.ok(sent.some(item => item.method === 'deleteMessage'))
})

test('истёкшая попытка, запрет самопроверки и удаление профиля', async () => {
  const person = await userId(rejected)
  const t = now()
  await run(env, "INSERT INTO exam_attempts(user_id,course,status,started_at,deadline,pass_score) VALUES(?,'D','active',?,?,60)", person, t - 120, t - 1)
  const course = (await one<Course>(env, "SELECT * FROM courses WHERE id='D'"))!
  assert.match((await startExam(env, person, course)).error ?? '', /24 часа/)
  const mine = await userId(reviewer)
  const result = await run(env, "INSERT INTO submissions(user_id,task_id,status,created_at) VALUES(?,1001,'pending',?)", mine, t)
  await callback(reviewer, 'claimwork:' + result.meta.last_row_id)
  assert.match(last(), /недоступна/)
  await message(rejected, '/delete')
  await callback(rejected, 'deleteconfirm')
  assert.equal(await one(env, 'SELECT 1 FROM users WHERE id=?', person), null)
  assert.equal(await one(env, 'SELECT 1 FROM exam_attempts WHERE user_id=?', person), null)
})
