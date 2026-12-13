/**
 * 结构化内容数据集的草稿存储（古诗词、公式大全共用）。
 *
 * 表 `content_dataset_drafts` 一行代表一个数据集：
 * - `baseline_json`：上次导入 / 上次发布时的完整 JSON，用来算差异、回滚草稿；
 * - `draft_json`：编辑中的完整 JSON；
 * - `baseline_version`：基线对应的内容版本号（0 = 只导入过、还没从编辑器发布过）。
 *
 * 这里只放「怎么存」，解析 / 校验 / 差异 / 序列化留在各自的 domain 里，
 * 因为两类数据的结构、校验规则与页面形态完全不同。
 */
import { db } from './db.js'

export interface DatasetRow {
  dataset: string
  path: string
  baseline_json: string
  baseline_at: string
  baseline_by: string
  baseline_version: number
  draft_json: string
  draft_at: string
  draft_by: string
}

export function readDatasetRow(dataset: string): DatasetRow | null {
  const row = db()
    .prepare(
      `SELECT dataset, path, baseline_json, baseline_at, baseline_by, baseline_version,
              draft_json, draft_at, draft_by
         FROM content_dataset_drafts WHERE dataset = ?`,
    )
    .get(dataset) as DatasetRow | undefined
  return row ?? null
}

export interface DatasetRowInput {
  dataset: string
  path: string
  baselineJson: string
  baselineAt: string
  baselineBy: string
  baselineVersion: number
  draftJson: string
  draftAt: string
  draftBy: string
}

/** 整行写入（不存在就插入）。导入与发布都用它把基线 + 草稿一次落库。 */
export function writeDatasetRow(row: DatasetRowInput): void {
  db()
    .prepare(
      `INSERT INTO content_dataset_drafts(
         dataset, path, baseline_json, baseline_at, baseline_by, baseline_version,
         draft_json, draft_at, draft_by)
       VALUES(?,?,?,?,?,?,?,?,?)
       ON CONFLICT(dataset) DO UPDATE SET
         path = excluded.path,
         baseline_json = excluded.baseline_json,
         baseline_at = excluded.baseline_at,
         baseline_by = excluded.baseline_by,
         baseline_version = excluded.baseline_version,
         draft_json = excluded.draft_json,
         draft_at = excluded.draft_at,
         draft_by = excluded.draft_by`,
    )
    .run(
      row.dataset,
      row.path,
      row.baselineJson,
      row.baselineAt,
      row.baselineBy,
      row.baselineVersion,
      row.draftJson,
      row.draftAt,
      row.draftBy,
    )
}

/** 只更新草稿（自动保存）。 */
export function updateDatasetDraft(
  dataset: string,
  draftJson: string,
  at: string,
  by: string,
): void {
  db()
    .prepare(
      'UPDATE content_dataset_drafts SET draft_json = ?, draft_at = ?, draft_by = ? WHERE dataset = ?',
    )
    .run(draftJson, at, by, dataset)
}

/** 丢弃改动：草稿抄回基线。 */
export function resetDatasetDraft(dataset: string, at: string, by: string): void {
  db()
    .prepare(
      'UPDATE content_dataset_drafts SET draft_json = baseline_json, draft_at = ?, draft_by = ? WHERE dataset = ?',
    )
    .run(at, by, dataset)
}