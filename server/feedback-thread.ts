/**
 * 反馈对话的共用判定。
 *
 * 后台（`/api/feedback`）与客户端（`/v1/feedback`）都要回答同一个问题：
 * 「这条对话现在轮到谁说话」——它同时决定客户端「补充说明」能不能发，
 * 以及控制台要不要提示「已回复，等待学生补充」。
 *
 * 被合并的反馈也按同一条时间线算：进度与公开回复都以目标反馈为准，
 * 两边的发言合起来看最后一条是谁说的。
 */
import { db } from './db.js'

interface LastPublic {
  authorType: string
  createdAt: string
}

/** 公开对话（不含内部备注）的最后一条。系统流转记录只是旁白，不参与「轮到谁」。 */
export function lastPublicMessage(feedbackId: string): LastPublic | null {
  const row = db()
    .prepare(
      `SELECT author_type, created_at FROM feedback_messages
       WHERE feedback_id = ? AND internal = 0 AND author_type IN ('user','staff')
       ORDER BY created_at DESC, id DESC LIMIT 1`,
    )
    .get(feedbackId) as { author_type: string; created_at: string } | undefined
  return row
    ? { authorType: String(row.author_type), createdAt: String(row.created_at) }
    : null
}

/**
 * 学生现在能不能补充说明。
 *
 * 「补充说明」是管理员回复后的追问窗口，不是随便再发一条：
 * 管理员（staff）公开回复后放开，学生补充完就收口，要等下一次回复才能继续。
 * 系统流转记录不算发言，内部备注对学生不可见也不算。
 */
export function canUserSupplement(feedbackId: string, mergedInto?: string | null): boolean {
  let lastAuthor: string | null = null
  let lastAt = ''

  const own = lastPublicMessage(feedbackId)
  if (own) {
    lastAuthor = own.authorType
    lastAt = own.createdAt
  }

  if (mergedInto) {
    const target = lastPublicMessage(String(mergedInto))
    if (target && (!lastAt || target.createdAt > lastAt)) {
      lastAuthor = target.authorType
    }
  }

  return lastAuthor === 'staff'
}

/** 沿合并链找到最终目标，顺手挡掉环形链接。 */
export function resolveMergeRoot(id: string): string {
  let current = id
  for (let depth = 0; depth < 8; depth += 1) {
    const row = db()
      .prepare('SELECT merged_into FROM feedback WHERE id = ?')
      .get(current) as { merged_into: string | null } | undefined
    if (!row) return current
    const next = row.merged_into ? String(row.merged_into) : ''
    if (!next || next === current) return current
    current = next
  }
  return current
}
