import { all, number, one, searchKey, type Env } from '../database/db.ts'
import { licensePath, publicFields, statusText, type License } from '../services/publication.ts'

export const escape = (text: string | number) => String(text).replace(/[&<>"']/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char] ?? char)
const issued = (ts: number) => new Intl.DateTimeFormat('ru-RU', { dateStyle: 'medium', timeZone: 'UTC' }).format(ts * 1000)
const categories = ['D', 'C', 'B', 'A', 'S']
const common = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, nofollow',
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
}

const style = `
:root{--navy:#13243a;--ink:#18232d;--muted:#4c5c69;--line:#d6dde3;--paper:#f3f5f6}
*{box-sizing:border-box}body{margin:0;color:var(--ink);background:var(--paper);font:16px/1.55 system-ui,sans-serif}
header{background:var(--navy);color:#fff;border-bottom:4px solid #9aa9b6}
.brand{display:flex;align-items:center;gap:.85rem;padding:1.2rem 0;text-decoration:none;color:inherit;font-weight:680}
.mark{display:grid;place-items:center;width:2.6rem;height:2.6rem;border:1px solid #b4bfca;letter-spacing:.08em;font-size:.7rem}
.wrap{width:min(100% - 2.5rem,63rem);margin:auto}main{padding:3.6rem 0}
h1{font-size:clamp(2rem,6vw,3.55rem);line-height:1.03;letter-spacing:-.055em;margin:0 0 .8rem}
p{margin:.5rem 0 1.5rem}.muted{color:var(--muted)}
form,.panel{background:#fff;border:1px solid var(--line);padding:1.35rem;margin:1.5rem 0}
form{display:grid;grid-template-columns:minmax(0,1fr) minmax(8rem,13rem) auto;gap:1rem;align-items:end}
label{font-weight:650;display:block;margin-bottom:.35rem}input,select,button,.button{min-height:2.9rem;border-radius:0;font:inherit}
input,select{padding:.55rem .7rem;width:100%;border:1px solid #83919e;color:var(--ink);background:#fff}
button,.button{display:inline-flex;align-items:center;justify-content:center;background:var(--navy);color:#fff;border:1px solid var(--navy);padding:.55rem 1.15rem;text-decoration:none;font-weight:650;cursor:pointer}
a{color:#163c65;text-underline-offset:.22em}a:focus-visible,input:focus-visible,select:focus-visible,button:focus-visible{outline:3px solid #a06920;outline-offset:3px}
.results{list-style:none;padding:0;margin:1rem 0}.results li{border-top:1px solid var(--line);padding:.8rem 0;display:grid;grid-template-columns:1fr auto auto;gap:1rem;align-items:center}
.results small{display:block;color:var(--muted)}.state{font-size:.88rem;font-weight:680;color:#285748}.revoked{color:#922f32}
dl{display:grid;grid-template-columns:minmax(7rem,1fr) 2fr;gap:.6rem;margin:0}dt{color:var(--muted)}dd{margin:0;overflow-wrap:anywhere}
footer{border-top:1px solid var(--line);color:var(--muted);padding:1.3rem 0;margin-top:1rem;font-size:.9rem}
@media(max-width:620px){main{padding-top:2.35rem}form{grid-template-columns:1fr}.results li{grid-template-columns:1fr auto;gap:.2rem}.results li a{grid-column:1/-1}.panel{padding:1rem}}
`

function html(title: string, body: string, status = 200) {
  return new Response(`<!doctype html><html lang="ru"><head><meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1"><title>${escape(title)} · TPNL</title><style>${style}</style>
  </head><body><header><div class="wrap"><a href="/" class="brand"><span class="mark" aria-hidden="true">TPNL</span>Coach Academy</a></div></header>
  <main class="wrap">${body}</main><footer><div class="wrap">TPNL Coach Academy · Внутренние квалификации академии. Они не заменяют лицензии FIFA, UEFA и национальных федераций.</div></footer></body></html>`,
  { status, headers: { ...common, 'Content-Type': 'text/html; charset=utf-8' } })
}

export function certificate(l: License) {
  const holder = Array.from(l.holder)
  const fontSize = holder.length > 42 ? 25 : holder.length > 28 ? 34 : 48
  return new Response(`<svg xmlns="http://www.w3.org/2000/svg" width="1100" height="750" viewBox="0 0 1100 750" role="img" aria-labelledby="title">
    <title id="title">Сертификат ${escape(number(l.course, l.id))}</title>
    <rect width="1100" height="750" fill="#f5f6f7"/><rect x="32" y="32" width="1036" height="686" fill="#fff" stroke="#21364b" stroke-width="2"/>
    <rect x="44" y="44" width="1012" height="662" fill="none" stroke="#a4afbc"/>
    <rect x="44" y="44" width="1012" height="120" fill="#13243a"/>
    <g font-family="sans-serif" text-anchor="middle" fill="#18232d">
      <text x="550" y="117" fill="#fff" font-size="28" letter-spacing="6">TPNL COACH ACADEMY</text>
      <text x="550" y="236" font-size="32" letter-spacing="4">ТРЕНЕРСКАЯ ЛИЦЕНЗИЯ</text>
      <text x="550" y="289" font-size="24">Категория ${escape(l.course)} · ${escape(statusText(l.status))}</text>
      <text x="550" y="380" font-size="${fontSize}" font-weight="700">${escape(l.holder)}</text>
      <path d="M190 413H910" stroke="#a4afbc"/>
      <text x="550" y="476" font-size="23">Теория ${l.theory}/100 · Практика ${l.practical}/100 · Итог ${l.total}/100</text>
      <text x="550" y="530" font-size="19">${escape(number(l.course, l.id))} · ${escape(issued(l.issued_at))} · ${escape(l.reviewer)}</text>
      <text x="550" y="640" font-size="16" fill="#4c5c69">Внутренняя квалификация TPNL · Проверьте статус в публичном реестре</text>
    </g></svg>`, { headers: { ...common, 'Content-Type': 'image/svg+xml; charset=utf-8' } })
}

export async function registry(request: Request, env: Env) {
  const url = new URL(request.url)
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method not allowed', { status: 405, headers: { Allow: 'GET, HEAD' } })
  const individual = /^\/license\/(TPNL-([DCBAS])-(\d{6,12}))(\/certificate\.svg)?$/i.exec(url.pathname)
  if (individual) {
    const [, , course, id, svg] = individual
    const license = await one<License>(env, `SELECT ${publicFields} FROM licenses l JOIN users u ON u.id=l.user_id
      WHERE l.id=? AND l.course=? AND u.consent=1`, Number(id), course.toUpperCase())
    if (!license) return html('Запись не найдена', '<h1>Запись не найдена</h1><p>Проверьте номер лицензии. Доступ к записи зависит от согласия владельца.</p><a href="/">К поиску</a>', 404)
    if (svg) return certificate(license)
    const fields = [
      ['Номер', number(license.course, license.id)], ['Категория', license.course], ['Статус', statusText(license.status)],
      ['Дата выдачи', issued(license.issued_at)], ['Теория', license.theory + '/100'], ['Практика', license.practical + '/100'],
      ['Итог', license.total + '/100'], ['Проверка', license.reviewer],
    ]
    return html(number(license.course, license.id), `<a href="/">← К реестру</a><p class="muted">Лицензия TPNL</p>
      <h1>${escape(license.holder)}</h1><section class="panel"><dl>${fields.map(([key, value]) =>
        '<dt>' + escape(key) + '</dt><dd>' + escape(value) + '</dd>').join('')}</dl></section>
      <a class="button" href="${licensePath(license)}/certificate.svg">Открыть сертификат</a>`)
  }
  if (url.pathname !== '/') return html('Страница не найдена', '<h1>Страница не найдена</h1><a href="/">К реестру</a>', 404)
  const query = (url.searchParams.get('q') ?? '').trim().slice(0, 70)
  const category = categories.find(c => c === url.searchParams.get('category')) ?? ''
  const matchingNumber = /^TPNL-([DCBAS])-(\d{6,12})$/i.exec(query)
  const page = Math.min(500, Math.max(1, Number.parseInt(url.searchParams.get('page') ?? '1', 10) || 1))
  const rows = await all<License>(env, `SELECT ${publicFields} FROM licenses l JOIN users u ON u.id=l.user_id
    WHERE u.consent=1 AND (?1='' OR l.course=?1) AND
      (?2='' OR (?3 IS NOT NULL AND l.id=?3 AND l.course=?4) OR (?3 IS NULL AND instr(l.holder_search,?2)>0))
    ORDER BY l.id DESC LIMIT 26 OFFSET ?5`, category, searchKey(query), matchingNumber ? Number(matchingNumber[2]) : null,
    matchingNumber?.[1].toUpperCase() ?? null, (page - 1) * 25)
  const href = (p: number) => '/?' + escape(new URLSearchParams({ q: query, category, page: String(p) }).toString())
  return html('Реестр тренеров', `<h1>Реестр тренеров</h1><p class="muted">Проверьте номер, статус и сертификат лицензии TPNL.</p>
    <form method="get" action="/"><div><label for="q">Имя или номер лицензии</label>
      <input id="q" name="q" maxlength="70" value="${escape(query)}" placeholder="TPNL-D-000001"></div>
    <div><label for="category">Категория</label><select id="category" name="category">
      <option value="">Все категории</option>${categories.map(c => '<option' + (c === category ? ' selected' : '') + '>' + c + '</option>').join('')}</select></div>
    <button>Найти</button></form>
    ${rows.length ? '<ul class="results">' + rows.slice(0, 25).map(l => `<li><span><strong>${escape(l.holder)}</strong>
      <small>${escape(number(l.course, l.id))} · ${escape(issued(l.issued_at))}</small></span>
      <span class="state ${l.status === 'revoked' ? 'revoked' : ''}">${statusText(l.status)}</span>
      <a href="${licensePath(l)}">Проверить</a></li>`).join('') + '</ul>' : '<p>Подходящие публичные лицензии не найдены.</p>'}
    <nav aria-label="Страницы">${page > 1 ? '<a href="' + href(page - 1) + '">← Предыдущая</a> ' : ''}
    ${rows.length > 25 && page < 500 ? '<a href="' + href(page + 1) + '">Следующая →</a>' : ''}</nav>`)
}
