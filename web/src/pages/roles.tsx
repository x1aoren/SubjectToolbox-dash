import { Fragment, useEffect, useState } from 'react'
import { Check, Minus, Pencil, Plus, ShieldCheck, Trash2, Users } from 'lucide-react'
import { del, patch, post } from '../lib/api'
import { errorMessage, useAuth, useToast } from '../lib/app-context'
import { useApi } from '../lib/useApi'
import type { PermissionDefinition, RoleDefinition } from '../lib/types'
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  Field,
  Input,
  Modal,
  Select,
  Skeleton,
  Textarea,
  cn,
} from '../components/ui'

const TONE_VAR: Record<string, string> = {
  brand: 'var(--brand)',
  blue: 'var(--info)',
  violet: 'var(--violet)',
  green: 'var(--positive)',
  gray: 'var(--muted)',
  neutral: 'var(--muted)',
}

const TONE_OPTIONS = [
  { value: 'brand', label: '品牌绿' },
  { value: 'blue', label: '蓝色' },
  { value: 'violet', label: '紫色' },
  { value: 'green', label: '绿色' },
  { value: 'gray', label: '灰色' },
]

interface RolesResponse {
  roles: RoleDefinition[]
  permissions: PermissionDefinition[]
  tones?: string[]
}

export function RolesPage(): React.JSX.Element {
  const { can } = useAuth()
  const { toast } = useToast()
  const { data, loading, reload } = useApi<RolesResponse>('/api/roles')
  const [editing, setEditing] = useState<RoleDefinition | 'new' | null>(null)
  const [deleting, setDeleting] = useState<RoleDefinition | null>(null)
  const [busy, setBusy] = useState(false)
  const canManage = can('roles.manage')

  if (loading && !data) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-8 w-48" />
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {[0, 1, 2, 3].map((index) => (
            <Skeleton key={index} className="h-[150px] rounded-2xl" />
          ))}
        </div>
        <Skeleton className="h-[460px] rounded-2xl" />
      </div>
    )
  }

  if (!data) {
    return <EmptyState title="角色数据加载失败" description="请刷新页面重试。" />
  }

  const groups = Array.from(new Set(data.permissions.map((permission) => permission.group)))
  const builtinCount = data.roles.filter((role) => role.builtin).length

  const removeRole = async (): Promise<void> => {
    if (!deleting) return
    setBusy(true)
    try {
      const result = await del<{ movedMembers: number }>(`/api/roles/${deleting.id}`)
      toast(
        result.movedMembers > 0
          ? `角色已删除，${result.movedMembers} 位成员回退为只读成员`
          : '角色已删除',
        'success',
      )
      setDeleting(null)
      reload()
    } catch (error) {
      toast(errorMessage(error), 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="animate-fade-in">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[23px] font-semibold leading-tight tracking-[-0.02em] text-ink">角色权限</h1>
          <p className="mt-1 text-[12.5px] text-muted">
            内置角色提供常用组合；自定义角色可以自由搭配权限，单个账号还可以在角色之外单独授权。
          </p>
        </div>
        {canManage ? (
          <Button size="sm" icon={<Plus size={13} />} onClick={() => setEditing('new')}>
            新建角色
          </Button>
        ) : null}
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {data.roles.map((role) => (
          <Card key={role.id} className="flex h-full flex-col p-4">
            <div className="flex items-start justify-between">
              <span
                className="flex h-8 w-8 items-center justify-center rounded-lg"
                style={{
                  background: `color-mix(in srgb, ${TONE_VAR[role.tone] ?? 'var(--brand)'} 12%, var(--surface))`,
                  color: TONE_VAR[role.tone] ?? 'var(--brand)',
                }}
              >
                <ShieldCheck size={15} />
              </span>
              <Badge tone={role.builtin ? 'neutral' : 'brand'}>{role.builtin ? '内置角色' : '自定义角色'}</Badge>
            </div>
            <div className="mt-2.5 text-[13px] font-semibold text-ink">{role.name}</div>
            <p className="mt-1 line-clamp-2 text-[11px] leading-5 text-muted">{role.description || '—'}</p>
            <div className="mt-auto flex items-center justify-between pt-3 text-[10.5px] text-faint">
              <span className="flex items-center gap-1">
                <Users size={11} /> {role.memberCount} 位成员
              </span>
              <span className="num">
                {role.permissions.length} / {data.permissions.length} 权限
              </span>
            </div>
            {canManage && !role.builtin ? (
              <div className="mt-2 flex items-center justify-end gap-1 border-t border-line/70 pt-2">
                <Button variant="ghost" size="xs" icon={<Pencil size={11} />} onClick={() => setEditing(role)}>
                  编辑
                </Button>
                <Button
                  variant="ghost"
                  size="xs"
                  icon={<Trash2 size={11} />}
                  className="text-danger hover:bg-danger-soft"
                  onClick={() => setDeleting(role)}
                >
                  删除
                </Button>
              </div>
            ) : null}
          </Card>
        ))}
      </div>

      <Card className="mt-3 overflow-hidden">
        <CardHeader
          title="权限矩阵"
          description="服务端对每个接口逐一校验；前端只负责隐藏无权限的入口"
          action={
            <Badge tone="brand">
              {data.permissions.length} 项权限 · {data.roles.length} 个角色（{builtinCount} 个内置）
            </Badge>
          }
        />
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[820px] border-separate border-spacing-0">
            <thead>
              <tr>
                <th className="sticky left-0 z-10 border-y border-line bg-surface-2 px-5 py-2.5 text-left text-[10.5px] font-semibold uppercase tracking-wide text-faint">
                  权限
                </th>
                {data.roles.map((role) => (
                  <th
                    key={role.id}
                    className="border-y border-l border-line bg-surface-2 px-2 py-2.5 text-center text-[11px] font-medium text-muted"
                  >
                    {role.name}
                    {role.builtin ? null : (
                      <span className="ml-1 rounded bg-brand-soft px-1 text-[8.5px] text-brand">自定义</span>
                    )}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {groups.map((group) => (
                <Fragment key={group}>
                  <tr>
                    <td
                      colSpan={data.roles.length + 1}
                      className="border-b border-line bg-surface px-5 pb-1.5 pt-3 text-[10px] font-semibold uppercase tracking-[0.08em] text-faint"
                    >
                      {group}
                    </td>
                  </tr>
                  {data.permissions
                    .filter((permission) => permission.group === group)
                    .map((permission) => (
                      <tr key={permission.key} className="group">
                        <td className="sticky left-0 z-10 border-b border-line bg-surface px-5 py-2.5 group-hover:bg-surface-2">
                          <div className="text-[12px] text-ink">{permission.name}</div>
                          <div className="text-[10px] text-faint">
                            {permission.description} · <code className="font-mono">{permission.key}</code>
                          </div>
                        </td>
                        {data.roles.map((role) => {
                          const allowed = role.permissions.includes(permission.key)
                          return (
                            <td
                              key={role.id}
                              className={cn(
                                'border-b border-l border-line px-2 py-2.5 text-center group-hover:bg-surface-2',
                              )}
                            >
                              <span
                                className={cn(
                                  'inline-flex h-5 w-5 items-center justify-center rounded-full',
                                  allowed ? 'bg-brand-soft text-brand' : 'bg-surface-3 text-faint/50',
                                )}
                              >
                                {allowed ? <Check size={12} /> : <Minus size={12} />}
                              </span>
                            </td>
                          )
                        })}
                      </tr>
                    ))}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <div className="mt-3 flex items-start gap-2 rounded-xl border border-line bg-surface-2/60 px-3.5 py-2.5 text-[10.5px] leading-5 text-faint">
        <ShieldCheck size={12} className="mt-0.5 shrink-0" />
        <span>
          内置角色（超级管理员、管理员、数据分析师、只读成员）不可修改或删除；运营专员已移除，
          如需类似能力可以新建自定义角色。删除自定义角色后，其成员会自动回退为只读成员。
        </span>
      </div>

      <RoleEditor
        target={editing}
        permissions={data.permissions}
        onClose={() => setEditing(null)}
        onSaved={() => {
          setEditing(null)
          reload()
        }}
      />

      <Modal
        open={Boolean(deleting)}
        onClose={() => setDeleting(null)}
        title="删除自定义角色"
        description="删除后不可恢复；该角色下的成员会自动回退为「只读成员」，额外授权保持不变。"
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setDeleting(null)}>
              取消
            </Button>
            <Button variant="danger" size="sm" icon={<Trash2 size={12} />} loading={busy} onClick={() => void removeRole()}>
              确认删除
            </Button>
          </>
        }
      >
        {deleting ? (
          <div className="rounded-xl border border-line bg-surface-2 p-3.5 text-[12px]">
            将删除角色 <span className="font-medium text-ink">{deleting.name}</span> · {deleting.memberCount} 位成员
          </div>
        ) : null}
      </Modal>
    </div>
  )
}

function RoleEditor({
  target,
  permissions,
  onClose,
  onSaved,
}: {
  target: RoleDefinition | 'new' | null
  permissions: PermissionDefinition[]
  onClose: () => void
  onSaved: () => void
}): React.JSX.Element {
  const { toast } = useToast()
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [tone, setTone] = useState('green')
  const [selected, setSelected] = useState<string[]>([])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const open = target !== null

  useEffect(() => {
    if (!target) return
    if (target === 'new') {
      setName('')
      setDescription('')
      setTone('green')
      setSelected([])
    } else {
      setName(target.name)
      setDescription(target.description)
      setTone(target.tone)
      setSelected(target.permissions)
    }
    setError(null)
  }, [target])

  const groups = Array.from(new Set(permissions.map((permission) => permission.group)))
  const toggle = (key: string): void => {
    setSelected((previous) =>
      previous.includes(key) ? previous.filter((item) => item !== key) : [...previous, key],
    )
  }

  const submit = async (): Promise<void> => {
    setSaving(true)
    setError(null)
    try {
      if (target === 'new') {
        await post('/api/roles', { name, description, tone, permissions: selected })
        toast('角色已创建', 'success')
      } else if (target) {
        await patch(`/api/roles/${target.id}`, { name, description, tone, permissions: selected })
        toast('角色已更新', 'success')
      }
      onSaved()
    } catch (failure) {
      setError(errorMessage(failure))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title={target === 'new' ? '新建角色' : `编辑角色 ${target?.name ?? ''}`}
      description="自定义角色只影响控制台权限，与 STB 客户端和学生账号无关。"
      footer={
        <>
          <Button variant="ghost" size="sm" onClick={onClose} disabled={saving}>
            取消
          </Button>
          <Button
            size="sm"
            loading={saving}
            disabled={name.trim().length < 2}
            onClick={() => void submit()}
          >
            {target === 'new' ? '创建角色' : '保存修改'}
          </Button>
        </>
      }
    >
      <div className="grid gap-3.5 sm:grid-cols-2">
        <Field label="角色名称" required hint="2–20 个字符，不可与已有角色重名">
          <Input value={name} onChange={(event) => setName(event.target.value)} placeholder="例如 内容审核" autoFocus />
        </Field>
        <Field label="角色配色" hint="只影响角色卡片与徽标颜色">
          <Select value={tone} onChange={(event) => setTone(event.target.value)}>
            {TONE_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="角色说明" className="sm:col-span-2" hint="一句话说明这个角色负责什么">
          <Textarea
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            rows={2}
            maxLength={80}
            placeholder="例如：审核云端内容与示意图，不能发布配置"
          />
        </Field>
      </div>

      <div className="mt-4">
        <div className="mb-2 flex items-center justify-between">
          <span className="text-[12px] font-medium text-ink">权限</span>
          <span className="text-[10.5px] text-faint">已选 {selected.length} / {permissions.length} 项</span>
        </div>
        <div className="max-h-[320px] space-y-3 overflow-y-auto rounded-xl border border-line p-3">
          {groups.map((group) => (
            <div key={group}>
              <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-faint">{group}</div>
              <div className="grid gap-1 sm:grid-cols-2">
                {permissions
                  .filter((permission) => permission.group === group)
                  .map((permission) => {
                    const checked = selected.includes(permission.key)
                    return (
                      <label
                        key={permission.key}
                        className={cn(
                          'flex cursor-pointer items-start gap-2 rounded-lg border px-2.5 py-2 transition',
                          checked ? 'border-brand/30 bg-brand-soft/50' : 'border-line hover:bg-surface-2',
                        )}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggle(permission.key)}
                          className="mt-0.5 h-3.5 w-3.5 accent-[var(--brand)]"
                        />
                        <span className="min-w-0">
                          <span className="block text-[11.5px] text-ink">{permission.name}</span>
                          <span className="block text-[10px] leading-4 text-faint">{permission.description}</span>
                        </span>
                      </label>
                    )
                  })}
              </div>
            </div>
          ))}
        </div>
      </div>

      {error ? (
        <div className="mt-3 rounded-lg border border-danger/25 bg-danger-soft px-3 py-2 text-[12px] text-danger">
          {error}
        </div>
      ) : null}
    </Modal>
  )
}
