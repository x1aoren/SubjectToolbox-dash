/**
 * 控制台权限模型。
 *
 * 权限点按「域.动作」命名，服务端每个写接口都会显式校验，前端只负责把没有权限的入口藏掉。
 *
 * 角色分两类：
 *  - 内置角色（owner / admin / analyst / viewer）写在代码里，不能删除或修改权限；
 *  - 自定义角色存放在 `roles` 表，可以自由创建、改权限、删除（见 `roles.ts`）。
 * 账号除角色外还可以有「单独授予」的额外权限（`user_permissions` 表），
 * 有效权限 = 角色权限 ∪ 额外权限；超级管理员恒为全部权限。
 */

export const PERMISSIONS = [
  { key: 'dashboard.view', name: '查看概览', group: '概览', description: '访问全局指标、趋势图与待办' },
  { key: 'telemetry.view', name: '查看遥测数据', group: '遥测', description: '设备、工具使用、事件流与崩溃记录' },
  { key: 'telemetry.export', name: '导出遥测数据', group: '遥测', description: '把设备与事件导出为 CSV' },
  { key: 'telemetry.manage', name: '处理遥测异常', group: '遥测', description: '把一组崩溃标记为已处理或重新打开' },
  {
    key: 'device.control',
    name: '设备与分组功能开关',
    group: '遥测',
    description: '为某台设备或某个分组单独启用/停用工具，并填写停用原因',
  },
  {
    key: 'device.manage',
    name: '管理设备档案',
    group: '遥测',
    description: '修改年级、班级与分组，批量调整设备，删除指定设备',
  },
  { key: 'config.view', name: '查看云端配置', group: '云端控制', description: '查看草稿、生效配置与发布历史' },
  { key: 'config.edit', name: '编辑云端配置', group: '云端控制', description: '修改工具开关、公告与版本策略草稿' },
  {
    key: 'schedule.manage',
    name: '管理作息表',
    group: '云端控制',
    description: '编辑课程段 / 课间段，并设置全局或分组的时段工具开关（保存即生效）',
  },
  { key: 'config.publish', name: '发布云端配置', group: '云端控制', description: '把草稿发布为生效修订，或回滚历史修订' },
  { key: 'content.view', name: '查看内容版本', group: '云端控制', description: '查看云端内容版本、文件清单与示意图' },
  { key: 'content.publish', name: '发布内容版本', group: '云端控制', description: '发布 JSON / HTML 内容或推送交互示意图' },
  { key: 'feedback.view', name: '查看意见反馈', group: '意见反馈', description: '读取反馈内容、设备信息与对话记录' },
  { key: 'feedback.reply', name: '回复意见反馈', group: '意见反馈', description: '以工作人员身份回复用户，或添加内部备注' },
  { key: 'feedback.manage', name: '管理意见反馈', group: '意见反馈', description: '改类型、状态、优先级、指派负责人与标签' },
  {
    key: 'feedback.delete',
    name: '删除反馈',
    group: '意见反馈',
    description: '删除整条反馈或对话中的指定留言（均需二次确认）',
  },
  { key: 'users.view', name: '查看成员', group: '成员与权限', description: '查看账号列表与角色' },
  { key: 'users.manage', name: '管理成员', group: '成员与权限', description: '创建账号、调整角色、启停与重置密码' },
  {
    key: 'roles.manage',
    name: '管理角色',
    group: '成员与权限',
    description: '创建、修改或删除自定义角色及其权限',
  },
  {
    key: 'grants.manage',
    name: '单独授予权限',
    group: '成员与权限',
    description: '在角色之外给指定账号追加或收回权限',
  },
  { key: 'audit.view', name: '查看审计日志', group: '成员与权限', description: '查询控制台上的敏感操作记录' },
  { key: 'settings.manage', name: '管理系统设置', group: '系统', description: '工作区信息、采集开关与留存策略' },
  { key: 'keys.manage', name: '管理接入密钥', group: '系统', description: '创建或吊销客户端上报密钥' },
  {
    key: 'system.purge',
    name: '清除数据',
    group: '系统',
    description: '按类别清除遥测、崩溃、反馈、设备与审计数据',
  },
  {
    key: 'system.reset_demo',
    name: '重置演示数据',
    group: '系统',
    description: '重建演示数据（仅开发 / 演示模式可用）',
  },
] as const

export type PermissionKey = (typeof PERMISSIONS)[number]['key']

export const ALL_PERMISSIONS: PermissionKey[] = PERMISSIONS.map((permission) => permission.key)

const PERMISSION_SET = new Set<string>(ALL_PERMISSIONS)

export function isPermissionKey(value: unknown): value is PermissionKey {
  return typeof value === 'string' && PERMISSION_SET.has(value)
}

/** 只保留合法的权限点并去重，保持 PERMISSIONS 的定义顺序。 */
export function normalizePermissions(values: unknown): PermissionKey[] {
  if (!Array.isArray(values)) return []
  const wanted = new Set(values.filter(isPermissionKey))
  return ALL_PERMISSIONS.filter((key) => wanted.has(key))
}

export type RoleTone = 'brand' | 'blue' | 'violet' | 'green' | 'gray'

export const ROLE_TONES: RoleTone[] = ['brand', 'blue', 'violet', 'green', 'gray']

export interface Role {
  id: string
  name: string
  description: string
  tone: RoleTone
  permissions: PermissionKey[]
  /** 内置角色不可编辑或删除 */
  builtin: boolean
}

export type BuiltinRoleId = 'owner' | 'admin' | 'analyst' | 'viewer'

/** 内置角色：owner / admin / analyst / viewer（运营专员已移除，可自行创建自定义角色）。 */
export const BUILTIN_ROLES: Role[] = [
  {
    id: 'owner',
    name: '超级管理员',
    description: '完整控制权，包括账号、角色、密钥与系统维护',
    tone: 'brand',
    permissions: ALL_PERMISSIONS,
    builtin: true,
  },
  {
    id: 'admin',
    name: '管理员',
    description: '负责日常运营与配置发布，可管理成员与自定义角色，但不能操作接入密钥',
    tone: 'blue',
    permissions: [
      'dashboard.view',
      'telemetry.view',
      'telemetry.export',
      'telemetry.manage',
      'device.control',
      'device.manage',
      'config.view',
      'config.edit',
      'schedule.manage',
      'config.publish',
      'content.view',
      'content.publish',
      'feedback.view',
      'feedback.reply',
      'feedback.manage',
      'feedback.delete',
      'users.view',
      'users.manage',
      'roles.manage',
      'grants.manage',
      'audit.view',
      'settings.manage',
      'system.purge',
    ],
    builtin: true,
  },
  {
    id: 'analyst',
    name: '数据分析师',
    description: '只读遥测与反馈，可导出数据用于教研分析',
    tone: 'violet',
    permissions: [
      'dashboard.view',
      'telemetry.view',
      'telemetry.export',
      'config.view',
      'content.view',
      'feedback.view',
      'audit.view',
    ],
    builtin: true,
  },
  {
    id: 'viewer',
    name: '只读成员',
    description: '查看概览、遥测、配置与反馈，不能做任何修改',
    tone: 'gray',
    permissions: ['dashboard.view', 'telemetry.view', 'config.view', 'content.view', 'feedback.view'],
    builtin: true,
  },
]

export const BUILTIN_ROLE_BY_ID = new Map(BUILTIN_ROLES.map((role) => [role.id, role]))

export const BUILTIN_ROLE_IDS = BUILTIN_ROLES.map((role) => role.id)

/** 只有 owner 是特殊角色：恒拥有全部权限。 */
export function isOwnerRole(roleId: string): boolean {
  return roleId === 'owner'
}

/** 判断某个账号（角色 + 有效权限）是否拥有权限点。 */
export function can(
  holder: { role: string; permissions: readonly string[] } | null | undefined,
  permission: PermissionKey,
): boolean {
  if (!holder) return false
  if (isOwnerRole(holder.role)) return true
  return holder.permissions.includes(permission)
}
