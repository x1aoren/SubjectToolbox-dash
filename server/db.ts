import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DATA_DIR_OVERRIDE } from './env.js'

export const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
/** 默认 `<repo>/data`，可用 STB_DATA_DIR 覆盖（绝对路径或相对仓库根目录）。 */
export const DATA_DIR = DATA_DIR_OVERRIDE ? resolve(ROOT, DATA_DIR_OVERRIDE) : resolve(ROOT, 'data')
export const DB_PATH = resolve(DATA_DIR, 'console.db')
export const UPLOAD_DIR = resolve(DATA_DIR, 'uploads')

mkdirSync(DATA_DIR, { recursive: true })
mkdirSync(UPLOAD_DIR, { recursive: true })
mkdirSync(dirname(DB_PATH), { recursive: true })

export const SCHEMA_TABLES = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  display_name TEXT NOT NULL,
  email TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  avatar_color TEXT NOT NULL DEFAULT '#3F6E5A',
  created_at TEXT NOT NULL,
  last_login_at TEXT,
  must_change_password INTEGER NOT NULL DEFAULT 0
);

/* ---- 自定义角色与账号单独授权（内置角色写在 permissions.ts） ---- */

CREATE TABLE IF NOT EXISTS roles (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  tone TEXT NOT NULL DEFAULT 'gray',
  permissions TEXT NOT NULL DEFAULT '[]',
  builtin INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS user_permissions (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  permission TEXT NOT NULL,
  granted_by TEXT,
  granted_at TEXT NOT NULL,
  PRIMARY KEY (user_id, permission)
);

/* 通知中心的已读进度（按账号保存，不依赖浏览器） */
CREATE TABLE IF NOT EXISTS notification_reads (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  activity_seen_at TEXT NOT NULL DEFAULT '',
  feedback_seen_at TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  ip TEXT,
  user_agent TEXT
);

CREATE TABLE IF NOT EXISTS api_keys (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  prefix TEXT NOT NULL,
  key_hash TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL,
  last_used_at TEXT,
  revoked_at TEXT
);

/* 设备分组：一台设备最多属于一个分组（班级 / 考场 / 机房），分组级工具开关见下方覆盖表 */
CREATE TABLE IF NOT EXISTS device_groups (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  description TEXT NOT NULL DEFAULT '',
  tone TEXT NOT NULL DEFAULT 'brand',
  created_by TEXT,
  created_by_name TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS devices (
  sn TEXT PRIMARY KEY,
  model TEXT NOT NULL DEFAULT '',
  manufacturer TEXT NOT NULL DEFAULT '',
  os_version TEXT NOT NULL DEFAULT '',
  sdk_int INTEGER NOT NULL DEFAULT 26,
  app_version TEXT NOT NULL DEFAULT '',
  version_code INTEGER NOT NULL DEFAULT 0,
  channel TEXT NOT NULL DEFAULT 'stable',
  grade TEXT NOT NULL DEFAULT '',
  /* 班级：与年级配合使用（如 高一 · 3班），由后台手工维护，客户端不上报 */
  class_name TEXT NOT NULL DEFAULT '',
  /* 姓名：使用这台平板的学生 / 教师姓名，与年级班级同属「档案」字段，后台手工维护，客户端不上报 */
  student_name TEXT NOT NULL DEFAULT '',
  /* 备注：后台内部说明（借用情况、故障、考场标记等），客户端不上报 */
  remark TEXT NOT NULL DEFAULT '',
  /* 所属分组；NULL 表示未分组 */
  group_id TEXT,
  /* 最近一次调整分组的时间：前台轮询据此判断是否需要重新拉取配置 */
  group_changed_at TEXT NOT NULL DEFAULT '',
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  total_sessions INTEGER NOT NULL DEFAULT 0,
  total_opens INTEGER NOT NULL DEFAULT 0,
  /* 客户端最近一次上报的生效内容版本；0 表示尚未上报 */
  content_version INTEGER NOT NULL DEFAULT 0,
  content_reported_at TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sn TEXT NOT NULL,
  name TEXT NOT NULL,
  tool_id TEXT,
  subject_id TEXT,
  app_version TEXT,
  channel TEXT,
  props TEXT NOT NULL DEFAULT '{}',
  occurred_at TEXT NOT NULL,
  received_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS errors (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sn TEXT NOT NULL,
  signature TEXT NOT NULL,
  message TEXT NOT NULL,
  stack TEXT NOT NULL DEFAULT '',
  tool_id TEXT,
  app_version TEXT,
  channel TEXT,
  occurred_at TEXT NOT NULL,
  resolved INTEGER NOT NULL DEFAULT 0,
  resolved_at TEXT,
  resolved_by TEXT
);

CREATE TABLE IF NOT EXISTS feedback (
  id TEXT PRIMARY KEY,
  sn TEXT,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  contact TEXT,
  tool_id TEXT,
  app_version TEXT,
  channel TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  priority TEXT NOT NULL DEFAULT 'normal',
  assignee_id TEXT,
  tags TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_reply_at TEXT,
  closed_at TEXT,
  merged_into TEXT,
  merged_at TEXT
);

CREATE TABLE IF NOT EXISTS feedback_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  feedback_id TEXT NOT NULL REFERENCES feedback(id) ON DELETE CASCADE,
  author_type TEXT NOT NULL,
  author_id TEXT,
  author_name TEXT NOT NULL,
  body TEXT NOT NULL,
  internal INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS device_tool_overrides (
  sn TEXT NOT NULL,
  tool_id TEXT NOT NULL,
  enabled INTEGER NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  updated_by TEXT,
  updated_by_name TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL,
  PRIMARY KEY (sn, tool_id)
);

/* 分组级工具开关：优先于全局、低于单设备；保存即生效，不需要发布修订 */
CREATE TABLE IF NOT EXISTS device_group_tool_overrides (
  group_id TEXT NOT NULL REFERENCES device_groups(id) ON DELETE CASCADE,
  tool_id TEXT NOT NULL,
  enabled INTEGER NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL DEFAULT '',
  updated_by TEXT,
  updated_by_name TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL,
  PRIMARY KEY (group_id, tool_id)
);

/* ---- 作息表：课程段 / 课间段，以及分时段工具开关 ----
 * 时间一律按学校本地时区（Asia/Shanghai）的「当天第几分钟」保存，
 * days 是 ISO 星期（1=周一 … 7=周日）的 JSON 数组，便于一条作息段只作用于部分星期。 */
CREATE TABLE IF NOT EXISTS schedule_segments (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL DEFAULT 'class',
  name TEXT NOT NULL,
  start_minute INTEGER NOT NULL,
  end_minute INTEGER NOT NULL,
  days TEXT NOT NULL DEFAULT '[1,2,3,4,5]',
  /* 该时段停用工具时下发给用户的提示语；空串则按课程段 / 课间段给默认文案 */
  reason TEXT NOT NULL DEFAULT '',
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

/* 分时段工具开关：scope=global 时 group_id 固定为空串；scope=group 时指向 device_groups。
 * 一行代表「某个时段内明确停用/启用某个工具」，没有行表示沿用默认（可用）。
 * 保存即生效，不进入配置草稿、不发布修订。 */
CREATE TABLE IF NOT EXISTS schedule_tool_rules (
  scope TEXT NOT NULL DEFAULT 'global',
  group_id TEXT NOT NULL DEFAULT '',
  segment_id TEXT NOT NULL,
  tool_id TEXT NOT NULL,
  enabled INTEGER NOT NULL,
  updated_by TEXT,
  updated_by_name TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL,
  PRIMARY KEY (scope, group_id, segment_id, tool_id)
);

/* ---- 课程表：课程目录 + 星期×课程段的课程 + 课程级工具开关 ----
 * 课程只填进「课程段」；同一个课程段在不同星期可以上不同课程。
 * 课程级开关是最具体的一层：分组手动 > 分组时段 > 课程 > 全局时段 > 全局。 */
CREATE TABLE IF NOT EXISTS schedule_courses (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  tone TEXT NOT NULL DEFAULT 'neutral',
  sort_order INTEGER NOT NULL DEFAULT 0,
  builtin INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

/* 分班课表：group_id 指向 device_groups，每个班 / 分组一份，没有「全局默认课表」。
 * week_parity 是单 / 双周两套轮换课表：odd = 单周、even = 双周。
 * 双周一张都没排时服务端回退到单周，所以老库迁移只需把存量课程格落到 odd。 */
CREATE TABLE IF NOT EXISTS schedule_course_entries (
  group_id TEXT NOT NULL DEFAULT '',
  week_parity TEXT NOT NULL DEFAULT 'odd',
  /* ISO 星期 1–7 */
  weekday INTEGER NOT NULL,
  segment_id TEXT NOT NULL,
  course_id TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (group_id, week_parity, weekday, segment_id)
);

CREATE TABLE IF NOT EXISTS schedule_course_tool_rules (
  course_id TEXT NOT NULL,
  tool_id TEXT NOT NULL,
  enabled INTEGER NOT NULL,
  updated_by TEXT,
  updated_by_name TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL,
  PRIMARY KEY (course_id, tool_id)
);

CREATE TABLE IF NOT EXISTS client_tools (
  tool_id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  subject_id TEXT NOT NULL,
  first_reported_at TEXT NOT NULL,
  last_reported_at TEXT NOT NULL,
  last_sn TEXT,
  report_count INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS device_tools (
  sn TEXT NOT NULL,
  tool_id TEXT NOT NULL,
  title TEXT NOT NULL,
  subject_id TEXT NOT NULL,
  last_reported_at TEXT NOT NULL,
  PRIMARY KEY (sn, tool_id)
);

CREATE TABLE IF NOT EXISTS attachments (
  id TEXT PRIMARY KEY,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  filename TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS config_revisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  version_no INTEGER NOT NULL,
  json TEXT NOT NULL,
  summary TEXT NOT NULL,
  published_by TEXT,
  published_by_name TEXT NOT NULL DEFAULT '',
  published_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS config_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  draft_json TEXT NOT NULL,
  active_revision_id INTEGER,
  updated_at TEXT NOT NULL,
  updated_by TEXT,
  updated_by_name TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

/* ---- 内容版本（1.1 起：可发布 JSON/HTML，不再灰度） ---- */

CREATE TABLE IF NOT EXISTS content_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  version INTEGER NOT NULL UNIQUE,
  notes TEXT NOT NULL DEFAULT '',
  min_app_version_code INTEGER NOT NULL DEFAULT 0,
  removed_paths TEXT NOT NULL DEFAULT '[]',
  created_by TEXT,
  created_by_name TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS content_files (
  version_id INTEGER NOT NULL REFERENCES content_versions(id) ON DELETE CASCADE,
  path TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  bytes INTEGER NOT NULL DEFAULT 0,
  kind TEXT NOT NULL DEFAULT 'json',
  PRIMARY KEY (version_id, path)
);

CREATE TABLE IF NOT EXISTS content_diagrams (
  version_id INTEGER NOT NULL REFERENCES content_versions(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  parent_id TEXT NOT NULL,
  title TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  glyph TEXT NOT NULL DEFAULT '图',
  tag TEXT NOT NULL DEFAULT '',
  path TEXT NOT NULL,
  keywords TEXT NOT NULL DEFAULT '[]',
  managed_id TEXT NOT NULL DEFAULT '',
  /* html = 可交互页面；image = 静态图片（png/jpg/webp/svg），客户端套一层看图壳 */
  kind TEXT NOT NULL DEFAULT 'html',
  sort_order INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (version_id, id)
);

/* 内容版本的更新日志：客户端「设置 → 关于 → 内容更新日志」直接读这里 */
CREATE TABLE IF NOT EXISTS content_change_items (
  version_id INTEGER NOT NULL REFERENCES content_versions(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  kind TEXT NOT NULL DEFAULT 'NEW',
  text TEXT NOT NULL,
  PRIMARY KEY (version_id, position)
);

/* ---- 内容数据集草稿（古诗词这类结构化 JSON 在云端按条编辑） ----
 * 一个数据集一行：baseline 是「上次导入 / 上次发布」的快照，draft 是编辑中的版本。
 * 两者都是完整 JSON（不是增量），dirty 由两者是否相同判断，回滚草稿就是把 draft 抄回 baseline。 */
CREATE TABLE IF NOT EXISTS content_dataset_drafts (
  dataset TEXT PRIMARY KEY,
  path TEXT NOT NULL,
  baseline_json TEXT NOT NULL DEFAULT '',
  baseline_at TEXT NOT NULL DEFAULT '',
  baseline_by TEXT NOT NULL DEFAULT '',
  /* 基线对应的内容版本号；0 表示只导入过、还没从这条链路发布过 */
  baseline_version INTEGER NOT NULL DEFAULT 0,
  draft_json TEXT NOT NULL DEFAULT '',
  draft_at TEXT NOT NULL DEFAULT '',
  draft_by TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_id TEXT,
  actor_name TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL,
  target_type TEXT,
  target_id TEXT,
  target_label TEXT,
  detail TEXT,
  ip TEXT,
  created_at TEXT NOT NULL
);
`

/**
 * 建索引语句：必须和建表分开、放到迁移之后执行。
 *
 * 索引会引用「只有迁移才补得上」的列（如 schedule_course_entries.group_id、
 * devices.class_name、feedback.merged_into）。旧库上 `CREATE TABLE IF NOT EXISTS`
 * 是空操作，如果把索引和建表一起跑，就会先报 `no such column` 让 db() 直接失败，
 * runMigrations() 也就永远没有机会补列 / 重建表。因此：
 *  - db() 打开库时只建表，索引尽力而为（失败不影响启动）；
 *  - runMigrations() 末尾再执行一次本常量，那时列与表都已就绪。
 */
export const SCHEMA_INDEXES = `
CREATE INDEX IF NOT EXISTS idx_user_permissions_user ON user_permissions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_devices_last_seen ON devices(last_seen_at);
CREATE INDEX IF NOT EXISTS idx_devices_version ON devices(app_version);
CREATE INDEX IF NOT EXISTS idx_devices_channel ON devices(channel);
CREATE INDEX IF NOT EXISTS idx_events_time ON events(occurred_at);
CREATE INDEX IF NOT EXISTS idx_events_name_time ON events(name, occurred_at);
CREATE INDEX IF NOT EXISTS idx_events_device ON events(sn, occurred_at);
CREATE INDEX IF NOT EXISTS idx_events_tool ON events(tool_id, occurred_at);
CREATE INDEX IF NOT EXISTS idx_errors_time ON errors(occurred_at);
CREATE INDEX IF NOT EXISTS idx_errors_sig ON errors(signature);
CREATE INDEX IF NOT EXISTS idx_errors_resolved ON errors(resolved);
CREATE INDEX IF NOT EXISTS idx_feedback_status ON feedback(status);
CREATE INDEX IF NOT EXISTS idx_feedback_created ON feedback(created_at);
CREATE INDEX IF NOT EXISTS idx_feedback_device ON feedback(sn);
CREATE INDEX IF NOT EXISTS idx_feedback_messages ON feedback_messages(feedback_id);
CREATE INDEX IF NOT EXISTS idx_overrides_sn ON device_tool_overrides(sn);
CREATE INDEX IF NOT EXISTS idx_group_overrides_group ON device_group_tool_overrides(group_id);
CREATE INDEX IF NOT EXISTS idx_schedule_segments_start ON schedule_segments(start_minute);
CREATE INDEX IF NOT EXISTS idx_schedule_rules_scope ON schedule_tool_rules(scope, group_id);
CREATE INDEX IF NOT EXISTS idx_schedule_rules_segment ON schedule_tool_rules(segment_id);
CREATE INDEX IF NOT EXISTS idx_schedule_entries_course ON schedule_course_entries(course_id);
CREATE INDEX IF NOT EXISTS idx_schedule_entries_group ON schedule_course_entries(group_id);
CREATE INDEX IF NOT EXISTS idx_schedule_entries_parity ON schedule_course_entries(group_id, week_parity);
CREATE INDEX IF NOT EXISTS idx_course_rules_course ON schedule_course_tool_rules(course_id);
CREATE INDEX IF NOT EXISTS idx_device_tools_tool ON device_tools(tool_id);
CREATE INDEX IF NOT EXISTS idx_attachments_target ON attachments(target_type, target_id);
CREATE INDEX IF NOT EXISTS idx_audit_time ON audit_logs(created_at);
`

let instance: DatabaseSync | null = null

/**
 * 打开数据库：先建表，再尽力建索引。
 *
 * 索引可能引用迁移才会补上的列（旧库上 `CREATE TABLE IF NOT EXISTS` 是空操作），
 * 所以这里建不出索引不能拦住启动；runMigrations() 末尾会再补一次。
 */
export function db(): DatabaseSync {
  if (!instance) {
    instance = new DatabaseSync(DB_PATH)
    instance.exec(SCHEMA_TABLES)
    instance.exec('PRAGMA busy_timeout = 5000;')
    try {
      instance.exec(SCHEMA_INDEXES)
    } catch (error) {
      // 老库的列还没补（例如还没有 schedule_course_entries.group_id），迁移会处理，
      // 这里只提示一句、不打印整段栈，免得升级时看起来像启动失败
      console.warn('[db] 索引推迟到迁移之后补建：', error instanceof Error ? error.message : error)
    }
  }
  return instance
}

/** 补建全部索引（幂等）。只能在表结构与索引依赖的列都就绪之后调用。 */
export function ensureSchemaIndexes(): void {
  db().exec(SCHEMA_INDEXES)
}

export function closeDb(): void {
  instance?.close()
  instance = null
}

/** node:sqlite 没有内建事务助手，这里保证异常时回滚。 */
export function tx<T>(fn: (database: DatabaseSync) => T): T {
  const database = db()
  database.exec('BEGIN')
  try {
    const result = fn(database)
    database.exec('COMMIT')
    return result
  } catch (error) {
    try {
      database.exec('ROLLBACK')
    } catch {
      /* 事务可能已经被 SQLite 自动回滚 */
    }
    throw error
  }
}

export function nowIso(): string {
  return new Date().toISOString()
}

export type SqlValue = string | number | null

export function getSetting(key: string, fallback = ''): string {
  const row = db().prepare('SELECT value FROM settings WHERE key = ?').get(key) as
    | { value: string }
    | undefined
  return row?.value ?? fallback
}

export function setSetting(key: string, value: string): void {
  db().prepare(
    'INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  ).run(key, value)
}

export function getSettings(): Record<string, string> {
  const rows = db().prepare('SELECT key, value FROM settings').all() as Array<{
    key: string
    value: string
  }>
  return Object.fromEntries(rows.map((row) => [row.key, row.value]))
}

export const DEFAULT_SETTINGS: Record<string, string> = {
  workspace_name: '学科工具箱',
  org_name: '市第二中学 · 信息技术组',
  telemetry_enabled: '1',
  feedback_enabled: '1',
  retention_days: '180',
  allow_anonymous_ingest: '1',
  demo_seeded_at: '',
  last_publish_at: '',
}
