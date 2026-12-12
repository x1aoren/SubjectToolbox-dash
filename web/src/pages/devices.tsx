import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Download,
  FolderTree,
  PencilLine,
  RotateCcw,
  Tablet,
  X,
} from 'lucide-react'
import { useApi, useDebounced } from '../lib/useApi'
import { useAuth, useToast, errorMessage } from '../lib/app-context'
import { patch, qs } from '../lib/api'
import {
  CHANNEL_LABELS,
  DEVICE_STATUS,
  formatNumber,
  formatRelative,
  relativeTime,
} from '../lib/format'
import type { DeviceGroupListResponse, DeviceListResponse } from '../lib/types'
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  Input,
  Modal,
  Pagination,
  SearchInput,
  Select,
  Skeleton,
  cn,
} from '../components/ui'

const GRADE_OPTIONS = ['高一', '高二', '高三']

export function DevicesPage(): React.JSX.Element {
  const { can } = useAuth()
  const { toast } = useToast()
  const navigate = useNavigate()
  const [q, setQ] = useState('')
  const debouncedQ = useDebounced(q, 300)
  const [version, setVersion] = useState('')
  const [channel, setChannel] = useState('')
  const [grade, setGrade] = useState('')
  const [className, setClassName] = useState('')
  const [groupId, setGroupId] = useState('')
  const [activity, setActivity] = useState('')
  const [sort, setSort] = useState('lastSeen')
  const [page, setPage] = useState(1)

  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [profileOpen, setProfileOpen] = useState(false)
  const [applyGrade, setApplyGrade] = useState(false)
  const [applyClass, setApplyClass] = useState(true)
  const [batchGrade, setBatchGrade] = useState('')
  const [batchClass, setBatchClass] = useState('')
  const [applyName, setApplyName] = useState(false)
  const [batchName, setBatchName] = useState('')
  const [applyRemark, setApplyRemark] = useState(false)
  const [batchRemark, setBatchRemark] = useState('')
  const [groupOpen, setGroupOpen] = useState(false)
  const [batchGroupId, setBatchGroupId] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    setPage(1)
  }, [debouncedQ, version, channel, grade, className, groupId, activity, sort])

  useEffect(() => {
    setSelected(new Set())
  }, [debouncedQ, version, channel, grade, className, groupId, activity, sort, page])

  const path = useMemo(
    () =>
      `/api/devices${qs({
        q: debouncedQ,
        version,
        channel,
        grade,
        className,
        groupId,
        activity,
        sort,
        page,
        pageSize: 20,
      })}`,
    [debouncedQ, version, channel, grade, className, groupId, activity, sort, page],
  )
  const { data, loading, error, reload } = useApi<DeviceListResponse>(path)
  const groupsApi = useApi<DeviceGroupListResponse>('/api/groups')

  const facets = data?.facets
  const totalDevices = facets ? facets.versions.reduce((sum, item) => sum + item.count, 0) : 0
  const onlineCount = data?.items.filter((item) => item.status === 'online').length ?? 0
  const hasFilters = Boolean(q || version || channel || grade || className || groupId || activity)
  const canManage = can('device.manage')
  const pageItems = data?.items ?? []
  const allSelected = pageItems.length > 0 && pageItems.every((device) => selected.has(device.sn))

  const toggleOne = (sn: string): void => {
    setSelected((previous) => {
      const next = new Set(previous)
      if (next.has(sn)) next.delete(sn)
      else next.add(sn)
      return next
    })
  }

  const toggleAll = (): void => {
    setSelected((previous) => {
      const next = new Set(previous)
      if (allSelected) {
        for (const device of pageItems) next.delete(device.sn)
      } else {
        for (const device of pageItems) next.add(device.sn)
      }
      return next
    })
  }

  const saveProfile = async (): Promise<void> => {
    if (!applyGrade && !applyClass && !applyName && !applyRemark) {
      toast('请先勾选要修改的字段', 'info')
      return
    }
    setSaving(true)
    try {
      const body: Record<string, unknown> = { sns: [...selected] }
      if (applyGrade) body.grade = batchGrade
      if (applyClass) body.className = batchClass.trim()
      if (applyName) body.studentName = batchName.trim()
      if (applyRemark) body.remark = batchRemark.trim()
      const result = await patch<{ changed: number }>('/api/devices/batch', body)
      toast(`已更新 ${result.changed} 台设备的档案`, 'success')
      setProfileOpen(false)
      setSelected(new Set())
      reload()
    } catch (failure) {
      toast(errorMessage(failure), 'error')
    } finally {
      setSaving(false)
    }
  }

  const saveGroup = async (): Promise<void> => {
    setSaving(true)
    try {
      const result = await patch<{ changed: number }>('/api/devices/batch', {
        sns: [...selected],
        groupId: batchGroupId || null,
      })
      toast(
        batchGroupId
          ? `已把 ${result.changed} 台设备加入「${groupsApi.data?.items.find((item) => item.id === batchGroupId)?.name ?? '分组'}」`
          : `已把 ${result.changed} 台设备移出分组`,
        'success',
      )
      setGroupOpen(false)
      setSelected(new Set())
      reload()
      groupsApi.reload()
    } catch (failure) {
      toast(errorMessage(failure), 'error')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="animate-fade-in">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[23px] font-semibold leading-tight tracking-[-0.02em] text-ink">设备</h1>
          <p className="mt-1 text-[12.5px] text-muted">
            共 {formatNumber(totalDevices)} 台在册平板 · 本页 {onlineCount} 台在线
          </p>
        </div>
        <div className="flex items-center gap-2">
          {can('telemetry.export') ? (
            <a href="/api/export/devices.csv">
              <Button variant="outline" size="sm" icon={<Download size={13} />}>
                导出 CSV
              </Button>
            </a>
          ) : null}
        </div>
      </div>

      <Card className="mb-3 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <SearchInput
            value={q}
            onChange={setQ}
            placeholder="搜索 SN、型号、姓名或班级"
            className="w-full sm:w-[248px]"
          />
          <Select value={version} onChange={(event) => setVersion(event.target.value)} className="w-[126px]">
            <option value="">全部版本</option>
            {(facets?.versions ?? []).map((item) => (
              <option key={item.version} value={item.version}>
                {item.version}（{item.count}）
              </option>
            ))}
          </Select>
          <Select value={channel} onChange={(event) => setChannel(event.target.value)} className="w-[112px]">
            <option value="">全部渠道</option>
            {(facets?.channels ?? []).map((item) => (
              <option key={item.channel} value={item.channel}>
                {CHANNEL_LABELS[item.channel] ?? item.channel}
              </option>
            ))}
          </Select>
          <Select value={grade} onChange={(event) => setGrade(event.target.value)} className="w-[108px]">
            <option value="">全部年级</option>
            {(facets?.grades ?? []).map((item) => (
              <option key={item.grade} value={item.grade}>
                {item.grade}
              </option>
            ))}
          </Select>
          <Select
            value={className}
            onChange={(event) => setClassName(event.target.value)}
            className="w-[104px]"
          >
            <option value="">全部班级</option>
            {(facets?.classes ?? []).map((item) => (
              <option key={item.name} value={item.name}>
                {item.name}（{item.count}）
              </option>
            ))}
          </Select>
          <Select value={groupId} onChange={(event) => setGroupId(event.target.value)} className="w-[132px]">
            <option value="">全部分组</option>
            <option value="none">未分组</option>
            {(facets?.groups ?? []).map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}（{item.count}）
              </option>
            ))}
          </Select>
          <Select value={activity} onChange={(event) => setActivity(event.target.value)} className="w-[116px]">
            <option value="">全部状态</option>
            <option value="online">在线</option>
            <option value="active">今日活跃</option>
            <option value="stale">已离线</option>
          </Select>
          <Select value={sort} onChange={(event) => setSort(event.target.value)} className="w-[126px]">
            <option value="lastSeen">最近活跃</option>
            <option value="opens">工具调用</option>
            <option value="sessions">会话数</option>
            <option value="firstSeen">首次活跃</option>
            <option value="grade">按年级班级</option>
          </Select>
          {hasFilters ? (
            <Button
              variant="ghost"
              size="sm"
              icon={<RotateCcw size={12} />}
              onClick={() => {
                setQ('')
                setVersion('')
                setChannel('')
                setGrade('')
                setClassName('')
                setGroupId('')
                setActivity('')
                setSort('lastSeen')
              }}
            >
              重置
            </Button>
          ) : null}
          <span className="ml-auto hidden text-[11px] text-faint sm:block">
            共 {formatNumber(data?.total ?? 0)} 条结果
          </span>
        </div>
      </Card>

      {canManage && selected.size > 0 ? (
        <Card className="mb-3 flex flex-wrap items-center gap-2 border-brand/30 bg-brand-soft/40 px-3 py-2.5">
          <span className="text-[12px] font-medium text-brand-strong">已选 {selected.size} 台设备</span>
          <Button
            variant="outline"
            size="xs"
            icon={<PencilLine size={12} />}
            onClick={() => {
              setApplyGrade(false)
              setApplyClass(true)
              setApplyName(false)
              setApplyRemark(false)
              setBatchGrade('')
              setBatchClass('')
              setBatchName('')
              setBatchRemark('')
              setProfileOpen(true)
            }}
          >
            批量修改档案
          </Button>
          <Button
            variant="outline"
            size="xs"
            icon={<FolderTree size={12} />}
            onClick={() => {
              setBatchGroupId('')
              setGroupOpen(true)
            }}
          >
            加入分组
          </Button>
          <Button
            variant="ghost"
            size="xs"
            icon={<X size={12} />}
            className="ml-auto"
            onClick={() => setSelected(new Set())}
          >
            取消选择
          </Button>
        </Card>
      ) : null}

      {error ? (
        <Card>
          <EmptyState
            title="设备列表加载失败"
            description={error.message}
            action={
              <Button variant="outline" onClick={reload}>
                重新加载
              </Button>
            }
          />
        </Card>
      ) : (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="table table-clickable min-w-[1140px]">
              <thead>
                <tr>
                  {canManage ? (
                    <th className="w-[34px] pr-0">
                      <input
                        type="checkbox"
                        aria-label="全选本页设备"
                        checked={allSelected}
                        onChange={toggleAll}
                        className="h-3.5 w-3.5 cursor-pointer accent-[var(--brand)]"
                      />
                    </th>
                  ) : null}
                  <th>设备</th>
                  <th>年级 / 班级</th>
                  <th>分组</th>
                  <th>版本</th>
                  <th>渠道</th>
                  <th className="text-right">会话</th>
                  <th className="text-right">工具调用</th>
                  <th className="text-right">反馈</th>
                  <th>最近活跃</th>
                  <th>状态</th>
                </tr>
              </thead>
              <tbody>
                {loading && !data
                  ? Array.from({ length: 8 }, (_, index) => (
                      <tr key={index}>
                        <td colSpan={canManage ? 11 : 10}>
                          <Skeleton className="h-7 w-full" />
                        </td>
                      </tr>
                    ))
                  : pageItems.map((device) => {
                      const status = DEVICE_STATUS[device.status] ?? DEVICE_STATUS.stale!
                      const activeContentVersion = data?.activeContentVersion ?? 0
                      const contentBehind =
                        device.contentVersion > 0 &&
                        activeContentVersion > 0 &&
                        device.contentVersion < activeContentVersion
                      return (
                        <tr
                          key={device.sn}
                          className={cn(selected.has(device.sn) && 'bg-brand-soft/40')}
                          onClick={() => navigate(`/telemetry/devices/${encodeURIComponent(device.sn)}`)}
                        >
                          {canManage ? (
                            <td className="pr-0" onClick={(event) => event.stopPropagation()}>
                              <input
                                type="checkbox"
                                aria-label={`选择 ${device.sn}`}
                                checked={selected.has(device.sn)}
                                onChange={() => toggleOne(device.sn)}
                                className="h-3.5 w-3.5 cursor-pointer accent-[var(--brand)]"
                              />
                            </td>
                          ) : null}
                          <td>
                            <div className="flex items-center gap-2.5">
                              <span className="icon-tile bg-surface-3 text-muted">
                                <Tablet size={15} strokeWidth={1.7} />
                              </span>
                              <div className="min-w-0">
                                <div className="truncate font-mono text-[12.5px] font-medium text-ink">
                                  {device.sn}
                                </div>
                                <div className="flex items-center gap-1.5">
                                  <span className="truncate text-[10.5px] text-faint">
                                    {[device.manufacturer, device.model].filter(Boolean).join(' ') || '未登记型号'}
                                  </span>
                                  {device.overrideCount > 0 ? (
                                    <span className="rounded bg-warn-soft px-1 text-[9px] text-warn">
                                      {device.overrideCount} 项单独控制
                                    </span>
                                  ) : null}
                                </div>
                              </div>
                            </div>
                          </td>
                          <td>
                            <div className="max-w-[210px] space-y-0.5">
                              {device.studentName ? (
                                <div className="truncate text-[12px] font-medium text-ink">
                                  {device.studentName}
                                </div>
                              ) : null}
                              <div
                                className={cn(
                                  'truncate',
                                  device.studentName
                                    ? 'text-[11px] text-muted'
                                    : 'text-[12px] text-ink',
                                )}
                              >
                                {[device.grade, device.className].filter(Boolean).join(' · ') ||
                                  '未填写年级班级'}
                              </div>
                              {device.remark ? (
                                <div
                                  className="truncate text-[10px] text-faint"
                                  title={device.remark}
                                >
                                  {device.remark}
                                </div>
                              ) : null}
                            </div>
                          </td>
                          <td>
                            {device.groupName ? (
                              <Badge tone="brand">{device.groupName}</Badge>
                            ) : (
                              <span className="text-[11px] text-faint">未分组</span>
                            )}
                          </td>
                          <td>
                            <span className="num text-[12px] text-ink">{device.appVersion}</span>
                            <div className="text-[10px] text-faint">{device.osVersion}</div>
                            <div className={`text-[10px] ${contentBehind ? 'text-warn' : 'text-faint'}`}>
                              内容 {device.contentVersion > 0 ? `v${device.contentVersion}` : '未上报'}
                              {contentBehind
                                ? ` · 待更新 v${activeContentVersion}`
                                : device.contentVersion > 0
                                  ? ' · 最新'
                                  : ''}
                            </div>
                          </td>
                          <td>
                            <Badge tone={device.channel === 'beta' ? 'violet' : 'neutral'}>
                              {CHANNEL_LABELS[device.channel] ?? device.channel}
                            </Badge>
                          </td>
                          <td className="num text-right text-[12px] text-ink">
                            {formatNumber(device.totalSessions)}
                          </td>
                          <td className="num text-right text-[12px] text-ink">
                            {formatNumber(device.totalOpens)}
                          </td>
                          <td className="num text-right text-[12px] text-muted">
                            {device.feedbackCount > 0 ? device.feedbackCount : '—'}
                          </td>
                          <td>
                            <div className="text-[12px] text-ink" title={formatRelative(device.lastSeenAt)}>
                              {relativeTime(device.lastSeenAt)}
                            </div>
                            <div className="text-[10px] text-faint">
                              {relativeTime(device.firstSeenAt)}首次活跃
                            </div>
                          </td>
                          <td>
                            <Badge tone={status.tone} dot>
                              {status.label}
                            </Badge>
                          </td>
                        </tr>
                      )
                    })}
              </tbody>
            </table>
          </div>
          {!loading && pageItems.length === 0 ? (
            <EmptyState
              icon={<Tablet size={18} />}
              title="没有匹配的设备"
              description="换一个关键词，或清空筛选条件再试。"
            />
          ) : null}
          {data ? (
            <Pagination page={data.page} pageCount={data.pageCount} total={data.total} onChange={setPage} />
          ) : null}
        </Card>
      )}

      <div className="mt-3 text-[10.5px] text-faint">
        设备 SN 由客户端从硬件序列号或系统安装标识生成，统一用作遥测、配置与反馈的主键；
        年级、班级、姓名、备注与分组由后台维护（都不会下发给客户端），分组可单独下发工具开关
        （优先级：单设备 &gt; 分组 &gt; 全局）。
      </div>

      <Modal
        open={profileOpen}
        onClose={() => setProfileOpen(false)}
        title="批量修改设备档案"
        description={`将对已选的 ${selected.size} 台设备生效；不勾选的字段保持不变。`}
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setProfileOpen(false)}>
              取消
            </Button>
            <Button size="sm" loading={saving} onClick={() => void saveProfile()}>
              应用到 {selected.size} 台设备
            </Button>
          </>
        }
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="flex items-start gap-2 rounded-xl border border-line p-3">
            <input
              type="checkbox"
              checked={applyGrade}
              onChange={(event) => setApplyGrade(event.target.checked)}
              className="mt-0.5 h-3.5 w-3.5 accent-[var(--brand)]"
            />
            <span className="flex-1">
              <span className="block text-[12.5px] font-medium text-ink">修改年级</span>
              <Select
                value={batchGrade}
                disabled={!applyGrade}
                onChange={(event) => setBatchGrade(event.target.value)}
                className="mt-1.5 h-8 text-[12px]"
              >
                <option value="">未填写</option>
                {GRADE_OPTIONS.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </Select>
            </span>
          </label>
          <label className="flex items-start gap-2 rounded-xl border border-line p-3">
            <input
              type="checkbox"
              checked={applyClass}
              onChange={(event) => setApplyClass(event.target.checked)}
              className="mt-0.5 h-3.5 w-3.5 accent-[var(--brand)]"
            />
            <span className="flex-1">
              <span className="block text-[12.5px] font-medium text-ink">修改班级</span>
              <Input
                value={batchClass}
                disabled={!applyClass}
                onChange={(event) => setBatchClass(event.target.value)}
                placeholder="例如 3班、创新班；留空表示清空"
                maxLength={20}
                className="mt-1.5 h-8 text-[12px]"
              />
            </span>
          </label>
          <label className="flex items-start gap-2 rounded-xl border border-line p-3">
            <input
              type="checkbox"
              checked={applyName}
              onChange={(event) => setApplyName(event.target.checked)}
              className="mt-0.5 h-3.5 w-3.5 accent-[var(--brand)]"
            />
            <span className="flex-1">
              <span className="block text-[12.5px] font-medium text-ink">修改姓名</span>
              <Input
                value={batchName}
                disabled={!applyName}
                onChange={(event) => setBatchName(event.target.value)}
                placeholder="例如 张三；会覆盖所选设备的姓名"
                maxLength={40}
                className="mt-1.5 h-8 text-[12px]"
              />
            </span>
          </label>
          <label className="flex items-start gap-2 rounded-xl border border-line p-3">
            <input
              type="checkbox"
              checked={applyRemark}
              onChange={(event) => setApplyRemark(event.target.checked)}
              className="mt-0.5 h-3.5 w-3.5 accent-[var(--brand)]"
            />
            <span className="flex-1">
              <span className="block text-[12.5px] font-medium text-ink">修改备注</span>
              <Input
                value={batchRemark}
                disabled={!applyRemark}
                onChange={(event) => setBatchRemark(event.target.value)}
                placeholder="例如 期中考试考场；留空表示清空"
                maxLength={200}
                className="mt-1.5 h-8 text-[12px]"
              />
            </span>
          </label>
        </div>
      </Modal>

      <Modal
        open={groupOpen}
        onClose={() => setGroupOpen(false)}
        title="把设备加入分组"
        description={`将对已选的 ${selected.size} 台设备生效；一台设备同时只属于一个分组。`}
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setGroupOpen(false)}>
              取消
            </Button>
            <Button size="sm" loading={saving} onClick={() => void saveGroup()}>
              应用
            </Button>
          </>
        }
      >
        <Field label="目标分组" hint="选择「移出分组」会让这些设备回到未分组状态，分组级开关也随之不再生效。">
          <Select
            value={batchGroupId}
            onChange={(event) => setBatchGroupId(event.target.value)}
            className="h-9 text-[12.5px]"
          >
            <option value="">移出分组（未分组）</option>
            {(groupsApi.data?.items ?? []).map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}（{item.deviceCount} 台）
              </option>
            ))}
          </Select>
        </Field>
        {(groupsApi.data?.items.length ?? 0) === 0 ? (
          <p className="mt-2 text-[11px] text-faint">
            还没有创建分组。可以先到「设备分组」页新建，再回来批量加入。
          </p>
        ) : null}
      </Modal>
    </div>
  )
}
