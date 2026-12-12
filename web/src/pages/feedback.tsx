import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  ArrowRight,
  GitCommitHorizontal,
  Inbox,
  MessageSquare,
  Monitor,
  RefreshCw,
  RotateCcw,
  Send,
  Tag,
  Trash2,
  UserRound,
} from 'lucide-react'
import { api, del, patch, post } from '../lib/api'
import { errorMessage, useAuth, useToast } from '../lib/app-context'
import { useApi, useDebounced } from '../lib/useApi'
import { notifyUnreadChanged } from '../lib/unread'
import {
  CHANNEL_LABELS,
  FEEDBACK_PRIORITY,
  FEEDBACK_STATUS,
  FEEDBACK_TYPE,
  formatDateTime,
  formatNumber,
  relativeTime,
  toneStyle,
} from '../lib/format'
import type {
  FeedbackDetailResponse,
  FeedbackListResponse,
  FeedbackLookup,
  FeedbackMessage,
  FeedbackStats,
  StaffMember,
} from '../lib/types'
import {
  Avatar,
  Badge,
  Button,
  Card,
  Drawer,
  EmptyState,
  Field,
  Input,
  Modal,
  Pagination,
  SearchInput,
  Select,
  Skeleton,
  Tabs,
  Textarea,
  cn,
} from '../components/ui'

const STATUS_TABS = [
  { key: 'all', label: '全部' },
  { key: 'pending', label: '待处理' },
  { key: 'in_progress', label: '处理中' },
  { key: 'resolved', label: '已解决' },
  { key: 'closed', label: '已关闭' },
]

function StatCard({
  label,
  value,
  hint,
  accent,
}: {
  label: string
  value: string
  hint: string
  accent: string
}): React.JSX.Element {
  return (
    <Card className="p-4">
      <div className="flex items-center justify-between">
        <span className="kpi-label">{label}</span>
        <span className="h-1.5 w-1.5 rounded-full" style={{ background: accent }} />
      </div>
      <div className="num mt-2 text-[24px] font-semibold tracking-tight text-ink">{value}</div>
      <div className="mt-0.5 text-[11px] text-faint">{hint}</div>
    </Card>
  )
}

export function FeedbackPage(): React.JSX.Element {
  const [searchParams] = useSearchParams()
  const { can } = useAuth()
  const { toast } = useToast()
  const [status, setStatus] = useState(searchParams.get('status') ?? 'all')
  const [q, setQ] = useState(searchParams.get('q') ?? '')
  const debouncedQ = useDebounced(q, 300)
  const [type, setType] = useState('')
  const [priority, setPriority] = useState('')
  const [assignee, setAssignee] = useState('')
  const [sort, setSort] = useState('inbox')
  const [page, setPage] = useState(1)
  const [selected, setSelected] = useState<string | null>(null)
  const [reply, setReply] = useState('')
  const [internal, setInternal] = useState(false)
  const [sending, setSending] = useState(false)
  const [updating, setUpdating] = useState(false)
  const [tagOpen, setTagOpen] = useState(false)
  const [tagText, setTagText] = useState('')
  const [deleteMessage, setDeleteMessage] = useState<FeedbackMessage | null>(null)
  const [deletingMessage, setDeletingMessage] = useState(false)
  const [deleteFeedbackOpen, setDeleteFeedbackOpen] = useState(false)
  const [deleteFeedbackInput, setDeleteFeedbackInput] = useState('')
  const [deletingFeedback, setDeletingFeedback] = useState(false)
  const [linkOpen, setLinkOpen] = useState(false)
  const [linkNumber, setLinkNumber] = useState('')
  const [linking, setLinking] = useState(false)
  const [unlinking, setUnlinking] = useState(false)
  const [refLookup, setRefLookup] = useState<Record<string, FeedbackLookup | 'none'>>({})

  const list = useApi<FeedbackListResponse>(
    `/api/feedback?status=${status}&type=${type}&priority=${priority}&assignee=${assignee}&sort=${sort}&q=${encodeURIComponent(debouncedQ)}&page=${page}&pageSize=15`,
  )
  const stats = useApi<FeedbackStats>('/api/feedback/stats')
  const detail = useApi<FeedbackDetailResponse>(
    selected ? `/api/feedback/${encodeURIComponent(selected)}` : null,
  )

  useEffect(() => {
    setPage(1)
  }, [status, debouncedQ, type, priority, assignee, sort])

  // 进入收件箱即视为看过新反馈：服务端记录已读时间，侧栏红点立刻消失
  useEffect(() => {
    void post('/api/notifications/read', { scope: 'feedback' })
      .then(() => notifyUnreadChanged())
      .catch(() => undefined)
  }, [])

  const counts = stats.data?.byStatus ?? {}
  const staff: StaffMember[] = list.data?.staff ?? []
  const feedback = detail.data?.feedback
  const messages = detail.data?.messages ?? []
  const canReply = can('feedback.reply')
  const canManage = can('feedback.manage')
  const canDeleteMessage = can('feedback.delete')

  // 对话轮次：最后一条公开发言是谁，决定「等学生补充」还是「等我们回复」
  const lastSpeaker = useMemo(() => {
    const spoken = messages.filter(
      (message) =>
        !message.internal && (message.authorType === 'user' || message.authorType === 'staff'),
    )
    return spoken.length > 0 ? spoken[spoken.length - 1]! : null
  }, [messages])

  const unassigned = useMemo(
    () => staff.find((member) => member.id === feedback?.assigneeId),
    [staff, feedback?.assigneeId],
  )

  const refreshAll = (): void => {
    list.reload()
    stats.reload()
    if (selected) detail.reload()
  }

  const openFeedback = (id: string): void => {
    setSelected(id)
    setReply('')
    setInternal(false)
  }

  // 管理员回复里出现 #编号 时先查一遍目标反馈，命中后可以直接引用合并
  const refNumbers = useMemo(() => {
    const numbers = new Set<string>()
    for (const message of messages) {
      if (message.authorType === 'system') continue
      for (const match of message.body.matchAll(/#([A-Za-z0-9]{4,10})/g)) {
        const number = match[1]
        if (number) numbers.add(number.toUpperCase())
      }
    }
    return [...numbers].slice(0, 6)
  }, [messages])

  useEffect(() => {
    const pending = refNumbers.filter((number) => refLookup[number] === undefined)
    if (pending.length === 0) return
    let cancelled = false
    void Promise.all(
      pending.map(async (number) => {
        try {
          const result = await api<{ feedback: FeedbackLookup }>(
            `/api/feedback/lookup?number=${encodeURIComponent(number)}`,
          )
          return [number, result.feedback] as const
        } catch {
          return [number, 'none'] as const
        }
      }),
    ).then((entries) => {
      if (cancelled) return
      setRefLookup((previous) => {
        const next = { ...previous }
        for (const [number, value] of entries) next[number] = value
        return next
      })
    })
    return () => {
      cancelled = true
    }
  }, [refNumbers, refLookup])

  const linkFeedback = async (payload: { number?: string; targetId?: string }): Promise<void> => {
    if (!selected) return
    setLinking(true)
    try {
      await post(`/api/feedback/${selected}/link`, payload)
      toast('已链接并合并，客户端会同步显示提示', 'success')
      setLinkOpen(false)
      setLinkNumber('')
      refreshAll()
    } catch (error) {
      toast(errorMessage(error), 'error')
    } finally {
      setLinking(false)
    }
  }

  const unlinkFeedback = async (): Promise<void> => {
    if (!selected) return
    setUnlinking(true)
    try {
      await del(`/api/feedback/${selected}/link`)
      toast('已取消合并，反馈恢复独立跟踪', 'success')
      refreshAll()
    } catch (error) {
      toast(errorMessage(error), 'error')
    } finally {
      setUnlinking(false)
    }
  }

  const linkCandidateFor = (
    body: string,
  ): { number: string; target: FeedbackLookup } | null => {
    if (!canManage || !feedback || feedback.mergedInto) return null
    for (const match of body.matchAll(/#([A-Za-z0-9]{4,10})/g)) {
      const number = match[1]
      if (!number) continue
      const key = number.toUpperCase()
      const target = refLookup[key]
      if (target && target !== 'none' && target.id !== feedback.id) {
        return { number: key, target }
      }
    }
    return null
  }

  const updateField = async (body: Record<string, unknown>, message: string): Promise<void> => {
    if (!selected) return
    setUpdating(true)
    try {
      await patch(`/api/feedback/${selected}`, body)
      toast(message, 'success')
      refreshAll()
    } catch (error) {
      toast(errorMessage(error), 'error')
    } finally {
      setUpdating(false)
    }
  }

  const removeMessage = async (): Promise<void> => {
    if (!selected || !deleteMessage) return
    setDeletingMessage(true)
    try {
      await del(`/api/feedback/${selected}/messages/${deleteMessage.id}`)
      toast('留言已删除', 'success')
      setDeleteMessage(null)
      refreshAll()
    } catch (error) {
      toast(errorMessage(error), 'error')
    } finally {
      setDeletingMessage(false)
    }
  }

  const removeFeedback = async (): Promise<void> => {
    if (!selected || !feedback) return
    if (deleteFeedbackInput.trim().toUpperCase() !== feedback.number) {
      toast('请输入正确的反馈编号以确认删除', 'info')
      return
    }
    setDeletingFeedback(true)
    try {
      await del(`/api/feedback/${selected}?confirm=1`)
      toast('反馈已删除', 'success')
      setDeleteFeedbackOpen(false)
      setDeleteFeedbackInput('')
      setSelected(null)
      list.reload()
      stats.reload()
    } catch (error) {
      toast(errorMessage(error), 'error')
    } finally {
      setDeletingFeedback(false)
    }
  }

  const sendReply = async (): Promise<void> => {
    if (!selected || !reply.trim()) return
    setSending(true)
    try {
      await post(`/api/feedback/${selected}/replies`, { body: reply.trim(), internal })
      setReply('')
      toast(internal ? '内部备注已保存' : '回复已发送', 'success')
      refreshAll()
    } catch (error) {
      toast(errorMessage(error), 'error')
    } finally {
      setSending(false)
    }
  }

  return (
    <div className="animate-fade-in">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[23px] font-semibold leading-tight tracking-[-0.02em] text-ink">反馈收件箱</h1>
          <p className="mt-1 text-[12.5px] text-muted">
            共 {formatNumber(stats.data?.total ?? 0)} 条反馈 · 未解决 {formatNumber(stats.data?.unresolved ?? 0)} 条
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" icon={<RefreshCw size={13} />} onClick={refreshAll} loading={list.loading}>
            刷新
          </Button>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="待处理"
          value={formatNumber(counts.pending ?? 0)}
          hint="等待首次响应"
          accent="var(--warn)"
        />
        <StatCard
          label="处理中"
          value={formatNumber(counts.in_progress ?? 0)}
          hint="已回复，等待确认"
          accent="var(--info)"
        />
        <StatCard
          label="本周新增"
          value={formatNumber(stats.data?.newThisWeek ?? 0)}
          hint="用户新提交的反馈"
          accent="var(--brand)"
        />
        <StatCard
          label="平均首响"
          value={stats.data?.avgResponseHours ? `${stats.data.avgResponseHours} 小时` : '—'}
          hint="首次公开回复耗时"
          accent="var(--violet)"
        />
      </div>

      <Card className="mt-3 overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 pt-1">
          <Tabs
            items={STATUS_TABS.map((tab) => ({
              key: tab.key,
              label: tab.label,
              count:
                tab.key === 'all'
                  ? stats.data?.total
                  : counts[tab.key] ?? 0,
            }))}
            value={status}
            onChange={setStatus}
            className="border-0"
          />
          <span className="ml-auto pb-1 text-[11px] text-faint">
            待处理 + 处理中 = {formatNumber(stats.data?.unresolved ?? 0)}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 border-b border-line bg-surface-2/60 px-3 py-2.5">
          <SearchInput value={q} onChange={setQ} placeholder="搜索标题、内容或联系方式" className="w-full sm:w-[250px]" />
          <Select value={type} onChange={(event) => setType(event.target.value)} className="w-[118px]">
            <option value="">全部类型</option>
            {Object.entries(FEEDBACK_TYPE).map(([key, value]) => (
              <option key={key} value={key}>
                {value.label}
              </option>
            ))}
          </Select>
          <Select value={priority} onChange={(event) => setPriority(event.target.value)} className="w-[112px]">
            <option value="">全部优先级</option>
            {Object.entries(FEEDBACK_PRIORITY).map(([key, value]) => (
              <option key={key} value={key}>
                {value.label}
              </option>
            ))}
          </Select>
          <Select value={assignee} onChange={(event) => setAssignee(event.target.value)} className="w-[124px]">
            <option value="">全部负责人</option>
            <option value="me">我负责的</option>
            <option value="unassigned">未指派</option>
            {staff.map((member) => (
              <option key={member.id} value={member.id}>
                {member.name}
              </option>
            ))}
          </Select>
          <Select value={sort} onChange={(event) => setSort(event.target.value)} className="w-[124px]">
            <option value="inbox">收件箱排序</option>
            <option value="newest">最新提交</option>
            <option value="oldest">最早提交</option>
            <option value="priority">按优先级</option>
            <option value="updated">最近更新</option>
          </Select>
        </div>

        <div className="overflow-x-auto">
          <table className="table table-clickable min-w-[1000px]">
            <thead>
              <tr>
                <th>反馈</th>
                <th>类型</th>
                <th>设备 SN</th>
                <th>版本</th>
                <th>优先级</th>
                <th>状态</th>
                <th>负责人</th>
                <th>最近更新</th>
                <th className="text-right">消息</th>
              </tr>
            </thead>
            <tbody>
              {(list.data?.items ?? []).map((item) => {
                const typeStyle = FEEDBACK_TYPE[item.type] ?? FEEDBACK_TYPE.other!
                const statusStyle = FEEDBACK_STATUS[item.status] ?? FEEDBACK_STATUS.pending!
                const priorityStyle = FEEDBACK_PRIORITY[item.priority] ?? FEEDBACK_PRIORITY.normal!
                return (
                  <tr key={item.id} onClick={() => openFeedback(item.id)}>
                    <td className="max-w-[360px]">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-[12.5px] font-medium text-ink">{item.title}</span>
                        {item.priority === 'urgent' ? <Badge tone="red">紧急</Badge> : null}
                        {item.mergedIntoNumber ? (
                          <Badge tone="violet">已合并 #{item.mergedIntoNumber}</Badge>
                        ) : null}
                        {item.mergedCount > 0 ? <Badge tone="neutral">+{item.mergedCount}</Badge> : null}
                        {item.supplementCount > 0 ? (
                          <Badge tone="blue">补充 {item.supplementCount}</Badge>
                        ) : null}
                      </div>
                      <div className="mt-0.5 flex items-center gap-1.5 text-[10.5px] text-faint">
                        <span className="font-mono">#{item.number}</span>
                        <span>·</span>
                        <span className="truncate">{item.excerpt}</span>
                      </div>
                      {item.tags.length > 0 ? (
                        <div className="mt-1 flex flex-wrap gap-1">
                          {item.tags.slice(0, 3).map((tag) => (
                            <span key={tag} className="rounded bg-surface-3 px-1.5 py-0.5 text-[9.5px] text-muted">
                              {tag}
                            </span>
                          ))}
                        </div>
                      ) : null}
                    </td>
                    <td>
                      <Badge tone={typeStyle.tone}>{typeStyle.label}</Badge>
                    </td>
                    <td>
                      <div className="font-mono text-[11.5px] text-ink">{item.sn || '—'}</div>
                      <div className="text-[10px] text-faint">
                        {item.device?.model || '未登记设备'}
                        {item.device?.grade || item.device?.className
                          ? ` · ${[item.device?.grade, item.device?.className].filter(Boolean).join(' ')}`
                          : ''}
                      </div>
                    </td>
                    <td className="num text-[11.5px] text-muted">{item.appVersion ?? '—'}</td>
                    <td>
                      <Badge tone={priorityStyle.tone}>{priorityStyle.label}</Badge>
                    </td>
                    <td>
                      <Badge tone={statusStyle.tone} dot>
                        {statusStyle.label}
                      </Badge>
                    </td>
                    <td className="text-[11.5px] text-muted">{item.assigneeName ?? '未指派'}</td>
                    <td className="text-[11px] text-muted">{relativeTime(item.updatedAt)}</td>
                    <td className="num text-right text-[11.5px] text-muted">{item.messageCount}</td>
                  </tr>
                )
              })}
              {list.loading && !list.data
                ? Array.from({ length: 8 }, (_, index) => (
                    <tr key={index}>
                      <td colSpan={9}>
                        <Skeleton className="h-7 w-full" />
                      </td>
                    </tr>
                  ))
                : null}
            </tbody>
          </table>
        </div>

        {!list.loading && (list.data?.items.length ?? 0) === 0 ? (
          <EmptyState
            icon={<Inbox size={18} />}
            title="这个筛选条件下没有反馈"
            description="试试切换状态标签，或清空搜索条件。"
          />
        ) : null}

        {list.data ? (
          <Pagination page={list.data.page} pageCount={list.data.pageCount} total={list.data.total} onChange={setPage} />
        ) : null}
      </Card>

      <Drawer
        open={Boolean(selected)}
        onClose={() => setSelected(null)}
        width={680}
        title={feedback?.title ?? '反馈详情'}
        subtitle={
          feedback
            ? `#${feedback.number} · ${formatDateTime(feedback.createdAt)} · ${feedback.device?.sn ?? '未知设备'}`
            : '加载中'
        }
        footer={
          canReply ? (
            <div className="px-4 py-3">
              <div className="mb-2 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setInternal(false)}
                  className={cn(
                    'rounded-full px-2.5 py-1 text-[11px] transition',
                    !internal ? 'bg-brand-soft text-brand-strong' : 'text-muted hover:bg-surface-3',
                  )}
                >
                  回复用户
                </button>
                <button
                  type="button"
                  onClick={() => setInternal(true)}
                  className={cn(
                    'rounded-full px-2.5 py-1 text-[11px] transition',
                    internal ? 'bg-warn-soft text-warn' : 'text-muted hover:bg-surface-3',
                  )}
                >
                  内部备注
                </button>
                <span className="ml-auto text-[10px] text-faint">
                  {internal ? '仅控制台成员可见' : '回复后学生可在客户端继续补充说明'}
                </span>
              </div>
              <div className="flex items-end gap-2">
                <Textarea
                  value={reply}
                  onChange={(event) => setReply(event.target.value)}
                  placeholder={internal ? '记录排查结论、待办或与用户沟通的要点…' : '回复这位同学…'}
                  rows={2}
                  maxLength={2000}
                  className={internal ? 'border-warn/30 bg-warn-soft/30' : ''}
                  onKeyDown={(event) => {
                    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                      event.preventDefault()
                      void sendReply()
                    }
                  }}
                />
                <Button
                  onClick={() => void sendReply()}
                  loading={sending}
                  disabled={!reply.trim()}
                  icon={<Send size={13} />}
                  className="mb-0.5"
                >
                  {internal ? '保存备注' : '发送'}
                </Button>
              </div>
              <div className="mt-1 text-[10px] text-faint">⌘ / Ctrl + Enter 快速发送</div>
            </div>
          ) : (
            <div className="px-4 py-3 text-[11.5px] text-faint">当前角色只能查看反馈，不能回复或添加备注。</div>
          )
        }
      >
        {detail.loading && !detail.data ? (
          <div className="space-y-3 p-5">
            <Skeleton className="h-16 w-full rounded-xl" />
            <Skeleton className="h-32 w-full rounded-xl" />
            <Skeleton className="h-24 w-full rounded-xl" />
          </div>
        ) : feedback ? (
          <div className="p-5">
            {/* 元信息 */}
            <div className="rounded-xl border border-line bg-surface-2/70 p-3">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={(FEEDBACK_TYPE[feedback.type] ?? FEEDBACK_TYPE.other!).tone}>
                  {(FEEDBACK_TYPE[feedback.type] ?? FEEDBACK_TYPE.other!).label}
                </Badge>
                {feedback.toolTitle ? <Badge tone="neutral">{feedback.toolTitle}</Badge> : null}
                <Badge tone="neutral">v{feedback.appVersion ?? '未知'}</Badge>
                <Badge tone="neutral">{CHANNEL_LABELS[feedback.channel ?? ''] ?? feedback.channel}</Badge>
                {feedback.contact ? (
                  <span className="text-[10.5px] text-faint">联系方式：{feedback.contact}</span>
                ) : null}
              </div>

              <div className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
                <div>
                  <div className="mb-1 text-[10px] text-faint">类型</div>
                  {canManage ? (
                    <Select
                      value={feedback.type}
                      disabled={updating}
                      onChange={(event) => void updateField({ type: event.target.value }, '反馈类型已更新')}
                      className="h-8 text-[12px]"
                    >
                      {Object.entries(FEEDBACK_TYPE).map(([key, value]) => (
                        <option key={key} value={key}>
                          {value.label}
                        </option>
                      ))}
                    </Select>
                  ) : (
                    <Badge tone={(FEEDBACK_TYPE[feedback.type] ?? FEEDBACK_TYPE.other!).tone}>
                      {(FEEDBACK_TYPE[feedback.type] ?? FEEDBACK_TYPE.other!).label}
                    </Badge>
                  )}
                </div>
                <div>
                  <div className="mb-1 text-[10px] text-faint">状态</div>
                  {canManage && !feedback.mergedInto ? (
                    <Select
                      value={feedback.status}
                      disabled={updating}
                      onChange={(event) => void updateField({ status: event.target.value }, '状态已更新')}
                      className="h-8 text-[12px]"
                    >
                      {Object.entries(FEEDBACK_STATUS).map(([key, value]) => (
                        <option key={key} value={key}>
                          {value.label}
                        </option>
                      ))}
                    </Select>
                  ) : (
                    <div className="flex items-center gap-1.5">
                      <Badge tone={(FEEDBACK_STATUS[feedback.status] ?? FEEDBACK_STATUS.pending!).tone}>
                        {(FEEDBACK_STATUS[feedback.status] ?? FEEDBACK_STATUS.pending!).label}
                      </Badge>
                      {feedback.mergedInto ? (
                        <span className="text-[10px] text-faint">跟随 #{feedback.mergedIntoNumber}</span>
                      ) : null}
                    </div>
                  )}
                </div>
                <div>
                  <div className="mb-1 text-[10px] text-faint">优先级</div>
                  {canManage ? (
                    <Select
                      value={feedback.priority}
                      disabled={updating}
                      onChange={(event) => void updateField({ priority: event.target.value }, '优先级已更新')}
                      className="h-8 text-[12px]"
                    >
                      {Object.entries(FEEDBACK_PRIORITY).map(([key, value]) => (
                        <option key={key} value={key}>
                          {value.label}
                        </option>
                      ))}
                    </Select>
                  ) : (
                    <Badge tone={(FEEDBACK_PRIORITY[feedback.priority] ?? FEEDBACK_PRIORITY.normal!).tone}>
                      {(FEEDBACK_PRIORITY[feedback.priority] ?? FEEDBACK_PRIORITY.normal!).label}
                    </Badge>
                  )}
                </div>
                <div>
                  <div className="mb-1 text-[10px] text-faint">负责人</div>
                  {canManage ? (
                    <Select
                      value={feedback.assigneeId ?? ''}
                      disabled={updating}
                      onChange={(event) =>
                        void updateField({ assigneeId: event.target.value || null }, '负责人已更新')
                      }
                      className="h-8 text-[12px]"
                    >
                      <option value="">未指派</option>
                      {staff.map((member) => (
                        <option key={member.id} value={member.id}>
                          {member.name}
                        </option>
                      ))}
                    </Select>
                  ) : (
                    <span className="text-[12px] text-ink">{unassigned?.name ?? '未指派'}</span>
                  )}
                </div>
              </div>

              <div className="mt-3 flex flex-wrap items-center gap-1.5">
                <Tag size={11} className="text-faint" />
                {feedback.tags.length === 0 ? (
                  <span className="text-[10.5px] text-faint">暂无标签</span>
                ) : (
                  feedback.tags.map((tag) => (
                    <span key={tag} className="rounded bg-surface px-1.5 py-0.5 text-[10px] text-muted">
                      {tag}
                    </span>
                  ))
                )}
                {canManage ? (
                  <button
                    type="button"
                    onClick={() => {
                      setTagText(feedback.tags.join('，'))
                      setTagOpen(true)
                    }}
                    className="ml-1 text-[10.5px] text-brand hover:text-brand-strong"
                  >
                    编辑
                  </button>
                ) : null}
              </div>

              {feedback.mergedIntoNumber ? (
                <div className="mt-3 rounded-xl border border-violet/30 bg-violet-soft/45 p-2.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <GitCommitHorizontal size={12} className="text-violet" />
                    <span className="text-[11.5px] text-ink">
                      已链接并合并到{' '}
                      <span className="font-mono">#{feedback.mergedIntoNumber}</span>
                      {feedback.mergedIntoTitle ? `「${feedback.mergedIntoTitle}」` : ''}
                    </span>
                    {feedback.mergedIntoStatus ? (
                      <Badge
                        tone={
                          (FEEDBACK_STATUS[feedback.mergedIntoStatus] ?? FEEDBACK_STATUS.pending!).tone
                        }
                      >
                        {(FEEDBACK_STATUS[feedback.mergedIntoStatus] ?? FEEDBACK_STATUS.pending!).label}
                      </Badge>
                    ) : null}
                  </div>
                  <p className="mt-1 text-[10.5px] text-faint">
                    客户端会显示「已链接到其他反馈 · 内容大致一致」的提示，进度与公开回复跟随目标反馈，可随时取消。
                  </p>
                  <div className="mt-1.5 flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        if (feedback.mergedInto) openFeedback(feedback.mergedInto)
                      }}
                      className="flex items-center gap-1 text-[10.5px] text-brand transition hover:text-brand-strong"
                    >
                      查看目标反馈
                      <ArrowRight size={11} />
                    </button>
                    {canManage ? (
                      <button
                        type="button"
                        onClick={() => void unlinkFeedback()}
                        disabled={unlinking}
                        className="flex items-center gap-1 text-[10.5px] text-danger transition hover:opacity-80 disabled:opacity-50"
                      >
                        <RotateCcw size={11} />
                        {unlinking ? '取消中…' : '取消合并'}
                      </button>
                    ) : null}
                  </div>
                </div>
              ) : (
                <div className="mt-3 rounded-xl border border-dashed border-line bg-surface-2/50 px-3 py-2">
                  <div className="flex items-center gap-1.5">
                    <GitCommitHorizontal size={12} className="text-faint" />
                    <span className="text-[11px] font-medium text-ink">关联并合并重复反馈</span>
                    {feedback.mergedCount > 0 ? (
                      <span className="text-[10px] text-muted">已合并 {feedback.mergedCount} 条</span>
                    ) : null}
                    {canManage ? (
                      <button
                        type="button"
                        onClick={() => {
                          setLinkNumber('')
                          setLinkOpen(true)
                        }}
                        className="ml-auto rounded-full border border-line px-2 py-0.5 text-[10px] text-brand transition hover:bg-surface-3 hover:text-brand-strong"
                      >
                        关联其他反馈
                      </button>
                    ) : null}
                  </div>
                  <p className="mt-1 text-[10px] leading-4 text-faint">
                    用户重复提交、内容基本一致的，可以在回复里写 #编号 后一键链接；合并后客户端会显示链接提示，进度同步跟随目标反馈。
                  </p>
                </div>
              )}

              {feedback.device ? (
                <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-line/70 pt-2.5">
                  <Monitor size={12} className="text-faint" />
                  <Link
                    to={`/telemetry/devices/${encodeURIComponent(feedback.device.sn)}`}
                    className="font-mono text-[11.5px] text-ink transition hover:text-brand"
                    title="打开设备详情"
                  >
                    {feedback.device.sn}
                  </Link>
                  <span className="text-[10px] text-faint">
                    {[feedback.device.model, feedback.device.grade, feedback.device.className]
                      .filter(Boolean)
                      .join(' · ') || '未登记型号与年级'}
                  </span>
                </div>
              ) : null}

              {canDeleteMessage ? (
                <div className="mt-2 flex justify-end">
                  <button
                    type="button"
                    onClick={() => {
                      setDeleteFeedbackInput('')
                      setDeleteFeedbackOpen(true)
                    }}
                    className="flex items-center gap-1 text-[10px] text-faint/70 transition hover:text-danger"
                    title="删除整条反馈（需要输入编号确认）"
                  >
                    <Trash2 size={10} />
                    删除这条反馈
                  </button>
                </div>
              ) : null}
            </div>

            {/* 对话 */}
            <div className="mt-5">
              <div className="mb-3 flex flex-wrap items-center gap-2 text-[11px] font-medium uppercase tracking-wide text-faint">
                <MessageSquare size={12} />
                对话记录
                <span className="text-[10px] normal-case tracking-normal text-faint">（{messages.length} 条）</span>
                {feedback.supplementCount > 0 ? (
                  <span className="rounded bg-blue-soft px-1.5 py-0.5 text-[9.5px] normal-case tracking-normal text-info">
                    学生补充 {feedback.supplementCount} 次
                  </span>
                ) : null}
                {lastSpeaker ? (
                  <span
                    className={cn(
                      'ml-auto flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] normal-case tracking-normal',
                      lastSpeaker.authorType === 'staff'
                        ? 'bg-surface-2 text-faint'
                        : 'bg-warn-soft text-warn',
                    )}
                  >
                    <span
                      className={cn(
                        'h-1.5 w-1.5 rounded-full',
                        lastSpeaker.authorType === 'staff' ? 'bg-positive' : 'bg-warn',
                      )}
                    />
                    {lastSpeaker.authorType === 'staff'
                      ? '已回复，等学生补充'
                      : '学生已补充，等你回复'}
                  </span>
                ) : null}
              </div>
              <div className="space-y-3.5">
                {messages.map((message) => {
                  if (message.authorType === 'system') {
                    return (
                      <div key={message.id} className="flex justify-center">
                        <span className="rounded-full bg-surface-2 px-2.5 py-0.5 text-[10px] text-faint">
                          {message.body} · {relativeTime(message.createdAt)}
                        </span>
                      </div>
                    )
                  }
                  const isStaff = message.authorType === 'staff'
                  const isInternal = message.internal
                  const candidate =
                    isStaff && !isInternal ? linkCandidateFor(message.body) : null
                  return (
                    <div
                      key={message.id}
                      className={cn('flex gap-2.5', isStaff && !isInternal ? 'flex-row-reverse' : '')}
                    >
                      <Avatar
                        name={message.authorName}
                        color={message.authorColor ?? (isStaff ? '#3F6E5A' : '#546E7A')}
                        size={28}
                      />
                      <div className={cn('min-w-0 max-w-[86%]', isStaff && !isInternal ? 'items-end text-right' : '')}>
                        <div
                          className={cn(
                            'mb-1 flex items-center gap-2 text-[10.5px]',
                            isStaff && !isInternal ? 'justify-end' : '',
                          )}
                        >
                          <span className="font-medium text-ink">{message.authorName}</span>
                          {message.supplement ? (
                            <span className="rounded bg-blue-soft px-1 py-0.5 text-[9px] text-info">
                              补充说明
                            </span>
                          ) : null}
                          {isInternal ? (
                            <span className="rounded bg-warn-soft px-1 py-0.5 text-[9px] text-warn">内部备注</span>
                          ) : null}
                          <span className="text-faint" title={formatDateTime(message.createdAt)}>
                            {relativeTime(message.createdAt)}
                          </span>
                          {canDeleteMessage ? (
                            <button
                              type="button"
                              aria-label="删除这条留言"
                              title="删除这条留言"
                              onClick={() => setDeleteMessage(message)}
                              className="rounded p-0.5 text-faint transition hover:bg-danger-soft hover:text-danger"
                            >
                              <Trash2 size={11} />
                            </button>
                          ) : null}
                        </div>
                        <div
                          className={cn(
                            'whitespace-pre-wrap rounded-xl px-3.5 py-2.5 text-left text-[12.5px] leading-6',
                            isInternal
                              ? 'border border-dashed border-warn/35 bg-warn-soft/40 text-ink'
                              : isStaff
                                ? 'bg-brand-soft text-ink'
                                : 'border border-line bg-surface-2 text-ink',
                          )}
                        >
                          {message.body}
                        </div>
                        {candidate ? (
                          <div className="mt-1.5 flex justify-end">
                            <button
                              type="button"
                              onClick={() => void linkFeedback({ targetId: candidate.target.id })}
                              disabled={linking}
                              title={`把这条反馈链接并合并到 #${candidate.number}「${candidate.target.title}」`}
                              className="flex max-w-full items-center gap-1 rounded-full border border-violet/30 bg-violet-soft px-2 py-0.5 text-[10px] text-violet transition hover:opacity-80 disabled:opacity-50"
                            >
                              <GitCommitHorizontal size={10} className="shrink-0" />
                              <span className="truncate">
                                引用 #{candidate.number}「{candidate.target.title}」· 链接并合并
                              </span>
                            </button>
                          </div>
                        ) : null}
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>

            <div className="mt-5 flex items-center gap-2 rounded-lg border border-line bg-surface-2 px-3 py-2 text-[10.5px] text-faint">
              <UserRound size={12} />
              用户侧只能看到公开回复；内部备注不会同步到客户端。学生在你回复后可以补充说明，补充后会重新打开这条反馈。
            </div>
          </div>
        ) : (
          <EmptyState title="反馈详情加载失败" description="请关闭抽屉后重试。" />
        )}
      </Drawer>

      <Modal
        open={Boolean(deleteMessage)}
        onClose={() => setDeleteMessage(null)}
        title="删除这条留言"
        description="删除后不可恢复，客户端与后台的对话记录里都会移除这条留言。"
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setDeleteMessage(null)}>
              取消
            </Button>
            <Button
              variant="danger"
              size="sm"
              icon={<Trash2 size={12} />}
              loading={deletingMessage}
              onClick={() => void removeMessage()}
            >
              确认删除
            </Button>
          </>
        }
      >
        {deleteMessage ? (
          <div className="rounded-xl border border-line bg-surface-2 p-3.5">
            <div className="mb-1.5 flex items-center gap-2 text-[10.5px] text-faint">
              <span className="font-medium text-ink">{deleteMessage.authorName}</span>
              <span>{formatDateTime(deleteMessage.createdAt)}</span>
              {deleteMessage.internal ? (
                <span className="rounded bg-warn-soft px-1 py-0.5 text-[9px] text-warn">内部备注</span>
              ) : null}
            </div>
            <p className="max-h-[220px] overflow-y-auto whitespace-pre-wrap text-[12px] leading-6 text-ink">
              {deleteMessage.body}
            </p>
          </div>
        ) : null}
      </Modal>

      <Modal
        open={deleteFeedbackOpen}
        onClose={() => setDeleteFeedbackOpen(false)}
        title="删除整条反馈"
        description="删除后不可恢复：这条反馈的对话、公开回复与内部备注都会一起移除，客户端也查不到它。"
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setDeleteFeedbackOpen(false)}>
              取消
            </Button>
            <Button
              variant="danger"
              size="sm"
              icon={<Trash2 size={12} />}
              loading={deletingFeedback}
              disabled={
                !feedback ||
                deleteFeedbackInput.trim().toUpperCase() !== feedback.number
              }
              onClick={() => void removeFeedback()}
            >
              确认删除
            </Button>
          </>
        }
      >
        {feedback ? (
          <div className="space-y-3">
            <div className="rounded-xl border border-danger/30 bg-danger-soft/50 p-3.5 text-[12px] leading-5 text-danger">
              这是不可恢复的操作。如果只是想隐藏某条回复，请使用对话里的单条留言删除。
            </div>
            <div className="rounded-xl border border-line bg-surface-2 p-3 text-[12px] text-muted">
              <div className="font-medium text-ink">#{feedback.number} · {feedback.title}</div>
              <div className="mt-0.5">
                {feedback.device?.sn ?? '未知设备'} · {messages.length} 条对话
              </div>
            </div>
            <Field
              label={`输入反馈编号 #${feedback.number} 以确认`}
              hint="区分大小写不敏感；编号在反馈标题左侧。"
            >
              <Input
                value={deleteFeedbackInput}
                onChange={(event) => setDeleteFeedbackInput(event.target.value)}
                placeholder={feedback.number}
                autoFocus
              />
            </Field>
          </div>
        ) : null}
      </Modal>

      <Modal
        open={linkOpen}
        onClose={() => setLinkOpen(false)}
        title="关联并合并其他反馈"
        description="用于用户重复提交、内容基本一致的反馈。合并后这条反馈的进度与公开回复跟随目标反馈，客户端会显示链接提示，也可以随时取消。"
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setLinkOpen(false)}>
              取消
            </Button>
            <Button
              size="sm"
              icon={<GitCommitHorizontal size={12} />}
              loading={linking}
              disabled={!linkNumber.trim()}
              onClick={() => void linkFeedback({ number: linkNumber.trim() })}
            >
              链接并合并
            </Button>
          </>
        }
      >
        <Input
          value={linkNumber}
          onChange={(event) => setLinkNumber(event.target.value)}
          placeholder="#A1B2C3"
          autoFocus
          onKeyDown={(event) => {
            if (event.key === 'Enter' && linkNumber.trim()) {
              event.preventDefault()
              void linkFeedback({ number: linkNumber.trim() })
            }
          }}
        />
        <p className="mt-2 text-[10.5px] text-faint">
          编号就是反馈标题左侧的 6 位字母数字；管理员回复里写「#编号」，这里也会自动出现「链接并合并」入口。
        </p>
      </Modal>

      <Modal
        open={tagOpen}
        onClose={() => setTagOpen(false)}
        title="编辑标签"
        description="用逗号或空格分隔，最多 8 个，方便后续筛选。"
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setTagOpen(false)}>
              取消
            </Button>
            <Button
              size="sm"
              loading={updating}
              onClick={() => {
                const tags = tagText
                  .split(/[，,\s]+/)
                  .map((tag) => tag.trim())
                  .filter(Boolean)
                void updateField({ tags }, '标签已更新').then(() => setTagOpen(false))
              }}
            >
              保存标签
            </Button>
          </>
        }
      >
        <Input
          value={tagText}
          onChange={(event) => setTagText(event.target.value)}
          placeholder="例如：函数编辑器，性能，1.2.0"
          autoFocus
        />
      </Modal>

      <div className="mt-3 flex items-center justify-between text-[10.5px] text-faint">
        <span>
          反馈来自客户端「设置 → 意见反馈」，设备 SN 用于定位问题，不包含学生姓名；重复反馈可用 #编号 引用合并。
        </span>
        <span className="flex items-center gap-1.5" style={{ color: toneStyle('neutral').color }}>
          <span className="h-1.5 w-1.5 rounded-full bg-positive" />
          自动回复未启用
        </span>
      </div>
    </div>
  )
}
