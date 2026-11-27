import { all, now, one, run, setState, stmt } from '../database/db.ts'
import { menu } from '../keyboards/menu.ts'
import { access } from '../services/access.ts'
import { grade, thresholds, type Attempt } from '../services/exams.ts'
import { api, btn } from '../services/telegram.ts'
import { positiveId, type Context } from './context.ts'

interface Work { id: number; user_id: number; reviewer_id: number | null; status: string; title: string; prompt: string; name: string }
const work = (c: Context, id: number) => one<Work>(c.env, `SELECT s.*,t.title,t.prompt,u.name FROM submissions s
  JOIN practical_tasks t ON t.id=s.task_id JOIN users u ON u.id=s.user_id WHERE s.id=?`, id)
const examination = (c: Context, id: number) => one<Attempt>(c.env, 'SELECT * FROM exam_attempts WHERE id=?', id)
const authorized = (c: Context, item: Work | Attempt | null) =>
  Boolean(item && item.status === 'claimed' && item.user_id !== c.user.id && item.reviewer_id === c.user.id)

export async function review(c: Context, action: string, args: string[]) {
  if (!['review', 'claimwork', 'claimexam', 'reviewwork', 'reviewexam', 'reviewpart', 'scorework', 'scoreexam', 'releasework', 'releaseexam', 'reviewhistory'].includes(action)) return false
  const { env, user } = c
  if (!await access(env, user, 'reviewer')) return c.say('Требуется роль лицензера.')
  const id = positiveId(args[0])
  if (action === 'reviewhistory') {
    const rows = await all<{ submission_id: number | null; attempt_id: number | null; score: number; comment: string }>(env,
      'SELECT submission_id,attempt_id,score,comment FROM reviews WHERE reviewer_id=? ORDER BY id DESC LIMIT 10', user.id)
    return c.say('Последние проверки\n\n' + (rows.map(r => (r.submission_id ? 'Работа №' + r.submission_id : 'Экзамен №' + r.attempt_id) +
      ' · ' + r.score + '/100\n' + r.comment).join('\n\n') || 'Проверок пока нет.'), [[btn('К очереди', 'review')], [menu()]])
  }
  if (action === 'review') {
    const works = await all<{ id: number; status: string; title: string }>(env, `SELECT s.id,s.status,t.title FROM submissions s JOIN practical_tasks t ON t.id=s.task_id
      WHERE s.user_id<>?1 AND (s.status='pending' OR (s.status='claimed' AND s.reviewer_id=?1))
      ORDER BY s.status='claimed' DESC,s.id LIMIT 12`, user.id)
    const exams = await all<{ id: number; status: string; course: string }>(env, `SELECT id,status,course FROM exam_attempts
      WHERE user_id<>?1 AND (status='pending' OR (status='claimed' AND reviewer_id=?1))
      ORDER BY status='claimed' DESC,id LIMIT 12`, user.id)
    return c.say('Очередь лицензера\nКнопка с номером закрепляет свободную заявку за вами.', [
      ...works.map(w => [btn('Работа №' + w.id + ' · ' + w.title.slice(0, 36), (w.status === 'claimed' ? 'reviewwork:' : 'claimwork:') + w.id)]),
      ...exams.map(e => [btn('Экзамен ' + e.course + ' №' + e.id, (e.status === 'claimed' ? 'reviewexam:' : 'claimexam:') + e.id)]),
      [btn('Мои предыдущие проверки', 'reviewhistory')], [menu()],
    ])
  }
  const isExam = action.endsWith('exam')
  const table = isExam ? 'exam_attempts' : 'submissions'
  if (action.startsWith('claim')) {
    await run(env, `UPDATE ${table} SET status='claimed',reviewer_id=?1 WHERE id=?2 AND status='pending' AND user_id<>?1
      AND EXISTS(SELECT 1 FROM user_roles WHERE user_id=?1 AND role='reviewer')`, user.id, id)
  }
  const item = isExam ? await examination(c, id) : await work(c, id)
  if (!authorized(c, item) || !item) return c.say('Заявка недоступна или уже закреплена за другим лицензером.', [[btn('К очереди', 'review')]])
  if (action.startsWith('release')) {
    await run(env, `UPDATE ${table} SET status='pending',reviewer_id=NULL WHERE id=? AND reviewer_id=? AND status='claimed'`, id, user.id)
    return c.say('Заявка возвращена в очередь.', [[btn('К очереди', 'review')]])
  }
  if (action.startsWith('score')) {
    await setState(env, user, isExam ? 'score-exam' : 'score-work', String(id))
    return c.say(isExam
      ? 'Ответьте в формате «одобрить 80 90» или «отклонить 35 60» в первой строке. Числа — оценки двух открытых ответов в показанном порядке. Со второй строки добавьте обязательный комментарий. Решение учитывает проходной балл и минимумы по частям.'
      : 'В первой строке укажите «принять 25 20 15 10 8» или «доработать 15 10 8 6 5». Порядок: тактика (30), логика (25), реалистичность (20), адаптивность (15), объяснение (10). Со второй строки добавьте обязательный комментарий.', [[btn('К очереди', 'review')], [menu()]])
  }
  if (isExam && 'course' in item) {
    const open = await all<{ position: number; prompt: string; answer: string; guidance: string }>(env,
      "SELECT position,prompt,answer,guidance FROM exam_answers WHERE attempt_id=? AND kind='open' ORDER BY position", id)
    return c.say('Экзамен ' + item.course + ' №' + id + '\nТеория: ' + item.theory + '/100\nПорог: ' + item.pass_score + '/100\n\n' +
      open.map((q, i) => (i + 1) + '. ' + q.prompt + '\nОтвет: ' + q.answer + '\nОриентир: ' + q.guidance).join('\n\n'),
    [[btn('Оценить и решить', 'scoreexam:' + id), btn('Вернуть в очередь', 'releaseexam:' + id)], [btn('К очереди', 'review')]])
  }
  if (!('title' in item)) return c.say('Практическая работа недоступна.')
  const parts = await all<{ id: number; body: string | null; file_kind: string | null; file_id: string | null }>(env,
    'SELECT id,body,file_kind,file_id FROM submission_parts WHERE submission_id=? ORDER BY id', id)
  if (action === 'reviewpart') {
    const part = parts[positiveId(args[1]) - 1]
    if (!part) return c.say('Часть не найдена.')
    if (part.file_id) {
      const method = part.file_kind === 'photo' ? 'sendPhoto' : 'sendDocument'
      await api(env, method, { chat_id: user.telegram_id, [part.file_kind ?? 'document']: part.file_id })
    }
    return c.say(part.body || 'Приложение к работе №' + id, [[btn('К работе', 'reviewwork:' + id)]])
  }
  return c.say('Работа №' + id + ' · ' + item.title + '\nАвтор: ' + item.name + '\n\n' + item.prompt, [
    ...parts.map((part, i) => [btn('Часть ' + (i + 1) + (part.file_kind ? ' · вложение' : ''), 'reviewpart:' + id + ':' + (i + 1))]),
    [btn('Оценить работу', 'scorework:' + id), btn('Вернуть в очередь', 'releasework:' + id)], [btn('К очереди', 'review')],
  ])
}

export async function scoreMessage(c: Context, text: string) {
  const { env, user } = c
  if (!await access(env, user, 'reviewer')) return c.say('Требуется роль лицензера.')
  const id = positiveId(user.state_data)
  const [first, ...rest] = text.trim().split('\n')
  const [decision, ...rawScores] = first.trim().split(/\s+/)
  const comment = rest.join('\n').trim()
  const isExam = user.state === 'score-exam'
  const maxima = isExam ? [100, 100] : thresholds
  const scores = rawScores.map(Number)
  if (!comment || comment.length > 1500 || scores.length !== maxima.length ||
      !rawScores.every((v, i) => /^\d{1,3}$/.test(v) && scores[i] <= maxima[i]) ||
      !(isExam ? ['одобрить', 'отклонить'] : ['принять', 'доработать']).includes(decision)) {
    return c.say('Проверьте решение, диапазон баллов и комментарий со второй строки (до 1500 символов).')
  }
  const item = isExam ? await examination(c, id) : await work(c, id)
  if (!item || !authorized(c, item)) return c.say('Заявка больше не закреплена за вами.')
  const at = now()
  const status = isExam ? 'экзамена' : 'работы'
  const persisted = isExam && 'course' in item
    ? await finishExam(c, item, decision, scores, comment, at)
    : await finishWork(c, id, decision, scores, comment, at)
  if (!persisted) return c.say('Заявка больше не доступна для проверки.')
  await setState(env, user)
  return c.say('Решение по заявке ' + status + ' №' + id + ' сохранено.' + (isExam ? ' Проверьте результат в истории.' : ''),
    [[btn('К очереди', 'review')], [menu()]])
}

async function finishWork(c: Context, id: number, decision: string, scores: number[], comment: string, at: number) {
  const total = scores.reduce((sum, value) => sum + value, 0)
  const next = decision === 'принять' ? 'approved' : 'revision'
  const check = "WHERE id=? AND reviewer_id=? AND status='claimed' AND EXISTS(SELECT 1 FROM user_roles WHERE user_id=submissions.reviewer_id AND role='reviewer')"
  const { env, user } = c
  const results = await env.DB.batch([
    stmt(env, 'INSERT INTO reviews(reviewer_id,submission_id,score,criteria,comment,created_at) SELECT reviewer_id,id,?,?,?,? FROM submissions ' + check,
      total, JSON.stringify(scores), comment, at, id, user.id),
    stmt(env, 'INSERT INTO notifications(user_id,body,created_at) SELECT user_id,?,? FROM submissions ' + check,
      'Работа №' + id + (next === 'approved' ? ' принята.' : ' возвращена на доработку.') + '\n' + total + '/100\n' + comment, at, id, user.id),
    stmt(env, 'UPDATE submissions SET status=? ' + check, next, id, user.id),
  ])
  return Boolean(results[2].meta.changes)
}

async function finishExam(c: Context, attempt: Attempt, decision: string, scores: number[], comment: string, at: number) {
  const { env, user } = c
  const id = attempt.id
  const workScore = await one<{ score: number }>(env, `SELECT avg(r.score) score FROM reviews r JOIN submissions s ON s.id=r.submission_id
    JOIN practical_tasks t ON t.id=s.task_id WHERE s.user_id=? AND s.status='approved' AND t.course=?`, attempt.user_id, attempt.course)
  const openAvg = (scores[0] + scores[1]) / 2
  const practical = Math.round((workScore?.score ?? 0) / 2 + openAvg / 2)
  const result = grade(attempt.theory ?? 0, practical, attempt.pass_score)
  const eligible = await one(env, `SELECT 1 FROM users u JOIN courses c ON c.id=? WHERE u.id=? AND u.blocked=0 AND NOT EXISTS (
    SELECT 1 FROM courses p WHERE p.seq<c.seq AND NOT EXISTS (
      SELECT 1 FROM licenses l WHERE l.user_id=u.id AND l.course=p.id AND l.status='valid'))`, attempt.course, attempt.user_id)
  const passed = result.passed && decision === 'одобрить' && Boolean(eligible)
  const reason = !eligible ? ' Предыдущая лицензия недействительна или профиль заблокирован.' :
    result.passed && !passed ? ' Лицензер отклонил заявку.' : !result.passed ? ' Баллы ниже условий прохождения.' : ''
  const check = "WHERE id=? AND reviewer_id=? AND status='claimed' AND EXISTS(SELECT 1 FROM user_roles WHERE user_id=exam_attempts.reviewer_id AND role='reviewer')"
  const results = await env.DB.batch([
    stmt(env, 'INSERT INTO reviews(reviewer_id,attempt_id,score,criteria,comment,created_at) SELECT reviewer_id,id,?,?,?,? FROM exam_attempts ' + check,
      Math.round(openAvg), JSON.stringify(scores), comment, at, id, user.id),
    stmt(env, `UPDATE exam_answers SET points=CASE WHEN position=(SELECT min(position) FROM exam_answers WHERE attempt_id=?1 AND kind='open') THEN ?2 ELSE ?3 END
      WHERE attempt_id=?1 AND kind='open' AND EXISTS(SELECT 1 FROM exam_attempts a WHERE a.id=?1
        AND a.reviewer_id=?4 AND a.status='claimed' AND EXISTS(SELECT 1 FROM user_roles WHERE user_id=?4 AND role='reviewer'))`,
      id, scores[0], scores[1], user.id),
    stmt(env, 'INSERT INTO notifications(user_id,body,created_at) SELECT user_id,?,? FROM exam_attempts ' + check,
      'Экзамен №' + id + (passed ? ' сдан.' : ' не сдан.') + ' Итог: ' + result.total + '/100.' + reason + '\n' + comment, at, id, user.id),
    stmt(env, "UPDATE exam_attempts SET status=?,finished_at=?,practical=?,total=?,feedback=? " + check,
      passed ? 'passed' : 'failed', at, practical, result.total, comment + reason, id, user.id),
  ])
  return Boolean(results[3].meta.changes)
}
