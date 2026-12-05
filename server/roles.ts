/**
 * 角色与授权存取。
 *
 * - 内置角色来自 `permissions.ts`，不允许落库修改；
 * - 自定义角色存在 `roles` 表，权限以 JSON 数组保存；
 * - 账号可以在角色之外单独授予权限（`user_permissions`），有效权限是两者并集。
 */
import { db, nowIso } from './db.js'
import {
  ALL_PERMISSIONS,
  BUILTIN_ROLE_BY_ID,
  BUILTIN_ROLES,
  isOwnerRole,
  normalizePermissions,
  ROLE_TONES,
  type PermissionKey,
  type Role,
  type RoleTone,
} from './permissions.js'

interface RoleRow {
  id: string
  name: string
  description: string
  tone: string
  permissions: string
  builtin: number
  created_at: string
  updated_at: string
}

function parsePermissionJson(raw: string): PermissionKey[] {
  try {
    return normalizePermissions(JSON.parse(raw))
  } catch {
    return []
  }
}

function rowToRole(row: RoleRow): Role {
  const tone = ROLE_TONES.includes(row.tone as RoleTone) ? (row.tone as RoleTone) : 'gray'
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    tone,
    permissions: parsePermissionJson(row.permissions),
    builtin: false,
  }
}

export function customRoles(): Role[] {
  const rows = db()
    .prepare('SELECT * FROM roles ORDER BY created_at ASC')
    .all() as unknown as RoleRow[]
  return rows.map(rowToRole)
}

export function builtinRoles(): Role[] {
  return BUILTIN_ROLES
}

export function allRoles(): Role[] {
  return [...BUILTIN_ROLES, ...customRoles()]
}

export function roleById(id: string): Role | undefined {
  const builtin = BUILTIN_ROLE_BY_ID.get(id)
  if (builtin) return builtin
  const row = db().prepare('SELECT * FROM roles WHERE id = ?').get(id) as RoleRow | undefined
  return row ? rowToRole(row) : undefined
}

export function isRoleId(value: unknown): value is string {
  return typeof value === 'string' && Boolean(roleById(value))
}

export function roleName(id: string, fallback = ''): string {
  return roleById(id)?.name ?? (fallback || id)
}

export function rolePermissions(id: string): PermissionKey[] {
  return roleById(id)?.permissions ?? []
}

/** 账号单独授予的额外权限（不含角色自带）。 */
export function extraPermissions(userId: string): PermissionKey[] {
  const rows = db()
    .prepare('SELECT permission FROM user_permissions WHERE user_id = ? ORDER BY permission')
    .all(userId) as Array<{ permission: string }>
  return normalizePermissions(rows.map((row) => row.permission))
}

/** 有效权限 = 角色权限 ∪ 额外权限；owner 恒为全部。 */
export function effectivePermissions(userId: string, roleId: string): PermissionKey[] {
  if (isOwnerRole(roleId)) return ALL_PERMISSIONS
  const base = new Set<PermissionKey>(rolePermissions(roleId))
  for (const permission of extraPermissions(userId)) base.add(permission)
  return ALL_PERMISSIONS.filter((key) => base.has(key))
}

export function setUserPermissions(
  userId: string,
  permissions: PermissionKey[],
  grantedBy: string | null,
): void {
  const database = db()
  database.exec('BEGIN')
  try {
    database.prepare('DELETE FROM user_permissions WHERE user_id = ?').run(userId)
    const insert = database.prepare(
      `INSERT INTO user_permissions(user_id, permission, granted_by, granted_at) VALUES(?,?,?,?)`,
    )
    const at = nowIso()
    for (const permission of permissions) insert.run(userId, permission, grantedBy, at)
    database.exec('COMMIT')
  } catch (error) {
    database.exec('ROLLBACK')
    throw error
  }
}

export function roleMemberCount(roleId: string): number {
  return Number(
    (
      db().prepare('SELECT COUNT(*) AS n FROM users WHERE role = ?').get(roleId) as {
        n: number
      }
    ).n,
  )
}

export interface RoleInput {
  name: string
  description: string
  tone: RoleTone
  permissions: PermissionKey[]
}

export function createRole(input: RoleInput): Role {
  const id = `role_${Math.random().toString(16).slice(2, 10)}`
  const at = nowIso()
  db()
    .prepare(
      `INSERT INTO roles(id, name, description, tone, permissions, builtin, created_at, updated_at)
       VALUES(?,?,?,?,?,0,?,?)`,
    )
    .run(
      id,
      input.name,
      input.description,
      input.tone,
      JSON.stringify(input.permissions),
      at,
      at,
    )
  return roleById(id)!
}

export function updateRole(
  id: string,
  input: Partial<RoleInput>,
): Role {
  const current = roleById(id)
  if (!current || current.builtin) {
    throw Object.assign(new Error('内置角色不能修改'), { statusCode: 400, code: 'builtin_role' })
  }
  const next: RoleInput = {
    name: input.name ?? current.name,
    description: input.description ?? current.description,
    tone: input.tone ?? current.tone,
    permissions: input.permissions ?? current.permissions,
  }
  db()
    .prepare(
      `UPDATE roles SET name = ?, description = ?, tone = ?, permissions = ?, updated_at = ? WHERE id = ?`,
    )
    .run(
      next.name,
      next.description,
      next.tone,
      JSON.stringify(next.permissions),
      nowIso(),
      id,
    )
  return roleById(id)!
}

/** 删除自定义角色，成员回退到只读成员角色（额外授权保持不变）。 */
export function deleteRole(id: string): { movedMembers: number } {
  const current = roleById(id)
  if (!current || current.builtin) {
    throw Object.assign(new Error('内置角色不能删除'), { statusCode: 400, code: 'builtin_role' })
  }
  const database = db()
  const moved = Number(
    (database.prepare('UPDATE users SET role = ? WHERE role = ?').run('viewer', id).changes ?? 0) as number,
  )
  database.prepare('DELETE FROM roles WHERE id = ?').run(id)
  return { movedMembers: moved }
}
