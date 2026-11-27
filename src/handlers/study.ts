import { all, date, now, one, run, setState, type User } from '../database/db.ts'
import { courseAccess, courseList, examAttempt, expire, nextQuestion, recordAnswer, startExam, submitExam, type Attempt } from '../services/exams.ts'
import { btn, pages } from '../services/telegram.ts'
import { menu } from '../keyboards/menu.ts'
import { positiveId, type Context } from './context.ts'

const finishStatus: Record<string, string> = {
  active: 'В процессе', pending: 'Ожидает проверки', claimed: 'На проверке', passed: 'Сдан', failed: 'Не сдан',
}
const studyHome = { courses: 'Курсы академии', materials: 'Учебные материалы', practice: 'Практические задания', exams: 'Экзамены' }
type StudyHome = keyof typeof studyHome
const nav: Record<StudyHome, string> = { courses: 'course', materials: 'lessons', practice: 'tasks', exams: 'exam' }
interface Lesson { id: number; title: string; body: string; course: string }
interface Task { id: number; title: string; prompt: string; course: string }

async function courseMenu(c: Context, kind: StudyHome) {
  const courses = await courseList(c.env)
  return c.say(studyHome[kind] + '\n\nЛицензии TPNL — внутренние квалификации академии.', [
    ...courses.map(x => [btn(x.id + ' · ' + x.title, nav[kind] + ':' + x.id)]), [menu()],
  ])
}

async function showLesson(c: Context, id: number, page: number, mark = false) {
  const { env, user } = c
  const lesson = await one<Lesson>(env, 'SELECT * FROM lessons WHERE id=? AND active=1', id)
  if (!lesson || !await courseAccess(env, user.id, lesson.course)) return c.say('Урок недоступен.', [[menu()]])
  const sources = await all<{ title: string; url: string; checked: string }>(env,
    'SELECT s.* FROM sources s JOIN lesson_sources ls ON ls.source_id=s.id WHERE ls.lesson_id=? ORDER BY s.id', id)
  const chunks = pages(lesson.body + '\n\nПервоисточники\n' + sources.map(s => s.title + ' (' + s.checked + ')\n' + s.url).join('\n\n'), 3050)
  const position = Math.max(0, Math.min(page, chunks.length - 1))
  if (mark && position === chunks.length - 1) {
    await run(env, 'INSERT OR IGNORE INTO lesson_progress VALUES(?,?,?)', user.id, id, now())
    return c.say('Урок отмечен как изученный.', [[btn('К урокам ' + lesson.course, 'lessons:' + lesson.course)], [menu()]])
  }
  const buttons = []
  if (position > 0) buttons.push(btn('← Назад', 'lesson:' + id + ':' + (position - 1)))
  if (position < chunks.length - 1) buttons.push(btn('Далее →', 'lesson:' + id + ':' + (position + 1)))
  else buttons.push(btn('Урок изучен', 'learned:' + id + ':' + position))
  return c.say(lesson.title + ' · ' + (position + 1) + '/' + chunks.length + '\n\n' + chunks[position],
    [buttons, [btn('К списку уроков', 'lessons:' + lesson.course)], [menu()]])
}

async function showTask(c: Context, id: number, start: boolean) {
  const { env, user } = c
  const task = await one<Task>(env, 'SELECT * FROM practical_tasks WHERE id=?', id)
  if (!task || !await courseAccess(env, user.id, task.course)) return c.say('Задание недоступно.')
  const submission = await one<{ id: number; status: string; comment: string | null; score: number | null }>(env, `SELECT s.id,s.status,r.comment,r.score
    FROM submissions s LEFT JOIN reviews r ON r.submission_id=s.id WHERE s.task_id=? AND s.user_id=? ORDER BY s.id DESC LIMIT 1`, id, user.id)
  if (start && (!submission || ['revision', 'draft'].includes(submission.status))) {
    await run(env, 'INSERT OR IGNORE INTO submissions(user_id,task_id,created_at) VALUES(?,?,?)', user.id, id, now())
    const draft = await one<{ id: number }>(env, "SELECT id FROM submissions WHERE task_id=? AND user_id=? AND status='draft'", id, user.id)
    if (draft) {
      await setState(env, user, 'submission', String(draft.id))
      return c.say('Отправьте текст работы одним или несколькими сообщениями. Можно добавить изображения или документы. Затем нажмите «Подтвердить работу». /cancel возвращает в меню и сохраняет черновик.',
        [[btn('Подтвердить работу', 'sendwork:' + draft.id)], [menu()]])
    }
  }
  const statuses: Record<string, string> = { draft: 'Черновик', pending: 'В очереди', claimed: 'На проверке', approved: 'Принята', revision: 'На доработке' }
  const result = submission ? '\n\nСтатус: ' + statuses[submission.status] +
    (submission.comment ? '\nОценка: ' + submission.score + '/100\nКомментарий: ' + submission.comment : '') : ''
  return c.say(task.title + '\n\n' + task.prompt + result, [
    ...(!submission || ['revision', 'draft'].includes(submission.status) ? [[btn('Подготовить работу', 'draft:' + id)]] : []),
    [btn('К заданиям', 'tasks:' + task.course)], [menu()],
  ])
}

async function submitWork(c: Context, id: number) {
  const { env, user } = c
  const result = await run(env, `UPDATE submissions SET status='pending',submitted_at=? WHERE id=? AND user_id=? AND status='draft'
    AND EXISTS(SELECT 1 FROM submission_parts WHERE submission_id=submissions.id AND length(trim(coalesce(body,'')))>0)`, now(), id, user.id)
  if (result.meta.changes) {
    if (user.state === 'submission' && Number(user.state_data) === id) await setState(env, user)
    return c.say('Работа отправлена лицензерам.', [[menu()]])
  }
  return c.say('Добавьте текстовое описание либо проверьте, не была ли работа уже отправлена.', [[menu()]])
}

export async function submissionMessage(c: Context) {
  const { env, user, message } = c
  const id = positiveId(user.state_data)
  const attachment = message?.photo?.at(-1) ?? message?.document
  const kind = message?.photo?.length ? 'photo' : message?.document ? 'document' : null
  const body = (message?.text ?? message?.caption ?? '').trim()
  if (!body && !attachment) return c.say('Принимаются текст, изображение и документ.')
  const result = await run(env, `INSERT OR IGNORE INTO submission_parts(submission_id,update_id,body,file_kind,file_id)
    SELECT id,?,?,?,? FROM submissions WHERE id=? AND user_id=? AND status='draft'
    AND (SELECT count(*) FROM submission_parts WHERE submission_id=submissions.id)<20`, c.updateId, body || null, kind, attachment?.file_id ?? null, id, user.id)
  return c.say(result.meta.changes ? 'Часть работы сохранена.' : 'В черновике уже 20 частей или работа отправлена.',
    [[btn('Подтвердить работу', 'sendwork:' + id)]])
}

async function showAttempt(c: Context, id: number) {
  const { env, user } = c
  let attempt = await examAttempt(env, user.id, id)
  if (!attempt) return c.say('Попытка не найдена.', [[menu()]])
  if (attempt.status === 'active' && attempt.deadline <= now()) {
    await run(env, "UPDATE exam_attempts SET status='failed',finished_at=deadline,feedback='Время истекло.' WHERE id=? AND status='active' AND deadline<=?", id, now())
    attempt = await examAttempt(env, user.id, id) ?? attempt
  }
  if (attempt.status !== 'active') {
    if (user.state === 'open-answer') await setState(env, user)
    return attemptResult(c, attempt)
  }
  const question = await nextQuestion(env, id)
  if (!question) {
    await setState(env, user)
    return c.say('Все ответы сохранены. Отправьте экзамен на проверку до ' + date(attempt.deadline) + '.',
      [[btn('Сдать экзамен', 'submitexam:' + id)], [menu()]])
  }
  const heading = 'Экзамен ' + attempt.course + ' · вопрос ' + question.position + '/12\nДо ' + date(attempt.deadline) + '\n\n' + question.prompt
  if (question.kind === 'open') {
    await setState(env, user, 'open-answer', id + ':' + question.position)
    return c.say(heading + '\n\nОтправьте развёрнутый ответ одним сообщением (до 3500 символов).', [[menu()]])
  }
  const choices = JSON.parse(question.options) as string[]
  const list = choices.map((choice, i) => (i + 1) + '. ' + choice).join('\n')
  const base = id + ':' + question.position + ':'
  if (question.kind === 'multi') {
    const prefix = base
    const saved = user.state === 'multi-answer' && user.state_data.startsWith(prefix) ? user.state_data.slice(prefix.length) : ''
    await setState(env, user, 'multi-answer', base + saved)
    return c.say(heading + '\n\n' + list + '\n\nОтметьте все подходящие варианты.', [
      choices.map((_, i) => btn((saved.includes(String(i)) ? '✓ ' : '') + (i + 1), 'toggle:' + base + i)),
      [btn('Подтвердить ответ', 'pick:' + base + 'multi')], [menu()],
    ])
  }
  await setState(env, user)
  return c.say(heading + '\n\n' + list, [choices.map((_, i) => btn(String(i + 1), 'pick:' + base + i)), [menu()]])
}

async function attemptResult(c: Context, attempt: Attempt) {
  const complete = ['passed', 'failed'].includes(attempt.status)
  const summary = attempt.total === null ? '' : '\nТеория: ' + attempt.theory + '/100\nПрактика: ' + attempt.practical + '/100\nИтог: ' + attempt.total + '/100'
  return c.say('Экзамен ' + attempt.course + ' №' + attempt.id + '\n' + finishStatus[attempt.status] + summary +
    (attempt.feedback ? '\n\n' + attempt.feedback : ''), [
    ...(complete ? [[btn('Разбор ответов', 'answers:' + attempt.id + ':1'), btn('Апелляция', 'appeal:' + attempt.id)]] : []),
    [btn('К экзаменам', 'exam:' + attempt.course)], [menu()],
  ])
}

async function breakdown(c: Context, id: number, position: number) {
  const attempt = await examAttempt(c.env, c.user.id, id)
  if (!attempt || !['passed', 'failed'].includes(attempt.status)) return c.say('Разбор доступен после завершения проверки.')
  const q = await one<{ prompt: string; options: string; answer_key: string; guidance: string; points: number | null; kind: string }>(c.env,
    'SELECT * FROM exam_answers WHERE attempt_id=? AND position=?', id, position)
  if (!q) return c.say('Разбор недоступен.')
  const options = JSON.parse(q.options) as string[]
  const keys = JSON.parse(q.answer_key) as number[]
  return c.say('Вопрос ' + position + '/12\n' + q.prompt + '\n\n' +
    (keys.length ? 'Правильный ответ: ' + keys.map(i => options[i]).join('; ') + '\n' : '') +
    (q.points === null ? '' : 'Балл: ' + q.points + (q.kind === 'open' ? '/100' : '/1') + '\n') + q.guidance, [
    [...(position > 1 ? [btn('← Назад', 'answers:' + id + ':' + (position - 1))] : []),
      ...(position < 12 ? [btn('Далее →', 'answers:' + id + ':' + (position + 1))] : [])],
    [btn('К результату', 'attempt:' + id)], [menu()],
  ].filter(row => row.length))
}

export async function openAnswer(c: Context, text: string) {
  if (!text.trim() || text.length > 3500) return c.say('Введите ответ длиной до 3500 символов.')
  const [id, pos] = c.user.state_data.split(':').map(Number)
  const attempt = await examAttempt(c.env, c.user.id, id)
  const q = attempt?.status === 'active' ? await nextQuestion(c.env, id) : null
  if (attempt && q?.kind === 'open' && q.position === pos) await recordAnswer(c.env, attempt, q, text.trim())
  return showAttempt(c, id)
}

export async function study(c: Context, action: string, args: string[]) {
  const { env, user } = c
  const [value, second, third] = args
  const id = positiveId(value)
  const position = positiveId(second)
  if (Object.hasOwn(studyHome, action)) return courseMenu(c, action as StudyHome)
  if (['course', 'lessons', 'tasks', 'exam', 'start'].includes(action)) {
    const course = await courseAccess(env, user.id, value ?? '')
    if (!course) return c.say('Категория пока недоступна. Требуются действующие лицензии предыдущих уровней.', [[menu()]])
    if (action === 'course') return c.say('Категория ' + course.id + ' · ' + course.title + '\nПроходной балл: ' + course.pass_score + '/100\nЭкзамен: ' + course.exam_minutes + ' мин.', [
      [btn('Уроки', 'lessons:' + value), btn('Практика', 'tasks:' + value), btn('Экзамен', 'exam:' + value)], [menu()],
    ])
    if (action === 'lessons') {
      const lessons = await all<{ id: number; title: string; complete: number }>(env, `SELECT l.id,l.title,p.completed_at IS NOT NULL complete
        FROM lessons l LEFT JOIN lesson_progress p ON p.lesson_id=l.id AND p.user_id=? WHERE l.course=? AND l.active=1 ORDER BY l.id`, user.id, value)
      return c.say('Уроки · ' + value, [...lessons.map(l => [btn((l.complete ? '✓ ' : '') + l.title.slice(0, 56), 'lesson:' + l.id + ':0')]), [menu()]])
    }
    if (action === 'tasks') {
      const tasks = await all<Task>(env, 'SELECT * FROM practical_tasks WHERE course=? ORDER BY id', value)
      return c.say('Практические задания · ' + value, [...tasks.map(t => [btn(t.title.slice(0, 60), 'task:' + t.id)]), [menu()]])
    }
    if (action === 'start') {
      const result = await startExam(env, user.id, course)
      return result.attempt ? showAttempt(c, result.attempt.id) : c.say(result.error ?? 'Попытка недоступна.', [[menu()]])
    }
    await expire(env)
    const attempts = await all<Attempt>(env, 'SELECT * FROM exam_attempts WHERE user_id=? AND course=? ORDER BY id DESC LIMIT 10', user.id, value)
    return c.say('Экзамен ' + value + '\n12 вопросов, ' + course.exam_minutes + ' мин. Теория 40%, практика 60%. Для допуска завершите уроки и практику.',
      [[btn('Начать или продолжить', 'start:' + value)], ...attempts.map(a => [btn('№' + a.id + ' · ' + finishStatus[a.status], 'attempt:' + a.id)]), [menu()]])
  }
  if (action === 'lesson' || action === 'learned') return showLesson(c, id, position, action === 'learned')
  if (action === 'task' || action === 'draft') return showTask(c, id, action === 'draft')
  if (action === 'sendwork') return submitWork(c, id)
  if (action === 'attempt') return showAttempt(c, id)
  if (action === 'answers') return breakdown(c, id, position)
  if (action === 'submitexam') {
    const attempt = await examAttempt(env, user.id, id)
    if (attempt) await submitExam(env, attempt)
    return showAttempt(c, id)
  }
  if (action !== 'pick' && action !== 'toggle') return false
  const attempt = await examAttempt(env, user.id, id)
  const question = attempt?.status === 'active' && attempt.deadline > now() ? await nextQuestion(env, id) : null
  if (!attempt || !question || question.position !== position || question.kind === 'open') return showAttempt(c, id)
  const prefix = id + ':' + position + ':'
  const saved = user.state === 'multi-answer' && user.state_data.startsWith(prefix) ? user.state_data.slice(prefix.length) : ''
  const choices = JSON.parse(question.options) as string[]
  const valid = /^\d$/.test(third ?? '') && Number(third) < choices.length
  if (action === 'toggle' && valid && question.kind === 'multi') {
    const selection = saved.includes(third) ? saved.replace(third, '') : saved + third
    await setState(env, user, 'multi-answer', prefix + selection)
    const fresh: User = { ...user, state: 'multi-answer', state_data: prefix + selection }
    return showAttempt({ ...c, user: fresh }, id)
  }
  if (action === 'pick' && question.kind === 'multi' && third === 'multi' && saved.length) {
    await recordAnswer(env, attempt, question, [...saved].map(Number))
  } else if (action === 'pick' && question.kind !== 'multi' && valid) {
    await recordAnswer(env, attempt, question, [Number(third)])
  }
  return showAttempt(c, id)
}
