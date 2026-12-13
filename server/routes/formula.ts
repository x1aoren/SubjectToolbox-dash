/**
 * 公式大全编辑接口（控制台用）。
 *
 * 与古诗词同一套权限与发布链路：`content.view` 看，`content.publish` 才能导入 / 保存 / 发布。
 * 自动保存不写审计，其余写操作留痕。
 */
import type { FastifyInstance } from 'fastify'
import { requirePermission } from '../auth.js'
import { audit, clampText, fail } from '../http.js'
import {
  discardFormulaDraft,
  ensureFormulaDataset,
  formulaJsonFile,
  importFormulaDoc,
  publishFormulaDoc,
  saveFormulaDraft,
} from '../formula-domain.js'

type Row = Record<string, unknown>

export async function formulaRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/content/formula', async (request) => {
    requirePermission(request, 'content.view')
    return { ok: true, ...ensureFormulaDataset() }
  })

  app.get('/api/content/formula/export', async (request, reply) => {
    requirePermission(request, 'content.view')
    const file = formulaJsonFile()
    return reply
      .header('Content-Type', 'application/json; charset=utf-8')
      .header('Content-Disposition', `attachment; filename="${file.fileName}"`)
      .send(file.body)
  })

  app.post('/api/content/formula/import', async (request) => {
    const user = requirePermission(request, 'content.publish')
    const body = (request.body ?? {}) as Row
    const text = typeof body.text === 'string' ? body.text : ''
    const contentBase64 = typeof body.contentBase64 === 'string' ? body.contentBase64 : ''
    if (!text && !contentBase64) fail(400, 'empty_file', '没有拿到文件内容')

    const detail = importFormulaDoc(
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
      'formula.import',
      'content',
      'formulas',
      '公式大全 JSON',
      `导入公式 JSON：${detail.counts.total} 条`,
    )
    return { ok: true, ...detail }
  })

  app.put('/api/content/formula/draft', async (request) => {
    const user = requirePermission(request, 'content.publish')
    const body = (request.body ?? {}) as Row
    const detail = saveFormulaDraft(
      { formulas: body.formulas },
      { id: user.id, name: user.displayName },
    )
    return { ok: true, ...detail }
  })

  app.post('/api/content/formula/discard', async (request) => {
    const user = requirePermission(request, 'content.publish')
    const detail = discardFormulaDraft({ id: user.id, name: user.displayName })
    audit(
      request,
      user,
      'formula.discard',
      'content',
      'formulas',
      '公式大全 JSON',
      '丢弃公式草稿改动，回到上次导入 / 发布的基线',
    )
    return { ok: true, ...detail }
  })

  app.post('/api/content/formula/publish', async (request) => {
    const user = requirePermission(request, 'content.publish')
    const body = (request.body ?? {}) as Row

    const rawChanges = Array.isArray(body.changes) ? body.changes : []
    const changes = rawChanges.map((entry) => {
      const item = (typeof entry === 'object' && entry !== null ? entry : {}) as Row
      return { kind: clampText(item.kind, 10).toUpperCase(), text: clampText(item.text, 240) }
    })

    const minAppVersionCode = Number(body.minAppVersionCode)
    const result = publishFormulaDoc(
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
      'formula.publish',
      'content',
      String(result.version),
      `公式大全内容 v${result.version}`,
      `发布公式大全 v${result.version}：${result.detail.counts.total} 条、${changes.length} 条日志`,
    )
    return { ok: true, version: result.version, ...result.detail }
  })
}