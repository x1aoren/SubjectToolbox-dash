import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  BookOpen,
  Check,
  ChevronDown,
  ChevronUp,
  CloudUpload,
  Download,
  Eye,
  EyeOff,
  Layers,
  Pencil,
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
import type {
  Poem,
  PoemBook,
  PoetryDetailResponse,
  PoetryDiff,
  PoetryIssue,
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

interface Selection {
  bookId: string
  poemId: string
}

function emptyPoem(id: string): Poem {
  return {
    id,
    title: '新篇目',
    author: '',
    dynasty: '',
    preface: [],
    lines: [''],
    breaks: [],
    notes: [],
    appreciation: '',
  }
}

function newPoemId(taken: Set<string>): string {
  // 用时间戳生成一个稳定、不重复的内部 id；编辑界面不暴露它
  let id = `p${Date.now().toString(36)}`
  while (taken.has(id)) id = `${id}x`
  return id
}

function newBookId(taken: Set<string>): string {
  let index = 1
  while (taken.has(`book-${index}`)) index += 1
  return `book-${index}`
}

function allPoemIds(books: PoemBook[]): Set<string> {
  const ids = new Set<string>()
  for (const book of books) for (const poem of book.poems) ids.add(poem.id)
  return ids
}

/** 按分段起点把正文切成若干段，预览用。 */
function segmentsOf(lines: string[], breaks: number[]): string[][] {
  const starts = [0, ...breaks.filter((index) => index > 0 && index < lines.length).sort((a, b) => a - b)]
  return starts.map((start, index) => lines.slice(start, starts[index + 1] ?? lines.length))
}

/**
 * 把整段粘贴的文本拆成「正文行 + 分段」。
 *
 * 约定：一行一句，**空行表示接下来要另起一段**——这正好对上词的上片 / 下片、
 * 文言文的自然段，从课本或网页上直接复制过来不用先手工拆。
 */
function parsePastedLines(text: string): { lines: string[]; breaks: number[] } {
  const lines: string[] = []
  const breaks: number[] = []
  let pendingBreak = false
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) {
      pendingBreak = true
      continue
    }
    if (pendingBreak && lines.length > 0) breaks.push(lines.length)
    pendingBreak = false
    lines.push(line)
  }
  return { lines, breaks }
}

function issuesOf(issues: PoetryIssue[], poemId: string, field?: string): PoetryIssue[] {
  return issues.filter(
    (issue) => issue.poemId === poemId && (field === undefined || issue.field === field),
  )
}

/** 发布日志的默认草稿：从差异里拼几句人话，发布前还能改。 */
function suggestedChanges(diff: PoetryDiff): Array<{ kind: ChangeKind; text: string }> {
  const items: Array<{ kind: ChangeKind; text: string }> = []
  for (const entry of diff.added.slice(0, 8)) {
    items.push({ kind: 'NEW', text: `古诗词：新增《${entry.title}》（${entry.bookTitle}）` })
  }
  for (const entry of diff.removed.slice(0, 8)) {
    items.push({ kind: 'FIX', text: `古诗词：移除《${entry.title}》` })
  }
  for (const entry of diff.changed.slice(0, 10)) {
    items.push({
      kind: 'IMPROVE',
      text: `古诗词：《${entry.title}》修订${entry.fields.join('、')}`,
    })
  }
  if (diff.booksAdded.length > 0) {
    items.push({ kind: 'NEW', text: `古诗词：新增册「${diff.booksAdded.join('、')}」` })
  }
  if (diff.booksRemoved.length > 0) {
    items.push({ kind: 'FIX', text: `古诗词：移除册「${diff.booksRemoved.join('、')}」` })
  }
  if (diff.booksChanged.length > 0) {
    items.push({ kind: 'IMPROVE', text: `古诗词：册名调整「${diff.booksChanged.join('、')}」` })
  }
  return items.slice(0, 30)
}

function describeDiff(diff: PoetryDiff | undefined): string {
  if (!diff) return '没有改动'
  const parts: string[] = []
  if (diff.added.length) parts.push(`新增 ${diff.added.length} 篇`)
  if (diff.removed.length) parts.push(`移除 ${diff.removed.length} 篇`)
  if (diff.changed.length) parts.push(`修改 ${diff.changed.length} 篇`)
  if (diff.booksAdded.length) parts.push(`新增 ${diff.booksAdded.length} 册`)
  if (diff.booksRemoved.length) parts.push(`移除 ${diff.booksRemoved.length} 册`)
  if (diff.booksChanged.length) parts.push(`册名改 ${diff.booksChanged.length} 册`)
  return parts.length ? parts.join(' · ') : '没有改动'
}

/* ------------------------------------------------------------------ */
/* 页面                                                                */
/* ------------------------------------------------------------------ */

export function ContentPoetryPage(): React.JSX.Element {
  const { can } = useAuth()
  const { toast } = useToast()
  const canPublish = can('content.publish')

  const { data, loading, error, reload } = useApi<PoetryDetailResponse>('/api/content/poetry')

  const [detail, setDetail] = useState<PoetryDetailResponse | null>(null)
  const [books, setBooks] = useState<PoemBook[]>([])
  const [selection, setSelection] = useState<Selection | null>(null)
  const [query, setQuery] = useState('')
  const [preview, setPreview] = useState(false)

  const [dirtyTick, setDirtyTick] = useState(0)
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const [saveError, setSaveError] = useState('')

  const [importOpen, setImportOpen] = useState(false)
  const [publishOpen, setPublishOpen] = useState(false)
  const [discardOpen, setDiscardOpen] = useState(false)
  const [renamingBook, setRenamingBook] = useState<string | null>(null)
  const [confirmState, setConfirmState] = useState<{
    title: string
    description: string
    label: string
    run: () => void
  } | null>(null)

  const booksRef = useRef<PoemBook[]>([])
  booksRef.current = books
  const detailRef = useRef<PoetryDetailResponse | null>(null)
  detailRef.current = detail
  const canPublishRef = useRef(canPublish)
  canPublishRef.current = canPublish
  const queueRef = useRef<Promise<void>>(Promise.resolve())

  const adopt = (next: PoetryDetailResponse): void => {
    setDetail(next)
    setBooks(next.books)
    setSelection((current) => {
      const stillThere = current
        ? next.books.some(
            (book) =>
              book.id === current.bookId && book.poems.some((poem) => poem.id === current.poemId),
          )
        : false
      if (stillThere) return current
      const first = next.books.find((book) => book.poems.length > 0)
      return first ? { bookId: first.id, poemId: first.poems[0]!.id } : null
    })
    setSaveState('idle')
    setSaveError('')
  }

  useEffect(() => {
    if (data) adopt(data)
    // adopt 只依赖服务端返回，故意不把函数放进依赖，避免每次渲染都重置本地状态
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data])

  /** 串行保存：后一次一定读得到前一次写下的草稿，不会出现旧响应覆盖新内容。 */
  const flush = (): Promise<void> => {
    const run = async (): Promise<void> => {
      if (!detailRef.current?.exists || !canPublishRef.current) return
      setSaveState('saving')
      try {
        const response = await put<PoetryDetailResponse>('/api/content/poetry/draft', {
          books: booksRef.current,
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
    // flush 读的是 ref，不需要进依赖
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dirtyTick])

  const touch = (): void => {
    setDirtyTick((value) => value + 1)
    setSaveState('saving')
  }

  const mutate = (updater: (current: PoemBook[]) => PoemBook[]): void => {
    setBooks((current) => updater(current))
    touch()
  }

  const counts = detail?.counts ?? { books: 0, poems: 0, notes: 0, lines: 0 }
  const issues = detail?.issues ?? []
  const diff = detail?.diff
  const dirty = detail?.dirty ?? false
  const exists = detail?.exists ?? false

  const selected = useMemo(() => {
    if (!selection) return null
    const book = books.find((item) => item.id === selection.bookId)
    const poem = book?.poems.find((item) => item.id === selection.poemId)
    return book && poem ? { book, poem } : null
  }, [books, selection])

  const filtered = useMemo(() => {
    const keyword = query.trim()
    if (!keyword) return books
    return books
      .map((book) => ({
        ...book,
        poems: book.poems.filter(
          (poem) =>
            poem.title.includes(keyword) ||
            poem.author.includes(keyword) ||
            poem.dynasty.includes(keyword) ||
            poem.lines.some((line) => line.includes(keyword)),
        ),
      }))
      .filter((book) => book.poems.length > 0 || book.title.includes(keyword))
  }, [books, query])

  /* ---- 册操作 ---- */

  const addBook = (): void => {
    const id = newBookId(new Set(books.map((book) => book.id)))
    mutate((current) => [...current, { id, title: '新册', poems: [] }])
    setRenamingBook(id)
  }

  const renameBook = (bookId: string, title: string): void => {
    mutate((current) =>
      current.map((book) => (book.id === bookId ? { ...book, title } : book)),
    )
  }

  const moveBook = (bookId: string, delta: number): void => {
    mutate((current) => {
      const index = current.findIndex((book) => book.id === bookId)
      const target = index + delta
      if (index < 0 || target < 0 || target >= current.length) return current
      const next = [...current]
      const [moved] = next.splice(index, 1)
      next.splice(target, 0, moved!)
      return next
    })
  }

  const removeBook = (book: PoemBook): void => {
    setConfirmState({
      title: `删除「${book.title}」？`,
      description: `这一册里的 ${book.poems.length} 篇会一起删掉。删除后要点「发布」才会同步到平板。`,
      label: '删除这一册',
      run: () => {
        mutate((current) => current.filter((item) => item.id !== book.id))
        setSelection(null)
      },
    })
  }

  /* ---- 篇目操作 ---- */

  const addPoem = (bookId: string): void => {
    const id = newPoemId(allPoemIds(books))
    const poem = emptyPoem(id)
    mutate((current) =>
      current.map((book) =>
        book.id === bookId ? { ...book, poems: [...book.poems, poem] } : book,
      ),
    )
    setSelection({ bookId, poemId: id })
  }

  const replacePoem = (bookId: string, poemId: string, next: Poem): void => {
    mutate((current) =>
      current.map((book) =>
        book.id === bookId
          ? { ...book, poems: book.poems.map((poem) => (poem.id === poemId ? next : poem)) }
          : book,
      ),
    )
  }

  const deletePoem = (bookId: string, poem: Poem): void => {
    setConfirmState({
      title: `删除《${poem.title || '未命名篇目'}》？`,
      description: '删除后要点「发布」才会同步到平板；现在还可以点「丢弃改动」撤销。',
      label: '删除这一篇',
      run: () => {
        mutate((current) =>
          current.map((book) =>
            book.id === bookId
              ? { ...book, poems: book.poems.filter((item) => item.id !== poem.id) }
              : book,
          ),
        )
        setSelection(null)
      },
    })
  }

  const movePoem = (bookId: string, poemId: string, delta: number): void => {
    mutate((current) =>
      current.map((book) => {
        if (book.id !== bookId) return book
        const index = book.poems.findIndex((poem) => poem.id === poemId)
        const target = index + delta
        if (index < 0 || target < 0 || target >= book.poems.length) return book
        const poems = [...book.poems]
        const [moved] = poems.splice(index, 1)
        poems.splice(target, 0, moved!)
        return { ...book, poems }
      }),
    )
  }

  const movePoemToBook = (fromBookId: string, poemId: string, toBookId: string): void => {
    if (fromBookId === toBookId) return
    mutate((current) => {
      const source = current.find((book) => book.id === fromBookId)
      const poem = source?.poems.find((item) => item.id === poemId)
      if (!poem) return current
      return current.map((book) => {
        if (book.id === fromBookId) {
          return { ...book, poems: book.poems.filter((item) => item.id !== poemId) }
        }
        if (book.id === toBookId) return { ...book, poems: [...book.poems, poem] }
        return book
      })
    })
    setSelection({ bookId: toBookId, poemId })
  }

  /* ---- 导入 / 丢弃 / 发布 ---- */

  const handleImport = async (
    text: string,
    fileName: string,
    force: boolean,
  ): Promise<void> => {
    try {
      const response = await post<PoetryDetailResponse>('/api/content/poetry/import', {
        text,
        fileName,
        force,
      })
      adopt(response)
      setImportOpen(false)
      toast(`已导入 ${response.counts.books} 册 / ${response.counts.poems} 篇`, 'success')
      // 不再调 reload()：那是另一次 GET，回包可能晚于之后的自动保存，把新状态盖回旧值
    } catch (caught) {
      toast(errorMessage(caught), 'error')
    }
  }

  const handleDiscard = async (): Promise<void> => {
    try {
      const response = await post<PoetryDetailResponse>('/api/content/poetry/discard')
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
      // 发布读的是服务端草稿，先把本地还没落库的编辑推上去
      await flush()
      const response = await post<PoetryDetailResponse>('/api/content/poetry/publish', {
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
          title="读取云端古诗词失败"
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
  // 没改动、且已经发不过一次，就没有可下发的东西；从没发布过时允许把导入的内容先推一版
  const nothingToPublish = !dirty && (detail?.publishedVersion ?? 0) > 0
  const publishDisabled = !exists || publishBlocked || nothingToPublish

  return (
    <div className="animate-fade-in">
      <PageHeader
        eyebrow="内容更新 · 古诗词"
        title="古诗词内容"
        description="把 poems.json 渲染成「册 → 篇目」条目，改正文、断句、注释、赏析都在这里；自动保存草稿，点发布才下发到平板。"
        actions={
          <>
            <IconButton label="刷新" onClick={reload}>
              <RefreshCw size={15} />
            </IconButton>
            {exists ? (
              <a
                href="/api/content/poetry/export"
                className="btn btn-outline btn-sm"
                download="poems.json"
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
            '云端还没有古诗词，先点「导入 JSON」'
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
            .map((issue) => `${issue.poemTitle ? `《${issue.poemTitle}》` : issue.bookTitle}${issue.message}`)
            .join('；')}
          {issues.length > 3 ? `；另有 ${issues.length - 3} 处` : ''}
        </div>
      ) : null}

      <div className="grid items-start gap-3 lg:grid-cols-[330px_minmax(0,1fr)]">
        <Card className="overflow-hidden">
          <CardHeader
            title="册 / 篇目"
            description={`${counts.books} 册 · ${counts.poems} 篇 · ${counts.notes} 条注释`}
            action={
              canPublish ? (
                <Button size="xs" variant="ghost" icon={<Plus size={12} />} onClick={addBook}>
                  新增册
                </Button>
              ) : null
            }
          />
          <div className="px-3 pb-2">
            <SearchInput value={query} onChange={setQuery} placeholder="搜标题 / 作者 / 正文" />
          </div>
          <div className="max-h-[calc(100vh-320px)] overflow-y-auto pb-2">
            {!exists ? (
              <div className="px-4 py-6 text-center text-[11.5px] text-faint">
                还没有导入内容。
              </div>
            ) : filtered.length === 0 ? (
              <div className="px-4 py-6 text-center text-[11.5px] text-faint">没有匹配的篇目。</div>
            ) : (
              filtered.map((book) => {
                const index = books.findIndex((item) => item.id === book.id)
                const hidden = query.trim() && book.poems.length === 0
                return (
                  <div key={book.id} className="mb-1">
                    <div className="group flex items-center gap-1 px-2 py-1.5">
                      {renamingBook === book.id ? (
                        <Input
                          autoFocus
                          value={book.title}
                          className="h-7 flex-1 text-[12px]"
                          onChange={(event) => renameBook(book.id, event.target.value)}
                          onBlur={() => setRenamingBook(null)}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter') setRenamingBook(null)
                          }}
                        />
                      ) : (
                        <>
                          <span className="flex-1 truncate text-[11.5px] font-semibold text-muted">
                            {book.title || '未命名册'}
                          </span>
                          <span className="num text-[10.5px] text-faint">{book.poems.length}</span>
                          {canPublish ? (
                            <>
                              <IconButton
                                label="重命名"
                                className="btn-icon-sm"
                                onClick={() => setRenamingBook(book.id)}
                              >
                                <Pencil size={11} />
                              </IconButton>
                              <IconButton
                                label="上移"
                                className="btn-icon-sm"
                                disabled={index <= 0}
                                onClick={() => moveBook(book.id, -1)}
                              >
                                <ChevronUp size={11} />
                              </IconButton>
                              <IconButton
                                label="下移"
                                className="btn-icon-sm"
                                disabled={index >= books.length - 1}
                                onClick={() => moveBook(book.id, 1)}
                              >
                                <ChevronDown size={11} />
                              </IconButton>
                              <IconButton
                                label="删除这一册"
                                className="btn-icon-sm"
                                onClick={() => removeBook(book)}
                              >
                                <Trash2 size={11} />
                              </IconButton>
                              <IconButton
                                label="新增篇目"
                                className="btn-icon-sm"
                                onClick={() => addPoem(book.id)}
                              >
                                <Plus size={11} />
                              </IconButton>
                            </>
                          ) : null}
                        </>
                      )}
                    </div>
                    {hidden ? null : (
                      <div className="space-y-px">
                        {book.poems.map((poem) => {
                          const active =
                            selection?.bookId === book.id && selection.poemId === poem.id
                          const change = diff?.added.some((entry) => entry.id === poem.id)
                            ? 'NEW'
                            : diff?.changed.some((entry) => entry.id === poem.id)
                              ? 'EDIT'
                              : diff?.removed.some((entry) => entry.id === poem.id)
                                ? 'DEL'
                                : null
                          return (
                            <button
                              key={poem.id}
                              type="button"
                              onClick={() => setSelection({ bookId: book.id, poemId: poem.id })}
                              className={cn(
                                'w-full rounded-lg px-2.5 py-1.5 text-left transition-colors',
                                active ? 'bg-brand-soft' : 'hover:bg-surface-2',
                              )}
                            >
                              <span className="flex items-center gap-1.5">
                                <span
                                  className={cn(
                                    'flex-1 truncate text-[12.5px]',
                                    active ? 'text-brand-strong' : 'text-ink',
                                  )}
                                >
                                  {poem.title || '未命名篇目'}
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
                                {issues.some((issue) => issue.poemId === poem.id) ? (
                                  <span className="shrink-0 rounded bg-warn-soft px-1 text-[9.5px] text-warn">
                                    !
                                  </span>
                                ) : null}
                              </span>
                              <span className="mt-0.5 block truncate text-[10.5px] text-faint">
                                {[poem.dynasty, poem.author].filter(Boolean).join(' · ') || '未填作者'}
                                {' · '}
                                {poem.lines.length} 行
                              </span>
                            </button>
                          )
                        })}
                        {book.poems.length === 0 ? (
                          <div className="px-2.5 py-2 text-[10.5px] text-faint">
                            这一册还是空的{canPublish ? '，点册名右侧的「+」加一篇' : ''}
                          </div>
                        ) : null}
                      </div>
                    )}
                  </div>
                )
              })
            )}
          </div>
        </Card>

        <div className="space-y-3">
          {!exists ? (
            <Card>
              <EmptyState
                icon={<BookOpen size={20} />}
                title="先把当前的 poems.json 导进来"
                description="从客户端的 app/src/main/assets/content/chinese/poems.json 取一份上传；导入后就能在这里按条目改，改完发布即全量下发。"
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
            <PoemEditor
              book={selected.book}
              poem={selected.poem}
              books={books}
              issues={issues}
              readOnly={!canPublish}
              preview={preview}
              onTogglePreview={() => setPreview((value) => !value)}
              canMoveUp={selected.book.poems.findIndex((item) => item.id === selected.poem.id) > 0}
              canMoveDown={
                selected.book.poems.findIndex((item) => item.id === selected.poem.id) <
                selected.book.poems.length - 1
              }
              onReplace={(next) => replacePoem(selected.book.id, selected.poem.id, next)}
              onMoveBook={(bookId) => movePoemToBook(selected.book.id, selected.poem.id, bookId)}
              onMoveOrder={(delta) => movePoem(selected.book.id, selected.poem.id, delta)}
              onDelete={() => deletePoem(selected.book.id, selected.poem)}
            />
          ) : (
            <Card>
              <EmptyState
                icon={<BookOpen size={20} />}
                title="从左边选一篇开始改"
                description="左侧按册列出现有篇目，带「改」标记的是这次还没发布的改动。"
              />
            </Card>
          )}

          <Card className="overflow-hidden">
            <CardHeader
              title="未发布改动"
              description={
                diff && diff.total > 0
                  ? `${describeDiff(diff)}；发布后才同步到平板`
                  : dirty
                    ? '只有册级改动（册名 / 册顺序）'
                    : '草稿与上次导入 / 发布的内容一致'
              }
              action={dirty ? <Badge tone="amber">待发布</Badge> : <Badge tone="green">已同步</Badge>}
            />
            <div className="px-4 pb-4">
              <DiffList diff={diff} />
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
          当前有 {describeDiff(diff)}
          ，丢弃后这些编辑都会消失。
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

interface PoemEditorProps {
  book: PoemBook
  poem: Poem
  books: PoemBook[]
  issues: PoetryIssue[]
  readOnly: boolean
  preview: boolean
  onTogglePreview: () => void
  canMoveUp: boolean
  canMoveDown: boolean
  onReplace: (next: Poem) => void
  onMoveBook: (bookId: string) => void
  onMoveOrder: (delta: number) => void
  onDelete: () => void
}

function PoemEditor({
  book,
  poem,
  books,
  issues,
  readOnly,
  preview,
  onTogglePreview,
  canMoveUp,
  canMoveDown,
  onReplace,
  onMoveBook,
  onMoveOrder,
  onDelete,
}: PoemEditorProps): React.JSX.Element {
  const patch = (next: Partial<Poem>): void => onReplace({ ...poem, ...next })

  const [pasteOpen, setPasteOpen] = useState(false)
  const [pasteText, setPasteText] = useState('')
  const pasted = parsePastedLines(pasteText)
  const pastedSegments = segmentsOf(pasted.lines, pasted.breaks).length

  const applyPaste = (): void => {
    if (pasted.lines.length === 0) return
    onReplace({ ...poem, lines: pasted.lines, breaks: pasted.breaks })
    setPasteOpen(false)
    setPasteText('')
  }

  const insertLine = (at: number): void => {
    const lines = [...poem.lines]
    lines.splice(at, 0, '')
    // 分段点跟着行一起往后挪，原有段落归属不变
    const breaks = poem.breaks.map((index) => (index >= at ? index + 1 : index))
    onReplace({ ...poem, lines, breaks })
  }

  const removeLine = (at: number): void => {
    const lines = poem.lines.filter((_, index) => index !== at)
    const breaks = poem.breaks
      .filter((index) => index !== at)
      .map((index) => (index > at ? index - 1 : index))
      .filter((index) => index > 0 && index < lines.length)
    onReplace({ ...poem, lines, breaks })
  }

  const toggleBreak = (index: number): void => {
    if (index === 0) return
    const breaks = poem.breaks.includes(index)
      ? poem.breaks.filter((item) => item !== index)
      : [...poem.breaks, index].sort((a, b) => a - b)
    patch({ breaks })
  }

  const setNote = (index: number, key: 'term' | 'explain', value: string): void => {
    patch({
      notes: poem.notes.map((note, at) => (at === index ? { ...note, [key]: value } : note)),
    })
  }

  const titleError = issuesOf(issues, poem.id, 'title')[0]?.message
  const authorError = issuesOf(issues, poem.id, 'author')[0]?.message
  const dynastyError = issuesOf(issues, poem.id, 'dynasty')[0]?.message
  const lineIssues = issuesOf(issues, poem.id, 'lines')
  const noteIssues = issuesOf(issues, poem.id, 'notes')

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-start justify-between gap-2 px-5 pt-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h3 className="truncate text-[15px] font-semibold text-ink">
              {poem.title || '未命名篇目'}
            </h3>
            <Badge tone="neutral">{book.title || '未命名册'}</Badge>
            {issues.some((issue) => issue.poemId === poem.id) ? (
              <Badge tone="amber">待修</Badge>
            ) : null}
          </div>
          <p className="mt-0.5 text-[11.5px] text-faint">
            id <span className="font-mono">{poem.id}</span> · {poem.lines.length} 行 ·{' '}
            {poem.notes.length} 条注释
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1">
          <Button
            size="xs"
            variant="ghost"
            icon={preview ? <EyeOff size={12} /> : <Eye size={12} />}
            onClick={onTogglePreview}
          >
            {preview ? '收起预览' : '预览'}
          </Button>
          {!readOnly ? (
            <>
              <IconButton label="上移" disabled={!canMoveUp} onClick={() => onMoveOrder(-1)}>
                <ChevronUp size={13} />
              </IconButton>
              <IconButton label="下移" disabled={!canMoveDown} onClick={() => onMoveOrder(1)}>
                <ChevronDown size={13} />
              </IconButton>
              <IconButton label="删除这一篇" onClick={onDelete}>
                <Trash2 size={13} />
              </IconButton>
            </>
          ) : null}
        </div>
      </div>

      {preview ? (
        <div className="px-5 py-4">
          <PoetryPreview poem={poem} />
        </div>
      ) : null}

      <div className="grid gap-3 px-5 py-4 sm:grid-cols-3">
        <Field label="标题" required error={titleError}>
          <Input
            value={poem.title}
            disabled={readOnly}
            onChange={(event) => patch({ title: event.target.value })}
          />
        </Field>
        <Field label="作者" required error={authorError}>
          <Input
            value={poem.author}
            disabled={readOnly}
            onChange={(event) => patch({ author: event.target.value })}
          />
        </Field>
        <Field label="朝代" required error={dynastyError} hint="远古写「先秦」，现代文写「现代」">
          <Input
            value={poem.dynasty}
            disabled={readOnly}
            onChange={(event) => patch({ dynasty: event.target.value })}
          />
        </Field>
        <Field label="所属册" className="sm:col-span-3">
          <Select
            value={book.id}
            disabled={readOnly}
            onChange={(event) => onMoveBook(event.target.value)}
          >
            {books.map((item) => (
              <option key={item.id} value={item.id}>
                {item.title || '未命名册'}（{item.poems.length} 篇）
              </option>
            ))}
          </Select>
        </Field>
      </div>

      <div className="border-t border-line px-5 py-4">
        <div className="mb-2 flex items-end justify-between gap-2">
          <div>
            <p className="field-label">正文</p>
            <p className="field-hint">
              一行一句；点行首的 ¶ 从这一行起另起一段（词的上片 / 下片、文言文的自然段）。
            </p>
          </div>
          {!readOnly ? (
            <>
              <Button
                size="xs"
                variant="outline"
                icon={<Upload size={12} />}
                onClick={() => setPasteOpen(true)}
              >
                粘贴整段
              </Button>
              <Button
                size="xs"
                variant="ghost"
                icon={<Plus size={12} />}
                onClick={() => insertLine(poem.lines.length)}
              >
                加一行
              </Button>
            </>
          ) : null}
        </div>
        <div className="space-y-1">
          {poem.lines.map((line, index) => (
            <div key={index} className="flex items-center gap-1">
              <span className="num w-5 shrink-0 text-right text-[10.5px] text-faint">
                {index + 1}
              </span>
              <button
                type="button"
                disabled={readOnly || index === 0}
                title={index === 0 ? '首段不需要分段' : '从这一行起另起一段'}
                onClick={() => toggleBreak(index)}
                className={cn(
                  'h-6 w-6 shrink-0 rounded-md text-[11px] transition-colors',
                  index === 0
                    ? 'cursor-default text-transparent'
                    : poem.breaks.includes(index)
                      ? 'bg-brand-soft text-brand-strong'
                      : 'text-faint hover:bg-surface-2 hover:text-ink',
                )}
              >
                ¶
              </button>
              <Input
                value={line}
                disabled={readOnly}
                onChange={(event) => {
                  const lines = [...poem.lines]
                  lines[index] = event.target.value
                  patch({ lines })
                }}
                className="h-8 flex-1 text-[12.5px]"
              />
              {!readOnly ? (
                <>
                  <IconButton
                    label="在下面插一行"
                    className="btn-icon-sm"
                    onClick={() => insertLine(index + 1)}
                  >
                    <Plus size={12} />
                  </IconButton>
                  <IconButton
                    label="删除这一行"
                    className="btn-icon-sm"
                    onClick={() => removeLine(index)}
                  >
                    <Trash2 size={12} />
                  </IconButton>
                </>
              ) : null}
            </div>
          ))}
        </div>
        {lineIssues.length > 0 ? (
          <p className="mt-2 text-[11.5px] text-warn">{lineIssues[0]!.message}</p>
        ) : null}
      </div>

      <div className="border-t border-line px-5 py-4">
        <div className="mb-2 flex items-end justify-between gap-2">
          <div>
            <p className="field-label">注释</p>
            <p className="field-hint">客户端在正文下方按「词条 + 释义」列出，缺一项会渲染成半条空行。</p>
          </div>
          {!readOnly ? (
            <Button
              size="xs"
              variant="ghost"
              icon={<Plus size={12} />}
              onClick={() => patch({ notes: [...poem.notes, { term: '', explain: '' }] })}
            >
              加注释
            </Button>
          ) : null}
        </div>
        <div className="space-y-1">
          {poem.notes.map((note, index) => (
            <div key={index} className="flex items-center gap-1">
              <Input
                value={note.term}
                disabled={readOnly}
                placeholder="词条"
                onChange={(event) => setNote(index, 'term', event.target.value)}
                className="h-8 w-[150px] shrink-0 text-[12px]"
              />
              <Input
                value={note.explain}
                disabled={readOnly}
                placeholder="释义"
                onChange={(event) => setNote(index, 'explain', event.target.value)}
                className="h-8 flex-1 text-[12px]"
              />
              {!readOnly ? (
                <IconButton
                  label="删除这条注释"
                  className="btn-icon-sm"
                  onClick={() => patch({ notes: poem.notes.filter((_, at) => at !== index) })}
                >
                  <Trash2 size={12} />
                </IconButton>
              ) : null}
            </div>
          ))}
          {poem.notes.length === 0 ? (
            <p className="py-1 text-[11.5px] text-faint">还没有注释。</p>
          ) : null}
        </div>
        {noteIssues.length > 0 ? (
          <p className="mt-2 text-[11.5px] text-warn">{noteIssues[0]!.message}</p>
        ) : null}
      </div>

      <div className="grid gap-3 border-t border-line px-5 py-4">
        <Field
          label="序言 / 小序"
          hint="可选；一行一段。客户端排在正文之前，背诵模式不会遮。"
          className="sm:col-span-2"
        >
          {poem.preface.length > 0 ? (
            <div className="space-y-1">
              <Textarea
                rows={2}
                value={poem.preface.join('\n')}
                disabled={readOnly}
                onChange={(event) =>
                  patch({
                    preface: event.target.value.split(/\r?\n/).map((line) => line.trim()),
                  })
                }
              />
              {!readOnly ? (
                <Button size="xs" variant="ghost" onClick={() => patch({ preface: [] })}>
                  去掉序言
                </Button>
              ) : null}
            </div>
          ) : (
            <Button
              size="xs"
              variant="ghost"
              icon={<Plus size={12} />}
              disabled={readOnly}
              onClick={() => patch({ preface: [''] })}
            >
              添加序言
            </Button>
          )}
        </Field>
        <Field label="赏析">
          <Textarea
            rows={3}
            value={poem.appreciation}
            disabled={readOnly}
            onChange={(event) => patch({ appreciation: event.target.value })}
            placeholder="一两句话说清这首诗好在哪里，客户端显示在正文与注释之后。"
          />
        </Field>
      </div>

      <Modal
        open={pasteOpen}
        onClose={() => setPasteOpen(false)}
        title="粘贴整段正文"
        description="一行一句，空行表示另起一段；确认后会替换当前正文与分段（其余字段不动）。"
        size="lg"
        footer={
          <>
            <span className="flex-1" />
            <Button variant="ghost" size="sm" onClick={() => setPasteOpen(false)}>
              取消
            </Button>
            <Button size="sm" disabled={pasted.lines.length === 0} onClick={applyPaste}>
              用这段正文
            </Button>
          </>
        }
      >
        <Textarea
          rows={10}
          autoFocus
          value={pasteText}
          onChange={(event) => setPasteText(event.target.value)}
          placeholder={
            '独立寒秋，湘江北去，橘子洲头。\n看万山红遍，层林尽染；漫江碧透，百舸争流。\n\n空一行＝这里另起一段\n携来百侣曾游。忆往昔峥嵘岁月稠。'
          }
          className="text-[12.5px] leading-6"
        />
        <p className="mt-2 text-[11px] text-faint">
          {pasted.lines.length > 0
            ? `将生成 ${pasted.lines.length} 行 · ${pastedSegments} 段`
            : '还没有粘贴内容'}
        </p>
      </Modal>
    </Card>
  )
}

/* ------------------------------------------------------------------ */
/* 预览（照着客户端排版来）                                             */
/* ------------------------------------------------------------------ */

function PoetryPreview({ poem }: { poem: Poem }): React.JSX.Element {
  const segments = segmentsOf(poem.lines, poem.breaks)
  return (
    <div className="rounded-xl border border-line bg-surface-2 px-5 py-6">
      <h4 className="text-center text-[17px] font-semibold tracking-wide text-ink">
        {poem.title || '未命名篇目'}
      </h4>
      <p className="mt-1 text-center text-[11.5px] text-muted">
        {poem.dynasty ? `〔${poem.dynasty}〕` : ''}
        {poem.author || '佚名'}
      </p>
      {poem.preface.length > 0 ? (
        <div className="mx-auto mt-3 max-w-[520px] space-y-1 border-l-2 border-line pl-3">
          {poem.preface.filter(Boolean).map((line, index) => (
            <p key={index} className="text-[11.5px] leading-6 text-faint">
              {line}
            </p>
          ))}
        </div>
      ) : null}
      <div className="mt-4 space-y-3">
        {segments.map((segment, index) => (
          <div key={index} className="space-y-1">
            {segment.map((line, lineIndex) => (
              <p key={lineIndex} className="text-[14px] leading-7 text-ink">
                {line || ' '}
              </p>
            ))}
          </div>
        ))}
      </div>
      {poem.notes.length > 0 ? (
        <div className="mt-4 border-t border-line pt-3">
          <p className="text-[11px] font-medium text-muted">注释</p>
          <ul className="mt-1 space-y-0.5">
            {poem.notes.filter((note) => note.term || note.explain).map((note, index) => (
              <li key={index} className="text-[11.5px] leading-5 text-muted">
                <span className="font-medium text-ink">{note.term || '（缺词条）'}</span>
                {note.explain ? `：${note.explain}` : '：（缺释义）'}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {poem.appreciation ? (
        <div className="mt-3 rounded-lg bg-surface px-3 py-2">
          <p className="text-[11px] font-medium text-muted">赏析</p>
          <p className="mt-0.5 text-[11.5px] leading-6 text-ink">{poem.appreciation}</p>
        </div>
      ) : null}
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* 差异列表                                                            */
/* ------------------------------------------------------------------ */

function DiffList({ diff }: { diff: PoetryDiff | undefined }): React.JSX.Element {
  if (!diff || (diff.total === 0 && diff.booksAdded.length === 0 && diff.booksRemoved.length === 0 && diff.booksChanged.length === 0)) {
    return <p className="text-[11.5px] text-faint">暂时没有未发布的改动。</p>
  }
  const rows: Array<{ key: string; tone: 'green' | 'red' | 'amber' | 'neutral'; label: string; text: string }> = []
  for (const entry of diff.added) {
    rows.push({ key: `a-${entry.id}`, tone: 'green', label: '新增', text: `《${entry.title}》 ${entry.bookTitle}` })
  }
  for (const entry of diff.removed) {
    rows.push({ key: `r-${entry.id}`, tone: 'red', label: '移除', text: `《${entry.title}》 ${entry.bookTitle}` })
  }
  for (const entry of diff.changed) {
    rows.push({
      key: `c-${entry.id}`,
      tone: 'amber',
      label: '修改',
      text: `《${entry.title}》 ${entry.fields.join('、')}`,
    })
  }
  for (const title of diff.booksAdded) {
    rows.push({ key: `ba-${title}`, tone: 'neutral', label: '新册', text: title })
  }
  for (const title of diff.booksRemoved) {
    rows.push({ key: `br-${title}`, tone: 'neutral', label: '删册', text: title })
  }
  for (const title of diff.booksChanged) {
    rows.push({ key: `bc-${title}`, tone: 'neutral', label: '册名', text: title })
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
      const list = (parsed as { books?: unknown }).books
      if (!Array.isArray(list)) {
        setSummary('这不是 poems.json：顶层缺少 books 数组')
        return
      }
      const poems = list.reduce((sum: number, book) => {
        const items = (book as { poems?: unknown }).poems
        return sum + (Array.isArray(items) ? items.length : 0)
      }, 0)
      setSummary(`${list.length} 册 · ${poems} 篇`)
    } catch {
      setSummary('这不是合法的 JSON')
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={exists ? '重新导入古诗词 JSON' : '导入古诗词 JSON'}
      description="从客户端的 app/src/main/assets/content/chinese/poems.json 取一份上传。导入的内容会成为云端基线，之后都在这里按条目编辑。"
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
            disabled={!text || !summary.includes('篇')}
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
          <span className="text-[12.5px] text-ink">选择 poems.json</span>
          <span className="text-[11px] text-faint">
            只接受 .json；客户端里的路径是 app/src/main/assets/content/chinese/poems.json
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
  diff: PoetryDiff | undefined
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

  // 只在「打开」这一刻用当前差异预填：保存回包会换掉 diff 对象，
  // 如果跟着 diff 重置，会把用户正在改的日志条目冲掉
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
      title="发布古诗词内容"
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
            <DiffList diff={diff} />
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-[1fr_160px]">
          <Field label="版本说明" hint="发布记录里的一句话，例如「校正《琵琶行》正文错字」">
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
