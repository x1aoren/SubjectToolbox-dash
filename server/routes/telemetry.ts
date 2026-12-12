import type { FastifyInstance, FastifyRequest } from 'fastify'
import { requirePermission } from '../auth.js'
import { db, nowIso, tx } from '../db.js'
import {
  audit,
  clampText,
  fail,
  paged,
  pagination,
  sendCsv,
  toCsv,
  trailingDays,
  todayRange,
} from '../http.js'
import { TOOL_BY_ID } from '../catalog.js'
import { activeContent, contentVersionDetail } from '../content-domain.js'

type Row = Record<string, unknown>
type SqlValue = string | number | null

function one<T = Row>(sql: string, ...params: SqlValue[]): T {
  return db().prepare(sql).get(...params) as T
}

function many<T = Row>(sql: string, ...params: SqlValue[]): T[] {
  return db().prepare(sql).all(...params) as T[]
}

function num(value: unknown): number {
  return typeof value === 'number' ? value : Number(value ?? 0) || 0
}

export function deviceStatus(lastSeenAt: string): 'online' | 'active' | 'stale' {
  const last = Date.parse(lastSeenAt)
  if (!Number.isFinite(last)) return 'stale'
  if (Date.now() - last <= 30 * 60_000) return 'online'
  const today = todayRange()
  if (lastSeenAt >= today.startIso) return 'active'
  return 'stale'
}

function deviceJson(row: Row) {
  const lastSeenAt = String(row.last_seen_at ?? '')
  return {
    sn: row.sn as string,
    model: (row.model as string) ?? '',
    manufacturer: (row.manufacturer as string) ?? '',
    osVersion: (row.os_version as string) ?? '',
    sdkInt: num(row.sdk_int),
    appVersion: (row.app_version as string) ?? '',
    versionCode: num(row.version_code),
    channel: (row.channel as string) ?? '',
    grade: (row.grade as string) ?? '',
    className: (row.class_name as string) ?? '',
    studentName: (row.student_name as string) ?? '',
    remark: (row.remark as string) ?? '',
    groupId: (row.group_id as string | null) ?? null,
    groupName: (row.group_name as string | null) ?? '',
    firstSeenAt: row.first_seen_at as string,
    lastSeenAt,
    totalSessions: num(row.total_sessions),
    totalOpens: num(row.total_opens),
    contentVersion: num(row.content_version),
    contentReportedAt: (row.content_reported_at as string) ?? '',
    status: deviceStatus(lastSeenAt),
    feedbackCount: num(row.feedback_count),
    overrideCount: num(row.override_count),
  }
}

function queryString(request: FastifyRequest, key: string): string {
  const value = (request.query as Row)[key]
  return typeof value === 'string' ? value.trim() : ''
}

/** 分组 id 统一成 string | null；非空时必须存在，避免留下悬空引用。 */
function resolveGroupId(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null
  const groupId = typeof value === 'string' ? value.trim() : ''
  if (!groupId) return null
  const exists = db().prepare('SELECT id FROM device_groups WHERE id = ?').get(groupId)
  if (!exists) fail(400, 'invalid_group', '分组不存在')
  return groupId
}

function groupNameOf(groupId: string | null | undefined): string {
  if (!groupId) return '未分组'
  const row = db().prepare('SELECT name FROM device_groups WHERE id = ?').get(groupId) as
    | { name: string }
    | undefined
  return row?.name ?? '未分组'
}

export async function telemetryRoutes(app: FastifyInstance): Promise<void> {
  /* ------------------------------ 设备 ------------------------------- */
  app.get('/api/devices', async (request) => {
    requirePermission(request, 'telemetry.view')
    const page = pagination(request.query as Row, 20, 100)
    const q = queryString(request, 'q')
    const version = queryString(request, 'version')
    const channel = queryString(request, 'channel')
    const grade = queryString(request, 'grade')
    const className = queryString(request, 'className')
    const groupId = queryString(request, 'groupId')
    const activity = queryString(request, 'activity')
    const sort = queryString(request, 'sort') || 'lastSeen'
    const direction = queryString(request, 'direction') === 'asc' ? 'ASC' : 'DESC'

    const conditions: string[] = []
    const params: SqlValue[] = []
    if (q) {
      conditions.push(
        '(d.sn LIKE ? OR d.model LIKE ? OR d.manufacturer LIKE ? OR d.grade LIKE ? OR d.class_name LIKE ? OR d.student_name LIKE ? OR d.remark LIKE ?)',
      )
      const like = `%${q}%`
      params.push(like, like, like, like, like, like, like)
    }
    if (version) {
      conditions.push('d.app_version = ?')
      params.push(version)
    }
    if (channel) {
      conditions.push('d.channel = ?')
      params.push(channel)
    }
    if (grade) {
      conditions.push('d.grade = ?')
      params.push(grade)
    }
    if (className) {
      conditions.push('d.class_name = ?')
      params.push(className)
    }
    if (groupId === 'none') {
      conditions.push("(d.group_id IS NULL OR d.group_id = '')")
    } else if (groupId) {
      conditions.push('d.group_id = ?')
      params.push(groupId)
    }
    const today = todayRange()
    if (activity === 'online') {
      conditions.push('d.last_seen_at >= ?')
      params.push(new Date(Date.now() - 30 * 60_000).toISOString())
    } else if (activity === 'active') {
      conditions.push('d.last_seen_at >= ?')
      params.push(today.startIso)
    } else if (activity === 'stale') {
      conditions.push('d.last_seen_at < ?')
      params.push(today.startIso)
    }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''
    const orderMap: Record<string, string> = {
      lastSeen: 'd.last_seen_at',
      firstSeen: 'd.first_seen_at',
      sessions: 'd.total_sessions',
      opens: 'd.total_opens',
      model: 'd.model',
      grade: 'd.grade',
      className: 'd.class_name',
    }
    const orderBy = orderMap[sort] ?? orderMap.lastSeen

    const rows = many(
      `SELECT d.*, g.name AS group_name,
              (SELECT COUNT(*) FROM feedback f WHERE f.sn = d.sn) AS feedback_count,
              (SELECT COUNT(*) FROM device_tool_overrides o WHERE o.sn = d.sn) AS override_count
       FROM devices d LEFT JOIN device_groups g ON g.id = d.group_id ${where}
       ORDER BY ${orderBy} ${direction}
       LIMIT ? OFFSET ?`,
      ...params,
      page.pageSize,
      page.offset,
    )
    const total = num(one<{ n: number }>(`SELECT COUNT(*) AS n FROM devices d ${where}`, ...params).n)

    const facets = {
      versions: many<{ version: string; n: number }>(
        'SELECT app_version AS version, COUNT(*) AS n FROM devices GROUP BY app_version ORDER BY n DESC',
      ).map((row) => ({ version: row.version, count: num(row.n) })),
      channels: many<{ channel: string; n: number }>(
        'SELECT channel, COUNT(*) AS n FROM devices GROUP BY channel',
      ).map((row) => ({ channel: row.channel, count: num(row.n) })),
      grades: many<{ grade: string; n: number }>(
        'SELECT grade, COUNT(*) AS n FROM devices GROUP BY grade ORDER BY n DESC',
      ).map((row) => ({ grade: row.grade || '未填写', count: num(row.n) })),
      classes: many<{ class_name: string; n: number }>(
        "SELECT class_name, COUNT(*) AS n FROM devices WHERE class_name <> '' GROUP BY class_name ORDER BY class_name",
      ).map((row) => ({ name: row.class_name, count: num(row.n) })),
      groups: many<{ id: string; name: string; n: number }>(
        `SELECT g.id, g.name, COUNT(d.sn) AS n FROM device_groups g
         LEFT JOIN devices d ON d.group_id = g.id GROUP BY g.id ORDER BY g.created_at ASC`,
      ).map((row) => ({ id: row.id, name: row.name, count: num(row.n) })),
    }

    return {
      ...paged(rows.map(deviceJson), total, page),
      facets,
      activeContentVersion: activeContent().version,
    }
  })

  app.get('/api/devices/:sn', async (request) => {
    requirePermission(request, 'telemetry.view')
    const sn = String((request.params as Row).sn ?? '')
    const row = db()
      .prepare(
        `SELECT d.*, g.name AS group_name,
                (SELECT COUNT(*) FROM device_tool_overrides o WHERE o.sn = d.sn) AS override_count
         FROM devices d LEFT JOIN device_groups g ON g.id = d.group_id
         WHERE d.sn = ?`,
      )
      .get(sn) as Row | undefined
    if (!row) fail(404, 'not_found', '设备不存在')
    const device = deviceJson(row)

    const { startIso, endIso, dates } = trailingDays(14)
    const sessions = many<{ d: string; n: number; devices: number }>(
      `SELECT date(occurred_at, '+8 hours') AS d, COUNT(*) AS n, COUNT(DISTINCT sn) AS devices
       FROM events WHERE sn = ? AND name = 'session_start' AND occurred_at >= ? AND occurred_at < ? GROUP BY d`,
      sn,
      startIso,
      endIso,
    )
    const opens = many<{ d: string; n: number }>(
      `SELECT date(occurred_at, '+8 hours') AS d, COUNT(*) AS n FROM events
       WHERE sn = ? AND name = 'tool_open' AND occurred_at >= ? AND occurred_at < ? GROUP BY d`,
      sn,
      startIso,
      endIso,
    )
    const sessionMap = new Map(sessions.map((entry) => [entry.d, entry]))
    const openMap = new Map(opens.map((entry) => [entry.d, num(entry.n)]))
    const usage = dates.map((date) => ({
      date,
      sessions: num(sessionMap.get(date)?.n),
      toolOpens: num(openMap.get(date)),
    }))

    const tools = many(
      `SELECT tool_id, COUNT(*) AS opens, COUNT(DISTINCT date(occurred_at, '+8 hours')) AS days
       FROM events WHERE sn = ? AND name = 'tool_open' GROUP BY tool_id ORDER BY opens DESC LIMIT 11`,
      sn,
    ).map((entry) => {
      const tool = TOOL_BY_ID.get(String(entry.tool_id))
      return {
        toolId: entry.tool_id as string,
        title: tool?.title ?? String(entry.tool_id),
        subjectId: tool?.subjectId ?? '',
        opens: num(entry.opens),
        days: num(entry.days),
      }
    })

    const recentEvents = many(
      `SELECT id, name, tool_id, app_version, props, occurred_at FROM events
       WHERE sn = ? ORDER BY occurred_at DESC LIMIT 40`,
      sn,
    ).map((entry) => ({
      id: num(entry.id),
      name: entry.name as string,
      toolId: entry.tool_id as string | null,
      toolTitle: entry.tool_id ? TOOL_BY_ID.get(String(entry.tool_id))?.title ?? null : null,
      appVersion: entry.app_version as string,
      props: entry.props as string,
      occurredAt: entry.occurred_at as string,
    }))

    const versions = many(
      `SELECT app_version AS version, MIN(occurred_at) AS first_seen, MAX(occurred_at) AS last_seen, COUNT(*) AS events
       FROM events WHERE sn = ? GROUP BY app_version ORDER BY last_seen DESC`,
      sn,
    ).map((entry) => ({
      version: entry.version as string,
      firstSeenAt: entry.first_seen as string,
      lastSeenAt: entry.last_seen as string,
      events: num(entry.events),
    }))

    const feedback = many(
      `SELECT id, title, type, status, priority, created_at FROM feedback
       WHERE sn = ? ORDER BY created_at DESC LIMIT 8`,
      sn,
    ).map((entry) => ({
      id: entry.id as string,
      title: entry.title as string,
      type: entry.type as string,
      status: entry.status as string,
      priority: entry.priority as string,
      createdAt: entry.created_at as string,
    }))

    const errors = many(
      `SELECT id, signature, message, resolved, occurred_at FROM errors
       WHERE sn = ? ORDER BY occurred_at DESC LIMIT 8`,
      sn,
    ).map((entry) => ({
      id: num(entry.id),
      signature: entry.signature as string,
      message: entry.message as string,
      resolved: num(entry.resolved) === 1,
      occurredAt: entry.occurred_at as string,
    }))

    // 内容版本由客户端心跳上报；具体示意图按该版本的清单反推，不额外传图列表
    const latest = activeContent()
    const reportedDetail =
      device.contentVersion > 0 ? contentVersionDetail(device.contentVersion) : null
    const latestDetail = latest.version > 0 ? contentVersionDetail(latest.version) : null
    const content = {
      version: device.contentVersion,
      reported: device.contentReportedAt !== '',
      reportedAt: device.contentReportedAt,
      latestVersion: latest.version,
      upToDate: device.contentReportedAt !== '' && device.contentVersion >= latest.version,
      diagrams: (reportedDetail?.diagrams ?? []).map((item) => ({
        id: item.id,
        parentId: item.parentId,
        title: item.title,
        kind: item.kind,
      })),
      latestDiagramCount: latestDetail?.diagrams.length ?? 0,
      latestDiagrams: (latestDetail?.diagrams ?? []).map((item) => ({
        id: item.id,
        parentId: item.parentId,
        title: item.title,
        kind: item.kind,
      })),
    }

    return { device, usage, tools, recentEvents, versions, feedback, errors, content }
  })

  /* --------------------------- 设备档案 ----------------------------- */

  /** 修改单台设备的年级 / 班级 / 姓名 / 备注 / 分组（后台手工维护，客户端不上报）。 */
  app.patch('/api/devices/:sn', async (request) => {
    const user = requirePermission(request, 'device.manage')
    const sn = String((request.params as Row).sn ?? '')
    const row = db()
      .prepare(
        'SELECT sn, model, grade, class_name, student_name, remark, group_id FROM devices WHERE sn = ?',
      )
      .get(sn) as
      | {
          sn: string
          model: string
          grade: string
          class_name: string
          student_name: string
          remark: string
          group_id: string | null
        }
      | undefined
    if (!row) fail(404, 'not_found', '设备不存在')
    const body = (request.body ?? {}) as Row
    const updates: string[] = []
    const values: SqlValue[] = []
    const notes: string[] = []

    if ('grade' in body) {
      const grade = clampText(body.grade, 20)
      if (grade !== row.grade) {
        updates.push('grade = ?')
        values.push(grade)
        notes.push(`年级 ${row.grade || '未填写'} → ${grade || '未填写'}`)
      }
    }
    if ('className' in body) {
      const className = clampText(body.className, 20)
      if (className !== row.class_name) {
        updates.push('class_name = ?')
        values.push(className)
        notes.push(`班级 ${row.class_name || '未填写'} → ${className || '未填写'}`)
      }
    }
    if ('studentName' in body) {
      const studentName = clampText(body.studentName, 40)
      if (studentName !== row.student_name) {
        updates.push('student_name = ?')
        values.push(studentName)
        notes.push(`姓名 ${row.student_name || '未填写'} → ${studentName || '未填写'}`)
      }
    }
    if ('remark' in body) {
      const remark = clampText(body.remark, 200)
      if (remark !== row.remark) {
        updates.push('remark = ?')
        values.push(remark)
        notes.push(`备注 ${row.remark || '未填写'} → ${remark || '未填写'}`)
      }
    }
    if ('groupId' in body) {
      const groupId = resolveGroupId(body.groupId)
      if (groupId !== (row.group_id ?? null)) {
        updates.push('group_id = ?', 'group_changed_at = ?')
        values.push(groupId, nowIso())
        notes.push(`分组 ${groupNameOf(row.group_id)} → ${groupNameOf(groupId)}`)
      }
    }
    if (updates.length === 0) fail(400, 'no_changes', '没有需要保存的修改')
    values.push(sn)
    db().prepare(`UPDATE devices SET ${updates.join(', ')} WHERE sn = ?`).run(...values)
    audit(
      request,
      user,
      'device.update',
      'device',
      sn,
      `${row.model} · ${sn}`,
      notes.join('；'),
    )
    return { ok: true }
  })

  /** 批量修改年级 / 班级 / 姓名 / 备注 / 分组：设备列表多选后调用。 */
  app.patch('/api/devices/batch', async (request) => {
    const user = requirePermission(request, 'device.manage')
    const body = (request.body ?? {}) as Row
    if (!Array.isArray(body.sns)) fail(400, 'invalid_sns', 'sns 必须是数组')
    const sns = Array.from(
      new Set(
        body.sns
          .filter((item): item is string => typeof item === 'string')
          .map((item) => item.trim())
          .filter(Boolean),
      ),
    )
    if (sns.length === 0) fail(400, 'invalid_sns', '请至少选择一台设备')
    if (sns.length > 500) fail(400, 'too_many_sns', '单次最多操作 500 台设备')

    const updates: string[] = []
    const values: SqlValue[] = []
    const notes: string[] = []
    if ('grade' in body) {
      const grade = clampText(body.grade, 20)
      updates.push('grade = ?')
      values.push(grade)
      notes.push(`年级统一为「${grade || '未填写'}」`)
    }
    if ('className' in body) {
      const className = clampText(body.className, 20)
      updates.push('class_name = ?')
      values.push(className)
      notes.push(`班级统一为「${className || '未填写'}」`)
    }
    if ('studentName' in body) {
      const studentName = clampText(body.studentName, 40)
      updates.push('student_name = ?')
      values.push(studentName)
      notes.push(`姓名统一为「${studentName || '未填写'}」`)
    }
    if ('remark' in body) {
      const remark = clampText(body.remark, 200)
      updates.push('remark = ?')
      values.push(remark)
      notes.push(`备注统一为「${remark || '未填写'}」`)
    }
    if ('groupId' in body) {
      const groupId = resolveGroupId(body.groupId)
      updates.push('group_id = ?', 'group_changed_at = ?')
      values.push(groupId, nowIso())
      notes.push(groupId ? `加入分组「${groupNameOf(groupId)}」` : '移出分组')
    }
    if (updates.length === 0) fail(400, 'no_changes', '请选择要批量修改的字段')

    const placeholders = sns.map(() => '?').join(',')
    const changed = Number(
      db()
        .prepare(`UPDATE devices SET ${updates.join(', ')} WHERE sn IN (${placeholders})`)
        .run(...values, ...sns).changes ?? 0,
    )
    audit(
      request,
      user,
      'device.batch',
      'device',
      null,
      `${sns.length} 台设备`,
      `${notes.join('；')}（实际更新 ${changed} 台）`,
    )
    return { ok: true, changed, requested: sns.length }
  })

  /**
   * 删除指定设备：连同它的遥测事件、崩溃、反馈（含对话）、设备级开关与工具清单一起删除。
   * 被这台设备的反馈合并的其它反馈会恢复独立跟踪，避免指向不存在的记录。
   */
  app.delete('/api/devices/:sn', async (request) => {
    const user = requirePermission(request, 'device.manage')
    const sn = String((request.params as Row).sn ?? '')
    if (String((request.query as Row).confirm ?? '') !== '1') {
      fail(400, 'confirm_required', '删除设备需要二次确认')
    }
    const device = db()
      .prepare('SELECT sn, model, manufacturer, group_id FROM devices WHERE sn = ?')
      .get(sn) as { sn: string; model: string; manufacturer: string; group_id: string | null } | undefined
    if (!device) fail(404, 'not_found', '设备不存在')

    const deleted = {
      events: 0,
      errors: 0,
      feedback: 0,
      overrides: 0,
      deviceTools: 0,
    }
    tx(() => {
      const feedbackIds = (
        db().prepare('SELECT id FROM feedback WHERE sn = ?').all(sn) as Array<{ id: string }>
      ).map((row) => row.id)
      if (feedbackIds.length > 0) {
        const placeholders = feedbackIds.map(() => '?').join(',')
        // 合并到这些反馈的其它反馈：恢复独立跟踪并留一条系统消息
        const children = db()
          .prepare(`SELECT id FROM feedback WHERE merged_into IN (${placeholders})`)
          .all(...feedbackIds) as Array<{ id: string }>
        if (children.length > 0) {
          const childPlaceholders = children.map(() => '?').join(',')
          db()
            .prepare(
              `UPDATE feedback SET merged_into = NULL, merged_at = NULL, updated_at = ?
               WHERE id IN (${childPlaceholders})`,
            )
            .run(nowIso(), ...children.map((child) => child.id))
          const insertMessage = db().prepare(
            `INSERT INTO feedback_messages(feedback_id, author_type, author_id, author_name, body, internal, created_at)
             VALUES(?,'system',NULL,'系统','关联的目标反馈已随设备一起删除，本反馈恢复独立跟踪。',0,?)`,
          )
          const at = nowIso()
          for (const child of children) insertMessage.run(child.id, at)
        }
        db().prepare(`DELETE FROM attachments WHERE target_type = 'feedback' AND target_id IN (${placeholders})`).run(
          ...feedbackIds,
        )
        db().prepare(`DELETE FROM feedback_messages WHERE feedback_id IN (${placeholders})`).run(...feedbackIds)
        deleted.feedback = Number(
          db().prepare(`DELETE FROM feedback WHERE id IN (${placeholders})`).run(...feedbackIds).changes ?? 0,
        )
      }
      deleted.events = Number(db().prepare('DELETE FROM events WHERE sn = ?').run(sn).changes ?? 0)
      deleted.errors = Number(db().prepare('DELETE FROM errors WHERE sn = ?').run(sn).changes ?? 0)
      deleted.overrides = Number(
        db().prepare('DELETE FROM device_tool_overrides WHERE sn = ?').run(sn).changes ?? 0,
      )
      deleted.deviceTools = Number(
        db().prepare('DELETE FROM device_tools WHERE sn = ?').run(sn).changes ?? 0,
      )
      db().prepare('DELETE FROM devices WHERE sn = ?').run(sn)
    })

    audit(
      request,
      user,
      'device.delete',
      'device',
      sn,
      `${device.manufacturer} ${device.model} · ${sn}`,
      `删除设备及其数据：事件 ${deleted.events}、崩溃 ${deleted.errors}、反馈 ${deleted.feedback}、设备开关 ${deleted.overrides}`,
    )
    return { ok: true, deleted }
  })

  /* ------------------------------ 事件流 ----------------------------- */
  app.get('/api/events', async (request) => {
    requirePermission(request, 'telemetry.view')
    const page = pagination(request.query as Row, 30, 200)
    const name = queryString(request, 'name')
    const sn = queryString(request, 'sn')
    const toolId = queryString(request, 'toolId')
    const range = Number(queryString(request, 'range') || 0)
    const conditions: string[] = []
    const params: SqlValue[] = []
    if (name) {
      conditions.push('e.name = ?')
      params.push(name)
    }
    if (sn) {
      conditions.push('e.sn LIKE ?')
      params.push(`%${sn}%`)
    }
    if (toolId) {
      conditions.push('e.tool_id = ?')
      params.push(toolId)
    }
    if (range > 0) {
      conditions.push('e.occurred_at >= ?')
      params.push(new Date(Date.now() - range * 86_400_000).toISOString())
    }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''

    const rows = many(
      `SELECT e.*, d.model, d.grade FROM events e
       LEFT JOIN devices d ON d.sn = e.sn
       ${where} ORDER BY e.occurred_at DESC, e.id DESC LIMIT ? OFFSET ?`,
      ...params,
      page.pageSize,
      page.offset,
    )
    const total = num(one<{ n: number }>(`SELECT COUNT(*) AS n FROM events e ${where}`, ...params).n)
    const names = many<{ name: string; n: number }>(
      'SELECT name, COUNT(*) AS n FROM events GROUP BY name ORDER BY n DESC',
    ).map((entry) => ({ name: entry.name, count: num(entry.n) }))

    return {
      ...paged(
        rows.map((row) => ({
          id: num(row.id),
          sn: row.sn as string,
          name: row.name as string,
          toolId: row.tool_id as string | null,
          toolTitle: row.tool_id ? TOOL_BY_ID.get(String(row.tool_id))?.title ?? null : null,
          subjectId: row.subject_id as string | null,
          appVersion: row.app_version as string,
          channel: row.channel as string,
          props: row.props as string,
          occurredAt: row.occurred_at as string,
          receivedAt: row.received_at as string,
          model: row.model as string | null,
          grade: row.grade as string | null,
        })),
        total,
        page,
      ),
      names,
    }
  })

  /* ------------------------------ 崩溃 ------------------------------- */
  app.get('/api/errors', async (request) => {
    requirePermission(request, 'telemetry.view')
    const page = pagination(request.query as Row, 10, 100)
    const status = queryString(request, 'status') || 'all'
    const q = queryString(request, 'q')
    const toolId = queryString(request, 'toolId')
    const conditions: string[] = []
    const params: SqlValue[] = []
    if (q) {
      conditions.push('(signature LIKE ? OR message LIKE ?)')
      params.push(`%${q}%`, `%${q}%`)
    }
    if (toolId) {
      conditions.push('tool_id = ?')
      params.push(toolId)
    }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''
    const having =
      status === 'unresolved'
        ? 'HAVING SUM(CASE WHEN resolved = 0 THEN 1 ELSE 0 END) > 0'
        : status === 'resolved'
          ? 'HAVING SUM(CASE WHEN resolved = 0 THEN 1 ELSE 0 END) = 0'
          : ''

    const groups = many(
      `SELECT signature, MAX(message) AS message, MAX(tool_id) AS tool_id,
              COUNT(*) AS total, COUNT(DISTINCT sn) AS devices,
              SUM(CASE WHEN resolved = 0 THEN 1 ELSE 0 END) AS unresolved,
              MIN(occurred_at) AS first_seen, MAX(occurred_at) AS last_seen
       FROM errors ${where} GROUP BY signature ${having}
       ORDER BY last_seen DESC LIMIT ? OFFSET ?`,
      ...params,
      page.pageSize,
      page.offset,
    )
    const countRow = one<{ n: number }>(
      `SELECT COUNT(*) AS n FROM (
         SELECT signature FROM errors ${where} GROUP BY signature ${having}
       )`,
      ...params,
    )

    return paged(
      groups.map((group) => ({
        signature: group.signature as string,
        message: group.message as string,
        toolId: (group.tool_id as string) ?? null,
        toolTitle: group.tool_id ? TOOL_BY_ID.get(String(group.tool_id))?.title ?? null : null,
        total: num(group.total),
        devices: num(group.devices),
        unresolved: num(group.unresolved),
        firstSeenAt: group.first_seen as string,
        lastSeenAt: group.last_seen as string,
      })),
      num(countRow.n),
      page,
    )
  })

  app.get('/api/errors/detail', async (request) => {
    requirePermission(request, 'telemetry.view')
    const signature = queryString(request, 'signature')
    if (!signature) fail(400, 'missing_signature', '缺少 signature 参数')
    const summary = one(
      `SELECT signature, MAX(message) AS message, MAX(stack) AS stack, MAX(tool_id) AS tool_id,
              COUNT(*) AS total, COUNT(DISTINCT sn) AS devices,
              SUM(CASE WHEN resolved = 0 THEN 1 ELSE 0 END) AS unresolved,
              MIN(occurred_at) AS first_seen, MAX(occurred_at) AS last_seen
       FROM errors WHERE signature = ?`,
      signature,
    )
    if (!summary.signature) fail(404, 'not_found', '崩溃记录不存在')

    const occurrences = many(
      `SELECT e.id, e.sn, e.message, e.app_version, e.channel, e.occurred_at, e.resolved,
              d.model, d.grade
       FROM errors e LEFT JOIN devices d ON d.sn = e.sn
       WHERE e.signature = ? ORDER BY e.occurred_at DESC LIMIT 50`,
      signature,
    ).map((row) => ({
      id: num(row.id),
      sn: row.sn as string,
      message: row.message as string,
      appVersion: row.app_version as string,
      channel: row.channel as string,
      occurredAt: row.occurred_at as string,
      resolved: num(row.resolved) === 1,
      model: (row.model as string) ?? '',
      grade: (row.grade as string) ?? '',
    }))

    const versions = many<{ version: string; n: number }>(
      'SELECT app_version AS version, COUNT(*) AS n FROM errors WHERE signature = ? GROUP BY app_version ORDER BY n DESC',
      signature,
    ).map((row) => ({ version: row.version, count: num(row.n) }))

    return {
      signature: summary.signature as string,
      message: summary.message as string,
      stack: summary.stack as string,
      toolId: (summary.tool_id as string) ?? null,
      total: num(summary.total),
      devices: num(summary.devices),
      unresolved: num(summary.unresolved),
      firstSeenAt: summary.first_seen as string,
      lastSeenAt: summary.last_seen as string,
      occurrences,
      versions,
    }
  })

  app.post('/api/errors/resolve', async (request) => {
    const user = requirePermission(request, 'telemetry.manage')
    const body = (request.body ?? {}) as { signature?: string; resolved?: boolean }
    const signature = clampText(body.signature, 500)
    if (!signature) fail(400, 'missing_signature', '缺少 signature 参数')
    const resolved = body.resolved !== false
    db()
      .prepare(
        'UPDATE errors SET resolved = ?, resolved_at = ?, resolved_by = ? WHERE signature = ?',
      )
      .run(resolved ? 1 : 0, resolved ? new Date().toISOString() : null, resolved ? user.displayName : null, signature)
    audit(
      request,
      user,
      resolved ? 'error.resolve' : 'error.reopen',
      'error',
      signature,
      signature.slice(0, 80),
      resolved ? '把一组崩溃标记为已处理' : '重新打开一组崩溃',
    )
    return { ok: true }
  })

  /* ------------------------------ 导出 ------------------------------- */
  app.get('/api/export/devices.csv', async (request, reply) => {
    requirePermission(request, 'telemetry.export')
    const rows = many(
      `SELECT d.sn, d.model, d.manufacturer, d.os_version, d.app_version, d.channel, d.grade,
              d.class_name, d.student_name, d.remark, g.name AS group_name,
              d.first_seen_at, d.last_seen_at, d.total_sessions, d.total_opens
       FROM devices d LEFT JOIN device_groups g ON g.id = d.group_id
       ORDER BY d.last_seen_at DESC`,
    )
    const csv = toCsv(
      [
        { key: 'sn', label: '设备 ID' },
        { key: 'model', label: '型号' },
        { key: 'manufacturer', label: '厂商' },
        { key: 'os_version', label: '系统' },
        { key: 'app_version', label: '应用版本' },
        { key: 'channel', label: '渠道' },
        { key: 'grade', label: '年级' },
        { key: 'class_name', label: '班级' },
        { key: 'student_name', label: '姓名' },
        { key: 'remark', label: '备注' },
        { key: 'group_name', label: '分组' },
        { key: 'first_seen_at', label: '首次活跃(UTC)' },
        { key: 'last_seen_at', label: '最近活跃(UTC)' },
        { key: 'total_sessions', label: '会话数' },
        { key: 'total_opens', label: '工具调用' },
      ],
      rows,
    )
    sendCsv(reply, `stb-devices-${new Date().toISOString().slice(0, 10)}.csv`, csv)
    return reply
  })

  app.get('/api/export/events.csv', async (request, reply) => {
    requirePermission(request, 'telemetry.export')
    const days = Math.min(30, Math.max(1, Number(queryString(request, 'range')) || 7))
    const rows = many(
      `SELECT occurred_at, sn, name, tool_id, app_version, channel, props FROM events
       WHERE occurred_at >= ? ORDER BY occurred_at DESC LIMIT 50000`,
      new Date(Date.now() - days * 86_400_000).toISOString(),
    )
    const csv = toCsv(
      [
        { key: 'occurred_at', label: '时间(UTC)' },
        { key: 'sn', label: '设备 ID' },
        { key: 'name', label: '事件' },
        { key: 'tool_id', label: '工具' },
        { key: 'app_version', label: '版本' },
        { key: 'channel', label: '渠道' },
        { key: 'props', label: '属性' },
      ],
      rows,
    )
    sendCsv(reply, `stb-events-${days}d-${new Date().toISOString().slice(0, 10)}.csv`, csv)
    return reply
  })
}
