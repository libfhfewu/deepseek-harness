/** 移动端统一中文标签映射、时间格式化与常用交互辅助工具。 */

import type { MobileArtifact, RelayTaskKind } from '../api/relay'

/** 将任务类型枚举转换为面向用户的中文标签。 */
export function kindLabel(kind: string): string {
  const map: Record<string, string> = {
    agent: '智能助理',
    kb_search: '知识检索',
    kb_upload: '资料入库',
    canvas_create: '视频分镜',
    canvas_render: '成片导出',
    image_gen: 'AI 绘图',
    video_gen: 'AI 视频',
    speech: '语音合成',
    briefing: '每日简报',
  }
  return map[kind] || '其他任务'
}

/** 获取任务类型的简短模式说明。 */
export function kindDesc(kind: RelayTaskKind): string {
  const map: Record<RelayTaskKind, string> = {
    agent: '综合问答、分析总结与远程协同执行',
    kb_search: '在电脑端知识库中检索文档与原文片段',
    kb_upload: '将手机上传的文件同步入库到电脑知识库',
    canvas_create: '生成视频分镜、脚本与创意结构',
    canvas_render: '渲染导出最终媒体成片',
    image_gen: '根据文字描述或参考图生成配图与封面',
    video_gen: '根据文字或首帧参考图生成 AI 短视频成片',
    speech: '将文本合成为自然流畅的语音',
    briefing: '汇总近期的任务进展、对话与待确认事项',
  }
  return map[kind] || ''
}

/** 将任务状态枚举转换为中文标签。 */
export function statusLabel(status: string): string {
  const map: Record<string, string> = {
    queued: '排队中',
    dispatched: '已领取',
    running: '执行中',
    waiting_approval: '待确认',
    succeeded: '已完成',
    failed: '已失败',
    canceled: '已取消',
  }
  return map[status] || status
}

/** 获取任务状态对应的语义色调类名。 */
export function statusTone(status: string): 'ok' | 'bad' | 'warn' | 'neutral' {
  if (status === 'succeeded') return 'ok'
  if (status === 'failed' || status === 'canceled') return 'bad'
  if (status === 'waiting_approval') return 'warn'
  return 'neutral'
}

/** 判断任务是否仍处于活跃执行阶段。 */
export function isActiveStatus(status: string): boolean {
  return (
    status === 'queued' ||
    status === 'dispatched' ||
    status === 'running' ||
    status === 'waiting_approval'
  )
}

/** 将产物类型转换为中文标签。 */
export function artifactKindLabel(kind: MobileArtifact['kind'] | string): string {
  const map: Record<string, string> = {
    document: '文档',
    video: '视频',
    audio: '音频',
    image: '图片',
  }
  return map[kind] || '文件'
}

/** 将时间戳格式化为易读的相对时间。 */
export function formatRelativeTime(ts?: number): string {
  if (!ts || !Number.isFinite(ts)) return ''
  const diff = Date.now() - ts
  if (diff < 60_000) return '刚刚'
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`
  const d = new Date(ts)
  const month = d.getMonth() + 1
  const day = d.getDate()
  const hour = String(d.getHours()).padStart(2, '0')
  const minute = String(d.getMinutes()).padStart(2, '0')
  return `${month}月${day}日 ${hour}:${minute}`
}

/** 将时间戳格式化为精确的时分秒（用于日志时间轴）。 */
export function formatClockTime(ts?: number): string {
  if (!ts || !Number.isFinite(ts)) return ''
  const d = new Date(ts)
  const hour = String(d.getHours()).padStart(2, '0')
  const minute = String(d.getMinutes()).padStart(2, '0')
  const second = String(d.getSeconds()).padStart(2, '0')
  return `${hour}:${minute}:${second}`
}

/** 获取执行事件类型的语义色调。 */
export function eventTone(type: string): 'ok' | 'bad' | 'warn' | 'accent' | 'neutral' {
  if (type === 'artifact') return 'ok'
  if (type === 'error') return 'bad'
  if (type === 'approval_request' || type === 'approval_response') return 'warn'
  if (type === 'progress') return 'accent'
  return 'neutral'
}

/** 统一剪贴板复制并给出友好提示。 */
export function copyTextWithToast(text: string, label = '已复制'): void {
  if (!text) {
    uni.showToast({ title: '内容为空', icon: 'none' })
    return
  }
  uni.setClipboardData({
    data: text,
    success: () => uni.showToast({ title: label, icon: 'success' }),
    fail: () => uni.showToast({ title: '复制失败', icon: 'none' }),
  })
}
