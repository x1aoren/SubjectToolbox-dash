/**
 * 作息表：课程段 / 课间段，以及按时间段的工具开关。
 *
 * 设计要点：
 *  - 时间按学校本地时区（Asia/Shanghai）的「当天第几分钟」保存，避免服务端时区漂移；
 *  - 一条作息段可以只作用于部分星期（days 为 ISO 星期 1–7）；
 *  - 分时段开关分「全局」与「分组」两层，保存即生效，不进入配置草稿、不需要发布修订；
 *  - 作息表只做「额外限制」：手动停用（全局 / 分组 / 单设备）仍然优先，
 *    手动启用则不会被作息表再次停用（见 config-domain.effectiveConfig）；
 *  - 客户端没有新增字段依赖：服务端在 /v1/config 里直接算出 enabled，
 *    并把当前时段边界时间混入覆盖指纹，客户端 30–60 秒轮询即可在换段时自动刷新。
 */
import { db, getSetting, nowIso, setSetting } from './db.js'
import { clampText, fail } from './http.js'
import { IS_PRODUCTION } from './env.js'

export const SCHEDULE_TIMEZONE = 'Asia/Shanghai'
const SHANGHAI_OFFSET = 8 * 3_600_000
const DAY_MS = 86_400_000
const MAX_SEGMENTS = 48

export const WEEKDAY_LABELS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']

export type SegmentKind = 'class' | 'break'

/** 默认课程：可直接改名，也可另行新增 / 删除。id 固定，避免重命名后课程表丢失。 */
export const DEFAULT_COURSES: Array<{ id: string; name: string; tone: string }> = [
  { id: 'course_chinese', name: '语文', tone: 'blue' },
  { id: 'course_math', name: '数学', tone: 'violet' },
  { id: 'course_english', name: '英语', tone: 'green' },
  { id: 'course_physics', name: '物理', tone: 'amber' },
  { id: 'course_chemistry', name: '化学', tone: 'red' },
  { id: 'course_elective', name: '走班', tone: 'neutral' },
  { id: 'course_politics', name: '政治', tone: 'red' },
  { id: 'course_geography', name: '地理', tone: 'green' },
  { id: 'course_biology', name: '生命', tone: 'green' },
  { id: 'course_pe', name: '体育', tone: 'amber' },
  { id: 'course_music', name: '音乐', tone: 'violet' },
  { id: 'course_psychology', name: '心理', tone: 'blue' },
  { id: 'course_art', name: '美术', tone: 'amber' },
  { id: 'course_weekly_test', name: '周测', tone: 'neutral' },
]

export interface ScheduleCourse {
  id: string
  name: string
  tone: string
  sortOrder: number
  builtin: boolean
  createdAt: string
  updatedAt: string
  /** 已被多少个「星期×课程段」使用 */
  usedCount?: number
}

export interface CourseEntry {
  /** 所属班级 / 分组（device_groups.id）；课表没有「全局」这一层 */
  groupId: string
  /** 这套课程格属于单周还是双周（学校的课表每周轮换） */
  weekParity: WeekParity
  weekday: number
  segmentId: string
  courseId: string
  updatedAt: string
}

/* ------------------------------------------------------------------ */
/* 单双周轮换                                                          */
/* ------------------------------------------------------------------ */

export type WeekParity = 'odd' | 'even'

export const WEEK_PARITY_LABELS: Record<WeekParity, string> = {
  odd: '单周',
  even: '双周',
}

/**
 * 周次锚点：某个月的周一是单周还是双周。
 *
 * 学校每周轮换课表，全校共用同一套周次计数（不分班级），所以只要记一个锚点，
 * 其余日期按「与锚点周一相差几个星期」推奇偶即可：
 * 偶数周沿用锚点的奇偶，奇数周取反。
 */
export interface WeekRotation {
  /** 锚点周的周一，YYYY-MM-DD（Asia/Shanghai） */
  anchorMonday: string
  /** 锚点那一周是单周还是双周 */
  anchorParity: WeekParity
}

export interface WeekInfo extends WeekRotation {
  /** 目标日期所在周的周一 */
  monday: string
  parity: WeekParity
  /** 相对锚点的第几周：锚点周 = 第 1 周（早于锚点时为 0 或负数） */
  number: number
  /** 「单周 · 第 12 周」 */
  label: string
}

const DEFAULT_WEEK_ANCHOR: WeekRotation = { anchorMonday: '2025-09-01', anchorParity: 'odd' }
const SETTING_WEEK_ANCHOR = 'schedule_week_anchor'
const SETTING_WEEK_ANCHOR_PARITY = 'schedule_week_anchor_parity'
/** 本学期开始日期（任意一天）；没填过时退回旧锚点，升级后周次不变 */
const SETTING_SEMESTER_START = 'schedule_semester_start'

export interface SemesterInfo {
  /** 本学期开始日期 YYYY-MM-DD（管理员填的那一天，可能不是周一） */
  startDate: string
  /** 第 1 周的周一 = 开学那天所在周的周一 */
  week1Monday: string
  /** 第 1 周是单周还是双周 */
  week1Parity: WeekParity
}

function isDateKey(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
}

function utcDayMs(dateKey: string): number {
  return Date.parse(`${dateKey}T00:00:00.000Z`)
}

/** 该日期（按日历日，与时区无关）所在周的周一。 */
export function mondayOf(dateKey: string): string {
  const ms = utcDayMs(dateKey)
  if (!Number.isFinite(ms)) return mondayOf(scheduleClock(Date.now()).dateKey)
  const dow = new Date(ms).getUTCDay() === 0 ? 7 : new Date(ms).getUTCDay()
  return new Date(ms - (dow - 1) * DAY_MS).toISOString().slice(0, 10)
}

function weeksBetween(fromMonday: string, toMonday: string): number {
  return Math.round((utcDayMs(toMonday) - utcDayMs(fromMonday)) / (7 * DAY_MS))
}

export function getWeekRotation(): WeekRotation {
  const semester = getSemester()
  return { anchorMonday: semester.week1Monday, anchorParity: semester.week1Parity }
}

/** 校历：开学日期 + 第 1 周的单双周，全校共用一套。 */
export function getSemester(): SemesterInfo {
  const semesterStart = getSetting(SETTING_SEMESTER_START, '')
  const anchorMonday = getSetting(SETTING_WEEK_ANCHOR, '')
  const anchorParity = getSetting(SETTING_WEEK_ANCHOR_PARITY, '')
  const startDate = isDateKey(semesterStart)
    ? semesterStart
    : isDateKey(anchorMonday)
      ? anchorMonday
      : DEFAULT_WEEK_ANCHOR.anchorMonday
  return {
    startDate,
    week1Monday: mondayOf(startDate),
    week1Parity: anchorParity === 'even' ? 'even' : 'odd',
  }
}

/**
 * 改校历。三件事互相独立，传哪个改哪个：
 *  - `startDate`：本学期开始日期，开学那天所在周算第 1 周；
 *  - `thisWeekParity`：直接指定「本周是单周还是双周」，反推出第 1 周的单双周，
 *    其余所有周跟着对齐（长期生效，不是只改这一周）。
 */
export function setSemester(input: {
  startDate?: string
  thisWeekParity?: WeekParity
}): SemesterInfo {
  const current = getSemester()
  const startDate = isDateKey(input.startDate) ? input.startDate : current.startDate
  let week1Parity = current.week1Parity
  if (input.thisWeekParity === 'odd' || input.thisWeekParity === 'even') {
    // 本周距第 1 周是偶数周 → 本周与第 1 周同单双周；奇数周 → 相反（开学前的周同样适用）
    const weeks = weeksBetween(mondayOf(startDate), mondayOf(scheduleClock(Date.now()).dateKey))
    const sameAsWeek1 = weeks % 2 === 0
    week1Parity = sameAsWeek1 ? input.thisWeekParity : otherParity(input.thisWeekParity)
  }
  setSetting(SETTING_SEMESTER_START, startDate)
  setSetting(SETTING_WEEK_ANCHOR, mondayOf(startDate))
  setSetting(SETTING_WEEK_ANCHOR_PARITY, week1Parity)
  return { startDate, week1Monday: mondayOf(startDate), week1Parity }
}

function otherParity(parity: WeekParity): WeekParity {
  return parity === 'odd' ? 'even' : 'odd'
}

export function setWeekRotation(input: {
  /** 任意一天即可，会归一到那一周的周一 */
  anchorDate?: string
  anchorParity: WeekParity
}): WeekRotation {
  const anchorDate = isDateKey(input.anchorDate) ? input.anchorDate : scheduleClock(Date.now()).dateKey
  const anchorMonday = mondayOf(anchorDate)
  // 旧接口：锚点日期就当作开学日期存，周次计数统一从它所在的那一周起算
  setSetting(SETTING_SEMESTER_START, anchorDate)
  setSetting(SETTING_WEEK_ANCHOR, anchorMonday)
  setSetting(SETTING_WEEK_ANCHOR_PARITY, input.anchorParity === 'even' ? 'even' : 'odd')
  return { anchorMonday, anchorParity: input.anchorParity === 'even' ? 'even' : 'odd' }
}

/** 某个日期属于单周还是双周（全校同一套计数）。 */
export function weekInfoAt(dateKey: string): WeekInfo {
  const rotation = getWeekRotation()
  const monday = mondayOf(dateKey)
  const weeks = weeksBetween(rotation.anchorMonday, monday)
  const parity: WeekParity =
    weeks % 2 === 0 ? rotation.anchorParity : rotation.anchorParity === 'odd' ? 'even' : 'odd'
  const number = weeks + 1
  return {
    ...rotation,
    monday,
    parity,
    number,
    // 开学日期之前的那几周不算教学周，但单双周照样按同一套推算，课表照常生效
    label:
      number >= 1
        ? `${WEEK_PARITY_LABELS[parity]} · 第 ${number} 周`
        : `尚未开学 · 按${WEEK_PARITY_LABELS[parity]}课表`,
  }
}

/**
 * 取出「某一周该用哪一套课程格」。
 *
 * 单 / 双周各自是一套完整的课表，但入门时老师往往只排一套：
 *  - 当前奇偶周有格子 → 用它；
 *  - 当前奇偶周一格都没有（例如双周还没排）→ 回退到另一套，等价于「每天同一张课表」；
 *  - 两套都空 → 空课表。
 * 部分填充时严格按当前那一套走，缺的格子显示「未安排」，由界面提示填充比例。
 */
export function resolveWeekEntries(entries: CourseEntry[], parity: WeekParity): CourseEntry[] {
  const primary = entries.filter((entry) => entry.weekParity === parity)
  if (primary.length > 0) return primary
  return entries.filter((entry) => entry.weekParity !== parity)
}

/** 统计某个班两套课表各填了多少格（控制台与客户端提示用）。 */
export function countEntriesByParity(entries: CourseEntry[]): Record<WeekParity, number> {
  const counts: Record<WeekParity, number> = { odd: 0, even: 0 }
  for (const entry of entries) counts[entry.weekParity] += 1
  return counts
}

export interface ActiveCourse {
  courseId: string
  courseName: string
  tone: string
  weekday: number
  segmentId: string
  segmentName: string
  /** 这节课来自单周还是双周的课表 */
  weekParity: WeekParity
}

export interface ScheduleSegment {
  id: string
  kind: SegmentKind
  name: string
  startMinute: number
  endMinute: number
  /** ISO 星期：1=周一 … 7=周日 */
  days: number[]
  reason: string
  enabled: boolean
  createdAt: string
  updatedAt: string
}

export interface ScheduleClock {
  ms: number
  /** ISO 星期：1=周一 … 7=周日 */
  weekday: number
  /** 当天第几分钟（0–1439） */
  minuteOfDay: number
  /** 本地日期 YYYY-MM-DD */
  dateKey: string
  /** 本地时间 HH:mm */
  time: string
}

export interface ActiveSegment {
  segmentId: string
  name: string
  kind: SegmentKind
  startMinute: number
  endMinute: number
  startAt: string
  endAt: string
  reason: string
}

export interface ScheduleRuleState {
  enabled: boolean
  updatedAt: string
  updatedBy: string
}

/** segmentId → toolId → rule */
export type ScheduleRuleIndex = Map<string, Map<string, ScheduleRuleState>>

export interface ScheduleContext {
  clock: ScheduleClock
  segments: ScheduleSegment[]
  courses: ScheduleCourse[]
  /** 本周（按当前单 / 双周）生效的课程格；未分组设备没有课表（空数组） */
  entries: CourseEntry[]
  /** 本班两套课表里属于「另一套」的课程格，控制台可以对照着排 */
  otherWeekEntries: CourseEntry[]
  /** 本周是单周还是双周 */
  week: WeekInfo
  /** custom = 按班级的课表；none = 设备未分组，没有课表 */
  courseMode: 'custom' | 'none'
  courseGroupId: string
  /** 与 config-domain.EffectiveSchedule.courseTable 对齐，直接透传给客户端 */
  courseTable: { groupId: string; mode: 'custom' | 'none'; weekParity?: WeekParity }
  active: ActiveSegment | null
  activeCourse: ActiveCourse | null
  globalRules: ScheduleRuleIndex
  groupRules: ScheduleRuleIndex
  /** 当前课程的工具规则：toolId → rule（只在 activeCourse 存在时有内容） */
  activeCourseRules: Map<string, ScheduleRuleState>
  nextChangeAt: string | null
}

export interface ScheduleFingerprint {
  activeSegmentId: string | null
  activeSegmentName: string | null
  activeSegmentKind: SegmentKind | null
  activeCourseId: string | null
  activeCourseName: string | null
  /** 当前这节课来自单周还是双周课表（跨周换表时指纹随之变化） */
  activeCourseWeekParity: WeekParity | null
  /** 当前时段开始时间；换段 / 下课时客户端靠它发现需要重拉配置 */
  segmentStartAt: string | null
  nextChangeAt: string | null
  ruleCount: number
  /** 没有分时段 / 课程规则时为 null，不参与客户端覆盖指纹 */
  updatedAt: string | null
}

/* ------------------------------------------------------------------ */
/* 时间换算                                                            */
/* ------------------------------------------------------------------ */

export function scheduleClock(ms: number): ScheduleClock {
  const local = new Date(ms + SHANGHAI_OFFSET)
  const weekday = local.getUTCDay() === 0 ? 7 : local.getUTCDay()
  const minuteOfDay = local.getUTCHours() * 60 + local.getUTCMinutes()
  const dateKey = local.toISOString().slice(0, 10)
  return {
    ms,
    weekday,
    minuteOfDay,
    dateKey,
    time: minuteLabel(minuteOfDay),
  }
}

export function minuteLabel(minute: number): string {
  const value = Math.max(0, Math.min(1440, Math.round(minute)))
  const hour = Math.floor(value / 60)
  const rest = value % 60
  return `${String(hour).padStart(2, '0')}:${String(rest).padStart(2, '0')}`
}

function dayStartMs(dateKey: string): number {
  const parsed = Date.parse(`${dateKey}T00:00:00.000+08:00`)
  return Number.isFinite(parsed) ? parsed : Date.now()
}

function minuteToIso(dateKey: string, minute: number): string {
  return new Date(dayStartMs(dateKey) + minute * 60_000).toISOString()
}

function weekdayLabel(weekday: number): string {
  return WEEKDAY_LABELS[Math.max(0, Math.min(6, weekday - 1))] ?? ''
}

/* ------------------------------------------------------------------ */
/* 存储读取                                                            */
/* ------------------------------------------------------------------ */

interface SegmentRow {
  id: string
  kind: string
  name: string
  start_minute: number
  end_minute: number
  days: string
  reason: string
  enabled: number
  created_at: string
  updated_at: string
}

function parseDays(value: unknown, fallback: number[] = [1, 2, 3, 4, 5]): number[] {
  let raw: unknown = value
  if (typeof value === 'string') {
    try {
      raw = JSON.parse(value)
    } catch {
      return fallback
    }
  }
  if (!Array.isArray(raw)) return fallback
  const days = Array.from(
    new Set(
      raw
        .map((item) => Number(item))
        .filter((item) => Number.isInteger(item) && item >= 1 && item <= 7),
    ),
  ).sort((a, b) => a - b)
  return days.length > 0 ? days : fallback
}

function segmentFromRow(row: SegmentRow): ScheduleSegment {
  return {
    id: row.id,
    kind: row.kind === 'break' ? 'break' : 'class',
    name: row.name,
    startMinute: Number(row.start_minute),
    endMinute: Number(row.end_minute),
    days: parseDays(row.days),
    reason: row.reason ?? '',
    enabled: row.enabled === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

export function listScheduleSegments(): ScheduleSegment[] {
  const rows = db()
    .prepare('SELECT * FROM schedule_segments ORDER BY start_minute ASC, end_minute ASC, name ASC')
    .all() as unknown as SegmentRow[]
  return rows.map(segmentFromRow)
}

export function getScheduleSegment(id: string): ScheduleSegment | null {
  const row = db().prepare('SELECT * FROM schedule_segments WHERE id = ?').get(id) as
    | SegmentRow
    | undefined
  return row ? segmentFromRow(row) : null
}

/* ------------------------------------------------------------------ */
/* 课程目录与课程表                                                    */
/* ------------------------------------------------------------------ */

interface CourseRow {
  id: string
  name: string
  tone: string
  sort_order: number
  builtin: number
  created_at: string
  updated_at: string
  used_count?: number
}

function courseFromRow(row: CourseRow): ScheduleCourse {
  return {
    id: row.id,
    name: row.name,
    tone: row.tone,
    sortOrder: Number(row.sort_order),
    builtin: row.builtin === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    usedCount: Number(row.used_count ?? 0),
  }
}

/** 空库时写入默认课程（14 门）；已有课程时不动，避免覆盖用户改名 / 删除。 */
export function ensureDefaultCourses(): number {
  const row = db().prepare('SELECT COUNT(*) AS n FROM schedule_courses').get() as { n: number }
  if (Number(row.n) > 0) return 0
  const at = nowIso()
  const insert = db().prepare(
    `INSERT INTO schedule_courses(id, name, tone, sort_order, builtin, created_at, updated_at)
     VALUES(?,?,?,?,1,?,?)`,
  )
  let added = 0
  DEFAULT_COURSES.forEach((course, index) => {
    insert.run(course.id, course.name, course.tone, (index + 1) * 10, at, at)
    added += 1
  })
  return added
}

export function listCourses(): ScheduleCourse[] {
  const rows = db()
    .prepare(
      `SELECT c.*, (
         SELECT COUNT(*) FROM (
           SELECT DISTINCT e.weekday, e.segment_id FROM schedule_course_entries e WHERE e.course_id = c.id
         )
       ) AS used_count
       FROM schedule_courses c ORDER BY c.sort_order ASC, c.id ASC`,
    )
    .all() as unknown as CourseRow[]
  return rows.map(courseFromRow)
}

export function getCourse(id: string): ScheduleCourse | null {
  const row = db().prepare('SELECT * FROM schedule_courses WHERE id = ?').get(id) as
    | CourseRow
    | undefined
  return row ? courseFromRow(row) : null
}

export function createCourse(input: Record<string, unknown>): ScheduleCourse {
  const name = clampText(input.name, 20)
  if (!name) fail(400, 'invalid_name', '课程名称不能为空')
  const exists = db()
    .prepare('SELECT id FROM schedule_courses WHERE name = ? COLLATE NOCASE')
    .get(name) as { id: string } | undefined
  if (exists) fail(409, 'duplicate_course', '已存在同名课程')
  const max = db()
    .prepare('SELECT COALESCE(MAX(sort_order), 0) AS n FROM schedule_courses')
    .get() as { n: number }
  const id = `crs_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`
  const tone = clampText(input.tone, 20) || 'neutral'
  const at = nowIso()
  db()
    .prepare(
      `INSERT INTO schedule_courses(id, name, tone, sort_order, builtin, created_at, updated_at)
       VALUES(?,?,?,?,0,?,?)`,
    )
    .run(id, name, tone, Number(max.n) + 10, at, at)
  return getCourse(id)!
}

export function updateCourse(id: string, input: Record<string, unknown>): ScheduleCourse {
  const existing = getCourse(id)
  if (!existing) fail(404, 'not_found', '课程不存在')
  const name = input.name === undefined ? existing.name : clampText(input.name, 20)
  if (!name) fail(400, 'invalid_name', '课程名称不能为空')
  if (name !== existing.name) {
    const duplicate = db()
      .prepare('SELECT id FROM schedule_courses WHERE name = ? COLLATE NOCASE AND id <> ?')
      .get(name, id) as { id: string } | undefined
    if (duplicate) fail(409, 'duplicate_course', '已存在同名课程')
  }
  const tone = input.tone === undefined ? existing.tone : clampText(input.tone, 20) || existing.tone
  db()
    .prepare('UPDATE schedule_courses SET name = ?, tone = ?, updated_at = ? WHERE id = ?')
    .run(name, tone, nowIso(), id)
  return getCourse(id)!
}

export function deleteCourse(id: string): {
  course: ScheduleCourse
  entries: number
  rules: number
} {
  const existing = getCourse(id)
  if (!existing) fail(404, 'not_found', '课程不存在')
  const entries = Number(
    db().prepare('DELETE FROM schedule_course_entries WHERE course_id = ?').run(id).changes ?? 0,
  )
  const rules = Number(
    db().prepare('DELETE FROM schedule_course_tool_rules WHERE course_id = ?').run(id).changes ?? 0,
  )
  db().prepare('DELETE FROM schedule_courses WHERE id = ?').run(id)
  return { course: existing, entries, rules }
}

/* ------------------------------------------------------------------ */
/* 分班课表                                                            */
/* ------------------------------------------------------------------ */

function parityOf(value: unknown): WeekParity {
  return value === 'even' ? 'even' : 'odd'
}

export function listCourseEntries(
  groupId?: string | null,
  parity?: WeekParity | null,
): CourseEntry[] {
  const where: string[] = []
  const params: Array<string | number> = []
  if (groupId !== undefined && groupId !== null) {
    where.push('group_id = ?')
    params.push(groupId)
  }
  if (parity) {
    where.push('week_parity = ?')
    params.push(parity)
  }
  const rows = db()
    .prepare(
      `SELECT group_id, week_parity, weekday, segment_id, course_id, updated_at
       FROM schedule_course_entries
       ${where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''}`,
    )
    .all(...params) as Array<{
    group_id: string
    week_parity: string
    weekday: number
    segment_id: string
    course_id: string
    updated_at: string
  }>
  return rows.map((row) => ({
    groupId: row.group_id ?? '',
    weekParity: parityOf(row.week_parity),
    weekday: Number(row.weekday),
    segmentId: row.segment_id,
    courseId: row.course_id,
    updatedAt: row.updated_at,
  }))
}

function assertCourseSlot(weekday: number, segmentId: string): ScheduleSegment {
  if (!Number.isInteger(weekday) || weekday < 1 || weekday > 7) {
    fail(400, 'invalid_weekday', '星期必须是 1–7（周一至周日）')
  }
  const segment = getScheduleSegment(segmentId)
  if (!segment) fail(404, 'not_found', '作息段不存在')
  if (segment.kind !== 'class') fail(400, 'not_class_segment', '只能给课程段填充课程，课间段不需要课程')
  if (!segment.days.includes(weekday)) {
    fail(400, 'day_not_applicable', `「${segment.name}」不适用于该星期`)
  }
  return segment
}

/**
 * 填一个课程格。课表一律挂在某个班 / 分组下（`group_id`），没有「全局课表」这一层：
 * 没选班级就不能填，未分组的设备也就没有课表。
 *
 * `weekParity` 指这套格子属于单周还是双周；不传时落到单周（第一套课表）。
 */
export function setCourseEntry(input: {
  groupId?: string
  weekParity?: WeekParity | string
  weekday: number
  segmentId: string
  courseId: string | null
}): CourseEntry | null {
  const groupId = (input.groupId ?? '').trim()
  if (!groupId) fail(400, 'missing_group', '请先选择班级，课表按班级 / 分组保存')
  const group = db()
    .prepare('SELECT id FROM device_groups WHERE id = ?')
    .get(groupId) as { id: string } | undefined
  if (!group) fail(404, 'not_found', '分组不存在')
  const weekParity = parityOf(input.weekParity)
  assertCourseSlot(input.weekday, input.segmentId)
  if (!input.courseId) {
    db()
      .prepare(
        `DELETE FROM schedule_course_entries
         WHERE group_id = ? AND week_parity = ? AND weekday = ? AND segment_id = ?`,
      )
      .run(groupId, weekParity, input.weekday, input.segmentId)
    return null
  }
  if (!getCourse(input.courseId)) fail(400, 'unknown_course', '课程不存在')
  const at = nowIso()
  db()
    .prepare(
      `INSERT INTO schedule_course_entries(group_id, week_parity, weekday, segment_id, course_id, updated_at)
       VALUES(?,?,?,?,?,?)
       ON CONFLICT(group_id, week_parity, weekday, segment_id) DO UPDATE SET
         course_id = excluded.course_id,
         updated_at = excluded.updated_at`,
    )
    .run(groupId, weekParity, input.weekday, input.segmentId, input.courseId, at)
  return {
    groupId,
    weekParity,
    weekday: input.weekday,
    segmentId: input.segmentId,
    courseId: input.courseId,
    updatedAt: at,
  }
}

/**
 * 清空某个班的课表：`weekParity` 省略表示单双周两套都清，
 * `weekday` 省略表示清整周。
 */
export function clearCourseEntries(
  groupId: string,
  weekday?: number,
  weekParity?: WeekParity | null,
): number {
  if (!groupId) fail(400, 'missing_group', '请先选择班级')
  const params: Array<string | number> = [groupId]
  let sql = 'DELETE FROM schedule_course_entries WHERE group_id = ?'
  if (weekParity) {
    sql += ' AND week_parity = ?'
    params.push(weekParity)
  }
  if (weekday !== undefined) {
    sql += ' AND weekday = ?'
    params.push(weekday)
  }
  return Number(db().prepare(sql).run(...params).changes ?? 0)
}

/** 把一个班的一张课表复制到另一个周次（常用于「以单周为模板生成双周」）。 */
export function copyCourseEntries(input: {
  groupId: string
  from: WeekParity
  to: WeekParity
  /** true = 覆盖目标周次已有内容（先清空）；false = 只补目标周次还空着的格子 */
  overwrite: boolean
}): { written: number; removed: number } {
  const groupId = (input.groupId ?? '').trim()
  if (!groupId) fail(400, 'missing_group', '请先选择班级')
  if (input.from === input.to) fail(400, 'same_parity', '源周次和目标周次不能相同')
  const source = listCourseEntries(groupId, input.from)
  const target = listCourseEntries(groupId, input.to)
  let removed = 0
  if (input.overwrite) removed = clearCourseEntries(groupId, undefined, input.to)
  const existing = new Set(target.map((entry) => `${entry.weekday}:${entry.segmentId}`))
  const at = nowIso()
  const insert = db().prepare(
    `INSERT INTO schedule_course_entries(group_id, week_parity, weekday, segment_id, course_id, updated_at)
     VALUES(?,?,?,?,?,?)
     ON CONFLICT(group_id, week_parity, weekday, segment_id) DO UPDATE SET
       course_id = excluded.course_id,
       updated_at = excluded.updated_at`,
  )
  let written = 0
  db().exec('BEGIN')
  try {
    for (const entry of source) {
      // 只补空：目标里已有的格子保留老师单独为这一周排的课
      if (!input.overwrite && existing.has(`${entry.weekday}:${entry.segmentId}`)) continue
      insert.run(groupId, input.to, entry.weekday, entry.segmentId, entry.courseId, at)
      written += 1
    }
    db().exec('COMMIT')
  } catch (error) {
    db().exec('ROLLBACK')
    throw error
  }
  return { written, removed }
}

/** 分组被删除时连带清掉它的课表。 */
export function deleteGroupCourseEntries(groupId: string): number {
  return Number(
    db()
      .prepare('DELETE FROM schedule_course_entries WHERE group_id = ?')
      .run(groupId).changes ?? 0,
  )
}

function activeCourseFor(
  segments: ScheduleSegment[],
  clock: ScheduleClock,
  entries: CourseEntry[],
  courses: ScheduleCourse[],
): ActiveCourse | null {
  const hit = activeSegmentAt(segments, clock)
  if (!hit || hit.segment.kind !== 'class') return null
  const entry = entries.find(
    (item) => item.weekday === clock.weekday && item.segmentId === hit.segment.id,
  )
  if (!entry) return null
  const course = courses.find((item) => item.id === entry.courseId)
  if (!course) return null
  return {
    courseId: course.id,
    courseName: course.name,
    tone: course.tone,
    weekday: clock.weekday,
    segmentId: hit.segment.id,
    segmentName: hit.segment.name,
    weekParity: entry.weekParity,
  }
}

/* ------------------------------------------------------------------ */
/* 课程级工具开关                                                      */
/* ------------------------------------------------------------------ */

export function loadCourseRules(courseId: string): Map<string, ScheduleRuleState> {
  const rows = db()
    .prepare(
      `SELECT tool_id, enabled, updated_at, updated_by_name FROM schedule_course_tool_rules WHERE course_id = ?`,
    )
    .all(courseId) as Array<{
    tool_id: string
    enabled: number
    updated_at: string
    updated_by_name: string
  }>
  const map = new Map<string, ScheduleRuleState>()
  for (const row of rows) {
    map.set(row.tool_id, {
      enabled: row.enabled === 1,
      updatedAt: row.updated_at,
      updatedBy: row.updated_by_name ?? '',
    })
  }
  return map
}

export function countCourseRules(courseId?: string): number {
  const row = courseId
    ? (db()
        .prepare('SELECT COUNT(*) AS n FROM schedule_course_tool_rules WHERE course_id = ?')
        .get(courseId) as { n: number })
    : (db().prepare('SELECT COUNT(*) AS n FROM schedule_course_tool_rules').get() as { n: number })
  return Number(row.n ?? 0)
}

export function setCourseRules(input: {
  courseId: string
  toolIds: string[]
  enabled: boolean | null
  userId: string
  userName: string
}): number {
  if (!getCourse(input.courseId)) fail(400, 'unknown_course', '课程不存在')
  const toolIds = Array.from(new Set(input.toolIds))
  if (toolIds.length === 0) fail(400, 'missing_tools', '请至少选择一个工具')
  if (toolIds.length > 80) fail(400, 'too_many_rules', '单次最多操作 80 个工具')
  const at = nowIso()
  const insert = db().prepare(
    `INSERT INTO schedule_course_tool_rules(course_id, tool_id, enabled, updated_by, updated_by_name, updated_at)
     VALUES(?,?,?,?,?,?)
     ON CONFLICT(course_id, tool_id) DO UPDATE SET
       enabled = excluded.enabled,
       updated_by = excluded.updated_by,
       updated_by_name = excluded.updated_by_name,
       updated_at = excluded.updated_at`,
  )
  const remove = db().prepare(
    'DELETE FROM schedule_course_tool_rules WHERE course_id = ? AND tool_id = ?',
  )
  let changed = 0
  db().exec('BEGIN')
  try {
    for (const toolId of toolIds) {
      if (input.enabled === null) {
        changed += Number(remove.run(input.courseId, toolId).changes ?? 0)
      } else {
        insert.run(
          input.courseId,
          toolId,
          input.enabled ? 1 : 0,
          input.userId,
          input.userName,
          at,
        )
        changed += 1
      }
    }
    db().exec('COMMIT')
  } catch (error) {
    db().exec('ROLLBACK')
    throw error
  }
  return changed
}

export function clearCourseRules(courseId: string): number {
  return Number(
    db().prepare('DELETE FROM schedule_course_tool_rules WHERE course_id = ?').run(courseId)
      .changes ?? 0,
  )
}


function loadRuleIndex(scope: 'global' | 'group', groupId: string): ScheduleRuleIndex {
  const rows = db()
    .prepare(
      `SELECT segment_id, tool_id, enabled, updated_at, updated_by_name
       FROM schedule_tool_rules WHERE scope = ? AND group_id = ?`,
    )
    .all(scope, groupId) as Array<{
    segment_id: string
    tool_id: string
    enabled: number
    updated_at: string
    updated_by_name: string
  }>
  const index: ScheduleRuleIndex = new Map()
  for (const row of rows) {
    let tools = index.get(row.segment_id)
    if (!tools) {
      tools = new Map()
      index.set(row.segment_id, tools)
    }
    tools.set(row.tool_id, {
      enabled: row.enabled === 1,
      updatedAt: row.updated_at,
      updatedBy: row.updated_by_name ?? '',
    })
  }
  return index
}

/* ------------------------------------------------------------------ */
/* 当前时段                                                            */
/* ------------------------------------------------------------------ */

/** 某天的启用作息段，按开始时间排序。 */
function segmentsOnDay(segments: ScheduleSegment[], weekday: number): ScheduleSegment[] {
  return segments.filter((segment) => segment.enabled && segment.days.includes(weekday))
}

export function activeSegmentAt(
  segments: ScheduleSegment[],
  clock: ScheduleClock,
): { segment: ScheduleSegment; startAt: string; endAt: string } | null {
  for (const segment of segmentsOnDay(segments, clock.weekday)) {
    if (segment.startMinute <= clock.minuteOfDay && clock.minuteOfDay < segment.endMinute) {
      return {
        segment,
        startAt: minuteToIso(clock.dateKey, segment.startMinute),
        endAt: minuteToIso(clock.dateKey, segment.endMinute),
      }
    }
  }
  return null
}

/** 当天已越过的最新边界（开始或结束）：换段 / 下课时覆盖指纹随之变化。 */
export function latestBoundaryAt(segments: ScheduleSegment[], clock: ScheduleClock): string | null {
  let latest: number | null = null
  for (const segment of segmentsOnDay(segments, clock.weekday)) {
    for (const boundary of [segment.startMinute, segment.endMinute]) {
      if (boundary <= clock.minuteOfDay && (latest === null || boundary > latest)) {
        latest = boundary
      }
    }
  }
  return latest === null ? null : minuteToIso(clock.dateKey, latest)
}

/** 下一次作息切换（今天剩余边界优先，否则明天及以后最早的一段开始）。 */
export function nextTransitionAt(
  segments: ScheduleSegment[],
  clock: ScheduleClock,
): string | null {
  let nextToday: number | null = null
  for (const segment of segmentsOnDay(segments, clock.weekday)) {
    for (const boundary of [segment.startMinute, segment.endMinute]) {
      if (boundary > clock.minuteOfDay && (nextToday === null || boundary < nextToday)) {
        nextToday = boundary
      }
    }
  }
  if (nextToday !== null) return minuteToIso(clock.dateKey, nextToday)
  for (let offset = 1; offset <= 7; offset += 1) {
    const weekday = ((clock.weekday - 1 + offset) % 7) + 1
    const daySegments = segmentsOnDay(segments, weekday)
    if (daySegments.length === 0) continue
    const first = daySegments[0]!
    return new Date(dayStartMs(clock.dateKey) + offset * DAY_MS + first.startMinute * 60_000).toISOString()
  }
  return null
}

export function loadScheduleContext(nowMs: number, groupId?: string | null): ScheduleContext {
  const segments = listScheduleSegments()
  const courses = listCourses()
  const clock = scheduleClock(nowMs)
  const week = weekInfoAt(clock.dateKey)
  const courseGroupId = groupId ?? ''
  const courseMode: 'custom' | 'none' = courseGroupId ? 'custom' : 'none'
  // 课表只按班级存：未分组设备没有任何课程格，服务端不会退回「全局课表」。
  // 单 / 双周两套里取本周那一套（另一套一格都没排时回退，等价于每天都同一张）。
  const allEntries = courseGroupId ? listCourseEntries(courseGroupId) : []
  const entries = resolveWeekEntries(allEntries, week.parity)
  const activeParity = entries[0]?.weekParity ?? week.parity
  const otherWeekEntries = allEntries.filter((entry) => entry.weekParity !== activeParity)
  const activeHit = activeSegmentAt(segments, clock)
  const active: ActiveSegment | null = activeHit
    ? {
        segmentId: activeHit.segment.id,
        name: activeHit.segment.name,
        kind: activeHit.segment.kind,
        startMinute: activeHit.segment.startMinute,
        endMinute: activeHit.segment.endMinute,
        startAt: activeHit.startAt,
        endAt: activeHit.endAt,
        reason: activeHit.segment.reason,
      }
    : null
  const activeCourse = activeCourseFor(segments, clock, entries, courses)
  return {
    clock,
    segments,
    courses,
    entries,
    otherWeekEntries,
    week,
    courseMode,
    courseGroupId,
    courseTable: { groupId: courseGroupId, mode: courseMode, weekParity: activeParity },
    active,
    activeCourse,
    globalRules: loadRuleIndex('global', ''),
    groupRules: groupId ? loadRuleIndex('group', groupId) : new Map(),
    activeCourseRules: activeCourse ? loadCourseRules(activeCourse.courseId) : new Map(),
    nextChangeAt: nextTransitionAt(segments, clock),
  }
}

/** 下发给客户端的时段摘要（不包含规则明细，旧客户端会忽略未知字段）。 */
export function schedulePublicPayload(context: ScheduleContext) {
  return {
    timezone: SCHEDULE_TIMEZONE,
    now: context.clock.time,
    weekday: context.clock.weekday,
    date: context.clock.dateKey,
    // 课表来源：分组独立课表 / 全局默认课表，便于控制台与客户端排查「这节课为什么不一样」
    courseTable: context.courseTable,
    // 本周是单周还是双周：客户端顶栏直接显示「单周 · 第 12 周」
    week: {
      parity: context.week.parity,
      label: context.week.label,
      number: context.week.number,
      monday: context.week.monday,
    },
    activeSegment: context.active
      ? {
          id: context.active.segmentId,
          name: context.active.name,
          kind: context.active.kind,
          startMinute: context.active.startMinute,
          endMinute: context.active.endMinute,
          startAt: context.active.startAt,
          endAt: context.active.endAt,
        }
      : null,
    activeCourse: context.activeCourse
      ? {
          id: context.activeCourse.courseId,
          name: context.activeCourse.courseName,
          tone: context.activeCourse.tone,
          weekday: context.activeCourse.weekday,
          segmentId: context.activeCourse.segmentId,
          segmentName: context.activeCourse.segmentName,
          weekParity: context.activeCourse.weekParity,
        }
      : null,
    nextChangeAt: context.nextChangeAt,
  }
}

/**
 * 客户端前台轮询用的作息指纹。
 *
 * 客户端只比较 `deviceOverrides.count` + `deviceOverrides.updatedAt`，所以这里把
 * 「当天已越过的最新作息边界」和「作息段 / 规则的最近修改时间」混进 updatedAt：
 * 换段、下课、管理员改规则都会让它变化，设备下一次 30–60 秒轮询就会重拉配置。
 * 没有任何分时段规则时返回 null，保持旧行为（不额外触发刷新）。
 */
export function scheduleFingerprint(nowMs: number, groupId?: string | null): ScheduleFingerprint {
  const segments = listScheduleSegments()
  const courses = listCourses()
  const clock = scheduleClock(nowMs)
  const week = weekInfoAt(clock.dateKey)
  // 单 / 双周决定用哪一套课程格：跨周（周一 00:00）时指纹必须变化，
  // 否则客户端会一直用上一周那张课表，直到有人改配置。
  const entries = groupId ? resolveWeekEntries(listCourseEntries(groupId), week.parity) : []
  const activeHit = activeSegmentAt(segments, clock)
  const activeCourse = activeCourseFor(segments, clock, entries, courses)
  const globalRows = db()
    .prepare("SELECT COUNT(*) AS n, MAX(updated_at) AS m FROM schedule_tool_rules WHERE scope = 'global'")
    .get() as { n: number; m: string | null }
  const groupRows = groupId
    ? (db()
        .prepare(
          "SELECT COUNT(*) AS n, MAX(updated_at) AS m FROM schedule_tool_rules WHERE scope = 'group' AND group_id = ?",
        )
        .get(groupId) as { n: number; m: string | null })
    : { n: 0, m: null }
  const courseRows = db()
    .prepare('SELECT COUNT(*) AS n, MAX(updated_at) AS m FROM schedule_course_tool_rules')
    .get() as { n: number; m: string | null }
  // 只统计本班的课程格：别的班改课表不应该惊动这台设备
  const entryRows = db()
    .prepare('SELECT MAX(updated_at) AS m FROM schedule_course_entries WHERE group_id = ?')
    .get(groupId ?? '') as { m: string | null }
  const courseMetaRows = db()
    .prepare('SELECT MAX(updated_at) AS m FROM schedule_courses')
    .get() as { m: string | null }
  const ruleCount =
    Number(globalRows.n ?? 0) + Number(groupRows.n ?? 0) + Number(courseRows.n ?? 0)
  const base = {
    activeSegmentId: activeHit?.segment.id ?? null,
    activeSegmentName: activeHit?.segment.name ?? null,
    activeSegmentKind: activeHit?.segment.kind ?? null,
    activeCourseId: activeCourse?.courseId ?? null,
    activeCourseName: activeCourse?.courseName ?? null,
    activeCourseWeekParity: activeCourse?.weekParity ?? null,
    segmentStartAt: activeHit?.startAt ?? null,
    nextChangeAt: nextTransitionAt(segments, clock),
  }
  if (ruleCount === 0) {
    return { ...base, ruleCount: 0, updatedAt: null }
  }
  const stamps: string[] = []
  // 本周的周一：跨周（单双周可能互换、课程格整套换掉）时指纹随之变化
  stamps.push(`${week.monday}T00:00:00.000+08:00`)
  const boundary = latestBoundaryAt(segments, clock)
  if (boundary) stamps.push(boundary)
  for (const segment of segments) stamps.push(segment.updatedAt)
  if (globalRows.m) stamps.push(globalRows.m)
  if (groupRows.m) stamps.push(groupRows.m)
  if (courseRows.m) stamps.push(courseRows.m)
  if (entryRows.m) stamps.push(entryRows.m)
  if (courseMetaRows.m) stamps.push(courseMetaRows.m)
  // 只取「不晚于当前时刻」的时间戳：真实环境里修改时间必然在过去，
  // 模拟时间（?at=）可能早于规则的真实修改时间，过滤后仍能按边界稳定推进。
  const past = stamps
    .map((stamp) => ({ stamp, at: Date.parse(stamp) }))
    .filter((item) => Number.isFinite(item.at) && item.at <= nowMs)
    .sort((left, right) => left.at - right.at)
  return {
    ...base,
    ruleCount,
    updatedAt: past.length > 0 ? past[past.length - 1]!.stamp : null,
  }
}

/* ------------------------------------------------------------------ */
/* 作息段增删改                                                        */
/* ------------------------------------------------------------------ */

function toMinute(value: unknown, boundary: 'start' | 'end'): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.trunc(value)
  if (typeof value !== 'string') return null
  const text = value.trim()
  if (!text) return null
  const match = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(text)
  if (!match) return null
  const hour = Number(match[1])
  const minute = Number(match[2])
  if (hour === 24 && minute === 0 && boundary === 'end') return 1440
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null
  return hour * 60 + minute
}

function overlapsDays(left: number[], right: number[]): boolean {
  return left.some((day) => right.includes(day))
}

export interface NormalizedSegment {
  kind: SegmentKind
  name: string
  startMinute: number
  endMinute: number
  days: number[]
  reason: string
  enabled: boolean
}

function buildSegment(
  input: Record<string, unknown>,
  existing: ScheduleSegment | null,
  segments: ScheduleSegment[],
): NormalizedSegment {
  const kindRaw = input.kind === undefined ? existing?.kind : String(input.kind)
  const kind: SegmentKind | null =
    kindRaw === 'break' ? 'break' : kindRaw === 'class' ? 'class' : null
  if (!kind) fail(400, 'invalid_kind', '时段类型必须是「课程段」或「课间段」')

  const startRaw =
    input.start !== undefined
      ? input.start
      : input.startMinute !== undefined
        ? input.startMinute
        : existing?.startMinute
  const endRaw =
    input.end !== undefined
      ? input.end
      : input.endMinute !== undefined
        ? input.endMinute
        : existing?.endMinute
  const startMinute = toMinute(startRaw, 'start')
  const endMinute = toMinute(endRaw, 'end')
  if (startMinute === null) fail(400, 'invalid_start', '开始时间格式应为 HH:mm（如 08:00）')
  if (endMinute === null) fail(400, 'invalid_end', '结束时间格式应为 HH:mm，可用 24:00 表示当天结束')
  if (endMinute <= startMinute) fail(400, 'invalid_range', '结束时间必须晚于开始时间')
  if (endMinute > 1440) fail(400, 'invalid_range', '结束时间不能超过 24:00')

  const days = input.days === undefined ? (existing?.days ?? [1, 2, 3, 4, 5]) : parseDays(input.days, [])
  if (days.length === 0) fail(400, 'invalid_days', '至少选择一个适用星期')

  let name = input.name === undefined ? (existing?.name ?? '') : clampText(input.name, 30)
  if (!name) {
    name =
      kind === 'class'
        ? `第${
            segments.filter((segment) => segment.kind === 'class' && segment.id !== existing?.id).length + 1
          }节`
        : '课间'
  }

  const reason = input.reason === undefined ? (existing?.reason ?? '') : clampText(input.reason, 120)
  const enabled = input.enabled === undefined ? (existing?.enabled ?? true) : Boolean(input.enabled)

  for (const other of segments) {
    if (other.id === existing?.id) continue
    if (!overlapsDays(days, other.days)) continue
    if (startMinute < other.endMinute && other.startMinute < endMinute) {
      fail(
        400,
        'segment_overlap',
        `与「${other.name}」（${minuteLabel(other.startMinute)}–${minuteLabel(other.endMinute)}）时间重叠`,
      )
    }
  }

  return { kind, name, startMinute, endMinute, days, reason, enabled }
}

export function createScheduleSegment(input: Record<string, unknown>): ScheduleSegment {
  const segments = listScheduleSegments()
  if (segments.length >= MAX_SEGMENTS) {
    fail(400, 'too_many_segments', `作息段最多 ${MAX_SEGMENTS} 条`)
  }
  const normalized = buildSegment(input, null, segments)
  const id = `seg_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
  const at = nowIso()
  db()
    .prepare(
      `INSERT INTO schedule_segments(id, kind, name, start_minute, end_minute, days, reason, enabled, created_at, updated_at)
       VALUES(?,?,?,?,?,?,?,?,?,?)`,
    )
    .run(
      id,
      normalized.kind,
      normalized.name,
      normalized.startMinute,
      normalized.endMinute,
      JSON.stringify(normalized.days),
      normalized.reason,
      normalized.enabled ? 1 : 0,
      at,
      at,
    )
  return getScheduleSegment(id)!
}

export function updateScheduleSegment(id: string, input: Record<string, unknown>): ScheduleSegment {
  const existing = getScheduleSegment(id)
  if (!existing) fail(404, 'not_found', '作息段不存在')
  const segments = listScheduleSegments()
  const normalized = buildSegment(input, existing, segments)
  db()
    .prepare(
      `UPDATE schedule_segments
       SET kind = ?, name = ?, start_minute = ?, end_minute = ?, days = ?, reason = ?, enabled = ?, updated_at = ?
       WHERE id = ?`,
    )
    .run(
      normalized.kind,
      normalized.name,
      normalized.startMinute,
      normalized.endMinute,
      JSON.stringify(normalized.days),
      normalized.reason,
      normalized.enabled ? 1 : 0,
      nowIso(),
      id,
    )
  // 改成课间段或缩小适用星期后，清掉不再合法的课程格，避免留下看不见的脏数据
  if (normalized.kind !== 'class') {
    db().prepare('DELETE FROM schedule_course_entries WHERE segment_id = ?').run(id)
  } else {
    db()
      .prepare(
        `DELETE FROM schedule_course_entries WHERE segment_id = ?
         AND weekday NOT IN (${normalized.days.map(() => '?').join(',')})`,
      )
      .run(id, ...normalized.days)
  }
  return getScheduleSegment(id)!
}

export function deleteScheduleSegment(id: string): {
  segment: ScheduleSegment
  rules: number
  entries: number
} {
  const existing = getScheduleSegment(id)
  if (!existing) fail(404, 'not_found', '作息段不存在')
  const rules = db()
    .prepare('DELETE FROM schedule_tool_rules WHERE segment_id = ?')
    .run(id).changes
  const entries = db()
    .prepare('DELETE FROM schedule_course_entries WHERE segment_id = ?')
    .run(id).changes
  db().prepare('DELETE FROM schedule_segments WHERE id = ?').run(id)
  return { segment: existing, rules: Number(rules ?? 0), entries: Number(entries ?? 0) }
}

/* ------------------------------------------------------------------ */
/* 分时段工具开关                                                      */
/* ------------------------------------------------------------------ */

export function countScheduleRules(scope: 'global' | 'group', groupId = ''): number {
  const row = db()
    .prepare('SELECT COUNT(*) AS n FROM schedule_tool_rules WHERE scope = ? AND group_id = ?')
    .get(scope, groupId) as { n: number }
  return Number(row.n ?? 0)
}

export function setScheduleRules(input: {
  scope: 'global' | 'group'
  groupId: string
  segmentIds: string[]
  toolIds: string[]
  enabled: boolean | null
  userId: string
  userName: string
}): number {
  const segmentIds = Array.from(new Set(input.segmentIds))
  const toolIds = Array.from(new Set(input.toolIds))
  if (segmentIds.length === 0) fail(400, 'missing_segments', '请至少选择一个时段')
  if (toolIds.length === 0) fail(400, 'missing_tools', '请至少选择一个工具')
  if (segmentIds.length > MAX_SEGMENTS || toolIds.length > 80) {
    fail(400, 'too_many_rules', '单次最多操作 80 个工具 × 48 个时段')
  }
  const known = new Set(listScheduleSegments().map((segment) => segment.id))
  for (const id of segmentIds) {
    if (!known.has(id)) fail(400, 'unknown_segment', `作息段不存在：${id}`)
  }
  const at = nowIso()
  const insert = db().prepare(
    `INSERT INTO schedule_tool_rules(scope, group_id, segment_id, tool_id, enabled, updated_by, updated_by_name, updated_at)
     VALUES(?,?,?,?,?,?,?,?)
     ON CONFLICT(scope, group_id, segment_id, tool_id) DO UPDATE SET
       enabled = excluded.enabled,
       updated_by = excluded.updated_by,
       updated_by_name = excluded.updated_by_name,
       updated_at = excluded.updated_at`,
  )
  const remove = db().prepare(
    'DELETE FROM schedule_tool_rules WHERE scope = ? AND group_id = ? AND segment_id = ? AND tool_id = ?',
  )
  let changed = 0
  db().exec('BEGIN')
  try {
    for (const segmentId of segmentIds) {
      for (const toolId of toolIds) {
        if (input.enabled === null) {
          changed += Number(remove.run(input.scope, input.groupId, segmentId, toolId).changes ?? 0)
        } else {
          insert.run(
            input.scope,
            input.groupId,
            segmentId,
            toolId,
            input.enabled ? 1 : 0,
            input.userId,
            input.userName,
            at,
          )
          changed += 1
        }
      }
    }
    db().exec('COMMIT')
  } catch (error) {
    db().exec('ROLLBACK')
    throw error
  }
  return changed
}

export function clearScheduleRules(scope: 'global' | 'group', groupId = ''): number {
  return Number(
    db()
      .prepare('DELETE FROM schedule_tool_rules WHERE scope = ? AND group_id = ?')
      .run(scope, groupId).changes ?? 0,
  )
}

export function deleteGroupScheduleRules(groupId: string): number {
  return Number(
    db().prepare("DELETE FROM schedule_tool_rules WHERE scope = 'group' AND group_id = ?").run(groupId)
      .changes ?? 0,
  )
}

/* ------------------------------------------------------------------ */
/* 测试 / 预览用模拟时间                                                 */
/* ------------------------------------------------------------------ */

/**
 * 解析 `?at=`：支持完整 ISO 时间，或 `HH:mm`（按今天、Asia/Shanghai 解释）。
 * 生产模式忽略该参数，避免通过接口伪造时钟绕过作息管控。
 */
export function resolveScheduleNow(value: unknown): { ms: number; simulated: boolean } {
  const fallback = Date.now()
  if (IS_PRODUCTION) return { ms: fallback, simulated: false }
  if (typeof value !== 'string') return { ms: fallback, simulated: false }
  const text = value.trim()
  if (!text) return { ms: fallback, simulated: false }
  if (/^\d{1,2}:\d{2}$/.test(text)) {
    const [hourText, minuteText] = text.split(':')
    const hour = Number(hourText)
    const minute = Number(minuteText)
    if (!Number.isInteger(hour) || !Number.isInteger(minute) || hour > 23 || minute > 59) {
      return { ms: fallback, simulated: false }
    }
    const clock = scheduleClock(fallback)
    return { ms: dayStartMs(clock.dateKey) + hour * 3_600_000 + minute * 60_000, simulated: true }
  }
  const parsed = Date.parse(text)
  if (!Number.isFinite(parsed)) return { ms: fallback, simulated: false }
  return { ms: parsed, simulated: true }
}

export function segmentJson(segment: ScheduleSegment) {
  return {
    ...segment,
    startLabel: minuteLabel(segment.startMinute),
    endLabel: minuteLabel(segment.endMinute),
    daysLabel: segment.days.map(weekdayLabel).join('、'),
  }
}
