/**
 * SubjectToolbox 的目录数据（学科、工具、版本）。
 *
 * 这里的 id、标题、摘要、学科配色都直接对应 STB 工程里的
 * `app/.../ToolRegistrations.kt` 与各 feature 模块的 `ToolSpec`，
 * 后台用它来标注遥测、配置开关与反馈归因，两边不需要再维护第二套命名。
 */

export type SubjectId =
  | 'chinese'
  | 'math'
  | 'english'
  | 'chemistry'
  | 'biology'
  | 'geography'
  | 'other'

export interface Subject {
  id: SubjectId
  name: string
  short: string
  /** 与 STB `Subject.accent` 的 ARGB 值同色 */
  accent: string
  order: number
}

export const SUBJECTS: Subject[] = [
  { id: 'chinese', name: '语文', short: '语', accent: '#9C4438', order: 0 },
  { id: 'math', name: '数学', short: '数', accent: '#34558B', order: 1 },
  { id: 'english', name: '英语', short: '英', accent: '#2E7D6F', order: 2 },
  { id: 'chemistry', name: '化学', short: '化', accent: '#6B4A8F', order: 3 },
  { id: 'biology', name: '生物', short: '生', accent: '#2E7D32', order: 4 },
  { id: 'geography', name: '地理', short: '地', accent: '#9A6B1F', order: 5 },
  { id: 'other', name: '通用', short: '通', accent: '#546E7A', order: 6 },
]

export const SUBJECT_BY_ID = new Map(SUBJECTS.map((s) => [s.id, s]))

/**
 * 工具类型：
 * - `tool`    主工具（主页工具卡片）
 * - `diagram` 某个主工具（交互示意图）内部的可管控示意图子项
 * - `feature` 非工具的功能入口（如主页的意见反馈）
 * 契约约定：`kind` 缺省视为 `tool`，`parentId` 缺省为 `null`。
 */
export type ToolKind = 'tool' | 'diagram' | 'feature'

/**
 * 工具图标的命名（kebab-case，与 Lucide 官网一致）。
 *
 * 客户端 `core/model` 的 `ToolIcon` 枚举 + `core/designsystem` 里的 vector 就是这几个图标，
 * 两端必须成对出现：客户端换图标时，这里与控制台 `lib/tool-icons.tsx` 的映射一起改。
 * `mail` 只用于「意见反馈」功能入口（客户端主页用的是 Email 图标）。
 */
export type ToolIconName =
  | 'scroll-text'
  | 'book-a'
  | 'square-function'
  | 'book-open-text'
  | 'atom'
  | 'microscope'
  | 'orbit'
  | 'library'
  | 'sigma'
  | 'calendar-days'
  | 'mail'

export interface Tool {
  id: string
  subjectId: SubjectId
  title: string
  summary: string
  /** 单字缩写，图标缺失时的降级显示 */
  glyph: string
  /** 与客户端同款图标 */
  icon: ToolIconName
  /** 演示流量权重，按 STB 各工具的实际使用频度排序 */
  weight: number
  /** 缺省为 `tool` */
  kind?: ToolKind
  /** 子工具/功能入口归属的主工具 id，缺省为 `null` */
  parentId?: string | null
  /** 由云端内容动态生成（示意图），不是 APK 里写死的工具 */
  dynamic?: boolean
}

export const TOOLS: Tool[] = [
  {
    id: 'chinese.poetry',
    subjectId: 'chinese',
    title: '古诗词',
    summary: '必背篇目 · 注释赏析 · 背诵模式',
    glyph: '诗',
    icon: 'scroll-text',
    weight: 17,
  },
  {
    id: 'chinese.dictionary',
    subjectId: 'chinese',
    title: '汉语词典',
    summary: '字词释义 · 拼音检索 · 本地生词本',
    glyph: '典',
    icon: 'book-a',
    weight: 15,
  },
  {
    id: 'math.function',
    subjectId: 'math',
    title: '函数编辑器',
    summary: '多曲线 · 显隐式切换 · 滑块与定义域',
    glyph: '函',
    icon: 'square-function',
    weight: 13,
  },
  {
    id: 'english.dictionary',
    subjectId: 'english',
    title: '英汉词典',
    summary: '英汉释义 · 音标例句 · 本地生词本',
    glyph: '词',
    icon: 'book-a',
    weight: 15,
  },
  {
    id: 'english.grammar',
    subjectId: 'english',
    title: '语法',
    summary: '薄冰大学英语语法 · 49 篇专题 · 全文检索',
    glyph: '法',
    icon: 'book-open-text',
    weight: 6,
  },
  {
    id: 'chemistry.equation',
    subjectId: 'chemistry',
    title: '化学方程式',
    summary: '536 条方程式 · 检索 · 自动配平',
    glyph: '式',
    icon: 'atom',
    weight: 7,
  },
  {
    id: 'chemistry.periodic',
    subjectId: 'chemistry',
    title: '元素周期表',
    summary: '118 种元素 · 点按查看详情',
    glyph: '表',
    icon: 'atom',
    weight: 6,
  },
  {
    id: 'biology.diagram',
    subjectId: 'biology',
    title: '交互示意图',
    summary: '细胞分裂等交互动画',
    glyph: '图',
    icon: 'microscope',
    weight: 4,
  },
  {
    id: 'geography.diagram',
    subjectId: 'geography',
    title: '交互示意图',
    summary: '地球自转 · 昼夜交替与线速度',
    glyph: '图',
    icon: 'orbit',
    weight: 4,
  },
  {
    id: 'other.textbook',
    subjectId: 'other',
    title: '电子教材',
    summary: '人教社官网 · 各科电子课本 · 需联网',
    glyph: '材',
    icon: 'library',
    weight: 5,
  },
  {
    id: 'other.formula',
    subjectId: 'other',
    title: '公式大全',
    summary: '281 条公式 · 变量说明 · 万能搜索',
    glyph: '公',
    icon: 'sigma',
    weight: 8,
  },
  {
    id: 'other.timetable',
    subjectId: 'other',
    title: '课程表',
    summary: '本班作息与课程 · 可看其他班级',
    glyph: '表',
    icon: 'calendar-days',
    weight: 9,
  },
  /* ---- 契约第 1 节：纳入后台管控的子工具 / 功能入口（weight 0，排在末尾） ---- */
  {
    id: 'biology.diagram.cell-division',
    subjectId: 'biology',
    title: '细胞分裂交互图',
    summary: '有丝分裂 / 减数分裂过程演示',
    glyph: '裂',
    icon: 'microscope',
    weight: 0,
    kind: 'diagram',
    parentId: 'biology.diagram',
  },
  {
    id: 'geography.diagram.earth-rotation',
    subjectId: 'geography',
    title: '地球运动交互图',
    summary: '地球运动 · 昼夜四季与太阳高度',
    glyph: '运',
    icon: 'orbit',
    weight: 0,
    kind: 'diagram',
    parentId: 'geography.diagram',
  },
  /*
   * 1.2.1 起补上的六张离线交互图。
   *
   * 1.2.0 只在客户端列表里加了卡片、没登记成 ToolSpec，握手清单里就没有它们，
   * 后台也就既看不到、也管不了。id 必须与客户端 `core/model/ManagedToolIds` 逐字一致，
   * 否则设备上报上来会被当成 extras（工具同步页里显示为「未登记」）。
   */
  {
    id: 'biology.diagram.cell-3d',
    subjectId: 'biology',
    title: '细胞三维结构',
    summary: '三维剖视动植物细胞与细菌 · 逐层拆解细胞器',
    glyph: '胞',
    icon: 'microscope',
    weight: 0,
    kind: 'diagram',
    parentId: 'biology.diagram',
  },
  {
    id: 'biology.diagram.atp',
    subjectId: 'biology',
    title: '细胞的能量货币',
    summary: '光合作用与细胞呼吸中的物质与能量转化',
    glyph: '能',
    icon: 'microscope',
    weight: 0,
    kind: 'diagram',
    parentId: 'biology.diagram',
  },
  {
    id: 'biology.diagram.dna',
    subjectId: 'biology',
    title: 'DNA 与基因表达',
    summary: '双螺旋、半保留复制、转录与翻译',
    glyph: '链',
    icon: 'microscope',
    weight: 0,
    kind: 'diagram',
    parentId: 'biology.diagram',
  },
  {
    id: 'geography.diagram.contour',
    subjectId: 'geography',
    title: '等高线地形',
    summary: '等高线与三维山体联动 · 剖面与水位判读',
    glyph: '山',
    icon: 'orbit',
    weight: 0,
    kind: 'diagram',
    parentId: 'geography.diagram',
  },
  {
    id: 'geography.diagram.river',
    subjectId: 'geography',
    title: '流水地貌与水循环',
    summary: '水循环各环节 · 河流侵蚀与堆积地貌',
    glyph: '流',
    icon: 'orbit',
    weight: 0,
    kind: 'diagram',
    parentId: 'geography.diagram',
  },
  {
    id: 'geography.diagram.atmos',
    subjectId: 'geography',
    title: '大气环流与季风',
    summary: '三圈环流 · 气压带风带季节移动与季风',
    glyph: '环',
    icon: 'orbit',
    weight: 0,
    kind: 'diagram',
    parentId: 'geography.diagram',
  },
  {
    id: 'other.feedback',
    subjectId: 'other',
    title: '意见反馈',
    summary: '主页右上角反馈入口 · 不发请求也显示',
    glyph: '反',
    icon: 'mail',
    weight: 0,
    kind: 'feature',
    parentId: null,
  },
]

export const TOOL_BY_ID = new Map(TOOLS.map((t) => [t.id, t]))

/**
 * 主工具：工具排行 / 工具元数据只统计它们。
 * 工具开关、单设备开关、工具清单同步仍然使用全量 `TOOLS`。
 */
export const PRIMARY_TOOLS: Tool[] = TOOLS.filter((tool) => (tool.kind ?? 'tool') === 'tool')

export function toolsOfSubject(subjectId: SubjectId): Tool[] {
  return TOOLS.filter((t) => t.subjectId === subjectId)
}

/* ------------------------------------------------------------------ */
/* 版本                                                                */
/* ------------------------------------------------------------------ */

export type ChangeKind = 'NEW' | 'IMPROVE' | 'FIX'

export interface ChangeItem {
  kind: ChangeKind
  text: string
}

export interface ReleaseNote {
  versionName: string
  versionCode: number
  date: string
  headline: string
  changes: ChangeItem[]
}

/** 与 STB `core/model/Changelog.kt` 一致的发布记录（新 → 旧）。 */
export const RELEASES: ReleaseNote[] = [
  {
    versionName: '1.1.1',
    versionCode: 3,
    date: '2026-11-22',
    headline: '内容支持云端更新，交互示意图可由后台直接推送到平板',
    changes: [
      { kind: 'NEW', text: '内容热更新：古诗词、英语语法、公式、化学方程式这些 JSON 内容改好就能从后台下发，不用再为改一个错别字发一次版。' },
      { kind: 'NEW', text: '交互示意图支持后台推送：新做好一张 HTML 交互图，在后台选好归到「生物 / 地理 · 交互示意图」下发布，平板联网后会出现在列表里。' },
      { kind: 'NEW', text: '设置 → 关于 显示当前内容版本；云端有更新时标注「待更新」，「立即同步」会连同内容一起拉取。' },
      { kind: 'IMPROVE', text: '内容读取改为「覆盖层优先、安装包兜底」：云端更新只写变化的文件，回滚是删掉覆盖层。' },
      { kind: 'IMPROVE', text: '两份词库（约 110 MB）不占用内容更新通道，仍跟随应用版本更新。' },
      { kind: 'IMPROVE', text: '释义检索只匹配义项主干，例句里出现该词不再算命中；释义反查改用二元组索引，结果单独成组。' },
      { kind: 'FIX', text: '函数编辑器：设过定义域后拖动图像，曲线会跑到绘图区外、盖到编辑面板上。现在只在重叠段采样并裁剪绘图区。' },
    ],
  },
  {
    versionName: '1.1.0',
    versionCode: 2,
    date: '2026-11-14',
    headline: '函数编辑器大更新，语文新增汉语词典',
    changes: [
      { kind: 'NEW', text: '语文·汉语词典：收录《现代汉语词典》第 7 版 70,113 条词条，支持汉字、词语、拼音与释义检索；繁体和异体写法会自动跳到对应词条。' },
      { kind: 'NEW', text: '汉语词条页展示拼音、繁体、异体和分段释义，义项序号与词性单独标色；本地生词本可收藏常查词条，词库升级时自动保留。' },
      { kind: 'NEW', text: '「更新日志」页与版本升级提示上线：每个版本只提示一次，设置 → 关于可随时回看。' },
      { kind: 'NEW', text: '函数定义域：表达式后面直接写 {0,10} 就能限定（一侧留空表示无界），也能用「定义域」对话框设置。' },
      { kind: 'NEW', text: '字号新增 0.85×「较小」档，和标准、较大、特大同一行切换。' },
      { kind: 'NEW', text: '双击表达式输入框可以唤起系统键盘，方便粘贴内容、输入键位上没有的符号。' },
      { kind: 'IMPROVE', text: '主页工具卡片只保留工具名，去掉下方的小字描述，卡片高度更紧凑。' },
      { kind: 'IMPROVE', text: '函数编辑器整体翻新：显式 / 隐式手动切换、参数滑块可增删并单独设范围与步进、开方所见即所得。' },
      { kind: 'IMPROVE', text: '光标落在上标还是根号里一眼可辨，拖动时手柄旁浮出「基线 / 上标 / 根号内」。' },
      { kind: 'IMPROVE', text: '学科分区标题、工具卡片和显隐管理里的单字徽章换成 Lucide 图标，共 15 枚。' },
      { kind: 'FIX', text: '修复切换曲线后光标拖不动、点一下输入框还会把上一条曲线的表达式覆盖掉的问题。' },
      { kind: 'FIX', text: '修复两条曲线偶尔共用同一个编号、改一条两条一起变；报错栏固定占位。' },
      { kind: 'NEW', text: '化学·方程式从 165 条扩到 508 条，按碱金属、常见金属、卤族、氮族、碳族、氧族与有机反应补齐，逐条校验原子守恒。' },
      { kind: 'NEW', text: '公式大全从 116 条扩充到 281 条（数学 143 · 物理 99 · 化学 39），每条都带变量说明、适用条件和备注。' },
      { kind: 'FIX', text: '修复英语词典只输入一个汉字查不到内容的问题（如「水」）；搜索结果可以「加载更多」。' },
    ],
  },
  {
    versionName: '1.0.0',
    versionCode: 1,
    date: '2026-11-08',
    headline: '首个正式版本',
    changes: [
      { kind: 'NEW', text: '语文·古诗词：61 篇新课标必背篇目，按册选择，带注释、赏析与背诵模式。' },
      { kind: 'NEW', text: '数学·函数编辑器：最多 6 条曲线同坐标系，圆/椭圆等隐式方程，缩放平移与共享参数滑块。' },
      { kind: 'NEW', text: '英语·词典：ECDICT 77 万词条离线查询，音标、考试标签、词形变化与本地生词本。' },
      { kind: 'NEW', text: '化学·方程式：165 条方程式检索、化学式下标排版与自动配平，另有 118 元素周期表。' },
      { kind: 'NEW', text: '生物 / 地理·交互示意图：细胞分裂与地球自转两组可交互的示意图，索引页可搜索。' },
      { kind: 'NEW', text: '通用·公式大全：116 条数理化公式，KaTeX 排版与符号搜索；电子教材内嵌人教社官网。' },
      { kind: 'NEW', text: '个性化：深浅色、字号、工具置顶、学科与工具显隐管理、最近使用，全部配置只存本机。' },
    ],
  },
]

export const LATEST_VERSION = RELEASES[0].versionName
export const LATEST_VERSION_CODE = RELEASES[0].versionCode

/* ------------------------------------------------------------------ */
/* 渠道与校园                                                          */
/* ------------------------------------------------------------------ */

export const CHANNELS = [
  { id: 'stable', name: '稳定版', description: '面向全校平板推送的正式渠道' },
  { id: 'beta', name: '内测版', description: '教研组与开发机先行验证' },
] as const

export const GRADES = ['高一', '高二', '高三']

/** 常见校园平板，型号与 STB 现场设备一致 */
export const DEVICE_MODELS: Array<{ model: string; manufacturer: string; os: string; sdk: number }> = [
  { model: 'MatePad 11', manufacturer: 'HUAWEI', os: 'Android 12', sdk: 31 },
  { model: 'MatePad SE', manufacturer: 'HUAWEI', os: 'Android 12', sdk: 31 },
  { model: 'Mi Pad 6', manufacturer: 'Xiaomi', os: 'Android 13', sdk: 33 },
  { model: 'Mi Pad 5', manufacturer: 'Xiaomi', os: 'Android 12', sdk: 31 },
  { model: 'HONOR Pad 9', manufacturer: 'HONOR', os: 'Android 13', sdk: 33 },
  { model: 'HONOR Pad X8', manufacturer: 'HONOR', os: 'Android 12', sdk: 31 },
  { model: 'Lenovo TB-X606F', manufacturer: 'Lenovo', os: 'Android 10', sdk: 29 },
  { model: 'Lenovo Tab M10', manufacturer: 'Lenovo', os: 'Android 11', sdk: 30 },
  { model: 'SM-X110', manufacturer: 'samsung', os: 'Android 14', sdk: 34 },
  { model: 'OPPO Pad Air', manufacturer: 'OPPO', os: 'Android 13', sdk: 33 },
]
