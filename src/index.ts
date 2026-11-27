import { now, run, type Env } from './database/db.ts'
import { webhook } from './middleware/webhook.ts'
import { expire } from './services/exams.ts'
import { publish } from './services/publication.ts'
import { registry } from './web/registry.ts'

export default {
  async fetch(request: Request, env: Env) {
    try {
      const response = new URL(request.url).pathname === '/telegram/webhook'
        ? await webhook(request, env)
        : await registry(request, env)
      return request.method === 'HEAD' ? new Response(null, response) : response
    } catch {
      console.error('Academy request failed')
      return new Response('Сервис временно недоступен.', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
    }
  },
  async scheduled(_event, env) {
    const results = await Promise.allSettled([
      expire(env),
      publish(env),
      run(env, 'DELETE FROM processed_updates WHERE update_id IN (SELECT update_id FROM processed_updates WHERE started_at<? LIMIT 400)', now() - 7 * 86400),
      run(env, 'DELETE FROM user_locks WHERE expires_at<?', now() - 3600),
    ])
    if (results.some(result => result.status === 'rejected')) console.error('Academy scheduled task failed')
  },
} satisfies ExportedHandler<Env>
