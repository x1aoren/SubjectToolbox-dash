/**
 * 未读状态广播：打开通知面板 / 反馈收件箱后，侧栏徽标立即刷新，不必整页刷新。
 */
export const NOTIFICATIONS_CHANGED = 'stb:notifications-changed'

export function notifyUnreadChanged(): void {
  window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED))
}
