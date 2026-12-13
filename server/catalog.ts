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
  | 'history'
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
  { id: 'history', name: '历史', short: '史', accent: '#8A5A2B', order: 6 },
  { id: 'other', name: '通用', short: '通', accent: '#546E7A', order: 7 },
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
  | 'brain'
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
    id: 'english.vocabulary',
    subjectId: 'english',
    title: '背单词',
    summary: '人教版词表 · 翻卡自测 · 错词重练',
    glyph: '背',
    icon: 'brain',
    weight: 12,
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
    summary: '细胞分裂、细胞三维、分化、胃等 6 张交互图',
    glyph: '图',
    icon: 'microscope',
    weight: 4,
  },
  {
    id: 'geography.diagram',
    subjectId: 'geography',
    title: '交互示意图',
    summary: '地球运动、大气、洋流等 6 张交互图',
    glyph: '图',
    icon: 'orbit',
    weight: 4,
  },
  {
    id: 'history.jiangshan',
    subjectId: 'history',
    title: '江山时序',
    summary: '中国历史交互地图 · 战国至今 · 离线',
    glyph: '史',
    icon: 'scroll-text',
    weight: 9,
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
   * 1.2.1 起补上的六张离线交互图，以及 1.4.0 新增的四张。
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
    id: 'biology.diagram.stem',
    subjectId: 'biology',
    title: '细胞的分化',
    summary: '分子杂交 · 组织培养 · 核移植 · 干细胞与 iPS',
    glyph: '分',
    icon: 'microscope',
    weight: 0,
    kind: 'diagram',
    parentId: 'biology.diagram',
  },
  {
    id: 'biology.diagram.stomach',
    subjectId: 'biology',
    title: '胃的结构与功能',
    summary: '胃壁分层 · 胃腺与胃液 · 蠕动排空',
    glyph: '胃',
    icon: 'microscope',
    weight: 0,
    kind: 'diagram',
    parentId: 'biology.diagram',
  },
  {
    id: 'geography.diagram.drift',
    subjectId: 'geography',
    title: '海陆的变迁',
    summary: '大陆漂移 · 板块构造 · 化石与古地磁证据',
    glyph: '陆',
    icon: 'orbit',
    weight: 0,
    kind: 'diagram',
    parentId: 'geography.diagram',
  },
  {
    id: 'geography.diagram.ocean',
    subjectId: 'geography',
    title: '洋流',
    summary: '教材主洋流 · 寒暖流与季风洋流 · 3D / 2D',
    glyph: '洋',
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
    versionName: '1.3.0',
    versionCode: 4,
    date: '2026-12-13',
    headline: '新增背单词与课程表；公式大全补上生物与地理两科；函数编辑器能用点连线、让函数跟着点动；交互示意图在平板上全面提速。',
    changes: [
      { kind: 'NEW', text: '通用·课程表：按本班作息逐节显示今天的课，正在上的那节高亮并给出剩余时间；没分班时如实提示「本机还没有归入班级」，也能先浏览其他班级的课表。课表由后台按班级维护，本机只读。' },
      { kind: 'NEW', text: '英语·背单词：人教版高中英语 7 册单词表（2525 个词条、36 个单元）全部内置，按册和单元自选范围，每天按设定的量背新词。' },
      { kind: 'NEW', text: '三种练习方式随时切换：翻卡自评（认识 / 模糊 / 不认识）、四选一选释义、看释义拼写。答错和「模糊」的词会放回本轮队尾重练，连续答对两次才移出。' },
      { kind: 'NEW', text: '跨天复习：每个词按熟悉度安排 1 / 2 / 4 / 7 天后的复习，到期的词自动出现在「复习」里；连对到最高档即算已掌握，不再出现。' },
      { kind: 'NEW', text: '与词典联动：词条页新增「加入背诵计划」，加进去的词优先排在最前面，答对一次就自动移出；背单词里也能一键把生词本导入待背。' },
      { kind: 'NEW', text: '学习进度、每日新词量、练习方式和上次选的册次单元都只存在本机，不联网、不上传。' },
      { kind: 'NEW', text: '交互图顶栏新增「流畅 / 高清」开关，并显示实时帧率。流畅档按实测帧时把渲染分辨率在基准值的 55%~100% 之间自动调整，目标是稳住 30fps；切到高清立刻恢复页面原生画质，同一张图里即时生效。' },
      { kind: 'NEW', text: '公式大全物理部分新增 21 条：补齐频率专题（频率与周期、角频率、单摆与弹簧振子频率、多普勒效应、交变电流瞬时值、交流电频率、LC 振荡电路、极限频率、光在介质中的波长），并补上加速度定义、电动势、自感电动势、德布罗意波长、氢原子能级、热机效率等常用公式。' },
      { kind: 'NEW', text: '公式大全新增生物与地理两科，从 314 条扩到 386 条：生物按分子与细胞、遗传与变异、种群与生态系统三块收录 41 条，地理按地球运动、地图与等值线、水文与气候、农业与人口、人口与城市收录 31 条，都带变量说明与适用条件。' },
      { kind: 'NEW', text: '公式大全可以按需隐藏学科：顶栏齿轮里关掉暂时不看的学科，左侧分类和搜索都不再出现它，顶栏的条数与知识点数跟着变；设置只存在本机，随时可以再打开。' },
      { kind: 'NEW', text: '意见反馈改成对话式：原始描述单独一块，管理员在左、自己在右，系统提示居中。管理员公开回复后才出现「补充说明」输入框，一轮只补充一次，发出即收口；还没放开时按情况显示「等回复 / 已补充 / 已合并」的锁定提示。' },
      { kind: 'NEW', text: '函数编辑器新增「连线」工具：在作图里依次点已有点就能连起来，两个点是线段，接着点就连成折线；点同一个点或点空白处收工，点不到两个就不留痕迹。连线只记端点，拖哪个端点整条线跟着走。' },
      { kind: 'NEW', text: '由点定函数：选 2 个点生成过它们的直线，选 3 个点生成过它们的抛物线。拖点时系数实时重算，曲线、表达式、交点与吸附一起跟着变，不用手改式子；两点 x 相同或三点共线时会如实说明画不出（或退化成直线），不画一条假曲线。' },
      { kind: 'NEW', text: '连线也进函数列表：曲线下方多一行「线」，写成 A—B 这样的端点串联，并标出它在 x 轴上的取值范围（如 {-2.55,5.29}，竖直折线写成 {3}）；点这一行直接跳回画布选中它。连线不占 6 条曲线的额度，条数分开报「2/6 + 1 条线」。' },
      { kind: 'IMPROVE', text: '古诗文按统编版教材逐字校对：以五册正版教材的文字层为基准逐篇比对，修正 126 处异文与标点，补上琵琶行、燕歌行、归去来兮辞的序文，删去教材已删的「项脊生曰」一段。序文单独排版、不计入背诵遮挡，词分上下片、文言文按自然段留白。' },
      { kind: 'IMPROVE', text: '公式大全的变量说明里出现带上下标、希腊字母或分式的符号（如 C_{n}、\\\\rho、v_{0}）时按公式排版，不再显示成一行原始代码；普通字母仍保持原来的文字观感。' },
      { kind: 'IMPROVE', text: '公式大全左栏的展开 / 收起改成滑动加淡入淡出，箭头跟着转过去，收起后列表铺满整屏。' },
      { kind: 'IMPROVE', text: '六张交互示意图在平板上改为直接渲染：跳过 bloom、暗角、颗粒与调色这一整条后处理链，同时关掉实时阴影。画面主体、动画与交互不受影响。' },
      { kind: 'IMPROVE', text: '交互图会把真机上的帧率与每帧绘制次数报回后台，卡在哪一步（提交次数还是填充率）不用再靠电脑推测。' },
      { kind: 'IMPROVE', text: '生物 / 地理六张交互示意图在平板上明显更流畅：渲染分辨率按平板实际尺寸收敛、阴影精度降档、省掉最贵的全屏后期处理与毛玻璃合成，静止时也不再空转。' },
      { kind: 'IMPROVE', text: '回到应用立刻检查云端变化，不再干等 30–60 秒的轮询周期：后台刚停用的工具、刚发的公告，切回来几秒内就生效，不用再去设置里手动点「立即同步」。' },
      { kind: 'IMPROVE', text: '升级安装后第一次启动会立刻重新上报工具清单，后台「工具清单同步」不再停在旧数量、要等 6 小时兜底同步才补齐。' },
      { kind: 'IMPROVE', text: '函数编辑器支持字母连乘：2ab、πr 这类字母连写直接按相乘计算，a、b 会各自生成滑块，不用再额外按一次 ×；漏写括号的 sinx 会提示改成 sin(x)。' },
      { kind: 'IMPROVE', text: '函数编辑器「精确取点」支持隐式方程：输入 x 后沿竖线找 F(x,y)=0 的解，相切处也不会漏；有多个 y 时列成候选让人挑，整列都是解（如 sin(x)=0）则提示再填一个 y。' },
      { kind: 'IMPROVE', text: '由点决定的曲线在函数列表里带「直线 / 抛物线」小标签，编辑面板换成只读卡片，只露当前表达式和它依赖的几个点——这类式子本来就是算出来的，给键盘只会误导；想自己改就先点「解除跟随」，它会定格成普通函数。' },
      { kind: 'IMPROVE', text: '作图面板按工具收窄：「精确取点」只在选「描点」时出现（它是描点的精确版），「由点定函数」只在选「连线」时出现（它和连线是同一件事的两种用法），其余工具下这两块不再占地方。' },
      { kind: 'IMPROVE', text: '作图页签里点和曲线改成联合解析：描在跟随曲线上的点能拿到拖点之后的新坐标，不会停在上一帧；删掉某个端点时，依赖它的曲线会自动解绑而不是跟着一起崩掉。' },
      { kind: 'FIX', text: '修复隐式曲线上描不了点，以及增删曲线后点被记到已删除曲线上、退化成自由点的问题；吸附不再依赖已采样的点序列，慢一拍时按点击位置投影回曲线。' },
      { kind: 'FIX', text: '修复「细胞的能量货币」「DNA 与基因表达」在平板上整页黑屏：根因是这两张图给场景加载的环境贴图在该类 GPU 上是坏纹理，导致每个材质的着色器校验失败、一帧都画不出来。流畅档改为不加载环境贴图，画面仍由太阳光与点光源照明。' },
      { kind: 'FIX', text: '修复描边效果依赖环境光遮蔽预通道而导致的着色器报错（真机上每帧刷屏 GL 错误，最后连 WebGL 上下文一起丢失）。' },
      { kind: 'FIX', text: '修复「细胞的能量货币」进入后长时间黑屏：解析阶段本来就慢，之前又被一层不透明黑底盖住且没有任何提示。现在有加载进度，异常会如实说明原因并可重试。' },
      { kind: 'FIX', text: '修复进入示意图时先白闪一下再变黑的问题；切换深浅色导致交互图重新加载时也不会再黑屏。' },
      { kind: 'FIX', text: '修复交互图用久了闪退：网页渲染进程被系统回收时不再直接崩掉，改为提示并可重新加载。' },
      { kind: 'FIX', text: '交互图出错时不再静默黑屏：超时或脚本异常会显示提示与「重新加载」，问题同时记入匿名统计，便于定位。' },
      { kind: 'FIX', text: '修复内容清单里 51 个文件的体积与校验值对不上安装包真实内容的问题，云端更新与覆盖统计不再误判。' },
      { kind: 'FIX', text: '修复「显示的同步其实没同步」：设置里的同步时间以前只要上报了一批使用统计就会刷新，看起来刚同步过，实际配置一条都没拉；现在只表示真的从云端取到了配置，从未成功同步时如实显示「还没有同步过」。' },
    ],
  },
  {
    versionName: '1.2.0',
    versionCode: 3,
    date: '2026-12-06',
    headline: 'UI 全面优化升级！函数编辑器再次更新，向几何画板靠近。新增古代汉语词典等。',
    changes: [
      { kind: 'NEW', text: '意见反馈：收到回复后，主页右上角的反馈入口亮红点；进入反馈页的「我的」页签后熄灭。' },
      { kind: 'NEW', text: '内容更新：本地或云端内容版本比上次看过的高时，设置 → 关于的「内容日志」入口亮红点，打开日志页后熄灭。' },
      { kind: 'NEW', text: '化学·方程式：配平器支持离子方程式与氧化还原半反应，除原子守恒外还校验电荷守恒。' },
      { kind: 'NEW', text: '化学·方程式新增化学键盘。' },
      { kind: 'NEW', text: '化学·元素周期表与方程式联动：点元素进入元素档案，补充常见化合价、电负性、原子半径、第一电离能与化学性质；下方直接列出含该元素的常见方程式，可一键跳到方程式库并按元素筛选。' },
      { kind: 'NEW', text: '交互示意图支持后台推送。' },
      { kind: 'NEW', text: '新增内容版本更新日志：设置 → 关于 显示当前内容版本。' },
      { kind: 'NEW', text: '公式大全支持按知识点查找：数学、物理、化学按「板块 → 知识点」两级浏览；公式卡片上的知识点标签可以直接点进去看同类公式。' },
      { kind: 'NEW', text: '公式大全补充 12 条圆锥曲线二级结论，覆盖弦长、中点弦与焦点三角形等常考结论。' },
      { kind: 'NEW', text: '函数编辑器右上角新增「绘图设置」：网格与交点坐标可以分别开关。' },
      { kind: 'NEW', text: '函数编辑器会标出同一坐标系里两条曲线的交点坐标，最多 16 个；不想要可以在绘图设置里关掉。' },
      { kind: 'NEW', text: '函数编辑器新增「作图」页签：点一下图像就能标点，靠近交点、曲线、坐标轴或网格刻度会自动吸附；另有交点工具（点两条曲线的交叉处直接标出交点）和精确取点（输入 x 精确落点）；曲线上的点带滑块与演示按钮，动点可以在曲线上来回移动。' },
      { kind: 'NEW', text: '生物·交互示意图新增细胞三维结构、细胞的能量货币（ATP）与 DNA 和基因表达三张离线图：细胞可逐层拆解细胞器，ATP 页演示光合作用与细胞呼吸，DNA 页演示双螺旋、复制、转录与翻译。' },
      { kind: 'NEW', text: '地理·交互示意图新增大气环流与季风、等高线地形、流水地貌与水循环三张离线图。' },
      { kind: 'IMPROVE', text: '函数编辑器：曲线上的依附点在函数列表里标出，点一下直接跳到作图页签并选中，曲线和点不再各管各的。' },
      { kind: 'IMPROVE', text: '化学·方程式从 508 条扩到 536 条：补充实验室制法（亚硫酸钠制二氧化硫、电石制乙炔、漂白粉制氯气）、海水提镁、火法炼铜、电解硫酸铜、海带提碘、泡沫灭火器等高中教材反应，多数条目带说明。' },
      { kind: 'IMPROVE', text: '函数编辑器支持更大的缩放：可视宽度上限从 5000 放宽到 50000，缩到很小时横向刻度会自动收格，范围文字也不再拖一串小数。' },
      { kind: 'IMPROVE', text: '地理·交互示意图：地球自转图升级为地球运动交互图，自转与晨昏线、公转与黄赤交角、太阳直射点移动、昼夜长短与正午太阳高度分 9 个章节讲解，带日期 / 纬度 / 时间滑块与随堂检测。' },
      { kind: 'IMPROVE', text: '交互示意图（生物 / 地理）的缩放改由顶栏控制：50%–300%，每次 20%，百分比与页面实际大小一致。' },
      { kind: 'IMPROVE', text: '公式大全的搜索框与学科切换合起来收窄了一档，顶部常驻高度从 110dp 降到 74dp。' },
      { kind: 'IMPROVE', text: '释义检索只匹配义项主干，例句里出现该词不再算命中（搜「苹果」不会再冒出「咬」「个」「蔫」这类字条）；释义反查改用词库自带的二元组索引，结果单独成组、默认收起，不再和词条命中混在一起。' },
      { kind: 'FIX', text: '化学·配平器：复制一大段文字粘贴进输入框会闪退（超长文本撑爆输入框排版与页面保存状态）；现在超过 300 字自动截断，正常写式子不受影响。' },
      { kind: 'FIX', text: '函数编辑器：给函数设过定义域后拖动图像，曲线会跑到绘图区外、盖到编辑面板上（平板分屏等其它窗口尺寸下同样出现）。现在只在视野与定义域重叠的那一段采样，绘图区也会裁剪，曲线不会再画到框外。' },
      { kind: 'FIX', text: '函数编辑器：曲线按屏幕像素密度采样、整条曲线一次成路径绘制，锯齿和线条过密（如 sin(x*y)）时的卡顿明显改善；极端情况下也不会整片画不出来。' },
      { kind: 'FIX', text: '化学·方程式检索：输入产物后多敲一个空格就一条都搜不到（整串拿去比对文本）。现在按空格、加号、逗号拆成关键词逐个匹配，几个关键词都出现才算命中，H₂O 这类下标写法也认。' },
    ],
  },
  {
    versionName: '1.1.0',
    versionCode: 2,
    date: '2026-11-20',
    headline: '函数编辑器大更新，新增汉语词典与英语语法',
    changes: [
      { kind: 'NEW', text: '增加远程遥测等云端功能。' },
      { kind: 'NEW', text: '语文·汉语词典：收录《现代汉语词典》第 7 版 70,113 条词条，支持汉字、词语、拼音与释义检索；繁体和异体写法会自动跳到对应词条。' },
      { kind: 'NEW', text: '汉语词条页展示拼音、繁体、异体和分段释义，义项序号与词性单独标色；本地生词本可收藏常查词条，词库升级时自动保留。' },
      { kind: 'NEW', text: '英语·语法：薄冰大学英语语法 49 篇专题，按 24 类目录排列；标题、表格和例句全部原生 Compose 排版，不套网页，支持全文检索并高亮命中。' },
      { kind: 'NEW', text: '「更新日志」页与版本升级提示上线：每个版本只提示一次，设置 → 关于可随时回看。' },
      { kind: 'NEW', text: '函数定义域：表达式后面直接写 {0,10} 就能限定（一侧留空表示无界），也能用「定义域」对话框设置；输入框右端、函数列表和图例都会带上这个标记。' },
      { kind: 'NEW', text: '字号新增 0.85×「较小」档，和标准、较大、特大同一行切换。' },
      { kind: 'NEW', text: '双击表达式输入框可以唤起系统键盘：方便粘贴内容、输入键位上没有的符号；点一下空白处就退出。' },
      { kind: 'IMPROVE', text: '化学·方程式从 165 条扩到 508 条：按碱金属、常见金属、卤族、氮族、碳族、氧族与有机反应补齐，逐条校验原子守恒。' },
      { kind: 'IMPROVE', text: '方程式卡片的反应条件移到箭头（等号、可逆号）上方，化学式与箭头按基线对齐；搜索框和类型筛选条收窄，一屏能多放几条方程式。' },
      { kind: 'IMPROVE', text: '主页工具卡片只保留工具名，去掉下方的小字描述，卡片高度更紧凑，三栏学科区不再因为描述行数不同而高低不齐。' },
      { kind: 'IMPROVE', text: '主页「我的常用」首次启动不再预置古诗词、汉语词典与词典，改为空白，由用户自己点星标添加。' },
      { kind: 'IMPROVE', text: '函数编辑器整体翻新：显式 / 隐式手动切换、参数滑块可增删并单独设范围与步进、开方所见即所得、2x 这类隐式乘号直接认。' },
      { kind: 'IMPROVE', text: '光标落在上标还是根号里一眼可辨：所在区域整块高亮换色，拖动时手柄旁浮出「基线 / 上标 / 根号内」；点图像区或面板空白处即可收起光标，系统的选词放大镜和工具条也不再打扰。' },
      { kind: 'IMPROVE', text: '学科分区标题、工具卡片和显隐管理里的单字徽章换成 Lucide 图标，共 15 枚，随字号一起缩放。' },
      { kind: 'IMPROVE', text: '公式大全从 116 条扩充到 281 条（数学 143 · 物理 99 · 化学 39），高中部分按教材章节补齐，每条都带变量说明、适用条件和备注。' },
      { kind: 'FIX', text: '修复切换曲线后光标拖不动、点一下输入框还会把上一条曲线的表达式覆盖掉的问题。' },
      { kind: 'FIX', text: '修复两条曲线偶尔共用同一个编号、改一条两条一起变；报错栏固定占位，键盘不再被顶来顶去。' },
      { kind: 'FIX', text: '修复英语词典只输入一个汉字查不到内容的问题（如「水」）；列表也不再卡在 60 条，生词本全量展示，搜索结果可以「加载更多」。' },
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
