/**
 * 作息表管理接口（控制台）。
 *
 * - 作息段：课程段 / 课间段，可自定义名称（课间段尤其常用）、适用星期与停用提示；
 * - 分时段工具开关：全局与分组两层，保存即生效，不进入配置草稿、不发布修订；
 * - 支持一次写入「某个时段 × 一批工具」或「某一类时段（全部课间 / 全部课程）× 全部工具」，
 *   后者由前端把 segmentIds 展开传入；
 * - `?at=HH:mm` / ISO 仅非生产环境可用，用于模拟不同时段的生效结果。
 */
import type { FastifyInstance } from 'fastify'
import { requirePermission } from '../auth.js'
import { db } from '../db.js'
import { audit, clampText, fail } from '../http.js'
import { TOOLS, TOOL_BY_ID } from '../catalog.js'
import {
  defaultToolConfig,
  effectiveConfig,
  parseStoredConfig,
  type RemoteConfig,
} from '../config-domain.js'
import { managedDiagramTools } from '../content-domain.js'
import { groupOverrideMap, isKnownToolId } from '../overrides.js'
import {
  WEEKDAY_LABELS,
  WEEK_PARITY_LABELS,
  clearCourseEntries,
  clearCourseRules,
  clearScheduleRules,
  copyCourseEntries,
  countCourseRules,
  countEntriesByParity,
  countScheduleRules,
  createCourse,
  createScheduleSegment,
  deleteCourse,
  deleteScheduleSegment,
  getCourse,
  getScheduleSegment,
  getWeekRotation,
  getSemester,
  setSemester,
  listCourseEntries,
  listCourses,
  loadScheduleContext,
  minuteLabel,
  resolveScheduleNow,
  scheduleClock,
  segmentJson,
  setCourseEntry,
  setCourseRules,
  setScheduleRules,
  setWeekRotation,
  updateCourse,
  updateScheduleSegment,
  weekInfoAt,
  type ScheduleContext,
  type WeekParity,
} from '../schedule-domain.js'

type Row = Record<string, unknown>
type Scope = 'global' | 'group'

function one<T = Row>(sql: string, ...params: Array<string | number | null>): T {
  return db().prepare(sql).get(...params) as T
}

function activeConfig(): RemoteConfig {
  const state = one<{ active_revision_id: number | null }>(
    'SELECT active_revision_id FROM config_state WHERE id = 1',
  )
  if (!state?.active_revision_id) {
    const draft = one<{ draft_json: string }>('SELECT draft_json FROM config_state WHERE id = 1')
    return parseStoredConfig(draft?.draft_json ?? '{}')
  }
  const row = one<{ json: string }>(
    'SELECT json FROM config_revisions WHERE id = ?',
    state.active_revision_id,
  )
  return parseStoredConfig(row?.json ?? '{}')
}

function groupRow(id: string): { id: string; name: string; devices: number } {
  const row = one<{ id: string; name: string; devices: number }>(
    `SELECT g.id, g.name, (SELECT COUNT(*) FROM devices d WHERE d.group_id = g.id) AS devices
     FROM device_groups g WHERE g.id = ?`,
    id,
  )
  if (!row) fail(404, 'not_found', '分组不存在')
  return row
}

function parseScope(query: Row): { scope: Scope; groupId: string } {
  const scope: Scope = query.scope === 'group' ? 'group' : 'global'
  const groupId = scope === 'group' ? clampText(query.groupId, 50) : ''
  if (scope === 'group' && !groupId) fail(400, 'missing_group', '请选择要设置的分组')
  return { scope, groupId }
}

function currentPayload(context: ScheduleContext) {
  if (!context.active) return null
  return {
    segmentId: context.active.segmentId,
    name: context.active.name,
    kind: context.active.kind,
    startMinute: context.active.startMinute,
    endMinute: context.active.endMinute,
    startLabel: minuteLabel(context.active.startMinute),
    endLabel: minuteLabel(context.active.endMinute),
    startAt: context.active.startAt,
    endAt: context.active.endAt,
    reason: context.active.reason,
  }
}

function activeCoursePayload(context: ScheduleContext) {
  if (!context.activeCourse) return null
  return {
    courseId: context.activeCourse.courseId,
    courseName: context.activeCourse.courseName,
    tone: context.activeCourse.tone,
    weekday: context.activeCourse.weekday,
    segmentId: context.activeCourse.segmentId,
    segmentName: context.activeCourse.segmentName,
  }
}

/* ------------------------------ 单双周 ------------------------------ */

function weekPayload(nowMs: number) {
  const week = weekInfoAt(scheduleClock(nowMs).dateKey)
  const rotation = getWeekRotation()
  return {
    ...week,
    /** 当前生效的锚点（改锚点后全校周次奇偶会整体调换） */
    rotation,
    /** 本学期开始日期（没设过时等于锚点周一） */
    semesterStart: getSemester().startDate,
    parityLabels: WEEK_PARITY_LABELS,
  }
}

function parityParam(value: unknown): WeekParity | null {
  return value === 'odd' || value === 'even' ? value : null
}

/** 作息段 / 课程 / 当前时段 + 规则规模；控制台「作息表」页用。 */
function schedulePayload(nowMs: number, simulated: boolean, courseGroupId = '') {
  const context = loadScheduleContext(nowMs, courseGroupId || null)
  const counts = new Map<string, { global: number; group: number }>()
  const rows = db()
    .prepare(
      `SELECT segment_id, scope, COUNT(*) AS n FROM schedule_tool_rules
       GROUP BY segment_id, scope`,
    )
    .all() as Array<{ segment_id: string; scope: string; n: number }>
  for (const row of rows) {
    const entry = counts.get(row.segment_id) ?? { global: 0, group: 0 }
    if (row.scope === 'group') entry.group += Number(row.n ?? 0)
    else entry.global += Number(row.n ?? 0)
    counts.set(row.segment_id, entry)
  }
  const segments = context.segments.map((segment) => ({
    ...segmentJson(segment),
    ruleCounts: counts.get(segment.id) ?? { global: 0, group: 0 },
  }))
  const group = courseGroupId ? groupRow(courseGroupId) : null
  return {
    segments,
    courses: context.courses,
    /** 全部课程格（按班级 / 分组 + 单双周），控制台据此切换查看与编辑某一个班 */
    entries: listCourseEntries(),
    /** 本周（含回退结果）生效的课程格，与客户端看到的一致 */
    weekEntries: context.entries,
    otherWeekEntries: context.otherWeekEntries,
    week: weekPayload(nowMs),
    courseScope: {
      groupId: courseGroupId,
      groupName: group?.name ?? '',
      mode: context.courseMode,
      /** 本班每一套课表填了多少格；控制台用来提示「双周还没排」 */
      counts: courseGroupId
        ? countEntriesByParity(listCourseEntries(courseGroupId))
        : { odd: 0, even: 0 },
    },
    current: currentPayload(context),
    activeCourse: activeCoursePayload(context),
    nextChangeAt: context.nextChangeAt,
    now: {
      time: context.clock.time,
      weekday: context.clock.weekday,
      weekdayLabel: WEEKDAY_LABELS[context.clock.weekday - 1] ?? '',
      date: context.clock.dateKey,
    },
    timezone: 'Asia/Shanghai',
    weekdays: WEEKDAY_LABELS,
    simulated,
    defaults: {
      class: `第${
        context.segments.filter((segment) => segment.kind === 'class').length + 1
      }节`,
      break: '课间',
    },
    totalRules: {
      global: countScheduleRules('global'),
      groups: Number(
        (
          db()
            .prepare("SELECT COUNT(*) AS n FROM schedule_tool_rules WHERE scope = 'group'")
            .get() as { n: number }
        ).n ?? 0,
      ),
      courses: countCourseRules(),
    },
  }
}

/**
 * 分时段开关矩阵：每个工具 × 每个时段。
 * 每个格子同时给出分组规则、全局规则与最终是否可用，控制台可以显示「跟随 / 分组停用 / 分组启用」。
 */
function overridesPayload(input: {
  scope: Scope
  groupId: string
  nowMs: number
  simulated: boolean
}) {
  const { scope, groupId, nowMs } = input
  const group = scope === 'group' ? groupRow(groupId) : null
  const context = loadScheduleContext(nowMs, groupId || null)
  const config = activeConfig()
  const version = config.release.latestVersion || '1.1.0'
  const base = effectiveConfig(
    config,
    {
      version,
      channel: 'stable',
      sn: scope === 'group' ? `group:${groupId}` : 'schedule:global',
    },
    undefined,
    { version: 0, notes: '' },
    scope === 'group' ? groupOverrideMap(groupId) : undefined,
  )

  const catalog = [...TOOLS, ...managedDiagramTools()]
  const tools = catalog.map((tool) => {
    const baseState = base.tools[tool.id] ?? defaultToolConfig(tool.id)
    // 分组手动开关（分组覆盖）优先于作息表：这类工具不再套用时段规则
    const manualLocked = baseState.source === 'group' || baseState.source === 'device'
    const cells: Record<
      string,
      {
        segmentId: string
        groupEnabled: boolean | null
        globalEnabled: boolean | null
        effectiveEnabled: boolean
        updatedAt: string | null
        updatedBy: string
      }
    > = {}
    for (const segment of context.segments) {
      const groupRule = context.groupRules.get(segment.id)?.get(tool.id)
      const globalRule = context.globalRules.get(segment.id)?.get(tool.id)
      const rule = groupRule ?? globalRule
      cells[segment.id] = {
        segmentId: segment.id,
        groupEnabled: groupRule ? groupRule.enabled : null,
        globalEnabled: globalRule ? globalRule.enabled : null,
        effectiveEnabled: baseState.enabled && (manualLocked || !rule || rule.enabled),
        updatedAt: rule?.updatedAt ?? null,
        updatedBy: rule?.updatedBy ?? '',
      }
    }
    return {
      toolId: tool.id,
      title: tool.title,
      subjectId: tool.subjectId,
      glyph: tool.glyph,
      icon: tool.icon,
      summary: tool.summary,
      kind: tool.kind ?? 'tool',
      parentId: tool.parentId ?? null,
      baseEnabled: baseState.enabled,
      baseSource: baseState.source,
      baseLocked: manualLocked,
      baseReason: baseState.enabled ? '' : baseState.disabledReason ?? '',
      cells,
    }
  })

  const activeSegmentId = context.active?.segmentId ?? null
  const activeBlocked = activeSegmentId
    ? tools.filter(
        (tool) => tool.baseEnabled && tool.cells[activeSegmentId]?.effectiveEnabled === false,
      ).length
    : 0

  return {
    scope,
    group: group
      ? { id: group.id, name: group.name, deviceCount: group.devices }
      : null,
    segments: context.segments.map(segmentJson),
    current: currentPayload(context),
    activeBlocked,
    now: {
      time: context.clock.time,
      weekday: context.clock.weekday,
      weekdayLabel: WEEKDAY_LABELS[context.clock.weekday - 1] ?? '',
      date: context.clock.dateKey,
    },
    nextChangeAt: context.nextChangeAt,
    simulated: input.simulated,
    ruleCount: countScheduleRules(scope, groupId),
    tools,
  }
}

/**
 * 课程级工具开关：选中一门课程，逐工具设置「默认 / 课程停用 / 课程允许」。
 * 课程规则只在当前课程命中时生效；它比全局时段更具体，但低于分组时段与手动开关。
 */
function courseOverridesPayload(input: {
  courseId: string
  groupId?: string
  nowMs: number
  simulated: boolean
}) {
  const courses = listCourses()
  if (input.courseId && !courses.some((course) => course.id === input.courseId)) {
    fail(404, 'not_found', '课程不存在')
  }
  const selected = courses.find((course) => course.id === input.courseId) ?? courses[0] ?? null
  const context = loadScheduleContext(input.nowMs, input.groupId || null)
  const config = activeConfig()
  const version = config.release.latestVersion || '1.1.0'
  const base = effectiveConfig(
    config,
    { version, channel: 'stable', sn: 'schedule:course' },
    undefined,
    { version: 0, notes: '' },
  )

  const ruleRows = db()
    .prepare(
      `SELECT course_id, tool_id, enabled, updated_at, updated_by_name FROM schedule_course_tool_rules`,
    )
    .all() as Array<{
    course_id: string
    tool_id: string
    enabled: number
    updated_at: string
    updated_by_name: string
  }>
  const rules = new Map<string, Map<string, { enabled: boolean; updatedAt: string; updatedBy: string }>>()
  for (const row of ruleRows) {
    let perCourse = rules.get(row.course_id)
    if (!perCourse) {
      perCourse = new Map()
      rules.set(row.course_id, perCourse)
    }
    perCourse.set(row.tool_id, {
      enabled: row.enabled === 1,
      updatedAt: row.updated_at,
      updatedBy: row.updated_by_name ?? '',
    })
  }

  const catalog = [...TOOLS, ...managedDiagramTools()]
  const tools = catalog.map((tool) => {
    const baseState = base.tools[tool.id] ?? defaultToolConfig(tool.id)
    const states: Record<
      string,
      {
        courseId: string
        enabled: boolean | null
        effectiveEnabled: boolean
        updatedAt: string | null
        updatedBy: string
      }
    > = {}
    for (const course of courses) {
      const rule = rules.get(course.id)?.get(tool.id)
      states[course.id] = {
        courseId: course.id,
        enabled: rule ? rule.enabled : null,
        effectiveEnabled: baseState.enabled && (rule ? rule.enabled : true),
        updatedAt: rule?.updatedAt ?? null,
        updatedBy: rule?.updatedBy ?? '',
      }
    }
    return {
      toolId: tool.id,
      title: tool.title,
      subjectId: tool.subjectId,
      glyph: tool.glyph,
      icon: tool.icon,
      summary: tool.summary,
      kind: tool.kind ?? 'tool',
      parentId: tool.parentId ?? null,
      baseEnabled: baseState.enabled,
      baseReason: baseState.enabled ? '' : baseState.disabledReason ?? '',
      states,
    }
  })

  const counts = courses.map((course) => ({
    courseId: course.id,
    disabled: Array.from(rules.get(course.id)?.values() ?? []).filter((rule) => !rule.enabled)
      .length,
  }))

  const active = context.activeCourse
  return {
    courseId: selected?.id ?? null,
    courses,
    counts,
    activeCourse: activeCoursePayload(context),
    tools,
    now: {
      time: context.clock.time,
      weekday: context.clock.weekday,
      weekdayLabel: WEEKDAY_LABELS[context.clock.weekday - 1] ?? '',
      date: context.clock.dateKey,
    },
    simulated: input.simulated,
    totalRules: countCourseRules(),
  }
}

export async function scheduleRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/schedule', async (request) => {
    requirePermission(request, 'config.view')
    const query = request.query as Row
    const { ms, simulated } = resolveScheduleNow(query.at)
    // groupId：按某个班 / 分组视角看当前时段与当前课程（不填则看全局默认课表）
    const courseGroupId = clampText(query.groupId, 50)
    if (courseGroupId) groupRow(courseGroupId)
    return schedulePayload(ms, simulated, courseGroupId)
  })

  app.post('/api/schedule/segments', async (request) => {
    const user = requirePermission(request, 'schedule.manage')
    const body = (request.body ?? {}) as Row
    const segment = createScheduleSegment(body)
    audit(
      request,
      user,
      'schedule.segment.create',
      'schedule_segment',
      segment.id,
      segment.name,
      `${segment.kind === 'class' ? '新增课程段' : '新增课间段'}「${segment.name}」` +
        `（${minuteLabel(segment.startMinute)}–${minuteLabel(segment.endMinute)}，` +
        `周${segment.days.join('/')}）`,
    )
    return { segment: segmentJson(segment) }
  })

  app.patch('/api/schedule/segments/:id', async (request) => {
    const user = requirePermission(request, 'schedule.manage')
    const id = String((request.params as Row).id ?? '')
    const body = (request.body ?? {}) as Row
    const segment = updateScheduleSegment(id, body)
    audit(
      request,
      user,
      'schedule.segment.update',
      'schedule_segment',
      segment.id,
      segment.name,
      `调整作息段「${segment.name}」为 ${minuteLabel(segment.startMinute)}–${minuteLabel(
        segment.endMinute,
      )}（周${segment.days.join('/')}）`,
    )
    return { segment: segmentJson(segment) }
  })

  app.delete('/api/schedule/segments/:id', async (request) => {
    const user = requirePermission(request, 'schedule.manage')
    const id = String((request.params as Row).id ?? '')
    const { segment, rules } = deleteScheduleSegment(id)
    audit(
      request,
      user,
      'schedule.segment.delete',
      'schedule_segment',
      segment.id,
      segment.name,
      `删除作息段「${segment.name}」，同时清掉 ${rules} 条分时段开关`,
    )
    return { ok: true, removedRules: rules }
  })

  app.get('/api/schedule/overrides', async (request) => {
    requirePermission(request, 'config.view')
    const query = request.query as Row
    const { scope, groupId } = parseScope(query)
    const { ms, simulated } = resolveScheduleNow(query.at)
    return overridesPayload({ scope, groupId, nowMs: ms, simulated })
  })

  app.put('/api/schedule/overrides', async (request) => {
    const user = requirePermission(request, 'schedule.manage')
    const query = request.query as Row
    const body = (request.body ?? {}) as Row
    const { scope, groupId } = parseScope({ ...query, ...body })
    if (scope === 'group') groupRow(groupId)

    const segmentIds = Array.isArray(body.segmentIds)
      ? body.segmentIds.filter((item): item is string => typeof item === 'string')
      : []
    const toolIds = Array.isArray(body.toolIds)
      ? body.toolIds.filter((item): item is string => typeof item === 'string')
      : []
    for (const toolId of toolIds) {
      if (!isKnownToolId(toolId)) fail(400, 'unknown_tool', `未知工具：${toolId}`)
    }
    const enabled =
      body.enabled === null || body.enabled === undefined ? null : Boolean(body.enabled)
    const changed = setScheduleRules({
      scope,
      groupId,
      segmentIds,
      toolIds,
      enabled,
      userId: user.id,
      userName: user.displayName,
    })
    const segmentNames = db()
      .prepare(
        `SELECT name FROM schedule_segments WHERE id IN (${segmentIds.map(() => '?').join(',') || "''"})`,
      )
      .all(...segmentIds) as Array<{ name: string }>
    const toolNames = toolIds.map((id) => TOOL_BY_ID.get(id)?.title ?? id)
    const segmentText =
      segmentNames.length === 1 ? `「${segmentNames[0]!.name}」` : `${segmentNames.length} 个时段`
    const toolText = toolNames.length === 1 ? toolNames[0] : `${toolNames.length} 个工具`
    audit(
      request,
      user,
      'schedule.rule',
      'schedule_segment',
      segmentIds.length === 1 ? segmentIds[0]! : null,
      scope === 'group' ? `分组 · ${groupId}` : '全局作息表',
      enabled === null
        ? `恢复 ${segmentText} 的 ${toolText} 为默认可用`
        : enabled
          ? `在 ${segmentText} 允许使用 ${toolText}（${changed} 项）`
          : `在 ${segmentText} 停用 ${toolText}（${changed} 项）`,
    )
    const { ms, simulated } = resolveScheduleNow(query.at)
    return overridesPayload({ scope, groupId, nowMs: ms, simulated })
  })

  app.delete('/api/schedule/overrides', async (request) => {
    const user = requirePermission(request, 'schedule.manage')
    const query = request.query as Row
    const { scope, groupId } = parseScope(query)
    if (scope === 'group') groupRow(groupId)
    const removed = clearScheduleRules(scope, groupId)
    audit(
      request,
      user,
      'schedule.rule',
      'device_group',
      scope === 'group' ? groupId : null,
      scope === 'group' ? `分组 · ${groupId}` : '全局作息表',
      `清空${scope === 'group' ? '分组' : '全局'}分时段工具开关（${removed} 项）`,
    )
    const { ms, simulated } = resolveScheduleNow(query.at)
    return overridesPayload({ scope, groupId, nowMs: ms, simulated })
  })

  /* ------------------------------ 课程表 ------------------------------ */

  app.get('/api/schedule/courses', async (request) => {
    requirePermission(request, 'config.view')
    return { courses: listCourses(), entries: listCourseEntries() }
  })

  app.post('/api/schedule/courses', async (request) => {
    const user = requirePermission(request, 'schedule.manage')
    const body = (request.body ?? {}) as Row
    const course = createCourse(body)
    audit(
      request,
      user,
      'schedule.course.create',
      'schedule_course',
      course.id,
      course.name,
      `新增课程「${course.name}」`,
    )
    return { course }
  })

  app.patch('/api/schedule/courses/:id', async (request) => {
    const user = requirePermission(request, 'schedule.manage')
    const id = String((request.params as Row).id ?? '')
    const body = (request.body ?? {}) as Row
    const before = getCourse(id)
    const course = updateCourse(id, body)
    audit(
      request,
      user,
      'schedule.course.update',
      'schedule_course',
      course.id,
      course.name,
      before && before.name !== course.name
        ? `课程「${before.name}」改名为「${course.name}」`
        : `更新课程「${course.name}」`,
    )
    return { course }
  })

  app.delete('/api/schedule/courses/:id', async (request) => {
    const user = requirePermission(request, 'schedule.manage')
    const id = String((request.params as Row).id ?? '')
    const query = request.query as Row
    if (String(query.confirm ?? '') !== '1') {
      fail(400, 'confirm_required', '删除课程需要二次确认')
    }
    const { course, entries, rules } = deleteCourse(id)
    audit(
      request,
      user,
      'schedule.course.delete',
      'schedule_course',
      course.id,
      course.name,
      `删除课程「${course.name}」，同时清掉 ${entries} 个课程表格子与 ${rules} 条课程开关`,
    )
    return { ok: true, removedEntries: entries, removedRules: rules }
  })

  app.put('/api/schedule/entries', async (request) => {
    const user = requirePermission(request, 'schedule.manage')
    const body = (request.body ?? {}) as Row
    const groupId = clampText(body.groupId, 50)
    const group = groupId ? groupRow(groupId) : null
    const weekParity: WeekParity = parityParam(body.weekParity) ?? 'odd'
    const weekday = Number(body.weekday)
    const segmentId = clampText(body.segmentId, 60)
    const courseId = body.courseId ? clampText(body.courseId, 60) : null
    const entry = setCourseEntry({ groupId, weekParity, weekday, segmentId, courseId })
    const segment = getScheduleSegment(segmentId)
    const course = courseId ? getCourse(courseId) : null
    const scopeLabel = `${group ? `「${group.name}」` : ''}${WEEK_PARITY_LABELS[weekParity]}课表`
    audit(
      request,
      user,
      'schedule.entry',
      group ? 'device_group' : 'schedule_segment',
      group ? groupId : segmentId,
      group ? group.name : segment?.name ?? segmentId,
      entry
        ? `${scopeLabel} 周${weekday} ${segment?.name ?? segmentId} 填入「${course?.name ?? courseId}」`
        : `${scopeLabel} 清空周${weekday} ${segment?.name ?? segmentId} 的课程`,
    )
    return {
      entry,
      entries: listCourseEntries(),
      counts: groupId ? countEntriesByParity(listCourseEntries(groupId)) : { odd: 0, even: 0 },
    }
  })

  app.delete('/api/schedule/entries', async (request) => {
    const user = requirePermission(request, 'schedule.manage')
    const query = request.query as Row
    if (String(query.confirm ?? '') !== '1') {
      fail(400, 'confirm_required', '清空课表需要二次确认')
    }
    const groupId = clampText(query.groupId, 50)
    const group = groupId ? groupRow(groupId) : null
    // 不传 weekParity 表示单双周两套一起清（「清空本班课表」的语义）
    const weekParity = parityParam(query.weekParity)
    const weekdayRaw = Number(query.weekday)
    const weekday =
      Number.isInteger(weekdayRaw) && weekdayRaw >= 1 && weekdayRaw <= 7 ? weekdayRaw : undefined
    const removed = clearCourseEntries(groupId, weekday, weekParity)
    const parityLabel = weekParity ? WEEK_PARITY_LABELS[weekParity] : '单双周'
    const scopeLabel = `${group ? `「${group.name}」` : ''}${parityLabel}课表`
    audit(
      request,
      user,
      'schedule.entry',
      group ? 'device_group' : 'schedule_segment',
      group ? groupId : null,
      group ? group.name : weekday ? `周${weekday}课程表` : '整周课程表',
      `清空${scopeLabel}${weekday ? ` 周${weekday}` : '整周'}（${removed} 个格子）`,
    )
    return {
      ok: true,
      removed,
      entries: listCourseEntries(),
      counts: groupId ? countEntriesByParity(listCourseEntries(groupId)) : { odd: 0, even: 0 },
    }
  })

  /**
   * 把一套课表复制到另一个周次：老师常常是「单周排好 → 复制成双周 → 再改几格」，
   * overwrite=false 只补目标里还空着的格子，已经被单独排过的格子不会被覆盖。
   */
  app.post('/api/schedule/entries/copy-week', async (request) => {
    const user = requirePermission(request, 'schedule.manage')
    const body = (request.body ?? {}) as Row
    const groupId = clampText(body.groupId, 50)
    if (!groupId) fail(400, 'missing_group', '请先选择班级')
    const group = groupRow(groupId)
    const from = parityParam(body.from)
    const to = parityParam(body.to)
    if (!from || !to) fail(400, 'invalid_parity', '来源与目标必须是单周或双周')
    const overwrite = Boolean(body.overwrite)
    const { written, removed } = copyCourseEntries({ groupId, from, to, overwrite })
    audit(
      request,
      user,
      'schedule.entry',
      'device_group',
      groupId,
      group.name,
      `把「${group.name}」的${WEEK_PARITY_LABELS[from]}课表复制到${WEEK_PARITY_LABELS[to]}` +
        `（${written} 格${overwrite ? `，先清掉 ${removed} 格` : '，只补空格'}）`,
    )
    return {
      ok: true,
      written,
      removed,
      entries: listCourseEntries(),
      counts: countEntriesByParity(listCourseEntries(groupId)),
    }
  })

  /* ---------------------------- 单双周锚点 ---------------------------- */

  app.get('/api/schedule/week', async (request) => {
    requirePermission(request, 'config.view')
    const query = request.query as Row
    const { ms, simulated } = resolveScheduleNow(query.at)
    return { week: weekPayload(ms), simulated, now: scheduleClock(ms).dateKey }
  })

  /**
   * 设定周次锚点：指出某一周的周一是单周还是双周，全校按此推算。
   * 只保存日期 + 奇偶，不改动任何课程格。
   */
  app.put('/api/schedule/week', async (request) => {
    const user = requirePermission(request, 'schedule.manage')
    const body = (request.body ?? {}) as Row
    const anchorParity = parityParam(body.anchorParity)
    if (!anchorParity) fail(400, 'invalid_parity', '锚点周必须是单周或双周')
    const anchorDate = clampText(body.anchorDate, 10)
    const before = getWeekRotation()
    const rotation = setWeekRotation({ anchorDate: anchorDate || undefined, anchorParity })
    audit(
      request,
      user,
      'schedule.week',
      'settings',
      'schedule_week_anchor',
      '单双周锚点',
      `把 ${rotation.anchorMonday} 起的这一周设为${WEEK_PARITY_LABELS[rotation.anchorParity]}` +
        `（原为 ${before.anchorMonday} 起是${WEEK_PARITY_LABELS[before.anchorParity]}）`,
    )
    const { ms, simulated } = resolveScheduleNow(body.at)
    return { week: weekPayload(ms), simulated }
  })

  /* ----------------------------- 校历 ----------------------------- */

  app.get('/api/schedule/semester', async (request) => {
    requirePermission(request, 'config.view')
    return { semester: getSemester(), week: weekPayload(Date.now()) }
  })

  /**
   * 改校历：`startDate` = 本学期开始日期（开学那天所在周算第 1 周）；
   * `thisWeekParity` = 直接指定本周是单周还是双周，系统反推第 1 周的单双周。
   * 只改周次计数，不动任何课程格。
   */
  app.put('/api/schedule/semester', async (request) => {
    const user = requirePermission(request, 'schedule.manage')
    const body = (request.body ?? {}) as Row
    const startDate = clampText(body.startDate, 10)
    const thisWeekParity = parityParam(body.thisWeekParity)
    if (!startDate && !thisWeekParity) {
      fail(400, 'empty_semester', '请提供本学期开始日期或本周的单双周')
    }
    if (startDate && !/^\d{4}-\d{2}-\d{2}$/.test(startDate)) {
      fail(400, 'invalid_date', '开学日期格式应为 YYYY-MM-DD')
    }
    const before = getSemester()
    const semester = setSemester({
      startDate: startDate || undefined,
      thisWeekParity: thisWeekParity ?? undefined,
    })
    const changes: string[] = []
    if (before.startDate !== semester.startDate) {
      changes.push(`开学日期 ${before.startDate} → ${semester.startDate}`)
    }
    if (before.week1Parity !== semester.week1Parity) {
      changes.push(`第 1 周 ${WEEK_PARITY_LABELS[before.week1Parity]} → ${WEEK_PARITY_LABELS[semester.week1Parity]}`)
    }
    audit(
      request,
      user,
      'schedule.semester',
      'settings',
      'schedule_semester_start',
      '校历设置',
      changes.length > 0 ? changes.join('；') : '未产生变化',
    )
    return { semester, week: weekPayload(Date.now()) }
  })

  /* ------------------------- 分组课表模式 ------------------------- */

  app.get('/api/schedule/course-overrides', async (request) => {
    requirePermission(request, 'config.view')
    const query = request.query as Row
    const courseId = clampText(query.courseId, 60)
    const groupId = clampText(query.groupId, 50)
    if (groupId) groupRow(groupId)
    const { ms, simulated } = resolveScheduleNow(query.at)
    return courseOverridesPayload({ courseId, groupId, nowMs: ms, simulated })
  })

  app.put('/api/schedule/course-overrides', async (request) => {
    const user = requirePermission(request, 'schedule.manage')
    const query = request.query as Row
    const body = (request.body ?? {}) as Row
    const courseId = clampText(body.courseId, 60)
    if (!courseId) fail(400, 'missing_course', '请选择课程')
    const course = getCourse(courseId)
    if (!course) fail(404, 'not_found', '课程不存在')
    const toolIds = Array.isArray(body.toolIds)
      ? body.toolIds.filter((item): item is string => typeof item === 'string')
      : []
    for (const toolId of toolIds) {
      if (!isKnownToolId(toolId)) fail(400, 'unknown_tool', `未知工具：${toolId}`)
    }
    const enabled =
      body.enabled === null || body.enabled === undefined ? null : Boolean(body.enabled)
    const changed = setCourseRules({
      courseId,
      toolIds,
      enabled,
      userId: user.id,
      userName: user.displayName,
    })
    const toolNames = toolIds.map((id) => TOOL_BY_ID.get(id)?.title ?? id)
    audit(
      request,
      user,
      'schedule.course_rule',
      'schedule_course',
      courseId,
      course.name,
      enabled === null
        ? `恢复「${course.name}」的 ${toolNames.length} 个工具为默认`
        : `${enabled ? '允许' : '停用'}「${course.name}」课的 ${toolNames.join('、')}（${changed} 项）`,
    )
    const { ms, simulated } = resolveScheduleNow(query.at)
    return courseOverridesPayload({
      courseId,
      groupId: clampText(body.groupId ?? query.groupId, 50),
      nowMs: ms,
      simulated,
    })
  })

  app.delete('/api/schedule/course-overrides', async (request) => {
    const user = requirePermission(request, 'schedule.manage')
    const query = request.query as Row
    const courseId = clampText(query.courseId, 60)
    if (!courseId) fail(400, 'missing_course', '请选择课程')
    const course = getCourse(courseId)
    if (!course) fail(404, 'not_found', '课程不存在')
    const removed = clearCourseRules(courseId)
    audit(
      request,
      user,
      'schedule.course_rule',
      'schedule_course',
      courseId,
      course.name,
      `清空「${course.name}」课的课程工具开关（${removed} 项）`,
    )
    const { ms, simulated } = resolveScheduleNow(query.at)
    return courseOverridesPayload({
      courseId,
      groupId: clampText(query.groupId, 50),
      nowMs: ms,
      simulated,
    })
  })
}
