import { fail } from './http.js'
import { TOOLS, type Tool } from './catalog.js'
import {
  DYNAMIC_DIAGRAM_TOOL_PREFIX,
  allManagedDiagramToolIds,
  managedDiagramTools,
} from './content-domain.js'

/* ------------------------------------------------------------------ */
/* 远程配置的数据结构                                                   */
/* ------------------------------------------------------------------ */

/** 全局停用原因的最大长度（超长截断，不报错）。 */
export const DISABLED_REASON_MAX = 120

export interface ToolConfig {
  toolId: string
  enabled: boolean
  minVersion: string
  channels: string[]
  /** 全局停用原因文案（0–120 字，默认 ''）。 */
  disabledReason: string
}

export interface Announcement {
  id: string
  title: string
  body: string
  level: 'info' | 'warning' | 'critical'
  channels: string[]
  enabled: boolean
  pinned: boolean
  startAt: string | null
  endAt: string | null
  minVersion?: string
}

export interface FeatureFlag {
  key: string
  enabled: boolean
  description: string
}

export interface RemoteConfig {
  maintenance: {
    enabled: boolean
    message: string
    startAt: string | null
    endAt: string | null
  }
  release: {
    latestVersion: string
    latestVersionCode: number
    minSupportedVersion: string
    forceUpdate: boolean
    updateNotes: string
  }
  tools: ToolConfig[]
  announcements: Announcement[]
  features: FeatureFlag[]
}

const CHANNEL_IDS = new Set(['stable', 'beta'])
const LEVELS = new Set(['info', 'warning', 'critical'])

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function str(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback
}

function bool(value: unknown, fallback = false): boolean {
  return typeof value === 'boolean' ? value : fallback
}

function isoOrNull(value: unknown): string | null {
  if (typeof value !== 'string' || value.length === 0) return null
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null
}

function channels(value: unknown): string[] {
  if (!Array.isArray(value)) return ['stable', 'beta']
  const filtered = value.filter((item): item is string => typeof item === 'string' && CHANNEL_IDS.has(item))
  return filtered.length > 0 ? Array.from(new Set(filtered)) : ['stable']
}

/** 工具目录：APK 里写死的工具 + 当前内容版本里的云端示意图。 */
function catalogTools(): Tool[] {
  return [...TOOLS, ...managedDiagramTools()]
}

/** 目录里存在但配置里缺失的工具，统一补这一份默认条目。 */
export function defaultToolConfig(toolId: string): ToolConfig {
  return {
    toolId,
    enabled: true,
    minVersion: '1.0.0',
    channels: ['stable', 'beta'],
    disabledReason: '',
  }
}

function clampDisabledReason(value: unknown): string {
  const text = str(value)
  return text.length > DISABLED_REASON_MAX ? text.slice(0, DISABLED_REASON_MAX) : text
}

export function validateConfig(input: unknown): RemoteConfig {
  if (!isRecord(input)) fail(400, 'invalid_config', '配置必须是一个 JSON 对象')
  const maintenanceRaw = isRecord(input.maintenance) ? input.maintenance : {}
  const releaseRaw = isRecord(input.release) ? input.release : {}

  if (!Array.isArray(input.tools)) fail(400, 'invalid_config', 'tools 必须是数组')
  if (!Array.isArray(input.announcements)) fail(400, 'invalid_config', 'announcements 必须是数组')
  if (!Array.isArray(input.features)) fail(400, 'invalid_config', 'features 必须是数组')

  const catalog = catalogTools()
  const knownToolIds = new Set(catalog.map((tool) => tool.id))
  // 历史上发布过的云端示意图也要放行：内容下架后配置里可能还留着它的条目，
  // 严格按当前目录校验会让整份配置回落成默认值。只在遇到陌生 id 时才查历史表。
  let historicalToolIds: Set<string> | null = null
  const providedTools = new Map<string, ToolConfig>()
  input.tools.forEach((entry, index) => {
    if (!isRecord(entry)) fail(400, 'invalid_config', `tools[${index}] 不是对象`)
    const toolId = str(entry.toolId)
    if (!toolId) fail(400, 'invalid_config', `tools[${index}] 缺少 toolId`)
    if (!knownToolIds.has(toolId) && !toolId.startsWith(DYNAMIC_DIAGRAM_TOOL_PREFIX)) {
      historicalToolIds ??= allManagedDiagramToolIds()
      if (!historicalToolIds.has(toolId)) {
        fail(400, 'invalid_config', `未知工具：${toolId}（必须与 STB 注册表或云端示意图一致）`)
      }
    }
    if (providedTools.has(toolId)) fail(400, 'invalid_config', 'tools 里有重复的 toolId')
    providedTools.set(toolId, {
      toolId,
      enabled: bool(entry.enabled, true),
      minVersion: str(entry.minVersion, '1.0.0'),
      channels: channels(entry.channels),
      disabledReason: clampDisabledReason(entry.disabledReason),
    })
  })
  // 目录里存在但配置里缺失的工具按目录顺序自动补默认条目（不再报 400）。
  // 返回顺序 = 固定目录 + 当前内容版本里的云端示意图。
  const tools: ToolConfig[] = catalog.map(
    (tool) => providedTools.get(tool.id) ?? defaultToolConfig(tool.id),
  )

  const announcements: Announcement[] = input.announcements.map((entry, index) => {
    if (!isRecord(entry)) fail(400, 'invalid_config', `announcements[${index}] 不是对象`)
    const id = str(entry.id) || `ann-${index + 1}`
    const title = str(entry.title)
    if (!title) fail(400, 'invalid_config', '公告标题不能为空')
    const level = str(entry.level, 'info')
    if (!LEVELS.has(level)) fail(400, 'invalid_config', `公告级别非法：${level}`)
    return {
      id,
      title,
      body: str(entry.body),
      level: level as Announcement['level'],
      channels: channels(entry.channels),
      enabled: bool(entry.enabled, true),
      pinned: bool(entry.pinned),
      startAt: isoOrNull(entry.startAt),
      endAt: isoOrNull(entry.endAt),
      ...(typeof entry.minVersion === 'string' && entry.minVersion
        ? { minVersion: entry.minVersion }
        : {}),
    }
  })
  if (new Set(announcements.map((item) => item.id)).size !== announcements.length) {
    fail(400, 'invalid_config', '公告 id 重复')
  }

  const features: FeatureFlag[] = input.features.map((entry, index) => {
    if (!isRecord(entry)) fail(400, 'invalid_config', `features[${index}] 不是对象`)
    const key = str(entry.key)
    if (!key) fail(400, 'invalid_config', `features[${index}] 缺少 key`)
    return { key, enabled: bool(entry.enabled), description: str(entry.description) }
  })
  if (new Set(features.map((item) => item.key)).size !== features.length) {
    fail(400, 'invalid_config', 'features key 重复')
  }

  const latestVersionCode = Number(releaseRaw.latestVersionCode)
  if (!Number.isFinite(latestVersionCode) || latestVersionCode < 1) {
    fail(400, 'invalid_config', 'release.latestVersionCode 必须是正整数')
  }

  const latestVersion = str(releaseRaw.latestVersion, '1.0.0')
  const minSupportedVersion = str(releaseRaw.minSupportedVersion, '1.0.0')
  if (compareVersions(minSupportedVersion, latestVersion) > 0) {
    fail(400, 'invalid_config', '最低支持版本不能高于最新版本')
  }

  return {
    maintenance: {
      enabled: bool(maintenanceRaw.enabled),
      message: str(maintenanceRaw.message),
      startAt: isoOrNull(maintenanceRaw.startAt),
      endAt: isoOrNull(maintenanceRaw.endAt),
    },
    release: {
      latestVersion,
      latestVersionCode: Math.floor(latestVersionCode),
      minSupportedVersion,
      forceUpdate: bool(releaseRaw.forceUpdate),
      updateNotes: str(releaseRaw.updateNotes),
    },
    tools,
    announcements,
    features,
  }
}

/* ------------------------------------------------------------------ */
/* 版本号                                                              */
/* ------------------------------------------------------------------ */

export function compareVersions(left: string, right: string): number {
  const parse = (value: string): number[] =>
    value
      .split(/[.+-]/)
      .map((part) => Number.parseInt(part, 10))
      .filter((part) => Number.isFinite(part))
  const a = parse(left)
  const b = parse(right)
  const length = Math.max(a.length, b.length)
  for (let index = 0; index < length; index += 1) {
    const diff = (a[index] ?? 0) - (b[index] ?? 0)
    if (diff !== 0) return diff > 0 ? 1 : -1
  }
  return 0
}

/* ------------------------------------------------------------------ */
/* 差异摘要                                                            */
/* ------------------------------------------------------------------ */

export interface ConfigChange {
  key: string
  label: string
  detail: string
  count: number
}

function arraysEqual(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

export function diffConfig(
  published: RemoteConfig,
  draft: RemoteConfig,
): ConfigChange[] {
  const changes: ConfigChange[] = []

  if (!arraysEqual(published.maintenance, draft.maintenance)) {
    changes.push({
      key: 'maintenance',
      label: '维护模式',
      detail: draft.maintenance.enabled ? '已开启维护模式' : '维护模式设置已调整',
      count: 1,
    })
  }

  const releaseFields: Array<[keyof RemoteConfig['release'], string]> = [
    ['latestVersion', '最新版本'],
    ['latestVersionCode', '版本号'],
    ['minSupportedVersion', '最低支持版本'],
    ['forceUpdate', '强制更新'],
    ['updateNotes', '更新说明'],
  ]
  const releaseChanges = releaseFields.filter(
    ([field]) => published.release[field] !== draft.release[field],
  )
  if (releaseChanges.length > 0) {
    changes.push({
      key: 'release',
      label: '版本策略',
      detail: releaseChanges.map(([, label]) => label).join('、'),
      count: releaseChanges.length,
    })
  }

  const publishedTools = new Map(published.tools.map((tool) => [tool.toolId, tool]))
  const draftTools = new Map(draft.tools.map((tool) => [tool.toolId, tool]))
  const titleById = new Map(catalogTools().map((tool) => [tool.id, tool.title]))
  const toolTouched: string[] = []
  for (const [toolId, tool] of draftTools) {
    const previous = publishedTools.get(toolId)
    if (!previous || !arraysEqual(previous, tool)) {
      toolTouched.push(titleById.get(toolId) ?? toolId)
    }
  }
  for (const toolId of publishedTools.keys()) {
    if (!draftTools.has(toolId)) toolTouched.push(titleById.get(toolId) ?? toolId)
  }
  if (toolTouched.length > 0) {
    changes.push({
      key: 'tools',
      label: '工具开关',
      detail: toolTouched.slice(0, 4).join('、') + (toolTouched.length > 4 ? ' 等' : ''),
      count: toolTouched.length,
    })
  }

  const publishedAnnouncements = new Map(published.announcements.map((item) => [item.id, item]))
  const draftAnnouncements = new Map(draft.announcements.map((item) => [item.id, item]))
  const added = [...draftAnnouncements.keys()].filter((id) => !publishedAnnouncements.has(id))
  const removed = [...publishedAnnouncements.keys()].filter((id) => !draftAnnouncements.has(id))
  const edited = [...draftAnnouncements.entries()].filter(([id, item]) => {
    const previous = publishedAnnouncements.get(id)
    return previous && !arraysEqual(previous, item)
  })
  const announcementCount = added.length + removed.length + edited.length
  if (announcementCount > 0) {
    const parts: string[] = []
    if (added.length > 0) parts.push(`新增 ${added.length} 条`)
    if (edited.length > 0) parts.push(`修改 ${edited.length} 条`)
    if (removed.length > 0) parts.push(`删除 ${removed.length} 条`)
    changes.push({
      key: 'announcements',
      label: '公告',
      detail: parts.join(' · '),
      count: announcementCount,
    })
  }

  const featureChanged = draft.features.filter((feature) => {
    const previous = published.features.find((item) => item.key === feature.key)
    return !previous || previous.enabled !== feature.enabled || previous.description !== feature.description
  })
  const featureRemoved = published.features.filter(
    (feature) => !draft.features.some((item) => item.key === feature.key),
  )
  if (featureChanged.length + featureRemoved.length > 0) {
    changes.push({
      key: 'features',
      label: '功能开关',
      detail: `${featureChanged.length + featureRemoved.length} 个开关有变化`,
      count: featureChanged.length + featureRemoved.length,
    })
  }

  return changes
}

/* ------------------------------------------------------------------ */
/* 下发给客户端的生效配置                                               */
/* ------------------------------------------------------------------ */

export interface ClientContext {
  version: string
  channel: string
  sn: string
}

/** 客户端节流策略：由服务端下发，客户端不要硬编码更大的频率。 */
export const CLIENT_POLICY = {
  /** 两次配置同步之间的最小间隔（6 小时） */
  configSyncIntervalSeconds: 6 * 60 * 60,
  /** 遥测队列的最小上报间隔（60 秒）：客户端前台按这个节奏自动上传，控制台数据接近实时 */
  telemetryFlushIntervalSeconds: 60,
  /** 单次上报的最大事件数 */
  telemetryBatchMax: 200,
  /** 前台 revision 轮询的最小间隔（秒） */
  revisionPollMinSeconds: 30,
  /** 前台 revision 轮询的最大间隔（秒） */
  revisionPollMaxSeconds: 60,
  /** 本地队列上限 */
  telemetryQueueMaxEvents: 800,
  /** 本地队列文件上限（字节） */
  telemetryQueueMaxBytes: 512 * 1024,
} as const

export interface ToolOverrideState {
  enabled: boolean
  note: string
  /** 单设备停用原因（用户可见），空串表示未填。 */
  reason?: string
}

/** 下发给客户端的单个工具生效状态。 */
export interface EffectiveToolState {
  enabled: boolean
  reason?: 'disabled' | 'device_disabled' | 'group_disabled' | 'channel_excluded' | 'version_too_low' | 'schedule'
  source: 'global' | 'device' | 'group' | 'schedule'
  /** 内部备注，客户端不展示，保持兼容。 */
  note?: string
  /** 仅 enabled=false 且确有原因文案时下发：override.reason || group.reason || tool.disabledReason */
  disabledReason?: string
  /** 停用原因文本来源：单设备 / 分组 / 全局 / 作息表。 */
  disabledReasonSource?: 'device' | 'group' | 'global' | 'schedule'
  /** 被作息表 / 课程停用时，带上当前时段与课程，方便控制台与客户端排查。 */
  schedule?: {
    segmentId: string
    segmentName: string
    kind: 'class' | 'break'
    startAt: string
    endAt: string
    course?: { id: string; name: string }
  }
}

/** 一条作息规则（某个时段内对某个工具的明确设置）。 */
export interface EffectiveScheduleRule {
  enabled: boolean
  updatedAt: string
}

/** segmentId → toolId → rule */
export type EffectiveScheduleRuleIndex = Map<string, Map<string, EffectiveScheduleRule>>

/**
 * 生效用的作息上下文。
 * 只做「额外停用」：全局 / 分组 / 单设备的手动开关先算，作息表不会把手动启用的工具再关掉。
 */
export interface EffectiveSchedule {
  active: {
    segmentId: string
    name: string
    kind: 'class' | 'break'
    startAt: string
    endAt: string
    reason?: string
  } | null
  /** 当前正在上的课程；课间或未填课程时为 null */
  activeCourse: {
    courseId: string
    courseName: string
    tone: string
    weekday: number
    segmentId: string
    segmentName: string
    /** 这节课来自单周还是双周课表 */
    weekParity?: 'odd' | 'even'
  } | null
  globalRules: EffectiveScheduleRuleIndex
  groupRules?: EffectiveScheduleRuleIndex
  /** 当前课程的工具规则：toolId → rule */
  activeCourseRules?: Map<string, EffectiveScheduleRule>
  /** 课表来源：custom = 按班级的课表；none = 设备未分组，没有课表。旧版本会忽略该字段 */
  courseTable?: { groupId: string; mode: 'custom' | 'none'; weekParity?: 'odd' | 'even' }
  /** 本周是单周还是双周（全校统一计数），客户端可显示「单周 · 第 12 周」 */
  week?: { parity: 'odd' | 'even'; label: string; number: number; monday: string }
  nextChangeAt?: string | null
  clock?: { time: string; weekday: number; dateKey: string }
}


/** 下发给客户端的内容版本信息（1.1 起不再灰度）。 */
export interface EffectiveContent {
  version: number
  notes: string
}

export function effectiveConfig(
  config: RemoteConfig,
  context: ClientContext,
  overrides?: Map<string, ToolOverrideState>,
  contentState: EffectiveContent = { version: 0, notes: '' },
  groupOverrides?: Map<string, ToolOverrideState>,
  schedule?: EffectiveSchedule | null,
) {
  const channel = CHANNEL_IDS.has(context.channel) ? context.channel : 'stable'
  const version = context.version || '0.0.0'
  const now = Date.now()
  const activeSegment = schedule?.active ?? null

  const tools: Record<string, EffectiveToolState> = {}
  for (const tool of config.tools) {
    const channelOk = tool.channels.includes(channel)
    const versionOk = compareVersions(version, tool.minVersion) >= 0
    const globalEnabled = tool.enabled && channelOk && versionOk
    const override = overrides?.get(tool.toolId)
    const groupOverride = groupOverrides?.get(tool.toolId)
    // 优先级：单设备 > 分组 > 云端全局。分组和单设备都既可以单独关闭，也可以单独放行。
    const manualEnabled = override
      ? override.enabled
      : groupOverride
        ? groupOverride.enabled
        : globalEnabled
    const manualSource: EffectiveToolState['source'] = override
      ? 'device'
      : groupOverride
        ? 'group'
        : 'global'
    // 作息表只在「没有任何手动开关」时叠加限制：手动停用 / 手动启用都优先。
    // 作用域优先级：分组时段 > 当前课程 > 全局时段（同一时段只命中一条规则）。
    const groupPeriodRule =
      activeSegment && !override && !groupOverride
        ? schedule?.groupRules?.get(activeSegment.segmentId)?.get(tool.toolId)
        : undefined
    const globalPeriodRule =
      activeSegment && !override && !groupOverride
        ? schedule?.globalRules.get(activeSegment.segmentId)?.get(tool.toolId)
        : undefined
    const activeCourse = schedule?.activeCourse ?? null
    const courseRule =
      activeCourse && !override && !groupOverride
        ? schedule?.activeCourseRules?.get(tool.toolId)
        : undefined
    const scheduleRule = groupPeriodRule ?? courseRule ?? globalPeriodRule
    const scheduleScope = groupPeriodRule
      ? 'group'
      : courseRule
        ? 'course'
        : globalPeriodRule
          ? 'global'
          : null
    const scheduleBlocked = Boolean(manualEnabled && scheduleRule && !scheduleRule.enabled)
    const enabled = manualEnabled && !scheduleBlocked
    const state: EffectiveToolState = {
      enabled,
      source: scheduleBlocked ? 'schedule' : manualSource,
    }
    if (override?.note) state.note = override.note
    if (scheduleBlocked && activeSegment) {
      state.reason = 'schedule'
      const defaultReason =
        scheduleScope === 'course' && activeCourse
          ? `当前是${activeCourse.courseName}课，该工具暂不可用；下课后会恢复。`
          : activeSegment.kind === 'class'
            ? '上课时间，该工具暂时不可用；下课后会恢复。'
            : '当前为课间，该工具暂时不可用；下一节课会自动恢复。'
      state.disabledReason = activeSegment.reason || defaultReason
      state.disabledReasonSource = 'schedule'
      state.schedule = {
        segmentId: activeSegment.segmentId,
        segmentName: activeSegment.name,
        kind: activeSegment.kind,
        startAt: activeSegment.startAt,
        endAt: activeSegment.endAt,
        ...(scheduleScope === 'course' && activeCourse
          ? { course: { id: activeCourse.courseId, name: activeCourse.courseName } }
          : {}),
      }
    } else if (!enabled) {
      state.reason = override
        ? 'device_disabled'
        : groupOverride
          ? 'group_disabled'
          : !tool.enabled
            ? 'disabled'
            : !channelOk
              ? 'channel_excluded'
              : 'version_too_low'
      // 停用原因优先级：单设备原因 > 分组原因 > 全局停用原因；都为空就不下发（客户端用默认文案）
      const overrideReason = override?.reason ?? ''
      const groupReason = groupOverride?.reason ?? ''
      const disabledReason = overrideReason || groupReason || tool.disabledReason
      if (disabledReason) {
        state.disabledReason = disabledReason
        state.disabledReasonSource = overrideReason
          ? 'device'
          : groupReason
            ? 'group'
            : 'global'
      }
    }
    tools[tool.toolId] = state
  }

  const announcements = config.announcements
    .filter((item) => {
      if (!item.enabled) return false
      if (!item.channels.includes(channel)) return false
      if (item.startAt && Date.parse(item.startAt) > now) return false
      if (item.endAt && Date.parse(item.endAt) < now) return false
      if (item.minVersion && compareVersions(version, item.minVersion) < 0) return false
      return true
    })
    .sort((a, b) => Number(b.pinned) - Number(a.pinned))
    .map((item) => ({
      id: item.id,
      title: item.title,
      body: item.body,
      level: item.level,
      pinned: item.pinned,
      startAt: item.startAt,
      endAt: item.endAt,
    }))

  const maintenance =
    config.maintenance.enabled &&
    (!config.maintenance.startAt || Date.parse(config.maintenance.startAt) <= now) &&
    (!config.maintenance.endAt || Date.parse(config.maintenance.endAt) >= now)

  return {
    version: 1,
    channel,
    clientVersion: version,
    serverTime: new Date().toISOString(),
    maintenance: {
      enabled: maintenance,
      message: config.maintenance.message,
      startAt: config.maintenance.startAt,
      endAt: config.maintenance.endAt,
    },
    release: {
      ...config.release,
      updateAvailable: compareVersions(version, config.release.latestVersion) < 0,
      updateRequired:
        compareVersions(version, config.release.minSupportedVersion) < 0 &&
        config.release.forceUpdate,
    },
    content: contentState,
    // 作息表摘要：旧客户端忽略未知字段；控制台 / 新客户端可据此显示「当前时段」。
    ...(schedule
      ? {
          schedule: {
            timezone: 'Asia/Shanghai',
            now: schedule.clock?.time ?? null,
            weekday: schedule.clock?.weekday ?? null,
            date: schedule.clock?.dateKey ?? null,
            activeSegment: schedule.active
              ? {
                  id: schedule.active.segmentId,
                  name: schedule.active.name,
                  kind: schedule.active.kind,
                  startAt: schedule.active.startAt,
                  endAt: schedule.active.endAt,
                }
              : null,
            activeCourse: schedule.activeCourse
              ? {
                  id: schedule.activeCourse.courseId,
                  name: schedule.activeCourse.courseName,
                  tone: schedule.activeCourse.tone,
                  weekday: schedule.activeCourse.weekday,
                  segmentId: schedule.activeCourse.segmentId,
                  segmentName: schedule.activeCourse.segmentName,
                  weekParity: schedule.activeCourse.weekParity ?? 'odd',
                }
              : null,
            courseTable: schedule.courseTable ?? { groupId: '', mode: 'none' },
            // 单双周：全校同一套计数，客户端顶栏显示「单周 · 第 12 周」
            week: schedule.week ?? null,
            nextChangeAt: schedule.nextChangeAt ?? null,
          },
        }
      : {}),
    tools,
    announcements,
    features: Object.fromEntries(config.features.map((feature) => [feature.key, feature.enabled])),
    sync: {
      configIntervalSeconds: CLIENT_POLICY.configSyncIntervalSeconds,
      telemetryFlushIntervalSeconds: CLIENT_POLICY.telemetryFlushIntervalSeconds,
      telemetryBatchMax: CLIENT_POLICY.telemetryBatchMax,
      /** 前台短轮询：客户端每 tick 在 [min, max] 秒里取随机值查修订号，变化才拉全量配置 */
      revisionPollMinSeconds: CLIENT_POLICY.revisionPollMinSeconds,
      revisionPollMaxSeconds: CLIENT_POLICY.revisionPollMaxSeconds,
      nextConfigAt: new Date(now + CLIENT_POLICY.configSyncIntervalSeconds * 1000).toISOString(),
    },
  }
}

export function parseStoredConfig(json: string): RemoteConfig {
  try {
    return validateConfig(JSON.parse(json))
  } catch {
    // 数据库里的配置理论上永远合法；真坏了也不能让整站不可用
    return validateConfig({
      maintenance: { enabled: false, message: '', startAt: null, endAt: null },
      release: {
        latestVersion: '1.0.0',
        latestVersionCode: 1,
        minSupportedVersion: '1.0.0',
        forceUpdate: false,
        updateNotes: '',
      },
      content: { version: '1', notes: '' },
      // 兜底配置与正常配置使用同一份默认工具条目
      tools: catalogTools().map((tool) => defaultToolConfig(tool.id)),
      announcements: [],
      features: [],
    })
  }
}
