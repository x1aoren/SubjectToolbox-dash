import { db, nowIso } from './db.js'
import { TOOL_BY_ID } from './catalog.js'
import { DISABLED_REASON_MAX } from './config-domain.js'
import { DYNAMIC_DIAGRAM_TOOL_PREFIX, allManagedDiagramToolIds } from './content-domain.js'

export interface DeviceOverride {
  toolId: string
  enabled: boolean
  /** 内部备注，永不下发给客户端。 */
  note: string
  /** 单设备停用原因（用户可见），空串表示未填。 */
  reason: string
  updatedBy: string
  updatedAt: string
}

export function overrideRows(sn: string): DeviceOverride[] {
  const rows = db()
    .prepare(
      `SELECT tool_id, enabled, note, reason, updated_by_name, updated_at
       FROM device_tool_overrides WHERE sn = ? ORDER BY tool_id`,
    )
    .all(sn) as Array<{
    tool_id: string
    enabled: number
    note: string
    reason: string | null
    updated_by_name: string
    updated_at: string
  }>
  return rows.map((row) => ({
    toolId: row.tool_id,
    enabled: row.enabled === 1,
    note: row.note,
    reason: row.reason ?? '',
    updatedBy: row.updated_by_name,
    updatedAt: row.updated_at,
  }))
}

export function overrideMap(
  sn: string,
): Map<string, { enabled: boolean; note: string; reason: string }> {
  return new Map(
    overrideRows(sn).map((row) => [
      row.toolId,
      { enabled: row.enabled, note: row.note, reason: row.reason },
    ]),
  )
}

export function clampReason(value: unknown): string {
  return typeof value === 'string' ? value.trim().slice(0, DISABLED_REASON_MAX) : ''
}

export function setOverride(input: {
  sn: string
  toolId: string
  enabled: boolean | null
  note: string
  reason: string
  userId: string
  userName: string
}): void {
  // 固定工具与云端示意图都可以单独控制；历史上出现过的图 id 也放行
  if (
    !TOOL_BY_ID.has(input.toolId) &&
    !input.toolId.startsWith(DYNAMIC_DIAGRAM_TOOL_PREFIX) &&
    !allManagedDiagramToolIds().has(input.toolId)
  ) {
    throw new Error('未知工具')
  }
  if (input.enabled === null) {
    db().prepare('DELETE FROM device_tool_overrides WHERE sn = ? AND tool_id = ?').run(
      input.sn,
      input.toolId,
    )
    return
  }
  db()
    .prepare(
      `INSERT INTO device_tool_overrides(sn, tool_id, enabled, note, reason, updated_by, updated_by_name, updated_at)
       VALUES(?,?,?,?,?,?,?,?)
       ON CONFLICT(sn, tool_id) DO UPDATE SET
         enabled = excluded.enabled,
         note = excluded.note,
         reason = excluded.reason,
         updated_by = excluded.updated_by,
         updated_by_name = excluded.updated_by_name,
         updated_at = excluded.updated_at`,
    )
    .run(
      input.sn,
      input.toolId,
      input.enabled ? 1 : 0,
      input.note,
      clampReason(input.reason),
      input.userId,
      input.userName,
      nowIso(),
    )
}

export function clearOverrides(sn: string): number {
  const result = db().prepare('DELETE FROM device_tool_overrides WHERE sn = ?').run(sn)
  return Number(result.changes ?? 0)
}

export function overrideCount(sn: string): number {
  return (
    db().prepare('SELECT COUNT(*) AS n FROM device_tool_overrides WHERE sn = ?').get(sn) as {
      n: number
    }
  ).n
}
