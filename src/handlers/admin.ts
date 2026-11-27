import { all, now, one, run, searchKey, setState, stmt } from '../database/db.ts'
import { menu } from '../keyboards/menu.ts'
import { access, isOwner } from '../services/access.ts'
import { courseAccess, grade } from '../services/exams.ts'
import { btn } from '../services/telegram.ts'
import { positiveId, type Context } from './context.ts'

const help = `Команды панели — отправьте одну строку; разделитель полей — |. Идентификатор пользователя — число из TPNL ID.
найти | имя или ID
блок | ID | 1 или 0
роль | ID | admin или reviewer | 1 или 0
курс | категория | название | проходной балл | минуты
урок | ID (0 для нового) | категория | название | ключи источников через запятую
Со следующей строки — полный текст урока.
скрыть-урок | ID
вопрос | ID (0 для нового) | категория | single, multi, case или open | вопрос | пояснение | +верный | -неверный | …
скрыть-вопрос | ID
выдать | ID | категория | теория | практика | причина
статус | номер лицензии | valid или revoked | причина
решить | номер апелляции | ответ
канал | @имя или -100…
новость | сообщение
рассылка | сообщение во входящие всех тренеров
ответ | ID | сообщение поддержки
публикация | номер лицензии | повтор или подтвердить | ID сообщения (для подтверждения)
источники`

const simpleCategories = /^[DCBAS]$/
const whole = (value: string, min: number, max: number) => /^\d+$/.test(value) && Number(value) >= min && Number(value) <= max
const licenseMatch = (value: string) => /^TPNL-([DCBAS])-(\d{6,12})$/.exec(value.toUpperCase())

export async function admin(c: Context, action: string) {
  if (!['admin', 'admininput', 'adminstats', 'adminaudit', 'adminappeals', 'adminexams', 'adminoutbox'].includes(action)) return false
  const { env, user } = c
  if (!await access(env, user, 'admin')) return c.say('Требуются права администратора.')
  if (action === 'admininput') {
    await setState(env, user, 'admin-command')
    return c.say(help, [[btn('К панели', 'admin')], [menu()]])
  }
  if (action === 'adminstats') {
    const stats = await one<{ total: number; licenses: number; pending: number; exams: number }>(env, `SELECT
      (SELECT count(*) FROM users WHERE registered_at IS NOT NULL) total, (SELECT count(*) FROM licenses WHERE status='valid') licenses,
      (SELECT count(*) FROM submissions WHERE status IN ('pending','claimed')) pending, (SELECT count(*) FROM exam_attempts) exams`)
    if (!stats) return c.say('Статистика пока недоступна.')
    return c.say('Тренеры: ' + stats.total + '\nДействующие лицензии: ' + stats.licenses + '\nРаботы на проверке: ' + stats.pending + '\nЭкзаменационные попытки: ' + stats.exams, [[btn('К панели', 'admin')]])
  }
  if (action === 'adminaudit') {
    const rows = await all<{ actor_id: number | null; action: string; target: string; created_at: number }>(env,
      'SELECT * FROM audit_logs ORDER BY id DESC LIMIT 18')
    return c.say('Журнал действий\n' + (rows.map(r => new Date(r.created_at * 1000).toISOString() +
      ' · #' + (r.actor_id ?? '—') + ' · ' + r.action + ' · ' + r.target).join('\n') || 'Пока пусто.'), [[btn('К панели', 'admin')]])
  }
  if (action === 'adminappeals') {
    const rows = await all<{ id: number; attempt_id: number; body: string }>(env, "SELECT * FROM appeals WHERE status='pending' ORDER BY id LIMIT 10")
    return c.say('Открытые апелляции\n\n' + (rows.map(r => '№' + r.id + ' · экзамен №' + r.attempt_id + '\n' + r.body).join('\n\n') || 'Очередь пуста.'), [[btn('Ввести решение', 'admininput')], [btn('К панели', 'admin')]])
  }
  if (action === 'adminexams') {
    const rows = await all<{ id: number; user_id: number; course: string; status: string; theory: number | null; practical: number | null; total: number | null }>(env, 'SELECT * FROM exam_attempts ORDER BY id DESC LIMIT 20')
    const states: Record<string, string> = { active: 'в процессе', pending: 'в очереди', claimed: 'на проверке', passed: 'сдан', failed: 'не сдан' }
    return c.say('Последние экзамены\n' + (rows.map(r => '№' + r.id + ' · ' + r.course + ' · тренер #' + r.user_id +
      ' · ' + states[r.status] + ' · теория ' + (r.theory ?? '—') + ' / практика ' + (r.practical ?? '—') + ' / итог ' + (r.total ?? '—')).join('\n') || 'Попыток пока нет.'),
    [[btn('К панели', 'admin')]])
  }
  if (action === 'adminoutbox') {
    const rows = await all<{ license_id: number; course: string; status: string; tries: number; last_error: string | null }>(env, `
      SELECT p.*,l.course FROM publication_outbox p JOIN licenses l ON l.id=p.license_id
      WHERE p.status IN ('queued','uncertain','sending') ORDER BY p.status='uncertain' DESC,p.next_at LIMIT 20`)
    return c.say('Очередь публикаций\n' + (rows.map(r => 'TPNL-' + r.course + '-' + String(r.license_id).padStart(6, '0') +
      ' · ' + r.status + ' · попыток ' + r.tries + (r.last_error ? ' · ' + r.last_error : '')).join('\n') || 'Очередь пуста.') +
      '\n\nПри неопределённом статусе проверьте сам канал перед повтором.', [[btn('Ввести решение', 'admininput')], [btn('К панели', 'admin')]])
  }
  await setState(env, user)
  return c.say('Административная панель', [
    [btn('Команды управления', 'admininput'), btn('Статистика', 'adminstats')],
    [btn('Журнал действий', 'adminaudit'), btn('Апелляции', 'adminappeals')],
    [btn('Результаты экзаменов', 'adminexams'), btn('Публикации', 'adminoutbox')], [menu()],
  ])
}

export async function adminCommand(c: Context, text: string) {
  const { env, user } = c
  if (!await access(env, user, 'admin')) return c.say('Требуются права администратора.')
  const [line, ...rest] = text.trim().split('\n')
  const [action, a = '', b = '', d = '', e = '', f = '', ...options] = line.split('|').map(part => part.trim())
  const tail = rest.join('\n').trim()
  const fullValue = [line.slice(line.indexOf('|') + 1).trim(), tail].filter(Boolean).join('\n')
  const id = positiveId(a)
  const at = now()
  const owner = isOwner(env, user)
  const audit = (target: string) => stmt(env, 'INSERT INTO audit_logs(actor_id,action,target,created_at) VALUES(?,?,?,?)',
    user.id, action, target, at)
  async function change(statement: D1PreparedStatement, target: string) {
    const [result] = await env.DB.batch([statement, audit(target)])
    await c.say(result.meta.changes ? 'Изменение сохранено.' : 'Подходящая запись не найдена или условия изменения не выполнены.', [[btn('К панели', 'admin')]])
  }
  if (action === 'источники') {
    const sources = await all<{ id: string; title: string }>(env, 'SELECT id,title FROM sources ORDER BY id')
    return c.say(sources.map(s => s.id + ' — ' + s.title).join('\n') || 'Источники ещё не загружены.')
  }
  if (action === 'найти' && a) {
    const rows = await all<{ id: number; name: string; blocked: number; roles: string | null }>(env,
      `SELECT u.id,u.name,u.blocked,(SELECT group_concat(role) FROM user_roles WHERE user_id=u.id) roles FROM users u
       WHERE u.registered_at IS NOT NULL AND (u.id=? OR instr(u.name_search,?)>0) ORDER BY u.id LIMIT 20`, id, searchKey(a.slice(0, 80)))
    return c.say(rows.map(r => '#' + r.id + ' · ' + r.name + ' · ' + (r.roles || 'тренер') + (r.blocked ? ' · заблокирован' : '')).join('\n') || 'Пользователи не найдены.')
  }
  if (action === 'блок' && id && /^[01]$/.test(b)) {
    if (!owner) return c.say('Блокировка доступна главному администратору.')
    const [result] = await env.DB.batch([
      stmt(env, 'UPDATE users SET blocked=? WHERE id=? AND telegram_id<>? AND registered_at IS NOT NULL', Number(b), id, env.OWNER_ID),
      stmt(env, "UPDATE submissions SET status='pending',reviewer_id=NULL WHERE status='claimed' AND reviewer_id=? AND EXISTS(SELECT 1 FROM users WHERE id=? AND telegram_id<>? AND blocked=1)", id, id, env.OWNER_ID),
      stmt(env, "UPDATE exam_attempts SET status='pending',reviewer_id=NULL WHERE status='claimed' AND reviewer_id=? AND EXISTS(SELECT 1 FROM users WHERE id=? AND telegram_id<>? AND blocked=1)", id, id, env.OWNER_ID),
      audit(String(id)),
    ])
    return c.say(result.meta.changes ? 'Статус пользователя сохранён.' : 'Пользователь недоступен для блокировки.')
  }
  if (action === 'роль' && id && ['admin', 'reviewer'].includes(b) && /^[01]$/.test(d)) {
    if (!owner) return c.say('Назначение ролей доступно главному администратору.')
    const statement = d === '1'
      ? stmt(env, 'INSERT OR IGNORE INTO user_roles(user_id,role) SELECT id,? FROM users WHERE id=? AND registered_at IS NOT NULL AND blocked=0 AND (telegram_id<>? OR ?=\'reviewer\')', b, id, env.OWNER_ID, b)
      : stmt(env, "DELETE FROM user_roles WHERE user_id=? AND role=? AND (?='reviewer' OR NOT EXISTS(SELECT 1 FROM users WHERE id=? AND telegram_id=?))", id, b, b, id, env.OWNER_ID)
    return change(statement, id + ' / ' + b)
  }
  if (action === 'курс' && simpleCategories.test(a) && b && b.length <= 50 && whole(d, 50, 100) && whole(e, 5, 180)) {
    return change(stmt(env, `INSERT INTO courses(id,seq,title,pass_score,exam_minutes) VALUES(?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET title=excluded.title,pass_score=excluded.pass_score,exam_minutes=excluded.exam_minutes`,
    a, 'DCBAS'.indexOf(a) + 1, b, Number(d), Number(e)), a)
  }
  if (action === 'скрыть-урок' && id) return change(stmt(env, 'UPDATE lessons SET active=0 WHERE id=?', id), String(id))
  if (action === 'скрыть-вопрос' && id) return change(stmt(env, 'UPDATE questions SET active=0 WHERE id=?', id), String(id))
  if (action === 'урок' && (id || a === '0') && simpleCategories.test(b) && d && d.length <= 70 && tail.length >= 50) {
    const keys = [...new Set(e.split(',').map(key => key.trim()).filter(Boolean))]
    if (!keys.length || keys.length > 10) return c.say('Укажите от одного до десяти ключей источников.')
    const found = await one<{ count: number }>(env, 'SELECT count(*) count FROM sources WHERE id IN (SELECT value FROM json_each(?))', JSON.stringify(keys))
    if (found?.count !== keys.length) return c.say('Некоторые ключи отсутствуют. Используйте команду «источники».')
    const editId = id || await newId(c, 'lessons')
    const results = await env.DB.batch([
      stmt(env, `INSERT INTO lessons(id,course,title,body) VALUES(?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET title=excluded.title,body=excluded.body,active=1 WHERE lessons.course=excluded.course`, editId, b, d, tail),
      stmt(env, 'DELETE FROM lesson_sources WHERE lesson_id=? AND EXISTS(SELECT 1 FROM lessons WHERE id=? AND course=?)', editId, editId, b),
      stmt(env, 'INSERT INTO lesson_sources(lesson_id,source_id) SELECT ?,value FROM json_each(?) WHERE EXISTS(SELECT 1 FROM lessons WHERE id=? AND course=?)',
        editId, JSON.stringify(keys), editId, b),
      audit(String(editId)),
    ])
    return c.say(results[0].meta.changes ? 'Урок сохранён. ID ' + editId : 'Существующий урок относится к другой категории.')
  }
  if (action === 'вопрос' && (id || a === '0') && simpleCategories.test(b) && ['single', 'multi', 'case', 'open'].includes(d) && e && f) {
    const correct = options.filter(option => option.startsWith('+')).length
    const valid = d === 'open' ? options.length === 0 :
      options.length >= 3 && options.length <= 6 && options.every(x => /^[+-].{1,180}$/u.test(x)) &&
      correct < options.length && (d === 'multi' ? correct >= 2 : correct === 1)
    if (!valid || e.length > 600 || f.length > 1200) return c.say('Проверьте тип, длину, количество вариантов и их отметки +/−.')
    const editId = id || await newId(c, 'questions')
    const results = await env.DB.batch([
      stmt(env, `INSERT INTO questions(id,course,kind,prompt,guidance) VALUES(?,?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET kind=excluded.kind,prompt=excluded.prompt,guidance=excluded.guidance,active=1 WHERE questions.course=excluded.course`,
        editId, b, d, e, f),
      stmt(env, 'DELETE FROM question_options WHERE question_id=? AND EXISTS(SELECT 1 FROM questions WHERE id=? AND course=?)', editId, editId, b),
      stmt(env, `INSERT INTO question_options(question_id,ordinal,label,correct) SELECT ?1,key+1,substr(value,2),substr(value,1,1)='+'
        FROM json_each(?2) WHERE EXISTS(SELECT 1 FROM questions WHERE id=?1 AND course=?3)`, editId, JSON.stringify(options), b),
      audit(String(editId)),
    ])
    return c.say(results[0].meta.changes ? 'Вопрос сохранён. ID ' + editId : 'Существующий вопрос относится к другой категории.')
  }
  if (action === 'канал' && /^(@[A-Za-z0-9_]{5,32}|-100\d{5,16})$/.test(a)) {
    if (!owner) return c.say('Настройка канала доступна главному администратору.')
    return change(stmt(env, "INSERT INTO settings VALUES('channel',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", a), a)
  }
  if (action === 'новость' && a && fullValue.length <= 3500) {
    return change(stmt(env, "INSERT INTO settings VALUES('news',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", fullValue), 'Новости')
  }
  if (action === 'рассылка' && a && fullValue.length <= 3000) {
    return change(stmt(env, 'INSERT INTO notifications(user_id,body,created_at) SELECT id,?,? FROM users WHERE registered_at IS NOT NULL AND blocked=0', fullValue, at), 'Входящие академии')
  }
  if (action === 'ответ' && id && b) {
    const reply = line.split('|').slice(2).join('|').trim() + (tail ? '\n' + tail : '')
    return change(stmt(env, 'INSERT INTO notifications(user_id,body,created_at) SELECT id,?,? FROM users WHERE id=? AND registered_at IS NOT NULL',
      'Ответ поддержки\n' + reply, at, id), String(id))
  }
  if (action === 'решить' && id && b) {
    const reply = line.split('|').slice(2).join('|').trim() + (tail ? '\n' + tail : '')
    const results = await env.DB.batch([
      stmt(env, "INSERT INTO notifications(user_id,body,created_at) SELECT user_id,?,? FROM appeals WHERE id=? AND status='pending'", 'Ответ по апелляции №' + id + '\n' + reply, at, id),
      stmt(env, "UPDATE appeals SET status='closed',resolution=? WHERE id=? AND status='pending'", reply, id), audit(String(id)),
    ])
    return c.say(results[1].meta.changes ? 'Апелляция закрыта.' : 'Открытая апелляция не найдена.')
  }
  if (action === 'статус' && licenseMatch(a) && ['valid', 'revoked'].includes(b) && d) {
    const match = licenseMatch(a)!
    return change(stmt(env, 'UPDATE licenses SET status=? WHERE id=? AND course=?', b, Number(match[2]), match[1]), a + ' · ' + [d, e, f, ...options].filter(Boolean).join(' | ').slice(0, 500))
  }
  if (action === 'публикация' && licenseMatch(a) && ['повтор', 'подтвердить'].includes(b)) {
    if (!owner) return c.say('Обработка неопределённых отправок доступна главному администратору.')
    const match = licenseMatch(a)!
    const licenseId = Number(match[2])
    if (b === 'подтвердить' && !positiveId(d)) return c.say('Укажите номер сообщения Telegram.')
    const statement = b === 'повтор'
      ? stmt(env, `UPDATE publication_outbox SET status='queued',next_at=?,last_error=NULL WHERE license_id=? AND status='uncertain'
          AND EXISTS(SELECT 1 FROM licenses l JOIN users u ON u.id=l.user_id WHERE l.id=license_id AND l.course=? AND l.status='valid' AND u.consent=1)`,
        at, licenseId, match[1])
      : stmt(env, `UPDATE publication_outbox SET status='sent',message_id=?,last_error=NULL WHERE license_id=? AND status='uncertain'
          AND EXISTS(SELECT 1 FROM licenses WHERE id=license_id AND course=?)`, positiveId(d), licenseId, match[1])
    return change(statement, a + ' · ' + b)
  }
  if (action === 'выдать' && id && simpleCategories.test(b) && whole(d, 50, 100) && whole(e, 50, 100) && f) {
    if (!owner) return c.say('Ручная выдача доступна главному администратору.')
    const course = await courseAccess(env, id, b)
    if (!course) return c.say('Не выполнена последовательность лицензий.')
    const result = grade(Number(d), Number(e), course.pass_score)
    if (!result.passed) return c.say('Указанные баллы ниже требований курса.')
    const reason = [f, ...options].join(' | ').slice(0, 500)
    return change(stmt(env, `INSERT OR IGNORE INTO licenses(user_id,course,holder,holder_search,issued_at,theory,practical,total,reviewer,manual_reason)
      SELECT u.id,c.id,u.name,u.name_search,?3,?4,?5,?6,'Администрация TPNL',?7 FROM users u JOIN courses c ON c.id=?2
      WHERE u.id=?1 AND u.name IS NOT NULL AND u.registered_at IS NOT NULL AND u.blocked=0 AND NOT EXISTS (
        SELECT 1 FROM courses p WHERE p.seq<c.seq AND NOT EXISTS (
          SELECT 1 FROM licenses l WHERE l.user_id=u.id AND l.course=p.id AND l.status='valid'))`, id, b, at, Number(d), Number(e), result.total, reason),
    id + ' · ' + b + ' · ' + reason)
  }
  return c.say('Команда или параметры не распознаны. Проверьте формат.', [[btn('Форматы команд', 'admininput')], [btn('К панели', 'admin')]])
}

async function newId(c: Context, table: 'lessons' | 'questions') {
  for (let i = 0; i < 4; i++) {
    const id = crypto.getRandomValues(new Uint32Array(1))[0] + 10000
    if (!await one(c.env, 'SELECT id FROM ' + table + ' WHERE id=?', id)) return id
  }
  throw new Error('Unable to allocate course content ID')
}
