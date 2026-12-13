/**
 * 内容版本域：后台发布的内容清单 + 客户端下载所需的文件。
 *
 * 设计要点：
 * - **内容版本与云端配置解耦**。配置修订管工具开关/公告/版本策略，内容版本管文件；
 *   两者各自发布，互不牵连。
 * - **blob 存储按 sha256 去重**。新版本只上传变化的文件，未变化的文件继续指向上一个
 *   blob，所以每加一版不会把磁盘按倍数撑大。
 * - **清单是全量真相**。发布时把上一版的文件集合复制过来再叠加本次改动，
 *   客户端因此始终看到「当前版本应有的全部文件」。
 * - **没有灰度**。1.1 起所有设备拿同一份内容，发布即全量。
 * - **版本更新日志**与文件同一个版本号：客户端「设置 → 关于 → 内容更新日志」直接读这里。
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { DATA_DIR, db, nowIso, tx } from './db.js'
import { fail } from './http.js'
import { TOOL_BY_ID, type Tool } from './catalog.js'

/** 内容文件的类型；sqlite 不进自动通道，见 publish 的说明。asset 是示意图目录里的 js / css / 字体等依赖。 */
export type ContentKind = 'json' | 'html' | 'sqlite' | 'asset'

/** 示意图的展示形式：可交互页面，或一张静态图片。 */
export type DiagramKind = 'html' | 'image'

export interface ContentFileRow {
  path: string
  sha256: string
  bytes: number
  kind: ContentKind
}

export interface ContentDiagramRow {
  id: string
  parentId: string
  title: string
  summary: string
  glyph: string
  tag: string
  path: string
  keywords: string[]
  managedId: string
  kind: DiagramKind
  sortOrder: number
}

export type ChangeKind = 'NEW' | 'IMPROVE' | 'FIX'

export interface ContentChangeItem {
  kind: ChangeKind
  text: string
}

export interface ContentVersionSummary {
  version: number
  notes: string
  createdAt: string
  createdByName: string
  minAppVersionCode: number
  fileCount: number
  totalBytes: number
  diagramCount: number
  changeCount: number
  active: boolean
}

export interface ContentVersionDetail extends ContentVersionSummary {
  files: ContentFileRow[]
  diagrams: ContentDiagramRow[]
  removedPaths: string[]
  changes: ContentChangeItem[]
}

/**
 * 内置内容基线：APK 里自带的那一份，版本号必须与客户端仓库
 * `app/src/main/assets/content/manifest.json` 的 `contentVersion` 一致。
 *
 * 这个数字不只是「起点」，它还是新版本的**下限**：客户端只在云端版本更高时才更新，
 * 所以一旦 APK 的清单跑到前面（发版时 `gen_manifest.py --bump`），而这里没跟上，
 * 后台发的新版本号比设备本地还低，设备会回「已是最新」——内容明明发了、设备却没变。
 * 每次发 APK 都要同步改这里。
 */
export const BASELINE_VERSION = 17

/**
 * 下一个内容版本号。
 *
 * 除了「上一版 / 库里最大版 / 基线」之外，还要看**设备上报过的版本**：
 * 发过 1.2.1 之后如果只按基线 +1 算，新版本会小于设备已有的 13，
 * 客户端拿到清单直接判定「已是最新」，后台以为发布成功、设备什么都没变
 * ——这就是「显示同步了其实没同步」在内容侧的成因。
 */
function nextContentVersion(previous: number): number {
  const latest = db()
    .prepare('SELECT version FROM content_versions ORDER BY version DESC LIMIT 1')
    .get() as { version: number } | undefined
  const reported = db()
    .prepare('SELECT MAX(content_version) AS v FROM devices')
    .get() as { v: number | null } | undefined
  return (
    Math.max(
      previous,
      Number(latest?.version ?? 0),
      BASELINE_VERSION,
      Number(reported?.v ?? 0),
    ) + 1
  )
}

const CONTENT_ROOT = resolve(DATA_DIR, 'content')
const BLOB_ROOT = resolve(CONTENT_ROOT, 'blobs')

const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg'])
const CHANGE_KINDS = new Set<string>(['NEW', 'IMPROVE', 'FIX'])
const MAX_CHANGES = 30

function ensureDirs(): void {
  mkdirSync(BLOB_ROOT, { recursive: true })
}

function blobPath(sha256: string): string {
  return resolve(BLOB_ROOT, sha256)
}

function extensionOf(path: string): string {
  const index = path.lastIndexOf('.')
  return index < 0 ? '' : path.slice(index + 1).toLowerCase()
}

function isImagePath(path: string): boolean {
  return IMAGE_EXTENSIONS.has(extensionOf(path))
}

/** `content/chinese/poems.json` → `chinese/poems.json`，并挡掉穿越。 */
export function normalizePath(raw: string): string {
  const trimmed = String(raw ?? '').trim().replace(/\\/g, '/')
  const withoutPrefix = trimmed.replace(/^\/+/, '').replace(/^content\//, '')
  const segments = withoutPrefix.split('/').filter(Boolean)
  if (segments.length === 0) return ''
  if (segments.some((part) => part === '.' || part === '..' || part.includes(':'))) return ''
  if (!segments.every((part) => /^[A-Za-z0-9._-]+$/.test(part))) return ''
  return `content/${segments.join('/')}`
}

/** 由扩展名推展示形式；后台也允许显式指定。 */
export function diagramKindOf(path: string, explicit?: string): DiagramKind {
  if (explicit === 'image' || explicit === 'html') return explicit
  return isImagePath(path) ? 'image' : 'html'
}

function activeVersion(): number {
  const row = db()
    .prepare("SELECT value FROM settings WHERE key = 'active_content_version'")
    .get() as { value: string } | undefined
  return Number(row?.value ?? 0) || 0
}

/** `/v1/config` 里下发的内容版本；0 表示后台还没发布过内容。 */
export function activeContent(): { version: number; notes: string } {
  const version = activeVersion()
  if (version <= 0) return { version: 0, notes: '' }
  const row = db()
    .prepare('SELECT notes FROM content_versions WHERE version = ?')
    .get(version) as { notes: string } | undefined
  return { version, notes: row?.notes ?? '' }
}

export function activeContentVersion(): number {
  return activeVersion()
}

/**
 * 内置示意图的固定管控 id：这十二张在 APK 里都单独注册过。
 * 云端用相同 id 覆盖它们时要沿用固定 id，避免多出一个管不到卡片的开关。
 */
const BUILT_IN_MANAGED_DIAGRAM_IDS: Record<string, string> = {
  'cell-division': 'biology.diagram.cell-division',
  'earth-motion': 'geography.diagram.earth-rotation',
  'cell-3d': 'biology.diagram.cell-3d',
  atp: 'biology.diagram.atp',
  dna: 'biology.diagram.dna',
  contour: 'geography.diagram.contour',
  river: 'geography.diagram.river',
  atmos: 'geography.diagram.atmos',
  stem: 'biology.diagram.stem',
  stomach: 'biology.diagram.stomach',
  drift: 'geography.diagram.drift',
  ocean: 'geography.diagram.ocean',
}

/** 云端示意图自动生成的开关 id 前缀，客户端 mergeDiagrams 用同一套规则。 */
export const DYNAMIC_DIAGRAM_TOOL_PREFIX = 'content.diagram.'

/**
 * 云端示意图的管控 id：显式 managedId 优先；覆盖内置图沿用固定 id；
 * 其余用 `content.diagram.<图 id>`。
 */
export function managedDiagramToolId(diagramId: string, managedId?: string): string {
  const explicit = (managedId ?? '').trim()
  if (explicit) return explicit
  return BUILT_IN_MANAGED_DIAGRAM_IDS[diagramId] ??
    `${DYNAMIC_DIAGRAM_TOOL_PREFIX}${diagramId}`
}

/** 当前生效内容版本里的云端示意图，转换成工具开关可用的目录条目。 */
export function managedDiagramTools(version = activeVersion()): Tool[] {
  if (version <= 0) return []
  const rows = db()
    .prepare(
      `SELECT d.id, d.parent_id, d.title, d.summary, d.glyph, d.managed_id
         FROM content_diagrams d
         JOIN content_versions v ON v.id = d.version_id
        WHERE v.version = ?
        ORDER BY d.sort_order, d.id`,
    )
    .all(version) as Array<Record<string, unknown>>
  const seen = new Set<string>()
  const tools: Tool[] = []
  for (const row of rows) {
    const id = managedDiagramToolId(String(row.id), String(row.managed_id ?? ''))
    // 与固定目录重名（例如覆盖内置的细胞分裂图）时沿用原来的开关，不重复建条目
    if (TOOL_BY_ID.has(id) || seen.has(id)) continue
    seen.add(id)
    const parentId = String(row.parent_id ?? '')
    const parent = TOOL_BY_ID.get(parentId)
    tools.push({
      id,
      subjectId: parent?.subjectId ?? 'other',
      title: String(row.title ?? id),
      summary: String(row.summary ?? ''),
      glyph: String(row.glyph ?? '图') || '图',
      icon: parent?.icon ?? 'library',
      weight: 0,
      kind: 'diagram',
      parentId,
      dynamic: true,
    })
  }
  return tools
}

/** 历史上出现过的全部云端示意图管控 id（配置里可能还留着已下架图的条目）。 */
export function allManagedDiagramToolIds(): Set<string> {
  const rows = db()
    .prepare('SELECT id, managed_id FROM content_diagrams')
    .all() as Array<Record<string, unknown>>
  return new Set(
    rows.map((row) => managedDiagramToolId(String(row.id), String(row.managed_id ?? ''))),
  )
}

export function listContentVersions(): ContentVersionSummary[] {
  const active = activeVersion()
  const rows = db()
    .prepare(
      `SELECT v.version, v.notes, v.created_at, v.created_by_name, v.min_app_version_code,
              (SELECT COUNT(*) FROM content_files f WHERE f.version_id = v.id) AS file_count,
              (SELECT COALESCE(SUM(f.bytes), 0) FROM content_files f WHERE f.version_id = v.id) AS total_bytes,
              (SELECT COUNT(*) FROM content_diagrams d WHERE d.version_id = v.id) AS diagram_count,
              (SELECT COUNT(*) FROM content_change_items c WHERE c.version_id = v.id) AS change_count
         FROM content_versions v
        ORDER BY v.version DESC`,
    )
    .all() as Array<Record<string, unknown>>
  return rows.map((row) => ({
    version: Number(row.version),
    notes: String(row.notes ?? ''),
    createdAt: String(row.created_at ?? ''),
    createdByName: String(row.created_by_name ?? ''),
    minAppVersionCode: Number(row.min_app_version_code ?? 0),
    fileCount: Number(row.file_count ?? 0),
    totalBytes: Number(row.total_bytes ?? 0),
    diagramCount: Number(row.diagram_count ?? 0),
    changeCount: Number(row.change_count ?? 0),
    active: Number(row.version) === active,
  }))
}

export function contentVersionDetail(version: number): ContentVersionDetail | null {
  const row = db()
    .prepare(
      `SELECT id, version, notes, created_at, created_by_name, min_app_version_code, removed_paths
         FROM content_versions WHERE version = ?`,
    )
    .get(version) as Record<string, unknown> | undefined
  if (!row) return null
  const versionId = Number(row.id)
  const files = db()
    .prepare('SELECT path, sha256, bytes, kind FROM content_files WHERE version_id = ? ORDER BY path')
    .all(versionId) as Array<Record<string, unknown>>
  const diagrams = db()
    .prepare(
      `SELECT id, parent_id, title, summary, glyph, tag, path, keywords, managed_id, kind, sort_order
         FROM content_diagrams WHERE version_id = ? ORDER BY parent_id, sort_order, id`,
    )
    .all(versionId) as Array<Record<string, unknown>>
  const changes = db()
    .prepare(
      'SELECT kind, text FROM content_change_items WHERE version_id = ? ORDER BY position',
    )
    .all(versionId) as Array<Record<string, unknown>>
  const summary = listContentVersions().find((item) => item.version === version)!
  return {
    ...summary,
    files: files.map((file) => ({
      path: String(file.path),
      sha256: String(file.sha256),
      bytes: Number(file.bytes),
      kind: String(file.kind) as ContentKind,
    })),
    diagrams: diagrams.map((item) => ({
      id: String(item.id),
      parentId: String(item.parent_id),
      title: String(item.title),
      summary: String(item.summary ?? ''),
      glyph: String(item.glyph ?? '图'),
      tag: String(item.tag ?? ''),
      path: String(item.path),
      keywords: JSON.parse(String(item.keywords ?? '[]')) as string[],
      managedId: String(item.managed_id ?? ''),
      kind: (String(item.kind ?? 'html') === 'image' ? 'image' : 'html') as DiagramKind,
      sortOrder: Number(item.sort_order ?? 0),
    })),
    removedPaths: JSON.parse(String(row.removed_paths ?? '[]')) as string[],
    changes: changes.map((item) => ({
      kind: (CHANGE_KINDS.has(String(item.kind)) ? String(item.kind) : 'NEW') as ChangeKind,
      text: String(item.text ?? ''),
    })),
  }
}

/**
 * 客户端清单：`GET /v1/content/manifest`。
 *
 * 返回全量文件列表 + 示意图列表 + 本版更新日志；`remove` 是截至本版累计删掉的文件，
 * 客户端会把本地覆盖层里对应的副本删掉，避免「清单里没有了、本地还在用旧文件」。
 */
export function contentManifest(version: number): Record<string, unknown> | null {
  const detail = contentVersionDetail(version)
  if (!detail) return null
  return {
    schema: 2,
    contentVersion: detail.version,
    minAppVersionCode: detail.minAppVersionCode,
    notes: detail.notes,
    publishedAt: detail.createdAt,
    files: detail.files,
    diagrams: detail.diagrams.map((item) => ({
      id: item.id,
      parentId: item.parentId,
      title: item.title,
      summary: item.summary,
      glyph: item.glyph,
      tag: item.tag,
      path: item.path,
      keywords: item.keywords,
      managedId: item.managedId,
      kind: item.kind,
    })),
    changes: detail.changes,
    remove: detail.removedPaths,
  }
}

/**
 * 内容更新日志（新 → 旧）。客户端「设置 → 关于 → 内容更新日志」用它渲染时间线。
 *
 * 只返回有日志条目的版本；基线版本没人写日志，不出现在列表里。
 */
export function contentChangelog(limit = 30): Array<{
  version: number
  notes: string
  publishedAt: string
  changes: ContentChangeItem[]
}> {
  const rows = db()
    .prepare(
      `SELECT id, version, notes, created_at
         FROM content_versions
        WHERE EXISTS (SELECT 1 FROM content_change_items c WHERE c.version_id = content_versions.id)
        ORDER BY version DESC
        LIMIT ?`,
    )
    .all(limit) as Array<Record<string, unknown>>
  const items = db().prepare(
    'SELECT kind, text FROM content_change_items WHERE version_id = ? ORDER BY position',
  )
  return rows.map((row) => ({
    version: Number(row.version),
    notes: String(row.notes ?? ''),
    publishedAt: String(row.created_at ?? ''),
    changes: (items.all(Number(row.id)) as Array<Record<string, unknown>>).map((item) => ({
      kind: (CHANGE_KINDS.has(String(item.kind)) ? String(item.kind) : 'NEW') as ChangeKind,
      text: String(item.text ?? ''),
    })),
  }))
}

export interface ContentCoverage {
  /** 在册设备总数。 */
  deviceCount: number
  /** 至少上报过一次内容版本的设备数。 */
  reportedDevices: number
  latestVersion: number
  /** 按设备上报的内容版本分布（含 0 = 未上报）。 */
  versions: Array<{ version: number; devices: number }>
  /** 当前生效版本里的示意图：有多少台设备的内容版本包含它。 */
  diagrams: Array<{ id: string; title: string; parentId: string; devices: number }>
}

/**
 * 内容版本覆盖：客户端只在心跳里上报「当前生效的内容版本」，
 * 具体有哪些图由该版本的示意图清单反推，不额外传图 id 列表。
 */
export function contentCoverage(): ContentCoverage {
  const latestVersion = activeVersion()
  const total = db().prepare('SELECT COUNT(*) AS n FROM devices').get() as { n: number }
  const reported = db()
    .prepare("SELECT COUNT(*) AS n FROM devices WHERE content_reported_at <> ''")
    .get() as { n: number }
  const versionRows = db()
    .prepare(
      `SELECT content_version AS version, COUNT(*) AS n FROM devices
        GROUP BY content_version ORDER BY content_version DESC`,
    )
    .all() as Array<{ version: number; n: number }>

  // 每个内容版本包含哪些示意图 id（版本是快照，同一 id 可能在多个版本里出现）
  const diagramRows = db()
    .prepare(
      `SELECT v.version, d.id FROM content_diagrams d
         JOIN content_versions v ON v.id = d.version_id`,
    )
    .all() as Array<{ version: number; id: string }>
  const idsByVersion = new Map<number, Set<string>>()
  for (const row of diagramRows) {
    const version = Number(row.version)
    if (!idsByVersion.has(version)) idsByVersion.set(version, new Set())
    idsByVersion.get(version)!.add(String(row.id))
  }
  const devicesByVersion = new Map(versionRows.map((row) => [Number(row.version), Number(row.n)]))

  const devicesById = new Map<string, number>()
  for (const [version, ids] of idsByVersion) {
    const devices = devicesByVersion.get(version) ?? 0
    if (!devices) continue
    for (const id of ids) devicesById.set(id, (devicesById.get(id) ?? 0) + devices)
  }

  const latestDiagrams = latestVersion > 0 ? contentVersionDetail(latestVersion)?.diagrams ?? [] : []
  return {
    deviceCount: Number(total.n),
    reportedDevices: Number(reported.n),
    latestVersion,
    versions: versionRows.map((row) => ({
      version: Number(row.version),
      devices: Number(row.n),
    })),
    diagrams: latestDiagrams.map((item) => ({
      id: item.id,
      title: item.title,
      parentId: item.parentId,
      devices: devicesById.get(item.id) ?? 0,
    })),
  }
}

/** 读一个已发布版本里的文件字节；路径必须在该版本清单内。 */
export function readContentBlob(version: number, path: string): Buffer | null {
  const row = db()
    .prepare(
      `SELECT f.sha256 FROM content_files f
         JOIN content_versions v ON v.id = f.version_id
        WHERE v.version = ? AND f.path = ?`,
    )
    .get(version, path) as { sha256: string } | undefined
  if (!row) return null
  const file = blobPath(row.sha256)
  if (!existsSync(file)) return null
  return readFileSync(file)
}

export interface ContentFileInput {
  path: string
  kind?: ContentKind
  /** base64；HTML / JSON / 图片都按字节落盘。 */
  contentBase64: string
}

export interface ContentDiagramInput {
  id: string
  parentId: string
  title: string
  summary?: string
  glyph?: string
  tag?: string
  path: string
  keywords?: string[]
  managedId?: string
  /** 缺省按扩展名推断（png/jpg/webp/gif/svg → image）。 */
  kind?: DiagramKind
}

export interface PublishContentInput {
  notes: string
  minAppVersionCode: number
  files: ContentFileInput[]
  diagrams: ContentDiagramInput[]
  /** 从清单里移除的内容路径（只影响后续版本，已下载的客户端会删掉覆盖层副本）。 */
  removePaths: string[]
  /** 从清单里移除的示意图 id；它独占的文件会一起删掉。 */
  removeDiagramIds: string[]
  /** 本版的更新日志条目。 */
  changes: Array<{ kind?: string; text: string }>
}

function clampChanges(input: Array<{ kind?: string; text: string }>): ContentChangeItem[] {
  return input
    .map((item) => ({
      kind: (CHANGE_KINDS.has(String(item.kind)) ? String(item.kind) : 'NEW') as ChangeKind,
      text: String(item.text ?? '').trim().slice(0, 240),
    }))
    .filter((item) => item.text.length > 0)
    .slice(0, MAX_CHANGES)
}

/**
 * 发布一个新内容版本。
 *
 * 文件全部按 sha256 落到 blob 目录；清单以「上一版全量 + 本次上传 - 本次移除」为准，
 * 因此客户端不需要理解增量，每次都能拿到一份自洽的完整清单。
 */
export function publishContentVersion(
  input: PublishContentInput,
  actor: { id: string | null; name: string },
): { version: number } {
  ensureDirs()
  const database = db()
  const previous = activeVersion()
  const nextVersion = nextContentVersion(previous)

  // 上一版的清单作为基础
  const carry = previous > 0 ? contentVersionDetail(previous) : null
  const filesByPath = new Map<string, ContentFileRow>()
  // 移除列表要**累积**：客户端可能从 v7 直接跳到 v9，看不到 v8 那次移除，
  // 只发「相对上一版」的差异会留下永远遮住安装包内容的孤儿文件。
  const removed = new Set<string>(carry?.removedPaths ?? [])
  carry?.files.forEach((file) => filesByPath.set(file.path, file))

  for (const path of input.removePaths) {
    const normalized = normalizePath(path)
    if (!normalized) continue
    filesByPath.delete(normalized)
    removed.add(normalized)
  }

  const uploadedPaths = new Set<string>()
  for (const file of input.files) {
    const normalized = normalizePath(file.path)
    if (!normalized) fail(400, 'invalid_path', `文件路径不合法：${file.path}`)
    const buffer = Buffer.from(file.contentBase64, 'base64')
    if (buffer.length === 0) fail(400, 'empty_file', `文件内容为空：${file.path}`)
    if (buffer.length > 32 * 1024 * 1024) fail(400, 'file_too_large', `文件过大：${file.path}`)
    const sha256 = createHash('sha256').update(buffer).digest('hex')
    const target = blobPath(sha256)
    if (!existsSync(target)) writeFileSync(target, buffer)
    filesByPath.set(normalized, {
      path: normalized,
      sha256,
      bytes: buffer.length,
      kind: file.kind ?? guessKind(normalized),
    })
    uploadedPaths.add(normalized)
    removed.delete(normalized)
  }

  // 示意图同样是「上一版全量 + 本次新增 - 本次移除」。
  // 否则管理员只想改一条诗词时，之前推过的示意图会被静默清空。
  const diagramsById = new Map<string, ContentDiagramRow>()
  carry?.diagrams.forEach((item) => diagramsById.set(item.id, item))

  const dropped: ContentDiagramRow[] = []
  for (const id of input.removeDiagramIds) {
    const existing = diagramsById.get(id)
    if (!existing) continue
    diagramsById.delete(id)
    dropped.push(existing)
  }
  // 被删掉的示意图如果没人再引用它的文件，文件也一起删掉，
  // 否则客户端会永远留着一份打不开的 HTML / 图片。
  // 多文件示意图的入口约定在 <id>/index.html，整个目录都是它的资源，按目录一起清理。
  for (const item of dropped) {
    const dir = item.path.endsWith('/index.html')
      ? item.path.slice(0, item.path.lastIndexOf('/'))
      : ''
    const stillUsed = [...diagramsById.values()].some((other) =>
      dir ? other.path.startsWith(`${dir}/`) : other.path === item.path,
    )
    if (stillUsed) continue
    const candidates = dir
      ? [...filesByPath.keys()].filter((path) => path.startsWith(`${dir}/`))
      : [item.path]
    for (const path of candidates) {
      if (!uploadedPaths.has(path) && filesByPath.has(path)) {
        filesByPath.delete(path)
        removed.add(path)
      }
    }
  }

  for (const item of input.diagrams) {
    const path = normalizePath(item.path)
    if (!path) fail(400, 'invalid_path', `示意图路径不合法：${item.path}`)
    if (!item.id.trim()) fail(400, 'invalid_diagram', '示意图缺少 id')
    if (!item.parentId.trim()) fail(400, 'invalid_diagram', '示意图缺少父工具')
    if (!TOOL_BY_ID.has(item.parentId.trim())) {
      fail(400, 'invalid_diagram', `示意图的父工具不存在：${item.parentId}`)
    }
    const row: ContentDiagramRow = {
      id: item.id.trim(),
      parentId: item.parentId.trim(),
      title: item.title.trim(),
      summary: item.summary?.trim() ?? '',
      glyph: (item.glyph?.trim() || '图').slice(0, 2),
      tag: item.tag?.trim() ?? '',
      path,
      keywords: item.keywords ?? [],
      // 每个云端图都要有一个稳定的开关 id，后台工具开关才能单独控制它
      managedId: managedDiagramToolId(item.id.trim(), item.managedId),
      kind: diagramKindOf(path, item.kind),
      sortOrder: 0,
    }
    // 示意图的资源必须在同一版的清单里，否则客户端会打开一个不存在的地址
    if (!filesByPath.has(path)) {
      fail(400, 'diagram_without_file', `示意图 ${row.title} 的文件没有随本次发布上传：${path}`)
    }
    diagramsById.set(row.id, row)
  }

  const finalDiagrams = [...diagramsById.values()].map((item, index) => ({
    ...item,
    sortOrder: index,
  }))
  const changes = clampChanges(input.changes)
  // 允许「删到空」：全部示意图被删掉后清单本就是空的（客户端回到安装包内容），
  // 这跟「什么都没做还点发布」是两回事，只有后者才该报错。
  const hasWork =
    input.files.length > 0 ||
    input.diagrams.length > 0 ||
    input.removePaths.length > 0 ||
    input.removeDiagramIds.length > 0 ||
    changes.length > 0
  if (!hasWork) fail(400, 'empty_content', '这次发布没有任何改动')
  const at = nowIso()
  tx((database2) => {
    const inserted = database2
      .prepare(
        `INSERT INTO content_versions(version, notes, min_app_version_code, removed_paths,
           created_by, created_by_name, created_at)
         VALUES(?,?,?,?,?,?,?)`,
      )
      .run(
        nextVersion,
        input.notes.trim(),
        input.minAppVersionCode,
        JSON.stringify([...removed]),
        actor.id,
        actor.name,
        at,
      )
    const id = Number(inserted.lastInsertRowid)

    const insertFile = database2.prepare(
      'INSERT INTO content_files(version_id, path, sha256, bytes, kind) VALUES(?,?,?,?,?)',
    )
    for (const file of filesByPath.values()) {
      insertFile.run(id, file.path, file.sha256, file.bytes, file.kind)
    }
    const insertDiagram = database2.prepare(
      `INSERT INTO content_diagrams(version_id, id, parent_id, title, summary, glyph, tag, path,
         keywords, managed_id, kind, sort_order)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
    )
    for (const item of finalDiagrams) {
      insertDiagram.run(
        id,
        item.id,
        item.parentId,
        item.title,
        item.summary,
        item.glyph,
        item.tag,
        item.path,
        JSON.stringify(item.keywords),
        item.managedId,
        item.kind,
        item.sortOrder,
      )
    }
    const insertChange = database2.prepare(
      'INSERT INTO content_change_items(version_id, position, kind, text) VALUES(?,?,?,?)',
    )
    changes.forEach((item, index) => insertChange.run(id, index, item.kind, item.text))

    database2
      .prepare(
        "INSERT INTO settings(key, value) VALUES('active_content_version', ?) " +
          'ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      )
      .run(String(nextVersion))
  })
  return { version: nextVersion }
}

/**
 * 回滚 = 发一个「内容与目标版本相同」的新版本。
 *
 * 不能直接把生效版本指回旧号：客户端只在云端版本更高时才更新，指回旧号等于什么都不发生。
 */
export function rollbackContentVersion(
  target: number,
  actor: { id: string | null; name: string },
): { version: number } {
  const detail = contentVersionDetail(target)
  if (!detail) fail(404, 'not_found', '内容版本不存在')

  const previous = activeVersion()
  if (previous === target) return { version: target }

  const prevDetail = previous > 0 ? contentVersionDetail(previous) : null
  const targetPaths = new Set(detail.files.map((file) => file.path))
  const removed = [
    ...new Set([
      ...detail.removedPaths,
      ...(prevDetail?.files ?? [])
        .map((file) => file.path)
        .filter((path) => !targetPaths.has(path)),
    ]),
  ].filter((path) => !targetPaths.has(path))

  const nextVersion = nextContentVersion(previous)

  const at = nowIso()
  tx((database) => {
    const inserted = database
      .prepare(
        `INSERT INTO content_versions(version, notes, min_app_version_code, removed_paths,
           created_by, created_by_name, created_at)
         VALUES(?,?,?,?,?,?,?)`,
      )
      .run(
        nextVersion,
        `回滚到 v${target}${detail.notes ? `：${detail.notes}` : ''}`,
        detail.minAppVersionCode,
        JSON.stringify(removed),
        actor.id,
        actor.name,
        at,
      )
    const versionId = Number(inserted.lastInsertRowid)
    const insertFile = database.prepare(
      'INSERT INTO content_files(version_id, path, sha256, bytes, kind) VALUES(?,?,?,?,?)',
    )
    for (const file of detail.files) {
      insertFile.run(versionId, file.path, file.sha256, file.bytes, file.kind)
    }
    const insertDiagram = database.prepare(
      `INSERT INTO content_diagrams(version_id, id, parent_id, title, summary, glyph, tag, path,
         keywords, managed_id, kind, sort_order)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
    )
    for (const item of detail.diagrams) {
      insertDiagram.run(
        versionId,
        item.id,
        item.parentId,
        item.title,
        item.summary,
        item.glyph,
        item.tag,
        item.path,
        JSON.stringify(item.keywords),
        item.managedId,
        item.kind,
        item.sortOrder,
      )
    }
    // 回滚也写一条日志，避免客户端时间线里出现「没有说明的版本」
    const insertChange = database.prepare(
      'INSERT INTO content_change_items(version_id, position, kind, text) VALUES(?,?,?,?)',
    )
    insertChange.run(versionId, 0, 'IMPROVE', `内容回滚到 v${target}`)

    database
      .prepare(
        "INSERT INTO settings(key, value) VALUES('active_content_version', ?) " +
          'ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      )
      .run(String(nextVersion))
  })
  return { version: nextVersion }
}

function guessKind(path: string): ContentKind {
  if (path.endsWith('.json')) return 'json'
  if (path.endsWith('.db')) return 'sqlite'
  if (path.endsWith('.html') || path.endsWith('.htm')) return 'html'
  return 'asset'
}

/** 启动时保证基线版本存在：它代表 APK 内置内容，没有任何需要下载的文件。 */
export function ensureContentBaseline(): void {
  ensureDirs()
  const exists = db()
    .prepare('SELECT id FROM content_versions WHERE version = ?')
    .get(BASELINE_VERSION) as { id: number } | undefined
  if (!exists) {
    db()
      .prepare(
        `INSERT INTO content_versions(version, notes, min_app_version_code, removed_paths,
           created_by, created_by_name, created_at)
         VALUES(?,?,?,?,?,?,?)`,
      )
      .run(
        BASELINE_VERSION,
        `随安装包内置的内容基线（清单 ${BASELINE_VERSION}）`,
        3,
        '[]',
        null,
        'system',
        nowIso(),
      )
  }
  const active = activeVersion()
  if (active === 0) {
    db()
      .prepare(
        "INSERT INTO settings(key, value) VALUES('active_content_version', ?) " +
          'ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      )
      .run(String(BASELINE_VERSION))
    return
  }

  /*
   * 发新版 APK 后基线版本会前进（6 → 13），但生效版本还停在旧基线上。
   * 这时对外宣布的仍是旧版本号，设备上已有的内容反而「更新」，后台内容页也对不上。
   * 只在生效版本本身就是一条系统基线（created_by 为空）时才向前对齐；
   * 管理员真发布过的内容（created_by 非空）不动，避免把他们的更新顶掉。
   */
  if (active < BASELINE_VERSION) {
    const row = db()
      .prepare('SELECT created_by FROM content_versions WHERE version = ?')
      .get(active) as { created_by: string | null } | undefined
    if (row && !row.created_by) {
      db()
        .prepare(
          "INSERT INTO settings(key, value) VALUES('active_content_version', ?) " +
            'ON CONFLICT(key) DO UPDATE SET value = excluded.value',
        )
        .run(String(BASELINE_VERSION))
    }
  }
}
