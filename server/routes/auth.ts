import type { FastifyInstance } from 'fastify'
import {
  SESSION_COOKIE,
  clearLoginFailures,
  clearSessionCookie,
  createSession,
  currentUser,
  destroySession,
  generatePassword,
  hashPassword,
  isValidPassword,
  loginRateLimited,
  publicUser,
  recordLoginFailure,
  requireUser,
  setSessionCookie,
  verifyPassword,
  type UserRow,
} from '../auth.js'
import { db, getSetting, getSettings, nowIso } from '../db.js'
import { IS_PRODUCTION } from '../env.js'
import { audit, clampText, clientIp, fail } from '../http.js'

const USERNAME_PATTERN = /^[a-z0-9][a-z0-9._-]{2,23}$/

interface ReadState {
  activitySeenAt: string
  feedbackSeenAt: string
}

/** 首次访问时以「当前时刻」作为已读基线，历史动态不算未读。 */
function notificationReadState(userId: string): ReadState {
  const row = db()
    .prepare('SELECT activity_seen_at, feedback_seen_at FROM notification_reads WHERE user_id = ?')
    .get(userId) as { activity_seen_at: string; feedback_seen_at: string } | undefined
  if (row) {
    return { activitySeenAt: row.activity_seen_at, feedbackSeenAt: row.feedback_seen_at }
  }
  const at = nowIso()
  db()
    .prepare(
      `INSERT INTO notification_reads(user_id, activity_seen_at, feedback_seen_at) VALUES(?,?,?)
       ON CONFLICT(user_id) DO NOTHING`,
    )
    .run(userId, at, at)
  return { activitySeenAt: at, feedbackSeenAt: at }
}

function unreadCounts(
  read: ReadState,
  userId: string,
): { activity: number; feedback: number; total: number } {
  // 自己刚做的操作不必提醒自己；系统动作与其他人动作才算未读动态
  const activity = Number(
    (
      db()
        .prepare('SELECT COUNT(*) AS n FROM audit_logs WHERE created_at > ? AND (actor_id IS NULL OR actor_id != ?)')
        .get(read.activitySeenAt, userId) as { n: number }
    ).n,
  )
  const feedback = Number(
    (
      db()
        // 新反馈算未读；学生后来补的「补充说明」也算——它是在等你回复，不该被红点漏掉。
        // 提交时那条原始描述和 feedback.created_at 同一时间戳，用 strict > 把它排除掉。
        .prepare(
          `SELECT COUNT(*) AS n FROM feedback f
           WHERE f.created_at > ?
              OR EXISTS (SELECT 1 FROM feedback_messages m
                         WHERE m.feedback_id = f.id AND m.author_type = 'user' AND m.internal = 0
                           AND m.created_at > ? AND m.created_at > f.created_at)`,
        )
        .get(read.feedbackSeenAt, read.feedbackSeenAt) as { n: number }
    ).n,
  )
  return { activity, feedback, total: activity + feedback }
}

export async function authRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/public/meta', async () => {
    const settings = getSettings()
    const counts = {
      devices: (db().prepare('SELECT COUNT(*) AS n FROM devices').get() as { n: number }).n,
      feedback: (db().prepare('SELECT COUNT(*) AS n FROM feedback').get() as { n: number }).n,
      events: (db().prepare('SELECT COUNT(*) AS n FROM events').get() as { n: number }).n,
    }
    // 生产模式恒不返回演示账号，demoSeededAt 也不会被写入
    const demo = !IS_PRODUCTION && Boolean(settings.demo_seeded_at)
    return {
      workspaceName: settings.workspace_name ?? '学科工具箱',
      orgName: settings.org_name ?? '',
      version: '1.1.0',
      counts,
      production: IS_PRODUCTION,
      demoMode: demo,
      demoAccount: demo ? { username: 'admin', password: 'STB-admin-2026' } : null,
      serverTime: nowIso(),
    }
  })

  app.post('/api/auth/login', async (request, reply) => {
    const body = (request.body ?? {}) as { username?: string; password?: string }
    const username = clampText(body.username, 64).toLowerCase()
    const password = typeof body.password === 'string' ? body.password : ''
    if (!username || !password) fail(400, 'invalid_credentials', '请输入用户名和密码')

    const rateKey = `${username}|${clientIp(request)}`
    if (loginRateLimited(rateKey)) {
      fail(429, 'too_many_attempts', '尝试次数过多，请 5 分钟后再试')
    }

    const row = db().prepare('SELECT * FROM users WHERE username = ?').get(username) as
      | UserRow
      | undefined
    if (!row || !verifyPassword(password, row.password_hash)) {
      recordLoginFailure(rateKey)
      fail(401, 'invalid_credentials', '用户名或密码不正确')
    }
    if (row.status !== 'active') {
      fail(403, 'account_disabled', '该账号已被停用，请联系管理员')
    }

    clearLoginFailures(rateKey)
    const { token } = createSession(
      row.id,
      clientIp(request),
      String(request.headers['user-agent'] ?? '').slice(0, 200),
    )
    setSessionCookie(reply, token)
    db().prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(nowIso(), row.id)

    const actor = { ...publicUser(row), lastLoginAt: nowIso() }
    audit(request, actor, 'auth.login', 'session', null, null, '登录控制台')

    return { user: actor }
  })

  app.post('/api/auth/logout', async (request, reply) => {
    const token = (request.cookies as Record<string, string | undefined>)[SESSION_COOKIE]
    const user = currentUser(request)
    destroySession(token)
    clearSessionCookie(reply)
    if (user) audit(request, user, 'auth.logout', 'session', null, null, '退出登录')
    return { ok: true }
  })

  app.get('/api/me', async (request) => {
    // 未登录时返回 200 + null，避免首次打开控制台在浏览器控制台留下 401。
    return { user: currentUser(request) }
  })

  app.patch('/api/me', async (request) => {
    const user = requireUser(request)
    const body = (request.body ?? {}) as { displayName?: string; email?: string; avatarColor?: string }
    const displayName = clampText(body.displayName, 32) || user.displayName
    const email = clampText(body.email, 120)
    const avatarColor = /^#[0-9a-fA-F]{6}$/.test(String(body.avatarColor))
      ? String(body.avatarColor)
      : user.avatarColor

    db()
      .prepare('UPDATE users SET display_name = ?, email = ?, avatar_color = ? WHERE id = ?')
      .run(displayName, email, avatarColor, user.id)
    audit(request, user, 'user.update', 'user', user.id, displayName, '更新了个人资料')
    const updated = db().prepare('SELECT * FROM users WHERE id = ?').get(user.id) as unknown as UserRow
    return { user: publicUser(updated) }
  })

  app.post('/api/me/password', async (request) => {
    const user = requireUser(request)
    const body = (request.body ?? {}) as {
      currentPassword?: string
      newPassword?: string
    }
    const row = db().prepare('SELECT * FROM users WHERE id = ?').get(user.id) as unknown as UserRow
    if (!verifyPassword(String(body.currentPassword ?? ''), row.password_hash)) {
      fail(400, 'wrong_password', '当前密码不正确')
    }
    if (!isValidPassword(String(body.newPassword ?? ''))) {
      fail(400, 'weak_password', '新密码至少 8 位')
    }
    db()
      .prepare('UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?')
      .run(hashPassword(String(body.newPassword)), user.id)
    audit(request, user, 'user.password', 'user', user.id, user.displayName, '修改了自己的登录密码')
    return { ok: true }
  })

  app.get('/api/notifications', async (request) => {
    const user = requireUser(request)
    const read = notificationReadState(user.id)
    const activity = db()
      .prepare(
        `SELECT id, actor_name, action, target_type, target_label, detail, created_at
         FROM audit_logs ORDER BY created_at DESC LIMIT 12`,
      )
      .all() as Array<Record<string, unknown>>
    const pending = (
      db().prepare("SELECT COUNT(*) AS n FROM feedback WHERE status = 'pending'").get() as {
        n: number
      }
    ).n
    const urgent = (
      db()
        .prepare("SELECT COUNT(*) AS n FROM feedback WHERE priority = 'urgent' AND status IN ('pending','in_progress')")
        .get() as { n: number }
    ).n
    const errors = (
      db().prepare('SELECT COUNT(*) AS n FROM errors WHERE resolved = 0').get() as { n: number }
    ).n
    const unread = unreadCounts(read, user.id)
    return {
      activity: activity.map((row) => ({
        id: Number(row.id),
        actorName: row.actor_name as string,
        action: row.action as string,
        targetType: (row.target_type as string) ?? null,
        targetLabel: (row.target_label as string) ?? null,
        detail: (row.detail as string) ?? '',
        createdAt: row.created_at as string,
      })),
      badges: { pending, urgent, errors },
      unread,
      readAt: read,
      lastSeenAt: getSetting('last_publish_at'),
    }
  })

  // 打开通知面板 / 进入反馈收件箱时由前端调用，红点立即消失（不必刷新页面）。
  app.post('/api/notifications/read', async (request) => {
    const user = requireUser(request)
    const body = (request.body ?? {}) as { scope?: string }
    const scope = body.scope === 'activity' || body.scope === 'feedback' ? body.scope : 'all'
    const at = nowIso()
    const read = notificationReadState(user.id)
    const next = {
      activity_seen_at: scope === 'feedback' ? read.activitySeenAt : at,
      feedback_seen_at: scope === 'activity' ? read.feedbackSeenAt : at,
    }
    db()
      .prepare(
        `UPDATE notification_reads SET activity_seen_at = ?, feedback_seen_at = ? WHERE user_id = ?`,
      )
      .run(next.activity_seen_at, next.feedback_seen_at, user.id)
    return {
      ok: true,
      unread: unreadCounts(
        {
          activitySeenAt: next.activity_seen_at,
          feedbackSeenAt: next.feedback_seen_at,
        },
        user.id,
      ),
    }
  })

  // 个人侧不需要独立的登录接口，这里仅为表单校验提供用户名规则
  void USERNAME_PATTERN
  void generatePassword
}
