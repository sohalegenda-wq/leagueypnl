import { all, date, now, one, run, searchKey, setState, stmt } from '../database/db.ts'
import { home, menu } from '../keyboards/menu.ts'
import { access, isOwner, publicBase } from '../services/access.ts'
import { changeConsent, licensePath, licenseText, removeChannelPosts, type License } from '../services/publication.ts'
import { api, btn, link } from '../services/telegram.ts'
import { certificate } from '../web/registry.ts'
import { admin, adminCommand } from './admin.ts'
import { positiveId, type Context } from './context.ts'
import { review, scoreMessage } from './review.ts'
import { openAnswer, study, submissionMessage } from './study.ts'

const privacy = 'Можно использовать псевдоним. По умолчанию лицензии видите только вы и уполномоченные сотрудники академии. Согласие открывает имя/псевдоним, категорию, номер, дату, баллы и статус в реестре, сертификате и канале. Если вы лицензер, согласие также позволяет отображать ваш псевдоним в публичном списке лицензеров. Telegram ID, username, клуб и сообщения не публикуются.'

async function mainMenu(c: Context) {
  await setState(c.env, c.user)
  const [reviewer, administrator, unread] = await Promise.all([
    access(c.env, c.user, 'reviewer'), access(c.env, c.user, 'admin'),
    one<{ count: number }>(c.env, 'SELECT count(*) count FROM notifications WHERE user_id=? AND seen=0', c.user.id),
  ])
  return c.say('TPNL · Coach Academy\nАкадемия футбольных тренеров', [
    ...home(reviewer, administrator), [btn('Входящие' + (unread?.count ? ' (' + unread.count + ')' : ''), 'inbox')],
  ])
}

async function register(c: Context, text?: string, action?: string) {
  const { env, user } = c
  if (text === '/delete' || action === 'delete') {
    await run(env, 'DELETE FROM users WHERE id=? AND registered_at IS NULL', user.id)
    return c.say('Черновик регистрации удалён.')
  }
  if (text === '/cancel' || text === '/start' || !user.state.startsWith('register-')) {
    await env.DB.batch([
      stmt(env, "UPDATE users SET name=NULL,name_search='',experience=NULL,club=NULL WHERE id=? AND registered_at IS NULL", user.id),
      stmt(env, "UPDATE users SET state='register-name',state_data='' WHERE id=? AND registered_at IS NULL", user.id),
    ])
    return c.say('Добро пожаловать в TPNL · Coach Academy.\n\nДля регистрации введите имя или тренерский псевдоним (2–60 символов). Данные профиля хранятся в академии. Вы можете удалить их командой /delete.\n\n' + privacy)
  }
  if (user.state === 'register-club' && action === 'skipclub') text = '—'
  if (!text || text.startsWith('/')) return c.say('Ответьте текстом или введите /start для начала регистрации.')
  const value = text.trim()
  if (user.state === 'register-name') {
    if (value.length < 2 || value.length > 60 || /[\n\r\p{C}]/u.test(value)) return c.say('Введите имя или псевдоним в одной строке, 2–60 символов.')
    await run(env, "UPDATE users SET name=?,name_search=?,state='register-experience' WHERE id=? AND registered_at IS NULL", value, searchKey(value), user.id)
    return c.say('Кратко опишите ваш тренерский опыт. Если его пока нет, так и напишите.')
  }
  if (user.state === 'register-experience') {
    if (!value || value.length > 500) return c.say('Опишите опыт текстом до 500 символов.')
    await run(env, "UPDATE users SET experience=?,state='register-club' WHERE id=? AND registered_at IS NULL", value, user.id)
    return c.say('Укажите название клуба, если он есть.', [[btn('Пропустить', 'skipclub')]])
  }
  if (!value || value.length > 100) return c.say('Введите название клуба до 100 символов или нажмите «Пропустить».')
  const stamp = now()
  await run(env, "UPDATE users SET club=?,registered_at=?,state='',state_data='' WHERE id=? AND registered_at IS NULL", value === '—' ? null : value, stamp, user.id)
  await c.say('Регистрация завершена. Ваш ID: ' + coachId(user.id) + '.', [[btn('Перейти в академию', 'home')]])
}

const coachId = (id: number) => 'TPNL-COACH-' + String(id).padStart(6, '0')

async function showProfile(c: Context) {
  const { env, user } = c
  const rows = await all<{ id: string; total: number; done: number; valid: number; passed: number; failed: number }>(env, `SELECT c.id,
    (SELECT count(*) FROM lessons l WHERE l.course=c.id AND l.active=1) total,
    (SELECT count(*) FROM lessons l JOIN lesson_progress p ON p.lesson_id=l.id WHERE l.course=c.id AND l.active=1 AND p.user_id=?1) done,
    EXISTS(SELECT 1 FROM licenses WHERE user_id=?1 AND course=c.id AND status='valid') valid,
    (SELECT count(*) FROM exam_attempts WHERE user_id=?1 AND course=c.id AND status='passed') passed,
    (SELECT count(*) FROM exam_attempts WHERE user_id=?1 AND course=c.id AND status='failed') failed
    FROM courses c ORDER BY c.seq`, user.id)
  const reduce = (key: 'done' | 'passed' | 'failed') => rows.reduce((sum, row) => sum + row[key], 0)
  const history = await all<{ title: string; completed_at: number }>(env, `SELECT l.title,p.completed_at FROM lesson_progress p
    JOIN lessons l ON l.id=p.lesson_id WHERE p.user_id=? ORDER BY p.completed_at DESC LIMIT 5`, user.id)
  return c.say('Мой профиль\n\n' + coachId(user.id) + '\nИмя: ' + user.name +
    '\nДата регистрации: ' + date(user.registered_at ?? now()) + '\nТекущая квалификация: ' + (rows.filter(r => r.valid).at(-1)?.id || 'пока нет') +
    '\nИзучено уроков: ' + reduce('done') + '\nСдано экзаменов: ' + reduce('passed') + '\nНеудачные попытки: ' + reduce('failed') +
    '\n\nПрогресс по курсам\n' + rows.map(r => r.id + ' · ' + r.done + '/' + r.total + ' (' + (r.total ? Math.round(r.done / r.total * 100) : 0) + '%)').join('\n') +
    '\n\nПоследние изученные уроки\n' + (history.map(r => r.title + ' · ' + date(r.completed_at)).join('\n') || 'История пока пуста.'), [
    [btn('Мои лицензии', 'licenses'), btn('Конфиденциальность', 'privacy')], [menu()],
  ])
}

async function ownLicenses(c: Context) {
  const licenses = await all<License>(c.env, 'SELECT * FROM licenses WHERE user_id=? ORDER BY id', c.user.id)
  const base = publicBase(c.env, c.origin)
  return c.say('Мои лицензии\n\n' + (licenses.map(l => licenseText(l) + (c.user.consent ? '\n' + base + licensePath(l) : '')).join('\n\n') ||
    'Вы ещё не получили лицензию.') + '\n\nЛицензии TPNL подтверждают внутреннюю квалификацию академии.', [
    ...licenses.map(l => [c.user.consent && base.startsWith('https://')
      ? link('Сертификат ' + l.course, base + licensePath(l) + '/certificate.svg')
      : btn('Скачать сертификат ' + l.course, 'privatecert:' + l.id)]),
    [btn('Публичность лицензий', 'privacy')], [menu()],
  ])
}

async function appeals(c: Context, id?: number) {
  const { env, user } = c
  if (id) {
    if (await one(env, "SELECT 1 FROM exam_attempts WHERE id=? AND user_id=? AND status IN ('passed','failed')", id, user.id)) {
      if (await one(env, 'SELECT 1 FROM appeals WHERE user_id=? AND attempt_id=?', user.id, id)) return c.say('По этой попытке апелляция уже подана.')
      await setState(env, user, 'appeal', String(id))
      return c.say('Опишите спорный результат и основание для пересмотра (до 2000 символов).', [[menu()]])
    }
    return c.say('Эта попытка недоступна для апелляции.')
  }
  const rows = await all<{ id: number; attempt_id: number; status: string; resolution: string | null }>(env,
    'SELECT id,attempt_id,status,resolution FROM appeals WHERE user_id=? ORDER BY id DESC LIMIT 10', user.id)
  return c.say('Апелляции\n\n' + (rows.map(r => '№' + r.id + ' · экзамен №' + r.attempt_id + ' · ' +
    (r.status === 'closed' ? 'закрыта\n' + r.resolution : 'в очереди')).join('\n\n') ||
    'Апелляций пока нет. Подать апелляцию можно из результата завершённой экзаменационной попытки.'),
  [[btn('К экзаменам', 'exams')], [menu()]])
}

async function saveAppeal(c: Context, text: string) {
  const { env, user } = c
  const id = positiveId(user.state_data)
  if (text.length < 10 || text.length > 2000) return c.say('Опишите причину апелляции в 10–2000 символах.')
  const result = await run(env, `INSERT OR IGNORE INTO appeals(user_id,attempt_id,body,created_at)
    SELECT user_id,id,?,? FROM exam_attempts WHERE id=? AND user_id=? AND status IN ('passed','failed')`, text, now(), id, user.id)
  await setState(env, user)
  return c.say(result.meta.changes ? 'Апелляция отправлена администрации.' : 'Апелляция уже подана или попытка недоступна.', [[btn('К апелляциям', 'appeals')], [menu()]])
}

async function profileAction(c: Context, action: string, arg?: string) {
  const { env, user } = c
  if (action === 'profile') return showProfile(c)
  if (action === 'licenses') return ownLicenses(c)
  if (action === 'privatecert') {
    const license = await one<License>(env, 'SELECT * FROM licenses WHERE id=? AND user_id=?', positiveId(arg), user.id)
    if (!license) return c.say('Лицензия не найдена.')
    const form = new FormData()
    form.set('chat_id', user.telegram_id)
    form.set('document', await certificate(license).blob(), 'TPNL-' + license.course + '-' + String(license.id).padStart(6, '0') + '.svg')
    await api(env, 'sendDocument', form)
    return
  }
  if (action === 'appeals' || action === 'appeal') return appeals(c, action === 'appeal' ? positiveId(arg) : undefined)
  if (action === 'registry') {
    const url = publicBase(env, c.origin)
    return c.say('Публичный реестр TPNL\n' + url, [...(url.startsWith('https://') ? [[link('Открыть реестр', url)]] : []), [menu()]])
  }
  if (action === 'reviewers') {
    const staff = await all<{ name: string }>(env, `SELECT u.name FROM users u JOIN user_roles ur ON ur.user_id=u.id
      WHERE ur.role='reviewer' AND u.blocked=0 AND u.consent=1 AND u.registered_at IS NOT NULL ORDER BY u.name LIMIT 30`)
    return c.say('Лицензеры проверяют практические работы и открытые вопросы.\n\n' +
      (staff.map(r => r.name).join('\n') || 'Публичных профилей лицензеров пока нет.'), [[menu()]])
  }
  if (action === 'news') {
    const news = await one<{ value: string }>(env, "SELECT value FROM settings WHERE key='news'")
    return c.say('Новости академии\n\n' + (news?.value || 'Новостей пока нет.'), [[menu()]])
  }
  if (action === 'inbox') {
    const rows = await all<{ id: number; body: string; created_at: number }>(env, 'SELECT id,body,created_at FROM notifications WHERE user_id=? ORDER BY id DESC LIMIT 10', user.id)
    if (rows.length) await run(env, 'UPDATE notifications SET seen=1 WHERE user_id=? AND id<=?', user.id, rows[0].id)
    return c.say('Входящие\n\n' + (rows.map(r => date(r.created_at) + '\n' + r.body).join('\n\n') || 'Новых сообщений нет.'), [[menu()]])
  }
  if (action === 'support') {
    if (env.SUPPORT_URL?.startsWith('https://')) return c.say('Связаться с поддержкой академии.', [[link('Открыть поддержку', env.SUPPORT_URL)], [menu()]])
    await setState(env, user, 'support')
    return c.say('Опишите вопрос одним сообщением до 1500 символов. Ответ появится во «Входящих».', [[menu()]])
  }
  if (action === 'privacy') return c.say(privacy + '\n\nСогласие: ' + (user.consent ? 'дано' : 'не дано') +
    '. После отзыва доступ из реестра закрывается. Telegram может ограничивать удаление старых публикаций.', [
    [btn(user.consent ? 'Отозвать согласие' : 'Разрешить публикацию', user.consent ? 'consent:no' : 'consent:yes')],
    [btn('Удалить аккаунт', 'delete')], [menu()],
  ])
  if (action === 'consent' && ['yes', 'no'].includes(arg ?? '')) {
    const consent = arg === 'yes'
    await changeConsent(env, user.id, consent)
    const left = consent ? 0 : await removeChannelPosts(env, user.id)
    return c.say(consent ? 'Согласие сохранено.' : 'Согласие отозвано. Записи скрыты из реестра.' +
      (left ? ' Для удаления оставшихся публикаций обратитесь в поддержку.' : ''), [[btn('Мои лицензии', 'licenses')], [menu()]])
  }
  if (action === 'delete') return c.say('Удалить профиль, работы, оценки и лицензии из базы академии? Действие необратимо. История чата и старые записи Telegram могут сохраниться.', [
    [btn('Да, удалить аккаунт', 'deleteconfirm')], [menu()],
  ])
  if (action === 'deleteconfirm') {
    await changeConsent(env, user.id, false)
    const left = await removeChannelPosts(env, user.id)
    await env.DB.batch([
      stmt(env, "UPDATE licenses SET reviewer='Лицензер TPNL' WHERE reviewer_id=?", user.id),
      stmt(env, "DELETE FROM audit_logs WHERE actor_id=?", user.id),
      stmt(env, 'DELETE FROM users WHERE id=?', user.id),
    ])
    return c.say('Аккаунт и связанные записи удалены.' + (left ? ' Часть записей в канале Telegram требует ручного удаления.' : ''))
  }
  return false
}

async function sendSupport(c: Context, text: string) {
  if (text.length < 5 || text.length > 1500) return c.say('Опишите вопрос в 5–1500 символах.')
  const result = await run(c.env, 'INSERT INTO notifications(user_id,body,created_at) SELECT id,?,? FROM users WHERE telegram_id=? AND registered_at IS NOT NULL',
    'Поддержка · обращение от тренера #' + c.user.id + '\n' + text, now(), c.env.OWNER_ID)
  if (!result.meta.changes) return c.say('Поддержка ещё не настроена. Попробуйте позже.', [[menu()]])
  await setState(c.env, c.user)
  return c.say('Сообщение отправлено в поддержку.', [[menu()]])
}

export async function bot(c: Context, actionData?: string) {
  const { env, user } = c
  const text = c.message?.text?.trim() ?? ''
  const [action, ...args] = (actionData ?? '').split(':')
  if (user.blocked && !isOwner(env, user)) {
    if (text === '/delete' || ['delete', 'deleteconfirm', 'privacy', 'consent'].includes(action)) return profileAction(c, text === '/delete' ? 'delete' : action, args[0])
    return c.say('Доступ ограничен администрацией. Удаление данных доступно командой /delete.')
  }
  if (!user.registered_at) return register(c, text, action)
  if (text === '/delete') return profileAction(c, 'delete')
  if (text === '/start' || text === '/menu' || text === '/cancel' || action === 'home') return mainMenu(c)
  if (actionData) {
    if (await study(c, action, args) !== false) return
    if (await review(c, action, args) !== false) return
    if (await admin(c, action) !== false) return
    if (await profileAction(c, action, args[0]) !== false) return
    return c.say('Кнопка устарела. Откройте главное меню.', [[menu()]])
  }
  if (user.state === 'submission') return submissionMessage(c)
  if (user.state === 'open-answer') return openAnswer(c, text)
  if (user.state === 'score-exam' || user.state === 'score-work') return scoreMessage(c, text)
  if (user.state === 'admin-command') return adminCommand(c, text)
  if (user.state === 'appeal') return saveAppeal(c, text)
  if (user.state === 'support') return sendSupport(c, text)
  return mainMenu(c)
}
