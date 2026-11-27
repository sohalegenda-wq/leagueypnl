import { btn, type Button } from '../services/telegram.ts'

export const menu = () => btn('Главное меню', 'home')
export const home = (reviewer: boolean, admin: boolean): Button[][] => [
  [btn('Мой профиль', 'profile'), btn('Академия', 'courses')],
  [btn('Учебные материалы', 'materials'), btn('Практические задания', 'practice')],
  [btn('Экзамены', 'exams'), btn('Мои лицензии', 'licenses')],
  [btn('Реестр тренеров', 'registry'), btn('Лицензеры', 'reviewers')],
  [btn('Апелляции', 'appeals'), btn('Новости академии', 'news')],
  [btn('Поддержка', 'support')],
  ...(reviewer ? [[btn('Кабинет лицензера', 'review')]] : []),
  ...(admin ? [[btn('Административная панель', 'admin')]] : []),
]
