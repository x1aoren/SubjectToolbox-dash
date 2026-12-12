import type { FastifyInstance } from 'fastify'
import { requirePermission } from '../auth.js'
import { db, nowIso, tx } from '../db.js'
import { audit, clampText, fail } from '../http.js'
import { TOOLS, TOOL_BY_ID } from '../catalog.js'
import { defaultToolConfig, effectiveConfig, parseStoredConfig, type RemoteConfig } from '../config-domain.js'
import { managedDiagramTools } from '../content-domain.js'
import {
  clearGroupOverrides,
  clampReason,
  groupOverrideCount,
  groupOverrideRows,
  setGroupOverride,
} from '../overrides.js'
import { deviceStatus } from './telemetry.js'
import { deleteGroupCourseEntries, deleteGroupScheduleRules } from '../schedule-domain.js'

type Row = Record<string, unknown>

interface GroupRow {
  id: string
  name: string
  description: string
  tone: string
  created_by: string | null
  created_by_name: string
  created_at: string
  updated_at: string
  device_count?: number
  override_count?: number
}

const TONES = new Set(['brand', 'blue', 'violet', 'green', 'amber', 'gray'])

function one<T = Row>(sql: string, ...params: Array<string | number | null>): T {
  return db().prepare(sql).get(...params) as T
}

function many<T = Row>(sql: string, ...params: Array<string | number | null>): T[] {
  return db().prepare(sql).all(...params) as T[]
}

function num(value: unknown): number {
  return typeof value === 'number' ? value : Number(value ?? 0) || 0
}

function groupRow(id: string): GroupRow {
  const row = one<GroupRow>(
    `SELECT g.*,
            (SELECT COUNT(*) FROM devices d WHERE d.group_id = g.id) AS device_count,
            (SELECT COUNT(*) FROM device_group_tool_overrides o WHERE o.group_id = g.id) AS override_count
     FROM device_groups g WHERE g.id = ?`,
    id,
  )
  if (!row) fail(404, 'not_found', '分组不存在')
  return row
}

function groupJson(row: GroupRow) {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    tone: row.tone,
    deviceCount: num(row.device_count),
    overrideCount: num(row.override_count),
    createdBy: row.created_by_name,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function activeConfig(): RemoteConfig {
  const state = one<{ active_revision_id: number | null }>(
    'SELECT active_revision_id FROM config_state WHERE id = 1',
  )
  if (!state?.active_revision_id) {
    const draft = one<{ draft_json: string }>('SELECT draft_json FROM config_state WHERE id = 1')
    return parseStoredConfig(draft?.draft_json ?? '{}')
  }
  const row = one<{ json: string }>('SELECT json FROM config_revisions WHERE id = ?', state.active_revision_id)
  return parseStoredConfig(row?.json ?? '{}')
}

/** 分组级开关视图：全局状态按「最新版本 + stable」计算，避免被个别低版本设备带偏。 */
function overridePayload(groupId: string) {
  const group = groupRow(groupId)
  const config = activeConfig()
  const base = effectiveConfig(config, {
    version: config.release.latestVersion || '1.1.0',
    channel: 'stable',
    sn: `group:${groupId}`,
  })
  const rows = groupOverrideRows(groupId)
  const rowMap = new Map(rows.map((row) => [row.toolId, row]))
  const globalReasonById = new Map(config.tools.map((tool) => [tool.toolId, tool.disabledReason]))
  const tools = [...TOOLS, ...managedDiagramTools()].map((tool) => {
    const state = base.tools[tool.id] ?? defaultToolConfig(tool.id)
    const row = rowMap.get(tool.id)
    return {
      toolId: tool.id,
      title: tool.title,
      subjectId: tool.subjectId,
      glyph: tool.glyph,
      icon: tool.icon,
      summary: tool.summary,
      kind: tool.kind ?? 'tool',
      parentId: tool.parentId ?? null,
      globalEnabled: state.enabled,
      groupEnabled: row ? row.enabled : null,
      effectiveEnabled: row ? row.enabled : state.enabled,
      reason: row?.reason ?? '',
      note: row?.note ?? '',
      disabledReasonGlobal: globalReasonById.get(tool.id) ?? '',
      updatedBy: row?.updatedBy ?? '',
      updatedAt: row?.updatedAt ?? null,
    }
  })
  const lastUpdated = rows.reduce<string | null>(
    (latest, row) => (latest === null || row.updatedAt > latest ? row.updatedAt : latest),
    null,
  )
  return {
    group: groupJson(group),
    tools,
    overrideCount: rows.length,
    updatedAt: lastUpdated,
  }
}

function memberJson(row: Row) {
  const lastSeenAt = String(row.last_seen_at ?? '')
  return {
    sn: row.sn as string,
    model: (row.model as string) ?? '',
    manufacturer: (row.manufacturer as string) ?? '',
    grade: (row.grade as string) ?? '',
    className: (row.class_name as string) ?? '',
    studentName: (row.student_name as string) ?? '',
    appVersion: (row.app_version as string) ?? '',
    lastSeenAt,
    status: deviceStatus(lastSeenAt),
  }
}

function parseSns(value: unknown): string[] {
  if (!Array.isArray(value)) fail(400, 'invalid_sns', 'sns 必须是数组')
  const sns = Array.from(
    new Set(value.filter((item): item is string => typeof item === 'string').map((item) => item.trim())),
  ).filter(Boolean)
  if (sns.length === 0) fail(400, 'invalid_sns', '请至少选择一台设备')
  if (sns.length > 500) fail(400, 'too_many_sns', '单次最多操作 500 台设备')
  return sns
}

/** 分组变更时间写入 group_changed_at：客户端前台轮询据此重新拉配置。 */
function assignGroup(sns: string[], groupId: string | null): number {
  if (sns.length === 0) return 0
  const at = nowIso()
  const placeholders = sns.map(() => '?').join(',')
  return Number(
    db()
      .prepare(
        `UPDATE devices SET group_id = ?, group_changed_at = ?
         WHERE sn IN (${placeholders}) AND COALESCE(group_id, '') <> COALESCE(?, '')`,
      )
      .run(groupId, at, ...sns, groupId).changes ?? 0,
  )
}

export async function groupRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/groups', async (request) => {
    requirePermission(request, 'telemetry.view')
    const rows = many<GroupRow>(
      `SELECT g.*,
              (SELECT COUNT(*) FROM devices d WHERE d.group_id = g.id) AS device_count,
              (SELECT COUNT(*) FROM device_group_tool_overrides o WHERE o.group_id = g.id) AS override_count
       FROM device_groups g ORDER BY g.created_at ASC, g.name ASC`,
    )
    const ungrouped = num(
      one<{ n: number }>('SELECT COUNT(*) AS n FROM devices WHERE group_id IS NULL OR group_id = ?', '')
        .n,
    )
    return { items: rows.map(groupJson), ungrouped }
  })

  app.post('/api/groups', async (request) => {
    const user = requirePermission(request, 'device.manage')
    const body = (request.body ?? {}) as Row
    const name = clampText(body.name, 40)
    if (name.length < 1) fail(400, 'invalid_name', '分组名称不能为空')
    const description = clampText(body.description, 120)
    const tone = TONES.has(String(body.tone)) ? String(body.tone) : 'brand'
    const exists = one<{ id: string }>(
      'SELECT id FROM device_groups WHERE name = ? COLLATE NOCASE',
      name,
    )
    if (exists) fail(409, 'duplicate_name', '已存在同名分组')
    const id = `grp_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
    const at = nowIso()
    db()
      .prepare(
        `INSERT INTO device_groups(id, name, description, tone, created_by, created_by_name, created_at, updated_at)
         VALUES(?,?,?,?,?,?,?,?)`,
      )
      .run(id, name, description, tone, user.id, user.displayName, at, at)
    audit(request, user, 'group.create', 'device_group', id, name, '创建设备分组')
    return { group: groupJson(groupRow(id)) }
  })

  app.patch('/api/groups/:id', async (request) => {
    const user = requirePermission(request, 'device.manage')
    const id = String((request.params as Row).id ?? '')
    const row = groupRow(id)
    const body = (request.body ?? {}) as Row
    const updates: string[] = []
    const values: Array<string | null> = []
    const notes: string[] = []
    if (body.name !== undefined) {
      const name = clampText(body.name, 40)
      if (!name) fail(400, 'invalid_name', '分组名称不能为空')
      if (name !== row.name) {
        const exists = one<{ id: string }>(
          'SELECT id FROM device_groups WHERE name = ? COLLATE NOCASE AND id <> ?',
          name,
          id,
        )
        if (exists) fail(409, 'duplicate_name', '已存在同名分组')
        updates.push('name = ?')
        values.push(name)
        notes.push(`名称改为「${name}」`)
      }
    }
    if (body.description !== undefined) {
      const description = clampText(body.description, 120)
      if (description !== row.description) {
        updates.push('description = ?')
        values.push(description)
        notes.push('更新了描述')
      }
    }
    if (body.tone !== undefined && TONES.has(String(body.tone)) && String(body.tone) !== row.tone) {
      updates.push('tone = ?')
      values.push(String(body.tone))
      notes.push('更新了颜色')
    }
    if (updates.length === 0) fail(400, 'no_changes', '没有需要保存的修改')
    updates.push('updated_at = ?')
    values.push(nowIso())
    values.push(id)
    db().prepare(`UPDATE device_groups SET ${updates.join(', ')} WHERE id = ?`).run(...values)
    audit(request, user, 'group.update', 'device_group', id, row.name, notes.join('；'))
    return { group: groupJson(groupRow(id)) }
  })

  app.delete('/api/groups/:id', async (request) => {
    const user = requirePermission(request, 'device.manage')
    const id = String((request.params as Row).id ?? '')
    const row = groupRow(id)
    const query = request.query as Row
    if (String(query.confirm ?? '') !== '1') {
      fail(400, 'confirm_required', '删除分组需要二次确认')
    }
    tx(() => {
      // 成员回到「未分组」，分组级开关随分组一起删除（外键级联）
      db()
        .prepare("UPDATE devices SET group_id = NULL, group_changed_at = ? WHERE group_id = ?")
        .run(nowIso(), id)
      // 分时段开关没有外键（全局作用域用空 group_id），显式清理
      deleteGroupScheduleRules(id)
      // 分组课表同样没有外键：课表格子与课表模式一起清掉
      deleteGroupCourseEntries(id)
      db().prepare('DELETE FROM device_groups WHERE id = ?').run(id)
    })
    audit(
      request,
      user,
      'group.delete',
      'device_group',
      id,
      row.name,
      `删除分组，${num(row.device_count)} 台设备回到未分组`,
    )
    return { ok: true }
  })

  app.get('/api/groups/:id', async (request) => {
    requirePermission(request, 'telemetry.view')
    const id = String((request.params as Row).id ?? '')
    const group = groupRow(id)
    const devices = many(
      `SELECT sn, model, manufacturer, grade, class_name, student_name, app_version, last_seen_at
       FROM devices WHERE group_id = ? ORDER BY grade, class_name, student_name, sn`,
      id,
    ).map(memberJson)
    return { group: groupJson(group), devices }
  })

  /** 可加入分组的设备候选：按关键词搜索，最多 30 台；已在其他分组的会标出原分组。 */
  app.get('/api/groups/:id/candidates', async (request) => {
    requirePermission(request, 'telemetry.view')
    const id = String((request.params as Row).id ?? '')
    groupRow(id)
    const q = clampText((request.query as Row).q, 60)
    const conditions = ["COALESCE(d.group_id, '') <> ?"]
    const params: Array<string | number> = [id]
    if (q) {
      conditions.push(
        '(d.sn LIKE ? OR d.model LIKE ? OR d.grade LIKE ? OR d.class_name LIKE ? OR d.student_name LIKE ?)',
      )
      const like = `%${q}%`
      params.push(like, like, like, like, like)
    }
    const rows = many(
      `SELECT d.sn, d.model, d.manufacturer, d.grade, d.class_name, d.student_name, d.app_version, d.last_seen_at,
              g.name AS group_name
       FROM devices d LEFT JOIN device_groups g ON g.id = d.group_id
       WHERE ${conditions.join(' AND ')}
       ORDER BY d.last_seen_at DESC LIMIT 30`,
      ...params,
    )
    return {
      items: rows.map((row) => ({
        ...memberJson(row),
        groupName: (row.group_name as string) ?? '',
      })),
    }
  })

  app.post('/api/groups/:id/devices', async (request) => {
    const user = requirePermission(request, 'device.manage')
    const id = String((request.params as Row).id ?? '')
    const group = groupRow(id)
    const sns = parseSns((request.body as Row)?.sns)
    const changed = assignGroup(sns, id)
    audit(
      request,
      user,
      'group.devices',
      'device_group',
      id,
      group.name,
      `把 ${changed} 台设备加入分组（提交 ${sns.length} 台）`,
    )
    return { ok: true, changed }
  })

  app.delete('/api/groups/:id/devices/:sn', async (request) => {
    const user = requirePermission(request, 'device.manage')
    const id = String((request.params as Row).id ?? '')
    const sn = String((request.params as Row).sn ?? '')
    const group = groupRow(id)
    const changed = assignGroup([sn], null)
    if (changed === 0) fail(404, 'not_member', '这台设备不在该分组')
    audit(request, user, 'group.devices', 'device_group', id, group.name, `把 ${sn} 移出分组`)
    return { ok: true }
  })

  /* ------------------------- 分组级工具开关 ------------------------- */

  app.get('/api/groups/:id/overrides', async (request) => {
    requirePermission(request, 'config.view')
    return overridePayload(String((request.params as Row).id ?? ''))
  })

  app.put('/api/groups/:id/overrides', async (request) => {
    const user = requirePermission(request, 'device.control')
    const id = String((request.params as Row).id ?? '')
    const group = groupRow(id)
    const body = (request.body ?? {}) as Row
    const toolId = clampText(body.toolId, 120)
    if (!toolId) fail(400, 'missing_tool', '缺少 toolId')
    const enabled =
      body.enabled === null || body.enabled === undefined ? null : Boolean(body.enabled)
    const note = clampText(body.note, 200)
    const reason = clampReason(body.reason)
    try {
      setGroupOverride({
        groupId: id,
        toolId,
        enabled,
        note,
        reason,
        userId: user.id,
        userName: user.displayName,
      })
    } catch (error) {
      fail(400, 'unknown_tool', error instanceof Error ? error.message : '未知工具')
    }
    const title = TOOL_BY_ID.get(toolId)?.title ?? toolId
    audit(
      request,
      user,
      'group.override',
      'device_group',
      id,
      group.name,
      enabled === null
        ? `恢复 ${title} 的分组默认状态`
        : `${enabled ? '在分组内启用' : '在分组内停用'} ${title}${reason ? `，停用原因：${clampText(reason, 60)}` : ''}`,
    )
    return overridePayload(id)
  })

  app.delete('/api/groups/:id/overrides', async (request) => {
    const user = requirePermission(request, 'device.control')
    const id = String((request.params as Row).id ?? '')
    const group = groupRow(id)
    const removed = clearGroupOverrides(id)
    audit(
      request,
      user,
      'group.override',
      'device_group',
      id,
      group.name,
      `清空分组级工具开关（${removed} 项）`,
    )
    return overridePayload(id)
  })

  // 便于分组页直接看到开关条数（不需要完整 override 载荷）
  app.get('/api/groups/:id/override-count', async (request) => {
    requirePermission(request, 'telemetry.view')
    const id = String((request.params as Row).id ?? '')
    groupRow(id)
    return { count: groupOverrideCount(id) }
  })
}
