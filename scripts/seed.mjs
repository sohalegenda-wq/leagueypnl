import { mkdir, readFile, writeFile } from 'node:fs/promises'

const root = new URL('../', import.meta.url)
const read = path => readFile(new URL(path, root), 'utf8')
const sources = JSON.parse(await read('content/sources.json'))
const practice = JSON.parse(await read('content/practice.json'))
const courses = [
  ['D', 'Основы футбольного тренерства', 60], ['C', 'Командная игра и тренировки', 65],
  ['B', 'Расширенная тактика', 70], ['A', 'Профессиональный уровень академии', 80],
  ['S', 'Собственная тренерская методология', 90],
]
const distractors = (await read('content/distractors.txt')).trim().split(/\r?\n/).map(line => line.split('|'))
if (distractors.length !== 50 || distractors.some(pair => pair.length !== 2 || pair.some(v => !v))) {
  throw new Error('Нужны два правдоподобных неверных варианта для каждой темы')
}
const sql = []
const prompts = new Set()
const literal = value => typeof value === 'number' ? String(value) : "'" + value.replaceAll("'", "''") + "'"
function insert(table, columns, ...values) {
  sql.push('INSERT INTO ' + table + '(' + columns + ') VALUES(' + values.map(literal).join(',') + ') ON CONFLICT DO NOTHING;')
}
function question(id, category, kind, prompt, guidance, right = [], wrong = []) {
  if (prompts.has(prompt)) throw new Error('Повтор вопроса ' + prompt)
  prompts.add(prompt)
  insert('questions', 'id,course,kind,prompt,guidance', id, category, kind, prompt, guidance)
  for (const [index, [label, correct]] of [...right.map(v => [v, 1]), ...wrong.map(v => [v, 0])].entries()) {
    insert('question_options', 'question_id,ordinal,label,correct', id, index + 1, label, correct)
  }
}
for (const [id, [title, url, checked]] of Object.entries(sources)) insert('sources', 'id,title,url,checked', id, title, url, checked)

for (const [index, [category, title, threshold]] of courses.entries()) {
  const prefix = (index + 1) * 1000
  insert('courses', 'id,seq,title,pass_score', category, index + 1, title, threshold)
  const lessons = (await read('content/' + category + '.txt')).trim().split(/\r?\n/)
  if (lessons.length !== 10 || practice[category]?.length !== 3) throw new Error('Неполный курс ' + category)
  for (const [i, row] of lessons.entries()) {
    const fields = row.split('|').map(field => field.trim())
    if (fields.length !== 14 || fields.some(field => !field)) throw new Error('Некорректный урок ' + category + '/' + (i + 1))
    const [lessonTitle, references, goal, theory, scenario, solution, support, error1, error2, metric, knowledge, key, open, rubric] = fields
    const sourceIds = references.split(',')
    if (sourceIds.some(id => !sources[id])) throw new Error('Неизвестный источник ' + references)
    const body = [
      'Цель\n' + goal, 'Теория\n' + theory, 'Практический пример\n' + scenario + '\n\n' + solution + '\n' + support,
      'Типичные ошибки\n• ' + error1 + '\n• ' + error2,
      'Вывод и проверка на поле\n' + metric,
      'Контрольные вопросы\n1. ' + knowledge + '\n2. ' + open,
    ].join('\n\n')
    const lessonId = prefix + i + 1
    insert('lessons', 'id,course,title,body', lessonId, category, lessonTitle, body)
    for (const source of sourceIds) insert('lesson_sources', 'lesson_id,source_id', lessonId, source)
    const q = prefix + i * 4
    const focus = 'Раздел «' + lessonTitle + '». '
    question(q + 1, category, 'single', knowledge, key + '. ' + theory,
      [key], distractors[index * 10 + i])
    question(q + 2, category, 'multi', focus + scenario + ' Какие два действия дополняют друг друга?',
      solution + ' ' + support, [solution, support], [error1, error2])
    question(q + 3, category, 'case', focus + scenario + ' Какой результат наблюдения лучше всего покажет, что решение работает?',
      metric + ' Сравните результат в сопоставимых игровых ситуациях.', [metric],
      ['Сравнить только итоговый счёт упражнения без разбора эпизодов', 'Посчитать общее число действий команды без связи с задачей', 'Записать только первый успешный эпизод за занятие'])
    question(q + 4, category, 'open', open, rubric)
  }
  for (const [i, [taskTitle, prompt]] of practice[category].entries()) {
    insert('practical_tasks', 'id,course,title,prompt', prefix + i + 1, category, taskTitle, prompt)
  }
}
await mkdir(new URL('.generated/', root), { recursive: true })
await writeFile(new URL('.generated/seed.sql', root), sql.join('\n') + '\n')
console.log('Подготовлены 50 уроков, ' + prompts.size + ' вопросов и 15 практических заданий.')
