/**
 * 古诗词（结构化内容数据集）在云端的「按条编辑」域。
 *
 * 为什么单独一层：
 * - 「内容版本」只认文件字节，管不了「第 3 行多了个错字」这种编辑。这里把
 *   `poems.json` 解析成册 / 篇目 / 注释，编辑器在结构化数据上改，发布时再序列化
 *   回同一个 JSON，仍然走 content-domain 的版本与下发链路——客户端不需要任何改动
 *   （AssetReader 的覆盖层本来就优先读云端那份 poems.json）。
 * - 草稿与基线分开存：草稿允许暂时填不全（边改边自动保存），发布时才按发布标准
 *   校验；「丢弃改动」就是把草稿恢复成基线。
 * - 未知字段原样保留：将来客户端给篇目加了新字段，云端编辑器不认识它，发布时
 *   也不会把它弄丢（对象整体透传，只覆盖编辑器认识的字段）。
 */
import { nowIso } from './db.js'
import {
  readDatasetRow,
  resetDatasetDraft,
  updateDatasetDraft,
  writeDatasetRow,
  type DatasetRow,
} from './dataset-store.js'
import { fail } from './http.js'
import {
  activeContentVersion,
  publishContentVersion,
  readContentBlob,
} from './content-domain.js'

export const POETRY_DATASET = 'poems'
export const POETRY_PATH = 'content/chinese/poems.json'
export const POETRY_TITLE = '古诗词'

/** 发布体积上限：当前文件约 93 KB，2 MB 足够，挡住误贴进来的大文件。 */
const MAX_PUBLISH_BYTES = 2 * 1024 * 1024

/** 编辑器认识的篇目字段；其余键在解析 / 序列化时原样透传。 */
const POEM_FIELDS = new Set([
  'id',
  'title',
  'author',
  'dynasty',
  'preface',
  'lines',
  'breaks',
  'notes',
  'appreciation',
])
const BOOK_FIELDS = new Set(['id', 'title', 'poems'])

/** 字段长度上限：超过只在发布时拦，不在保存时截断（截断等于悄悄丢数据）。 */
const LIMITS = {
  bookTitle: 40,
  title: 80,
  author: 40,
  dynasty: 20,
  line: 500,
  preface: 500,
  appreciation: 6000,
  term: 60,
  explain: 1000,
}

export interface PoemNote {
  term: string
  explain: string
}

export interface Poem {
  [key: string]: unknown
  id: string
  title: string
  author: string
  dynasty: string
  /** 诗前小序 / 词序；客户端排在正文之前，背诵模式不遮。 */
  preface: string[]
  lines: string[]
  /** 每个分段的起始行号；首段不必写。 */
  breaks: number[]
  notes: PoemNote[]
  appreciation: string
}

export interface PoemBook {
  [key: string]: unknown
  id: string
  title: string
  poems: Poem[]
}

export interface PoetryIssue {
  /** 册级问题时 poemId / poemTitle 为空串。 */
  bookId: string
  bookTitle: string
  poemId: string
  poemTitle: string
  /** 出问题的字段名（title / lines / notes …），便于前端定位。 */
  field: string
  message: string
}

export interface PoetryDiffEntry {
  id: string
  title: string
  bookId: string
  bookTitle: string
  /** 本次改了哪些字段（中文标签）；新增 / 删除的条目为空数组。 */
  fields: string[]
}

export interface PoetryDiff {
  added: PoetryDiffEntry[]
  removed: PoetryDiffEntry[]
  changed: PoetryDiffEntry[]
  booksAdded: string[]
  booksRemoved: string[]
  booksChanged: string[]
  /** 新增 + 删除 + 修改的篇目数（不含册级改动）。 */
  total: number
}

export interface PoetryDetail {
  /** 云端还没有导入过 poems.json 时为 false，此时 books 为空、其余元信息为默认值。 */
  exists: boolean
  key: string
  path: string
  title: string
  books: PoemBook[]
  counts: { books: number; poems: number; notes: number; lines: number }
  /** 按发布标准校验的问题列表；空数组表示可以发布。 */
  issues: PoetryIssue[]
  /** 草稿相对基线（上次导入 / 上次发布）的改动。 */
  diff: PoetryDiff
  importedAt: string
  importedBy: string
  savedAt: string
  savedBy: string
  dirty: boolean
  /** 基线对应的内容版本号；0 = 只导入过、还没从这条链路发布过。 */
  publishedVersion: number
  /** 当前对设备生效的内容版本号（来自 content-domain）。 */
  activeVersion: number
}

export interface PoetryPublishInput {
  notes: string
  changes: Array<{ kind?: string; text: string }>
  minAppVersionCode: number
}

type Actor = { id: string | null; name: string }

/* ------------------------------------------------------------------ */
/* 解析 / 规范化                                                        */
/* ------------------------------------------------------------------ */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function stringList(value: unknown): string[] {
  if (typeof value === 'string') {
    return value
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
  }
  if (!Array.isArray(value)) return []
  return value
    .map((item) => (typeof item === 'string' ? item.trim() : ''))
    .filter((line) => line.length > 0)
}

function integerList(value: unknown): number[] {
  if (!Array.isArray(value)) return []
  return value
    .map((item) => Number(item))
    .filter((item) => Number.isInteger(item))
}

function extrasOf(raw: Record<string, unknown>, known: Set<string>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(raw)) {
    if (known.has(key) || value === undefined) continue
    out[key] = value
  }
  return out
}

function coerceNotes(value: unknown): PoemNote[] {
  if (!Array.isArray(value)) return []
  const notes: PoemNote[] = []
  for (const item of value) {
    if (!isRecord(item)) continue
    notes.push({ term: text(item.term), explain: text(item.explain) })
  }
  return notes
}

function coercePoem(raw: Record<string, unknown>): Poem {
  const lines = stringList(raw.lines)
  // 分段只保留「真的落在正文里的行号」：删行 / 改行数后旧分段不会变成脏数据，
  // 客户端读的时候本来也会按 lines.indices 过滤，这里提前收敛。
  const breaks = [...new Set(integerList(raw.breaks))]
    .filter((index) => index > 0 && index < lines.length)
    .sort((left, right) => left - right)
  return {
    ...extrasOf(raw, POEM_FIELDS),
    id: text(raw.id),
    title: text(raw.title),
    author: text(raw.author),
    dynasty: text(raw.dynasty),
    preface: stringList(raw.preface),
    lines,
    breaks,
    notes: coerceNotes(raw.notes),
    appreciation: text(raw.appreciation),
  }
}

function coerceBook(raw: Record<string, unknown>): PoemBook {
  const poems = Array.isArray(raw.poems)
    ? raw.poems.filter(isRecord).map((poem) => coercePoem(poem))
    : []
  return {
    ...extrasOf(raw, BOOK_FIELDS),
    id: text(raw.id),
    title: text(raw.title),
    poems,
  }
}

/**
 * 把任意来源（上传的文件、浏览器发回的草稿）收敛成结构化册目。
 *
 * 只做类型收敛，不做发布校验：草稿可以暂时不合规（空标题、空正文都先留着），
 * 否则边打字边自动保存会一直报错。
 */
export function coercePoetryBooks(value: unknown): PoemBook[] {
  if (!Array.isArray(value)) return []
  return value.filter(isRecord).map((book) => coerceBook(book))
}

/** 严格解析上传的 JSON：形状不对直接 400，语义问题也当导入失败，保证基线是干净的。 */
function parseUploadedPoetry(document: unknown): PoemBook[] {
  if (!isRecord(document)) {
    fail(400, 'invalid_poetry', 'JSON 顶层应该是一个对象，形如 {"books":[ … ]}')
  }
  if (!Array.isArray(document.books)) {
    fail(400, 'invalid_poetry', 'JSON 里找不到 books 数组（形如 {"books":[ … ]}）')
  }
  // 类型收敛会丢掉非对象项；导入是「定基线」，宁可报错也不要悄悄少几篇
  document.books.forEach((book, index) => {
    if (!isRecord(book)) fail(400, 'invalid_poetry', `books[${index}] 不是对象`)
    if (book.poems !== undefined && !Array.isArray(book.poems)) {
      fail(400, 'invalid_poetry', `books[${index}].poems 不是数组`)
    }
    ;((book.poems ?? []) as unknown[]).forEach((poem, at) => {
      if (!isRecord(poem)) fail(400, 'invalid_poetry', `books[${index}].poems[${at}] 不是对象`)
    })
  })

  const books = coercePoetryBooks(document.books)
  if (books.length === 0) fail(400, 'poetry_empty', '文件里没有任何册')
  if (books.every((book) => book.poems.length === 0)) {
    fail(400, 'poetry_empty', '文件里没有任何篇目')
  }
  const issues = validatePoetry(books)
  if (issues.length > 0) {
    fail(400, 'poetry_invalid', `导入的文件有 ${issues.length} 处问题：${describeIssues(issues)}`)
  }
  return books
}

/* ------------------------------------------------------------------ */
/* 发布校验                                                            */
/* ------------------------------------------------------------------ */

function overLimit(field: string, value: string, limit: number): string | null {
  return value.length > limit ? `${field}超过 ${limit} 字（当前 ${value.length} 字）` : null
}

/**
 * 按发布标准校验。草稿保存不调用它，发布和「能否发布」提示调用。
 *
 * 这些规则都对着客户端读取逻辑来：id 是去重与差异的依据，正文不能空，
 * 注释项缺词或缺解释在 App 里会渲染成半条空行，分段越界会被静默丢掉。
 */
export function validatePoetry(books: PoemBook[]): PoetryIssue[] {
  const issues: PoetryIssue[] = []
  const push = (
    book: PoemBook,
    poem: Poem | null,
    field: string,
    message: string,
  ): void => {
    issues.push({
      bookId: book.id,
      bookTitle: book.title,
      poemId: poem?.id ?? '',
      poemTitle: poem?.title ?? '',
      field,
      message,
    })
  }

  if (books.length === 0) {
    issues.push({
      bookId: '',
      bookTitle: '',
      poemId: '',
      poemTitle: '',
      field: 'books',
      message: '至少要有一册',
    })
    return issues
  }

  const bookIds = new Set<string>()
  const poemIds = new Map<string, string>()
  let poemCount = 0

  for (const book of books) {
    if (!book.id) push(book, null, 'id', '册的 id 不能为空')
    else if (bookIds.has(book.id)) push(book, null, 'id', `册 id 重复：${book.id}`)
    bookIds.add(book.id)

    if (!book.title) push(book, null, 'title', '册名不能为空')
    const bookTitleIssue = overLimit('册名', book.title, LIMITS.bookTitle)
    if (bookTitleIssue) push(book, null, 'title', bookTitleIssue)

    if (book.poems.length === 0) push(book, null, 'poems', '这一册里还没有篇目')

    for (const poem of book.poems) {
      poemCount += 1
      if (!poem.id) {
        push(book, poem, 'id', '篇目 id 不能为空')
      } else if (poemIds.has(poem.id)) {
        push(book, poem, 'id', `篇目 id 重复：${poem.id}`)
      } else {
        poemIds.set(poem.id, book.id)
      }

      if (!poem.title) push(book, poem, 'title', '标题不能为空')
      const titleIssue = overLimit('标题', poem.title, LIMITS.title)
      if (titleIssue) push(book, poem, 'title', titleIssue)

      if (!poem.dynasty) push(book, poem, 'dynasty', '朝代不能为空（可填「现代」「先秦」）')
      const dynastyIssue = overLimit('朝代', poem.dynasty, LIMITS.dynasty)
      if (dynastyIssue) push(book, poem, 'dynasty', dynastyIssue)

      if (!poem.author) push(book, poem, 'author', '作者不能为空（无名氏可以写「佚名」）')
      const authorIssue = overLimit('作者', poem.author, LIMITS.author)
      if (authorIssue) push(book, poem, 'author', authorIssue)

      if (poem.lines.length === 0) push(book, poem, 'lines', '正文不能为空')
      poem.lines.forEach((line, index) => {
        if (!line) push(book, poem, 'lines', `第 ${index + 1} 行是空的`)
        const lineIssue = overLimit(`正文第 ${index + 1} 行`, line, LIMITS.line)
        if (lineIssue) push(book, poem, 'lines', lineIssue)
      })
      poem.preface.forEach((line, index) => {
        const prefaceIssue = overLimit(`序言第 ${index + 1} 行`, line, LIMITS.preface)
        if (prefaceIssue) push(book, poem, 'preface', prefaceIssue)
      })

      poem.notes.forEach((note, index) => {
        const label = `注释第 ${index + 1} 条`
        if (!note.term) push(book, poem, 'notes', `${label}缺少词条`)
        if (!note.explain) push(book, poem, 'notes', `${label}缺少释义`)
        const termIssue = overLimit(`${label}词条`, note.term, LIMITS.term)
        if (termIssue) push(book, poem, 'notes', termIssue)
        const explainIssue = overLimit(`${label}释义`, note.explain, LIMITS.explain)
        if (explainIssue) push(book, poem, 'notes', explainIssue)
      })

      const appreciationIssue = overLimit('赏析', poem.appreciation, LIMITS.appreciation)
      if (appreciationIssue) push(book, poem, 'appreciation', appreciationIssue)
    }
  }

  if (poemCount === 0) {
    issues.push({
      bookId: '',
      bookTitle: '',
      poemId: '',
      poemTitle: '',
      field: 'poems',
      message: '至少要有一篇',
    })
  }
  return issues
}

function describeIssues(issues: PoetryIssue[]): string {
  const head = issues.slice(0, 3).map((issue) => {
    const where = issue.poemTitle ? `《${issue.poemTitle}》` : `「${issue.bookTitle || '未命名册'}」`
    return `${where}${issue.message}`
  })
  const rest = issues.length > head.length ? `；另有 ${issues.length - head.length} 处` : ''
  return `${head.join('；')}${rest}`
}

/* ------------------------------------------------------------------ */
/* 差异                                                                */
/* ------------------------------------------------------------------ */

const DIFF_FIELDS: Array<{ key: keyof Poem & string; label: string }> = [
  { key: 'title', label: '标题' },
  { key: 'author', label: '作者' },
  { key: 'dynasty', label: '朝代' },
  { key: 'lines', label: '正文' },
  { key: 'breaks', label: '分段' },
  { key: 'notes', label: '注释' },
  { key: 'preface', label: '序言' },
  { key: 'appreciation', label: '赏析' },
]

function emptiedDiff(): PoetryDiff {
  return {
    added: [],
    removed: [],
    changed: [],
    booksAdded: [],
    booksRemoved: [],
    booksChanged: [],
    total: 0,
  }
}

/**
 * 基线与草稿的差异，按篇目 id 配对。
 *
 * 只到「这篇改了哪几个字段」这一层：版本日志要的是可读的一句话，
 * 逐字 diff 留给需要时再展开。跨册移动算「所在册」这个字段变了。
 */
export function diffPoetry(baseline: PoemBook[], draft: PoemBook[]): PoetryDiff {
  if (baseline.length === 0 && draft.length === 0) return emptiedDiff()

  const index = (books: PoemBook[]): Map<string, { poem: Poem; bookId: string; bookTitle: string }> => {
    const map = new Map<string, { poem: Poem; bookId: string; bookTitle: string }>()
    for (const book of books) {
      for (const poem of book.poems) {
        map.set(poem.id, { poem, bookId: book.id, bookTitle: book.title })
      }
    }
    return map
  }

  const before = index(baseline)
  const after = index(draft)
  const diff = emptiedDiff()

  for (const [id, entry] of after) {
    const previous = before.get(id)
    const label: PoetryDiffEntry = {
      id,
      title: entry.poem.title,
      bookId: entry.bookId,
      bookTitle: entry.bookTitle,
      fields: [],
    }
    if (!previous) {
      diff.added.push(label)
      continue
    }
    const fields: string[] = []
    for (const field of DIFF_FIELDS) {
      if (JSON.stringify(previous.poem[field.key]) !== JSON.stringify(entry.poem[field.key])) {
        fields.push(field.label)
      }
    }
    if (previous.bookId !== entry.bookId) fields.push('所在册')
    if (fields.length > 0) {
      diff.changed.push({ ...label, fields })
    }
  }

  for (const [id, entry] of before) {
    if (after.has(id)) continue
    diff.removed.push({
      id,
      title: entry.poem.title,
      bookId: entry.bookId,
      bookTitle: entry.bookTitle,
      fields: [],
    })
  }

  const beforeBooks = new Map(baseline.map((book) => [book.id, book]))
  const afterBooks = new Map(draft.map((book) => [book.id, book]))
  for (const [id, book] of afterBooks) {
    const previous = beforeBooks.get(id)
    if (!previous) diff.booksAdded.push(book.title)
    else if (previous.title !== book.title) diff.booksChanged.push(book.title)
  }
  for (const [id, book] of beforeBooks) {
    if (!afterBooks.has(id)) diff.booksRemoved.push(book.title)
  }

  diff.total = diff.added.length + diff.removed.length + diff.changed.length
  return diff
}

/* ------------------------------------------------------------------ */
/* 序列化                                                              */
/* ------------------------------------------------------------------ */

/**
 * 序列化回客户端读的那份 JSON。
 *
 * 两空格缩进 + 末尾换行：与安装包里那份 `poems.json` 的格式一致，
 * 需要下载下来人工比对时不会整文件都显示成「改动」。
 */
export function serializePoetry(books: PoemBook[]): string {
  return `${JSON.stringify({ books }, null, 2)}\n`
}

function parseStored(json: string): PoemBook[] {
  if (!json) return []
  try {
    const parsed: unknown = JSON.parse(json)
    if (!isRecord(parsed) || !Array.isArray(parsed.books)) return []
    return coercePoetryBooks(parsed.books)
  } catch {
    return []
  }
}

/* ------------------------------------------------------------------ */
/* 存储                                                                */
/* ------------------------------------------------------------------ */

function readRow(): DatasetRow | null {
  return readDatasetRow(POETRY_DATASET)
}

function writeRow(row: {
  baselineJson: string
  baselineAt: string
  baselineBy: string
  baselineVersion: number
  draftJson: string
  draftAt: string
  draftBy: string
}): void {
  writeDatasetRow({ dataset: POETRY_DATASET, path: POETRY_PATH, ...row })
}

function countsOf(books: PoemBook[]): PoetryDetail['counts'] {
  let poems = 0
  let notes = 0
  let lines = 0
  for (const book of books) {
    poems += book.poems.length
    for (const poem of book.poems) {
      notes += poem.notes.length
      lines += poem.lines.length
    }
  }
  return { books: books.length, poems, notes, lines }
}

function emptyDetail(): PoetryDetail {
  return {
    exists: false,
    key: POETRY_DATASET,
    path: POETRY_PATH,
    title: POETRY_TITLE,
    books: [],
    counts: { books: 0, poems: 0, notes: 0, lines: 0 },
    issues: [],
    diff: emptiedDiff(),
    importedAt: '',
    importedBy: '',
    savedAt: '',
    savedBy: '',
    dirty: false,
    publishedVersion: 0,
    activeVersion: activeContentVersion(),
  }
}

/** 控制台页面读的完整状态：结构 + 校验问题 + 差异 + 来源信息。 */
export function poetryDetail(): PoetryDetail {
  const row = readRow()
  if (!row) return emptyDetail()
  const books = parseStored(row.draft_json)
  const baseline = parseStored(row.baseline_json)
  return {
    exists: true,
    key: POETRY_DATASET,
    path: row.path || POETRY_PATH,
    title: POETRY_TITLE,
    books,
    counts: countsOf(books),
    issues: validatePoetry(books),
    diff: diffPoetry(baseline, books),
    importedAt: row.baseline_at,
    importedBy: row.baseline_by,
    savedAt: row.draft_at,
    savedBy: row.draft_by,
    dirty: row.draft_json !== row.baseline_json,
    publishedVersion: Number(row.baseline_version ?? 0),
    activeVersion: activeContentVersion(),
  }
}

/**
 * 首次访问时，如果云端还没导入过，但「当前生效内容版本」里已经有 poems.json
 * （以前在内容页整体替换上传过），就把它当成初始基线接管过来，省一次手动上传。
 */
export function ensurePoetryDataset(): PoetryDetail {
  if (readRow()) return poetryDetail()
  const version = activeContentVersion()
  if (version <= 0) return emptyDetail()
  let books: PoemBook[] | null = null
  try {
    const buffer = readContentBlob(version, POETRY_PATH)
    if (buffer) {
      const document: unknown = JSON.parse(buffer.toString('utf8').replace(/^\uFEFF/, ''))
      books = parseUploadedPoetry(document)
    }
  } catch {
    books = null
  }
  if (!books) return emptyDetail()

  const json = serializePoetry(books)
  const at = nowIso()
  writeRow({
    baselineJson: json,
    baselineAt: at,
    baselineBy: `内容版本 v${version}`,
    baselineVersion: version,
    draftJson: json,
    draftAt: at,
    draftBy: `内容版本 v${version}`,
  })
  return poetryDetail()
}

/* ------------------------------------------------------------------ */
/* 写入动作                                                            */
/* ------------------------------------------------------------------ */

export interface PoetryImportInput {
  text?: string
  contentBase64?: string
  fileName?: string
  /** 云端已有未发布的改动时，必须显式确认覆盖。 */
  force?: boolean
}

export function importPoetry(input: PoetryImportInput, actor: Actor): PoetryDetail {
  const raw =
    typeof input.contentBase64 === 'string' && input.contentBase64.trim()
      ? Buffer.from(input.contentBase64, 'base64').toString('utf8')
      : (input.text ?? '')
  if (!raw.trim()) fail(400, 'empty_file', '文件内容为空')
  if (Buffer.byteLength(raw, 'utf8') > MAX_PUBLISH_BYTES) {
    fail(400, 'file_too_large', '文件超过 2 MB，应该是传错了文件')
  }

  let document: unknown
  try {
    document = JSON.parse(raw.replace(/^\uFEFF/, ''))
  } catch (error) {
    const message = error instanceof Error ? error.message : '无法解析'
    fail(400, 'invalid_json', `不是合法的 JSON：${message}`)
  }

  const books = parseUploadedPoetry(document)
  const current = readRow()
  if (current && current.draft_json !== current.baseline_json && input.force !== true) {
    fail(409, 'draft_dirty', '云端还有未发布的改动，重新导入会覆盖它；确认后勾选「覆盖未发布改动」')
  }

  const json = serializePoetry(books)
  const at = nowIso()
  writeRow({
    baselineJson: json,
    baselineAt: at,
    baselineBy: actor.name,
    // 手动导入的基线不对应任何已发布版本（0）；这样即使还没改，也允许先把这份内容推一版出去。
    // 从「当前生效版本」自动接管的那条路径会写成那个真实版本号，见 ensurePoetryDataset。
    baselineVersion: 0,
    draftJson: json,
    draftAt: at,
    draftBy: actor.name,
  })
  return poetryDetail()
}

export function savePoetryDraft(books: unknown, actor: Actor): PoetryDetail {
  const row = readRow()
  if (!row) fail(400, 'no_dataset', '还没有导入古诗词 JSON，先点「导入 JSON」')
  if (!isRecord(books) || !Array.isArray(books.books)) {
    fail(400, 'invalid_draft', '草稿格式不对：应该形如 {"books":[ … ]}')
  }
  const normalized = coercePoetryBooks(books.books)
  const json = serializePoetry(normalized)
  const at = nowIso()
  updateDatasetDraft(POETRY_DATASET, json, at, actor.name)
  return poetryDetail()
}

export function discardPoetryDraft(actor: Actor): PoetryDetail {
  const row = readRow()
  if (!row) fail(400, 'no_dataset', '还没有导入古诗词 JSON')
  const at = nowIso()
  resetDatasetDraft(POETRY_DATASET, at, actor.name)
  return poetryDetail()
}

/**
 * 导出当前草稿的 JSON 文件。
 *
 * 发版时把云端这份同步回 APK 的 `assets/content/chinese/poems.json`，
 * 否则下个版本安装包里的诗词会退回旧内容（覆盖层只在云端版本更高时才更新）。
 */
export function poetryJsonFile(): { fileName: string; body: string } {
  const row = readRow()
  if (!row) fail(400, 'no_dataset', '还没有导入古诗词 JSON')
  const books = parseStored(row.draft_json)
  return { fileName: 'poems.json', body: serializePoetry(books) }
}

export interface PoetryPublishResult {
  version: number
  detail: PoetryDetail
}

/**
 * 发布：草稿 → 序列化 → 走内容版本发布。
 *
 * 复用 content-domain 的版本链路意味着设备覆盖、回滚、更新日志都不必再写一遍；
 * 发布成功后把这次的内容同时记为新的基线，于是「未发布改动」归零。
 */
export function publishPoetry(input: PoetryPublishInput, actor: Actor): PoetryPublishResult {
  const row = readRow()
  if (!row) fail(400, 'no_dataset', '还没有导入古诗词 JSON，先点「导入 JSON」')

  const books = parseStored(row.draft_json)
  const issues = validatePoetry(books)
  if (issues.length > 0) {
    fail(422, 'poetry_invalid', `还有 ${issues.length} 处需要先修好：${describeIssues(issues)}`)
  }

  const json = serializePoetry(books)
  const bytes = Buffer.byteLength(json, 'utf8')
  if (bytes > MAX_PUBLISH_BYTES) {
    fail(400, 'poetry_too_large', `序列化后有 ${Math.round(bytes / 1024)} KB，超过 2 MB 上限`)
  }

  const result = publishContentVersion(
    {
      notes: input.notes,
      minAppVersionCode: input.minAppVersionCode,
      files: [
        {
          path: POETRY_PATH,
          kind: 'json',
          contentBase64: Buffer.from(json, 'utf8').toString('base64'),
        },
      ],
      diagrams: [],
      removePaths: [],
      removeDiagramIds: [],
      changes: input.changes,
    },
    actor,
  )

  const at = nowIso()
  writeRow({
    baselineJson: json,
    baselineAt: at,
    baselineBy: actor.name,
    baselineVersion: result.version,
    draftJson: json,
    draftAt: at,
    draftBy: actor.name,
  })
  return { version: result.version, detail: poetryDetail() }
}