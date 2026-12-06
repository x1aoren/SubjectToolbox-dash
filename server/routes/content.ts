/**
 * 内容版本的管理端接口（控制台用）。
 *
 * 权限独立于云端配置：`content.view` 查看、`content.publish` 发布 / 回滚。
 * 内容发布是一次不可逆的写入（新版本只会追加），回滚靠「把生效版本指回旧版」。
 */
import type { FastifyInstance } from 'fastify'
import { requirePermission } from '../auth.js'
import { audit, clampText, fail } from '../http.js'
import {
  activeContent,
  contentCoverage,
  contentVersionDetail,
  listContentVersions,
  publishContentVersion,
  rollbackContentVersion,
  type ContentDiagramInput,
  type ContentFileInput,
} from '../content-domain.js'
import { TOOL_BY_ID } from '../catalog.js'

type Row = Record<string, unknown>

/** 允许挂示意图的父工具：只有「交互示意图」这类工具才需要子项。 */
const DIAGRAM_PARENTS = new Set(
  [...TOOL_BY_ID.values()]
    .filter((tool) => (tool.kind ?? 'tool') === 'tool' && tool.id.endsWith('.diagram'))
    .map((tool) => tool.id),
)

export async function contentRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/content/versions', async (request) => {
    requirePermission(request, 'content.view')
    return {
      ok: true,
      active: activeContent(),
      diagramParents: [...DIAGRAM_PARENTS].map((id) => ({
        id,
        title: TOOL_BY_ID.get(id)?.title ?? id,
        subjectId: TOOL_BY_ID.get(id)?.subjectId ?? 'other',
      })),
      versions: listContentVersions(),
      coverage: contentCoverage(),
    }
  })

  app.get('/api/content/versions/:version', async (request) => {
    requirePermission(request, 'content.view')
    const version = Number((request.params as Row).version)
    if (!Number.isFinite(version)) fail(400, 'invalid_version', '版本号不合法')
    const detail = contentVersionDetail(version)
    if (!detail) fail(404, 'not_found', '内容版本不存在')
    return { ok: true, version: detail }
  })

  app.post('/api/content/publish', async (request) => {
    const user = requirePermission(request, 'content.publish')
    const body = (request.body ?? {}) as Row

    const rawFiles = Array.isArray(body.files) ? body.files : []
    const files: ContentFileInput[] = rawFiles.map((entry, index) => {
      if (typeof entry !== 'object' || entry === null) {
        fail(400, 'invalid_files', `files[${index}] 不是对象`)
      }
      const item = entry as Row
      const path = clampText(item.path, 200)
      const contentBase64 = typeof item.contentBase64 === 'string' ? item.contentBase64 : ''
      if (!path) fail(400, 'invalid_files', `files[${index}] 缺少路径`)
      if (!contentBase64) fail(400, 'invalid_files', `files[${index}] 缺少内容`)
      const kind =
        item.kind === 'html' || item.kind === 'sqlite' || item.kind === 'asset'
          ? item.kind
          : undefined
      return { path, kind, contentBase64 }
    })

    const rawDiagrams = Array.isArray(body.diagrams) ? body.diagrams : []
    const diagrams: ContentDiagramInput[] = rawDiagrams.map((entry, index) => {
      if (typeof entry !== 'object' || entry === null) {
        fail(400, 'invalid_diagrams', `diagrams[${index}] 不是对象`)
      }
      const item = entry as Row
      const parentId = clampText(item.parentId, 80)
      if (!DIAGRAM_PARENTS.has(parentId)) {
        fail(400, 'invalid_diagrams', `diagrams[${index}] 的父工具不支持挂示意图：${parentId}`)
      }
      const keywords = Array.isArray(item.keywords)
        ? item.keywords.map((word) => clampText(word, 24)).filter(Boolean).slice(0, 20)
        : clampText(item.keywords, 200)
            .split(/[,，\s]+/)
            .filter(Boolean)
            .slice(0, 20)
      const kind = item.kind === 'image' ? 'image' : item.kind === 'html' ? 'html' : undefined
      return {
        id: clampText(item.id, 80),
        parentId,
        title: clampText(item.title, 40),
        summary: clampText(item.summary, 120),
        glyph: clampText(item.glyph, 2),
        tag: clampText(item.tag, 12),
        path: clampText(item.path, 200),
        keywords,
        managedId: clampText(item.managedId, 80),
        kind,
      }
    })

    const removePaths = Array.isArray(body.removePaths)
      ? body.removePaths.map((path) => clampText(path, 200)).filter(Boolean)
      : []
    const removeDiagramIds = Array.isArray(body.removeDiagramIds)
      ? body.removeDiagramIds.map((id) => clampText(id, 80)).filter(Boolean)
      : []

    // 更新日志条目：控制台按 NEW / IMPROVE / FIX 分行填写，客户端「关于」页直接渲染
    const rawChanges = Array.isArray(body.changes) ? body.changes : []
    const changes = rawChanges.map((entry) => {
      const item = (typeof entry === 'object' && entry !== null ? entry : {}) as Row
      return {
        kind: clampText(item.kind, 10).toUpperCase(),
        text: clampText(item.text, 240),
      }
    })

    const minAppVersionCode = Number(body.minAppVersionCode)
    const result = publishContentVersion(
      {
        notes: clampText(body.notes, 200),
        minAppVersionCode:
          Number.isFinite(minAppVersionCode) && minAppVersionCode > 0
            ? Math.floor(minAppVersionCode)
            : 0,
        files,
        diagrams,
        removePaths,
        removeDiagramIds,
        changes,
      },
      { id: user.id, name: user.displayName },
    )

    audit(
      request,
      user,
      'content.publish',
      'content',
      String(result.version),
      `内容 v${result.version}`,
      `发布内容 v${result.version}：${files.length} 个文件、${diagrams.length} 张示意图、${changes.length} 条日志`,
    )
    return { ok: true, version: result.version, versions: listContentVersions() }
  })

  app.post('/api/content/activate', async (request) => {
    const user = requirePermission(request, 'content.publish')
    const body = (request.body ?? {}) as Row
    const version = Number(body.version)
    if (!Number.isFinite(version)) fail(400, 'invalid_version', '版本号不合法')
    const result = rollbackContentVersion(version, { id: user.id, name: user.displayName })
    audit(
      request,
      user,
      'content.rollback',
      'content',
      String(result.version),
      `内容 v${result.version}`,
      `回滚到 v${version}（生成新版本 v${result.version}）`,
    )
    return {
      ok: true,
      version: result.version,
      active: activeContent(),
      versions: listContentVersions(),
    }
  })
}
