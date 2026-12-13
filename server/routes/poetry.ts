/**
 * 古诗词内容编辑接口（控制台用）。
 *
 * 权限沿用内容链路：`content.view` 查看，`content.publish` 才能导入 / 保存 / 发布。
 * 自动保存只写草稿、不写审计（否则每 0.8 秒一条日志），导入 / 丢弃 / 发布都留痕。
 */
import type { FastifyInstance } from 'fastify'
import { requirePermission } from '../auth.js'
import { audit, clampText, fail } from '../http.js'
import {
  discardPoetryDraft,
  ensurePoetryDataset,
  importPoetry,
  poetryJsonFile,
  publishPoetry,
  savePoetryDraft,
} from '../poetry-domain.js'

type Row = Record<string, unknown>

export async function poetryRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/content/poetry', async (request) => {
    requirePermission(request, 'content.view')
    return { ok: true, ...ensurePoetryDataset() }
  })

  app.get('/api/content/poetry/export', async (request, reply) => {
    requirePermission(request, 'content.view')
    const file = poetryJsonFile()
    return reply
      .header('Content-Type', 'application/json; charset=utf-8')
      .header('Content-Disposition', `attachment; filename="${file.fileName}"`)
      .send(file.body)
  })

  app.post('/api/content/poetry/import', async (request) => {
    const user = requirePermission(request, 'content.publish')
    const body = (request.body ?? {}) as Row
    const text = typeof body.text === 'string' ? body.text : ''
    const contentBase64 = typeof body.contentBase64 === 'string' ? body.contentBase64 : ''
    if (!text && !contentBase64) fail(400, 'empty_file', '没有拿到文件内容')

    const detail = importPoetry(
      {
        text,
        contentBase64,
        fileName: clampText(body.fileName, 200),
        force: body.force === true,
      },
      { id: user.id, name: user.displayName },
    )

    audit(
      request,
      user,
      'poetry.import',
      'content',
      'poems',
      '古诗词 JSON',
      `导入古诗词 JSON：${detail.counts.books} 册 / ${detail.counts.poems} 篇`,
    )
    return { ok: true, ...detail }
  })

  app.put('/api/content/poetry/draft', async (request) => {
    const user = requirePermission(request, 'content.publish')
    const body = (request.body ?? {}) as Row
    const detail = savePoetryDraft(
      { books: body.books },
      { id: user.id, name: user.displayName },
    )
    return { ok: true, ...detail }
  })

  app.post('/api/content/poetry/discard', async (request) => {
    const user = requirePermission(request, 'content.publish')
    const detail = discardPoetryDraft({ id: user.id, name: user.displayName })
    audit(
      request,
      user,
      'poetry.discard',
      'content',
      'poems',
      '古诗词 JSON',
      '丢弃古诗词草稿改动，回到上次导入 / 发布的基线',
    )
    return { ok: true, ...detail }
  })

  app.post('/api/content/poetry/publish', async (request) => {
    const user = requirePermission(request, 'content.publish')
    const body = (request.body ?? {}) as Row

    const rawChanges = Array.isArray(body.changes) ? body.changes : []
    const changes = rawChanges.map((entry) => {
      const item = (typeof entry === 'object' && entry !== null ? entry : {}) as Row
      return { kind: clampText(item.kind, 10).toUpperCase(), text: clampText(item.text, 240) }
    })

    const minAppVersionCode = Number(body.minAppVersionCode)
    const result = publishPoetry(
      {
        notes: clampText(body.notes, 200),
        minAppVersionCode:
          Number.isFinite(minAppVersionCode) && minAppVersionCode > 0
            ? Math.floor(minAppVersionCode)
            : 0,
        changes,
      },
      { id: user.id, name: user.displayName },
    )

    audit(
      request,
      user,
      'poetry.publish',
      'content',
      String(result.version),
      `古诗词内容 v${result.version}`,
      `发布古诗词内容 v${result.version}：${result.detail.counts.poems} 篇、${changes.length} 条日志`,
    )
    return { ok: true, version: result.version, ...result.detail }
  })
}