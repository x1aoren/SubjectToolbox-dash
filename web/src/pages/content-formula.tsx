import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Check,
  ChevronDown,
  ChevronUp,
  CloudUpload,
  Copy,
  Download,
  Layers,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
  Upload,
} from 'lucide-react'
import { errorMessage, useAuth, useToast } from '../lib/app-context'
import { post, put } from '../lib/api'
import { useApi } from '../lib/useApi'
import { formatDateTime } from '../lib/format'
import type { FormulaDetailResponse, FormulaDiff, FormulaItem, FormulaIssue } from '../lib/types'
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
  SearchInput,
  Select,
  Skeleton,
  Textarea,
  cn,
} from '../components/ui'

/* ------------------------------------------------------------------ */
/* 小工具                                                              */
/* ------------------------------------------------------------------ */

type ChangeKind = 'NEW' | 'IMPROVE' | 'FIX'

const CHANGE_KINDS: Array<{ value: ChangeKind; label: string }> = [
  { value: 'NEW', label: '新增' },
  { value: 'IMPROVE', label: '优化' },
  { value: 'FIX', label: '修复' },
]

const GRADE_OPTIONS = ['初中', '高中']

function emptyFormula(id: string, subject: string, chapter: string): FormulaItem {
  return {
    id,
    subject,
    grades: ['高中'],
    chapter,
    topics: [],
    name: '新公式',
    latex: '',
    plain: '',
    vars: [],
    cond: '',
    note: '',
  }
}

function newFormulaId(taken: Set<string>): string {
  let id = `f${Date.now().toString(36)}`
  while (taken.has(id)) id = `${id}x`
  return id
}

function issuesOf(issues: FormulaIssue[], id: string, field?: string): FormulaIssue[] {
  return issues.filter(
    (issue) => issue.id === id && (field === undefined || issue.field === field),
  )
}

function describeDiff(diff: FormulaDiff | undefined): string {
  if (!diff) return '没有改动'
  const parts: string[] = []
  if (diff.added.length) parts.push(`新增 ${diff.added.length} 条`)
  if (diff.removed.length) parts.push(`移除 ${diff.removed.length} 条`)
  if (diff.changed.length) parts.push(`修改 ${diff.changed.length} 条`)
  if (diff.subjectsAdded.length) parts.push(`新增学科 ${diff.subjectsAdded.length} 个`)
  if (diff.chaptersAdded.length) parts.push(`新增板块 ${diff.chaptersAdded.length} 个`)
  if (diff.subjectsRemoved.length) parts.push(`移除学科 ${diff.subjectsRemoved.length} 个`)
  if (diff.chaptersRemoved.length) parts.push(`移除板块 ${diff.chaptersRemoved.length} 个`)
  return parts.length ? parts.join(' · ') : '没有改动'
}

/** 发布日志的默认草稿：先报学科 / 板块这种量级变化，再列具体条目。 */
function suggestedChanges(diff: FormulaDiff): Array<{ kind: ChangeKind; text: string }> {
  const items: Array<{ kind: ChangeKind; text: string }> = []
  for (const subject of diff.subjectsAdded.slice(0, 4)) {
    items.push({ kind: 'NEW', text: `公式大全：新增学科「${subject}」` })
  }
  for (const chapter of diff.chaptersAdded.slice(0, 6)) {
    items.push({ kind: 'NEW', text: `公式大全：新增板块「${chapter}」` })
  }
  for (const entry of diff.added.slice(0, 8)) {
    items.push({
      kind: 'NEW',
      text: `公式大全：新增「${entry.name}」（${entry.subject} · ${entry.chapter}）`,
    })
  }
  for (const entry of diff.removed.slice(0, 6)) {
    items.push({ kind: 'FIX', text: `公式大全：移除「${entry.name}」` })
  }
  for (const entry of diff.changed.slice(0, 10)) {
    items.push({
      kind: 'IMPROVE',
      text: `公式大全：「${entry.name}」修订${entry.fields.join('、')}`,
    })
  }
  for (const subject of diff.subjectsRemoved.slice(0, 4)) {
    items.push({ kind: 'FIX', text: `公式大全：移除学科「${subject}」` })
  }
  for (const chapter of diff.chaptersRemoved.slice(0, 6)) {
    items.push({ kind: 'FIX', text: `公式大全：移除板块「${chapter}」` })
  }
  return items.slice(0, 30)
}

function matchesQuery(formula: FormulaItem, keyword: string): boolean {
  if (!keyword) return true
  const haystack = [
    formula.name,
    formula.plain,
    formula.latex,
    formula.chapter,
    formula.subject,
    ...formula.topics,
  ]
    .join(' ')
    .toLowerCase()
  return haystack.includes(keyword.toLowerCase())
}

/* ------------------------------------------------------------------ */
/* 页面                                                                */
/* ------------------------------------------------------------------ */

export function ContentFormulaPage(): React.JSX.Element {
  const { can } = useAuth()
  const { toast } = useToast()
  const canPublish = can('content.publish')

  const { data, loading, error, reload } = useApi<FormulaDetailResponse>('/api/content/formula')

  const [detail, setDetail] = useState<FormulaDetailResponse | null>(null)
  const [formulas, setFormulas] = useState<FormulaItem[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [subjectFilter, setSubjectFilter] = useState('')
  const [chapterFilter, setChapterFilter] = useState('')

  const [dirtyTick, setDirtyTick] = useState(0)
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const [saveError, setSaveError] = useState('')

  const [importOpen, setImportOpen] = useState(false)
  const [publishOpen, setPublishOpen] = useState(false)
  const [discardOpen, setDiscardOpen] = useState(false)
  const [confirmState, setConfirmState] = useState<{
    title: string
    description: string
    label: string
    run: () => void
  } | null>(null)

  const formulasRef = useRef<FormulaItem[]>([])
  formulasRef.current = formulas
  const detailRef = useRef<FormulaDetailResponse | null>(null)
  detailRef.current = detail
  const canPublishRef = useRef(canPublish)
  canPublishRef.current = canPublish
  const queueRef = useRef<Promise<void>>(Promise.resolve())

  const adopt = (next: FormulaDetailResponse): void => {
    setDetail(next)
    setFormulas(next.formulas)
    setSelectedId((current) => {
      if (current && next.formulas.some((formula) => formula.id === current)) return current
      return next.formulas[0]?.id ?? null
    })
    setSaveState('idle')
    setSaveError('')
  }

  useEffect(() => {
    if (data) adopt(data)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data])

  const flush = (): Promise<void> => {
    const run = async (): Promise<void> => {
      if (!detailRef.current?.exists || !canPublishRef.current) return
      setSaveState('saving')
      try {
        const response = await put<FormulaDetailResponse>('/api/content/formula/draft', {
          formulas: formulasRef.current,
        })
        setDetail((previous) =>
          previous
            ? {
                ...previous,
                issues: response.issues,
                diff: response.diff,
                dirty: response.dirty,
                savedAt: response.savedAt,
                savedBy: response.savedBy,
                counts: response.counts,
              }
            : response,
        )
        setSaveState('saved')
        setSaveError('')
      } catch (caught) {
        setSaveState('error')
        setSaveError(errorMessage(caught))
        throw caught
      }
    }
    const task = queueRef.current.then(run)
    queueRef.current = task.catch(() => undefined)
    return task
  }

  useEffect(() => {
    if (dirtyTick === 0) return
    const timer = window.setTimeout(() => {
      void flush().catch(() => undefined)
    }, 800)
    return () => window.clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dirtyTick])

  const touch = (): void => {
    setDirtyTick((value) => value + 1)
    setSaveState('saving')
  }

  const mutate = (updater: (current: FormulaItem[]) => FormulaItem[]): void => {
    setFormulas((current) => updater(current))
    touch()
  }

  const counts = detail?.counts ?? { total: 0, subjects: [], chapters: [] }
  const issues = detail?.issues ?? []
  const diff = detail?.diff
  const dirty = detail?.dirty ?? false
  const exists = detail?.exists ?? false

  const chaptersOfSubject = useMemo(() => {
    const list = subjectFilter
      ? counts.chapters.filter((item) => item.subject === subjectFilter)
      : counts.chapters
    return list.map((item) => `${item.subject} / ${item.chapter}`)
  }, [counts.chapters, subjectFilter])

  const filtered = useMemo(() => {
    const keyword = query.trim()
    return formulas.filter((formula) => {
      if (subjectFilter && formula.subject !== subjectFilter) return false
      if (chapterFilter && `${formula.subject} / ${formula.chapter}` !== chapterFilter) return false
      return matchesQuery(formula, keyword)
    })
  }, [formulas, subjectFilter, chapterFilter, query])

  const grouped = useMemo(() => {
    const map = new Map<string, Map<string, FormulaItem[]>>()
    for (const formula of filtered) {
      if (!map.has(formula.subject)) map.set(formula.subject, new Map())
      const chapters = map.get(formula.subject)!
      const key = formula.chapter || '未分类'
      if (!chapters.has(key)) chapters.set(key, [])
      chapters.get(key)!.push(formula)
    }
    return map
  }, [filtered])

  const selected = useMemo(
    () => formulas.find((formula) => formula.id === selectedId) ?? null,
    [formulas, selectedId],
  )

  /* ---- 条目操作 ---- */

  const replaceFormula = (id: string, next: FormulaItem): void => {
    mutate((current) => current.map((formula) => (formula.id === id ? next : formula)))
  }

  const patchFormula = (id: string, patch: Partial<FormulaItem>): void => {
    mutate((current) =>
      current.map((formula) => (formula.id === id ? { ...formula, ...patch } : formula)),
    )
  }

  const addFormula = (): void => {
    const id = newFormulaId(new Set(formulas.map((formula) => formula.id)))
    const subject = subjectFilter || formulas[0]?.subject || '数学'
    const chapter =
      chapterFilter && chapterFilter.startsWith(`${subject} / `)
        ? chapterFilter.slice(`${subject} / `.length)
        : formulas.find((formula) => formula.subject === subject)?.chapter || ''
    const formula = emptyFormula(id, subject, chapter)
    mutate((current) => [formula, ...current])
    setSelectedId(id)
  }

  const duplicateFormula = (source: FormulaItem): void => {
    const id = newFormulaId(new Set(formulas.map((formula) => formula.id)))
    const copy: FormulaItem = {
      ...source,
      id,
      name: `${source.name}（副本）`,
      vars: source.vars.map((variable) => ({ ...variable })),
      topics: [...source.topics],
      grades: [...source.grades],
    }
    mutate((current) => {
      const index = current.findIndex((formula) => formula.id === source.id)
      const next = [...current]
      next.splice(index + 1, 0, copy)
      return next
    })
    setSelectedId(id)
  }

  const deleteFormula = (formula: FormulaItem): void => {
    setConfirmState({
      title: `删除「${formula.name || '未命名公式'}」？`,
      description: '删除后要点「发布」才会同步到平板；现在还可以点「丢弃改动」撤销。',
      label: '删除这一条',
      run: () => {
        mutate((current) => current.filter((item) => item.id !== formula.id))
        setSelectedId(null)
      },
    })
  }

  const moveFormula = (id: string, delta: number): void => {
    mutate((current) => {
      const index = current.findIndex((formula) => formula.id === id)
      const target = index + delta
      if (index < 0 || target < 0 || target >= current.length) return current
      const next = [...current]
      const [moved] = next.splice(index, 1)
      next.splice(target, 0, moved!)
      return next
    })
  }

  /* ---- 导入 / 丢弃 / 发布 ---- */

  const handleImport = async (
    text: string,
    fileName: string,
    force: boolean,
  ): Promise<void> => {
    try {
      const response = await post<FormulaDetailResponse>('/api/content/formula/import', {
        text,
        fileName,
        force,
      })
      adopt(response)
      setImportOpen(false)
      setSubjectFilter('')
      setChapterFilter('')
      toast(`已导入 ${response.counts.total} 条公式`, 'success')
      // 不再调 reload()：回包可能晚于之后的自动保存，把新状态盖回旧值
    } catch (caught) {
      toast(errorMessage(caught), 'error')
    }
  }

  const handleDiscard = async (): Promise<void> => {
    try {
      const response = await post<FormulaDetailResponse>('/api/content/formula/discard')
      adopt(response)
      setDiscardOpen(false)
      toast('已回到上次导入 / 发布的版本', 'success')
    } catch (caught) {
      toast(errorMessage(caught), 'error')
    }
  }

  const handlePublish = async (
    notes: string,
    minAppVersionCode: number,
    changes: Array<{ kind: ChangeKind; text: string }>,
  ): Promise<boolean> => {
    try {
      await flush()
      const response = await post<FormulaDetailResponse>('/api/content/formula/publish', {
        notes,
        minAppVersionCode,
        changes,
      })
      adopt(response)
      setPublishOpen(false)
      toast(`已发布内容 v${response.version}，设备下次同步即生效`, 'success')
      return true
    } catch (caught) {
      toast(errorMessage(caught), 'error')
      return false
    }
  }

  /* ---- 渲染 ---- */

  if (!data && loading) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-8 w-40" />
        <Skeleton className="h-[420px] w-full rounded-2xl" />
      </div>
    )
  }

  if (error && !data) {
    return (
      <Card>
        <EmptyState
          title="读取云端公式失败"
          description={error.message}
          action={
            <Button size="sm" icon={<RefreshCw size={13} />} onClick={reload}>
              重试
            </Button>
          }
        />
      </Card>
    )
  }

  const publishBlocked = issues.length > 0
  const nothingToPublish = !dirty && (detail?.publishedVersion ?? 0) > 0
  const publishDisabled = !exists || publishBlocked || nothingToPublish

  return (
    <div className="animate-fade-in">
      <PageHeader
        eyebrow="内容更新 · 公式大全"
        title="公式大全"
        description="按「学科 → 板块 → 知识点」编辑公式条目；改纯文本、LaTeX、变量与备注，发布即全量下发到平板。"
        actions={
          <>
            <IconButton label="刷新" onClick={reload}>
              <RefreshCw size={15} />
            </IconButton>
            {exists ? (
              <a
                href="/api/content/formula/export"
                className="btn btn-outline btn-sm"
                download="formulas.json"
                title="把云端这份 JSON 取回去，发版前同步进 APK 的 assets"
              >
                <Download size={13} />
                下载 JSON
              </a>
            ) : null}
            {canPublish ? (
              <>
                <Button
                  variant="outline"
                  size="sm"
                  icon={<Upload size={13} />}
                  onClick={() => setImportOpen(true)}
                >
                  {exists ? '重新导入' : '导入 JSON'}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  icon={<RotateCcw size={13} />}
                  disabled={!dirty}
                  onClick={() => setDiscardOpen(true)}
                >
                  丢弃改动
                </Button>
                <Button
                  size="sm"
                  icon={<CloudUpload size={13} />}
                  disabled={publishDisabled}
                  onClick={() => setPublishOpen(true)}
                >
                  发布
                  {publishBlocked
                    ? `（${issues.length} 处待修）`
                    : dirty
                      ? '（有改动）'
                      : nothingToPublish
                        ? '（无改动）'
                        : ''}
                </Button>
              </>
            ) : null}
          </>
        }
      />

      <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-xl border border-line bg-surface-2 px-4 py-2.5 text-[11.5px] text-muted">
        <span className="flex items-center gap-1.5">
          <Layers size={13} className="text-faint" />
          {exists ? (
            <>
              云端基线 {formatDateTime(detail?.importedAt)} · {detail?.importedBy || '—'}
            </>
          ) : (
            '云端还没有公式数据，先点「导入 JSON」'
          )}
        </span>
        <span className="text-faint">·</span>
        <span>
          {saveState === 'saving'
            ? '保存中…'
            : saveState === 'error'
              ? `自动保存失败：${saveError}`
              : saveState === 'saved' && detail?.savedAt
                ? `已自动保存 ${formatDateTime(detail.savedAt)}`
                : '改动会在 1 秒内自动保存'}
        </span>
        <span className="text-faint">·</span>
        <span>
          未发布改动 <span className="num font-medium text-ink">{dirty ? describeDiff(diff) : '无'}</span>
        </span>
        <span className="text-faint">·</span>
        <span>
          设备当前内容 <span className="num font-medium text-ink">v{detail?.activeVersion || '—'}</span>
          {detail?.publishedVersion ? `（上次从编辑器发布 v${detail.publishedVersion}）` : ''}
        </span>
        <span className="flex-1" />
        <Link to="/content" className="text-brand-strong hover:underline">
          查看内容版本与设备覆盖
        </Link>
      </div>

      {publishBlocked && exists ? (
        <div className="mb-3 rounded-xl border border-warn/40 bg-warn-soft px-4 py-2.5 text-[11.5px] text-warn">
          <span className="font-medium">还有 {issues.length} 处没修好，暂时不能发布：</span>{' '}
          {issues
            .slice(0, 3)
            .map((issue) => `${issue.name ? `「${issue.name}」` : issue.id}${issue.message}`)
            .join('；')}
          {issues.length > 3 ? `；另有 ${issues.length - 3} 处` : ''}
        </div>
      ) : null}

      <div className="grid items-start gap-3 lg:grid-cols-[350px_minmax(0,1fr)]">
        <Card className="overflow-hidden">
          <CardHeader
            title="条目"
            description={`${counts.total} 条 · ${counts.subjects.length} 个学科 · ${counts.chapters.length} 个板块`}
            action={
              canPublish ? (
                <Button size="xs" variant="ghost" icon={<Plus size={12} />} onClick={addFormula}>
                  新增
                </Button>
              ) : null
            }
          />
          <div className="space-y-2 px-3 pb-2">
            <SearchInput value={query} onChange={setQuery} placeholder="搜名称 / 公式 / 知识点" />
            <div className="flex flex-wrap gap-1">
              <button
                type="button"
                onClick={() => {
                  setSubjectFilter('')
                  setChapterFilter('')
                }}
                className={cn(
                  'rounded-md px-2 py-0.5 text-[11px] transition-colors',
                  subjectFilter ? 'text-muted hover:bg-surface-2' : 'bg-brand-soft text-brand-strong',
                )}
              >
                全部 {counts.total}
              </button>
              {counts.subjects.map((item) => (
                <button
                  key={item.subject}
                  type="button"
                  onClick={() => {
                    setSubjectFilter(item.subject)
                    setChapterFilter('')
                  }}
                  className={cn(
                    'rounded-md px-2 py-0.5 text-[11px] transition-colors',
                    subjectFilter === item.subject
                      ? 'bg-brand-soft text-brand-strong'
                      : 'text-muted hover:bg-surface-2',
                  )}
                >
                  {item.subject} {item.count}
                </button>
              ))}
            </div>
            {chaptersOfSubject.length > 0 ? (
              <Select
                value={chapterFilter}
                onChange={(event) => setChapterFilter(event.target.value)}
                className="h-8 text-[11.5px]"
              >
                <option value="">全部板块</option>
                {chaptersOfSubject.map((chapter) => (
                  <option key={chapter} value={chapter}>
                    {chapter}
                  </option>
                ))}
              </Select>
            ) : null}
          </div>
          <div className="max-h-[calc(100vh-360px)] overflow-y-auto pb-2">
            {!exists ? (
              <div className="px-4 py-6 text-center text-[11.5px] text-faint">还没有导入内容。</div>
            ) : filtered.length === 0 ? (
              <div className="px-4 py-6 text-center text-[11.5px] text-faint">没有匹配的公式。</div>
            ) : (
              [...grouped.entries()].map(([subject, chapters]) => (
                <div key={subject} className="mb-1">
                  <div className="px-2 py-1 text-[10.5px] font-semibold tracking-wide text-faint">
                    {subject}
                  </div>
                  {[...chapters.entries()].map(([chapter, items]) => (
                    <div key={`${subject}-${chapter}`} className="mb-1">
                      <div className="flex items-center gap-1 px-2 py-0.5">
                        <span className="flex-1 truncate text-[11px] font-medium text-muted">
                          {chapter}
                        </span>
                        <span className="num text-[10px] text-faint">{items.length}</span>
                      </div>
                      <div className="space-y-px">
                        {items.map((formula) => {
                          const active = formula.id === selectedId
                          const change = diff?.added.some((entry) => entry.id === formula.id)
                            ? 'NEW'
                            : diff?.changed.some((entry) => entry.id === formula.id)
                              ? 'EDIT'
                              : diff?.removed.some((entry) => entry.id === formula.id)
                                ? 'DEL'
                                : null
                          return (
                            <button
                              key={formula.id}
                              type="button"
                              onClick={() => setSelectedId(formula.id)}
                              className={cn(
                                'w-full rounded-lg px-2.5 py-1.5 text-left transition-colors',
                                active ? 'bg-brand-soft' : 'hover:bg-surface-2',
                              )}
                            >
                              <span className="flex items-center gap-1.5">
                                <span
                                  className={cn(
                                    'flex-1 truncate text-[12px]',
                                    active ? 'text-brand-strong' : 'text-ink',
                                  )}
                                >
                                  {formula.name || '未命名公式'}
                                </span>
                                {change ? (
                                  <span
                                    className={cn(
                                      'shrink-0 rounded px-1 text-[9.5px] font-medium',
                                      change === 'NEW'
                                        ? 'bg-positive-soft text-positive'
                                        : change === 'DEL'
                                          ? 'bg-danger-soft text-danger'
                                          : 'bg-warn-soft text-warn',
                                    )}
                                  >
                                    {change === 'NEW' ? '新增' : change === 'DEL' ? '删除' : '改'}
                                  </span>
                                ) : null}
                                {issues.some((issue) => issue.id === formula.id) ? (
                                  <span className="shrink-0 rounded bg-warn-soft px-1 text-[9.5px] text-warn">
                                    !
                                  </span>
                                ) : null}
                              </span>
                              <span className="mt-0.5 block truncate font-mono text-[10.5px] text-faint">
                                {formula.plain || formula.latex || '（还没有公式）'}
                              </span>
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              ))
            )}
          </div>
        </Card>

        <div className="space-y-3">
          {!exists ? (
            <Card>
              <EmptyState
                icon={<Layers size={20} />}
                title="先把当前的 formulas.json 导进来"
                description="从客户端仓库的 app/src/main/assets/content/formula/formulas.json 取一份上传；导入后就能在这里按条改。"
                action={
                  canPublish ? (
                    <Button size="sm" icon={<Upload size={13} />} onClick={() => setImportOpen(true)}>
                      导入 JSON
                    </Button>
                  ) : null
                }
              />
            </Card>
          ) : selected ? (
            <FormulaEditor
              formula={selected}
              issues={issues}
              subjects={detail?.subjects ?? []}
              readOnly={!canPublish}
              onPatch={(patch) => patchFormula(selected.id, patch)}
              onReplace={(next) => replaceFormula(selected.id, next)}
              onDuplicate={() => duplicateFormula(selected)}
              onDelete={() => deleteFormula(selected)}
              onMove={(delta) => moveFormula(selected.id, delta)}
            />
          ) : (
            <Card>
              <EmptyState
                icon={<Layers size={20} />}
                title="从左边选一条公式开始改"
                description="左侧按学科 / 板块分组，带「改」标记的是这次还没发布的改动。"
              />
            </Card>
          )}

          <Card className="overflow-hidden">
            <CardHeader
              title="未发布改动"
              description={
                diff && (diff.total > 0 || diff.subjectsAdded.length > 0 || diff.chaptersAdded.length > 0)
                  ? `${describeDiff(diff)}；发布后才同步到平板`
                  : dirty
                    ? '只有学科 / 板块级改动'
                    : '草稿与上次导入 / 发布的内容一致'
              }
              action={dirty ? <Badge tone="amber">待发布</Badge> : <Badge tone="green">已同步</Badge>}
            />
            <div className="px-4 pb-4">
              <FormulaDiffList diff={diff} />
            </div>
          </Card>
        </div>
      </div>

      <ImportDialog
        open={importOpen}
        exists={exists}
        dirty={dirty}
        onClose={() => setImportOpen(false)}
        onSubmit={handleImport}
      />

      <PublishDialog
        open={publishOpen}
        diff={diff}
        onClose={() => setPublishOpen(false)}
        onSubmit={handlePublish}
      />

      <Modal
        open={discardOpen}
        onClose={() => setDiscardOpen(false)}
        title="丢弃未发布的改动？"
        description="草稿会回到上次导入 / 最后一次发布的内容，这一步不可撤销。"
        size="sm"
        footer={
          <>
            <span className="flex-1" />
            <Button variant="ghost" size="sm" onClick={() => setDiscardOpen(false)}>
              取消
            </Button>
            <Button variant="danger" size="sm" onClick={() => void handleDiscard()}>
              丢弃改动
            </Button>
          </>
        }
      >
        <p className="text-[12.5px] text-muted">
          当前有 {describeDiff(diff)}，丢弃后这些编辑都会消失。
        </p>
      </Modal>

      <Modal
        open={Boolean(confirmState)}
        onClose={() => setConfirmState(null)}
        title={confirmState?.title}
        description={confirmState?.description}
        size="sm"
        footer={
          <>
            <span className="flex-1" />
            <Button variant="ghost" size="sm" onClick={() => setConfirmState(null)}>
              取消
            </Button>
            <Button
              variant="danger"
              size="sm"
              onClick={() => {
                confirmState?.run()
                setConfirmState(null)
              }}
            >
              {confirmState?.label ?? '确定'}
            </Button>
          </>
        }
      >
        <p className="text-[12.5px] text-muted">这一步可以靠「丢弃改动」撤销，但撤销会丢掉所有未保存的编辑。</p>
      </Modal>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* 编辑面板                                                            */
/* ------------------------------------------------------------------ */

function FormulaEditor({
  formula,
  issues,
  subjects,
  readOnly,
  onPatch,
  onReplace,
  onDuplicate,
  onDelete,
  onMove,
}: {
  formula: FormulaItem
  issues: FormulaIssue[]
  subjects: string[]
  readOnly: boolean
  onPatch: (patch: Partial<FormulaItem>) => void
  onReplace: (next: FormulaItem) => void
  onDuplicate: () => void
  onDelete: () => void
  onMove: (delta: number) => void
}): React.JSX.Element {
  const nameError = issuesOf(issues, formula.id, 'name')[0]?.message
  const plainError = issuesOf(issues, formula.id, 'plain')[0]?.message
  const latexError = issuesOf(issues, formula.id, 'latex')[0]?.message
  const subjectError = issuesOf(issues, formula.id, 'subject')[0]?.message
  const chapterError = issuesOf(issues, formula.id, 'chapter')[0]?.message
  const varsIssues = issuesOf(issues, formula.id, 'vars')

  const toggleGrade = (grade: string): void => {
    const grades = formula.grades.includes(grade)
      ? formula.grades.filter((item) => item !== grade)
      : [...formula.grades, grade]
    onPatch({ grades })
  }

  const setVars = (vars: FormulaItem['vars']): void => onPatch({ vars })

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-start justify-between gap-2 px-5 pt-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h3 className="truncate text-[15px] font-semibold text-ink">
              {formula.name || '未命名公式'}
            </h3>
            <Badge tone="neutral">{formula.subject || '未分学科'}</Badge>
            <Badge tone="neutral">{formula.chapter || '未分板块'}</Badge>
            {issues.some((issue) => issue.id === formula.id) ? <Badge tone="amber">待修</Badge> : null}
          </div>
          <p className="mt-0.5 text-[11.5px] text-faint">
            id <span className="font-mono">{formula.id}</span> · {formula.grades.join(' / ') || '未选年级'} ·{' '}
            {formula.vars.length} 个变量
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1">
          {!readOnly ? (
            <>
              <IconButton label="上移" onClick={() => onMove(-1)}>
                <ChevronUp size={13} />
              </IconButton>
              <IconButton label="下移" onClick={() => onMove(1)}>
                <ChevronDown size={13} />
              </IconButton>
              <IconButton label="复制一条" onClick={onDuplicate}>
                <Copy size={13} />
              </IconButton>
              <IconButton label="删除这一条" onClick={onDelete}>
                <Trash2 size={13} />
              </IconButton>
            </>
          ) : null}
        </div>
      </div>

      <div className="grid gap-3 px-5 py-4 sm:grid-cols-3">
        <Field label="名称" required error={nameError} className="sm:col-span-2">
          <Input
            value={formula.name}
            disabled={readOnly}
            onChange={(event) => onPatch({ name: event.target.value })}
          />
        </Field>
        <Field label="学科" required error={subjectError}>
          <Select
            value={formula.subject}
            disabled={readOnly}
            onChange={(event) => onPatch({ subject: event.target.value })}
          >
            {subjects.map((subject) => (
              <option key={subject} value={subject}>
                {subject}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="年级" required hint="客户端卡片上显示「初中 / 高中」">
          <div className="flex gap-1.5">
            {GRADE_OPTIONS.map((grade) => (
              <button
                key={grade}
                type="button"
                disabled={readOnly}
                onClick={() => toggleGrade(grade)}
                className={cn(
                  'h-8 flex-1 rounded-lg border text-[12px] transition-colors',
                  formula.grades.includes(grade)
                    ? 'border-brand bg-brand-soft text-brand-strong'
                    : 'border-line-strong text-muted hover:text-ink',
                )}
              >
                {grade}
              </button>
            ))}
          </div>
        </Field>
        <Field label="板块" required error={chapterError} hint="同一学科内尽量复用已有板块名">
          <Input
            value={formula.chapter}
            disabled={readOnly}
            onChange={(event) => onPatch({ chapter: event.target.value })}
          />
        </Field>
        <Field
          label="知识点"
          hint="逗号分隔；左侧导航用它归组，不填会退回板块名"
        >
          <Input
            value={formula.topics.join('、')}
            disabled={readOnly}
            onChange={(event) =>
              onPatch({
                topics: event.target.value
                  .split(/[,，、\s]+/)
                  .map((item) => item.trim())
                  .filter(Boolean),
              })
            }
          />
        </Field>
      </div>

      <div className="grid gap-3 border-t border-line px-5 py-4">
        <Field
          label="纯文本公式"
          required
          error={plainError}
          hint="必填；没有 LaTeX 或 KaTeX 渲染失败时，客户端直接显示这一行"
        >
          <Textarea
            rows={2}
            value={formula.plain}
            disabled={readOnly}
            onChange={(event) => onPatch({ plain: event.target.value })}
            className="text-[12.5px] leading-6"
          />
        </Field>
        <Field
          label="LaTeX"
          error={latexError}
          hint="可选；花括号必须配平。客户端的 KaTeX 渲染失败会退回纯文本"
        >
          <Textarea
            rows={2}
            value={formula.latex}
            disabled={readOnly}
            onChange={(event) => onPatch({ latex: event.target.value })}
            className="font-mono text-[12px] leading-6"
            placeholder="(a \\pm b)^2 = a^2 \\pm 2ab + b^2"
          />
        </Field>
      </div>

      <div className="border-t border-line px-5 py-4">
        <div className="mb-2 flex items-end justify-between gap-2">
          <div>
            <p className="field-label">变量说明</p>
            <p className="field-hint">
              符号会原样显示在客户端；符号里含 LaTeX（如 <code>\varphi</code>）时客户端会自动渲染。
            </p>
          </div>
          {!readOnly ? (
            <Button
              size="xs"
              variant="ghost"
              icon={<Plus size={12} />}
              onClick={() => setVars([...formula.vars, { n: '', d: '', u: '' }])}
            >
              加变量
            </Button>
          ) : null}
        </div>
        <div className="space-y-1">
          {formula.vars.map((variable, index) => (
            <div key={index} className="flex items-center gap-1">
              <Input
                value={variable.n}
                disabled={readOnly}
                placeholder="符号"
                onChange={(event) =>
                  setVars(
                    formula.vars.map((item, at) =>
                      at === index ? { ...item, n: event.target.value } : item,
                    ),
                  )
                }
                className="h-8 w-[130px] shrink-0 font-mono text-[12px]"
              />
              <Input
                value={variable.d}
                disabled={readOnly}
                placeholder="中文含义"
                onChange={(event) =>
                  setVars(
                    formula.vars.map((item, at) =>
                      at === index ? { ...item, d: event.target.value } : item,
                    ),
                  )
                }
                className="h-8 flex-1 text-[12px]"
              />
              <Input
                value={variable.u}
                disabled={readOnly}
                placeholder="单位"
                onChange={(event) =>
                  setVars(
                    formula.vars.map((item, at) =>
                      at === index ? { ...item, u: event.target.value } : item,
                    ),
                  )
                }
                className="h-8 w-[76px] shrink-0 text-[12px]"
              />
              {!readOnly ? (
                <IconButton
                  label="删除这个变量"
                  className="btn-icon-sm"
                  onClick={() => setVars(formula.vars.filter((_, at) => at !== index))}
                >
                  <Trash2 size={12} />
                </IconButton>
              ) : null}
            </div>
          ))}
          {formula.vars.length === 0 ? (
            <p className="py-1 text-[11.5px] text-faint">还没有变量说明。</p>
          ) : null}
        </div>
        {varsIssues.length > 0 ? (
          <p className="mt-2 text-[11.5px] text-warn">{varsIssues[0]!.message}</p>
        ) : null}
      </div>

      <div className="grid gap-3 border-t border-line px-5 py-4">
        <Field label="适用条件">
          <Input
            value={formula.cond}
            disabled={readOnly}
            onChange={(event) => onPatch({ cond: event.target.value })}
            placeholder="例如：只适用于链状多肽"
          />
        </Field>
        <Field
          label="备注"
          required
          error={issuesOf(issues, formula.id, 'note')[0]?.message}
          hint="给一句说明或易错点，客户端显示在卡片底部"
        >
          <Textarea
            rows={2}
            value={formula.note}
            disabled={readOnly}
            onChange={(event) => onPatch({ note: event.target.value })}
          />
        </Field>
      </div>

      <div className="border-t border-line bg-surface-2 px-5 py-3">
        <p className="field-label">卡片预览</p>
        <div className="mt-1.5 rounded-xl border border-line bg-surface px-4 py-3">
          <div className="flex items-center gap-2">
            <span className="text-[13px] font-semibold text-ink">{formula.name || '未命名公式'}</span>
            <Badge tone="neutral">{formula.grades.join(' / ') || '未选年级'}</Badge>
          </div>
          <p className="mt-1.5 font-mono text-[13px] leading-6 text-ink">
            {formula.plain || formula.latex || '（还没有公式）'}
          </p>
          {formula.vars.length > 0 ? (
            <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-0.5">
              {formula.vars.map((variable, index) => (
                <div key={index} className="flex gap-2 text-[11.5px]">
                  <span className="w-[86px] shrink-0 truncate font-mono text-ink">
                    {variable.n || '—'}
                  </span>
                  <span className="truncate text-muted">
                    {variable.d || '（缺说明）'}
                    {variable.u ? `（${variable.u}）` : ''}
                  </span>
                </div>
              ))}
            </div>
          ) : null}
          {formula.cond ? (
            <p className="mt-2 text-[11px] text-faint">适用条件：{formula.cond}</p>
          ) : null}
          {formula.note ? <p className="mt-1 text-[11px] text-muted">{formula.note}</p> : null}
        </div>
      </div>
    </Card>
  )
}

/* ------------------------------------------------------------------ */
/* 差异列表                                                            */
/* ------------------------------------------------------------------ */

function FormulaDiffList({ diff }: { diff: FormulaDiff | undefined }): React.JSX.Element {
  if (
    !diff ||
    (diff.total === 0 &&
      diff.subjectsAdded.length === 0 &&
      diff.subjectsRemoved.length === 0 &&
      diff.chaptersAdded.length === 0 &&
      diff.chaptersRemoved.length === 0)
  ) {
    return <p className="text-[11.5px] text-faint">暂时没有未发布的改动。</p>
  }
  const rows: Array<{ key: string; tone: 'green' | 'red' | 'amber' | 'neutral'; label: string; text: string }> = []
  for (const subject of diff.subjectsAdded) {
    rows.push({ key: `sa-${subject}`, tone: 'neutral', label: '新学科', text: subject })
  }
  for (const chapter of diff.chaptersAdded) {
    rows.push({ key: `ca-${chapter}`, tone: 'neutral', label: '新板块', text: chapter })
  }
  for (const entry of diff.added) {
    rows.push({
      key: `a-${entry.id}`,
      tone: 'green',
      label: '新增',
      text: `「${entry.name}」 ${entry.subject} · ${entry.chapter}`,
    })
  }
  for (const entry of diff.removed) {
    rows.push({
      key: `r-${entry.id}`,
      tone: 'red',
      label: '移除',
      text: `「${entry.name}」 ${entry.subject} · ${entry.chapter}`,
    })
  }
  for (const entry of diff.changed) {
    rows.push({
      key: `c-${entry.id}`,
      tone: 'amber',
      label: '修改',
      text: `「${entry.name}」 ${entry.fields.join('、')}`,
    })
  }
  for (const subject of diff.subjectsRemoved) {
    rows.push({ key: `sr-${subject}`, tone: 'red', label: '删学科', text: subject })
  }
  for (const chapter of diff.chaptersRemoved) {
    rows.push({ key: `cr-${chapter}`, tone: 'red', label: '删板块', text: chapter })
  }
  return (
    <div className="max-h-[220px] space-y-1 overflow-y-auto">
      {rows.map((row) => (
        <div key={row.key} className="flex items-center gap-2 text-[11.5px]">
          <Badge tone={row.tone}>{row.label}</Badge>
          <span className="truncate text-muted">{row.text}</span>
        </div>
      ))}
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* 导入对话框                                                          */
/* ------------------------------------------------------------------ */

function ImportDialog({
  open,
  exists,
  dirty,
  onClose,
  onSubmit,
}: {
  open: boolean
  exists: boolean
  dirty: boolean
  onClose: () => void
  onSubmit: (text: string, fileName: string, force: boolean) => Promise<void>
}): React.JSX.Element | null {
  const [text, setText] = useState('')
  const [fileName, setFileName] = useState('')
  const [summary, setSummary] = useState('')
  const [force, setForce] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!open) return
    setText('')
    setFileName('')
    setSummary('')
    setForce(false)
    setBusy(false)
  }, [open])

  const pick = async (file: File | null): Promise<void> => {
    if (!file) return
    setFileName(file.name)
    const content = await file.text()
    setText(content)
    try {
      const parsed: unknown = JSON.parse(content.replace(/^\uFEFF/, ''))
      const list = (parsed as { formulas?: unknown }).formulas
      if (!Array.isArray(list)) {
        setSummary('这不是 formulas.json：顶层缺少 formulas 数组')
        return
      }
      const subjects = new Set(
        list
          .map((item) => (item as { subject?: unknown }).subject)
          .filter((item): item is string => typeof item === 'string'),
      )
      setSummary(`${list.length} 条 · ${subjects.size} 个学科`)
    } catch {
      setSummary('这不是合法的 JSON')
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={exists ? '重新导入公式 JSON' : '导入公式 JSON'}
      description="从客户端仓库的 app/src/main/assets/content/formula/formulas.json 取一份上传。导入的内容会成为云端基线，之后都在这里按条编辑。"
      size="lg"
      footer={
        <>
          <span className="flex-1" />
          <Button variant="ghost" size="sm" onClick={onClose}>
            取消
          </Button>
          <Button
            size="sm"
            loading={busy}
            disabled={!text || !summary.includes('条')}
            onClick={() => {
              setBusy(true)
              void onSubmit(text, fileName, force).finally(() => setBusy(false))
            }}
          >
            导入
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <label className="flex cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-line-strong px-4 py-8 text-center transition hover:border-brand">
          <Upload size={18} className="text-faint" />
          <span className="text-[12.5px] text-ink">选择 formulas.json</span>
          <span className="text-[11px] text-faint">
            只接受 .json；客户端里的路径是 app/src/main/assets/content/formula/formulas.json
          </span>
          <input
            type="file"
            accept=".json,application/json"
            className="hidden"
            onChange={(event) => {
              void pick(event.target.files?.[0] ?? null)
              event.target.value = ''
            }}
          />
        </label>
        {fileName ? (
          <div className="flex items-center justify-between rounded-lg border border-line px-3 py-2 text-[11.5px]">
            <span className="truncate text-ink">{fileName}</span>
            <span className="shrink-0 text-muted">{summary}</span>
          </div>
        ) : null}
        {dirty ? (
          <label className="flex items-start gap-2 rounded-lg bg-warn-soft px-3 py-2 text-[11.5px] text-warn">
            <input
              type="checkbox"
              checked={force}
              onChange={(event) => setForce(event.target.checked)}
              className="mt-0.5"
            />
            <span>云端还有未发布的改动，重新导入会覆盖它。确认覆盖请勾选。</span>
          </label>
        ) : null}
        <p className="text-[11px] leading-5 text-faint">
          导入只进云端基线，不会立刻下发；要让平板看到，还得点「发布」生成一个内容版本。
        </p>
      </div>
    </Modal>
  )
}

/* ------------------------------------------------------------------ */
/* 发布对话框                                                          */
/* ------------------------------------------------------------------ */

function PublishDialog({
  open,
  diff,
  onClose,
  onSubmit,
}: {
  open: boolean
  diff: FormulaDiff | undefined
  onClose: () => void
  onSubmit: (
    notes: string,
    minAppVersionCode: number,
    changes: Array<{ kind: ChangeKind; text: string }>,
  ) => Promise<boolean>
}): React.JSX.Element | null {
  const [notes, setNotes] = useState('')
  const [minVersionCode, setMinVersionCode] = useState('0')
  const [changes, setChanges] = useState<Array<{ kind: ChangeKind; text: string }>>([])
  const [busy, setBusy] = useState(false)
  const diffRef = useRef(diff)
  diffRef.current = diff

  useEffect(() => {
    if (!open) return
    setNotes('')
    setMinVersionCode('0')
    setChanges(diffRef.current ? suggestedChanges(diffRef.current) : [])
    setBusy(false)
  }, [open])

  const submit = async (): Promise<void> => {
    setBusy(true)
    const parsed = Number(minVersionCode)
    const ok = await onSubmit(
      notes,
      Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0,
      changes.filter((change) => change.text.trim()),
    )
    if (!ok) setBusy(false)
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="发布公式大全"
      description="发布后生成一个新的内容版本，客户端下次同步（30–60 秒）就会拿到；「设置 → 关于 → 内容更新日志」里能看到这次的说明。"
      size="lg"
      footer={
        <>
          <span className="flex-1" />
          <Button variant="ghost" size="sm" onClick={onClose}>
            取消
          </Button>
          <Button size="sm" loading={busy} icon={<CloudUpload size={13} />} onClick={() => void submit()}>
            发布
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div>
          <p className="field-label">这次改了什么</p>
          <div className="mt-1">
            <FormulaDiffList diff={diff} />
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-[1fr_160px]">
          <Field label="版本说明" hint="发布记录里的一句话">
            <Input value={notes} onChange={(event) => setNotes(event.target.value)} maxLength={200} />
          </Field>
          <Field label="最低客户端版本号" hint="0 表示不额外限制">
            <Input
              value={minVersionCode}
              onChange={(event) => setMinVersionCode(event.target.value.replace(/[^0-9]/g, ''))}
            />
          </Field>
        </div>

        <div>
          <div className="mb-1 flex items-end justify-between">
            <div>
              <p className="field-label">更新日志</p>
              <p className="field-hint">按差异自动填好，可以直接改或删；最多 30 条。</p>
            </div>
            <Button
              size="xs"
              variant="ghost"
              icon={<Plus size={12} />}
              onClick={() => setChanges((current) => [...current, { kind: 'IMPROVE', text: '' }])}
            >
              加一条
            </Button>
          </div>
          <div className="max-h-[220px] space-y-1 overflow-y-auto">
            {changes.map((change, index) => (
              <div key={index} className="flex items-center gap-1">
                <Select
                  value={change.kind}
                  onChange={(event) =>
                    setChanges((current) =>
                      current.map((item, at) =>
                        at === index ? { ...item, kind: event.target.value as ChangeKind } : item,
                      ),
                    )
                  }
                  className="h-8 w-[86px] shrink-0 text-[11.5px]"
                >
                  {CHANGE_KINDS.map((kind) => (
                    <option key={kind.value} value={kind.value}>
                      {kind.label}
                    </option>
                  ))}
                </Select>
                <Input
                  value={change.text}
                  onChange={(event) =>
                    setChanges((current) =>
                      current.map((item, at) =>
                        at === index ? { ...item, text: event.target.value } : item,
                      ),
                    )
                  }
                  maxLength={240}
                  className="h-8 flex-1 text-[12px]"
                />
                <IconButton
                  label="删除这条日志"
                  className="btn-icon-sm"
                  onClick={() => setChanges((current) => current.filter((_, at) => at !== index))}
                >
                  <Trash2 size={12} />
                </IconButton>
              </div>
            ))}
            {changes.length === 0 ? (
              <p className="py-1 text-[11.5px] text-faint">没有日志条目，客户端时间线里只有版本号。</p>
            ) : null}
          </div>
        </div>

        <p className="flex items-center gap-1.5 text-[11px] text-faint">
          <Check size={12} />
          发布是全量生效：所有设备下次同步拿到同一份内容，不需要灰度。
        </p>
      </div>
    </Modal>
  )
}