/**
 * 公式大全（结构化内容数据集）在云端的「按条编辑」域。
 *
 * 结构与古诗词同一套思路（草稿 / 基线 / 差异 / 发布走内容版本），差别在数据形态：
 * - 公式是「学科 → 板块 → 知识点」三级的扁平列表，条数多（几百条），页面靠学科 + 板块筛选；
 * - 每条有 LaTeX、纯文本、变量说明三段，LaTeX 是否合法决定客户端能不能渲染，
 *   所以发布前会做括号配平检查（真正的渲染校验在客户端，后台不引 KaTeX）；
 * - 顶层还有 version / source / license / builtAt 这些元信息，序列化时原样保留。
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
import { activeContentVersion, publishContentVersion, readContentBlob } from './content-domain.js'

export const FORMULA_DATASET = 'formulas'
export const FORMULA_PATH = 'content/formula/formulas.json'
export const FORMULA_TITLE = '公式大全'

/** 发布体积上限：当前约 300 KB，4 MB 足够，挡住误贴进来的大文件。 */
const MAX_PUBLISH_BYTES = 4 * 1024 * 1024

/**
 * 客户端公式页的学科是写死的（FormulaScreen 里的 formulaSubjects），
 * 云端出现不认识的学科，条目在平板上根本不会显示，所以导入 / 发布都要拦。
 */
export const FORMULA_SUBJECTS = ['数学', '物理', '化学', '生物', '地理']
const GRADES = ['初中', '高中']

const FORMULA_FIELDS = new Set([
  'id',
  'subject',
  'grades',
  'chapter',
  'topics',
  'name',
  'latex',
  'plain',
  'vars',
  'cond',
  'note',
])
const DOC_FIELDS = new Set(['version', 'source', 'license', 'builtAt', 'formulas'])

const LIMITS = {
  id: 60,
  subject: 8,
  chapter: 40,
  topic: 12,
  name: 40,
  latex: 600,
  plain: 400,
  cond: 300,
  note: 400,
  varName: 40,
  varDesc: 120,
}

export interface FormulaVar {
  n: string
  d: string
  u: string
}

export interface Formula {
  [key: string]: unknown
  id: string
  subject: string
  grades: string[]
  chapter: string
  topics: string[]
  name: string
  latex: string
  plain: string
  vars: FormulaVar[]
  cond: string
  note: string
}

export interface FormulaDoc {
  [key: string]: unknown
  version: number
  source: string
  license: string
  builtAt: string
  formulas: Formula[]
}

export interface FormulaIssue {
  /** 条目 id；形状问题时为空串。 */
  id: string
  name: string
  field: string
  message: string
}

export interface FormulaDiffEntry {
  id: string
  name: string
  subject: string
  chapter: string
  /** 本次改了哪些字段（中文标签）；新增 / 删除为空数组。 */
  fields: string[]
}

export interface FormulaDiff {
  added: FormulaDiffEntry[]
  removed: FormulaDiffEntry[]
  changed: FormulaDiffEntry[]
  /** 新增 / 删除 / 改名的学科（学科名）。 */
  subjectsAdded: string[]
  subjectsRemoved: string[]
  /** 新增 / 删除的板块（`学科 / 板块`）。 */
  chaptersAdded: string[]
  chaptersRemoved: string[]
  total: number
}

export interface FormulaDetail {
  exists: boolean
  key: string
  path: string
  title: string
  formulas: Formula[]
  counts: {
    total: number
    subjects: Array<{ subject: string; count: number }>
    chapters: Array<{ subject: string; chapter: string; count: number }>
  }
  issues: FormulaIssue[]
  diff: FormulaDiff
  importedAt: string
  importedBy: string
  savedAt: string
  savedBy: string
  dirty: boolean
  publishedVersion: number
  activeVersion: number
  /** 供页面下拉用的合法学科列表 */
  subjects: string[]
  grades: string[]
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
      .split(/[,，、\s]+/)
      .map((item) => item.trim())
      .filter(Boolean)
  }
  if (!Array.isArray(value)) return []
  return value
    .map((item) => (typeof item === 'string' ? item.trim() : ''))
    .filter((item) => item.length > 0)
}

function extrasOf(raw: Record<string, unknown>, known: Set<string>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(raw)) {
    if (known.has(key) || value === undefined) continue
    out[key] = value
  }
  return out
}

function coerceVars(value: unknown): FormulaVar[] {
  if (!Array.isArray(value)) return []
  const vars: FormulaVar[] = []
  for (const item of value) {
    if (!isRecord(item)) continue
    vars.push({ n: text(item.n), d: text(item.d), u: text(item.u) })
  }
  return vars
}

function coerceFormula(raw: Record<string, unknown>): Formula {
  return {
    ...extrasOf(raw, FORMULA_FIELDS),
    id: text(raw.id),
    subject: text(raw.subject),
    grades: stringList(raw.grades),
    chapter: text(raw.chapter),
    topics: stringList(raw.topics),
    name: text(raw.name),
    latex: text(raw.latex),
    plain: text(raw.plain),
    vars: coerceVars(raw.vars),
    cond: text(raw.cond),
    note: text(raw.note),
  }
}

function coerceDoc(raw: Record<string, unknown>): FormulaDoc {
  return {
    ...extrasOf(raw, DOC_FIELDS),
    version: Number.isFinite(Number(raw.version)) ? Number(raw.version) : 1,
    source: text(raw.source),
    license: text(raw.license),
    builtAt: text(raw.builtAt),
    formulas: Array.isArray(raw.formulas) ? raw.formulas.filter(isRecord).map(coerceFormula) : [],
  }
}

/** 草稿保存用：宽松收敛，不要求合规，边改边存不会报错。 */
export function coerceFormulaDoc(value: unknown): FormulaDoc {
  if (!isRecord(value)) return coerceDoc({})
  return coerceDoc(value)
}

/** 导入用：形状不对直接拒绝，语义问题也当导入失败，保证基线干净。 */
function parseUploadedFormulaDoc(document: unknown): { doc: FormulaDoc; issues: FormulaIssue[] } {
  if (!isRecord(document)) {
    fail(400, 'invalid_formula', 'JSON 顶层应该是一个对象，形如 {"formulas":[ … ]}')
  }
  if (!Array.isArray(document.formulas)) {
    fail(400, 'invalid_formula', 'JSON 里找不到 formulas 数组（形如 {"formulas":[ … ]}）')
  }
  document.formulas.forEach((formula, index) => {
    if (!isRecord(formula)) fail(400, 'invalid_formula', `formulas[${index}] 不是对象`)
  })
  const doc = coerceDoc(document)
  if (doc.formulas.length === 0) fail(400, 'formula_empty', '文件里没有任何公式')
  const issues = validateFormulaDoc(doc)
  if (issues.length > 0) {
    fail(400, 'formula_invalid', `导入的文件有 ${issues.length} 处问题：${describeIssues(issues)}`)
  }
  return { doc, issues }
}

/* ------------------------------------------------------------------ */
/* 发布校验                                                            */
/* ------------------------------------------------------------------ */

function overLimit(field: string, value: string, limit: number): string | null {
  return value.length > limit ? `${field}超过 ${limit} 字（当前 ${value.length} 字）` : null
}

/**
 * 括号配平：LaTeX 里最常见的错误就是少一个 `}`，而客户端 `katex.render` 抛错后
 * 这条公式会退化成纯文本。后台不引 KaTeX（没必要为一次校验塞 280 KB），
 * 这里只做能确定性判断的配平检查。
 */
export function latexBalanced(latex: string): boolean {
  let depth = 0
  for (let index = 0; index < latex.length; index += 1) {
    const char = latex[index]
    if (char === '\\') {
      index += 1
      continue
    }
    if (char === '{') depth += 1
    if (char === '}') {
      depth -= 1
      if (depth < 0) return false
    }
  }
  return depth === 0
}

export function validateFormulaDoc(doc: FormulaDoc): FormulaIssue[] {
  const issues: FormulaIssue[] = []
  const push = (formula: Formula | null, field: string, message: string): void => {
    issues.push({
      id: formula?.id ?? '',
      name: formula?.name ?? '',
      field,
      message,
    })
  }

  if (doc.formulas.length === 0) {
    issues.push({ id: '', name: '', field: 'formulas', message: '至少要有一条公式' })
    return issues
  }

  const ids = new Set<string>()
  for (const formula of doc.formulas) {
    if (!formula.id) push(formula, 'id', 'id 不能为空')
    else if (ids.has(formula.id)) push(formula, 'id', `id 重复：${formula.id}`)
    ids.add(formula.id)

    if (!formula.subject) push(formula, 'subject', '学科不能为空')
    else if (!FORMULA_SUBJECTS.includes(formula.subject)) {
      push(formula, 'subject', `学科「${formula.subject}」客户端还不认识（只能是 ${FORMULA_SUBJECTS.join(' / ')}）`)
    }

    if (formula.grades.length === 0) push(formula, 'grades', '至少选一个年级')
    for (const grade of formula.grades) {
      if (!GRADES.includes(grade)) push(formula, 'grades', `年级「${grade}」不合法（初中 / 高中）`)
    }

    if (!formula.chapter) push(formula, 'chapter', '板块不能为空')
    if (formula.topics.length === 0) push(formula, 'topics', '至少一个知识点')
    for (const topic of formula.topics) {
      const topicIssue = overLimit('知识点', topic, LIMITS.topic)
      if (topicIssue) push(formula, 'topics', topicIssue)
    }

    if (!formula.name) push(formula, 'name', '名称不能为空')
    const nameIssue = overLimit('名称', formula.name, LIMITS.name)
    if (nameIssue) push(formula, 'name', nameIssue)
    const chapterIssue = overLimit('板块', formula.chapter, LIMITS.chapter)
    if (chapterIssue) push(formula, 'chapter', chapterIssue)

    if (!formula.plain && !formula.latex) push(formula, 'plain', '纯文本公式和 LaTeX 至少填一个')
    const plainIssue = overLimit('纯文本公式', formula.plain, LIMITS.plain)
    if (plainIssue) push(formula, 'plain', plainIssue)
    const latexIssue = overLimit('LaTeX', formula.latex, LIMITS.latex)
    if (latexIssue) push(formula, 'latex', latexIssue)
    if (formula.latex && !latexBalanced(formula.latex)) {
      push(formula, 'latex', 'LaTeX 的花括号不配平，客户端会渲染失败')
    }

    formula.vars.forEach((variable, index) => {
      const label = `变量第 ${index + 1} 条`
      if (!variable.n) push(formula, 'vars', `${label}缺少符号`)
      if (!variable.d) push(formula, 'vars', `${label}缺少说明`)
      const nameCharIssue = overLimit(`${label}符号`, variable.n, LIMITS.varName)
      if (nameCharIssue) push(formula, 'vars', nameCharIssue)
      const descIssue = overLimit(`${label}说明`, variable.d, LIMITS.varDesc)
      if (descIssue) push(formula, 'vars', descIssue)
    })

    const condIssue = overLimit('适用条件', formula.cond, LIMITS.cond)
    if (condIssue) push(formula, 'cond', condIssue)
    if (!formula.note) push(formula, 'note', '备注不能为空（给一句易错点或说明）')
    const noteIssue = overLimit('备注', formula.note, LIMITS.note)
    if (noteIssue) push(formula, 'note', noteIssue)
  }
  return issues
}

function describeIssues(issues: FormulaIssue[]): string {
  const head = issues
    .slice(0, 3)
    .map((issue) => `${issue.name ? `《${issue.name}》` : issue.id || '未命名'}${issue.message}`)
  const rest = issues.length > head.length ? `；另有 ${issues.length - head.length} 处` : ''
  return `${head.join('；')}${rest}`
}

/* ------------------------------------------------------------------ */
/* 差异                                                                */
/* ------------------------------------------------------------------ */

const DIFF_FIELDS: Array<{ key: keyof Formula & string; label: string }> = [
  { key: 'name', label: '名称' },
  { key: 'subject', label: '学科' },
  { key: 'grades', label: '年级' },
  { key: 'chapter', label: '板块' },
  { key: 'topics', label: '知识点' },
  { key: 'latex', label: 'LaTeX' },
  { key: 'plain', label: '纯文本' },
  { key: 'vars', label: '变量' },
  { key: 'cond', label: '适用条件' },
  { key: 'note', label: '备注' },
]

function emptiedDiff(): FormulaDiff {
  return {
    added: [],
    removed: [],
    changed: [],
    subjectsAdded: [],
    subjectsRemoved: [],
    chaptersAdded: [],
    chaptersRemoved: [],
    total: 0,
  }
}

export function diffFormulaDoc(baseline: FormulaDoc | null, draft: FormulaDoc): FormulaDiff {
  if (!baseline) return emptiedDiff()
  const index = (doc: FormulaDoc): Map<string, Formula> => {
    const map = new Map<string, Formula>()
    for (const formula of doc.formulas) map.set(formula.id, formula)
    return map
  }
  const before = index(baseline)
  const after = index(draft)
  const diff = emptiedDiff()

  for (const [id, formula] of after) {
    const previous = before.get(id)
    const label: FormulaDiffEntry = {
      id,
      name: formula.name,
      subject: formula.subject,
      chapter: formula.chapter,
      fields: [],
    }
    if (!previous) {
      diff.added.push(label)
      continue
    }
    const fields = DIFF_FIELDS.filter(
      (field) => JSON.stringify(previous[field.key]) !== JSON.stringify(formula[field.key]),
    ).map((field) => field.label)
    if (fields.length > 0) diff.changed.push({ ...label, fields })
  }
  for (const [id, formula] of before) {
    if (after.has(id)) continue
    diff.removed.push({
      id,
      name: formula.name,
      subject: formula.subject,
      chapter: formula.chapter,
      fields: [],
    })
  }

  // 学科 / 板块的增删单独列出来：页面上「新增地理板块」和「新增 3 条公式」是两种量级
  const beforePairs = new Set<string>()
  const afterPairs = new Set<string>()
  for (const formula of baseline.formulas) beforePairs.add(`${formula.subject}\u0000${formula.chapter}`)
  for (const formula of draft.formulas) afterPairs.add(`${formula.subject}\u0000${formula.chapter}`)

  const beforeSubjects = new Set(baseline.formulas.map((formula) => formula.subject))
  const afterSubjects = new Set(draft.formulas.map((formula) => formula.subject))
  diff.subjectsAdded = [...afterSubjects].filter((subject) => !beforeSubjects.has(subject))
  diff.subjectsRemoved = [...beforeSubjects].filter((subject) => !afterSubjects.has(subject))
  diff.chaptersAdded = [...afterPairs]
    .filter((key) => !beforePairs.has(key))
    .map((key) => key.split('\u0000')[1] ?? key)
  diff.chaptersRemoved = [...beforePairs]
    .filter((key) => !afterPairs.has(key))
    .map((key) => key.split('\u0000')[1] ?? key)

  diff.total = diff.added.length + diff.removed.length + diff.changed.length
  return diff
}

/* ------------------------------------------------------------------ */
/* 序列化                                                              */
/* ------------------------------------------------------------------ */

/** 与安装包里的 formulas.json 保持一致：1 空格缩进 + 末尾换行。 */
export function serializeFormulaDoc(doc: FormulaDoc): string {
  return `${JSON.stringify(doc, null, 1)}\n`
}

function parseStored(json: string): FormulaDoc {
  if (!json) return coerceDoc({})
  try {
    const parsed: unknown = JSON.parse(json)
    return isRecord(parsed) ? coerceDoc(parsed) : coerceDoc({})
  } catch {
    return coerceDoc({})
  }
}

/* ------------------------------------------------------------------ */
/* 存储                                                                */
/* ------------------------------------------------------------------ */

function readRow(): DatasetRow | null {
  return readDatasetRow(FORMULA_DATASET)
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
  writeDatasetRow({ dataset: FORMULA_DATASET, path: FORMULA_PATH, ...row })
}

function countsOf(doc: FormulaDoc): FormulaDetail['counts'] {
  const bySubject = new Map<string, number>()
  const byChapter = new Map<string, { subject: string; chapter: string; count: number }>()
  for (const formula of doc.formulas) {
    bySubject.set(formula.subject, (bySubject.get(formula.subject) ?? 0) + 1)
    const key = `${formula.subject}\u0000${formula.chapter}`
    const entry = byChapter.get(key)
    if (entry) entry.count += 1
    else byChapter.set(key, { subject: formula.subject, chapter: formula.chapter, count: 1 })
  }
  const order = (subject: string): number => {
    const index = FORMULA_SUBJECTS.indexOf(subject)
    return index < 0 ? 99 : index
  }
  const subjects = [...bySubject.entries()]
    .map(([subject, count]) => ({ subject, count }))
    .sort((left, right) => order(left.subject) - order(right.subject))
  const chapters = [...byChapter.values()].sort(
    (left, right) => order(left.subject) - order(right.subject),
  )
  return { total: doc.formulas.length, subjects, chapters }
}

function emptyDetail(): FormulaDetail {
  return {
    exists: false,
    key: FORMULA_DATASET,
    path: FORMULA_PATH,
    title: FORMULA_TITLE,
    formulas: [],
    counts: { total: 0, subjects: [], chapters: [] },
    issues: [],
    diff: emptiedDiff(),
    importedAt: '',
    importedBy: '',
    savedAt: '',
    savedBy: '',
    dirty: false,
    publishedVersion: 0,
    activeVersion: activeContentVersion(),
    subjects: FORMULA_SUBJECTS,
    grades: GRADES,
  }
}

export function formulaDetail(): FormulaDetail {
  const row = readRow()
  if (!row) return emptyDetail()
  const doc = parseStored(row.draft_json)
  const baseline = row.baseline_json ? parseStored(row.baseline_json) : null
  return {
    exists: true,
    key: FORMULA_DATASET,
    path: row.path || FORMULA_PATH,
    title: FORMULA_TITLE,
    formulas: doc.formulas,
    counts: countsOf(doc),
    issues: validateFormulaDoc(doc),
    diff: diffFormulaDoc(baseline, doc),
    importedAt: row.baseline_at,
    importedBy: row.baseline_by,
    savedAt: row.draft_at,
    savedBy: row.draft_by,
    dirty: row.draft_json !== row.baseline_json,
    publishedVersion: Number(row.baseline_version ?? 0),
    activeVersion: activeContentVersion(),
    subjects: FORMULA_SUBJECTS,
    grades: GRADES,
  }
}

/** 云端还没有公式数据、但当前生效内容版本里已经有 formulas.json 时，直接接管为基线。 */
export function ensureFormulaDataset(): FormulaDetail {
  if (readRow()) return formulaDetail()
  const version = activeContentVersion()
  if (version <= 0) return emptyDetail()
  let doc: FormulaDoc | null = null
  try {
    const buffer = readContentBlob(version, FORMULA_PATH)
    if (buffer) {
      const parsed: unknown = JSON.parse(buffer.toString('utf8').replace(/^\uFEFF/, ''))
      const result = parseUploadedFormulaDoc(parsed)
      doc = result.doc
    }
  } catch {
    doc = null
  }
  if (!doc) return emptyDetail()

  const json = serializeFormulaDoc(doc)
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
  return formulaDetail()
}

/* ------------------------------------------------------------------ */
/* 写入动作                                                            */
/* ------------------------------------------------------------------ */

export interface FormulaImportInput {
  text?: string
  contentBase64?: string
  fileName?: string
  force?: boolean
}

export function importFormulaDoc(input: FormulaImportInput, actor: Actor): FormulaDetail {
  const raw =
    typeof input.contentBase64 === 'string' && input.contentBase64.trim()
      ? Buffer.from(input.contentBase64, 'base64').toString('utf8')
      : (input.text ?? '')
  if (!raw.trim()) fail(400, 'empty_file', '文件内容为空')
  if (Buffer.byteLength(raw, 'utf8') > MAX_PUBLISH_BYTES) {
    fail(400, 'file_too_large', '文件超过 4 MB，应该是传错了文件')
  }

  let document: unknown
  try {
    document = JSON.parse(raw.replace(/^\uFEFF/, ''))
  } catch (error) {
    const message = error instanceof Error ? error.message : '无法解析'
    fail(400, 'invalid_json', `不是合法的 JSON：${message}`)
  }

  const { doc } = parseUploadedFormulaDoc(document)
  const current = readRow()
  if (current && current.draft_json !== current.baseline_json && input.force !== true) {
    fail(409, 'draft_dirty', '云端还有未发布的改动，重新导入会覆盖它；确认后勾选「覆盖未发布改动」')
  }

  const json = serializeFormulaDoc(doc)
  const at = nowIso()
  writeRow({
    baselineJson: json,
    baselineAt: at,
    baselineBy: actor.name,
    baselineVersion: 0,
    draftJson: json,
    draftAt: at,
    draftBy: actor.name,
  })
  return formulaDetail()
}

export function saveFormulaDraft(value: unknown, actor: Actor): FormulaDetail {
  const row = readRow()
  if (!row) fail(400, 'no_dataset', '还没有导入公式 JSON，先点「导入 JSON」')
  if (!isRecord(value) || !Array.isArray(value.formulas)) {
    fail(400, 'invalid_draft', '草稿格式不对：应该形如 {"formulas":[ … ]}')
  }
  // 页面只提交 formulas，version / source / license / builtAt 这些元信息
  // 必须从当前草稿里继承，否则每自动保存一次就会把文件头洗干净
  const current = parseStored(row.draft_json)
  const doc = coerceDoc({ ...current, formulas: value.formulas })
  const json = serializeFormulaDoc(doc)
  const at = nowIso()
  updateDatasetDraft(FORMULA_DATASET, json, at, actor.name)
  return formulaDetail()
}

export function discardFormulaDraft(actor: Actor): FormulaDetail {
  const row = readRow()
  if (!row) fail(400, 'no_dataset', '还没有导入公式 JSON')
  const at = nowIso()
  resetDatasetDraft(FORMULA_DATASET, at, actor.name)
  return formulaDetail()
}

export function formulaJsonFile(): { fileName: string; body: string } {
  const row = readRow()
  if (!row) fail(400, 'no_dataset', '还没有导入公式 JSON')
  return { fileName: 'formulas.json', body: serializeFormulaDoc(parseStored(row.draft_json)) }
}

export interface FormulaPublishInput {
  notes: string
  changes: Array<{ kind?: string; text: string }>
  minAppVersionCode: number
}

export interface FormulaPublishResult {
  version: number
  detail: FormulaDetail
}

export function publishFormulaDoc(input: FormulaPublishInput, actor: Actor): FormulaPublishResult {
  const row = readRow()
  if (!row) fail(400, 'no_dataset', '还没有导入公式 JSON，先点「导入 JSON」')

  const doc = parseStored(row.draft_json)
  const issues = validateFormulaDoc(doc)
  if (issues.length > 0) {
    fail(422, 'formula_invalid', `还有 ${issues.length} 处需要先修好：${describeIssues(issues)}`)
  }

  const json = serializeFormulaDoc(doc)
  const bytes = Buffer.byteLength(json, 'utf8')
  if (bytes > MAX_PUBLISH_BYTES) {
    fail(400, 'formula_too_large', `序列化后有 ${Math.round(bytes / 1024)} KB，超过 4 MB 上限`)
  }

  const result = publishContentVersion(
    {
      notes: input.notes,
      minAppVersionCode: input.minAppVersionCode,
      files: [
        {
          path: FORMULA_PATH,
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
  return { version: result.version, detail: formulaDetail() }
}