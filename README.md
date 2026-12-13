# 学科工具箱 · 运营控制台

> SubjectToolbox Console —— 为「学科工具箱 SubjectToolbox」提供**遥测服务、云端控制、意见反馈与账号权限**的独立后台。

后台与 STB 客户端通过一组极小的 HTTP 接口连接，所有设备**统一以 SN 标识**（遥测、配置、反馈、设备级开关都使用同一个 SN）。
本仓库只包含后台服务与控制台；STB 的接入改动（SN、节流队列、设置页反馈、云端工具同步）在 STB 仓库中单独维护。
演示数据、截图和账号都是合成的，不含真实学生信息。

![概览](./docs/screenshots/dashboard.png)

## 功能

| 模块 | 能力 |
| --- | --- |
| 概览 | 活跃设备 / 会话 / 工具调用 / 待处理反馈、趋势图、版本分布、工具排行、活跃时段热力图、崩溃 Top 5、最新反馈与审计动态 |
| 遥测 · 设备 | 320 台平板的 SN、装机、在线状态、版本、年级、班级、分组、会话与调用次数；搜索与多维筛选；多选批量修改年级 / 班级 / 分组；单机详情（活跃曲线、工具偏好、版本轨迹、事件、反馈、崩溃）；**删除指定设备**（连带遥测、崩溃、反馈与设备开关） |
| 遥测 · 设备分组 | 新建 / 编辑 / 删除分组，批量加入或移出设备；**分组级工具开关**（保存即生效，优先级：单设备 > 分组 > 全局）；分组页可直接跳到分组开关 |
| 遥测 · 工具 | 8 学科 14 个主工具的调用量、覆盖设备、占比、环比与关联崩溃；学科分布与卡片式排行（示意图子项与反馈入口不参与排行） |
| 遥测 · 崩溃 | 按异常签名聚合、未解决/已处理流转、堆栈详情、影响设备与版本分布；一键标记处理 |
| 遥测 · 事件流 | 原始事件分页、按事件名/工具/设备/时间筛选，props 预览；设备与工具下钻 |
| 云端控制 | 工具开关（27 项受管控条目：14 个主工具 + 12 张交互示意图 + 意见反馈；逐项启停、最低版本、渠道、**停用原因**）、**全局 / 分组两种作用域**、**单设备功能开关（含单设备停用原因）**、公告排期、版本策略、**内容更新（JSON / HTML 云端下发，含推送交互示意图）**、维护模式、功能开关；停用的工具在客户端仍显示（置灰并标注已停用），点击弹停用原因 |
| 作息表 | **课程段 / 课间段**管理：课间段可自定义名称（如大课间、午休）、支持适用星期、启用暂停与停用提示；同一星期内自动校验时间重叠；**分时段工具开关**分全局与分组两层，按「全部课间段 / 全部课程段」统一设置；**课程表**按「星期 × 课程段」填课程（默认 14 门、可自定义），并支持**课程级工具开关**（课程停用 / 课程允许）；**每个班 / 分组一份课表**（没有全局课表；未分组设备看不到课表）；**左侧二级导航 + 右侧「本页跳转」**直达作息段 / 课程表 / 两类开关；保存即生效、不需要发布修订；换段 / 换课程 / 下课时客户端 30–60 秒内自动刷新；客户端「课程表」工具（`other.timetable`）打开即可查看本班与其他班级的作息 + 课程 |
| 内容按条编辑 | **古诗词 / 公式大全挂在「内容更新」下作二级菜单**。「古诗词」把 `poems.json` 渲染成「册 → 篇目」，右侧面板改正文（一行一句、行首 `¶` 标分段、整段粘贴按空行拆段）、注释、序言、赏析，支持增删篇目 / 册、排序、跨册移动；「公式大全」把 `formulas.json` 渲染成「学科 → 板块 → 知识点」，可改名称、LaTeX、纯文本、变量与备注，按学科 / 板块筛选，支持增删与复制。两者都是服务端草稿自动保存、发布前差异对比（改了哪几条 / 哪几个字段）、一键发布走内容版本下发，并能「下载 JSON」回写安装包 |
| 草稿与发布 | 草稿保存、差异摘要、客户端生效预览（含 JSON）、发布修订、历史回滚；每次发布写入审计日志 |
| 工具清单同步 | 客户端握手时上报自己注册的全部条目（27 项受管控条目），后台展示同步覆盖率、标题差异与未登记工具；设备级开关按同一份工具 ID 生效 |
| 意见反馈 | 收件箱、反馈类型/状态/优先级、负责人、标签、公开回复与内部备注、**对话式补充说明**（管理员回复后客户端才放开，学生补充完这一轮就收口）、**删除整条反馈**（输入编号二次确认）、删除指定留言（二次确认）、设备信息、客户端进度查询 |
| 账号与权限 | 创建账号、内置角色与自定义角色、账号单独授权、启停、重置密码、删除；25 项权限矩阵可视化；审计日志 |
| 系统设置 | 工作区信息、采集与反馈开关、匿名上报、留存策略、接入密钥轮换、演示数据重建（仅开发/演示模式） |
| 生产模式 | `STB_ENV=production`（或 `NODE_ENV=production`）：不播种演示数据、不显示演示账号、不允许重建演示数据；首次启动创建管理员与客户端密钥并写入 `data/initial-admin.txt`、`data/initial-client-key.txt`。完整步骤见 [docs/DEPLOYMENT.md](./docs/DEPLOYMENT.md) |
| 数据管理 | 按类别清除遥测事件、崩溃、反馈、工具清单同步、设备档案与审计日志；二次确认、审计留痕、清除后 VACUUM 收缩数据库 |
| 接入文档 | 客户端握手、事件、崩溃、配置、反馈接口的 curl 示例与 Android 参考实现 |

| 登录 | 深色模式 |
| --- | --- |
| ![登录](./docs/screenshots/login.png) | ![深色](./docs/screenshots/dashboard-dark.png) |

| 单设备功能控制 | 工具清单同步 |
| --- | --- | --- |
| ![设备级开关](./docs/screenshots/device-control.png) | ![工具清单](./docs/screenshots/tool-sync.png) |

| 数据管理 |
| --- |
| ![数据管理](./docs/screenshots/data.png) |

## 技术栈

| 层 | 选择 |
| --- | --- |
| 运行时 | Node.js 24（内置 `node:sqlite`，零原生依赖） |
| 服务端 | Fastify 5 + `@fastify/cookie` + `@fastify/static`，TypeScript + tsx |
| 数据库 | SQLite（WAL），单文件 `data/console.db`，不需要外部数据库 |
| 前端 | React 19 + Vite 7 + TypeScript |
| 样式 | Tailwind CSS 4 + CSS 变量主题，自有组件库与 SVG 图表，无图表依赖 |
| 图标 | Lucide（ISC License） |
| 鉴权 | 服务端 Session Cookie（HttpOnly、7 天，生产模式自动 `Secure`）、scrypt 口令、登录限流；客户端使用 `X-STB-Key` |

## 快速开始

前置：Node.js 24+（必须，`node:sqlite` 从 22.5 起提供，24 上可直接使用；本机 Node 22.14 实测也可运行）、pnpm 10+。

```bash
pnpm install

# 可选：生成本地环境变量文件（仓库根目录 .env，已 gitignore；模板见 .env.example）
cp .env.example .env
# Windows PowerShell：Copy-Item .env.example .env

# 开发模式：API 8787 + Vite 5173（已配置 /api、/v1 代理）
pnpm dev
# 打开 http://127.0.0.1:5173

# 生产模式：构建前端并由 API 服务托管（不播种演示数据，详见 docs/DEPLOYMENT.md）
pnpm build
pnpm start
# 打开 http://127.0.0.1:8787

# 生产模式（不播种演示数据、不显示演示账号）
STB_ENV=production pnpm start
# Windows PowerShell 写法：$env:STB_ENV='production'; pnpm start
```

其他命令：

```bash
pnpm seed        # 清空并重建演示数据（仅开发模式；生产模式会拒绝执行）
pnpm typecheck   # 服务端 + 前端 TypeScript 检查
pnpm screenshot  # 用本机 Edge 截取各页面（开发自检用）
```

环境变量：`PORT`（默认 `8787`）、`HOST`（默认 `127.0.0.1`）、`STB_ENV` / `NODE_ENV`（设为 `production` 开启生产模式）、`STB_DATA_DIR`（数据目录，默认 `data/`）。
所有环境变量也可以写在**仓库根目录的 `.env`** 里（启动时读取一次，参考 `.env.example`）：`.env` 已 gitignore、不要提交；**系统环境变量（shell / systemd / Docker）优先于 `.env`**，改完 `.env` 需要重启服务。
数据文件与上传目录会自动创建在数据目录下；开发模式下首次启动检测到空库会自动播种演示数据，**生产模式不播种**。

### 演示账号（仅开发/演示模式）

> 下表账号只在**开发/演示模式**（未设置 `STB_ENV=production`）首次启动播种时存在，仅用于本机演示。
> 生产模式**不会**创建这些账号：首次启动只创建 1 个 owner 账号，账号与初始密码写在 `data/initial-admin.txt`，客户端密钥写在 `data/initial-client-key.txt`（见 [docs/DEPLOYMENT.md](./docs/DEPLOYMENT.md)）。

| 角色 | 用户名 | 密码 | 说明 |
| --- | --- | --- | --- |
| 超级管理员 | `admin` | `STB-admin-2026` | 全部权限，含密钥与演示数据重置 |
| 管理员 | `chenwei` | `STB-admin-2026` | 可发布配置、管理成员，不能操作接入密钥 |
| 内容运营（自定义角色） | `liuyan` | `STB-team-2026` | 处理反馈、编辑草稿、查看内容，不能发布 |
| 数据分析师 | `zhaolei` | `STB-team-2026` | 只读遥测/反馈，可导出 CSV |
| 只读成员 | `wangjing` | `STB-team-2026` | 只能查看概览、遥测、配置与反馈 |

登录页提供「一键填入」演示账号（`/api/public/meta` 返回 `demoAccount` 时才显示）。客户端上报密钥在 `data/seed-credentials.txt`（每次重置演示数据会重新生成，仅开发模式）。

## 权限模型

权限点按「域.动作」命名，服务端每个写接口都会显式校验；前端只负责隐藏无权限的入口。

角色分**内置角色**（写在代码里，不可修改/删除）和**自定义角色**（`roles` 表，可自由创建、改权限、删除）。
账号的有效权限 = 角色权限 ∪ 该账号单独授予的额外权限；超级管理员恒为全部权限。

| 内置角色 | 权限 |
| --- | --- |
| 超级管理员 `owner` | 全部 25 项 |
| 管理员 `admin` | 概览、遥测全部（含单设备 / 分组开关、设备档案与导出）、配置查看/编辑/发布、**作息表与分时段开关**、内容查看/发布、反馈全部、成员与角色管理、单独授权、审计、系统设置与数据清除 |
| 数据分析师 `analyst` | 概览、遥测查看/导出、配置查看、内容查看、反馈查看、审计查看 |
| 只读成员 `viewer` | 概览、遥测查看、配置查看、内容查看、反馈查看 |

内置的「运营专员」已移除：存量 `operator` 账号会在启动迁移时转入等价的「内容运营」自定义角色。
其余组合用「团队与权限 → 角色权限 → 新建角色」自行创建，也可以在「成员 → 权限」里给某个账号单独追加权限。

权限点（25 项）：`dashboard.view`、`telemetry.view`、`telemetry.export`、`telemetry.manage`、`device.control`、`device.manage`、
`config.view`、`config.edit`、`schedule.manage`、`config.publish`、`content.view`、`content.publish`、
`feedback.view`、`feedback.reply`、`feedback.manage`、`feedback.delete`、`users.view`、`users.manage`、`roles.manage`、`grants.manage`、
`audit.view`、`settings.manage`、`keys.manage`、`system.purge`、`system.reset_demo`。
完整矩阵见「团队与权限 → 角色权限」。

账号规则：用户名唯一且不可修改；初始密码只在创建时展示一次；停用账号会清理所有会话；
只有超级管理员能授予/修改超级管理员、删除账号；非超级管理员只能分配「权限不超过自己」的角色或额外授权；
删除自定义角色后，其成员自动回退为只读成员；系统始终保留至少一个可用超级管理员。

## 云端配置

远程配置是一份 JSON 文档，包含：

```jsonc
{
  "maintenance": { "enabled": false, "message": "", "startAt": null, "endAt": null },
  "release": {
    "latestVersion": "1.1.0", "latestVersionCode": 2,
    "minSupportedVersion": "1.0.0", "forceUpdate": false,
    "updateNotes": "…"
  },
  "content": { "version": "2026.11.14", "rollout": 100, "notes": "…" },
  "tools": [
    { "toolId": "chinese.poetry", "enabled": true, "minVersion": "1.0.0",
      "channels": ["stable", "beta"], "disabledReason": "" },
    { "toolId": "other.textbook", "enabled": false, "minVersion": "1.0.0",
      "channels": ["stable", "beta"], "disabledReason": "教室网络改造，暂停使用电子教材" }
  ],
  "announcements": [
    { "id": "ann-001", "title": "…", "body": "…", "level": "info",
      "channels": ["stable"], "enabled": true, "pinned": true,
      "startAt": "2026-11-14T00:00:00.000Z", "endAt": "2026-12-15T00:00:00.000Z" }
  ],
  "features": [{ "key": "telemetry.enabled", "enabled": true, "description": "…" }]
}
```

编辑写入草稿，发布时生成一条**只追加**的修订；回滚会把旧修订内容以新修订号重新发布，历史不丢。
`/v1/config` 会按客户端的 `version`、`channel`、`sn` 计算生效结果：

- 工具：同时满足启用、渠道命中、版本 ≥ 最低版本；如果该 SN 在后台被单独设置过，**设备级开关优先**；否则看所属分组的**分组级开关**；都没有则按全局。被停用的工具在 `enabled=false` 时下发 `disabledReason` 与 `disabledReasonSource`（`device` / `group` / `global`，仅确有原因文案时），客户端据此置灰并在点击时弹窗；
- 公告：启用、渠道命中、在时间窗内、版本满足；
- 内容：`content.version` 直接取自「内容更新」页当前的生效版本（1.1 起不再灰度，发布即全量）；
- 维护模式：按时间窗计算；
- 版本：给出 `updateAvailable` / `updateRequired`，客户端只提示「请通过应用市场更新」，不使用下载地址。

### 停用原因（全局 + 单设备）

停用一项工具 / 示意图子项 / 反馈入口时，可以给用户一句说明：

| 级别 | 后台位置 | 配置字段 | 生效方式 |
| --- | --- | --- | --- |
| 全局 | 云端控制 → 工具开关 →「停用原因（全局）」 | `tools[].disabledReason`（0–120 字，留空用默认文案） | 保存草稿并**发布配置**后下发 |
| 单设备 | 设备详情 → 单设备功能控制 →「停用原因（本设备）」 | 单设备覆盖的 `reason`（≤120 字） | 保存后该设备下次拉配置即生效，**不需要发布** |

`/v1/config` 下发给客户端时，`tools[toolId]` 里是一条合并后的结果：

```jsonc
"other.textbook": {
  "enabled": false,
  "reason": "device_disabled",
  "source": "device",
  "disabledReason": "教室网络改造，暂停使用电子教材",   // 仅停用且确有原因文案时下发
  "disabledReasonSource": "device"                    // "device"（单设备原因）或 "global"（全局原因）
}
```

- 优先级（服务端已合并好）：**单设备原因 > 全局 `disabledReason` > 客户端默认文案**（「学校管理员暂时关闭了这个工具；你的本地数据不会丢失。」）；
- `disabledReasonSource: "device"` 时客户端会附加「该停用仅针对本设备」，`"global"` 时附加「学校管理员设置」；
- 已启用（`enabled=true`）的工具不携带 `disabledReason` / `disabledReasonSource`；
- 客户端**停用不隐藏**：工具卡片、示意图子项（细胞分裂 / 地球自转）与意见反馈入口都会保留原位、置灰并标注「已停用」，点击弹出停用原因；通过直达链接进入时展示「工具暂不可用」页；
- 后台配置里只有 `disabledReason` 一个原因字段（工具配置不再有旧 `message` 字段）。

给某台设备单独填写停用原因（后台管理接口，需要登录会话；`note` 是内部备注，不下发）：

```jsonc
// PUT /api/devices/:sn/overrides
{ "toolId": "other.textbook", "enabled": false, "reason": "本机考试期间暂停使用", "note": "考试结束后恢复" }
```

「配置概览 → 下发预览」可以切换版本、渠道与修订来源（线上/草稿），直接看到客户端会拿到的 JSON。

### 设备分组与班级

- **分组**：一台设备同时只属于一个分组（班级、考场、机房都可以），在「遥测数据 → 设备分组」创建，在设备列表多选后批量加入，或在分组抽屉里逐台添加 / 移出；
- **班级**：设备档案增加「班级」字段，与年级一起显示为「高一 · 3班」；设备详情可手动修改，设备列表可多选后批量设置（不勾选的字段保持不变）；
- **分组级工具开关**：在「云端控制 → 工具开关」切换到「分组覆盖」，选一个分组即可逐项启停并填写分组停用原因，**保存即生效、不进入草稿、不需要发布**；
- **分班组课表**：课表按班级 / 分组保存，后台「作息表 → 课程表」先选班级再填格子；一组的课表改动只影响该组的设备，不影响其他班级；未加入任何分组的设备没有课表；
- **优先级**：单设备开关 > 分组开关 > 云端全局；设备详情会同时显示「云端默认 / 分组设置 / 本设备 / 状态」，并把开关拨回继承值即可清除单独控制；
- **下发与刷新**：`/v1/config` 在服务端合并好分组开关；`/v1/config/revision` 的覆盖指纹同时包含设备开关、分组开关与分组变更时间，客户端 30–60 秒内就能发现变化；
- **审计**：创建/修改/删除分组、批量调整成员、分组开关变更都会写入审计日志（`group.*`、`device.update`、`device.batch`）；
- **删除**：分组删除只解除归属，不删设备；设备详情底部的「删除设备」会连同该设备的遥测、崩溃、反馈（含对话）、设备开关与工具清单一起删除，需勾选确认；反馈详情底部的「删除这条反馈」需要输入反馈编号二次确认，入口刻意做得不显眼。

### 作息表与分时段工具开关

- **作息段**：在「云端控制 → 作息表」添加**课程段**（上课 / 下课）与**课间段**；课间段名称可自定义（大课间、午休等），每个时段可设置适用星期、启用 / 暂停与停用提示；同一星期内时间重叠会被服务端拒绝；
- **分时段开关**：按「工具 × 时段」设置，分**全局**与**分组**两层；分组规则优先于全局规则，未设置即「跟随」；
- **统一设置**：可按「全部课间段 / 全部课程段」一次性停用或恢复（默认全部受管控条目，也可只针对某一个工具）；
- **课程表**：在课程段上按「星期 × 课程段」填课程；默认 14 门课程（语文 / 数学 / 英语 / 物理 / 化学 / 走班 / 政治 / 地理 / 生命 / 体育 / 音乐 / 心理 / 美术 / 周测），可新增、改名、删除；课程改名按内部 id 绑定，不影响已填课程表；
- **分班组课表**：**没有全局课表这一层**——课程格直接挂在班级 / 分组下，先选班级再填「星期 × 课程段」；设备按所属分组取自己的课表，没分组的设备没有课表；同一时段两个班可以是不同课程（如 1 班数学、2 班语文），课程级工具开关随之对两个班生效不同；
- **课程级开关**：选中课程逐工具设置「默认 / 课程停用 / 课程允许」，只在当前课程命中时生效；课程允许可抵消全局时段停用，但低于分组时段与手动开关；
- **优先级**：单设备手动 > 分组手动 > 分组时段 > 课程 > 全局时段 > 云端全局；作息表**只做额外停用**，不会把手动停用的工具重新启用；
- **生效与刷新**：`/v1/config` 由服务端按 Asia/Shanghai 的当前时间直接算出 `enabled`，并按设备所属分组解析课表；客户端无需改动；`/v1/config/revision` 的覆盖指纹会带上当天最近的作息边界与「全局 + 本组」的课程格修改时间，换段 / 下课时客户端 30–60 秒内自动重拉配置（别的班改课表不会惊动这台设备）；
- **调试**：非生产环境可在接口上带 `?at=HH:mm` 或完整 ISO 时间模拟时段（控制台页面也有「模拟时间」输入），生产模式忽略该参数；
- **审计**：作息段增删改、全局 / 分组时段开关与清空都会写入审计日志（`schedule.*`）。

### 单设备功能控制

在「设备详情 → 单设备功能控制」里，可以只对一台平板停用或启用某个工具：

- 开关优先于云端全局设置，保存后在该设备下次拉取配置时生效，**不需要发布修订**；
- 可给单设备填写「停用原因（本设备）」（≤120 字）：只在该设备单独停用时生效并优先于全局原因，留空则回退全局停用原因；
- 「备注」是内部备注，永不下发给客户端；保存原因/备注都会写入审计日志（原因截断 60 字）；「全部恢复」清空该设备的全部覆盖；
- 设备列表会给有覆盖的设备标出「N 项单独控制」，设备详情可直接预览该 SN 的完整生效 JSON（含 `disabledReason` / `disabledReasonSource`）。

### 同步与限流

- 后台给客户端的配置里带 `sync` 字段：完整配置最多 6 小时兜底同步一次，遥测最多 10 分钟上报一次，单批最多 200 条；
- **前台短轮询**：客户端在前台时每 `sync.revisionPollMinSeconds`–`revisionPollMaxSeconds` 秒（默认 30–60 秒，每 tick 随机）调用一次轻量接口 `GET /v1/config/revision`，只拿当前修订号；发现与本地不同才走 `/v1/config` 拉全量并更新公告、工具开关与版本提示。退到后台立即停止，不建立 SSE/WebSocket 常驻连接，也不需要厂商推送；
- 服务端按 SN 做内存限流：握手 12 次/小时、事件 30 次/小时、崩溃 20 次/小时、反馈 10 次/小时、修订号轮询 180 次/小时（30 秒一次最坏 120 次/小时，留重试余量）、全局配置 60 次/小时；
- 客户端离线时不发起请求，事件写入有上限的本地队列（800 条 / 512 KB），恢复网络后再补发；
- 版本提示只比较版本号并提示去应用市场，不下载 APK，也不占用额外磁盘。

### 数据清理

「系统 → 数据管理」提供按类别的数据清除，只对拥有 `settings.manage` 的角色可见：

- 可单选/多选遥测事件、崩溃记录、意见反馈、工具清单同步、设备档案、审计日志；
- 「设备档案」会级联清除所有设备的遥测、崩溃、反馈与设备级开关，适合演示环境整体重置；
- 必须输入 `CLEAR` 二次确认，清除后写一条 `system.purge` 审计记录；
- 清除完成后执行 `wal_checkpoint(TRUNCATE)` 与 `VACUUM`，尽量把 SQLite 文件缩回；
- 账号、云端配置修订、接入密钥**不在此处清除**，避免误删后无法登录或下发配置。

## 接口

### 管理端（Cookie 会话）

| 方法 | 路径 | 权限 |
| --- | --- | --- |
| GET | `/api/public/meta` | 公开（生产模式标记、登录页演示账号、数据计数） |
| POST | `/api/auth/login`、`/api/auth/logout` | 公开 / 登录 |
| GET | `/api/me`、`/api/catalog`、`/api/notifications` | 登录 |
| GET | `/api/overview?range=7\|14\|30` | `dashboard.view` |
| GET | `/api/devices`、`/api/devices/:sn`、`/api/events` | `telemetry.view` |
| PATCH | `/api/devices/:sn`、`/api/devices/batch` | `device.manage`（年级、班级、分组，支持批量） |
| DELETE | `/api/devices/:sn?confirm=1` | `device.manage`（连带遥测、崩溃、反馈与设备开关） |
| GET/POST/PATCH/DELETE | `/api/groups`、`/api/groups/:id` | `telemetry.view` / `device.manage` |
| GET/POST/DELETE | `/api/groups/:id/devices`、`/api/groups/:id/candidates` | `telemetry.view` / `device.manage` |
| GET/PUT/DELETE | `/api/groups/:id/overrides` | `config.view` / `device.control`（分组级开关，保存即生效） |
| GET/POST/PATCH/DELETE | `/api/schedule`、`/api/schedule/segments`、`/api/schedule/segments/:id` | `config.view` / `schedule.manage`（作息段） |
| GET/PUT/DELETE | `/api/schedule/overrides` | `config.view` / `schedule.manage`（分时段开关，含全局 / 分组；保存即生效） |
| GET/POST/PATCH/DELETE | `/api/schedule/courses`、`/api/schedule/courses/:id` | `config.view` / `schedule.manage`（课程目录，删除需 `?confirm=1`） |
| PUT/DELETE | `/api/schedule/entries` | `schedule.manage`（按 `groupId` 填格 / 清空该班课表，未带班级会拒绝；可带 `weekParity=odd\|even`，单周、双周各一套） |
| POST | `/api/schedule/entries/copy-week` | `schedule.manage`（`{ groupId, from, to, overwrite }`：把一套课表复制到另一套，`overwrite=false` 只补空格） |
| GET/PUT | `/api/schedule/semester` | `config.view` / `schedule.manage`（校历：`startDate` = 本学期开始日期，开学那天所在周算第 1 周；`thisWeekParity` = 指定本周是单周还是双周，其余周自动对齐。全校共用，只改周次计数不动课程格） |
| GET/PUT | `/api/schedule/week` | `config.view` / `schedule.manage`（旧版周次锚点接口，仍可用；新页面请用 `/api/schedule/semester`） |
| GET/PUT/DELETE | `/api/schedule/course-overrides` | `config.view` / `schedule.manage`（课程级工具开关，保存即生效） |
| GET/PUT/DELETE | `/api/devices/:sn/overrides` | `config.view` / `device.control`（PUT 可带 `reason` / `note`） |
| GET | `/api/tools/sync`、`/api/tools/overrides/summary` | `config.view` |
| GET | `/api/errors`、`/api/errors/detail?signature=` | `telemetry.view` |
| POST | `/api/errors/resolve` | `telemetry.manage` |
| GET | `/api/export/devices.csv`、`/api/export/events.csv` | `telemetry.export` |
| GET | `/api/feedback`、`/api/feedback/stats`、`/api/feedback/:id` | `feedback.view` |
| POST | `/api/feedback/:id/replies` | `feedback.reply` |
| DELETE | `/api/feedback/:id?confirm=1` | `feedback.delete`（删除整条反馈，二次确认） |
| DELETE | `/api/feedback/:id/messages/:messageId` | `feedback.delete`（二次确认后删除指定留言） |
| PATCH | `/api/feedback/:id` | `feedback.manage`（可改类型、状态、优先级、负责人与标签） |
| GET | `/api/config`、`/api/config/preview`、`/api/config/revisions` | `config.view` |
| PUT | `/api/config/draft` | `config.edit` |
| POST | `/api/config/publish`、`/api/config/rollback` | `config.publish` |
| POST | `/api/notifications/read` | 登录（记录通知 / 反馈的已读进度，`scope`: `activity` / `feedback` / `all`） |
| GET | `/api/content/versions`、`/api/content/versions/:version` | `content.view` |
| POST | `/api/content/publish`、`/api/content/activate` | `content.publish` |
| GET | `/api/content/poetry` | `content.view`（古诗词结构化内容 + 校验问题 + 未发布差异） |
| GET | `/api/content/poetry/export` | `content.view`（下载当前草稿序列化后的 `poems.json`，发版时同步回 APK） |
| POST | `/api/content/poetry/import` | `content.publish`（导入 `poems.json` 作为云端基线，已有未发布改动需 `force: true`） |
| PUT | `/api/content/poetry/draft` | `content.publish`（自动保存草稿，允许暂时不合规） |
| POST | `/api/content/poetry/discard` | `content.publish`（草稿回到上次导入 / 发布） |
| POST | `/api/content/poetry/publish` | `content.publish`（按发布标准校验 → 序列化 → 生成内容版本） |
| GET | `/api/content/formula`、`/api/content/formula/export` | `content.view`（公式条目 + 校验问题 + 差异 / 下载当前 JSON） |
| POST | `/api/content/formula/import` | `content.publish`（导入 `formulas.json`，已有未发布改动需 `force: true`） |
| PUT | `/api/content/formula/draft` | `content.publish`（自动保存草稿，只提交 formulas，元信息从当前草稿继承） |
| POST | `/api/content/formula/discard`、`/api/content/formula/publish` | `content.publish`（丢弃改动 / 校验后发布） |
| GET/POST/PATCH/DELETE | `/api/users`、`/api/users/:id`、`/api/users/:id/password` | `users.view` / `users.manage` |
| PUT | `/api/users/:id/permissions` | `grants.manage`（单独授予/收回账号权限） |
| GET | `/api/roles` | `users.view` |
| POST/PATCH/DELETE | `/api/roles`、`/api/roles/:id` | `roles.manage`（仅自定义角色，可改/删） |
| GET | `/api/audit` | `audit.view` |
| GET/PATCH | `/api/settings` | `settings.manage` |
| GET | `/api/system/data-summary` | `system.purge` |
| POST | `/api/system/purge` | `system.purge`，需 `confirm: "CLEAR"` |
| GET/POST | `/api/keys`、`/api/keys/:id/revoke` | `keys.manage` |
| POST | `/api/system/reset-demo` | `system.reset_demo`（生产环境返回 403） |

### 客户端（`X-STB-Key`）

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/v1/telemetry/handshake` | 按 SN 登记设备、同步工具清单，并直接返回生效配置 |
| POST | `/v1/telemetry/events` | 批量事件（单次 ≤ 500 条） |
| POST | `/v1/telemetry/errors` | 带堆栈的崩溃上报 |
| GET | `/v1/config?version=&channel=&sn=` | 单独拉取完整生效配置 |
| GET | `/v1/config/revision?sn=&contentVersion=` | 前台短轮询专用：返回当前配置修订号（变化后再拉全量，响应 <1KB）；顺手记录设备上报的内容版本，作为内容覆盖心跳 |
| GET | `/v1/schedule/timetable?sn=` | 客户端「课程表」工具：一次返回当前时间、作息段、课程目录、本班课表与全部班级课表；未分组设备不返回课表；`?at=` 仅非生产环境可用 |
| POST | `/v1/feedback` | 提交反馈（同设备每天 ≤ 5 条） |
| GET | `/v1/feedback?sn=` | 按设备标识查询反馈与公开回复（最近 20 条）；每条带 `canSupplement`，表示现在是否轮到学生补充说明 |
| GET | `/v1/feedback/:id?sn=` | 查询反馈进度与公开回复（同样带 `canSupplement`） |
| POST | `/v1/feedback/:id/replies` | 学生补充说明：管理员公开回复后才放开，补充完本轮收口；不满足返回 409 `supplement_locked`；会自动重新打开已关闭反馈 |
| GET | `/v1/health` | 健康检查与当前修订号 |

完整示例（curl、Android/Kotlin）在控制台的「系统 → 接入文档」页。

## 目录结构

```
server/
  index.ts            Fastify 启动、静态托管、错误处理
  db.ts               SQLite 打开、建表、事务、设置
  env.ts              运行模式判定（STB_ENV / NODE_ENV / STB_DATA_DIR）
  bootstrap.ts        生产模式首次启动初始化（管理员 / 初始修订 / 客户端密钥）
  migrate.ts          启动时幂等迁移（补 reason 列 + 归一化历史配置 JSON）
  catalog.ts          STB 的 8 学科 / 14 个主工具 + 12 个示意图子项 + 意见反馈 / 版本与校园数据
  config-domain.ts    配置校验、差异、生效计算
  content-domain.ts   内容版本、文件 blob、示意图与设备覆盖
  dataset-store.ts    结构化内容数据集的草稿行存取（古诗词 / 公式共用）
  poetry-domain.ts    古诗词解析、校验、差异、发布
  formula-domain.ts   公式大全解析、校验、差异、发布
  overrides.ts        单设备工具开关与停用原因存取
  rate-limit.ts       按 SN 的内存限流
  auth.ts             scrypt、会话、API Key、登录限流
  permissions.ts      权限点与内置角色
  roles.ts            自定义角色与账号单独授权的存取
  seed.ts             确定性演示数据（320 设备 / 60 天，仅开发模式）
  routes/             auth / overview / telemetry / groups / schedule / feedback / config / users / system / tool-sync / client / content / poetry / formula
web/
  src/styles.css      设计令牌、亮暗主题、组件类
  src/components/     布局、UI 套件、SVG 图表、发布对话框
  src/pages/          概览、遥测、控制、内容版本、古诗词、公式大全、反馈、团队、设置、数据管理、接入文档
  src/lib/            会话、主题、目录上下文、请求钩子、格式化
scripts/              dev.mjs、screenshot.mjs
docs/screenshots/     界面截图
data/                 SQLite 数据库、上传目录与初始化 / 演示密钥（gitignore）
```

## 演示数据

开发/演示模式下，首次启动或执行 `pnpm seed` 会生成一份**确定性**的演示数据（随机种子 `20261115`）：

- 320 台校园平板：SN 形如 SN-82D6734780C8，覆盖华为 / 小米 / 荣耀 / 联想 / 三星 / OPPO 等 10 种型号，分布在高一至高三并带班级（1–6 班）；
- 4 个演示分组（高一 1 班 / 高二 2 班 / 高三 3 班 / 期中考试考场）与 3 项分组级开关示例（电子教材、古诗词、英语语法）；
- 60 天遥测：约 10 万条事件（会话开始/结束、工具打开/关闭、检索、崩溃），工作日活跃、周末明显下降；
- 320 条崩溃：8 类签名，覆盖电子教材超时、词典 OOM、函数编辑器空指针、词库 I/O 等；
- 58 条反馈：与 STB 真实功能对应（函数编辑器、汉语词典、电子教材、化学配平、深色模式等），含回复、内部备注与状态流转；
- 版本时间线：`0.9.9`（内测，11-08 前）→ `1.0.0`（11-08 起）→ `1.1.0`（11-20 起）→ `1.2.0`（12-06 起）→ `1.3.0`（12-13 起，控制台同步升到 v1.1），与 STB 的 `Changelog.kt` 对齐（`server/catalog.ts` 的 `RELEASES` 由 `Changelog.kt` 生成，不要手改）；
- 3 条云端配置修订（27 项受管控条目全部启用并带 `disabledReason`）+ 2 项未发布草稿修改（电子教材停用原因、期中考试公告）；
- 3 个设备级开关示例（含单设备停用原因）、27 项受管控条目的客户端同步记录（320 台设备均有上报）。

> 演示数据只在**开发/演示模式**下生成。生产模式（`STB_ENV=production`）首次启动不写任何演示数据，只创建 1 个管理员、修订 #1 与 1 把客户端密钥（见 [docs/DEPLOYMENT.md](./docs/DEPLOYMENT.md)）。

数据是合成演示数据，不含任何真实学生信息；SN 为演示编号，不对应真实硬件序列号。

## 域名与环境

| 环境 | 域名 | 说明 |
| --- | --- | --- |
| 开发/调试 | `http://127.0.0.1:8787` | 控制台默认监听地址；STB debug 包也指向这里（真机调试用 `adb reverse tcp:8787 tcp:8787`，模拟器可用 `10.0.2.2`） |
| 生产（客户端默认） | `http://stb.mcobs.cn` | STB release 包默认请求；服务端应返回 301/302/307/308 跳到 HTTPS |
| 生产（HTTPS） | `https://stb.mcobs.cn` | 控制台与 API 的安全地址，需 HTTPS 反向代理到本服务 8787 端口 |

控制台自身也可以用 `HOST=0.0.0.0` 监听局域网；若放在反向代理后，`/api/integration` 会按请求 Host 展示接入地址。

生产模式（`STB_ENV=production`）下 Session Cookie 自动带 `Secure`，控制台必须通过 HTTPS 访问；生产部署、Nginx/systemd 示例、备份升级与安全清单见 [docs/DEPLOYMENT.md](./docs/DEPLOYMENT.md)。

### 域名解析到另一个域名，会有问题吗？

**CNAME / ALIAS 到另一台主机或 CDN：通常没问题。** 客户端默认请求 `http://stb.mcobs.cn`（也可配置成 HTTPS），DNS 只负责找到目标；只要：

1. 目标主机（或 CDN）能为 `stb.mcobs.cn` 出示有效证书（SNI 必须是 `stb.mcobs.cn`，不能用目标域名的证书代替）；
2. 反向代理把 `Host: stb.mcobs.cn` 原样转发给本服务，且不要改写 `/v1`、`/api` 路径；
3. 全链路 HTTPS，不在中间终止后回源明文（本服务只监听 127.0.0.1 时，反代可在同一台机器回源）。

**HTTP 301/302 跳转到另一个域名：不建议。** Android 的 `HttpURLConnection` 跟随重定向时，POST 可能被改成 GET 或丢失请求体，握手/反馈会随机失败；而且客户端要再校验证书。确实需要换域名时，优先用 CNAME/反代，或使用 307/308 保留方法和请求体。

如果目标是另一个**应用**而不是本服务，客户端会拿到 404/401 或证书错误；先用 `curl -I https://stb.mcobs.cn/v1/health` 和 `curl https://stb.mcobs.cn/v1/health` 验证 Host、证书与路径都对。

### 接入密钥怎么用

1. 控制台「设置 → 接入密钥 → 新建」，完整密钥只在创建时显示一次；服务端只存 SHA-256 摘要，丢失只能重建。
2. 把 `stb_live_…` 写进 STB 的 `local.properties`：`stb.apiKey=stb_live_…`，重新打包。debug 与 release 可以用不同密钥。
3. 生产模式首次初始化即默认关闭「允许匿名上报」；之后可在「设置 → 系统设置」里开关（重启后保留），或设置 `STB_ALLOW_ANONYMOUS=1` 每次启动强制开启。关闭后没有密钥或密钥错误的客户端会收到 401；`/v1/health` 仍可用于探活。
4. 打开控制台「接入文档」，右上角会显示「当前请求密钥匹配」；也可以直接：

   ```bash
   curl https://stb.mcobs.cn/v1/health -H "X-STB-Key: stb_live_…"
   ```

5. 轮换：先新建一把密钥并更新客户端，确认新密钥生效后再吊销旧密钥；吊销立即生效。

密钥只用于**客户端上报/拉配置**，不是控制台登录账号；控制台登录仍用成员账号 + Session Cookie。

## 部署注意

完整的生产部署步骤（运行要求、构建、生产模式初始化、Nginx/systemd、备份升级回滚、安全清单、常见问题）见 **[docs/DEPLOYMENT.md](./docs/DEPLOYMENT.md)**。这里只列最容易踩的几条：

1. **开启生产模式**：`STB_ENV=production pnpm start`。生产模式不播种演示数据，首次启动只创建 1 个管理员并写 `data/initial-admin.txt`、生成客户端密钥写 `data/initial-client-key.txt`；登录后立即改密，客户端配置完成后删除这两个文件。
2. **必须 HTTPS**：生产模式 Session Cookie 自动带 `Secure`，HTTP 访问会「登录成功但立刻失效」；Nginx 反代到 `127.0.0.1:8787`，HTTP 用 301/308 跳 HTTPS。
3. **别用开发模式的数据目录切生产**：同一个 `data/` 里已有的演示数据不会被生产模式清空（登录页不再显示演示账号，但演示账号仍可登录），请换新的 `STB_DATA_DIR` 或先清理。
4. **匿名上报默认关闭**：生产模式首次初始化写 `allow_anonymous_ingest=0`，客户端必须带 `X-STB-Key`；需要匿名时在控制台「系统设置 → 允许匿名上报」打开（重启后保留），或设置 `STB_ALLOW_ANONYMOUS=1` 让每次启动强制开启。
5. **密钥轮换**：开发模式的演示密钥（`data/seed-credentials.txt`）不要带到生产；吊销旧密钥前先确认新密钥已下发到客户端。生产客户端密钥见 `initial-client-key.txt`。
6. **备份**：SQLite 单文件 + WAL，停服后拷贝整个 `data/` 目录（或按 DEPLOYMENT 的在线备份方式）；升级前先备份。
7. **留存策略**：`retention_days` 目前只保存配置、不自动执行，正式环境需自行 cron 或定期在「数据管理」里清理（已知限制）。
8. **单实例**：SQLite 适合校内小规模部署；多实例需要换 PostgreSQL 并共享会话存储。

## 与 STB 的关系

- 工具 ID、标题、学科配色、版本号与更新日志与 STB 仓库保持一致；工具目录共 27 项受管控条目（14 个主工具 + 12 张交互示意图 `biology.diagram.cell-division` / `geography.diagram.earth-rotation` / `cell-3d` / `atp` / `dna` / `stem` / `stomach` / `geography.diagram.contour` / `river` / `atmos` / `drift` / `ocean` + `other.feedback`），后台的「工具清单同步」以客户端上报为准；
- 工具图标同样与客户端对齐：`server/catalog.ts` 的 `icon` 存 Lucide 名（`scroll-text` / `book-a` / `atom` 等），与客户端 `core/designsystem/src/main/res/drawable/ic_tool_*.xml` 是同一批线稿；控制台由 `web/src/lib/tool-icons.tsx` 的 `ToolBadge` 统一渲染（学科淡色底 + 图标），客户端换图标时两边一起改，`glyph` 只作图标缺失时的降级；
- STB 客户端已接入本服务：SN、会话/工具事件、云端配置、设备级开关（含单设备停用原因）、主页意见反馈与按设备标识查询回复、版本提示；停用的工具/示意图子项/反馈入口在客户端**置灰不隐藏**，点击弹停用原因；客户端侧实现与节流策略见 STB 的 README；
- 意见反馈是**对话式**的：提交时只有原始描述，管理员公开回复后客户端才放开「补充说明」，学生补充完这一轮就收口，要等下一次回复；反馈红点同时统计新提交与学生新补充（内部备注不算），避免学生追问被漏掉；
- 后台里的「成员」是控制台管理员账号，不是学生账号；STB 不提供学生账号体系；
- 客户端上报使用 `X-STB-Key`（可选）：开发模式默认允许匿名上报，生产模式默认关闭匿名、客户端必须携带密钥（可在控制台或 `STB_ALLOW_ANONYMOUS` 调整）。

## 云端内容更新（1.1 已实现）

离线内容走「覆盖层 + 逐文件增量」，不做整包 ZIP、不做灰度：

- **能更新**：古诗词、英语语法、公式、化学方程式这类 JSON；生物 / 地理的交互示意图 HTML（含整目录的 KaTeX 资源）。
- **不更新**：两份 SQLite 词库（约 110 MB）仍跟随 APK 版本，避免校园网里突然下载上百兆。
- **发布即全量**：没有灰度比例，所有设备下次同步拿到同一份内容。
- **发新 APK 必须同步基线版本号**：`server/content-domain.ts` 的 `BASELINE_VERSION` 要跟客户端仓库
  `app/src/main/assets/content/manifest.json` 的 `contentVersion` 保持一致。这个常量不只是起点，
  还是云端新版本号的下限——APK 的清单跑到了前面而这里没跟上时，后台发出的版本号会低于设备本地，
  设备回「已是最新」，于是「内容明明发了、设备什么都没变」。基线版本只在「还没人发布过」时生效，
  不会覆盖已有的云端版本。
- **回滚 = 复制旧版成新版本号**。客户端只在云端版本更高时更新，所以「把生效版本指回旧号」等于什么都不发生；
  控制台的「回滚到此版」会生成一个内容与目标版本相同的新版本。
- **示意图推送**：内容页上传单个 HTML / 图片（png / jpg / webp / svg），或直接选整个目录（入口放 `index.html`，
  同目录的 js / css / 字体按原相对路径一起发布）→ 选择父工具（生物 / 地理 · 交互示意图）→
  填标题、摘要、关键词 → 发布。客户端下次同步后，这张图会出现在对应工具的列表里，带「云端」小标，可搜索、可离线打开；图片形态支持双指缩放。
- **多文件示意图**：发布到 `content/diagrams/<学科>/<标识>/`，页面里的 `./assets/...` 相对引用照常可用；
  替换或删除时，旧目录里没被新版本引用的文件会一起从清单移除，客户端同步后连本地副本一并清理。单次发布的文件总量不要超过 8 MB（客户端单次更新上限）。
- **云端图独立开关**：每张云端示意图自动生成 `content.diagram.<标识>` 的管控条目，出现在工具开关和单设备开关里，支持启停与停用原因；
  用相同 id 覆盖内置图（如细胞分裂）时沿用内置的固定开关 id，不会多出一个管不到卡片的条目。发布内容后开关列表自动出现，不需要先发一次配置修订。
- **设备覆盖**：客户端在 `/v1/config/revision` 心跳里带上当前生效的内容版本，后台按版本清单反推它已经拿到哪些示意图。
  「内容更新」页显示版本分布和每张图的覆盖台数；「设备列表 / 设备详情」显示该设备的内容版本、是否最新以及当前的云端示意图清单。
- **示意图只管这两个工具**：生物 / 地理以外的工具没有子项；古诗词这类 JSON 走下一节的按条编辑。
- **内容更新日志**：每次发布可填若干「新增 / 优化 / 修复」条目，客户端「设置 → 关于 → 内容日志」按时间回看。

### 内容按条编辑（古诗词 / 公式大全）

`poems.json` 与 `formulas.json` 不再只能整体替换，控制台可以按条目改。两者共用「草稿 / 基线 / 差异 / 发布」这条链路，差别只在「渲染成什么条目」和「校验什么」：

- **入口**：侧栏「云端控制 → 内容更新 → 古诗词 / 公式大全」（`/content/poetry`、`/content/formula`），
  或「内容更新」页「其他内容文件」卡片右上角的同名按钮。
- **数据从哪来**：没有从客户端拉取的通道，第一次在页面里上传客户端仓库的
  `app/src/main/assets/content/chinese/poems.json` 或 `app/src/main/assets/content/formula/formulas.json`，
  导入即成为云端基线；之后都在云端改。例外：如果「当前生效内容版本」里已经有这份文件（以前整体替换上传过），
  首次打开会直接接管为基线，不用再传。
- **存储**：`content_dataset_drafts` 一张表、一个数据集一行（`server/dataset-store.ts`），
  `baseline_json`（上次导入 / 上次发布）与 `draft_json`（编辑中）都是完整快照；`dirty` 由两者是否相同判断，
  「丢弃改动」就是把草稿抄回基线。编辑器不认识的字段会原样透传，发布时不会丢；公式文件顶层的
  `version / source / license / builtAt` 这些元信息也原样保留。
- **古诗词的条目**：左侧按册列出篇目（可搜索），右侧面板改标题 / 作者 / 朝代 / 正文 / 断句 / 注释 / 序言 / 赏析；
  支持新增册与篇目、删除、调整顺序、跨册移动。正文一行一句，行首 `¶` 标记「从这一行起另起一段」，
  增删行时分段点跟着平移，不会留下越界的脏数据；整段粘贴时按「空行 = 另起一段」自动拆行拆段。
- **公式大全的条目**：左侧「学科 → 板块」分组 + 学科筛选 / 板块下拉 / 搜索，右侧改名称、学科、年级、板块、
  知识点、纯文本公式、LaTeX、变量（符号 / 含义 / 单位）、适用条件、备注，底部有卡片预览；支持新增、复制、
  上下移、删除。LaTeX 发布前只做括号配平检查（后台不引 KaTeX），客户端渲染失败会自动退回纯文本；
  学科必须是客户端认识的五个（数学 / 物理 / 化学 / 生物 / 地理），写别的学科在平板上根本不会显示。
  客户端顶栏齿轮可以关掉暂时不看的学科（本机偏好，不影响内容本身），左栏展开 / 收起带滑动 + 淡入淡出动画。
- **保存**：改动 800ms 防抖后自动写入服务端草稿，写入走串行队列（旧响应不会覆盖新内容）；
  草稿允许暂时填不全，发布时才按发布标准校验。
- **发布**：先校验（诗词：标题 / 作者 / 朝代 / 正文非空、分段在正文范围内、注释齐全；公式：id / 学科 /
  年级 / 板块 / 名称 / 纯文本、LaTeX 配平、变量说明齐全），再把草稿序列化回原文件，
  复用内容版本链路：sha256 去重、全量清单、设备覆盖统计、回滚与更新日志都不必另写一套。
  发布上限：诗词 2 MB、公式 4 MB（当前分别约 150 KB / 260 KB）。
- **客户端**：不需要任何改动——`AssetReader` 的覆盖层本来就优先读云端那份文件；
  `PoetryRepository` 按 `books[]` 动态读取，`FormulaRepository` 按 `subject / chapter / topics` 动态建导航树，
  新增册 / 篇目 / 学科 / 板块都会直接出现（公式的学科标签是客户端写死的五科，见上一条）。
- **回写安装包**：页面右上「下载 JSON」取回云端当前草稿，发版前覆盖到对应的 assets 路径；
  否则下一个 APK 里带的还是旧内容（覆盖层只在云端内容版本更高时才更新，安装包落后会在一次干净的安装上暴露出来）。

客户端接口（v1）：

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/v1/content/manifest?v=<本地版本>` | 版本不更高时只回 `upToDate`；否则返回全量文件清单 + 示意图 + `remove` 列表 |
| GET | `/v1/content/file?path=&v=` | 单文件下载，路径必须在该版本清单内 |
| GET | `/v1/content/changelog` | 内容版本更新日志（新 → 旧），客户端「设置 → 关于 → 内容日志」用 |

`/v1/config` 与 `/v1/config/revision` 都会带上 `contentVersion`，客户端据此判断要不要拉清单，不用额外轮询；
客户端回传 `contentVersion` 后，后台落库到 `devices.content_version` / `content_reported_at`，不需要单独的内容上报接口。
历史方案与偏差说明见 [docs/CONTENT_UPDATES.md](./docs/CONTENT_UPDATES.md)。

## 已知限制

- 反馈暂不支持截图附件（客户端上传接口未实现）；
- 没有邮件、短信或 Webhook 通知，通知中心只聚合站内动态；
- 留存策略未自动执行，需定时任务；
- 演示数据重置（开发/演示模式）会清空全部数据并登出所有账号，仅适合演示环境；生产模式 `POST /api/system/reset-demo` 返回 403，`pnpm seed` 也会拒绝执行；
- 图表为手写 SVG，未做虚拟滚动；10 万级事件下列表使用分页，不是无限滚动；
- 云端内容包更新尚未实现，只有版本提示；
- STB 的 SN 在 Android 10+ 上优先取硬件序列号，读不到时回退到 Android ID 派生的 STB-AID-…，无法保证每台都是厂商 SN。

## 许可

后台代码为本次新增，未复制 STB 的第三方内容；界面图标使用 [Lucide](https://lucide.dev)（ISC License）。
STB 引用到的词库、语法讲义等第三方资源仍遵循 STB 仓库中的许可说明。
