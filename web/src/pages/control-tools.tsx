import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  CornerDownRight,
  FolderTree,
  Power,
  Rocket,
  RotateCcw,
  Save,
  Undo2,
} from 'lucide-react'
import { useAuth, useCatalog, useToast, errorMessage } from '../lib/app-context'
import { useDraftConfig } from '../lib/use-draft'
import { useApi } from '../lib/useApi'
import { del, put } from '../lib/api'
import {
  CHANNEL_LABELS,
  SUBJECT_NAMES,
  TOOL_KIND_META,
  relativeTime,
} from '../lib/format'
import type {
  DeviceGroupListResponse,
  GroupOverrideResponse,
  GroupOverrideTool,
  RemoteConfig,
} from '../lib/types'
import { ToolBadge } from '../lib/tool-icons'
import { PublishDialog, SaveBar } from '../components/publish-dialog'
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  Input,
  Modal,
  Segmented,
  Select,
  Skeleton,
  Switch,
  cn,
} from '../components/ui'

type Scope = 'global' | 'group'

export function ControlToolsPage(): React.JSX.Element {
  const { can } = useAuth()
  const { toolById, reloadCatalog } = useCatalog()
  const { toast } = useToast()
  const [searchParams] = useSearchParams()
  const { payload, draft, setDraft, dirty, saving, save, reset, reload, loading } = useDraftConfig()
  const [publishOpen, setPublishOpen] = useState(false)
  const [scope, setScope] = useState<Scope>(searchParams.get('scope') === 'group' ? 'group' : 'global')
  const groupsApi = useApi<DeviceGroupListResponse>('/api/groups')
  const [groupId, setGroupId] = useState(searchParams.get('groupId') ?? '')
  const groupOverrides = useApi<GroupOverrideResponse>(
    scope === 'group' && groupId ? `/api/groups/${encodeURIComponent(groupId)}/overrides` : null,
  )
  const [reasonDrafts, setReasonDrafts] = useState<Record<string, string>>({})
  const [updatingTool, setUpdatingTool] = useState<string | null>(null)
  const [clearGroupOpen, setClearGroupOpen] = useState(false)
  const [clearingGroup, setClearingGroup] = useState(false)

  const canEdit = can('config.edit')
  const canPublish = can('config.publish')
  const canGroupEdit = can('device.control')

  // 内容页刚发布的示意图要立刻出现在开关列表里，挂载时重新拉一次目录
  useEffect(() => {
    reloadCatalog()
  }, [reloadCatalog])

  // 从分组页跳进来时自动选中第一个分组，避免出现空白
  useEffect(() => {
    if (scope !== 'group') return
    if (groupId) return
    const first = groupsApi.data?.items[0]
    if (first) setGroupId(first.id)
  }, [scope, groupId, groupsApi.data])

  useEffect(() => {
    setReasonDrafts({})
  }, [groupId, scope])

  if (!draft) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-8 w-40" />
        <Skeleton className="h-[420px] w-full rounded-2xl" />
      </div>
    )
  }

  const updateTool = (toolId: string, patch: Partial<RemoteConfig['tools'][number]>): void => {
    if (!draft) return
    setDraft({
      ...draft,
      tools: draft.tools.map((tool) => (tool.toolId === toolId ? { ...tool, ...patch } : tool)),
    })
  }

  const toggleChannel = (toolId: string, channel: string): void => {
    const tool = draft.tools.find((item) => item.toolId === toolId)
    if (!tool) return
    const next = tool.channels.includes(channel)
      ? tool.channels.filter((item) => item !== channel)
      : [...tool.channels, channel]
    updateTool(toolId, { channels: next.length > 0 ? next : tool.channels })
  }

  // 层级排版：父工具一行，受管控的示意图子项紧跟在它下面。
  // 目录顺序是「主工具 + 子项」，平铺会让「细胞分裂图」跑到列表末尾，看不出它属于谁。
  const childrenByParent = new Map<string, Array<(typeof draft.tools)[number]>>()
  for (const tool of draft.tools) {
    const parentId = toolById.get(tool.toolId)?.parentId
    if (!parentId) continue
    const list = childrenByParent.get(parentId) ?? []
    list.push(tool)
    childrenByParent.set(parentId, list)
  }
  const childCountByParent = new Map<string, number>()
  const orderedRows: Array<{ tool: (typeof draft.tools)[number]; depth: 0 | 1 }> = []
  for (const tool of draft.tools) {
    if (toolById.get(tool.toolId)?.parentId) continue
    orderedRows.push({ tool, depth: 0 })
    const children = childrenByParent.get(tool.toolId) ?? []
    if (children.length > 0) childCountByParent.set(tool.toolId, children.length)
    for (const child of children) orderedRows.push({ tool: child, depth: 1 })
  }
  // 父工具不在目录里（理论上不会发生）时，子项降级成独立行，不能凭空消失
  for (const [parentId, children] of childrenByParent) {
    if (toolById.has(parentId)) continue
    for (const child of children) orderedRows.push({ tool: child, depth: 0 })
  }

  const enabledCount = draft.tools.filter((tool) => tool.enabled).length
  const publishChanges = payload?.status.changes ?? []
  const groups = groupsApi.data?.items ?? []
  const currentGroup = groups.find((group) => group.id === groupId) ?? null

  // 分组视图也按「父工具 → 示意图子项」排：目录顺序是主工具在前、子项在后，
  // 平铺会让「细胞分裂」「地球自转」这些二级条目掉到列表末尾，和全局视图不一致。
  const groupTools = groupOverrides.data?.tools ?? []
  const groupChildrenByParent = new Map<string, GroupOverrideTool[]>()
  for (const tool of groupTools) {
    if (!tool.parentId) continue
    const list = groupChildrenByParent.get(tool.parentId) ?? []
    list.push(tool)
    groupChildrenByParent.set(tool.parentId, list)
  }
  const groupChildCountByParent = new Map<string, number>()
  const orderedGroupRows: Array<{ tool: GroupOverrideTool; depth: 0 | 1 }> = []
  for (const tool of groupTools) {
    if (tool.parentId) continue
    orderedGroupRows.push({ tool, depth: 0 })
    const children = groupChildrenByParent.get(tool.toolId) ?? []
    if (children.length > 0) groupChildCountByParent.set(tool.toolId, children.length)
    for (const child of children) orderedGroupRows.push({ tool: child, depth: 1 })
  }
  for (const [parentId, children] of groupChildrenByParent) {
    if (groupTools.some((tool) => tool.toolId === parentId)) continue
    for (const child of children) orderedGroupRows.push({ tool: child, depth: 0 })
  }

  const handleSave = async (): Promise<void> => {
    try {
      await save()
      toast('草稿已保存，尚未下发给客户端', 'success')
    } catch (error) {
      toast(errorMessage(error), 'error')
    }
  }

  const setGroupTool = async (
    tool: GroupOverrideTool,
    enabled: boolean | null,
    reason?: string,
  ): Promise<void> => {
    if (!groupId) return
    setUpdatingTool(tool.toolId)
    try {
      await put(`/api/groups/${encodeURIComponent(groupId)}/overrides`, {
        toolId: tool.toolId,
        enabled,
        reason: reason ?? reasonDrafts[tool.toolId] ?? tool.reason ?? '',
        note: tool.note,
      })
      toast(
        enabled === null
          ? `${tool.title} 已恢复为跟随全局`
          : `${tool.title} 已在这个分组内${enabled ? '启用' : '停用'}`,
        'success',
      )
      groupOverrides.reload()
      groupsApi.reload()
    } catch (failure) {
      toast(errorMessage(failure), 'error')
    } finally {
      setUpdatingTool(null)
    }
  }

  const saveGroupReason = async (tool: GroupOverrideTool): Promise<void> => {
    const reason = (reasonDrafts[tool.toolId] ?? tool.reason ?? '').trim()
    setUpdatingTool(tool.toolId)
    try {
      await put(`/api/groups/${encodeURIComponent(groupId)}/overrides`, {
        toolId: tool.toolId,
        enabled: false,
        reason,
        note: tool.note,
      })
      setReasonDrafts((previous) => {
        const next = { ...previous }
        delete next[tool.toolId]
        return next
      })
      toast(
        reason ? `${tool.title} 的分组停用原因已保存` : `${tool.title} 的分组停用原因已清空`,
        'success',
      )
      groupOverrides.reload()
      groupsApi.reload()
    } catch (failure) {
      toast(errorMessage(failure), 'error')
    } finally {
      setUpdatingTool(null)
    }
  }

  const clearGroupOverrides = async (): Promise<void> => {
    if (!groupId) return
    setClearingGroup(true)
    try {
      await del(`/api/groups/${encodeURIComponent(groupId)}/overrides`)
      toast('已清空这个分组的全部开关，全部回到跟随全局', 'success')
      setClearGroupOpen(false)
      setReasonDrafts({})
      groupOverrides.reload()
      groupsApi.reload()
    } catch (failure) {
      toast(errorMessage(failure), 'error')
    } finally {
      setClearingGroup(false)
    }
  }

  return (
    <div className="animate-fade-in">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[23px] font-semibold leading-tight tracking-[-0.02em] text-ink">工具开关</h1>
          <p className="mt-1 text-[12.5px] text-muted">
            {scope === 'global'
              ? '停用的工具在客户端仍会显示（置灰并标注已停用），点击会弹出停用原因；低于最低版本的设备会收到提示。'
              : '分组开关保存即生效、不需要发布修订；优先级低于单设备、高于全局。'}
            {scope === 'global' ? (
              <span className="ml-1 text-ink">
                当前启用 {enabledCount} / {draft.tools.length}
              </span>
            ) : null}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Segmented
            options={[
              { value: 'global' as Scope, label: '全局（草稿）' },
              { value: 'group' as Scope, label: '分组覆盖' },
            ]}
            value={scope}
            onChange={(value) => setScope(value)}
          />
          {scope === 'global' && canPublish ? (
            <Button
              size="sm"
              icon={<Rocket size={13} />}
              disabled={!payload?.status.hasChanges && !dirty}
              onClick={() => {
                if (dirty) {
                  toast('请先保存草稿，再发布配置', 'info')
                  return
                }
                setPublishOpen(true)
              }}
            >
              发布配置
            </Button>
          ) : null}
        </div>
      </div>

      {scope === 'group' ? (
        <>
          <Card className="mb-3 flex flex-wrap items-center gap-2 px-4 py-3">
            <span className="flex items-center gap-1.5 text-[12px] text-muted">
              <FolderTree size={13} /> 作用分组
            </span>
            <Select
              value={groupId}
              onChange={(event) => setGroupId(event.target.value)}
              className="h-8 w-[200px] text-[12px]"
            >
              {groups.length === 0 ? <option value="">还没有分组</option> : null}
              {groups.map((group) => (
                <option key={group.id} value={group.id}>
                  {group.name}（{group.deviceCount} 台）
                </option>
              ))}
            </Select>
            {currentGroup ? (
              <span className="text-[11px] text-faint">
                {currentGroup.deviceCount} 台设备 · {currentGroup.overrideCount} 项分组开关
              </span>
            ) : null}
            <Link to="/telemetry/groups" className="text-[11.5px] text-brand hover:text-brand-strong">
              管理分组与成员 →
            </Link>
            {canGroupEdit && (groupOverrides.data?.overrideCount ?? 0) > 0 ? (
              <Button
                variant="ghost"
                size="xs"
                icon={<RotateCcw size={11} />}
                className="ml-auto"
                onClick={() => setClearGroupOpen(true)}
              >
                清空分组开关
              </Button>
            ) : null}
          </Card>

          {!canGroupEdit ? (
            <Card className="mb-3 border-warn/30 bg-warn-soft/40 px-4 py-2.5 text-[11.5px] text-warn">
              当前角色只能查看分组开关，修改需要「设备与分组功能开关」权限。
            </Card>
          ) : null}

          {groups.length === 0 ? (
            <Card>
              <EmptyState
                icon={<FolderTree size={18} />}
                title="还没有设备分组"
                description="先到「设备分组」新建分组并加入设备，再回来按分组调整工具开关。"
                action={
                  <Link to="/telemetry/groups">
                    <Button size="sm" variant="outline">
                      去创建分组
                    </Button>
                  </Link>
                }
              />
            </Card>
          ) : (
            <Card className="overflow-hidden">
              <CardHeader
                title={currentGroup ? `「${currentGroup.name}」的分组开关` : '分组开关'}
                description="开关只影响该分组的设备；「跟随全局」表示不单独设置，客户端按云端全局配置执行"
              />
              <div className="overflow-x-auto">
                <table className="table min-w-[1120px]">
                  <thead>
                    <tr>
                      <th className="w-[268px]">工具</th>
                      <th className="w-[110px]">全局</th>
                      <th className="w-[150px]">分组开关</th>
                      <th className="w-[120px]">状态</th>
                      <th>停用原因（分组）</th>
                      <th className="w-[220px]">更新</th>
                    </tr>
                  </thead>
                  <tbody>
                    {orderedGroupRows.map(({ tool, depth }) => {
                      const meta = toolById.get(tool.toolId)
                      const kindMeta = TOOL_KIND_META[tool.kind ?? 'tool'] ?? TOOL_KIND_META.tool!
                      const inherited = tool.groupEnabled === null ? tool.globalEnabled : tool.groupEnabled
                      const reasonDraft = reasonDrafts[tool.toolId] ?? tool.reason ?? ''
                      const reasonDirty = reasonDraft.trim() !== (tool.reason ?? '')
                      const childCount = depth === 0 ? groupChildCountByParent.get(tool.toolId) ?? 0 : 0
                      return (
                        <tr
                          key={tool.toolId}
                          className={cn(
                            tool.groupEnabled === false && 'opacity-80',
                            depth > 0 && 'bg-surface-2/50',
                          )}
                        >
                          <td>
                            <div className={cn('flex items-center gap-2.5', depth > 0 && 'pl-7')}>
                              {depth > 0 ? (
                                <CornerDownRight size={12} className="shrink-0 text-faint" />
                              ) : null}
                              <ToolBadge
                                icon={meta?.icon ?? tool.icon}
                                glyph={meta?.glyph ?? tool.glyph}
                                subjectId={meta?.subjectId ?? tool.subjectId}
                                size={depth > 0 ? 24 : 28}
                              />
                              <div className="min-w-0">
                                <div className="flex min-w-0 items-center gap-1.5">
                                  <div
                                    className={cn(
                                      'truncate text-[12.5px] font-medium',
                                      depth > 0 ? 'text-muted' : 'text-ink',
                                    )}
                                  >
                                    {tool.title}
                                  </div>
                                  {tool.kind !== 'tool' ? (
                                    <Badge tone={kindMeta.tone} className="shrink-0">
                                      {kindMeta.label}
                                    </Badge>
                                  ) : null}
                                  {childCount > 0 ? (
                                    <span className="shrink-0 rounded-full bg-surface-3 px-1.5 text-[10px] text-faint">
                                      {childCount} 张图
                                    </span>
                                  ) : null}
                                </div>
                                <div className="flex items-center gap-1 text-[10px] text-faint">
                                  <span>{SUBJECT_NAMES[meta?.subjectId ?? tool.subjectId ?? 'other']}</span>
                                  <span>·</span>
                                  <span className="truncate font-mono">{tool.toolId}</span>
                                </div>
                              </div>
                            </div>
                          </td>
                          <td>
                            <Badge tone={tool.globalEnabled ? 'green' : 'neutral'}>
                              {tool.globalEnabled ? '启用' : '停用'}
                            </Badge>
                          </td>
                          <td>
                            <div className="flex items-center gap-2">
                              <Switch
                                checked={inherited}
                                disabled={!canGroupEdit || updatingTool === tool.toolId}
                                label={`${tool.title} 在这个分组里的开关`}
                                onChange={(checked) =>
                                  void setGroupTool(
                                    tool,
                                    checked === tool.globalEnabled ? null : checked,
                                  )
                                }
                              />
                              <span className="text-[11px] text-muted">{inherited ? '启用' : '停用'}</span>
                            </div>
                          </td>
                          <td>
                            <Badge
                              tone={
                                tool.groupEnabled === null
                                  ? 'neutral'
                                  : tool.groupEnabled
                                    ? 'violet'
                                    : 'red'
                              }
                              dot={tool.groupEnabled !== null}
                            >
                              {tool.groupEnabled === null
                                ? '跟随全局'
                                : tool.groupEnabled
                                  ? '分组启用'
                                  : '分组停用'}
                            </Badge>
                          </td>
                          <td>
                            {tool.groupEnabled === false ? (
                              <div className="flex items-center gap-1.5">
                                <Input
                                  value={reasonDraft}
                                  disabled={!canGroupEdit || updatingTool === tool.toolId}
                                  onChange={(event) =>
                                    setReasonDrafts((previous) => ({
                                      ...previous,
                                      [tool.toolId]: event.target.value,
                                    }))
                                  }
                                  placeholder="留空则使用全局停用原因"
                                  className="h-8 min-w-0 flex-1 text-[11.5px]"
                                  maxLength={120}
                                />
                                <Button
                                  variant="outline"
                                  size="xs"
                                  disabled={!canGroupEdit || !reasonDirty || updatingTool === tool.toolId}
                                  loading={updatingTool === tool.toolId}
                                  onClick={() => void saveGroupReason(tool)}
                                >
                                  保存
                                </Button>
                              </div>
                            ) : (
                              <div
                                className="max-w-[260px] truncate text-[10.5px] text-faint"
                                title={tool.disabledReasonGlobal || undefined}
                              >
                                {tool.disabledReasonGlobal ? `全局：${tool.disabledReasonGlobal}` : '—'}
                              </div>
                            )}
                          </td>
                          <td className="text-[10px] text-faint">
                            {tool.updatedAt ? (
                              <>
                                <div className="text-[10.5px] text-muted">
                                  {tool.updatedBy || '管理员'}
                                </div>
                                <div>{relativeTime(tool.updatedAt)}</div>
                              </>
                            ) : (
                              '未单独调整'
                            )}
                          </td>
                        </tr>
                      )
                    })}
                    {groupOverrides.loading && !groupOverrides.data ? (
                      <tr>
                        <td colSpan={6}>
                          <Skeleton className="h-7 w-full" />
                        </td>
                      </tr>
                    ) : null}
                  </tbody>
                </table>
              </div>
              <div className="border-t border-line px-5 py-2.5 text-[10.5px] leading-5 text-faint">
                分组开关保存后立即生效，客户端下次前台轮询（30–60 秒）就会拉到新配置；
                单设备详情里可以单独覆盖，优先级：单设备 &gt; 分组 &gt; 全局。
              </div>
            </Card>
          )}

          <div className="mt-3 flex items-start gap-2 rounded-xl border border-line bg-surface-2 px-4 py-3 text-[11px] leading-5 text-muted">
            <Undo2 size={13} className="mt-0.5 shrink-0 text-faint" />
            <p>
              分组开关不进入配置草稿，也不写修订历史；调整记录会写入审计日志。
              如果只需要临时对某台设备停用，请到「设备 → 单设备功能控制」单独设置。
            </p>
          </div>
        </>
      ) : (
        <>
          {!canEdit ? (
            <Card className="mb-3 border-warn/30 bg-warn-soft/40 px-4 py-2.5 text-[11.5px] text-warn">
              当前角色只能查看工具开关，修改需要「编辑云端配置」权限。
            </Card>
          ) : null}

          <Card className="overflow-hidden">
            <CardHeader
              title="逐工具控制"
              description="开关只影响客户端的可用状态，不会删除客户端已缓存的内容；停用的工具仍会在原位显示"
              action={
                canEdit ? (
                  <div className="flex items-center gap-1.5">
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={() =>
                        setDraft({
                          ...draft,
                          tools: draft.tools.map((tool) => ({ ...tool, enabled: true })),
                        })
                      }
                    >
                      全部启用
                    </Button>
                  </div>
                ) : null
              }
            />

            <div className="overflow-x-auto">
              <table className="table min-w-[1040px]">
                <thead>
                  <tr>
                    <th className="w-[268px]">工具</th>
                    <th className="w-[110px]">状态</th>
                    <th className="w-[150px]">最低版本</th>
                    <th className="w-[190px]">下发渠道</th>
                    <th>停用原因（全局）</th>
                  </tr>
                </thead>
                <tbody>
                  {orderedRows.map(({ tool, depth }) => {
                    const meta = toolById.get(tool.toolId)
                    const kindMeta = TOOL_KIND_META[meta?.kind ?? 'tool'] ?? TOOL_KIND_META.tool!
                    const childCount = depth === 0 ? childCountByParent.get(tool.toolId) ?? 0 : 0
                    return (
                      <tr
                        key={tool.toolId}
                        className={cn(!tool.enabled && 'opacity-60', depth > 0 && 'bg-surface-2/50')}
                      >
                        <td>
                          <div className={cn('flex items-center gap-2.5', depth > 0 && 'pl-7')}>
                            {depth > 0 ? (
                              <CornerDownRight size={12} className="shrink-0 text-faint" />
                            ) : null}
                            <ToolBadge
                              icon={meta?.icon}
                              glyph={meta?.glyph}
                              subjectId={meta?.subjectId}
                              size={depth > 0 ? 24 : 28}
                            />
                            <div className="min-w-0">
                              <div className="flex min-w-0 items-center gap-1.5">
                                <div
                                  className={cn(
                                    'truncate text-[12.5px] font-medium',
                                    depth > 0 ? 'text-muted' : 'text-ink',
                                  )}
                                >
                                  {meta?.title ?? tool.toolId}
                                </div>
                                {meta?.kind && meta.kind !== 'tool' ? (
                                  <Badge tone={kindMeta.tone} className="shrink-0">
                                    {kindMeta.label}
                                  </Badge>
                                ) : null}
                                {meta?.dynamic ? (
                                  <Badge tone="blue" className="shrink-0">
                                    云端
                                  </Badge>
                                ) : null}
                                {childCount > 0 ? (
                                  <span className="shrink-0 rounded-full bg-surface-3 px-1.5 text-[10px] text-faint">
                                    {childCount} 张图
                                  </span>
                                ) : null}
                              </div>
                              <div className="flex items-center gap-1 text-[10px] text-faint">
                                <span>{SUBJECT_NAMES[meta?.subjectId ?? 'other']}</span>
                                <span>·</span>
                                <span className="truncate font-mono">{tool.toolId}</span>
                              </div>
                            </div>
                          </div>
                        </td>
                        <td>
                          <div className="flex items-center gap-2">
                            <Switch
                              checked={tool.enabled}
                              disabled={!canEdit}
                              label={`启用 ${meta?.title ?? tool.toolId}`}
                              onChange={(checked) => updateTool(tool.toolId, { enabled: checked })}
                            />
                            <span className="text-[11px] text-muted">{tool.enabled ? '启用' : '停用'}</span>
                          </div>
                        </td>
                        <td>
                          <Input
                            value={tool.minVersion}
                            disabled={!canEdit}
                            onChange={(event) => updateTool(tool.toolId, { minVersion: event.target.value })}
                            className="h-8 w-[92px] font-mono text-[11.5px]"
                            placeholder="1.0.0"
                          />
                        </td>
                        <td>
                          <div className="flex flex-wrap gap-1">
                            {(['stable', 'beta'] as const).map((channel) => {
                              const active = tool.channels.includes(channel)
                              return (
                                <button
                                  key={channel}
                                  type="button"
                                  disabled={!canEdit}
                                  onClick={() => toggleChannel(tool.toolId, channel)}
                                  className={cn(
                                    'rounded-full border px-2 py-0.5 text-[10.5px] transition',
                                    active
                                      ? 'border-brand/30 bg-brand-soft text-brand-strong'
                                      : 'border-line bg-surface text-faint hover:text-muted',
                                    !canEdit && 'cursor-not-allowed',
                                  )}
                                >
                                  {CHANNEL_LABELS[channel]}
                                </button>
                              )
                            })}
                          </div>
                        </td>
                        <td>
                          <Input
                            value={tool.disabledReason ?? ''}
                            disabled={!canEdit}
                            onChange={(event) =>
                              updateTool(tool.toolId, { disabledReason: event.target.value })
                            }
                            placeholder="留空则使用客户端默认文案"
                            title="留空则使用客户端默认文案（学校管理员暂时关闭了这个工具）"
                            className="h-8 text-[11.5px]"
                            maxLength={120}
                          />
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </Card>

          <div className="mt-3 grid gap-3 sm:grid-cols-3">
            <Card className="px-4 py-3">
              <div className="flex items-center gap-2 text-[11px] text-faint">
                <Power size={12} /> 停用工具
              </div>
              <div className="num mt-1 text-[18px] font-semibold text-ink">
                {draft.tools.filter((tool) => !tool.enabled).length} 个
              </div>
            </Card>
            <Card className="px-4 py-3">
              <div className="text-[11px] text-faint">草稿状态</div>
              <div className="mt-1 flex items-center gap-2">
                <Badge tone={dirty ? 'amber' : 'green'} dot>
                  {dirty ? '未保存修改' : '已保存'}
                </Badge>
              </div>
            </Card>
            <Card className="px-4 py-3">
              <div className="text-[11px] text-faint">线上修订</div>
              <div className="mt-1 text-[13px] font-medium text-ink">
                #{payload?.activeRevision?.versionNo ?? '—'} · {payload?.activeRevision?.publishedBy ?? '—'}
              </div>
            </Card>
          </div>

          <div className="mt-3 flex items-start gap-2 rounded-xl border border-line bg-surface-2 px-4 py-3 text-[11px] leading-5 text-muted">
            <Undo2 size={13} className="mt-0.5 shrink-0 text-faint" />
            <p>
              发布后如果发现配置有误，可以在「发布记录」里回滚到上一修订。停用工具不会清空用户本地的生词本、置顶等个性化数据，
              重新启用后会自动恢复。
            </p>
          </div>

          <SaveBar dirty={dirty} saving={saving} onSave={() => void handleSave()} onReset={reset} canEdit={canEdit} />
        </>
      )}

      <PublishDialog
        open={publishOpen}
        onClose={() => setPublishOpen(false)}
        payload={payload}
        onPublished={() => {
          reload()
          toast('云端配置已发布', 'success')
        }}
      />

      <div className="mt-3 flex items-center gap-2 text-[10.5px] text-faint">
        <Save size={11} />
        {scope === 'global'
          ? '保存草稿不会立即生效，需要发布后客户端才能拉到新配置。'
          : '分组开关保存后立即生效，不需要发布；单设备开关优先于分组。'}
      </div>
      {loading && scope === 'global' ? (
        <span className="text-[10px] text-faint">正在同步配置…</span>
      ) : null}
      {publishChanges.length > 0 ? null : null}

      <Modal
        open={clearGroupOpen}
        onClose={() => setClearGroupOpen(false)}
        title="清空分组开关"
        description="这个分组的所有工具会回到「跟随全局」，不会影响其它分组与单设备设置。"
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setClearGroupOpen(false)}>
              取消
            </Button>
            <Button
              variant="danger"
              size="sm"
              icon={<RotateCcw size={12} />}
              loading={clearingGroup}
              onClick={() => void clearGroupOverrides()}
            >
              清空
            </Button>
          </>
        }
      >
        <div className="rounded-xl border border-line bg-surface-2 p-3.5 text-[12px] leading-5 text-muted">
          分组「{currentGroup?.name ?? '—'}」当前有 {groupOverrides.data?.overrideCount ?? 0} 项单独开关。
        </div>
      </Modal>
    </div>
  )
}
