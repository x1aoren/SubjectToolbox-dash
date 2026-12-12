import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  FolderPlus,
  FolderTree,
  PencilLine,
  Plus,
  SlidersHorizontal,
  Trash2,
  Users,
  X,
} from 'lucide-react'
import { del, patch, post } from '../lib/api'
import { errorMessage, useAuth, useToast } from '../lib/app-context'
import { useApi, useDebounced } from '../lib/useApi'
import { DEVICE_STATUS, formatDateTime, formatNumber, relativeTime } from '../lib/format'
import type {
  DeviceGroup,
  DeviceGroupDetailResponse,
  DeviceGroupListResponse,
  GroupMember,
} from '../lib/types'
import {
  Badge,
  Button,
  Card,
  CardHeader,
  Drawer,
  EmptyState,
  Field,
  Input,
  Modal,
  SearchInput,
  Select,
  Skeleton,
  Textarea,
} from '../components/ui'

const TONE_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'brand', label: '墨绿' },
  { value: 'blue', label: '蓝色' },
  { value: 'violet', label: '紫色' },
  { value: 'green', label: '绿色' },
  { value: 'amber', label: '琥珀' },
  { value: 'gray', label: '灰色' },
]

const TONE_VARS: Record<string, string> = {
  brand: 'var(--brand)',
  blue: 'var(--info)',
  violet: 'var(--violet)',
  green: 'var(--positive)',
  amber: 'var(--warn)',
  gray: 'var(--faint)',
}

function toneVar(value: string): string {
  return TONE_VARS[value] ?? 'var(--brand)'
}

export function DeviceGroupsPage(): React.JSX.Element {
  const { can } = useAuth()
  const { toast } = useToast()
  const list = useApi<DeviceGroupListResponse>('/api/groups')
  const [editOpen, setEditOpen] = useState(false)
  const [editing, setEditing] = useState<DeviceGroup | null>(null)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [tone, setTone] = useState('brand')
  const [saving, setSaving] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<DeviceGroup | null>(null)
  const [deleting, setDeleting] = useState(false)

  const [memberGroup, setMemberGroup] = useState<DeviceGroup | null>(null)
  const [memberSearch, setMemberSearch] = useState('')
  const debouncedSearch = useDebounced(memberSearch, 250)
  const detail = useApi<DeviceGroupDetailResponse>(
    memberGroup ? `/api/groups/${encodeURIComponent(memberGroup.id)}` : null,
  )
  const candidates = useApi<{ items: GroupMember[] }>(
    memberGroup
      ? `/api/groups/${encodeURIComponent(memberGroup.id)}/candidates?q=${encodeURIComponent(debouncedSearch)}`
      : null,
  )
  const [busySn, setBusySn] = useState<string | null>(null)

  const canManage = can('device.manage')
  const groups = list.data?.items ?? []
  const totalGrouped = groups.reduce((sum, item) => sum + item.deviceCount, 0)

  useEffect(() => {
    if (!memberGroup) return
    setMemberSearch('')
  }, [memberGroup])

  const openCreate = (): void => {
    setEditing(null)
    setName('')
    setDescription('')
    setTone('brand')
    setEditOpen(true)
  }

  const openEdit = (group: DeviceGroup): void => {
    setEditing(group)
    setName(group.name)
    setDescription(group.description)
    setTone(group.tone || 'brand')
    setEditOpen(true)
  }

  const saveGroup = async (): Promise<void> => {
    if (!name.trim()) {
      toast('分组名称不能为空', 'info')
      return
    }
    setSaving(true)
    try {
      if (editing) {
        await patch(`/api/groups/${encodeURIComponent(editing.id)}`, {
          name: name.trim(),
          description: description.trim(),
          tone,
        })
        toast('分组已更新', 'success')
      } else {
        await post('/api/groups', { name: name.trim(), description: description.trim(), tone })
        toast('分组已创建，可以把设备批量加入', 'success')
      }
      setEditOpen(false)
      list.reload()
    } catch (failure) {
      toast(errorMessage(failure), 'error')
    } finally {
      setSaving(false)
    }
  }

  const removeGroup = async (): Promise<void> => {
    if (!deleteTarget) return
    setDeleting(true)
    try {
      await del(`/api/groups/${encodeURIComponent(deleteTarget.id)}?confirm=1`)
      toast('分组已删除，成员回到未分组', 'success')
      setDeleteTarget(null)
      if (memberGroup?.id === deleteTarget.id) setMemberGroup(null)
      list.reload()
    } catch (failure) {
      toast(errorMessage(failure), 'error')
    } finally {
      setDeleting(false)
    }
  }

  const addMember = async (sn: string): Promise<void> => {
    if (!memberGroup) return
    setBusySn(sn)
    try {
      const result = await post<{ changed: number }>(
        `/api/groups/${encodeURIComponent(memberGroup.id)}/devices`,
        { sns: [sn] },
      )
      if (result.changed === 0) toast('这台设备已经在该分组', 'info')
      detail.reload()
      candidates.reload()
      list.reload()
    } catch (failure) {
      toast(errorMessage(failure), 'error')
    } finally {
      setBusySn(null)
    }
  }

  const removeMember = async (sn: string): Promise<void> => {
    if (!memberGroup) return
    setBusySn(sn)
    try {
      await del(`/api/groups/${encodeURIComponent(memberGroup.id)}/devices/${encodeURIComponent(sn)}`)
      detail.reload()
      candidates.reload()
      list.reload()
    } catch (failure) {
      toast(errorMessage(failure), 'error')
    } finally {
      setBusySn(null)
    }
  }

  return (
    <div className="animate-fade-in">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[23px] font-semibold leading-tight tracking-[-0.02em] text-ink">设备分组</h1>
          <p className="mt-1 text-[12.5px] text-muted">
            按班级、考场或使用场景把平板分组；分组可以单独下发工具开关，优先级低于单设备、高于全局。
          </p>
        </div>
        {canManage ? (
          <Button size="sm" icon={<FolderPlus size={13} />} onClick={openCreate}>
            新建分组
          </Button>
        ) : null}
      </div>

      <div className="mb-3 grid gap-3 sm:grid-cols-3">
        <Card className="px-4 py-3">
          <div className="kpi-label">分组</div>
          <div className="num mt-1 text-[20px] font-semibold text-ink">{formatNumber(groups.length)} 个</div>
        </Card>
        <Card className="px-4 py-3">
          <div className="kpi-label">已分组设备</div>
          <div className="num mt-1 text-[20px] font-semibold text-ink">{formatNumber(totalGrouped)} 台</div>
        </Card>
        <Card className="px-4 py-3">
          <div className="kpi-label">未分组设备</div>
          <div className="num mt-1 text-[20px] font-semibold text-ink">
            {formatNumber(list.data?.ungrouped ?? 0)} 台
          </div>
        </Card>
      </div>

      <Card className="overflow-hidden">
        <CardHeader
          title="分组列表"
          description="一台设备同时只属于一个分组；删除分组只解除归属，不会删除设备或遥测数据"
        />
        <div className="overflow-x-auto">
          <table className="table min-w-[880px]">
            <thead>
              <tr>
                <th>分组</th>
                <th className="text-right">设备</th>
                <th className="text-right">分组开关</th>
                <th>创建</th>
                <th className="w-[260px] text-right">操作</th>
              </tr>
            </thead>
            <tbody>
              {groups.map((group) => (
                <tr key={group.id}>
                  <td>
                    <div className="flex items-center gap-2.5">
                      <span
                        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg"
                        style={{
                          background: `color-mix(in srgb, ${toneVar(group.tone)} 12%, var(--surface))`,
                          color: toneVar(group.tone),
                        }}
                      >
                        <FolderTree size={15} />
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-[12.5px] font-medium text-ink">{group.name}</span>
                          {group.overrideCount > 0 ? (
                            <Badge tone="amber">{group.overrideCount} 项开关</Badge>
                          ) : null}
                        </div>
                        <div className="truncate text-[10.5px] text-faint">
                          {group.description || '未填写描述'}
                        </div>
                      </div>
                    </div>
                  </td>
                  <td className="num text-right text-[12px] text-ink">{group.deviceCount}</td>
                  <td className="num text-right text-[12px] text-muted">{group.overrideCount}</td>
                  <td className="text-[10.5px] text-faint">
                    {group.createdBy || '—'} · {relativeTime(group.createdAt)}
                  </td>
                  <td>
                    <div className="flex items-center justify-end gap-1">
                      <Button
                        variant="ghost"
                        size="xs"
                        icon={<Users size={12} />}
                        onClick={() => setMemberGroup(group)}
                      >
                        管理设备
                      </Button>
                      {can('config.view') ? (
                        <Link to={`/control/tools?scope=group&groupId=${encodeURIComponent(group.id)}`}>
                          <Button variant="ghost" size="xs" icon={<SlidersHorizontal size={12} />}>
                            分组开关
                          </Button>
                        </Link>
                      ) : null}
                      {canManage ? (
                        <>
                          <Button
                            variant="ghost"
                            size="xs"
                            icon={<PencilLine size={12} />}
                            onClick={() => openEdit(group)}
                          >
                            编辑
                          </Button>
                          <Button
                            variant="ghost"
                            size="xs"
                            icon={<Trash2 size={12} />}
                            className="text-faint hover:text-danger"
                            onClick={() => setDeleteTarget(group)}
                          >
                            删除
                          </Button>
                        </>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ))}
              {list.loading && !list.data
                ? Array.from({ length: 4 }, (_, index) => (
                    <tr key={index}>
                      <td colSpan={5}>
                        <Skeleton className="h-7 w-full" />
                      </td>
                    </tr>
                  ))
                : null}
            </tbody>
          </table>
        </div>
        {!list.loading && groups.length === 0 ? (
          <EmptyState
            icon={<FolderTree size={18} />}
            title="还没有分组"
            description="新建一个分组（例如「高一 1 班」「期中考试考场」），再到设备列表批量把平板加入。"
            action={
              canManage ? (
                <Button size="sm" icon={<Plus size={13} />} onClick={openCreate}>
                  新建分组
                </Button>
              ) : null
            }
          />
        ) : null}
      </Card>

      <div className="mt-3 text-[10.5px] leading-5 text-faint">
        分组级工具开关在「云端控制 → 工具开关」里切换到分组视图后调整，保存立即生效、不需要发布修订；
        设备详情会显示最终生效结果（单设备覆盖优先于分组）。
      </div>

      {/* 新建 / 编辑分组 */}
      <Modal
        open={editOpen}
        onClose={() => setEditOpen(false)}
        title={editing ? '编辑分组' : '新建分组'}
        description="分组名称用于后台识别，不会下发给客户端；客户端只收到合并后的工具开关。"
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setEditOpen(false)}>
              取消
            </Button>
            <Button size="sm" loading={saving} onClick={() => void saveGroup()}>
              {editing ? '保存' : '创建'}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="分组名称" required hint="例如：高一 1 班、期中考试考场、机房 A">
            <Input
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={40}
              autoFocus
              placeholder="高一 1 班"
            />
          </Field>
          <Field label="描述">
            <Textarea
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              rows={2}
              maxLength={120}
              placeholder="用途说明，仅后台可见"
            />
          </Field>
          <Field label="颜色">
            <Select value={tone} onChange={(event) => setTone(event.target.value)}>
              {TONE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
          </Field>
        </div>
      </Modal>

      {/* 删除分组 */}
      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title="删除分组"
        description="分组级工具开关会一并删除；成员设备回到「未分组」，设备本身与遥测数据不受影响。"
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setDeleteTarget(null)}>
              取消
            </Button>
            <Button
              variant="danger"
              size="sm"
              loading={deleting}
              icon={<Trash2 size={12} />}
              onClick={() => void removeGroup()}
            >
              确认删除
            </Button>
          </>
        }
      >
        {deleteTarget ? (
          <div className="rounded-xl border border-line bg-surface-2 p-3.5 text-[12px] leading-5 text-muted">
            分组「<span className="font-medium text-ink">{deleteTarget.name}</span>」当前有{' '}
            <span className="num text-ink">{deleteTarget.deviceCount}</span> 台设备、
            <span className="num text-ink">{deleteTarget.overrideCount}</span> 项分组级开关。
          </div>
        ) : null}
      </Modal>

      {/* 成员管理 */}
      <Drawer
        open={Boolean(memberGroup)}
        onClose={() => setMemberGroup(null)}
        width={640}
        title={memberGroup ? `${memberGroup.name} · 设备` : '分组设备'}
        subtitle={
          detail.data
            ? `${detail.data.devices.length} 台设备 · ${detail.data.group.overrideCount} 项分组开关`
            : '加载中'
        }
      >
        <div className="p-5">
          {canManage ? (
            <div className="rounded-xl border border-line bg-surface-2/70 p-3">
              <div className="mb-2 flex items-center gap-1.5 text-[11px] font-medium text-ink">
                <Plus size={12} /> 添加设备
              </div>
              <SearchInput
                value={memberSearch}
                onChange={setMemberSearch}
                placeholder="搜索 SN、型号、年级或班级"
              />
              <div className="mt-2 max-h-[220px] space-y-1 overflow-y-auto">
                {(candidates.data?.items ?? []).map((device) => (
                  <div
                    key={device.sn}
                    className="flex items-center gap-2 rounded-lg border border-line bg-surface px-2.5 py-1.5"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-mono text-[11.5px] text-ink">{device.sn}</div>
                      <div className="truncate text-[10px] text-faint">
                        {[device.model, device.studentName, device.grade, device.className]
                          .filter(Boolean)
                          .join(' · ') || '未登记型号'}
                        {device.groupName ? ` · 当前：${device.groupName}` : ''}
                      </div>
                    </div>
                    {device.groupName ? (
                      <Badge tone="amber">已在他组</Badge>
                    ) : null}
                    <Button
                      variant="outline"
                      size="xs"
                      loading={busySn === device.sn}
                      onClick={() => void addMember(device.sn)}
                    >
                      {device.groupName ? '移入' : '加入'}
                    </Button>
                  </div>
                ))}
                {candidates.loading && !candidates.data ? <Skeleton className="h-12 w-full" /> : null}
                {!candidates.loading && (candidates.data?.items.length ?? 0) === 0 ? (
                  <div className="py-4 text-center text-[11px] text-faint">
                    没有可加入的设备，换个关键词再试。
                  </div>
                ) : null}
              </div>
            </div>
          ) : null}

          <div className="mt-4 mb-2 flex items-center gap-2 text-[11px] font-medium uppercase tracking-wide text-faint">
            <Users size={12} /> 当前成员（{detail.data?.devices.length ?? 0}）
          </div>
          <div className="space-y-1.5">
            {(detail.data?.devices ?? []).map((device) => {
              const status = DEVICE_STATUS[device.status] ?? DEVICE_STATUS.stale!
              return (
                <div
                  key={device.sn}
                  className="flex items-center gap-2 rounded-lg border border-line px-2.5 py-2"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate font-mono text-[11.5px] text-ink">{device.sn}</span>
                      <Badge tone={status.tone} dot>
                        {status.label}
                      </Badge>
                    </div>
                    <div className="truncate text-[10px] text-faint">
                      {[device.model, device.studentName, device.grade, device.className]
                        .filter(Boolean)
                        .join(' · ') || '未登记型号'}
                      {' · '}
                      最近 {relativeTime(device.lastSeenAt)}
                    </div>
                  </div>
                  {canManage ? (
                    <Button
                      variant="ghost"
                      size="xs"
                      icon={<X size={11} />}
                      className="text-faint hover:text-danger"
                      loading={busySn === device.sn}
                      onClick={() => void removeMember(device.sn)}
                    >
                      移出
                    </Button>
                  ) : null}
                </div>
              )
            })}
            {detail.loading && !detail.data ? <Skeleton className="h-14 w-full" /> : null}
            {!detail.loading && (detail.data?.devices.length ?? 0) === 0 ? (
              <div className="py-6 text-center text-[11px] text-faint">这个分组还没有设备。</div>
            ) : null}
          </div>

          <div className="mt-4 flex items-center justify-between rounded-lg border border-line bg-surface-2 px-3 py-2 text-[10.5px] text-faint">
            <span>创建于 {formatDateTime(memberGroup?.createdAt)}</span>
            {memberGroup && can('config.view') ? (
              <Link
                to={`/control/tools?scope=group&groupId=${encodeURIComponent(memberGroup.id)}`}
                className="text-brand hover:text-brand-strong"
              >
                调整这个分组的工具开关 →
              </Link>
            ) : null}
          </div>
        </div>
      </Drawer>
    </div>
  )
}
