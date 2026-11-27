import { all, now, one, run, stmt, type Env } from '../database/db.ts'

export interface Course { id: string; seq: number; title: string; pass_score: number; exam_minutes: number }
export interface Attempt {
  id: number; user_id: number; course: string; status: string; deadline: number; finished_at: number | null
  pass_score: number; theory: number | null; practical: number | null; total: number | null
  feedback: string | null; reviewer_id: number | null
}
export interface Answer {
  position: number; kind: 'single' | 'multi' | 'case' | 'open'; prompt: string; options: string
  answer_key: string; guidance: string; answer: string | null; points: number | null
}

export const thresholds = [30, 25, 20, 15, 10]
export function grade(theory: number, practical: number, threshold: number) {
  const weighted = 2 * theory + 3 * practical
  return { total: weighted / 5, passed: theory >= 50 && practical >= 50 && weighted >= threshold * 5 }
}

export function exactAnswer(selected: number[], expected: number[]) {
  return selected.length === expected.length && new Set(selected).size === selected.length &&
    selected.every(value => expected.includes(value))
}

export function shuffle<T>(values: T[]) {
  const result = [...values]
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    const value = result[i]
    result[i] = result[j]
    result[j] = value
  }
  return result
}

export const courseList = (env: Env) => all<Course>(env, 'SELECT * FROM courses ORDER BY seq')
export const courseAccess = (env: Env, userId: number, course: string) =>
  one<Course>(env, `SELECT c.* FROM courses c WHERE c.id=? AND NOT EXISTS (
    SELECT 1 FROM courses p WHERE p.seq<c.seq AND NOT EXISTS (
      SELECT 1 FROM licenses l WHERE l.user_id=? AND l.course=p.id AND l.status='valid'))`, course, userId)

export async function expire(env: Env, at = now()) {
  await run(env, `UPDATE exam_attempts SET status='failed',finished_at=deadline,feedback='Время истекло.'
    WHERE id IN (SELECT id FROM exam_attempts WHERE status='active' AND deadline<=? LIMIT 100)`, at)
}

export async function startExam(env: Env, userId: number, course: Course) {
  const at = now()
  await run(env, `UPDATE exam_attempts SET status='failed',finished_at=deadline,feedback='Время истекло.'
    WHERE user_id=? AND course=? AND status='active' AND deadline<=?`, userId, course.id, at)
  const existing = await one<Attempt>(env, 'SELECT * FROM exam_attempts WHERE user_id=? AND course=? ORDER BY id DESC LIMIT 1', userId, course.id)
  if (existing && ['active', 'pending', 'claimed', 'passed'].includes(existing.status)) return { attempt: existing }
  if (existing?.finished_at && existing.finished_at + 86400 > at) {
    return { error: 'Повторная сдача доступна через 24 часа после неудачной попытки.' }
  }
  const missing = await one<{ lessons: number; tasks: number; missing_lessons: number; missing_tasks: number }>(env, `SELECT
    (SELECT count(*) FROM lessons WHERE course=?1 AND active=1) lessons,
    (SELECT count(*) FROM practical_tasks WHERE course=?1) tasks,
    (SELECT count(*) FROM lessons l WHERE l.course=?1 AND l.active=1 AND NOT EXISTS
      (SELECT 1 FROM lesson_progress lp WHERE lp.lesson_id=l.id AND lp.user_id=?2)) missing_lessons,
    (SELECT count(*) FROM practical_tasks t WHERE t.course=?1 AND NOT EXISTS
      (SELECT 1 FROM submissions s WHERE s.task_id=t.id AND s.user_id=?2 AND s.status='approved')) missing_tasks`, course.id, userId)
  if (!missing?.lessons || !missing.tasks || missing.missing_lessons || missing.missing_tasks) {
    return { error: 'Для допуска изучите все обязательные уроки и получите одобрение по всем практическим заданиям.' }
  }
  if (await one(env, 'SELECT 1 FROM licenses WHERE user_id=? AND course=?', userId, course.id)) {
    return { error: 'Лицензия этой категории уже была выдана. Вопросы по её статусу принимает поддержка.' }
  }
  const candidates = await all<{ id: number; kind: Answer['kind']; prompt: string; guidance: string; choices: string }>(env, `
    SELECT q.id,q.kind,q.prompt,q.guidance,(SELECT json_group_array(json_object('label',o.label,'correct',o.correct))
      FROM question_options o WHERE o.question_id=q.id) choices
    FROM questions q WHERE q.course=? AND q.active=1`, course.id)
  const quota = { single: 4, multi: 3, case: 3, open: 2 }
  const selected = Object.entries(quota).flatMap(([kind, count]) =>
    shuffle(candidates.filter(question => question.kind === kind)).slice(0, count))
  if (selected.length < 12) return { error: 'В банке недостаточно вопросов каждого типа. Сообщите администрации.' }
  const snapshot = shuffle(selected).map(q => {
    const options = shuffle(JSON.parse(q.choices) as { label: string; correct: number }[])
    return [q.id, q.kind, q.prompt, options.map(o => o.label), options.flatMap((o, i) => o.correct ? [i] : []), q.guidance]
  })
  await env.DB.batch([
    stmt(env, `INSERT OR IGNORE INTO exam_attempts(user_id,course,status,started_at,deadline,pass_score)
      SELECT ?1,c.id,'active',?3,?3+c.exam_minutes*60,c.pass_score FROM courses c WHERE c.id=?2
      AND NOT EXISTS(SELECT 1 FROM licenses WHERE user_id=?1 AND course=?2)
      AND NOT EXISTS(SELECT 1 FROM lessons l WHERE l.course=?2 AND l.active=1 AND NOT EXISTS
        (SELECT 1 FROM lesson_progress p WHERE p.user_id=?1 AND p.lesson_id=l.id))
      AND NOT EXISTS(SELECT 1 FROM practical_tasks t WHERE t.course=?2 AND NOT EXISTS
        (SELECT 1 FROM submissions s WHERE s.user_id=?1 AND s.task_id=t.id AND s.status='approved'))
      AND NOT EXISTS(SELECT 1 FROM courses p WHERE p.seq<c.seq AND NOT EXISTS
        (SELECT 1 FROM licenses l WHERE l.user_id=?1 AND l.course=p.id AND l.status='valid'))`, userId, course.id, at),
    stmt(env, `INSERT INTO exam_answers(attempt_id,position,question_id,kind,prompt,options,answer_key,guidance)
      SELECT a.id,j.key+1,json_extract(j.value,'$[0]'),json_extract(j.value,'$[1]'),json_extract(j.value,'$[2]'),
        json_extract(j.value,'$[3]'),json_extract(j.value,'$[4]'),json_extract(j.value,'$[5]')
      FROM exam_attempts a,json_each(?4) j WHERE a.user_id=?1 AND a.course=?2 AND a.started_at=?3
        AND a.status='active' AND NOT EXISTS(SELECT 1 FROM exam_answers x WHERE x.attempt_id=a.id)`, userId, course.id, at, JSON.stringify(snapshot)),
  ])
  const attempt = await one<Attempt>(env, `SELECT * FROM exam_attempts WHERE user_id=? AND course=? AND status='active'`, userId, course.id)
  return attempt ? { attempt } : { error: 'Условия допуска изменились. Проверьте прогресс и лицензии.' }
}

export const examAttempt = (env: Env, userId: number, id: number) =>
  one<Attempt>(env, 'SELECT * FROM exam_attempts WHERE id=? AND user_id=?', id, userId)

export const nextQuestion = (env: Env, id: number) =>
  one<Answer>(env, 'SELECT * FROM exam_answers WHERE attempt_id=? AND points IS NULL AND (kind<>\'open\' OR answer IS NULL) ORDER BY position LIMIT 1', id)

export async function recordAnswer(env: Env, attempt: Attempt, question: Answer, response: number[] | string) {
  const open = question.kind === 'open'
  const points = typeof response === 'string' ? null : Number(exactAnswer(response, JSON.parse(question.answer_key)))
  return run(env, `UPDATE exam_answers SET answer=?,points=? WHERE attempt_id=? AND position=? AND points IS NULL
    AND (kind<>'open' OR answer IS NULL) AND kind=? AND EXISTS (
      SELECT 1 FROM exam_attempts a WHERE a.id=attempt_id AND a.status='active' AND a.deadline>?)`,
  open ? String(response) : JSON.stringify(response), points, attempt.id, question.position, question.kind, now())
}

export async function submitExam(env: Env, attempt: Attempt) {
  await run(env, `UPDATE exam_attempts SET status='pending',theory=(
      SELECT round(avg(points)*100) FROM exam_answers WHERE attempt_id=?1 AND kind<>'open')
    WHERE id=?1 AND status='active' AND deadline>?2
      AND NOT EXISTS(SELECT 1 FROM exam_answers WHERE attempt_id=?1 AND (answer IS NULL OR (kind<>'open' AND points IS NULL)))`,
  attempt.id, now())
}
