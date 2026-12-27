import { join } from 'node:path'
import { saveMarkdownToKb } from '../../wuli/kb-writer.ts'
import { buildWorkbenchOverview } from './overview.ts'

/** 每日个人简报产物。 */
export interface DailyBriefing {
  readonly date: string
  readonly title: string
  readonly markdown: string
}

/** 根据当日工作台聚合指标与 7 天调用账本生成干净的 Markdown 个人简报。 */
export function buildDailyBriefing(
  dataRoot: string,
  options: { backupDir?: string; now?: number } = {},
): DailyBriefing {
  const now = options.now ?? Date.now()
  const d = new Date(now)
  const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  const ov = buildWorkbenchOverview(dataRoot, { backupDir: options.backupDir, skipFfmpegProbe: true })
  const c = ov.counts
  const t = ov.ledger.totals
  const rate = t.calls > 0 ? `${Math.round((t.succeeded / t.calls) * 100)}%` : '—'

  const lines: string[] = [
    `# WuLi 工作台简报 · ${date}`,
    '',
    '## 一、核心资产与状态',
    `- 知识库：${c.kbCollections} 个集合 / ${c.kbDocuments} 篇文档`,
    `- 统一素材库：${c.assets} 份素材（总占用约 ${(ov.health.storage.totalBytes / 1024 / 1024).toFixed(2)} MB）`,
    `- 视频画布：${c.canvasProjects} 个项目 · ${c.globalSubjects} 个跨项目角色 · ${c.canvasFailed} 个失败节点`,
    `- 记忆与评测：${c.activeFacts} 条有效规则 · ${c.reflections} 条反思教训 · 当前生效版本 ${ov.activeRsiVersion || '未建立'}`,
    '',
    '## 二、调用账本与降本统计',
    `- 近 7 天模型调用：${t.calls} 次（成功率 ${rate}，平均延迟 ${t.avgLatencyMs}ms，熔断降级 ${t.fallbackCount} 次）`,
    `- 累计省 Token：压缩 ${ov.tokenStats.compressedChars} 字符（约 ${ov.tokenStats.savedPromptTokens} tokens），语义缓存命中 ${ov.tokenStats.llmCacheHits} 次，生成缓存命中 ${ov.tokenStats.genCacheHits} 次`,
    '',
    '## 三、待关注事项',
    ...(ov.attentionItems.length
      ? ov.attentionItems.map((item) => `- **${item.title}**：${item.detail}`)
      : ['- 一切运行平稳，无待处理异常。']),
  ]
  if (ov.failedTasks.length > 0) {
    lines.push('', '## 四、最近失败任务')
    for (const task of ov.failedTasks.slice(0, 5)) {
      lines.push(`- [${task.kind}] ${task.title}：${task.error || '未知原因'}`)
    }
  }
  return {
    date,
    title: `每日简报 · ${date}`,
    markdown: lines.join('\n'),
  }
}

/** 将当日个人简报归档到知识库「每日简报」集合（同日重复保存自动覆盖更新）。 */
export function saveDailyBriefingToKb(
  dataRoot: string,
  options: { backupDir?: string; now?: number } = {},
): DailyBriefing & { docId: string; replaced: boolean } {
  const briefing = buildDailyBriefing(dataRoot, options)
  const saved = saveMarkdownToKb(join(dataRoot, 'kb', 'kb.sqlite'), {
    collectionName: '每日简报',
    sourcePath: `workbench://briefing/${briefing.date}`,
    title: briefing.title,
    markdown: briefing.markdown,
  })
  return { ...briefing, docId: saved.docId, replaced: saved.replaced }
}
