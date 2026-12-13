export interface SessionUser {
  id: string
  username: string
  displayName: string
  email: string
  role: string
  roleName: string
  status: string
  avatarColor: string
  createdAt: string
  lastLoginAt: string | null
  permissions: string[]
}

export interface PublicMeta {
  workspaceName: string
  orgName: string
  version: string
  counts: { devices: number; feedback: number; events: number }
  demoMode: boolean
  demoAccount: { username: string; password: string } | null
  /** 生产模式：不播种演示数据、不展示演示账号、不允许重建演示数据 */
  production: boolean
  serverTime: string
}

/** 工具类型：普通工具 / 交互示意图子项 / 主页功能入口 */
export type ToolKind = 'tool' | 'diagram' | 'feature'

/** 停用原因的来源：单设备覆盖 / 分组覆盖 / 全局配置 / 作息表 */
export type DisabledReasonSource = 'device' | 'group' | 'global' | 'schedule'

export interface Subject {
  id: string
  name: string
  short: string
  accent: string
  order: number
}

export interface ToolMeta {
  id: string
  subjectId: string
  title: string
  summary: string
  glyph: string
  /** 与客户端同款 Lucide 图标（kebab-case） */
  icon: string
  weight?: number
  /** 缺省视为 'tool' */
  kind?: ToolKind
  /** 子工具所属的父工具 id；主工具为 null */
  parentId?: string | null
  /** 由云端内容动态生成的示意图条目 */
  dynamic?: boolean
}

export interface ReleaseMeta {
  versionName: string
  versionCode: number
  date: string
  headline: string
}

export interface Catalog {
  subjects: Subject[]
  tools: ToolMeta[]
  releases: ReleaseMeta[]
  channels: Array<{ id: string; name: string }>
}

export interface OverviewKpis {
  activeDevices: number
  activeDevicesDelta: number | null
  sessions: number
  sessionsDelta: number | null
  toolOpens: number
  toolOpensDelta: number | null
  pendingFeedback: number
  inProgressFeedback: number
  newFeedback: number
  urgentFeedback: number
  unresolvedErrors: number
  errorDevices: number
  errorRate: number
  errorRateDelta: number | null
  newDevices: number
  newDevicesDelta: number | null
  avgSessionMinutes: number
  retention7d: number
  onlineDevices: number
  totalDevices: number
}

export interface Overview {
  generatedAt: string
  range: number
  today: { date: string; activeDevices: number; sessions: number; toolOpens: number }
  kpis: OverviewKpis
  series: Array<{
    date: string
    activeDevices: number
    sessions: number
    toolOpens: number
    errors: number
    newDevices: number
  }>
  tools: Array<{
    toolId: string
    title: string
    subjectId: string
    glyph: string
    icon: string
    opens: number
    devices: number
    share: number
    errors: number
    delta: number | null
  }>
  subjects: Array<{
    subjectId: string
    name: string
    short: string
    accent: string
    opens: number
    devices: number
  }>
  versions: Array<{ version: string; devices: number; share: number }>
  channels: Array<{ channel: string; devices: number }>
  grades: Array<{ grade: string; devices: number }>
  heatmap: Array<{ weekday: number; hour: number; count: number }>
  topErrors: Array<{
    signature: string
    message: string
    toolId: string | null
    count: number
    devices: number
    unresolved: number
    lastSeenAt: string
  }>
  recentFeedback: Array<{
    id: string
    type: string
    title: string
    status: string
    priority: string
    createdAt: string
    appVersion: string
    deviceSn: string
    grade: string
  }>
  activity: Array<{
    id: number
    actorName: string
    action: string
    targetType: string
    targetLabel: string
    detail: string
    createdAt: string
  }>
  toolMeta: Array<{
    id: string
    title: string
    subjectId: string
    summary: string
    glyph: string
    icon: string
    subject: string
  }>
}

export interface Device {
  sn: string
  model: string
  manufacturer: string
  osVersion: string
  sdkInt: number
  appVersion: string
  versionCode: number
  channel: string
  grade: string
  /** 班级（如 3班），与年级配合使用；后台手工维护 */
  className: string
  /** 姓名（使用这台平板的学生 / 教师）；后台手工维护，客户端不上报 */
  studentName: string
  /** 备注（借用情况、故障等内部说明）；后台手工维护，客户端不上报 */
  remark: string
  /** 所属分组；null 表示未分组 */
  groupId: string | null
  groupName: string
  firstSeenAt: string
  lastSeenAt: string
  totalSessions: number
  totalOpens: number
  /** 客户端最近一次心跳上报的内容版本；0 表示尚未上报。 */
  contentVersion: number
  contentReportedAt: string
  status: 'online' | 'active' | 'stale'
  feedbackCount: number
  overrideCount: number
}

export interface DeviceListResponse {
  items: Device[]
  total: number
  page: number
  pageSize: number
  pageCount: number
  facets: {
    versions: Array<{ version: string; count: number }>
    channels: Array<{ channel: string; count: number }>
    grades: Array<{ grade: string; count: number }>
    classes: Array<{ name: string; count: number }>
    groups: Array<{ id: string; name: string; count: number }>
  }
  activeContentVersion: number
}

export interface DeviceContentInfo {
  version: number
  reported: boolean
  reportedAt: string
  latestVersion: number
  upToDate: boolean
  diagrams: Array<{ id: string; parentId: string; title: string; kind: 'html' | 'image' }>
  latestDiagramCount: number
  latestDiagrams: Array<{ id: string; parentId: string; title: string; kind: 'html' | 'image' }>
}

export interface DeviceDetailResponse {
  device: Device
  content: DeviceContentInfo
  usage: Array<{ date: string; sessions: number; toolOpens: number }>
  tools: Array<{ toolId: string; title: string; subjectId: string; opens: number; days: number }>
  recentEvents: Array<{
    id: number
    name: string
    toolId: string | null
    toolTitle: string | null
    appVersion: string
    props: string
    occurredAt: string
  }>
  versions: Array<{ version: string; firstSeenAt: string; lastSeenAt: string; events: number }>
  feedback: Array<{
    id: string
    title: string
    type: string
    status: string
    priority: string
    createdAt: string
  }>
  errors: Array<{
    id: number
    signature: string
    message: string
    resolved: boolean
    occurredAt: string
  }>
}

export interface EventItem {
  id: number
  sn: string
  name: string
  toolId: string | null
  toolTitle: string | null
  subjectId: string | null
  appVersion: string
  channel: string
  props: string
  occurredAt: string
  receivedAt: string
  model: string | null
  grade: string | null
}

export interface EventListResponse {
  items: EventItem[]
  total: number
  page: number
  pageSize: number
  pageCount: number
  names: Array<{ name: string; count: number }>
}

export interface ErrorGroup {
  signature: string
  message: string
  toolId: string | null
  toolTitle: string | null
  total: number
  devices: number
  unresolved: number
  firstSeenAt: string
  lastSeenAt: string
}

export interface ErrorDetail {
  signature: string
  message: string
  stack: string
  toolId: string | null
  total: number
  devices: number
  unresolved: number
  firstSeenAt: string
  lastSeenAt: string
  occurrences: Array<{
    id: number
    sn: string
    message: string
    appVersion: string
    channel: string
    occurredAt: string
    resolved: boolean
    model: string
    grade: string
  }>
  versions: Array<{ version: string; count: number }>
}

export interface FeedbackItem {
  id: string
  number: string
  sn: string | null
  type: string
  title: string
  content: string
  excerpt: string
  contact: string | null
  toolId: string | null
  toolTitle: string | null
  appVersion: string | null
  channel: string | null
  status: string
  priority: string
  assigneeId: string | null
  assigneeName: string | null
  tags: string[]
  createdAt: string
  updatedAt: string
  lastReplyAt: string | null
  closedAt: string | null
  device: { sn: string; model: string; grade: string; className: string } | null
  messageCount: number
  /** 学生补充说明的次数（不含提交时的原始描述） */
  supplementCount: number
  /** 现在是否轮到学生补充说明（最后一条公开发言来自管理员） */
  supplementOpen: boolean
  /** 已合并到哪条反馈（GitHub 式引用合并），为空表示独立跟踪 */
  mergedInto: string | null
  mergedIntoNumber: string | null
  mergedIntoTitle: string | null
  mergedIntoStatus: string | null
  mergedAt: string | null
  /** 有多少条重复反馈合并到了本条 */
  mergedCount: number
}

export interface FeedbackMessage {
  id: number
  authorType: 'user' | 'staff' | 'system'
  authorName: string
  authorColor: string | null
  body: string
  internal: boolean
  /** 学生提交原始描述之后的追问（客户端「补充说明」），控制台单独标记 */
  supplement: boolean
  createdAt: string
}

export interface StaffMember {
  id: string
  name: string
  color: string
  role: string
}

export interface FeedbackListResponse {
  items: FeedbackItem[]
  total: number
  page: number
  pageSize: number
  pageCount: number
  staff: StaffMember[]
}

export interface FeedbackDetailResponse {
  feedback: FeedbackItem
  messages: FeedbackMessage[]
}

export interface FeedbackLookup {
  id: string
  number: string
  title: string
  status: string
  mergedInto: string | null
  created: string
}

export interface FeedbackStats {
  total: number
  byStatus: Record<string, number>
  byType: Record<string, number>
  newThisWeek: number
  urgentOpen: number
  unresolved: number
  avgResponseHours: number | null
}

export interface ToolConfig {
  toolId: string
  enabled: boolean
  minVersion: string
  channels: string[]
  /** 全局停用原因文案（0–120 字，空串表示使用客户端默认文案） */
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
  maintenance: { enabled: boolean; message: string; startAt: string | null; endAt: string | null }
  release: {
    latestVersion: string
    latestVersionCode: number
    minSupportedVersion: string
    forceUpdate: boolean
    updateNotes: string
  }
  content: { version: string; notes: string }
  tools: ToolConfig[]
  announcements: Announcement[]
  features: FeatureFlag[]
}

export interface ConfigChange {
  key: string
  label: string
  detail: string
  count: number
}

export interface RevisionSummary {
  id: number
  versionNo: number
  summary: string
  publishedBy: string
  publishedAt: string
  size: number
  active?: boolean
}

export interface ConfigPayload {
  draft: RemoteConfig
  published: RemoteConfig
  activeRevision: RevisionSummary | null
  status: {
    hasChanges: boolean
    changes: ConfigChange[]
    updatedAt: string
    updatedBy: string
    publishedAt: string | null
    publishedBy: string
  }
}

export interface ConfigPreview {
  source: 'draft' | 'published'
  revision: RevisionSummary | null
  context: { version: string; channel: string; sn: string }
  config: {
    version: number
    channel: string
    clientVersion: string
    serverTime: string
    maintenance: { enabled: boolean; message: string; startAt: string | null; endAt: string | null }
    release: {
      latestVersion: string
      latestVersionCode: number
      minSupportedVersion: string
      forceUpdate: boolean
      updateNotes: string
      updateAvailable: boolean
      updateRequired: boolean
    }
    content: { version: number; notes: string }
    tools: Record<string, {
      enabled: boolean
      reason?: string
      source?: 'global' | 'device' | 'group' | 'schedule'
      note?: string
      /** 仅 enabled=false 时下发：override.reason || group.reason || tool.disabledReason */
      disabledReason?: string
      /** 停用原因文本来源：单设备 / 分组 / 全局 / 作息表 */
      disabledReasonSource?: DisabledReasonSource
    }>
    /** 当前作息时段摘要（设置了作息表时才有） */
    schedule?: {
      timezone: string
      now: string | null
      weekday: number | null
      date: string | null
      activeSegment: {
        id: string
        name: string
        kind: 'class' | 'break'
        startAt: string
        endAt: string
      } | null
      activeCourse?: {
        id: string
        name: string
        tone: string
        weekday: number
        segmentId: string
        segmentName: string
      } | null
      nextChangeAt: string | null
    }
    announcements: Array<{
      id: string
      title: string
      body: string
      level: string
      pinned: boolean
      startAt: string | null
      endAt: string | null
    }>
    features: Record<string, boolean>
    sync: {
      configIntervalSeconds: number
      telemetryFlushIntervalSeconds: number
      telemetryBatchMax: number
      nextConfigAt: string
    }
  }
  toolTitles: Record<string, string>
  deviceOverrides: number
  groupOverrides: number
}

export interface TeamUser {
  id: string
  username: string
  displayName: string
  email: string
  role: string
  roleName: string
  status: string
  avatarColor: string
  createdAt: string
  lastLoginAt: string | null
  assignedFeedback: number
  openFeedback: number
  /** 有效权限（角色 + 单独授予） */
  permissions: string[]
  /** 单独授予、角色之外的额外权限 */
  extraPermissions: string[]
}

export interface RoleDefinition {
  id: string
  name: string
  description: string
  tone: string
  permissions: string[]
  memberCount: number
  /** 内置角色不可修改或删除 */
  builtin: boolean
}

export interface PermissionDefinition {
  key: string
  name: string
  group: string
  description: string
}

export interface AuditItem {
  id: number
  actorName: string
  action: string
  targetType: string | null
  targetId: string | null
  targetLabel: string | null
  detail: string
  ip: string
  createdAt: string
}

export interface ApiKeyItem {
  id: string
  name: string
  prefix: string
  createdAt: string
  lastUsedAt: string | null
  revokedAt: string | null
  createdBy: string
}

export interface SystemSettings {
  workspaceName: string
  orgName: string
  telemetryEnabled: boolean
  feedbackEnabled: boolean
  retentionDays: number
  allowAnonymousIngest: boolean
  demoSeededAt: string
  lastPublishAt: string | null
}

export interface SystemInfo {
  devices: number
  events: number
  errors: number
  feedback: number
  users: number
  revisions: number
  dbBytes: number
  dataDir: string
  node: string
  platform: string
  startedAt: string
  uptimeSeconds: number
}

export interface IntegrationInfo {
  apiBase: string
  settings: { telemetryEnabled: boolean; feedbackEnabled: boolean; allowAnonymousIngest: boolean }
  key: { name: string; prefix: string; createdAt: string } | null
  requestKeyMatched: boolean
  events: Array<{ name: string; description: string }>
  tools: Array<{ id: string; title: string; subjectId: string; summary: string }>
  releases: ReleaseMeta[]
  toolTitles: Record<string, string>
}

export interface NotificationsResponse {
  activity: Array<{
    id: number
    actorName: string
    action: string
    targetType: string | null
    targetLabel: string | null
    detail: string
    createdAt: string
  }>
  badges: { pending: number; urgent: number; errors: number }
  unread: { activity: number; feedback: number; total: number }
  readAt: { activitySeenAt: string; feedbackSeenAt: string }
  lastSeenAt: string | null
}

export interface DeviceOverrideTool {
  toolId: string
  title: string
  subjectId: string
  glyph: string
  icon: string
  summary: string
  globalEnabled: boolean
  overrideEnabled: boolean | null
  /** 所属分组对该工具的设置；null 表示分组未单独设置 */
  groupEnabled: boolean | null
  effectiveEnabled: boolean
  note: string
  /** 本设备停用原因（空串表示未填，客户端回退到分组 / 全局原因） */
  reason: string
  /** 分组级停用原因（空串表示未填） */
  groupReason: string
  /** 子工具所属的父工具 id；主工具为 null */
  parentId: string | null
  kind: ToolKind
  /** 已发布配置里的全局停用原因，供后台对照显示 */
  disabledReasonGlobal: string
  updatedBy: string
  updatedAt: string | null
}

export interface DeviceOverrideResponse {
  sn: string
  device: {
    sn: string
    model: string
    manufacturer: string
    appVersion: string
    channel: string
    grade: string
    className: string
    groupId: string | null
    groupName: string
  }
  group: { id: string | null; name: string; overrideCount: number }
  tools: DeviceOverrideTool[]
  overrideCount: number
  updatedAt: string | null
}

/* ------------------------------------------------------------------ */
/* 设备分组                                                            */
/* ------------------------------------------------------------------ */

export interface DeviceGroup {
  id: string
  name: string
  description: string
  tone: string
  deviceCount: number
  overrideCount: number
  createdBy: string
  createdAt: string
  updatedAt: string
}

export interface DeviceGroupListResponse {
  items: DeviceGroup[]
  ungrouped: number
}

export interface GroupMember {
  sn: string
  model: string
  manufacturer: string
  grade: string
  className: string
  studentName: string
  appVersion: string
  lastSeenAt: string
  status: 'online' | 'active' | 'stale'
  groupName?: string
}

export interface DeviceGroupDetailResponse {
  group: DeviceGroup
  devices: GroupMember[]
}

export interface GroupOverrideTool {
  toolId: string
  title: string
  subjectId: string
  glyph: string
  icon: string
  summary: string
  kind: ToolKind
  parentId: string | null
  globalEnabled: boolean
  groupEnabled: boolean | null
  effectiveEnabled: boolean
  reason: string
  note: string
  disabledReasonGlobal: string
  updatedBy: string
  updatedAt: string | null
}

export interface GroupOverrideResponse {
  group: DeviceGroup
  tools: GroupOverrideTool[]
  overrideCount: number
  updatedAt: string | null
}

export interface ToolSyncItem {
  toolId: string
  expectedTitle: string
  expectedSubjectId: string
  title: string
  subjectId: string
  synced: boolean
  reportCount: number
  devices: number
  lastReportedAt: string | null
  titleMismatch: boolean
  extra: boolean
}

export interface ToolSyncResponse {
  tools: ToolSyncItem[]
  expectedCount: number
  syncedCount: number
  deviceCount: number
  missing: string[]
  titleMismatch: string[]
  extras: string[]
  lastReportedAt: string | null
  overrideCount: number
}
export interface DataSummary {
  events: number
  errors: number
  feedback: number
  feedbackMessages: number
  devices: number
  overrides: number
  deviceTools: number
  clientTools: number
  auditLogs: number
  configRevisions: number
  dbBytes: number
}

export interface PurgeResponse {
  ok: boolean
  categories: string[]
  before: DataSummary
  deleted: {
    devices: number
    events: number
    errors: number
    feedback: number
    deviceTools: number
    overrides: number
    clientTools: number
    auditLogs: number
  }
  after: DataSummary
}

/* ------------------------------------------------------------------ */
/* 内容版本（1.1 起：JSON / HTML 云端更新，不再灰度）                   */
/* ------------------------------------------------------------------ */

export type ContentKind = 'json' | 'html' | 'sqlite' | 'asset'

export interface ContentFile {
  path: string
  sha256: string
  bytes: number
  kind: ContentKind
}

export interface ContentDiagram {
  id: string
  parentId: string
  title: string
  summary: string
  glyph: string
  tag: string
  path: string
  keywords: string[]
  managedId: string
  /** html = 可交互页面；image = 静态图片 */
  kind: 'html' | 'image'
  sortOrder?: number
}

export interface ContentChangeItem {
  kind: 'NEW' | 'IMPROVE' | 'FIX'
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
  files: ContentFile[]
  diagrams: ContentDiagram[]
  removedPaths: string[]
  changes: ContentChangeItem[]
}

export interface ContentCoverage {
  deviceCount: number
  reportedDevices: number
  latestVersion: number
  versions: Array<{ version: number; devices: number }>
  diagrams: Array<{ id: string; title: string; parentId: string; devices: number }>
}

export interface ContentVersionsResponse {
  ok: boolean
  active: { version: number; notes: string }
  diagramParents: Array<{ id: string; title: string; subjectId: string }>
  versions: ContentVersionSummary[]
  coverage: ContentCoverage
}

/* ------------------------------------------------------------------ */
/* 古诗词按条编辑（云端数据集草稿）                                      */
/* ------------------------------------------------------------------ */

export interface PoemNote {
  term: string
  explain: string
}

/**
 * 篇目的已知字段；服务端会把未知字段原样透传，所以这里留了索引签名，
 * 编辑器改字段时用 `{ ...poem, lines: next }` 这样的写法就不会把新字段丢掉。
 */
export interface Poem {
  [key: string]: unknown
  id: string
  title: string
  author: string
  dynasty: string
  /** 诗前小序 / 词序；排在正文之前，背诵模式不遮。 */
  preface: string[]
  lines: string[]
  /** 每个分段的起始行号；首段不必写。 */
  breaks: number[]
  notes: PoemNote[]
  appreciation: string
}

export interface PoemBook {
  [key: string]: unknown
  id: string
  title: string
  poems: Poem[]
}

export interface PoetryIssue {
  bookId: string
  bookTitle: string
  poemId: string
  poemTitle: string
  field: string
  message: string
}

export interface PoetryDiffEntry {
  id: string
  title: string
  bookId: string
  bookTitle: string
  fields: string[]
}

export interface PoetryDiff {
  added: PoetryDiffEntry[]
  removed: PoetryDiffEntry[]
  changed: PoetryDiffEntry[]
  booksAdded: string[]
  booksRemoved: string[]
  booksChanged: string[]
  total: number
}

export interface PoetryDetailResponse {
  ok: boolean
  exists: boolean
  key: string
  path: string
  title: string
  books: PoemBook[]
  counts: { books: number; poems: number; notes: number; lines: number }
  issues: PoetryIssue[]
  diff: PoetryDiff
  importedAt: string
  importedBy: string
  savedAt: string
  savedBy: string
  dirty: boolean
  publishedVersion: number
  activeVersion: number
  /** 仅发布接口返回 */
  version?: number
}

/* ------------------------------------------------------------------ */
/* 公式大全按条编辑（云端数据集草稿）                                    */
/* ------------------------------------------------------------------ */

export interface FormulaVar {
  /** 符号；允许 LaTeX（客户端有 \\ 时用 KaTeX 渲染） */
  n: string
  d: string
  u: string
}

export interface FormulaItem {
  [key: string]: unknown
  id: string
  subject: string
  grades: string[]
  chapter: string
  topics: string[]
  name: string
  latex: string
  plain: string
  vars: FormulaVar[]
  cond: string
  note: string
}

export interface FormulaIssue {
  id: string
  name: string
  field: string
  message: string
}

export interface FormulaDiffEntry {
  id: string
  name: string
  subject: string
  chapter: string
  fields: string[]
}

export interface FormulaDiff {
  added: FormulaDiffEntry[]
  removed: FormulaDiffEntry[]
  changed: FormulaDiffEntry[]
  subjectsAdded: string[]
  subjectsRemoved: string[]
  chaptersAdded: string[]
  chaptersRemoved: string[]
  total: number
}

export interface FormulaDetailResponse {
  ok: boolean
  exists: boolean
  key: string
  path: string
  title: string
  formulas: FormulaItem[]
  counts: {
    total: number
    subjects: Array<{ subject: string; count: number }>
    chapters: Array<{ subject: string; chapter: string; count: number }>
  }
  issues: FormulaIssue[]
  diff: FormulaDiff
  importedAt: string
  importedBy: string
  savedAt: string
  savedBy: string
  dirty: boolean
  publishedVersion: number
  activeVersion: number
  /** 允许的学科 / 年级，给下拉用 */
  subjects: string[]
  grades: string[]
  /** 仅发布接口返回 */
  version?: number
}

/* ------------------------------------------------------------------ */
/* 作息表与分时段工具开关                                                */
/* ------------------------------------------------------------------ */

export type ScheduleSegmentKind = 'class' | 'break'

export interface ScheduleSegment {
  id: string
  kind: ScheduleSegmentKind
  name: string
  startMinute: number
  endMinute: number
  /** ISO 星期：1=周一 … 7=周日 */
  days: number[]
  reason: string
  enabled: boolean
  createdAt: string
  updatedAt: string
  startLabel: string
  endLabel: string
  daysLabel: string
  ruleCounts?: { global: number; group: number }
}

export interface ScheduleCurrent {
  segmentId: string
  name: string
  kind: ScheduleSegmentKind
  startMinute: number
  endMinute: number
  startLabel: string
  endLabel: string
  startAt: string
  endAt: string
  reason: string
}

/** 单 / 双周：学校每周轮换课表，全校共用同一套周次计数 */
export type WeekParity = 'odd' | 'even'

/** 本周属于单周还是双周（服务端按 Asia/Shanghai 推算） */
export interface ScheduleSemester {
  /** 本学期开始日期 YYYY-MM-DD（管理员填的那一天，可能不是周一） */
  startDate: string
  /** 第 1 周的周一 = 开学那天所在周的周一 */
  week1Monday: string
  /** 第 1 周是单周还是双周 */
  week1Parity: WeekParity
}

export interface ScheduleWeek {
  /** 本周是单周还是双周 */
  parity: WeekParity
  /** 「单周 · 第 12 周」；开学前为「尚未开学 · 按单周课表」 */
  label: string
  /** 相对锚点的第几周（锚点周 = 第 1 周） */
  number: number
  /** 本周周一 YYYY-MM-DD */
  monday: string
  /** 本学期开始日期（没设过时等于锚点周一） */
  semesterStart?: string
  /** 锚点周周一与奇偶：改它会让全校周次整体调换 */
  anchorMonday: string
  anchorParity: WeekParity
  rotation: { anchorMonday: string; anchorParity: WeekParity }
  parityLabels: Record<WeekParity, string>
}

export interface ScheduleResponse {
  segments: ScheduleSegment[]
  courses: ScheduleCourse[]
  /** 全部课程格（按班级 / 分组 + 单双周）；课表没有「全局」这一层 */
  entries: ScheduleCourseEntry[]
  /** 本周（含回退结果）实际生效的课程格，与客户端看到的一致 */
  weekEntries: ScheduleCourseEntry[]
  /** 另一套（不是本周那套）的课程格，控制台用来对照 */
  otherWeekEntries: ScheduleCourseEntry[]
  week: ScheduleWeek
  courseScope: {
    groupId: string
    groupName: string
    /** custom = 该班有课表；none = 未选班级 / 设备未分组 */
    mode: 'custom' | 'none'
    /** 本班单周 / 双周各填了多少格 */
    counts: Record<WeekParity, number>
  }
  current: ScheduleCurrent | null
  activeCourse: ScheduleActiveCourse | null
  nextChangeAt: string | null
  now: { time: string; weekday: number; weekdayLabel: string; date: string }
  timezone: string
  weekdays: string[]
  simulated: boolean
  defaults: { class: string; break: string }
  totalRules: { global: number; groups: number; courses: number }
}

export interface ScheduleCourse {
  id: string
  name: string
  tone: string
  sortOrder: number
  builtin: boolean
  createdAt: string
  updatedAt: string
  usedCount?: number
}

export interface ScheduleCourseEntry {
  /** 班级 / 分组 id（每个班一份课表） */
  groupId: string
  /** 这套格子属于单周还是双周 */
  weekParity: WeekParity
  weekday: number
  segmentId: string
  courseId: string
  updatedAt: string
}

export interface ScheduleActiveCourse {
  courseId: string
  courseName: string
  tone: string
  weekday: number
  segmentId: string
  segmentName: string
  /** 这节课来自单周还是双周课表 */
  weekParity?: WeekParity
}

export interface CourseToolState {
  courseId: string
  enabled: boolean | null
  effectiveEnabled: boolean
  updatedAt: string | null
  updatedBy: string
}

export interface CourseToolRow {
  toolId: string
  title: string
  subjectId: string
  glyph: string
  icon: string
  summary: string
  kind: ToolKind
  parentId: string | null
  baseEnabled: boolean
  baseReason: string
  states: Record<string, CourseToolState>
}

export interface CourseOverrideResponse {
  courseId: string | null
  courses: ScheduleCourse[]
  counts: Array<{ courseId: string; disabled: number }>
  activeCourse: ScheduleActiveCourse | null
  tools: CourseToolRow[]
  now: { time: string; weekday: number; weekdayLabel: string; date: string }
  simulated: boolean
  totalRules: number
}

export interface ScheduleToolCell {
  segmentId: string
  /** 分组规则：null 表示跟随 */
  groupEnabled: boolean | null
  /** 全局规则：null 表示该时段没有全局设置 */
  globalEnabled: boolean | null
  effectiveEnabled: boolean
  updatedAt: string | null
  updatedBy: string
}

export interface ScheduleToolRow {
  toolId: string
  title: string
  subjectId: string
  glyph: string
  icon: string
  summary: string
  kind: ToolKind
  parentId: string | null
  baseEnabled: boolean
  baseSource: 'global' | 'device' | 'group' | 'schedule'
  /** 分组 / 单设备手动开关已经生效：作息表不会再改变该工具 */
  baseLocked: boolean
  baseReason: string
  cells: Record<string, ScheduleToolCell>
}

export interface ScheduleOverridesResponse {
  scope: 'global' | 'group'
  group: { id: string; name: string; deviceCount: number } | null
  segments: ScheduleSegment[]
  current: ScheduleCurrent | null
  activeBlocked: number
  now: { time: string; weekday: number; weekdayLabel: string; date: string }
  nextChangeAt: string | null
  simulated: boolean
  ruleCount: number
  tools: ScheduleToolRow[]
}
