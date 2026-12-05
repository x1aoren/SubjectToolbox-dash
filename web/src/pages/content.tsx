import { useEffect, useMemo, useState } from 'react'
import {
  CloudUpload,
  FileCode2,
  Image as ImageIcon,
  Layers,
  Pencil,
  Plus,
  RefreshCw,
  Rocket,
  Trash2,
} from 'lucide-react'
import { errorMessage, useAuth, useCatalog, useToast } from '../lib/app-context'
import { post } from '../lib/api'
import { useApi } from '../lib/useApi'
import { formatBytes, formatDateTime } from '../lib/format'
import type {
  ContentDiagram,
  ContentVersionDetail,
  ContentVersionsResponse,
} from '../lib/types'
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  Field,
  IconButton,
  Input,
  Modal,
  PageHeader,
  Select,
  Skeleton,
  Textarea,
  cn,
} from '../components/ui'

/* ------------------------------------------------------------------ */
/* 草稿类型                                                            */
/* ------------------------------------------------------------------ */

interface PendingFile {
  base64: string
  bytes: number
  ext: string
}

/** 正在编辑的示意图：比服务端多一个「本次要上传的文件」。 */
interface DraftDiagram extends ContentDiagram {
  file?: PendingFile
  /** 新增（服务端还不存在这个 id）。 */
  isNew?: boolean
  /** 换了文件类型导致路径变化时，记下旧路径，发布时一并从清单里移除。 */
  previousPath?: string
}

interface DraftChange {
  kind: 'NEW' | 'IMPROVE' | 'FIX'
  text: string
}

const CHANGE_KINDS: Array<{ value: DraftChange['kind']; label: string }> = [
  { value: 'NEW', label: '新增' },
  { value: 'IMPROVE', label: '优化' },
  { value: 'FIX', label: '修复' },
]

/** 只允许挂在这两个「交互示意图」工具下，其他工具不做增删。 */
const DIAGRAM_PARENTS = [
  { id: 'biology.diagram', name: '生物 · 交互示意图' },
  { id: 'geography.diagram', name: '地理 · 交互示意图' },
]

const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg'])

function extensionOf(name: string): string {
  const index = name.lastIndexOf('.')
  return index < 0 ? '' : name.slice(index + 1).toLowerCase()
}

function isImageName(name: string): boolean {
  return IMAGE_EXTENSIONS.has(extensionOf(name))
}

function toBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  let binary = ''
  const chunk = 0x8000
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk))
  }
  return btoa(binary)
}

function pathFor(parentId: string, id: string, ext: string): string {
  const subject = parentId.split('.')[0] ?? 'biology'
  return `content/diagrams/${subject}/${id}.${ext || 'html'}`
}

export function ContentPage(): React.JSX.Element {
  const { can } = useAuth()
  const { toast } = useToast()
  const { toolById } = useCatalog()
  const { data, loading, error, reload } = useApi<ContentVersionsResponse>('/api/content/versions')
  const [detail, setDetail] = useState<ContentVersionDetail | null>(null)
  const [detailVersion, setDetailVersion] = useState<number | null>(null)
  const [draft, setDraft] = useState<DraftDiagram[]>([])
  const [original, setOriginal] = useState<ContentDiagram[]>([])
  const [files, setFiles] = useState<ContentVersionDetail['files']>([])
  const [editing, setEditing] = useState<DraftDiagram | null>(null)
  const [replacing, setReplacing] = useState<{ path: string; file: PendingFile } | null>(null)
  const [publishOpen, setPublishOpen] = useState(false)
  const canPublish = can('content.publish')

  const activeVersion = data?.active.version ?? 0

  // 打开页面就拉当前生效版本的明细，作为编辑基线
  const loadActive = async (version: number): Promise<void> => {
    if (!version) {
      setDraft([])
      setOriginal([])
      setFiles([])
      return
    }
    try {
      const response = await fetch(`/api/content/versions/${version}`, { credentials: 'same-origin' })
      const payload = (await response.json()) as { version?: ContentVersionDetail }
      const next = payload.version ?? null
      setDraft(next?.diagrams ?? [])
      setOriginal(next?.diagrams ?? [])
      setFiles(next?.files ?? [])
    } catch {
      setDraft([])
      setOriginal([])
      setFiles([])
    }
  }

  useEffect(() => {
    void loadActive(activeVersion)
  }, [activeVersion])

  const removedIds = useMemo(
    () => original.filter((item) => !draft.some((next) => next.id === item.id)).map((item) => item.id),
    [original, draft],
  )

  const pendingCount =
    draft.filter((item) => item.isNew || item.file).length + removedIds.length + (replacing ? 1 : 0)
  const dirty = pendingCount > 0

  const openDetail = async (version: number): Promise<void> => {
    setDetailVersion(version)
    setDetail(null)
    try {
      const response = await fetch(`/api/content/versions/${version}`, { credentials: 'same-origin' })
      const payload = (await response.json()) as { version?: ContentVersionDetail }
      setDetail(payload.version ?? null)
    } catch {
      setDetail(null)
    }
  }

  const rollback = async (version: number): Promise<void> => {
    try {
      const response = await post<{ version: number }>('/api/content/activate', { version })
      toast(`已回到 v${version} 的内容（生成新版本 v${response.version}）`, 'success')
      reload()
      void loadActive(response.version)
    } catch (caught) {
      toast(errorMessage(caught), 'error')
    }
  }

  if (!data && loading) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-8 w-40" />
        <Skeleton className="h-[420px] w-full rounded-2xl" />
      </div>
    )
  }

  return (
    <div className="animate-fade-in">
      <PageHeader
        title="内容更新"
        description="生物 / 地理的交互示意图可以在这里增删改，支持 HTML 页面或一张图片；发布即全量生效，并留下一条内容更新日志。"
        actions={
          <>
            <IconButton
              label="刷新"
              onClick={() => {
                reload()
                void loadActive(activeVersion)
              }}
            >
              <RefreshCw size={15} />
            </IconButton>
            {canPublish ? (
              <Button
                size="sm"
                icon={<CloudUpload size={13} />}
                disabled={!dirty}
                onClick={() => setPublishOpen(true)}
              >
                发布{dirty ? `（${pendingCount} 项改动）` : ''}
              </Button>
            ) : null}
          </>
        }
      />

      <div className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-line bg-surface-2 px-4 py-2.5 text-[11.5px] text-muted">
        <Layers size={13} className="text-faint" />
        当前生效内容 <span className="num font-medium text-ink">v{activeVersion || '—'}</span>
        <span className="text-faint">·</span>
        <span>
          改动先攒在本地，点「发布」才生成新版本；删除示意图会连同它的 HTML / 图片一起从云端移除，
          客户端下次同步后连本地副本也会清掉。
        </span>
      </div>

      {DIAGRAM_PARENTS.map((parent) => {
        const builtIn = [...toolById.values()].filter(
          (tool) => tool.parentId === parent.id && (tool.kind ?? 'tool') === 'diagram',
        )
        const items = draft.filter((item) => item.parentId === parent.id)
        return (
          <Card key={parent.id} className="mb-3 overflow-hidden">
            <CardHeader
              title={parent.name}
              description={`内置 ${builtIn.length} 张 · 云端 ${items.length} 张`}
              action={
                canPublish ? (
                  <Button
                    size="xs"
                    variant="ghost"
                    icon={<Plus size={12} />}
                    onClick={() =>
                      setEditing({
                        id: '',
                        parentId: parent.id,
                        title: '',
                        summary: '',
                        glyph: '图',
                        tag: '',
                        path: '',
                        keywords: [],
                        managedId: '',
                        kind: 'html',
                        isNew: true,
                      })
                    }
                  >
                    新增
                  </Button>
                ) : null
              }
            />
            <div className="divide-y divide-line">
              {builtIn.map((tool) => (
                <Row
                  key={tool.id}
                  title={tool.title}
                  summary={tool.summary}
                  kind="html"
                  tag="内置"
                  tone="neutral"
                  note={`随安装包发布 · ${tool.id}`}
                />
              ))}
              {items.map((item) => (
                <Row
                  key={item.id}
                  title={item.title}
                  summary={item.summary}
                  kind={item.kind}
                  tag={item.isNew ? '待新增' : item.file ? '待更新' : '云端'}
                  tone={item.isNew || item.file ? 'amber' : 'blue'}
                  note={item.path || '发布时自动生成路径'}
                  actions={
                    canPublish ? (
                      <>
                        <IconButton label="编辑" onClick={() => setEditing({ ...item })}>
                          <Pencil size={13} />
                        </IconButton>
                        <IconButton
                          label="删除"
                          onClick={() =>
                            setDraft((current) => current.filter((next) => next.id !== item.id))
                          }
                        >
                          <Trash2 size={13} />
                        </IconButton>
                      </>
                    ) : null
                  }
                />
              ))}
              {items.length === 0 ? (
                <div className="px-4 py-5 text-center text-[11.5px] text-faint">
                  还没有云端示意图。点右上角「新增」上传一个 HTML 或图片。
                </div>
              ) : null}
            </div>
          </Card>
        )
      })}

      <Card className="mb-3 overflow-hidden">
        <CardHeader
          title="其他内容文件"
          description="古诗词、语法、公式这类 JSON 只能整体替换，不支持在这里增删"
          action={<FileCode2 size={15} className="text-faint" />}
        />
        {files.length ? (
          <div className="max-h-[220px] overflow-y-auto">
            <table className="table">
              <thead>
                <tr>
                  <th>路径</th>
                  <th className="w-[70px]">类型</th>
                  <th className="w-[80px]">体积</th>
                  <th className="w-[90px]">操作</th>
                </tr>
              </thead>
              <tbody>
                {files.map((file) => (
                  <tr key={file.path}>
                    <td className="font-mono text-[11px] text-muted">
                      {file.path}
                      {replacing?.path === file.path ? (
                        <Badge tone="amber" className="ml-2">待替换</Badge>
                      ) : null}
                    </td>
                    <td>
                      <Badge tone={isImageName(file.path) ? 'amber' : file.kind === 'sqlite' ? 'amber' : 'blue'}>
                        {isImageName(file.path) ? 'image' : file.kind}
                      </Badge>
                    </td>
                    <td className="num text-[11px] text-muted">{formatBytes(file.bytes)}</td>
                    <td>
                      {canPublish ? (
                        <label className="cursor-pointer text-[11px] text-brand-strong hover:underline">
                          替换
                          <input
                            type="file"
                            className="hidden"
                            onChange={async (event) => {
                              const picked = event.target.files?.[0]
                              event.target.value = ''
                              if (!picked) return
                              const buffer = await picked.arrayBuffer()
                              setReplacing({
                                path: file.path,
                                file: {
                                  base64: toBase64(buffer),
                                  bytes: picked.size,
                                  ext: extensionOf(picked.name),
                                },
                              })
                            }}
                          />
                        </label>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="px-4 py-5 text-center text-[11.5px] text-faint">
            当前版本没有额外内容文件，客户端使用安装包内置的那一份。
          </div>
        )}
      </Card>

      <Card className="overflow-hidden">
        <CardHeader
          title="内容版本"
          description="每次发布生成一个新版本号；回滚会复制旧版内容成一个新版本"
          action={<Layers size={15} className="text-faint" />}
        />
        {data?.versions.length ? (
          <div className="overflow-x-auto">
            <table className="table min-w-[760px]">
              <thead>
                <tr>
                  <th className="w-[86px]">版本</th>
                  <th>说明</th>
                  <th className="w-[70px]">日志</th>
                  <th className="w-[80px]">示意图</th>
                  <th className="w-[92px]">体积</th>
                  <th className="w-[150px]">发布时间</th>
                  <th className="w-[100px]">状态</th>
                  <th className="w-[120px]">操作</th>
                </tr>
              </thead>
              <tbody>
                {data.versions.map((version) => (
                  <tr key={version.version}>
                    <td>
                      <span className="num text-[12.5px] font-medium text-ink">v{version.version}</span>
                    </td>
                    <td>
                      <div className="max-w-[340px] truncate text-[12px] text-muted" title={version.notes}>
                        {version.notes || '—'}
                      </div>
                      <div className="text-[10px] text-faint">{version.createdByName || 'system'}</div>
                    </td>
                    <td className="num text-[12px] text-muted">{version.changeCount}</td>
                    <td className="num text-[12px] text-muted">{version.diagramCount}</td>
                    <td className="num text-[12px] text-muted">{formatBytes(version.totalBytes)}</td>
                    <td className="text-[11.5px] text-muted">{formatDateTime(version.createdAt)}</td>
                    <td>
                      {version.active ? (
                        <Badge tone="green" dot>生效中</Badge>
                      ) : (
                        <Badge tone="neutral">历史</Badge>
                      )}
                    </td>
                    <td>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          className="rounded px-1.5 py-0.5 text-[11px] text-brand-strong transition hover:bg-brand-soft"
                          onClick={() => void openDetail(version.version)}
                        >
                          查看
                        </button>
                        {canPublish && !version.active ? (
                          <button
                            type="button"
                            className="rounded px-1.5 py-0.5 text-[11px] text-muted transition hover:bg-surface-3 hover:text-ink"
                            onClick={() => void rollback(version.version)}
                          >
                            回滚
                          </button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState
            title="还没有发布过内容"
            description={error?.message ?? '客户端当前使用安装包里自带的内容。'}
          />
        )}
      </Card>

      <DiagramEditor
        value={editing}
        onClose={() => setEditing(null)}
        onSave={(next) => {
          setDraft((current) => {
            const exists = current.some((item) => item.id === next.id)
            return exists ? current.map((item) => (item.id === next.id ? next : item)) : [...current, next]
          })
          setEditing(null)
        }}
        onDelete={
          editing && !editing.isNew
            ? () => {
                const targetId = editing.id
                setEditing(null)
                setDraft((current) => current.filter((item) => item.id !== targetId))
              }
            : undefined
        }
      />

      <PublishDialog
        open={publishOpen}
        onClose={() => setPublishOpen(false)}
        nextVersion={Math.max(0, ...(data?.versions.map((item) => item.version) ?? [0])) + 1}
        summary={{
          added: draft.filter((item) => item.isNew).length,
          changed: draft.filter((item) => !item.isNew && item.file).length,
          removed: removedIds.length,
          replaced: replacing ? 1 : 0,
        }}
        onPublish={async ({ notes, minAppVersionCode, changes }) => {
          const uploads = draft
            .filter((item) => item.file)
            .map((item) => ({
              path: item.path,
              kind: 'html' as const,
              contentBase64: item.file!.base64,
            }))
          if (replacing) {
            uploads.push({
              path: replacing.path,
              kind: 'html' as const,
              contentBase64: replacing.file.base64,
            })
          }
          const response = await post<{ version: number }>('/api/content/publish', {
            notes,
            minAppVersionCode: Number(minAppVersionCode) || 0,
            files: uploads,
            diagrams: draft.map((item) => ({
              id: item.id,
              parentId: item.parentId,
              title: item.title,
              summary: item.summary,
              glyph: item.glyph,
              tag: item.tag,
              path: item.path,
              keywords: item.keywords,
              managedId: item.managedId,
              kind: item.kind,
            })),
            removePaths: draft
              .map((item) => item.previousPath)
              .filter((path): path is string => Boolean(path)),
            removeDiagramIds: removedIds,
            changes,
          })
          toast(`内容 v${response.version} 已发布，客户端下次同步即生效`, 'success')
          setPublishOpen(false)
          setReplacing(null)
          reload()
          void loadActive(response.version)
        }}
      />

      <Modal
        open={detailVersion !== null}
        onClose={() => setDetailVersion(null)}
        title={detailVersion !== null ? `内容 v${detailVersion}` : '内容版本'}
        description={
          detail ? `${detail.files.length} 个文件 · ${detail.diagrams.length} 张示意图` : '正在读取…'
        }
        size="lg"
      >
        {detail ? (
          <div className="space-y-4">
            {detail.changes.length ? (
              <div>
                <div className="mb-1.5 text-[11.5px] font-medium text-ink">更新日志</div>
                <ul className="space-y-1.5">
                  {detail.changes.map((item, index) => (
                    <li key={index} className="flex items-start gap-2 text-[12px] text-muted">
                      <Badge
                        tone={item.kind === 'NEW' ? 'blue' : item.kind === 'FIX' ? 'red' : 'violet'}
                      >
                        {CHANGE_KINDS.find((kind) => kind.value === item.kind)?.label ?? item.kind}
                      </Badge>
                      <span className="flex-1">{item.text}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            <div>
              <div className="mb-1.5 text-[11.5px] font-medium text-ink">示意图</div>
              {detail.diagrams.length ? (
                <ul className="space-y-1.5">
                  {detail.diagrams.map((item) => (
                    <li
                      key={item.id}
                      className="flex items-center justify-between rounded-lg border border-line px-3 py-2"
                    >
                      <div className="min-w-0">
                        <div className="truncate text-[12px] text-ink">{item.title}</div>
                        <div className="truncate font-mono text-[10px] text-faint">
                          {item.parentId} · {item.path}
                        </div>
                      </div>
                      <Badge tone={item.kind === 'image' ? 'amber' : 'blue'}>
                        {item.kind === 'image' ? '图片' : 'HTML'}
                      </Badge>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-[11.5px] text-faint">这一版没有示意图。</p>
              )}
            </div>
            <div>
              <div className="mb-1.5 text-[11.5px] font-medium text-ink">文件</div>
              <div className="max-h-[180px] overflow-y-auto rounded-lg border border-line">
                <table className="table">
                  <thead>
                    <tr>
                      <th>路径</th>
                      <th className="w-[64px]">类型</th>
                      <th className="w-[80px]">体积</th>
                    </tr>
                  </thead>
                  <tbody>
                    {detail.files.map((file) => (
                      <tr key={file.path}>
                        <td className="font-mono text-[11px] text-muted">{file.path}</td>
                        <td>
                          <Badge tone="blue">{file.kind}</Badge>
                        </td>
                        <td className="num text-[11px] text-muted">{formatBytes(file.bytes)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        ) : (
          <Skeleton className="h-[160px] w-full rounded-xl" />
        )}
      </Modal>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* 行                                                                  */
/* ------------------------------------------------------------------ */

function Row({
  title,
  summary,
  kind,
  tag,
  tone,
  note,
  actions,
}: {
  title: string
  summary: string
  kind: 'html' | 'image'
  tag: string
  tone: 'neutral' | 'blue' | 'amber'
  note: string
  actions?: React.ReactNode
}): React.JSX.Element {
  return (
    <div className="flex items-center gap-3 px-4 py-2.5">
      <span
        className={cn(
          'flex size-8 shrink-0 items-center justify-center rounded-lg',
          kind === 'image' ? 'bg-warn-soft text-warn' : 'bg-brand-soft text-brand-strong',
        )}
      >
        {kind === 'image' ? <ImageIcon size={14} /> : <FileCode2 size={14} />}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span className="truncate text-[12.5px] font-medium text-ink">{title}</span>
          <Badge tone={tone} className="shrink-0">{tag}</Badge>
        </div>
        <div className="truncate text-[10.5px] text-faint">{summary || note}</div>
      </div>
      <div className="flex shrink-0 items-center gap-1">{actions}</div>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* 示意图编辑                                                          */
/* ------------------------------------------------------------------ */

function DiagramEditor({
  value,
  onClose,
  onSave,
  onDelete,
}: {
  value: DraftDiagram | null
  onClose: () => void
  onSave: (next: DraftDiagram) => void
  onDelete?: () => void
}): React.JSX.Element | null {
  const [form, setForm] = useState<DraftDiagram | null>(value)
  const [keywordText, setKeywordText] = useState('')

  useEffect(() => {
    setForm(value)
    setKeywordText(value?.keywords.join('、') ?? '')
  }, [value])

  if (!form) return null

  const patch = (next: Partial<DraftDiagram>): void =>
    setForm((current) => ({ ...(current as DraftDiagram), ...next }))

  const pick = async (picked: File | null): Promise<void> => {
    if (!picked) return
    const buffer = await picked.arrayBuffer()
    const ext = extensionOf(picked.name)
    patch({
      file: { base64: toBase64(buffer), bytes: picked.size, ext },
      kind: isImageName(picked.name) ? 'image' : 'html',
    })
  }

  const subject = form.parentId.split('.')[0] ?? 'biology'
  const needsFile = Boolean(form.isNew) && !form.file
  const invalid = !form.id.trim() || !form.title.trim() || needsFile

  return (
    <Modal
      open
      onClose={onClose}
      title={form.isNew ? '新增交互示意图' : '编辑交互示意图'}
      description="HTML 页面会原样在客户端打开；图片会套一层看图壳展示，支持缩放。"
      size="lg"
      footer={
        <>
          {onDelete ? (
            <Button variant="danger-soft" size="sm" icon={<Trash2 size={13} />} onClick={onDelete}>
              删除这张图
            </Button>
          ) : null}
          <span className="flex-1" />
          <Button variant="ghost" size="sm" onClick={onClose}>取消</Button>
          <Button
            size="sm"
            disabled={invalid}
            onClick={() => {
              const keywords = keywordText
                .split(/[、,，\s]+/)
                .map((word) => word.trim())
                .filter(Boolean)
                .slice(0, 20)
              const ext = form.file?.ext || extensionOf(form.path) || 'html'
              // 换了文件类型（html ↔ 图片）时路径要跟着扩展名走，旧路径发布时一并移除
              const path =
                form.isNew || !form.path
                  ? pathFor(form.parentId, form.id.trim(), ext)
                  : extensionOf(form.path) === ext
                    ? form.path
                    : pathFor(form.parentId, form.id.trim(), ext)
              const previousPath =
                !form.isNew && form.path && form.path !== path ? form.path : undefined
              onSave({ ...form, keywords, path, previousPath })
            }}
          >
            确定
          </Button>
        </>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="所属工具">
          <Select
            value={form.parentId}
            disabled={!form.isNew}
            onChange={(event) => patch({ parentId: event.target.value })}
          >
            {DIAGRAM_PARENTS.map((parent) => (
              <option key={parent.id} value={parent.id}>{parent.name}</option>
            ))}
          </Select>
        </Field>
        <Field label="标识" hint="发布后建议不要再改，客户端的停用开关按它识别">
          <Input
            value={form.id}
            disabled={!form.isNew}
            onChange={(event) => patch({ id: event.target.value.replace(/[^a-zA-Z0-9._-]/g, '') })}
            placeholder="photosynthesis"
            className="font-mono"
          />
        </Field>
        <Field label="标题" required>
          <Input
            value={form.title}
            onChange={(event) => patch({ title: event.target.value })}
            placeholder="光合作用交互图"
          />
        </Field>
        <Field label="摘要">
          <Input
            value={form.summary}
            onChange={(event) => patch({ summary: event.target.value })}
            placeholder="光反应与暗反应的过程与产物"
          />
        </Field>
        <Field label="单字图标">
          <Input
            value={form.glyph}
            maxLength={2}
            onChange={(event) => patch({ glyph: event.target.value })}
          />
        </Field>
        <Field label="标签">
          <Input
            value={form.tag}
            onChange={(event) => patch({ tag: event.target.value })}
            placeholder="必修一"
          />
        </Field>
        <Field label="搜索关键词" hint="顿号或逗号分隔" className="sm:col-span-2">
          <Input
            value={keywordText}
            onChange={(event) => setKeywordText(event.target.value)}
            placeholder="光合作用、叶绿体、光反应、暗反应"
          />
        </Field>
        <Field
          label={form.isNew ? '内容文件' : '替换内容文件'}
          hint="支持 HTML，或 png / jpg / webp / svg 图片"
          className="sm:col-span-2"
          required={needsFile}
        >
          <div className="flex items-center gap-2">
            <label className="cursor-pointer rounded-lg border border-line px-2.5 py-1.5 text-[11.5px] text-muted transition hover:text-ink">
              选择文件
              <input
                type="file"
                className="hidden"
                accept=".html,.htm,image/*"
                onChange={(event) => {
                  void pick(event.target.files?.[0] ?? null)
                  event.target.value = ''
                }}
              />
            </label>
            <span className="truncate font-mono text-[10.5px] text-faint">
              {form.file
                ? `${formatBytes(form.file.bytes)} · .${form.file.ext}`
                : form.path || '尚未选择'}
            </span>
          </div>
          <p className="mt-1 text-[10px] text-faint">
            路径固定为 <span className="font-mono">content/diagrams/{subject}/&lt;标识&gt;.&lt;扩展名&gt;</span>
          </p>
        </Field>
      </div>
    </Modal>
  )
}

/* ------------------------------------------------------------------ */
/* 发布                                                                */
/* ------------------------------------------------------------------ */

function PublishDialog({
  open,
  onClose,
  nextVersion,
  summary,
  onPublish,
}: {
  open: boolean
  onClose: () => void
  nextVersion: number
  summary: { added: number; changed: number; removed: number; replaced: number }
  onPublish: (payload: {
    notes: string
    minAppVersionCode: string
    changes: DraftChange[]
  }) => Promise<void>
}): React.JSX.Element {
  const { toast } = useToast()
  const [notes, setNotes] = useState('')
  const [minVersionCode, setMinVersionCode] = useState('3')
  const [changes, setChanges] = useState<DraftChange[]>([{ kind: 'NEW', text: '' }])
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (open) setChanges([{ kind: 'NEW', text: '' }])
  }, [open])

  const submit = async (): Promise<void> => {
    setBusy(true)
    try {
      await onPublish({ notes, minAppVersionCode: minVersionCode, changes })
    } catch (caught) {
      toast(errorMessage(caught), 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`发布内容 v${nextVersion}`}
      description="发布后客户端下次同步即生效，并会在「设置 → 关于 → 内容更新日志」里看到这次改动。"
      size="lg"
      footer={
        <>
          <Button variant="ghost" size="sm" onClick={onClose} disabled={busy}>取消</Button>
          <Button size="sm" icon={<Rocket size={13} />} loading={busy} onClick={() => void submit()}>
            发布
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="flex flex-wrap gap-2 text-[11px]">
          <Badge tone="blue">新增 {summary.added}</Badge>
          <Badge tone="amber">替换内容 {summary.changed}</Badge>
          <Badge tone="red">删除 {summary.removed}</Badge>
          {summary.replaced ? <Badge tone="violet">替换文件 {summary.replaced}</Badge> : null}
        </div>

        <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_150px]">
          <Field label="版本说明" hint="版本列表里显示的一句话">
            <Textarea
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              rows={2}
              maxLength={200}
              placeholder="例如：新增光合作用交互图"
            />
          </Field>
          <Field label="最低 versionCode" hint="低于此版本不应用">
            <Input
              value={minVersionCode}
              onChange={(event) => setMinVersionCode(event.target.value.replace(/[^0-9]/g, ''))}
              className="font-mono"
            />
          </Field>
        </div>

        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <span className="text-[11.5px] font-medium text-ink">内容更新日志</span>
            <button
              type="button"
              className="rounded-lg border border-line px-2 py-1 text-[11px] text-muted transition hover:text-ink"
              onClick={() => setChanges((current) => [...current, { kind: 'NEW', text: '' }])}
            >
              添加一条
            </button>
          </div>
          <div className="space-y-2">
            {changes.map((change, index) => (
              <div key={index} className="flex items-center gap-2">
                <Select
                  value={change.kind}
                  className="w-[84px] shrink-0"
                  onChange={(event) =>
                    setChanges((current) =>
                      current.map((item, at) =>
                        at === index
                          ? { ...item, kind: event.target.value as DraftChange['kind'] }
                          : item,
                      ),
                    )
                  }
                >
                  {CHANGE_KINDS.map((kind) => (
                    <option key={kind.value} value={kind.value}>{kind.label}</option>
                  ))}
                </Select>
                <Input
                  value={change.text}
                  placeholder="例如：新增「光合作用交互图」，含光反应与暗反应演示"
                  onChange={(event) =>
                    setChanges((current) =>
                      current.map((item, at) =>
                        at === index ? { ...item, text: event.target.value } : item,
                      ),
                    )
                  }
                />
                <button
                  type="button"
                  aria-label="移除"
                  className="rounded p-1 text-faint transition hover:text-danger"
                  onClick={() => setChanges((current) => current.filter((_, at) => at !== index))}
                >
                  <Trash2 size={13} />
                </button>
              </div>
            ))}
          </div>
          <p className="mt-1.5 text-[10.5px] text-faint">
            这些条目会出现在客户端「设置 → 关于 → 内容更新日志」里，和版本更新日志同一套分类。
          </p>
        </div>
      </div>
    </Modal>
  )
}
