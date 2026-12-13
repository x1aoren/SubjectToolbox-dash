/**
 * 启动时的幂等数据迁移。
 *
 * 契约第 2.1 节：
 *  1. `device_tool_overrides` 缺 `reason` 列则补列（用户可见的停用原因）；
 *  2. 所有 `config_revisions.json` 与 `config_state.draft_json` 用 validateConfig 归一化后写回
 *     （补 `disabledReason`、按目录顺序重排 `tools`、补齐缺失工具）。
 *
 * 损坏的 JSON 跳过并保留原样：迁移失败不能阻止服务启动。
 */
import { db, ensureSchemaIndexes } from './db.js'
import { validateConfig } from './config-domain.js'
import { normalizePermissions } from './permissions.js'

export interface MigrationResult {
  addedReasonColumn: boolean
  addedDiagramKind: boolean
  addedDeviceContentColumns: boolean
  addedDeviceGroupColumns: boolean
  rebuiltCourseEntries: boolean
  /** 本次启动给 schedule_course_entries 补上了 week_parity（单 / 双周课表）主键 */
  rebuiltCourseEntryParity: boolean
  /** 本次启动清掉的「全局课表」课程格数量（0 表示本来就没有） */
  droppedGlobalEntries: number
  droppedSchoolColumn: boolean
  migratedOperatorUsers: number
  revisionsNormalized: number
  draftNormalized: boolean
  skipped: number
}

/** 把一份已存的配置 JSON 归一化；无法解析/校验时返回 null（调用方跳过）。 */
function normalizeConfigJson(json: string): string | null {
  try {
    return JSON.stringify(validateConfig(JSON.parse(json)), null, 2)
  } catch {
    return null
  }
}

function tableColumns(table: string): string[] {
  const rows = db().prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>
  return rows.map((row) => row.name)
}

export function runMigrations(): MigrationResult {
  const result: MigrationResult = {
    addedReasonColumn: false,
    addedDiagramKind: false,
    addedDeviceContentColumns: false,
    addedDeviceGroupColumns: false,
    rebuiltCourseEntries: false,
    rebuiltCourseEntryParity: false,
    droppedGlobalEntries: 0,
    droppedSchoolColumn: false,
    migratedOperatorUsers: 0,
    revisionsNormalized: 0,
    draftNormalized: false,
    skipped: 0,
  }
  const database = db()

  // 1) device_tool_overrides.reason
  try {
    if (!tableColumns('device_tool_overrides').includes('reason')) {
      database.exec(
        "ALTER TABLE device_tool_overrides ADD COLUMN reason TEXT NOT NULL DEFAULT ''",
      )
      result.addedReasonColumn = true
    }
  } catch (error) {
    // 并发启动等极端情况：列已存在或数据库不可写，都不应阻止启动
    console.error('[migrate] 补 device_tool_overrides.reason 列失败', error)
  }

  // 1a) feedback.merged_into / merged_at：把重复反馈链接并合并到另一条（GitHub 式引用）
  try {
    const columns = tableColumns('feedback')
    if (columns.length > 0 && !columns.includes('merged_into')) {
      database.exec('ALTER TABLE feedback ADD COLUMN merged_into TEXT')
    }
    if (columns.length > 0 && !columns.includes('merged_at')) {
      database.exec('ALTER TABLE feedback ADD COLUMN merged_at TEXT')
    }
    database.exec('CREATE INDEX IF NOT EXISTS idx_feedback_merged ON feedback(merged_into)')
  } catch (error) {
    console.error('[migrate] 补 feedback.merged_into 列失败', error)
  }

  // 1b) content_diagrams.kind / sort_order（1.1 的库里还没有这两列）
  try {
    const columns = tableColumns('content_diagrams')
    if (columns.length > 0 && !columns.includes('kind')) {
      database.exec("ALTER TABLE content_diagrams ADD COLUMN kind TEXT NOT NULL DEFAULT 'html'")
      result.addedDiagramKind = true
    }
    if (columns.length > 0 && !columns.includes('sort_order')) {
      database.exec('ALTER TABLE content_diagrams ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0')
      result.addedDiagramKind = true
    }
  } catch (error) {
    console.error('[migrate] 补 content_diagrams.kind 列失败', error)
  }

  // 1b-2) devices 的内容版本上报列（1.1 的库里还没有）
  try {
    const columns = tableColumns('devices')
    if (columns.length > 0 && !columns.includes('content_version')) {
      database.exec('ALTER TABLE devices ADD COLUMN content_version INTEGER NOT NULL DEFAULT 0')
      result.addedDeviceContentColumns = true
    }
    if (columns.length > 0 && !columns.includes('content_reported_at')) {
      database.exec("ALTER TABLE devices ADD COLUMN content_reported_at TEXT NOT NULL DEFAULT ''")
      result.addedDeviceContentColumns = true
    }
  } catch (error) {
    console.error('[migrate] 补 devices 内容版本列失败', error)
  }

  // 1b-3) devices 的班级 / 分组列（设备分组功能）
  try {
    const columns = tableColumns('devices')
    if (columns.length > 0 && !columns.includes('class_name')) {
      database.exec("ALTER TABLE devices ADD COLUMN class_name TEXT NOT NULL DEFAULT ''")
      result.addedDeviceGroupColumns = true
    }
    // 姓名 / 备注：与年级班级同属设备档案，后台手工填写
    if (columns.length > 0 && !columns.includes('student_name')) {
      database.exec("ALTER TABLE devices ADD COLUMN student_name TEXT NOT NULL DEFAULT ''")
      result.addedDeviceGroupColumns = true
    }
    if (columns.length > 0 && !columns.includes('remark')) {
      database.exec("ALTER TABLE devices ADD COLUMN remark TEXT NOT NULL DEFAULT ''")
      result.addedDeviceGroupColumns = true
    }
    if (columns.length > 0 && !columns.includes('group_id')) {
      database.exec('ALTER TABLE devices ADD COLUMN group_id TEXT')
      result.addedDeviceGroupColumns = true
    }
    if (columns.length > 0 && !columns.includes('group_changed_at')) {
      database.exec("ALTER TABLE devices ADD COLUMN group_changed_at TEXT NOT NULL DEFAULT ''")
      result.addedDeviceGroupColumns = true
    }
    database.exec('CREATE INDEX IF NOT EXISTS idx_devices_group ON devices(group_id)')
    database.exec('CREATE INDEX IF NOT EXISTS idx_devices_class ON devices(grade, class_name)')
  } catch (error) {
    console.error('[migrate] 补 devices 班级 / 分组列失败', error)
  }

  // 1b-4) schedule_course_entries 增加 group_id 维度（课程表按班 / 分组独立）
  // SQLite 不能就地改主键，只能重建表：老库里的课程格统一落到全局课表（group_id = ''）。
  try {
    const columns = tableColumns('schedule_course_entries')
    if (columns.length > 0 && !columns.includes('group_id')) {
      database.exec('PRAGMA foreign_keys = OFF;')
      database.exec('BEGIN')
      try {
        database.exec(`
          CREATE TABLE schedule_course_entries_v2 (
            group_id TEXT NOT NULL DEFAULT '',
            weekday INTEGER NOT NULL,
            segment_id TEXT NOT NULL,
            course_id TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            PRIMARY KEY (group_id, weekday, segment_id)
          )`)
        database.exec(`
          INSERT INTO schedule_course_entries_v2(group_id, weekday, segment_id, course_id, updated_at)
          SELECT '', weekday, segment_id, course_id, updated_at FROM schedule_course_entries`)
        database.exec('DROP TABLE schedule_course_entries')
        database.exec('ALTER TABLE schedule_course_entries_v2 RENAME TO schedule_course_entries')
        database.exec(
          'CREATE INDEX IF NOT EXISTS idx_schedule_entries_course ON schedule_course_entries(course_id)',
        )
        database.exec(
          'CREATE INDEX IF NOT EXISTS idx_schedule_entries_group ON schedule_course_entries(group_id)',
        )
        database.exec('COMMIT')
        result.rebuiltCourseEntries = true
      } catch (error) {
        database.exec('ROLLBACK')
        throw error
      } finally {
        database.exec('PRAGMA foreign_keys = ON;')
      }
    }
  } catch (error) {
    console.error('[migrate] 重建 schedule_course_entries（分组课表）失败', error)
  }

  // 1b-5) 去掉「全局课表」：课程表只按班级 / 分组存。
  //   - group_id = '' 的历史课程格（旧的全局默认课表）直接清空；
  //   - schedule_course_profiles（跟随全局 / 独立课表的模式表）不再需要，整表删除。
  try {
    const removed = database
      .prepare("DELETE FROM schedule_course_entries WHERE group_id = ''")
      .run().changes
    if (Number(removed ?? 0) > 0) result.droppedGlobalEntries = Number(removed)
    database.exec('DROP TABLE IF EXISTS schedule_course_profiles')
  } catch (error) {
    console.error('[migrate] 清理全局课表失败', error)
  }

  // 1b-6) schedule_course_entries 增加 week_parity 维度（单 / 双周轮换课表）。
  // 主键里多了这一列，同样只能重建表：老库里的课程格全部落到单周（odd），
  // 「双周没排」时服务端会自动回退到单周，所以升级后课表看起来完全不变。
  try {
    const columns = tableColumns('schedule_course_entries')
    if (columns.length > 0 && !columns.includes('week_parity')) {
      database.exec('PRAGMA foreign_keys = OFF;')
      database.exec('BEGIN')
      try {
        database.exec(`
          CREATE TABLE schedule_course_entries_v3 (
            group_id TEXT NOT NULL DEFAULT '',
            week_parity TEXT NOT NULL DEFAULT 'odd',
            weekday INTEGER NOT NULL,
            segment_id TEXT NOT NULL,
            course_id TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            PRIMARY KEY (group_id, week_parity, weekday, segment_id)
          )`)
        database.exec(`
          INSERT INTO schedule_course_entries_v3(group_id, week_parity, weekday, segment_id, course_id, updated_at)
          SELECT group_id, 'odd', weekday, segment_id, course_id, updated_at FROM schedule_course_entries`)
        database.exec('DROP TABLE schedule_course_entries')
        database.exec('ALTER TABLE schedule_course_entries_v3 RENAME TO schedule_course_entries')
        database.exec(
          'CREATE INDEX IF NOT EXISTS idx_schedule_entries_course ON schedule_course_entries(course_id)',
        )
        database.exec(
          'CREATE INDEX IF NOT EXISTS idx_schedule_entries_group ON schedule_course_entries(group_id)',
        )
        database.exec(
          'CREATE INDEX IF NOT EXISTS idx_schedule_entries_parity ON schedule_course_entries(group_id, week_parity)',
        )
        database.exec('COMMIT')
        result.rebuiltCourseEntryParity = true
      } catch (error) {
        database.exec('ROLLBACK')
        throw error
      } finally {
        database.exec('PRAGMA foreign_keys = ON;')
      }
    }
  } catch (error) {
    console.error('[migrate] 重建 schedule_course_entries（单双周课表）失败', error)
  }

  // 1c) 移除 devices.school：后台只服务本校，不再区分学校
  try {
    if (tableColumns('devices').includes('school')) {
      database.exec('ALTER TABLE devices DROP COLUMN school')
      result.droppedSchoolColumn = true
    }
  } catch (error) {
    // 旧版 SQLite 不支持 DROP COLUMN 时保留物理列即可，代码已不再读写它
    console.error('[migrate] 移除 devices.school 列失败（保留列，不影响使用）', error)
  }

  // 1d) 移除内置「运营专员」角色：把存量 operator 账号迁移到等价的自定义角色
  try {
    const operatorCount = (
      database.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'operator'").get() as {
        n: number
      }
    ).n
    if (Number(operatorCount) > 0) {
      const legacyPermissions = normalizePermissions([
        'dashboard.view',
        'telemetry.view',
        'telemetry.manage',
        'device.control',
        'config.view',
        'config.edit',
        'content.view',
        'feedback.view',
        'feedback.reply',
        'feedback.manage',
        'users.view',
      ])
      let role = database
        .prepare("SELECT id FROM roles WHERE name = '内容运营'")
        .get() as { id: string } | undefined
      if (!role) {
        const id = `role_${Math.random().toString(16).slice(2, 10)}`
        const at = new Date().toISOString()
        database
          .prepare(
            `INSERT INTO roles(id, name, description, tone, permissions, builtin, created_at, updated_at)
             VALUES(?,?,?,?,?,0,?,?)`,
          )
          .run(
            id,
            '内容运营',
            '处理反馈与配置草稿的内容运营角色（由已移除的内置「运营专员」迁移而来）',
            'green',
            JSON.stringify(legacyPermissions),
            at,
            at,
          )
        role = { id }
      }
      const changed = database
        .prepare("UPDATE users SET role = ? WHERE role = 'operator'")
        .run(role.id).changes
      result.migratedOperatorUsers = Number(changed ?? 0)
    }
  } catch (error) {
    console.error('[migrate] 迁移运营专员账号失败', error)
  }

  // 2) 归一化已发布修订
  try {
    const rows = database
      .prepare('SELECT id, json FROM config_revisions ORDER BY id')
      .all() as Array<{ id: number; json: string }>
    const update = database.prepare('UPDATE config_revisions SET json = ? WHERE id = ?')
    for (const row of rows) {
      const normalized = normalizeConfigJson(row.json)
      if (normalized === null) {
        result.skipped += 1
        continue
      }
      if (normalized !== row.json) {
        update.run(normalized, row.id)
        result.revisionsNormalized += 1
      }
    }
  } catch (error) {
    console.error('[migrate] 归一化 config_revisions 失败', error)
  }

  // 3) 归一化配置草稿
  try {
    const row = database.prepare('SELECT draft_json FROM config_state WHERE id = 1').get() as
      | { draft_json: string }
      | undefined
    if (row) {
      const normalized = normalizeConfigJson(row.draft_json)
      if (normalized === null) {
        result.skipped += 1
      } else if (normalized !== row.draft_json) {
        database.prepare('UPDATE config_state SET draft_json = ? WHERE id = 1').run(normalized)
        result.draftNormalized = true
      }
    }
  } catch (error) {
    console.error('[migrate] 归一化 config_state.draft_json 失败', error)
  }

  // 4) 补建索引：索引会引用上面刚补上的列 / 刚重建的表（例如
  //    schedule_course_entries.group_id），必须放在所有结构迁移之后。
  try {
    ensureSchemaIndexes()
  } catch (error) {
    console.error('[migrate] 补建索引失败（不影响启动，只影响查询性能）', error)
  }

  return result
}
