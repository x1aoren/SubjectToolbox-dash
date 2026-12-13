import { useEffect, useMemo, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import {
  AlarmClock,
  BookOpen,
  CalendarClock,
  Coffee,
  CornerDownRight,
  Pencil,
  Plus,
  Power,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react'
import { errorMessage, useAuth, useCatalog, useToast } from '../lib/app-context'
import { useApi, useInterval } from '../lib/useApi'
import { del, patch, post, put } from '../lib/api'
import { SUBJECT_NAMES, TOOL_KIND_META, formatTime, type Tone } from '../lib/format'
import type {
  CourseOverrideResponse,
  CourseToolRow,
  DeviceGroupListResponse,
  ScheduleCourse,
  ScheduleOverridesResponse,
  ScheduleResponse,
  ScheduleSegment,
  ScheduleSegmentKind,
  ScheduleToolRow,
  ToolKind,
  WeekParity,
} from '../lib/types'
import { ToolBadge } from '../lib/tool-icons'
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  Field,
  Input,
  Modal,
  Segmented,
  Select,
  Skeleton,
  Switch,
  cn,
} from '../components/ui'

type Scope = 'global' | 'group'

const WEEKDAY_SHORT = ['一', '二', '三', '四', '五', '六', '日']
/** 单 / 双周标签：全校共用同一套周次计数 */
const PARITY_LABELS: Record<WeekParity, string> = { odd: '单周', even: '双周' }
const WINDOW_START = 6 * 60
const WINDOW_END = 22 * 60
const KIND_META: Record<ScheduleSegmentKind, { label: string; tone: Tone; hint: string }> = {
  class: { label: '课程段', tone: 'blue', hint: '上课时间，如 08:00–08:45' },
  break: { label: '课间段', tone: 'amber', hint: '课间 / 午休，可自定义名称' },
}

/**
 * 本页的四个区块：左侧二级导航与右侧快速跳转共用这份清单，
 * id 必须与页面里的锚点、`lib/nav.ts` 的子导航保持一致。
 */
const SECTIONS: Array<{ id: string; label: string; hint: string; icon: typeof BookOpen }> = [
  { id: 'segments', label: '作息段', hint: '课程段 / 课间段', icon: CalendarClock },
  { id: 'course', label: '课程表', hint: '每个班一份课表', icon: BookOpen },
  { id: 'overrides', label: '分时段开关', hint: '工具 × 时段', icon: SlidersHorizontal },
  { id: 'course-rules', label: '课程工具开关', hint: '工具 × 课程', icon: Power },
]

interface SegmentDraft {
  id?: string
  kind: ScheduleSegmentKind
  name: string
  start: string
  end: string
  days: number[]
  reason: string
  enabled: boolean
}

function minuteOfLabel(value: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim())
  if (!match) return null
  const hour = Number(match[1])
  const minute = Number(match[2])
  if (hour > 23 || minute > 59) return null
  return hour * 60 + minute
}

function pct(minute: number): number {
  const clamped = Math.max(WINDOW_START, Math.min(WINDOW_END, minute))
  return ((clamped - WINDOW_START) / (WINDOW_END - WINDOW_START)) * 100
}

function dayText(days: number[]): string {
  if (days.length === 5 && days.every((day, index) => day === index + 1)) return '周一至周五'
  if (days.length === 7) return '每天'
  return days.map((day) => `周${WEEKDAY_SHORT[day - 1] ?? ''}`).join('、')
}

function emptyDraft(
  kind: ScheduleSegmentKind,
  segments: ScheduleSegment[],
  defaults: ScheduleResponse['defaults'],
): SegmentDraft {
  const lastEnd = segments.reduce((latest, segment) => Math.max(latest, segment.endMinute), 8 * 60)
  const start = Math.min(lastEnd, 23 * 60 + 30)
  const duration = kind === 'class' ? 45 : 10
  const end = Math.min(start + duration, 1440)
  const label = (minute: number): string =>
    `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`
  return {
    kind,
    name: kind === 'class' ? defaults.class : defaults.break,
    start: label(start),
    end: label(end),
    days: [1, 2, 3, 4, 5],
    reason: '',
    enabled: true,
  }
}

export function ControlSchedulePage(): React.JSX.Element {
  const { can, meta } = useAuth()
  const { toolById, reloadCatalog } = useCatalog()
  const { toast } = useToast()
  const location = useLocation()
  const navigate = useNavigate()
  const canManage = can('schedule.manage')
  const devMode = Boolean(meta && !meta.production)
  const [activeSection, setActiveSection] = useState(SECTIONS[0]!.id)

  const [at, setAt] = useState('')
  const [scope, setScope] = useState<Scope>('global')
  const [groupId, setGroupId] = useState('')
  const [editing, setEditing] = useState<SegmentDraft | null>(null)
  const [editError, setEditError] = useState('')
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState<ScheduleSegment | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [segmentBusy, setSegmentBusy] = useState<string | null>(null)
  const [cellBusy, setCellBusy] = useState<string | null>(null)
  const [bulkOpen, setBulkOpen] = useState(false)
  const [bulkKind, setBulkKind] = useState<ScheduleSegmentKind>('class')
  const [bulkAction, setBulkAction] = useState<'disable' | 'reset'>('disable')
  const [bulkToolId, setBulkToolId] = useState('')
  const [bulkBusy, setBulkBusy] = useState(false)
  const [clearOpen, setClearOpen] = useState(false)
  const [clearBusy, setClearBusy] = useState(false)
  const [courseId, setCourseId] = useState('')
  const [entryBusy, setEntryBusy] = useState<string | null>(null)
  const [courseGroupId, setCourseGroupId] = useState('')
  // 正在编辑哪一套课表（单周 / 双周）；控制台默认打开「本周那一套」
  const [editingParity, setEditingParity] = useState<WeekParity | null>(null)
  const [copyBusy, setCopyBusy] = useState(false)
  const [courseManagerOpen, setCourseManagerOpen] = useState(false)
  const [newCourseName, setNewCourseName] = useState('')
  const [courseBusy, setCourseBusy] = useState(false)
  const [editingCourseId, setEditingCourseId] = useState<string | null>(null)
  const [editingCourseName, setEditingCourseName] = useState('')
  const [pendingDeleteCourseId, setPendingDeleteCourseId] = useState<string | null>(null)
  const [courseToolBusy, setCourseToolBusy] = useState<string | null>(null)
  const [clearEntriesOpen, setClearEntriesOpen] = useState(false)
  const [clearCourseRulesOpen, setClearCourseRulesOpen] = useState(false)

  const atQuery = at ? `&at=${encodeURIComponent(at)}` : ''
  // PUT /api/schedule/overrides 本身没有其它查询参数，模拟时间要用 ?at=
  const atOnly = at ? `?at=${encodeURIComponent(at)}` : ''
  // 课表只按班级存：所有与课表相关的请求都带上当前选中的班级
  const courseQuery = (() => {
    const params = new URLSearchParams()
    if (courseId) params.set('courseId', courseId)
    if (at) params.set('at', at)
    if (courseGroupId) params.set('groupId', courseGroupId)
    const text = params.toString()
    return text ? `?${text}` : ''
  })()
  const scheduleQuery = (() => {
    const params = new URLSearchParams()
    if (at) params.set('at', at)
    if (courseGroupId) params.set('groupId', courseGroupId)
    const text = params.toString()
    return text ? `?${text}` : ''
  })()
  const schedule = useApi<ScheduleResponse>(`/api/schedule${scheduleQuery}`)
  const groupsApi = useApi<DeviceGroupListResponse>('/api/groups')
  const courseApi = useApi<CourseOverrideResponse>(
    `/api/schedule/course-overrides${courseQuery}`,
  )
  const overrides = useApi<ScheduleOverridesResponse>(
    scope === 'group' && !groupId
      ? null
      : `/api/schedule/overrides?scope=${scope}${
          scope === 'group' ? `&groupId=${encodeURIComponent(groupId)}` : ''
        }${atQuery}`,
  )

  useEffect(() => {
    reloadCatalog()
  }, [reloadCatalog])

  useEffect(() => {
    if (scope !== 'group' || groupId) return
    const first = groupsApi.data?.items[0]
    if (first) setGroupId(first.id)
  }, [scope, groupId, groupsApi.data])

  useEffect(() => {
    if (courseGroupId) return
    const first = groupsApi.data?.items[0]
    if (first) setCourseGroupId(first.id)
  }, [courseGroupId, groupsApi.data])

  useEffect(() => {
    const list = schedule.data?.courses ?? []
    if (list.length === 0) return
    if (!courseId || !list.some((course) => course.id === courseId)) {
      setCourseId(list[0]!.id)
    }
  }, [schedule.data, courseId])

  /** 右侧快速跳转：滚到区块并同步 hash，刷新后仍停在同一块 */
  const jumpTo = (id: string): void => {
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    setActiveSection(id)
    if (location.hash !== `#${id}`) navigate(`/control/schedule#${id}`, { replace: true })
  }

  // 从左侧二级导航进入时按 hash 定位；同一 hash 反复点击由 jumpTo 负责
  useEffect(() => {
    if (!schedule.data) return
    const id = location.hash.replace('#', '')
    if (!id) return
    const element = document.getElementById(id)
    if (!element) return
    element.scrollIntoView({ behavior: 'smooth', block: 'start' })
    setActiveSection(id)
  }, [location.hash, schedule.data])

  // 右侧跳转按钮在滚动时高亮当前区块：取「最后一个已经滚过顶部的区块」，
  // 比 IntersectionObserver 更稳（区块很高时也不会因为只露出一角就跳来跳去）。
  useEffect(() => {
    if (!schedule.data) return
    let frame = 0
    const measure = (): void => {
      frame = 0
      const offset = 96
      let current = SECTIONS[0]!.id
      for (const section of SECTIONS) {
        const element = document.getElementById(section.id)
        if (!element) continue
        if (element.getBoundingClientRect().top - offset <= 0) current = section.id
      }
      const atBottom =
        window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4
      setActiveSection(atBottom ? SECTIONS[SECTIONS.length - 1]!.id : current)
    }
    const onScroll = (): void => {
      if (frame) return
      frame = window.requestAnimationFrame(measure)
    }
    measure()
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onScroll)
    return () => {
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', onScroll)
      if (frame) window.cancelAnimationFrame(frame)
    }
  }, [schedule.data])

  // 当前时段每 30 秒刷新一次；模拟时间时保持不动
  useInterval(
    () => {
      if (at) return
      schedule.reload()
      overrides.reload()
      courseApi.reload()
    },
    30000,
  )

  const segments = schedule.data?.segments ?? []
  const groups = groupsApi.data?.items ?? []
  const currentGroup = groups.find((group) => group.id === groupId) ?? null
  const activeSegmentId = overrides.data?.current?.segmentId ?? null
  const courses = schedule.data?.courses ?? []
  const classSegments = segments.filter((segment) => segment.kind === 'class')

  /* ---- 分班课表：没有全局课表，只有「当前选中的班级」，每个班有单 / 双周两套 ---- */
  const courseGroup = groups.find((group) => group.id === courseGroupId) ?? null
  const allEntries = schedule.data?.entries ?? []
  const weekParity = schedule.data?.week.parity ?? 'odd'
  const weekLabel = schedule.data?.week.label ?? ''
  // 默认打开「本周那一套」：双周一格都没排时服务端会回退到单周，这里跟服务端一致
  const groupEntries = courseGroupId
    ? allEntries.filter((entry) => entry.groupId === courseGroupId)
    : []
  const parityCounts: Record<WeekParity, number> = { odd: 0, even: 0 }
  for (const entry of groupEntries) parityCounts[entry.weekParity] += 1
  const weekCount = parityCounts[weekParity]
  const fallbackParity: WeekParity = weekParity === 'odd' ? 'even' : 'odd'
  const resolvedParity: WeekParity = weekCount > 0 ? weekParity : fallbackParity
  const shownParity: WeekParity = editingParity ?? resolvedParity
  const otherParity: WeekParity = shownParity === 'odd' ? 'even' : 'odd'
  const parityEntries = groupEntries.filter((entry) => entry.weekParity === shownParity)
  const visibleEntries = parityEntries
  const otherParityEntries = groupEntries.filter((entry) => entry.weekParity !== shownParity)
  const entryMap = new Map(
    parityEntries.map((entry) => [`${entry.weekday}:${entry.segmentId}`, entry.courseId]),
  )
  // 另一套里同一个格子排的课，用来在格子上做「另一周是 X」的小提示
  const otherEntryMap = new Map(
    otherParityEntries.map((entry) => [`${entry.weekday}:${entry.segmentId}`, entry.courseId]),
  )
  const groupFilledCount = new Map<string, number>()
  for (const entry of allEntries) {
    if (!entry.groupId) continue
    groupFilledCount.set(entry.groupId, (groupFilledCount.get(entry.groupId) ?? 0) + 1)
  }
  const totalCourseSlots = classSegments.reduce((count, segment) => count + segment.days.length, 0)
  const courseNameById = new Map(courses.map((course) => [course.id, course.name]))
  const activeCourseId = schedule.data?.activeCourse?.courseId ?? null
  const activeDay = schedule.data?.now.weekday ?? 0
  const selectedCourse = courses.find((course) => course.id === courseId) ?? null
  const courseDisabledCount = new Map(
    (courseApi.data?.counts ?? []).map((item) => [item.courseId, item.disabled]),
  )
  const selectedCourseRuleCount = selectedCourse
    ? (courseApi.data?.tools ?? []).reduce(
        (count, tool) => count + (tool.states[selectedCourse.id]?.enabled !== null ? 1 : 0),
        0,
      )
    : 0

  const courseRows = useMemo(() => {
    const tools = courseApi.data?.tools ?? []
    const childrenByParent = new Map<string, CourseToolRow[]>()
    for (const tool of tools) {
      if (!tool.parentId) continue
      const list = childrenByParent.get(tool.parentId) ?? []
      list.push(tool)
      childrenByParent.set(tool.parentId, list)
    }
    const rows: Array<{ tool: CourseToolRow; depth: 0 | 1 }> = []
    for (const tool of tools) {
      if (tool.parentId) continue
      rows.push({ tool, depth: 0 })
      for (const child of childrenByParent.get(tool.toolId) ?? []) rows.push({ tool: child, depth: 1 })
    }
    for (const [parentId, children] of childrenByParent) {
      if (tools.some((tool) => tool.toolId === parentId)) continue
      for (const child of children) rows.push({ tool: child, depth: 0 })
    }
    return rows
  }, [courseApi.data])

  const groupRows = useMemo(() => {
    const tools = overrides.data?.tools ?? []
    const childrenByParent = new Map<string, ScheduleToolRow[]>()
    for (const tool of tools) {
      if (!tool.parentId) continue
      const list = childrenByParent.get(tool.parentId) ?? []
      list.push(tool)
      childrenByParent.set(tool.parentId, list)
    }
    const rows: Array<{ tool: ScheduleToolRow; depth: 0 | 1 }> = []
    for (const tool of tools) {
      if (tool.parentId) continue
      rows.push({ tool, depth: 0 })
      for (const child of childrenByParent.get(tool.toolId) ?? []) rows.push({ tool: child, depth: 1 })
    }
    for (const [parentId, children] of childrenByParent) {
      if (tools.some((tool) => tool.toolId === parentId)) continue
      for (const child of children) rows.push({ tool: child, depth: 0 })
    }
    return rows
  }, [overrides.data])

  const reloadAll = (): void => {
    schedule.reload()
    overrides.reload()
    courseApi.reload()
    groupsApi.reload()
  }

  const openNew = (kind: ScheduleSegmentKind): void => {
    const data = schedule.data
    if (!data) return
    setEditError('')
    setEditing(emptyDraft(kind, data.segments, data.defaults))
  }

  const openEdit = (segment: ScheduleSegment): void => {
    setEditError('')
    setEditing({
      id: segment.id,
      kind: segment.kind,
      name: segment.name,
      start: segment.startLabel,
      end: segment.endLabel,
      days: [...segment.days],
      reason: segment.reason,
      enabled: segment.enabled,
    })
  }

  const saveSegment = async (): Promise<void> => {
    if (!editing) return
    const start = minuteOfLabel(editing.start)
    const end = minuteOfLabel(editing.end)
    if (start === null || end === null) {
      setEditError('时间格式应为 HH:mm，例如 08:00')
      return
    }
    if (end <= start) {
      setEditError('结束时间必须晚于开始时间')
      return
    }
    if (editing.days.length === 0) {
      setEditError('至少选择一个适用星期')
      return
    }
    if (!editing.name.trim()) {
      setEditError('名称不能为空')
      return
    }
    setSaving(true)
    setEditError('')
    const body = {
      kind: editing.kind,
      name: editing.name.trim(),
      start: editing.start,
      end: editing.end === '24:00' ? '24:00' : editing.end,
      days: editing.days,
      reason: editing.reason,
      enabled: editing.enabled,
    }
    try {
      if (editing.id) {
        await patch(`/api/schedule/segments/${encodeURIComponent(editing.id)}`, body)
        toast('作息段已更新，立即生效', 'success')
      } else {
        await post('/api/schedule/segments', body)
        toast(`${KIND_META[editing.kind].label}已添加，立即生效`, 'success')
      }
      setEditing(null)
      reloadAll()
    } catch (error) {
      setEditError(errorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  const toggleSegment = async (segment: ScheduleSegment): Promise<void> => {
    setSegmentBusy(segment.id)
    try {
      await patch(`/api/schedule/segments/${encodeURIComponent(segment.id)}`, {
        enabled: !segment.enabled,
      })
      toast(`${segment.name} 已${segment.enabled ? '暂停' : '启用'}`, 'success')
      reloadAll()
    } catch (error) {
      toast(errorMessage(error), 'error')
    } finally {
      setSegmentBusy(null)
    }
  }

  const removeSegment = async (): Promise<void> => {
    if (!deleting) return
    setDeleteBusy(true)
    try {
      await del(`/api/schedule/segments/${encodeURIComponent(deleting.id)}`)
      toast(`已删除「${deleting.name}」`, 'success')
      setDeleting(null)
      reloadAll()
    } catch (error) {
      toast(errorMessage(error), 'error')
    } finally {
      setDeleteBusy(false)
    }
  }

  const setCell = async (
    tool: ScheduleToolRow,
    segmentId: string,
    checked: boolean,
  ): Promise<void> => {
    if (!canManage || !overrides.data) return
    if (!tool.baseEnabled || tool.baseLocked) return
    const key = `${tool.toolId}:${segmentId}`
    setCellBusy(key)
    try {
      await put(`/api/schedule/overrides${atOnly}`, {
        scope,
        groupId: scope === 'group' ? groupId : '',
        segmentIds: [segmentId],
        toolIds: [tool.toolId],
        // 全局：勾选 = 删除规则（默认可用）；分组：勾选 = 明确允许（可覆盖全局限制）
        enabled: checked ? (scope === 'group' ? true : null) : false,
      })
      toast(
        checked
          ? `${tool.title} 在该时段已${scope === 'group' ? '允许使用' : '恢复可用'}`
          : `${tool.title} 已在该时段停用`,
        'success',
      )
      overrides.reload()
      schedule.reload()
    } catch (error) {
      toast(errorMessage(error), 'error')
    } finally {
      setCellBusy(null)
    }
  }

  const followCell = async (tool: ScheduleToolRow, segmentId: string): Promise<void> => {
    if (!canManage || scope !== 'group') return
    const key = `${tool.toolId}:${segmentId}`
    setCellBusy(key)
    try {
      await put(`/api/schedule/overrides${atOnly}`, {
        scope: 'group',
        groupId,
        segmentIds: [segmentId],
        toolIds: [tool.toolId],
        enabled: null,
      })
      overrides.reload()
      schedule.reload()
    } catch (error) {
      toast(errorMessage(error), 'error')
    } finally {
      setCellBusy(null)
    }
  }

  const applyBulk = async (): Promise<void> => {
    if (!overrides.data) return
    const targetSegments = overrides.data.segments.filter((segment) => segment.kind === bulkKind)
    if (targetSegments.length === 0) {
      toast(`还没有${KIND_META[bulkKind].label}`, 'info')
      return
    }
    setBulkBusy(true)
    try {
      await put(`/api/schedule/overrides${atOnly}`, {
        scope,
        groupId: scope === 'group' ? groupId : '',
        segmentIds: targetSegments.map((segment) => segment.id),
        toolIds: bulkToolId
          ? [bulkToolId]
          : overrides.data.tools.map((tool) => tool.toolId),
        enabled: bulkAction === 'disable' ? false : null,
      })
      toast(
        bulkAction === 'disable'
          ? `已在 ${targetSegments.length} 个${KIND_META[bulkKind].label}内停用${
              bulkToolId ? '所选工具' : '全部工具'
            }`
          : `已恢复 ${targetSegments.length} 个${KIND_META[bulkKind].label}的默认状态`,
        'success',
      )
      setBulkOpen(false)
      overrides.reload()
      schedule.reload()
    } catch (error) {
      toast(errorMessage(error), 'error')
    } finally {
      setBulkBusy(false)
    }
  }

  const clearGroupRules = async (): Promise<void> => {
    setClearBusy(true)
    try {
      await del(
        `/api/schedule/overrides?scope=group&groupId=${encodeURIComponent(groupId)}${
          at ? `&at=${encodeURIComponent(at)}` : ''
        }`,
      )
      toast('已清空该分组的全部时段开关', 'success')
      setClearOpen(false)
      overrides.reload()
      schedule.reload()
    } catch (error) {
      toast(errorMessage(error), 'error')
    } finally {
      setClearBusy(false)
    }
  }

  /* ------------------------------ 课程表 ------------------------------ */

  const setEntry = async (
    weekday: number,
    segmentId: string,
    value: string,
  ): Promise<void> => {
    const key = `${shownParity}:${weekday}:${segmentId}`
    setEntryBusy(key)
    try {
      await put('/api/schedule/entries', {
        groupId: courseGroupId,
        weekParity: shownParity,
        weekday,
        segmentId,
        courseId: value || null,
      })
      const courseName = courseNameById.get(value)
      const scopeLabel = `${courseGroup?.name ?? '本班'} ${PARITY_LABELS[shownParity]}`
      toast(
        value
          ? `${scopeLabel} 周${WEEKDAY_SHORT[weekday - 1] ?? ''}已填入「${courseName ?? '课程'}」`
          : `${scopeLabel}已清空该课程格`,
        'success',
      )
      schedule.reload()
      courseApi.reload()
    } catch (error) {
      toast(errorMessage(error), 'error')
    } finally {
      setEntryBusy(null)
    }
  }

  const clearEntries = async (): Promise<void> => {
    setEntryBusy('__all__')
    try {
      // 不带 weekParity = 单双周两套一起清
      await del(
        `/api/schedule/entries?confirm=1&groupId=${encodeURIComponent(courseGroupId)}`,
      )
      toast(`已清空「${courseGroup?.name ?? '本班'}」的单双周课表`, 'success')
      setClearEntriesOpen(false)
      schedule.reload()
      courseApi.reload()
    } catch (error) {
      toast(errorMessage(error), 'error')
    } finally {
      setEntryBusy(null)
    }
  }

  /** 把当前这一套复制到另一套：老师常见做法「单周排好 → 复制成双周 → 再改几格」 */
  const copyParity = async (overwrite: boolean): Promise<void> => {
    if (!courseGroupId || visibleEntries.length === 0) return
    setEntryBusy('__copy__')
    try {
      const result = await post<{ written: number; removed: number }>(
        '/api/schedule/entries/copy-week',
        { groupId: courseGroupId, from: shownParity, to: otherParity, overwrite },
      )
      toast(
        `已把${PARITY_LABELS[shownParity]}课表复制到${PARITY_LABELS[otherParity]}（${result.written} 格` +
          `${overwrite ? `，覆盖前清掉 ${result.removed} 格` : '，只补空格'}）`,
        'success',
      )
      setEditingParity(otherParity)
      schedule.reload()
      courseApi.reload()
    } catch (error) {
      toast(errorMessage(error), 'error')
    } finally {
      setEntryBusy(null)
    }
  }

  const addCourse = async (): Promise<void> => {
    const name = newCourseName.trim()
    if (!name) return
    setCourseBusy(true)
    try {
      await post('/api/schedule/courses', { name })
      toast(`已新增课程「${name}」`, 'success')
      setNewCourseName('')
      schedule.reload()
      courseApi.reload()
    } catch (error) {
      toast(errorMessage(error), 'error')
    } finally {
      setCourseBusy(false)
    }
  }

  const saveCourseName = async (course: ScheduleCourse): Promise<void> => {
    const name = editingCourseName.trim()
    if (!name || name === course.name) {
      setEditingCourseId(null)
      return
    }
    setCourseBusy(true)
    try {
      await patch(`/api/schedule/courses/${encodeURIComponent(course.id)}`, { name })
      toast(`课程已改名为「${name}」`, 'success')
      setEditingCourseId(null)
      schedule.reload()
      courseApi.reload()
    } catch (error) {
      toast(errorMessage(error), 'error')
    } finally {
      setCourseBusy(false)
    }
  }

  const removeCourse = async (course: ScheduleCourse): Promise<void> => {
    setCourseBusy(true)
    try {
      const result = await del<{ removedEntries: number; removedRules: number }>(
        `/api/schedule/courses/${encodeURIComponent(course.id)}?confirm=1`,
      )
      toast(
        `已删除「${course.name}」，清掉 ${result.removedEntries} 个课程格与 ${result.removedRules} 条课程开关`,
        'success',
      )
      setPendingDeleteCourseId(null)
      if (courseId === course.id) setCourseId('')
      schedule.reload()
      courseApi.reload()
    } catch (error) {
      toast(errorMessage(error), 'error')
    } finally {
      setCourseBusy(false)
    }
  }

  const setCourseTool = async (
    tool: CourseToolRow,
    course: ScheduleCourse,
    enabled: boolean | null,
  ): Promise<void> => {
    if (!canManage) return
    const key = `${course.id}:${tool.toolId}`
    setCourseToolBusy(key)
    try {
      await put(`/api/schedule/course-overrides${atOnly}`, {
        courseId: course.id,
        toolIds: [tool.toolId],
        enabled,
      })
      toast(
        enabled === null
          ? `${tool.title} 已恢复为默认`
          : enabled
            ? `${tool.title} 在「${course.name}」课允许使用`
            : `${tool.title} 在「${course.name}」课已停用`,
        'success',
      )
      courseApi.reload()
      schedule.reload()
    } catch (error) {
      toast(errorMessage(error), 'error')
    } finally {
      setCourseToolBusy(null)
    }
  }

  const clearSelectedCourseRules = async (): Promise<void> => {
    if (!selectedCourse) return
    setCourseBusy(true)
    try {
      await del(
        `/api/schedule/course-overrides?courseId=${encodeURIComponent(selectedCourse.id)}${
          at ? `&at=${encodeURIComponent(at)}` : ''
        }`,
      )
      toast(`已清空「${selectedCourse.name}」的课程工具开关`, 'success')
      setClearCourseRulesOpen(false)
      courseApi.reload()
      schedule.reload()
    } catch (error) {
      toast(errorMessage(error), 'error')
    } finally {
      setCourseBusy(false)
    }
  }

  if (!schedule.data) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-8 w-40" />
        <Skeleton className="h-[220px] w-full rounded-2xl" />
        <Skeleton className="h-[420px] w-full rounded-2xl" />
      </div>
    )
  }

  const data = schedule.data
  const nowMinute = data.now.time
    ? Number(data.now.time.slice(0, 2)) * 60 + Number(data.now.time.slice(3, 5))
    : 0
  const current = overrides.data?.current ?? data.current
  const bulkSegmentCount = overrides.data
    ? overrides.data.segments.filter((segment) => segment.kind === bulkKind).length
    : 0

  return (
    <div className="animate-fade-in space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[23px] font-semibold leading-tight tracking-[-0.02em] text-ink">作息表</h1>
          <p className="mt-1 max-w-[720px] text-[12.5px] leading-5 text-muted">
            按课程段 / 课间段时间自动切换工具：保存即生效、不需要发布修订。作息表只是叠加限制，
            单设备 / 分组的手动开关仍然优先；客户端在换段后 30–60 秒内自动刷新。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={current ? (current.kind === 'class' ? 'blue' : 'amber') : 'neutral'} dot>
            {current
              ? `当前：${current.name}${
                  data.activeCourse ? ` · ${data.activeCourse.courseName}` : ''
                }${courseGroup ? `（${courseGroup.name}）` : ''} ${
                  current.startLabel
                }–${current.endLabel}`
              : '当前不在作息时段'}
          </Badge>
          <Badge tone="neutral">服务端 {data.now.weekdayLabel} {data.now.time}</Badge>
          <Badge tone="brand">{data.week.label}</Badge>
          <Button
            variant="ghost"
            size="xs"
            icon={<RefreshCw size={12} />}
            onClick={() => reloadAll()}
          >
            刷新
          </Button>
        </div>
      </div>

      {devMode ? (
        <Card className="flex flex-wrap items-center gap-3 px-4 py-2.5">
          <span className="flex items-center gap-1.5 text-[11.5px] text-faint">
            <AlarmClock size={13} /> 调试：模拟时间
          </span>
          <Input
            type="time"
            value={at}
            onChange={(event) => setAt(event.target.value)}
            className="h-8 w-[120px] text-[12px]"
          />
          <span className="text-[11px] text-faint">
            {at ? `正在按 ${at} 计算生效结果（仅本地调试环境）` : '留空使用真实时间；可用来验证上课 / 课间的开关结果'}
          </span>
          {at ? (
            <Button variant="ghost" size="xs" onClick={() => setAt('')}>
              回到现在
            </Button>
          ) : null}
        </Card>
      ) : null}

      {!canManage ? (
        <Card className="border-warn/30 bg-warn-soft/40 px-4 py-2.5 text-[11.5px] text-warn">
          当前角色只能查看作息表与分时段开关，修改需要「管理作息表」权限。
        </Card>
      ) : null}

      {/* 左：四个区块（各自带锚点）；右：本页快速跳转 */}
      <div className="flex items-start gap-4">
        <div className="min-w-0 flex-1 space-y-4">
      <Card id="segments" className="scroll-mt-[74px] overflow-hidden">
        <CardHeader
          title="作息段"
          description="课程段用于上课时间；课间段可以自定义名称（如大课间、午休）。同一星期内的时段不能重叠。"
          action={
            <div className="flex items-center gap-1.5">
              <Button
                variant="outline"
                size="xs"
                icon={<Plus size={12} />}
                disabled={!canManage}
                onClick={() => openNew('class')}
              >
                新增课程段
              </Button>
              <Button
                variant="outline"
                size="xs"
                icon={<Coffee size={12} />}
                disabled={!canManage}
                onClick={() => openNew('break')}
              >
                新增课间段
              </Button>
            </div>
          }
        />

        {segments.length === 0 ? (
          <EmptyState
            icon={<CalendarClock size={18} />}
            title="还没有作息段"
            description="先添加课程段与课间段，再到下方按时间段设置工具开关。"
            action={
              <div className="flex gap-2">
                <Button size="sm" icon={<Plus size={13} />} disabled={!canManage} onClick={() => openNew('class')}>
                  添加课程段
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  icon={<Coffee size={13} />}
                  disabled={!canManage}
                  onClick={() => openNew('break')}
                >
                  添加课间段
                </Button>
              </div>
            }
          />
        ) : (
          <>
            <div className="px-5 pb-1 pt-4">
              <div className="relative h-[46px] overflow-hidden rounded-xl border border-line bg-surface-2">
                {[6, 9, 12, 15, 18, 21].map((hour) => (
                  <div
                    key={hour}
                    className="absolute top-0 h-full border-l border-dashed border-line/70"
                    style={{ left: `${pct(hour * 60)}%` }}
                  >
                    <span className="absolute left-1 top-1 text-[9px] text-faint">{hour}:00</span>
                  </div>
                ))}
                {segments.map((segment) => {
                  const left = pct(segment.startMinute)
                  const width = Math.max(0.6, pct(segment.endMinute) - left)
                  if (segment.endMinute <= WINDOW_START || segment.startMinute >= WINDOW_END) return null
                  return (
                    <div
                      key={segment.id}
                      title={`${segment.name} ${segment.startLabel}–${segment.endLabel} · ${dayText(segment.days)}`}
                      className={cn(
                        'absolute bottom-1 top-6 flex items-center overflow-hidden rounded-md border px-1 text-[9px]',
                        segment.kind === 'class'
                          ? 'border-brand/25 bg-brand-soft text-brand-strong'
                          : 'border-amber-500/25 bg-warn-soft text-warn',
                        !segment.enabled && 'opacity-35',
                        segment.id === activeSegmentId && 'ring-2 ring-brand/40',
                      )}
                      style={{ left: `${left}%`, width: `${width}%` }}
                    >
                      <span className="truncate">{segment.name}</span>
                    </div>
                  )
                })}
                {nowMinute >= WINDOW_START && nowMinute <= WINDOW_END ? (
                  <div
                    className="absolute top-0 h-full w-[2px] bg-danger/70"
                    style={{ left: `${pct(nowMinute)}%` }}
                    title={`现在 ${data.now.time}`}
                  />
                ) : null}
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="table min-w-[920px]">
                <thead>
                  <tr>
                    <th className="w-[168px]">时段</th>
                    <th className="w-[96px]">类型</th>
                    <th className="w-[180px]">名称</th>
                    <th className="w-[150px]">适用</th>
                    <th>停用提示</th>
                    <th className="w-[110px]">状态</th>
                    <th className="w-[96px]">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {segments.map((segment) => {
                    const metaKind = KIND_META[segment.kind]
                    return (
                      <tr
                        key={segment.id}
                        className={cn(
                          !segment.enabled && 'opacity-55',
                          segment.id === activeSegmentId && 'bg-brand-soft/30',
                        )}
                      >
                        <td className="whitespace-nowrap font-mono text-[12px] text-ink">
                          {segment.startLabel}–{segment.endLabel}
                          {segment.id === activeSegmentId ? (
                            <Badge tone="brand" className="ml-1.5">
                              当前
                            </Badge>
                          ) : null}
                        </td>
                        <td>
                          <Badge tone={metaKind.tone}>{metaKind.label}</Badge>
                        </td>
                        <td className="text-[12.5px] text-ink">{segment.name}</td>
                        <td className="text-[11px] text-muted">{dayText(segment.days)}</td>
                        <td className="max-w-[260px] truncate text-[11px] text-faint" title={segment.reason}>
                          {segment.reason || '使用默认提示'}
                        </td>
                        <td>
                          <div className="flex items-center gap-2">
                            <Switch
                              checked={segment.enabled}
                              disabled={!canManage || segmentBusy === segment.id}
                              label={`启用 ${segment.name}`}
                              onChange={() => void toggleSegment(segment)}
                            />
                            <span className="whitespace-nowrap text-[10.5px] text-muted">
                              {segment.enabled ? '启用' : '暂停'}
                            </span>
                          </div>
                        </td>
                        <td>
                          <div className="flex items-center gap-1">
                            <Button
                              variant="ghost"
                              size="xs"
                              disabled={!canManage}
                              onClick={() => openEdit(segment)}
                              aria-label={`编辑 ${segment.name}`}
                            >
                              <Pencil size={12} />
                            </Button>
                            <Button
                              variant="ghost"
                              size="xs"
                              disabled={!canManage}
                              onClick={() => setDeleting(segment)}
                              aria-label={`删除 ${segment.name}`}
                            >
                              <Trash2 size={12} />
                            </Button>
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            <div className="border-t border-line px-5 py-2.5 text-[10.5px] leading-5 text-faint">
              共 {segments.length} 个作息段 · 课程段{' '}
              {segments.filter((segment) => segment.kind === 'class').length} 个 · 课间段{' '}
              {segments.filter((segment) => segment.kind === 'break').length} 个 · 下次切换：
              {data.nextChangeAt ? formatTime(data.nextChangeAt) : '—'}
            </div>
          </>
        )}
      </Card>

        <Card id="course" className="scroll-mt-[74px] overflow-hidden">
        <CardHeader
          title={
            <span className="flex items-center gap-2">
              <BookOpen size={15} className="text-brand" /> 课程表
            </span>
          }
          description="先选班级，再把课程填进课程段：同一个课程段在不同星期可以上不同课程，课间段不需要填课程。每个班 / 分组一份课表，且分单周、双周两套、每周自动轮换；某周一套都没排时会沿用另一套。保存即生效，没有全局课表，未分组的设备看不到课表。"
          action={
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[10.5px] text-faint">
                {courseGroup ? `${courseGroup.name} ` : ''}
                {PARITY_LABELS[shownParity]} 已填 {visibleEntries.length} / {totalCourseSlots}
                <span className="mx-1 text-faint/70">·</span>
                另一套 {otherParityEntries.length} 格
              </span>
              <Button
                variant="outline"
                size="xs"
                icon={<Pencil size={11} />}
                disabled={!canManage}
                onClick={() => setCourseManagerOpen(true)}
              >
                管理课程
              </Button>
              <Button
                variant="ghost"
                size="xs"
                icon={<RotateCcw size={11} />}
                disabled={!canManage || !courseGroupId || groupEntries.length === 0}
                onClick={() => setClearEntriesOpen(true)}
              >
                清空本班课表
              </Button>
            </div>
          }
        />

        <div className="flex flex-wrap items-center gap-2 border-b border-line px-5 py-3">
          <span className="text-[11.5px] text-muted">选择班级</span>
          <Select
            value={courseGroupId}
            onChange={(event) => {
              setCourseGroupId(event.target.value)
              // 换班级后回到「本周那一套」
              setEditingParity(null)
            }}
            className="h-8 w-[230px] text-[12px]"
          >
            {groups.length === 0 ? <option value="">还没有分组</option> : null}
            {groups.map((group) => (
              <option key={group.id} value={group.id}>
                {group.name} · 已填 {groupFilledCount.get(group.id) ?? 0} 格
              </option>
            ))}
          </Select>
          {groups.length === 0 ? (
            <Link to="/telemetry/groups" className="text-[11px] text-brand underline">
              先去创建班级分组
            </Link>
          ) : (
            <>
              <span className="mx-1 h-4 w-px bg-line" />
              <span className="text-[11.5px] text-muted">正在排</span>
              <Segmented<WeekParity>
                value={shownParity}
                onChange={(value) => setEditingParity(value)}
                options={[
                  { value: 'odd', label: `单周 ${parityCounts.odd}` },
                  { value: 'even', label: `双周 ${parityCounts.even}` },
                ]}
              />
              <Badge tone={shownParity === weekParity ? 'brand' : 'neutral'}>
                {shownParity === weekParity ? `本周是${PARITY_LABELS[weekParity]}` : '不是本周这套'}
              </Badge>
              {shownParity !== resolvedParity ? (
                <span className="text-[11px] text-amber-600">
                  这一套还没排，本周实际在沿用{PARITY_LABELS[resolvedParity]}
                </span>
              ) : null}
              <span className="text-[11px] text-faint">
                {weekLabel}（{schedule.data?.week.monday ?? ''} 起）
              </span>
              <div className="ml-auto flex items-center gap-1.5">
                <Button
                  variant="ghost"
                  size="xs"
                  icon={<CornerDownRight size={11} />}
                  disabled={!canManage || !courseGroupId || visibleEntries.length === 0}
                  onClick={() => void copyParity(false)}
                >
                  复制到{PARITY_LABELS[otherParity]}（只补空格）
                </Button>
                <Button
                  variant="ghost"
                  size="xs"
                  disabled={!canManage || !courseGroupId || visibleEntries.length === 0}
                  onClick={() => void copyParity(true)}
                >
                  覆盖{PARITY_LABELS[otherParity]}
                </Button>
                <Button
                  variant="ghost"
                  size="xs"
                  icon={<CalendarClock size={11} />}
                  onClick={() => navigate('/settings?tab=calendar')}
                >
                  学期与周次设置
                </Button>
              </div>
            </>
          )}
        </div>

        {groups.length === 0 ? (
          <EmptyState
            icon={<BookOpen size={18} />}
            title="还没有班级分组"
            description="课表按班级 / 分组保存，先到「遥测数据 → 设备分组」建一个班级，再回来填课程。"
          />
        ) : classSegments.length === 0 ? (
          <EmptyState
            icon={<BookOpen size={18} />}
            title="还没有课程段"
            description="先在上面的作息段里添加课程段，再把课程填进每一格。"
          />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="table min-w-[900px]">
                <thead>
                  <tr>
                    <th className="w-[220px]">课程段</th>
                    {[1, 2, 3, 4, 5, 6, 7].map((day) => (
                      <th key={day} className={cn('text-center', day === activeDay && 'bg-brand-soft/40')}>
                        <div className="flex items-center justify-center gap-1">
                          周{WEEKDAY_SHORT[day - 1]}
                          {day === activeDay ? (
                            <span className="rounded-full bg-brand px-1 text-[9px] font-normal text-white">
                              今天
                            </span>
                          ) : null}
                        </div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {classSegments.map((segment) => (
                    <tr key={segment.id}>
                      <td className="whitespace-nowrap">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-[11px] text-faint">
                            {segment.startLabel}–{segment.endLabel}
                          </span>
                          <span className="text-[12.5px] font-medium text-ink">{segment.name}</span>
                          {current?.segmentId === segment.id ? (
                            <Badge tone="brand">当前</Badge>
                          ) : null}
                        </div>
                      </td>
                      {[1, 2, 3, 4, 5, 6, 7].map((day) => {
                        const key = `${day}:${segment.id}`
                        const applicable = segment.days.includes(day)
                        const value = entryMap.get(key) ?? ''
                        const otherCourseId = otherEntryMap.get(key)
                        const otherCourseName = otherCourseId
                          ? courseNameById.get(otherCourseId) ?? otherCourseId
                          : ''
                        const isNow = day === activeDay && current?.segmentId === segment.id
                        const cellBusyKey = `${shownParity}:${day}:${segment.id}`
                        return (
                          <td
                            key={day}
                            className={cn(
                              'px-1.5 py-1.5 text-center',
                              isNow && 'bg-brand-soft/35',
                              !applicable && 'opacity-35',
                            )}
                          >
                            {applicable ? (
                              <>
                                <Select
                                  value={value}
                                  disabled={
                                    !canManage || entryBusy === cellBusyKey || !courseGroupId
                                  }
                                  onChange={(event) =>
                                    void setEntry(day, segment.id, event.target.value)
                                  }
                                  className={cn(
                                    'h-8 w-full min-w-[84px] text-[11px]',
                                    value && 'font-medium text-ink',
                                    isNow && 'border-brand/40 bg-surface',
                                  )}
                                  aria-label={`${courseGroup?.name ?? ''} ${
                                    PARITY_LABELS[shownParity]
                                  }周${WEEKDAY_SHORT[day - 1]} ${segment.name} 的课程`}
                                >
                                  <option value="">—</option>
                                  {courses.map((course) => (
                                    <option key={course.id} value={course.id}>
                                      {course.name}
                                    </option>
                                  ))}
                                </Select>
                                {/* 另一周同一格上的是什么课：轮换时最容易被问到的一句 */}
                                {otherCourseName ? (
                                  <div
                                    className="mt-0.5 truncate text-[9.5px] text-faint"
                                    title={`${PARITY_LABELS[otherParity]}这一格：${otherCourseName}`}
                                  >
                                    {PARITY_LABELS[otherParity][0]}·{otherCourseName}
                                  </div>
                                ) : null}
                              </>
                            ) : (
                              <span className="text-[11px] text-faint">—</span>
                            )}
                          </td>
                        )
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="border-t border-line px-5 py-2.5 text-[10.5px] leading-5 text-faint">
              {courseGroup ? `「${courseGroup.name}」当前课程` : '当前课程'}
              {data.activeCourse ? (
                <>
                  <span className="mx-1 font-medium text-ink">{data.activeCourse.courseName}</span>
                  <Badge tone="neutral">
                    {PARITY_LABELS[data.activeCourse.weekParity ?? weekParity]}
                  </Badge>
                </>
              ) : (
                <span className="mx-1">未填写 / 当前是课间</span>
              )}
              · 本周是{weekLabel}，全校按同一套周次轮换；另一套一格都没排时会沿用这一套。
              课程级工具开关在下方「课程工具开关」里设置；课间段不会套用课程规则。
            </div>
          </>
        )}
      </Card>

      <Card id="overrides" className="scroll-mt-[74px] overflow-hidden">
        <CardHeader
          title="分时段工具开关"
          description="在指定时段停用工具；分组开关优先于全局，手动开关优先于作息表。保存即生效，不进入草稿。"
          action={
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                variant="outline"
                size="xs"
                icon={<RotateCcw size={12} />}
                disabled={!canManage || !overrides.data}
                onClick={() => setBulkOpen(true)}
              >
                统一设置课间 / 课程段
              </Button>
              {scope === 'group' && (overrides.data?.ruleCount ?? 0) > 0 ? (
                <Button
                  variant="ghost"
                  size="xs"
                  icon={<RotateCcw size={11} />}
                  disabled={!canManage}
                  onClick={() => setClearOpen(true)}
                >
                  清空分组时段开关
                </Button>
              ) : null}
            </div>
          }
        />

        <div className="flex flex-wrap items-center gap-2 border-b border-line px-5 py-3">
          <Segmented
            options={[
              { value: 'global' as Scope, label: '全局' },
              { value: 'group' as Scope, label: '分组' },
            ]}
            value={scope}
            onChange={(value) => setScope(value)}
          />
          {scope === 'group' ? (
            <>
              <Select
                value={groupId}
                onChange={(event) => setGroupId(event.target.value)}
                className="h-8 w-[210px] text-[12px]"
              >
                {groups.length === 0 ? <option value="">还没有分组</option> : null}
                {groups.map((group) => (
                  <option key={group.id} value={group.id}>
                    {group.name}（{group.deviceCount} 台）
                  </option>
                ))}
              </Select>
              {currentGroup ? (
                <span className="text-[10.5px] text-faint">
                  {currentGroup.deviceCount} 台设备 · {overrides.data?.ruleCount ?? 0} 项分组时段开关
                </span>
              ) : null}
              <Link to="/control/tools?scope=group" className="text-[11px] text-brand hover:text-brand-strong">
                分组整体开关 →
              </Link>
            </>
          ) : (
            <span className="text-[10.5px] text-faint">
              全局规则 {data.totalRules.global} 项 · 所有分组规则 {data.totalRules.groups} 项
            </span>
          )}
          <div className="ml-auto flex items-center gap-2 text-[10.5px] text-faint">
            <span className="flex items-center gap-1">
              <span className="inline-block h-2.5 w-2.5 rounded-full bg-brand" /> 可用
            </span>
            <span className="flex items-center gap-1">
              <span className="inline-block h-2.5 w-2.5 rounded-full bg-surface-3 ring-1 ring-line-strong" /> 该时段停用
            </span>
            {scope === 'group' ? <span>· 「跟随」表示沿用全局时段设置</span> : null}
          </div>
        </div>

        {scope === 'group' && groups.length === 0 ? (
          <EmptyState
            icon={<CalendarClock size={18} />}
            title="还没有设备分组"
            description="先到「设备分组」创建分组并加入设备，再回来按分组设置时段开关。"
            action={
              <Link to="/telemetry/groups">
                <Button size="sm" variant="outline">
                  去创建分组
                </Button>
              </Link>
            }
          />
        ) : !overrides.data ? (
          <div className="space-y-2 p-5">
            <Skeleton className="h-8 w-full" />
            <Skeleton className="h-[320px] w-full" />
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-3 border-b border-line bg-surface-2/60 px-5 py-2.5 text-[11px] text-muted">
              <span>
                当前时段：
                {overrides.data.current
                  ? `${overrides.data.current.name}（${overrides.data.current.startLabel}–${overrides.data.current.endLabel}）`
                  : '不在作息时段内，按手动开关执行'}
              </span>
              <Badge tone={overrides.data.activeBlocked > 0 ? 'red' : 'green'}>
                此时段停用 {overrides.data.activeBlocked} 个工具
              </Badge>
              {overrides.data.simulated ? (
                <Badge tone="violet">模拟 {overrides.data.now.time}</Badge>
              ) : null}
              <span className="ml-auto text-[10px] text-faint">
                下次切换 {overrides.data.nextChangeAt ? formatTime(overrides.data.nextChangeAt) : '—'}
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="min-w-[980px]">
                <thead>
                  <tr>
                    <th className="sticky left-0 z-10 w-[250px] border-b border-line bg-surface px-4 py-2 text-left text-[10.5px] font-medium uppercase tracking-wide text-faint">
                      受管控工具
                    </th>
                    {overrides.data.segments.map((segment) => (
                      <th
                        key={segment.id}
                        className={cn(
                          'min-w-[96px] border-b border-line px-1.5 py-2 text-center align-bottom',
                          segment.id === activeSegmentId && 'bg-brand-soft/50',
                        )}
                      >
                        <div className="flex flex-col items-center gap-0.5">
                          <Badge tone={KIND_META[segment.kind].tone} className="px-1.5 text-[9.5px]">
                            {KIND_META[segment.kind].label}
                          </Badge>
                          <span className="text-[11px] font-medium text-ink">{segment.name}</span>
                          <span className="font-mono text-[9.5px] text-faint">
                            {segment.startLabel}–{segment.endLabel}
                          </span>
                          {segment.id === activeSegmentId ? (
                            <span className="text-[9px] text-brand-strong">当前</span>
                          ) : null}
                        </div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {groupRows.map(({ tool, depth }) => {
                    const meta = toolById.get(tool.toolId)
                    const kindMeta = TOOL_KIND_META[(tool.kind ?? 'tool') as ToolKind] ?? TOOL_KIND_META.tool!
                    return (
                      <tr key={tool.toolId} className={cn(depth > 0 && 'bg-surface-2/50')}>
                        <td className="sticky left-0 z-10 border-b border-line bg-surface px-4 py-2.5">
                          <div className={cn('flex items-center gap-2.5', depth > 0 && 'pl-6')}>
                            {depth > 0 ? <CornerDownRight size={12} className="shrink-0 text-faint" /> : null}
                            <ToolBadge
                              icon={meta?.icon ?? tool.icon}
                              glyph={meta?.glyph ?? tool.glyph}
                              subjectId={meta?.subjectId ?? tool.subjectId}
                              size={depth > 0 ? 22 : 26}
                            />
                            <div className="min-w-0">
                              <div className="flex min-w-0 items-center gap-1.5">
                                <span
                                  className={cn(
                                    'truncate text-[12px] font-medium',
                                    depth > 0 ? 'text-muted' : 'text-ink',
                                  )}
                                >
                                  {meta?.title ?? tool.title}
                                </span>
                                {tool.kind !== 'tool' ? (
                                  <Badge tone={kindMeta.tone} className="shrink-0 text-[9.5px]">
                                    {kindMeta.label}
                                  </Badge>
                                ) : null}
                              </div>
                              <div className="flex items-center gap-1 text-[9.5px] text-faint">
                                <span>{SUBJECT_NAMES[meta?.subjectId ?? tool.subjectId] ?? '其它'}</span>
                                <span>·</span>
                                <span className="truncate font-mono">{tool.toolId}</span>
                              </div>
                            </div>
                          </div>
                        </td>
                        {overrides.data!.segments.map((segment) => {
                          const cell = tool.cells[segment.id]
                          const isCurrent = segment.id === activeSegmentId
                          const busy = cellBusy === `${tool.toolId}:${segment.id}`
                          const following = cell.groupEnabled === null
                          const globalBlocked = scope === 'group' && cell.globalEnabled === false
                          return (
                            <td
                              key={segment.id}
                              className={cn(
                                'border-b border-line px-1.5 py-2 text-center align-middle',
                                isCurrent && 'bg-brand-soft/25',
                              )}
                            >
                              <div className="flex flex-col items-center gap-0.5">
                                <Switch
                                  checked={cell.effectiveEnabled}
                                  disabled={!canManage || !tool.baseEnabled || tool.baseLocked || busy}
                                  label={`${tool.title} 在 ${segment.name} 的开关`}
                                  onChange={(checked) => void setCell(tool, segment.id, checked)}
                                />
                                {!tool.baseEnabled ? (
                                  <span className="text-[10px] text-faint">手动停用</span>
                                ) : tool.baseLocked ? (
                                  <span className="text-[10px] text-faint">手动开启</span>
                                ) : scope === 'group' ? (
                                  following ? (
                                    <button
                                      type="button"
                                      className="text-[10px] text-faint hover:text-ink"
                                      title="跟随全局时段设置"
                                      onClick={() => void followCell(tool, segment.id)}
                                    >
                                      跟随{globalBlocked ? '（全局停用）' : ''}
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      className="text-[10px] text-muted underline decoration-dotted hover:text-ink"
                                      title="清除分组设置，恢复跟随全局"
                                      onClick={() => void followCell(tool, segment.id)}
                                    >
                                      {cell.groupEnabled ? '分组允许' : '分组停用'}
                                    </button>
                                  )
                                ) : cell.globalEnabled === false ? (
                                  <span className="text-[10px] text-danger">时段停用</span>
                                ) : (
                                  <span className="text-[10px] text-faint">可用</span>
                                )}
                              </div>
                            </td>
                          )
                        })}
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line px-5 py-2.5 text-[10.5px] text-faint">
              <span>共 {overrides.data.tools.length} 个受管控条目 · {overrides.data.segments.length} 个时段</span>
              <span>分组规则 {overrides.data.ruleCount} 项</span>
              {overrides.data.tools.some((tool) => !tool.baseEnabled) ? (
                <span>「手动停用」的工具由全局 / 分组 / 单设备开关控制，作息表不会重新启用</span>
              ) : null}
            </div>
          </>
        )}
      </Card>

      <Card id="course-rules" className="scroll-mt-[74px] overflow-hidden">
        <CardHeader
          title={
            <span className="flex items-center gap-2">
              <BookOpen size={15} className="text-brand" /> 课程工具开关
            </span>
          }
          description="选中一门课程后逐工具设置：课程停用 / 课程允许 / 默认（跟随时段）。课程规则只在当前课程命中时生效。"
          action={
            <Button
              variant="ghost"
              size="xs"
              icon={<RotateCcw size={11} />}
              disabled={!canManage || !selectedCourse}
              onClick={() => setClearCourseRulesOpen(true)}
            >
              清空本课程
            </Button>
          }
        />
        <div className="flex gap-1.5 overflow-x-auto border-b border-line px-4 py-3">
          {courses.map((course) => {
            const active = course.id === courseId
            const isCurrent = course.id === activeCourseId
            const disabled = courseDisabledCount.get(course.id) ?? 0
            return (
              <button
                key={course.id}
                type="button"
                onClick={() => setCourseId(course.id)}
                className={cn(
                  'flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-[11.5px] transition',
                  active
                    ? 'border-brand/40 bg-brand-soft text-brand-strong'
                    : 'border-line bg-surface text-muted hover:text-ink',
                )}
              >
                {course.name}
                {disabled > 0 ? (
                  <span
                    className={cn(
                      'rounded-full px-1 text-[9.5px]',
                      active ? 'bg-brand text-white' : 'bg-surface-3 text-faint',
                    )}
                  >
                    {disabled}
                  </span>
                ) : null}
                {isCurrent ? <span className="text-[9px] text-brand-strong">当前</span> : null}
              </button>
            )
          })}
          <button
            type="button"
            onClick={() => setCourseManagerOpen(true)}
            className="flex shrink-0 items-center gap-1 rounded-full border border-dashed border-line px-2.5 py-1 text-[11.5px] text-faint hover:text-ink"
          >
            <Plus size={11} /> 课程
          </button>
        </div>

        {!courseApi.data ? (
          <div className="space-y-2 p-5">
            <Skeleton className="h-8 w-full" />
            <Skeleton className="h-[300px] w-full" />
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2 border-b border-line bg-surface-2/60 px-5 py-2.5 text-[11px] text-muted">
              <span>
                正在设置：
                <span className="font-medium text-ink">{selectedCourse?.name ?? '—'}</span>
              </span>
              {selectedCourse && selectedCourse.id === activeCourseId ? (
                <Badge tone="brand" dot>
                  当前课程
                </Badge>
              ) : null}
              <span className="text-[10.5px] text-faint">
                {courseApi.data.totalRules} 条课程开关 · 本课程停用{' '}
                {courseDisabledCount.get(selectedCourse?.id ?? '') ?? 0} 个工具
              </span>
              {courseApi.data.simulated ? (
                <Badge tone="violet">模拟 {courseApi.data.now.time}</Badge>
              ) : null}
            </div>
            <div className="overflow-x-auto">
              <table className="min-w-[760px]">
                <thead>
                  <tr>
                    <th className="w-[250px] border-b border-line px-4 py-2 text-left text-[10.5px] font-medium uppercase tracking-wide text-faint">
                      受管控工具
                    </th>
                    <th className="w-[190px] border-b border-line px-3 py-2 text-left text-[10.5px] font-medium uppercase tracking-wide text-faint">
                      本课程设置
                    </th>
                    <th className="border-b border-line px-3 py-2 text-left text-[10.5px] font-medium uppercase tracking-wide text-faint">
                      说明
                    </th>
                    <th className="w-[150px] border-b border-line px-3 py-2 text-left text-[10.5px] font-medium uppercase tracking-wide text-faint">
                      更新
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {courseRows.map(({ tool, depth }) => {
                    const meta = toolById.get(tool.toolId)
                    const kindMeta =
                      TOOL_KIND_META[(tool.kind ?? 'tool') as ToolKind] ?? TOOL_KIND_META.tool!
                    const state = selectedCourse ? tool.states[selectedCourse.id] : undefined
                    const busy = selectedCourse
                      ? courseToolBusy === `${selectedCourse.id}:${tool.toolId}`
                      : false
                    const explicit = state?.enabled ?? null
                    const checked = explicit ?? tool.baseEnabled
                    return (
                      <tr key={tool.toolId} className={cn(depth > 0 && 'bg-surface-2/50')}>
                        <td className="border-b border-line px-4 py-2">
                          <div className={cn('flex items-center gap-2.5', depth > 0 && 'pl-6')}>
                            {depth > 0 ? (
                              <CornerDownRight size={12} className="shrink-0 text-faint" />
                            ) : null}
                            <ToolBadge
                              icon={meta?.icon ?? tool.icon}
                              glyph={meta?.glyph ?? tool.glyph}
                              subjectId={meta?.subjectId ?? tool.subjectId}
                              size={depth > 0 ? 22 : 26}
                            />
                            <div className="min-w-0">
                              <div className="flex min-w-0 items-center gap-1.5">
                                <span
                                  className={cn(
                                    'truncate text-[12px] font-medium',
                                    depth > 0 ? 'text-muted' : 'text-ink',
                                  )}
                                >
                                  {meta?.title ?? tool.title}
                                </span>
                                {tool.kind !== 'tool' ? (
                                  <Badge tone={kindMeta.tone} className="shrink-0 text-[9.5px]">
                                    {kindMeta.label}
                                  </Badge>
                                ) : null}
                              </div>
                              <div className="truncate font-mono text-[9.5px] text-faint">
                                {tool.toolId}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="border-b border-line px-3 py-2">
                          {!tool.baseEnabled ? (
                            <span className="text-[10.5px] text-faint">全局停用</span>
                          ) : (
                            <div className="flex flex-wrap items-center gap-2">
                              <Switch
                                checked={checked}
                                disabled={!canManage || !selectedCourse || busy}
                                label={`${tool.title} 在「${selectedCourse?.name ?? ''}」课的开关`}
                                onChange={(next) =>
                                  selectedCourse
                                    ? void setCourseTool(tool, selectedCourse, next)
                                    : undefined
                                }
                              />
                              <span className="text-[10.5px] text-muted">
                                {explicit === null
                                  ? '默认（跟随时段）'
                                  : explicit
                                    ? '课程允许'
                                    : '课程停用'}
                              </span>
                              {explicit !== null && selectedCourse ? (
                                <button
                                  type="button"
                                  className="text-[9.5px] text-faint underline decoration-dotted hover:text-ink"
                                  onClick={() =>
                                    void setCourseTool(tool, selectedCourse, null)
                                  }
                                >
                                  恢复默认
                                </button>
                              ) : null}
                            </div>
                          )}
                        </td>
                        <td className="border-b border-line px-3 py-2 text-[10.5px] leading-5 text-faint">
                          {explicit === false && selectedCourse
                            ? `「${selectedCourse.name}」课进行时停用；下课后自动恢复。`
                            : explicit === true
                              ? '本课程明确允许，可覆盖全局时段停用；分组时段与手动开关仍优先。'
                              : '不作单独设置，按分组 / 全局时段规则执行。'}
                        </td>
                        <td className="border-b border-line px-3 py-2 text-[10px] text-faint">
                          {state?.updatedAt ? (
                            <>
                              <div className="text-[10px] text-muted">{state.updatedBy || '管理员'}</div>
                              <div>{formatTime(state.updatedAt)}</div>
                            </>
                          ) : (
                            '未单独设置'
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            <div className="border-t border-line px-5 py-2.5 text-[10.5px] leading-5 text-faint">
              课程开关优先于全局时段、低于分组时段与手动开关；课程允许只能抵消时段停用，不能打开被全局停用的工具。
            </div>
          </>
        )}
      </Card>

      <div className="flex items-start gap-2 rounded-xl border border-line bg-surface-2 px-4 py-3 text-[11px] leading-5 text-muted">
        <CalendarClock size={13} className="mt-0.5 shrink-0 text-faint" />
        <p>
          优先级：单设备手动开关 &gt; 分组手动开关 &gt; 分组时段开关 &gt; 课程开关 &gt; 全局时段开关 &gt; 云端全局。
          作息表只做「额外停用」，不能强制打开已经手动停用的工具。每天的当前时段由服务端按
          Asia/Shanghai 计算，换段时客户端下一次轮询（30–60 秒）自动拉取新配置。
        </p>
      </div>
        </div>

        {/* 右侧快速跳转：滚动时高亮当前区块 */}
        <aside className="sticky top-[74px] hidden w-[138px] shrink-0 xl:block">
          <div className="card p-1.5">
            <div className="px-2 pb-1 pt-1.5 text-[10px] font-semibold uppercase tracking-[0.09em] text-faint">
              本页跳转
            </div>
            {SECTIONS.map((section) => {
              const active = activeSection === section.id
              return (
                <button
                  key={section.id}
                  type="button"
                  onClick={() => jumpTo(section.id)}
                  title={section.hint}
                  className={cn(
                    'flex w-full items-center gap-2 rounded-lg px-2 py-[7px] text-left transition-colors',
                    active
                      ? 'bg-brand-soft text-brand-strong'
                      : 'text-muted hover:bg-surface-3 hover:text-ink',
                  )}
                >
                  <section.icon
                    size={13}
                    strokeWidth={active ? 2 : 1.7}
                    className={active ? 'text-brand' : 'text-faint'}
                  />
                  <span className={cn('truncate text-[11.5px]', active && 'font-medium')}>
                    {section.label}
                  </span>
                </button>
              )
            })}
            <div className="mx-1 my-1 h-px bg-line" />
            <button
              type="button"
              onClick={() => {
                window.scrollTo({ top: 0, behavior: 'smooth' })
                setActiveSection(SECTIONS[0]!.id)
              }}
              className="flex w-full items-center justify-center gap-1.5 rounded-lg py-1.5 text-[11px] text-faint transition-colors hover:bg-surface-3 hover:text-ink"
            >
              回到顶部
            </button>
          </div>
        </aside>
      </div>

      {/* 新增 / 编辑作息段 */}
      <Modal
        open={Boolean(editing)}
        onClose={() => setEditing(null)}
        title={editing?.id ? '编辑作息段' : editing?.kind === 'break' ? '新增课间段' : '新增课程段'}
        description={
          editing
            ? editing.kind === 'break'
              ? '课间段可以自定义名称，例如「大课间」「午休」「眼保健操」。'
              : '课程段表示上课时间，结束时间即下课时间。'
            : undefined
        }
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setEditing(null)}>
              取消
            </Button>
            <Button size="sm" loading={saving} disabled={!canManage} onClick={() => void saveSegment()}>
              保存
            </Button>
          </>
        }
      >
        {editing ? (
          <div className="space-y-3.5">
            <Field label="类型">
              <Segmented
                options={[
                  { value: 'class' as ScheduleSegmentKind, label: '课程段（上课 / 下课）' },
                  { value: 'break' as ScheduleSegmentKind, label: '课间段' },
                ]}
                value={editing.kind}
                onChange={(kind) =>
                  setEditing({
                    ...editing,
                    kind,
                    name:
                      editing.id ||
                      (kind === 'break'
                        ? data.defaults.break
                        : data.defaults.class),
                  })
                }
              />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="开始时间">
                <Input
                  type="time"
                  value={editing.start}
                  onChange={(event) => setEditing({ ...editing, start: event.target.value })}
                  className="h-9"
                />
              </Field>
              <Field label="结束时间" hint="支持 24:00">
                <Input
                  type="time"
                  value={editing.end === '24:00' ? '23:59' : editing.end}
                  onChange={(event) => setEditing({ ...editing, end: event.target.value })}
                  className="h-9"
                />
              </Field>
            </div>
            <Field
              label="名称"
              hint={editing.kind === 'break' ? '课间段名称可自定义，如大课间、午休' : '默认按顺序命名，可自行修改'}
            >
              <Input
                value={editing.name}
                maxLength={30}
                onChange={(event) => setEditing({ ...editing, name: event.target.value })}
                placeholder={editing.kind === 'break' ? '例如：大课间' : '例如：第1节'}
              />
            </Field>
            <Field label="适用星期">
              <div className="flex flex-wrap gap-1.5">
                {WEEKDAY_SHORT.map((label, index) => {
                  const day = index + 1
                  const active = editing.days.includes(day)
                  return (
                    <button
                      key={day}
                      type="button"
                      onClick={() =>
                        setEditing({
                          ...editing,
                          days: active
                            ? editing.days.filter((item) => item !== day)
                            : [...editing.days, day].sort((a, b) => a - b),
                        })
                      }
                      className={cn(
                        'h-8 w-9 rounded-lg border text-[12px] transition',
                        active
                          ? 'border-brand/40 bg-brand-soft text-brand-strong'
                          : 'border-line bg-surface text-muted hover:text-ink',
                      )}
                    >
                      {label}
                    </button>
                  )
                })}
                <Button
                  variant="ghost"
                  size="xs"
                  className="ml-1"
                  onClick={() => setEditing({ ...editing, days: [1, 2, 3, 4, 5] })}
                >
                  工作日
                </Button>
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={() => setEditing({ ...editing, days: [1, 2, 3, 4, 5, 6, 7] })}
                >
                  每天
                </Button>
              </div>
            </Field>
            <Field
              label="停用提示（可选）"
              hint="该时段停用工具时下发给学生的说明；留空按课程段 / 课间段使用默认文案"
            >
              <Input
                value={editing.reason}
                maxLength={120}
                onChange={(event) => setEditing({ ...editing, reason: event.target.value })}
                placeholder={
                  editing.kind === 'class'
                    ? '例如：上课时间，请专心听讲，下课后自动恢复'
                    : '例如：课间休息一下，下一节课再使用'
                }
              />
            </Field>
            <div className="flex items-center justify-between rounded-xl border border-line bg-surface-2 px-3.5 py-2.5">
              <div>
                <div className="text-[12px] font-medium text-ink">启用该时段</div>
                <div className="text-[10.5px] text-faint">暂停后该时段不参与生效计算，但保留设置</div>
              </div>
              <Switch
                checked={editing.enabled}
                label="启用该时段"
                onChange={(checked) => setEditing({ ...editing, enabled: checked })}
              />
            </div>
            {editError ? (
              <div className="rounded-lg border border-danger/25 bg-danger-soft/50 px-3 py-2 text-[11.5px] text-danger">
                {editError}
              </div>
            ) : null}
            <div className="flex items-center gap-2 rounded-lg bg-surface-2 px-3 py-2 text-[10.5px] text-faint">
              <BookOpen size={12} />
              {editing.kind === 'class'
                ? '课程段之间通常留 5–10 分钟课间；同一星期内的时段不能重叠。'
                : '课间段常用来在课间放开娱乐类工具，或反过来暂停某些工具。'}
            </div>
          </div>
        ) : null}
      </Modal>

      {/* 删除作息段 */}
      <Modal
        open={Boolean(deleting)}
        onClose={() => setDeleting(null)}
        title="删除作息段"
        description="删除后与该时段关联的分时段开关也会一起清除，且不可恢复。"
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setDeleting(null)}>
              取消
            </Button>
            <Button
              variant="danger"
              size="sm"
              icon={<Trash2 size={12} />}
              loading={deleteBusy}
              onClick={() => void removeSegment()}
            >
              删除
            </Button>
          </>
        }
      >
        <div className="rounded-xl border border-line bg-surface-2 p-3.5 text-[12px] leading-5 text-muted">
          将删除「{deleting?.name}」（{deleting?.startLabel}–{deleting?.endLabel}），
          同时清掉该时段的 {deleting?.ruleCounts?.global ?? 0} 条全局规则
          {deleting?.ruleCounts?.group ? `与 ${deleting.ruleCounts.group} 条分组规则` : ''}。
        </div>
      </Modal>

      {/* 统一设置课间 / 课程段 */}
      <Modal
        open={bulkOpen}
        onClose={() => setBulkOpen(false)}
        title="统一设置课间段 / 课程段"
        description="把同一类时段的全部工具一次性设为停用或恢复默认，适合「上课统一禁用、课间统一开放」。"
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setBulkOpen(false)}>
              取消
            </Button>
            <Button
              size="sm"
              loading={bulkBusy}
              disabled={!canManage || bulkSegmentCount === 0}
              onClick={() => void applyBulk()}
            >
              应用到 {bulkSegmentCount} 个时段
            </Button>
          </>
        }
      >
        <div className="space-y-3.5">
          <Field label="时段类型">
            <Segmented
              options={[
                { value: 'class' as ScheduleSegmentKind, label: '全部课程段' },
                { value: 'break' as ScheduleSegmentKind, label: '全部课间段' },
              ]}
              value={bulkKind}
              onChange={setBulkKind}
            />
          </Field>
          <Field label="设置方式">
            <Segmented
              options={[
                { value: 'disable' as const, label: '停用全部工具' },
                { value: 'reset' as const, label: scope === 'group' ? '恢复为跟随全局' : '恢复为默认可用' },
              ]}
              value={bulkAction}
              onChange={setBulkAction}
            />
          </Field>
          <Field
            label="工具范围"
            hint="只想在同类时段里统一处理某一个工具时，在这里选它；默认处理全部受管控条目"
          >
            <Select
              value={bulkToolId}
              onChange={(event) => setBulkToolId(event.target.value)}
              className="h-9 text-[12px]"
            >
              <option value="">全部受管控条目（{overrides.data?.tools.length ?? 0} 个）</option>
              {(overrides.data?.tools ?? []).map((tool) => (
                <option key={tool.toolId} value={tool.toolId}>
                  {tool.parentId ? '　· ' : ''}
                  {tool.title}
                </option>
              ))}
            </Select>
          </Field>
          <div className="rounded-xl border border-line bg-surface-2 p-3.5 text-[11.5px] leading-5 text-muted">
            将对 <span className="text-ink">{bulkSegmentCount}</span> 个
            {KIND_META[bulkKind].label} ×{' '}
            <span className="text-ink">{bulkToolId ? 1 : overrides.data?.tools.length ?? 0}</span>{' '}
            {bulkToolId ? '个工具' : '个受管控条目'}
            {bulkAction === 'disable' ? '写入「停用」规则' : '清除已有规则'}
            {scope === 'group' ? '（只影响当前分组）' : '（影响所有设备，分组与单设备手动开关仍然优先）'}。
            手动停用的工具不会被重新启用。
          </div>
        </div>
      </Modal>

      {/* 清空分组时段开关 */}
      <Modal
        open={clearOpen}
        onClose={() => setClearOpen(false)}
        title="清空分组时段开关"
        description="这个分组的所有时段设置会恢复为跟随全局，不影响其他分组与全局作息表。"
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setClearOpen(false)}>
              取消
            </Button>
            <Button
              variant="danger"
              size="sm"
              icon={<RotateCcw size={12} />}
              loading={clearBusy}
              onClick={() => void clearGroupRules()}
            >
              清空
            </Button>
          </>
        }
      >
        <div className="rounded-xl border border-line bg-surface-2 p-3.5 text-[12px] leading-5 text-muted">
          分组「{currentGroup?.name ?? '—'}」当前有 {overrides.data?.ruleCount ?? 0} 项时段开关。
        </div>
      </Modal>

      {/* 管理课程 */}
      <Modal
        open={courseManagerOpen}
        onClose={() => {
          setCourseManagerOpen(false)
          setEditingCourseId(null)
          setPendingDeleteCourseId(null)
          setNewCourseName('')
        }}
        title="管理课程"
        description="默认 14 门课程可以直接改名；也可以新增自定义课程。删除课程会清空它所在的课程格与课程开关。"
        size="lg"
        footer={
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setCourseManagerOpen(false)
              setEditingCourseId(null)
              setPendingDeleteCourseId(null)
            }}
          >
            关闭
          </Button>
        }
      >
        <div className="space-y-3">
          <div className="flex gap-2">
            <Input
              value={newCourseName}
              maxLength={20}
              placeholder="新增课程名称，如 班会、自习、书法"
              onChange={(event) => setNewCourseName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') void addCourse()
              }}
            />
            <Button
              size="sm"
              icon={<Plus size={12} />}
              loading={courseBusy}
              disabled={!newCourseName.trim() || !canManage}
              onClick={() => void addCourse()}
            >
              添加
            </Button>
          </div>
          <div className="max-h-[380px] divide-y divide-line overflow-y-auto rounded-xl border border-line">
            {courses.length === 0 ? (
              <div className="px-4 py-6 text-center text-[12px] text-faint">
                还没有课程，先在上方添加一门。
              </div>
            ) : (
              courses.map((course) => (
                <div key={course.id} className="flex items-center gap-2 px-3 py-2">
                  <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-brand/50" />
                  {editingCourseId === course.id ? (
                    <>
                      <Input
                        value={editingCourseName}
                        maxLength={20}
                        className="h-8 flex-1 text-[12px]"
                        onChange={(event) => setEditingCourseName(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') void saveCourseName(course)
                          if (event.key === 'Escape') setEditingCourseId(null)
                        }}
                        autoFocus
                      />
                      <Button
                        size="xs"
                        loading={courseBusy}
                        onClick={() => void saveCourseName(course)}
                      >
                        保存
                      </Button>
                      <Button variant="ghost" size="xs" onClick={() => setEditingCourseId(null)}>
                        取消
                      </Button>
                    </>
                  ) : (
                    <>
                      <span className="flex-1 text-[12.5px] text-ink">{course.name}</span>
                      <span className="text-[10px] text-faint">{course.usedCount ?? 0} 格</span>
                      <Button
                        variant="ghost"
                        size="xs"
                        disabled={!canManage}
                        aria-label={`重命名 ${course.name}`}
                        onClick={() => {
                          setEditingCourseId(course.id)
                          setEditingCourseName(course.name)
                          setPendingDeleteCourseId(null)
                        }}
                      >
                        <Pencil size={12} />
                      </Button>
                      {pendingDeleteCourseId === course.id ? (
                        <>
                          <Button
                            variant="danger"
                            size="xs"
                            loading={courseBusy}
                            onClick={() => void removeCourse(course)}
                          >
                            确认删除
                          </Button>
                          <Button
                            variant="ghost"
                            size="xs"
                            onClick={() => setPendingDeleteCourseId(null)}
                          >
                            取消
                          </Button>
                        </>
                      ) : (
                        <Button
                          variant="ghost"
                          size="xs"
                          disabled={!canManage}
                          aria-label={`删除 ${course.name}`}
                          onClick={() => {
                            setPendingDeleteCourseId(course.id)
                            setEditingCourseId(null)
                          }}
                        >
                          <Trash2 size={12} />
                        </Button>
                      )}
                    </>
                  )}
                </div>
              ))
            )}
          </div>
          <div className="rounded-xl border border-line bg-surface-2 p-3 text-[11px] leading-5 text-muted">
            改名不会影响已填的课程表：课程按内部 id 绑定。删除课程会同时清空它的
            <span className="text-ink"> 课程格与课程级工具开关</span>，不可恢复。
          </div>
        </div>
      </Modal>

      {/* 清空课程表 */}
      <Modal
        open={clearEntriesOpen}
        onClose={() => setClearEntriesOpen(false)}
        title={`清空「${courseGroup?.name ?? '本班'}」课表`}
        description="单周、双周两套一起清空；只清空星期×课程段里的课程，不删除课程，也不清空课程工具开关。"
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setClearEntriesOpen(false)}>
              取消
            </Button>
            <Button
              variant="danger"
              size="sm"
              icon={<RotateCcw size={12} />}
              loading={entryBusy === '__all__'}
              onClick={() => void clearEntries()}
            >
              清空
            </Button>
          </>
        }
      >
        <div className="rounded-xl border border-line bg-surface-2 p-3.5 text-[12px] leading-5 text-muted">
          将清空「{courseGroup?.name ?? '本班'}」课表里已经填写的 {groupEntries.length}{' '}
          个课程格（单周 {parityCounts.odd} 格、双周 {parityCounts.even} 格）；其他班级的课表不受影响。
        </div>
      </Modal>

      {/* 清空本课程工具开关 */}
      <Modal
        open={clearCourseRulesOpen}
        onClose={() => setClearCourseRulesOpen(false)}
        title="清空本课程工具开关"
        description="只影响选中的这门课程，这些工具会恢复为跟随时段 / 全局状态。"
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setClearCourseRulesOpen(false)}>
              取消
            </Button>
            <Button
              variant="danger"
              size="sm"
              icon={<RotateCcw size={12} />}
              loading={courseBusy}
              onClick={() => void clearSelectedCourseRules()}
            >
              清空
            </Button>
          </>
        }
      >
        <div className="rounded-xl border border-line bg-surface-2 p-3.5 text-[12px] leading-5 text-muted">
          课程「{selectedCourse?.name ?? '—'}」当前有{' '}
          {courseDisabledCount.get(selectedCourse?.id ?? '') ?? 0} 个工具被课程级停用，
          共 {selectedCourseRuleCount} 条课程开关。
        </div>
      </Modal>
    </div>
  )
}
