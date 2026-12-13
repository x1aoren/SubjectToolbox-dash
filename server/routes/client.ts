import type { FastifyInstance, FastifyRequest } from 'fastify'
import { validateApiKey } from '../auth.js'
import { db, getSetting, nowIso } from '../db.js'
import { clampText, fail } from '../http.js'
import { effectiveConfig, parseStoredConfig, type RemoteConfig } from '../config-domain.js'
import {
  activeContent,
  contentChangelog,
  contentManifest,
  normalizePath,
  readContentBlob,
} from '../content-domain.js'
import { TOOL_BY_ID } from '../catalog.js'
import { groupOverrideMap, groupOverrideMark, overrideMap } from '../overrides.js'
import {
  activeSegmentAt,
  countEntriesByParity,
  listCourseEntries,
  listCourses,
  listScheduleSegments,
  loadScheduleContext,
  minuteLabel,
  resolveScheduleNow,
  resolveWeekEntries,
  scheduleClock,
  scheduleFingerprint,
  schedulePublicPayload,
  weekInfoAt,
  SCHEDULE_TIMEZONE,
  WEEKDAY_LABELS,
} from '../schedule-domain.js'
import { allow } from '../rate-limit.js'
import { canUserSupplement } from '../feedback-thread.js'

type Row = Record<string, unknown>

const EVENT_NAMES = new Set([
  'session_start',
  'session_end',
  'tool_open',
  'tool_close',
  'search',
  'feedback_open',
  'update_prompt',
  'settings_change',
  'error',
])

const FEEDBACK_TYPES = new Set(['bug', 'feature', 'content', 'other'])
const SN_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{5,63}$/

function publishedConfig(): { config: RemoteConfig; revision: number | null } {
  const state = db()
    .prepare('SELECT active_revision_id FROM config_state WHERE id = 1')
    .get() as { active_revision_id: number | null } | undefined
  if (!state?.active_revision_id) {
    return { config: parseStoredConfig(JSON.stringify({})), revision: null }
  }
  const row = db()
    .prepare('SELECT version_no, json FROM config_revisions WHERE id = ?')
    .get(state.active_revision_id) as { version_no: number; json: string } | undefined
  if (!row) return { config: parseStoredConfig(JSON.stringify({})), revision: null }
  return { config: parseStoredConfig(row.json), revision: row.version_no }
}

function authorizeClient(request: FastifyRequest, feature: 'telemetry' | 'feedback' | 'config'): void {
  if (feature === 'telemetry' && getSetting('telemetry_enabled', '1') !== '1') {
    fail(503, 'telemetry_disabled', '遥测采集已由管理员暂停')
  }
  if (feature === 'feedback' && getSetting('feedback_enabled', '1') !== '1') {
    fail(503, 'feedback_disabled', '意见反馈通道已暂时关闭')
  }
  const key = validateApiKey(request)
  if (!key && getSetting('allow_anonymous_ingest', '1') !== '1') {
    fail(401, 'missing_api_key', '缺少有效的 X-STB-Key 请求头')
  }
}

function deviceRow(sn: string): Row | undefined {
  return db().prepare('SELECT * FROM devices WHERE sn = ?').get(sn) as Row | undefined
}

function feedbackPublic(row: Row) {
  const messages = db()
    .prepare(
      `SELECT author_type, author_name, body, created_at FROM feedback_messages
       WHERE feedback_id = ? AND internal = 0 ORDER BY created_at ASC, id ASC`,
    )
    .all(String(row.id)) as Row[]

  // 被合并的反馈：把目标反馈的编号、标题、状态和公开回复一并下发，
  // 客户端据此提示「已链接到别的反馈」并同步显示那边的进度。
  let linked: Row | null = null
  const mergedInto = row.merged_into ? String(row.merged_into) : ''
  if (mergedInto) {
    const target = db().prepare('SELECT * FROM feedback WHERE id = ?').get(mergedInto) as
      | Row
      | undefined
    if (target) {
      // 只下发目标反馈的公开回复与流转记录：另一台设备提交的原始内容不外泄
      const targetMessages = db()
        .prepare(
          `SELECT author_type, author_name, body, created_at FROM feedback_messages
           WHERE feedback_id = ? AND internal = 0 AND author_type <> 'user'
           ORDER BY created_at ASC, id ASC`,
        )
        .all(mergedInto) as Row[]
      linked = {
        id: mergedInto,
        number: mergedInto.slice(-6).toUpperCase(),
        title: String(target.title),
        status: String(target.status),
        updatedAt: String(target.updated_at),
        messages: targetMessages.map((message) => ({
          authorType: message.author_type as string,
          authorName: message.author_name as string,
          body: message.body as string,
          createdAt: message.created_at as string,
        })),
      }
    }
  }

  return {
    id: String(row.id),
    number: String(row.id).slice(-6).toUpperCase(),
    type: row.type as string,
    title: row.title as string,
    content: row.content as string,
    status: row.status as string,
    priority: row.priority as string,
    appVersion: (row.app_version as string) ?? '',
    createdAt: row.created_at as string,
    updatedAt: row.updated_at as string,
    mergedInto: mergedInto || null,
    linked,
    // 客户端据此决定「补充说明」输入框是否可用，以及提示语
    canSupplement: canUserSupplement(String(row.id), row.merged_into ? String(row.merged_into) : null),
    messages: messages.map((message) => ({
      authorType: message.author_type as string,
      authorName: message.author_name as string,
      body: message.body as string,
      createdAt: message.created_at as string,
    })),
  }
}


/** 客户端 handshake 时上报自己的工具清单，用于后台校准云端工具列表。 */
function syncClientTools(sn: string, rawTools: unknown, at: string): number {
  if (!Array.isArray(rawTools)) return 0
  const seen = new Map<string, { title: string; subjectId: string }>()
  for (const raw of rawTools.slice(0, 60)) {
    if (!raw || typeof raw !== 'object') continue
    const entry = raw as Row
    const id = clampText(entry.id, 80)
    if (!id) continue
    seen.set(id, {
      title: clampText(entry.title, 80) || id,
      subjectId: clampText(entry.subjectId, 40) || 'other',
    })
  }
  if (seen.size === 0) return 0

  const trackDevice = db().prepare(
    `INSERT INTO device_tools(sn, tool_id, title, subject_id, last_reported_at)
     VALUES(?,?,?,?,?)
     ON CONFLICT(sn, tool_id) DO UPDATE SET
       title = excluded.title,
       subject_id = excluded.subject_id,
       last_reported_at = excluded.last_reported_at`,
  )
  const trackGlobal = db().prepare(
    `INSERT INTO client_tools(tool_id, title, subject_id, first_reported_at, last_reported_at, last_sn, report_count)
     VALUES(?,?,?,?,?,?,1)
     ON CONFLICT(tool_id) DO UPDATE SET
       title = excluded.title,
       subject_id = excluded.subject_id,
       last_reported_at = excluded.last_reported_at,
       last_sn = excluded.last_sn,
       report_count = client_tools.report_count + 1`,
  )
  const ids = [...seen.keys()]
  const placeholders = ids.map(() => '?').join(',')
  db().exec('BEGIN')
  try {
    db()
      .prepare(`DELETE FROM device_tools WHERE sn = ? AND tool_id NOT IN (${placeholders})`)
      .run(sn, ...ids)
    for (const [id, meta] of seen) {
      trackDevice.run(sn, id, meta.title, meta.subjectId, at)
      trackGlobal.run(id, meta.title, meta.subjectId, at, at, sn)
    }
    db().exec('COMMIT')
  } catch (error) {
    db().exec('ROLLBACK')
    throw error
  }
  return seen.size
}
/** 单设备 + 所属分组 + 作息表的覆盖指纹：数量 + 最近更新时间；
 *  前台轮询据此判断“是否需要拉全量配置”。
 *  设备级 / 分组级启停与分时段开关都不发布修订，因此不能只看全局 revision。
 *  分组变更时间也计入 updatedAt：设备换组后即使两边覆盖数量相同也会触发一次刷新。
 *  作息表的“当天已越过的最新边界”也会混进 updatedAt，换段 / 下课时客户端自动重拉配置。 */
function deviceOverrideMark(sn: string, nowMs = Date.now()): {
  count: number
  updatedAt: string | null
  groupId: string | null
  schedule: {
    activeSegmentId: string | null
    activeSegmentName: string | null
    activeSegmentKind: string | null
    activeCourseId: string | null
    activeCourseName: string | null
    segmentStartAt: string | null
    nextChangeAt: string | null
  }
} {
  const row = db()
    .prepare(
      'SELECT COUNT(*) AS n, MAX(updated_at) AS m FROM device_tool_overrides WHERE sn = ?',
    )
    .get(sn) as { n: number; m: string | null } | undefined
  const device = db()
    .prepare('SELECT group_id, group_changed_at FROM devices WHERE sn = ?')
    .get(sn) as { group_id: string | null; group_changed_at: string } | undefined
  const group = groupOverrideMark(device?.group_id)
  const schedule = scheduleFingerprint(nowMs, device?.group_id)
  // 只取不晚于 nowMs 的时间戳：生产环境里所有修改时间都在过去；
  // 模拟时间（?at=）可能早于真实修改时间，过滤后换段仍能稳定推进指纹。
  const stamps = [row?.m ?? null, group.updatedAt, device?.group_changed_at || null, schedule.updatedAt]
    .filter(
      (value): value is string =>
        typeof value === 'string' &&
        value.length > 0 &&
        Number.isFinite(Date.parse(value)) &&
        Date.parse(value) <= nowMs,
    )
    .sort()
  return {
    count: Number(row?.n ?? 0) + group.count,
    updatedAt: stamps.length > 0 ? stamps[stamps.length - 1]! : null,
    groupId: group.groupId,
    // 额外字段：旧客户端只读 count/updatedAt，新客户端与控制台可据此显示当前时段
    schedule: {
      activeSegmentId: schedule.activeSegmentId,
      activeSegmentName: schedule.activeSegmentName,
      activeSegmentKind: schedule.activeSegmentKind,
      activeCourseId: schedule.activeCourseId,
      activeCourseName: schedule.activeCourseName,
      segmentStartAt: schedule.segmentStartAt,
      nextChangeAt: schedule.nextChangeAt,
    },
  }
}

export async function clientRoutes(app: FastifyInstance): Promise<void> {
  app.get('/v1/health', async () => ({
    ok: true,
    time: nowIso(),
    revision: publishedConfig().revision,
  }))

  app.get('/v1/config', async (request, reply) => {
    authorizeClient(request, 'config')
    const query = request.query as Row
    const version = clampText(query.version, 24) || '0.0.0'
    const channel = query.channel === 'beta' ? 'beta' : 'stable'
    const sn = clampText(query.sn, 64) || 'anonymous'
    if (!allow(`cfg:${sn}`, 60, 3_600_000)) {
      fail(429, 'too_many_requests', '配置拉取过于频繁，请稍后再试')
    }
    const { config, revision } = publishedConfig()
    const device = deviceRow(sn)
    // ?at=HH:mm / ISO 仅在非生产环境生效，用于控制台模拟与自动化测试
    const { ms: nowMs } = resolveScheduleNow(query.at)
    const schedule = loadScheduleContext(nowMs, device?.group_id as string | null | undefined)
    const effective = effectiveConfig(
      config,
      { version, channel, sn },
      overrideMap(sn),
      activeContent(),
      groupOverrideMap(device?.group_id as string | null | undefined),
      schedule,
    )
    reply.header('Cache-Control', 'no-store')
    // 与握手保持一致：带上覆盖指纹，客户端应用配置时可以直接落盘，
    // 不必只依赖 revision 轮询里那一份（分组开关与作息表同样计入指纹）。
    return { revision, deviceOverrides: deviceOverrideMark(sn, nowMs), ...effective }
  })

  // 前台短轮询：只返回当前生效配置的修订号 + 本机单设备覆盖指纹，客户端发现变化后再走 /v1/config 拉全量。
  // 30–60 秒一次，最坏 120 次/小时；留出重试余量按 180 次/小时限流。
  app.get('/v1/config/revision', async (request) => {
    authorizeClient(request, 'config')
    const query = request.query as Row
    const sn = clampText(query.sn, 64) || 'anonymous'
    if (!allow(`rev:${sn}`, 180, 3_600_000)) {
      fail(429, 'too_many_requests', '修订号查询过于频繁，请稍后再试')
    }
    const { ms: nowMs, simulated } = resolveScheduleNow(query.at)
    // 心跳语义：能每 30–60 秒轮询一次，说明这台设备正在前台使用。
    // 顺手刷新 last_seen_at，否则控制台的「在线 / 活跃」要等到下一次遥测上报才更新。
    // contentVersion 是客户端当前生效的内容版本：后台据此反推它已经拿到哪些示意图。
    if (sn !== 'anonymous') {
      const at = nowIso()
      const rawContent = Number(query.contentVersion)
      if (Number.isFinite(rawContent) && rawContent >= 0) {
        db()
          .prepare(
            'UPDATE devices SET last_seen_at = ?, content_version = ?, content_reported_at = ? WHERE sn = ?',
          )
          .run(at, Math.floor(rawContent), at, sn)
      } else {
        db().prepare('UPDATE devices SET last_seen_at = ? WHERE sn = ?').run(at, sn)
      }
    }
    const device = db()
      .prepare('SELECT group_id FROM devices WHERE sn = ?')
      .get(sn) as { group_id: string | null } | undefined
    const schedule = scheduleFingerprint(nowMs, device?.group_id)
    return {
      ok: true,
      revision: publishedConfig().revision,
      deviceOverrides: deviceOverrideMark(sn, nowMs),
      // 作息表：当前时段与下一次切换时间；换段时 updatedAt 指纹会变化，客户端随后重拉全量配置
      schedule: {
        activeSegmentId: schedule.activeSegmentId,
        activeSegmentName: schedule.activeSegmentName,
        activeSegmentKind: schedule.activeSegmentKind,
        activeCourseId: schedule.activeCourseId,
        activeCourseName: schedule.activeCourseName,
        segmentStartAt: schedule.segmentStartAt,
        nextChangeAt: schedule.nextChangeAt,
      },
      // 内容版本随心跳一起带回来：客户端比对本地版本，落后才去拉清单，
      // 不必为了「有没有新内容」额外发一次请求。
      contentVersion: activeContent().version,
      serverTime: nowIso(),
      ...(simulated ? { simulatedAt: scheduleClock(nowMs).time } : {}),
    }
  })

  /**
   * 课程表：客户端「课程表」工具一次拉全量——当前时间、本周单双周、作息段、课程目录、
   * 以及每个分组的单周 / 双周两套课表。
   * 一个班约 35 格 × 2 套，一次取回后切换班级、切换星期都不用再请求。
   */
  app.get('/v1/schedule/timetable', async (request) => {
    authorizeClient(request, 'config')
    const query = request.query as Row
    const sn = clampText(query.sn, 64)
    if (!allow(`tt:${sn || 'anon'}`, 60, 3_600_000)) {
      fail(429, 'too_many_requests', '课程表拉取过于频繁，请稍后再试')
    }
    // ?at= 只在非生产环境生效：控制台与本地联调可以预览指定时刻的「当前课程」
    const { ms } = resolveScheduleNow(query.at)
    const clock = scheduleClock(ms)
    const week = weekInfoAt(clock.dateKey)
    const device = sn
      ? (db().prepare('SELECT group_id FROM devices WHERE sn = ?').get(sn) as
          | { group_id: string | null }
          | undefined)
      : undefined
    const myGroupId = device?.group_id ?? ''
    const segments = listScheduleSegments().filter((segment) => segment.enabled)
    const courses = listCourses().map((course) => ({
      id: course.id,
      name: course.name,
      tone: course.tone,
    }))
    const groupRows = db()
      .prepare('SELECT id, name FROM device_groups ORDER BY name COLLATE NOCASE ASC')
      .all() as Array<{ id: string; name: string }>
    // 课表只按班级存：没有「全局默认课表」，未分组设备不返回任何课表。
    // 单 / 双周是两套完整课表；某周一格都没排时 resolved 指向另一套（回退），
    // 客户端据 resolvedParity 决定默认打开哪一张，剩下的由用户自己切。
    const sheets = groupRows.map((group) => {
      const all = listCourseEntries(group.id)
      const counts = countEntriesByParity(all)
      const resolved = resolveWeekEntries(all, week.parity)
      return {
        groupId: group.id,
        name: group.name,
        mode: 'custom',
        counts,
        /** 服务端认为本周该用哪一套（含回退结果） */
        resolvedParity: resolved[0]?.weekParity ?? week.parity,
        entries: all,
      }
    })
    const mySheet = sheets.find((sheet) => sheet.groupId === myGroupId) ?? null
    const myGroup = groupRows.find((group) => group.id === myGroupId) ?? null
    const activeHit = activeSegmentAt(segments, clock)
    const activeEntry = mySheet
      ? resolveWeekEntries(
          mySheet.entries.filter((entry) => entry.groupId === mySheet.groupId),
          week.parity,
        ).find(
          (entry) => entry.weekday === clock.weekday && entry.segmentId === activeHit?.segment.id,
        )
      : undefined
    return {
      ok: true,
      timezone: SCHEDULE_TIMEZONE,
      now: {
        time: clock.time,
        weekday: clock.weekday,
        weekdayLabel: WEEKDAY_LABELS[clock.weekday - 1] ?? '',
        date: clock.dateKey,
        minuteOfDay: clock.minuteOfDay,
      },
      /** 本周单双周：全校同一套计数 */
      week: {
        parity: week.parity,
        label: week.label,
        number: week.number,
        monday: week.monday,
        anchorMonday: week.anchorMonday,
        anchorParity: week.anchorParity,
      },
      myGroup: {
        id: myGroup?.id ?? '',
        name: myGroup?.name ?? '',
        mode: mySheet ? 'custom' : 'none',
      },
      segments: segments.map((segment) => ({
        id: segment.id,
        kind: segment.kind,
        name: segment.name,
        startMinute: segment.startMinute,
        endMinute: segment.endMinute,
        startLabel: minuteLabel(segment.startMinute),
        endLabel: minuteLabel(segment.endMinute),
        days: segment.days,
      })),
      courses,
      sheets,
      active: activeHit
        ? {
            segmentId: activeHit.segment.id,
            segmentName: activeHit.segment.name,
            kind: activeHit.segment.kind,
            courseId: activeEntry?.courseId ?? null,
            weekParity: activeEntry?.weekParity ?? null,
          }
        : null,
    }
  })

  app.post('/v1/telemetry/handshake', async (request) => {
    // 配置与设备登记不依赖遥测采集开关：管理员暂停统计时仍要能下发工具开关。
    authorizeClient(request, 'config')
    const body = (request.body ?? {}) as Row
    const sn = clampText(body.sn, 64)
    if (!SN_PATTERN.test(sn)) {
      fail(400, 'invalid_sn', 'sn 需为 6–64 位字母、数字或 . _ : -')
    }
    if (!allow(`hs:${sn}`, 12, 3_600_000)) {
      fail(429, 'too_many_requests', '同步过于频繁，请稍后再试')
    }
    const at = nowIso()
    const version = clampText(body.appVersion, 24) || '未知'
    const channel = body.channel === 'beta' ? 'beta' : 'stable'
    const sdkInt = Number(body.sdkInt)

    db()
      .prepare(
        `INSERT INTO devices(sn, model, manufacturer, os_version, sdk_int, app_version,
           version_code, channel, grade, first_seen_at, last_seen_at)
         VALUES(?,?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(sn) DO UPDATE SET
           model = excluded.model,
           manufacturer = excluded.manufacturer,
           os_version = excluded.os_version,
           sdk_int = excluded.sdk_int,
           app_version = excluded.app_version,
           version_code = excluded.version_code,
           channel = excluded.channel,
           grade = CASE WHEN excluded.grade != '' THEN excluded.grade ELSE devices.grade END,
           last_seen_at = excluded.last_seen_at`,
      )
      .run(
        sn,
        clampText(body.model, 60),
        clampText(body.manufacturer, 40),
        clampText(body.osVersion, 40),
        Number.isFinite(sdkInt) ? Math.floor(sdkInt) : 26,
        version,
        Number.isFinite(Number(body.versionCode)) ? Math.floor(Number(body.versionCode)) : 0,
        channel,
        clampText(body.grade, 20),
        at,
        at,
      )

    // 首次注册时也带上内容版本；老客户端没有这个字段就保持默认值 0（未上报）
    const contentVersion = Number(body.contentVersion)
    if (Number.isFinite(contentVersion) && contentVersion >= 0) {
      db()
        .prepare('UPDATE devices SET content_version = ?, content_reported_at = ? WHERE sn = ?')
        .run(Math.floor(contentVersion), at, sn)
    }

    const toolsSynced = syncClientTools(sn, body.tools, at)
    const { config, revision } = publishedConfig()
    const registered = deviceRow(sn)
    const schedule = loadScheduleContext(Date.now(), registered?.group_id as string | null | undefined)
    const effective = effectiveConfig(
      config,
      { version, channel, sn },
      overrideMap(sn),
      activeContent(),
      groupOverrideMap(registered?.group_id as string | null | undefined),
      schedule,
    )
    return {
      ok: true,
      serverTime: at,
      revision,
      toolsSynced,
      // 供客户端初始化“单设备覆盖指纹”，避免前台轮询首 tick 多拉一次全量配置
      deviceOverrides: deviceOverrideMark(sn),
      schedule: schedulePublicPayload(schedule),
      config: effective,
    }
  })

  app.post('/v1/telemetry/events', async (request) => {
    authorizeClient(request, 'telemetry')
    const body = (request.body ?? {}) as Row
    const sn = clampText(body.sn, 64)
    const device = deviceRow(sn)
    if (!device) fail(404, 'device_not_registered', '请先调用 /v1/telemetry/handshake 注册设备')
    // 客户端前台按 sync.telemetryFlushIntervalSeconds（60 秒）节奏上报，附加失败重试余量，
    // 每台设备每小时 240 次足够；调大间隔时这里可以同步放宽，调小则要小心课堂高峰期的放大。
    if (!allow(`ev:${sn}`, 240, 3_600_000)) {
      fail(429, 'too_many_requests', '上报过于频繁，请稍后再试')
    }
    if (!Array.isArray(body.events)) fail(400, 'invalid_events', 'events 必须是数组')
    if (body.events.length > 500) fail(400, 'too_many_events', '单次最多上报 500 条事件')

    let accepted = 0
    let sessions = 0
    let opens = 0
    const receivedAt = nowIso()
    let latest = String(device.last_seen_at)

    const insert = db().prepare(
      `INSERT INTO events(sn, name, tool_id, subject_id, app_version, channel, props, occurred_at, received_at)
       VALUES(?,?,?,?,?,?,?,?,?)`,
    )
    const insertError = db().prepare(
      `INSERT INTO errors(sn, signature, message, stack, tool_id, app_version, channel, occurred_at)
       VALUES(?,?,?,?,?,?,?,?)`,
    )

    db().exec('BEGIN')
    try {
      for (const raw of body.events) {
        if (!raw || typeof raw !== 'object') continue
        const event = raw as Row
        const name = clampText(event.name, 40)
        if (!EVENT_NAMES.has(name)) continue
        let occurredAt = receivedAt
        if (typeof event.occurredAt === 'string') {
          const parsed = Date.parse(event.occurredAt)
          if (Number.isFinite(parsed)) occurredAt = new Date(parsed).toISOString()
        }
        const toolId =
          typeof event.toolId === 'string' && TOOL_BY_ID.has(event.toolId)
            ? event.toolId
            : null
        const props =
          event.props && typeof event.props === 'object'
            ? JSON.stringify(event.props).slice(0, 4000)
            : '{}'
        const appVersion = clampText(event.appVersion, 24) || String(device.app_version)
        const channel = event.channel === 'beta' ? 'beta' : String(device.channel)

        insert.run(
          sn,
          name,
          toolId,
          toolId ? TOOL_BY_ID.get(toolId)!.subjectId : null,
          appVersion,
          channel,
          props,
          occurredAt,
          receivedAt,
        )
        accepted += 1
        if (name === 'session_start') sessions += 1
        if (name === 'tool_open') opens += 1
        if (name === 'error' && event.props && typeof event.props === 'object') {
          const crash = event.props as Row
          const signature = clampText(crash.signature, 500)
          if (signature) {
            insertError.run(
              sn,
              signature,
              clampText(crash.message, 500),
              clampText(crash.stack, 8000),
              toolId,
              appVersion,
              channel,
              occurredAt,
            )
          }
        }
        if (occurredAt > latest) latest = occurredAt
      }
      db()
        .prepare(
          `UPDATE devices SET last_seen_at = ?,
             total_sessions = total_sessions + ?, total_opens = total_opens + ?
           WHERE sn = ?`,
        )
        .run(latest, sessions, opens, sn)
      db().exec('COMMIT')
    } catch (error) {
      db().exec('ROLLBACK')
      throw error
    }

    return { ok: true, accepted, receivedAt }
  })

  app.post('/v1/telemetry/errors', async (request) => {
    authorizeClient(request, 'telemetry')
    const body = (request.body ?? {}) as Row
    const sn = clampText(body.sn, 64)
    const device = deviceRow(sn)
    if (!device) fail(404, 'device_not_registered', '请先调用 /v1/telemetry/handshake 注册设备')
    if (!allow(`err:${sn}`, 20, 3_600_000)) {
      fail(429, 'too_many_requests', '崩溃上报过于频繁，请稍后再试')
    }
    if (!Array.isArray(body.errors)) fail(400, 'invalid_errors', 'errors 必须是数组')
    if (body.errors.length > 50) fail(400, 'too_many_errors', '单次最多上报 50 条崩溃')

    const insertError = db().prepare(
      `INSERT INTO errors(sn, signature, message, stack, tool_id, app_version, channel, occurred_at)
       VALUES(?,?,?,?,?,?,?,?)`,
    )
    const insertEvent = db().prepare(
      `INSERT INTO events(sn, name, tool_id, subject_id, app_version, channel, props, occurred_at, received_at)
       VALUES(?,?,?,?,?,?,?,?,?)`,
    )
    let accepted = 0
    for (const raw of body.errors) {
      if (!raw || typeof raw !== 'object') continue
      const error = raw as Row
      const signature = clampText(error.signature, 500) || 'unknown'
      if (!signature) continue
      let occurredAt = nowIso()
      if (typeof error.occurredAt === 'string') {
        const parsed = Date.parse(error.occurredAt)
        if (Number.isFinite(parsed)) occurredAt = new Date(parsed).toISOString()
      }
      const toolId =
        typeof error.toolId === 'string' && TOOL_BY_ID.has(error.toolId) ? error.toolId : null
      insertError.run(
        sn,
        signature,
        clampText(error.message, 500),
        clampText(error.stack, 8000),
        toolId,
        clampText(error.appVersion, 24) || String(device.app_version),
        String(device.channel),
        occurredAt,
      )
      insertEvent.run(
        sn,
        'error',
        toolId,
        toolId ? TOOL_BY_ID.get(toolId)!.subjectId : null,
        clampText(error.appVersion, 24) || String(device.app_version),
        String(device.channel),
        JSON.stringify({ signature }),
        occurredAt,
        nowIso(),
      )
      accepted += 1
    }
    if (accepted > 0) {
      db().prepare('UPDATE devices SET last_seen_at = ? WHERE sn = ?').run(nowIso(), sn)
    }
    return { ok: true, accepted }
  })

  app.post('/v1/feedback', async (request) => {
    authorizeClient(request, 'feedback')
    const body = (request.body ?? {}) as Row
    const sn = clampText(body.sn, 64)
    const device = deviceRow(sn)
    if (!device) fail(404, 'device_not_registered', '请先调用 /v1/telemetry/handshake 注册设备')
    if (!allow(`fb:${sn}`, 10, 3_600_000)) {
      fail(429, 'too_many_requests', '反馈提交过于频繁，请稍后再试')
    }
    const type = clampText(body.type, 20) || 'other'
    if (!FEEDBACK_TYPES.has(type)) fail(400, 'invalid_type', '反馈类型需为 bug / feature / content / other')
    const title = clampText(body.title, 80)
    const content = clampText(body.content, 2000)
    if (title.length < 4) fail(400, 'invalid_title', '标题至少 4 个字')
    if (content.length < 4) fail(400, 'invalid_content', '反馈内容至少 4 个字')

    const recent = db()
      .prepare("SELECT COUNT(*) AS n FROM feedback WHERE sn = ? AND created_at >= datetime('now','-1 day')")
      .get(sn) as { n: number }
    if (Number(recent.n) >= 5) fail(429, 'too_many_feedback', '同一设备一天内最多提交 5 条反馈')

    const toolId =
      typeof body.toolId === 'string' && TOOL_BY_ID.has(body.toolId) ? body.toolId : null
    const id = `fb_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`
    const at = nowIso()

    db().exec('BEGIN')
    try {
      db()
        .prepare(
          `INSERT INTO feedback(id, sn, type, title, content, contact, tool_id, app_version,
             channel, status, priority, tags, created_at, updated_at)
           VALUES(?,?,?,?,?,?,?,?,?,'pending','normal','[]',?,?)`,
        )
        .run(
          id,
          sn,
          type,
          title,
          content,
          clampText(body.contact, 80) || null,
          toolId,
          String(device.app_version),
          String(device.channel),
          at,
          at,
        )
      db()
        .prepare(
          `INSERT INTO feedback_messages(feedback_id, author_type, author_id, author_name, body, internal, created_at)
           VALUES(?,'user',NULL,?,?,0,?)`,
        )
        .run(id, clampText(body.contact, 40) || '设备用户', content, at)
      db().exec('COMMIT')
    } catch (error) {
      db().exec('ROLLBACK')
      throw error
    }

    return {
      ok: true,
      feedback: { id, number: id.slice(-6).toUpperCase(), status: 'pending', createdAt: at },
    }
  })


  app.get('/v1/feedback', async (request) => {
    authorizeClient(request, 'feedback')
    const query = request.query as Row
    const sn = clampText(query.sn, 64)
    if (!sn) fail(400, 'missing_sn', '缺少设备标识 sn')
    if (!allow(`fbr:${sn}`, 60, 3_600_000)) {
      fail(429, 'too_many_requests', '查询过于频繁，请稍后再试')
    }
    const rows = db()
      .prepare(
        `SELECT * FROM feedback WHERE sn = ? ORDER BY created_at DESC LIMIT 20`,
      )
      .all(sn) as Row[]
    return {
      ok: true,
      feedback: rows.map((row) => feedbackPublic(row)),
    }
  })
  app.get('/v1/feedback/:id', async (request) => {
    authorizeClient(request, 'feedback')
    const id = String((request.params as Row).id)
    const query = request.query as Row
    const row = db().prepare('SELECT * FROM feedback WHERE id = ?').get(id) as Row | undefined
    if (!row) fail(404, 'not_found', '反馈不存在')
    if (query.sn && row.sn !== query.sn) {
      fail(403, 'forbidden', '只能查看本设备提交的反馈')
    }
    return { feedback: feedbackPublic(row) }
  })

  /**
   * 学生「补充说明」：对话式的第二轮及以后发言。
   *
   * 只有管理员公开回复之后才放开——补充说明是追问窗口，不是随手再发一条。
   * 学生补充完这一轮就收口，要等管理员再次回复才能继续。
   * 内部备注不算回复，系统流转记录也不算。
   */
  app.post('/v1/feedback/:id/replies', async (request) => {
    authorizeClient(request, 'feedback')
    const id = String((request.params as Row).id)
    const body = (request.body ?? {}) as Row
    const row = db().prepare('SELECT * FROM feedback WHERE id = ?').get(id) as Row | undefined
    if (!row) fail(404, 'not_found', '反馈不存在')
    if (!body.sn || row.sn !== body.sn) {
      fail(403, 'forbidden', '只能回复本设备提交的反馈')
    }
    const sn = String(row.sn)
    if (!allow(`fbs:${sn}`, 30, 3_600_000)) {
      fail(429, 'too_many_requests', '补充说明提交过于频繁，请稍后再试')
    }
    if (!canUserSupplement(id, row.merged_into ? String(row.merged_into) : null)) {
      fail(
        409,
        'supplement_locked',
        '管理员回复后才能继续补充说明；这一轮已经说完了，等下次回复再来补充。',
      )
    }
    const content = clampText(body.body, 2000)
    if (content.length < 1) fail(400, 'invalid_content', '补充说明不能为空')
    const at = nowIso()
    db()
      .prepare(
        `INSERT INTO feedback_messages(feedback_id, author_type, author_id, author_name, body, internal, created_at)
         VALUES(?,'user',NULL,'设备用户',?,0,?)`,
      )
      .run(id, content, at)
    const merged = Boolean(row.merged_into)
    const reopened = !merged && (row.status === 'resolved' || row.status === 'closed')
    db()
      .prepare(
        `UPDATE feedback SET status = ?, closed_at = NULL, last_reply_at = ?, updated_at = ? WHERE id = ?`,
      )
      .run(reopened ? 'pending' : String(row.status), at, at, id)
    if (merged) {
      // 合并后的进度跟目标反馈走：把目标也顶到「最近更新」，控制台才能及时看到这条补充
      db()
        .prepare('UPDATE feedback SET updated_at = ? WHERE id = ?')
        .run(at, String(row.merged_into))
    }
    if (reopened) {
      db()
        .prepare(
          `INSERT INTO feedback_messages(feedback_id, author_type, author_id, author_name, body, internal, created_at)
           VALUES(?,'system',NULL,'系统','用户补充说明，反馈已重新打开',0,?)`,
        )
        .run(id, at)
    }
    return { ok: true, feedback: feedbackPublic({ ...row, status: reopened ? 'pending' : row.status, updated_at: at }) }
  })

  /* ------------------------------------------------------------------
   * 内容下发（1.1 起，不再灰度）
   * ---------------------------------------------------------------- */

  // 内容清单：客户端带上本地版本，服务端版本不更高时只回一个小响应。
  app.get('/v1/content/manifest', async (request) => {
    authorizeClient(request, 'config')
    const query = request.query as Row
    const local = Number(query.v ?? 0) || 0
    const sn = clampText(query.sn, 64) || 'anonymous'
    if (!allow(`content:${sn}`, 240, 3_600_000)) {
      fail(429, 'too_many_requests', '内容检查过于频繁，请稍后再试')
    }
    const active = activeContent()
    if (active.version <= 0) {
      return { ok: true, contentVersion: 0, upToDate: true, files: [], diagrams: [] }
    }
    if (local >= active.version) {
      return { ok: true, contentVersion: active.version, upToDate: true }
    }
    const manifest = contentManifest(active.version)
    if (!manifest) fail(404, 'content_missing', '内容清单不存在')
    return { ok: true, ...manifest }
  })

  // 内容更新日志：客户端「设置 → 关于 → 内容更新日志」用，按版本新→旧排列。
  app.get('/v1/content/changelog', async (request) => {
    authorizeClient(request, 'config')
    const query = request.query as Row
    const sn = clampText(query.sn, 64) || 'anonymous'
    if (!allow(`clog:${sn}`, 120, 3_600_000)) {
      fail(429, 'too_many_requests', '请求过于频繁，请稍后再试')
    }
    return { ok: true, entries: contentChangelog(30) }
  })

  // 单文件下载：路径必须出现在该版本的清单里，避免变成任意文件读取。
  app.get('/v1/content/file', async (request, reply) => {
    authorizeClient(request, 'config')
    const query = request.query as Row
    const sn = clampText(query.sn, 64) || 'anonymous'
    if (!allow(`contentfile:${sn}`, 900, 3_600_000)) {
      fail(429, 'too_many_requests', '下载过于频繁，请稍后再试')
    }
    const normalized = normalizePath(clampText(query.path, 200))
    if (!normalized) fail(400, 'invalid_path', '路径不合法')
    const requested = Number(query.v ?? 0) || 0
    const version = requested > 0 ? requested : activeContent().version
    const blob = readContentBlob(version, normalized)
    if (!blob) fail(404, 'not_found', '文件不存在或不在该版本的清单里')
    reply.header('Content-Type', 'application/octet-stream')
    reply.header('Content-Length', String(blob.length))
    reply.header('Cache-Control', 'public, max-age=604800, immutable')
    return reply.send(blob)
  })
}
