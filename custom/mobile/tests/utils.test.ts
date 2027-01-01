import assert from 'node:assert/strict'
import test from 'node:test'
import {
  exportMemoriesToMarkdown,
  exportTimelineToMarkdown,
  formatDateDivider,
  mergeChatTimeline,
  messageSourceLabel,
  replyStyleLabel,
} from '../src/utils/chat.ts'
import { extractTemplateVars, fillTemplateVars, looksLikeDiff, parseDiffLines } from '../src/utils/diff.ts'
import { parseInline, parseMarkdown, stripMarkdown } from '../src/utils/markdown.ts'

test('markdown 解析：标题、列表、引用、代码块与流式未闭合围栏容错', () => {
  const sample = [
    '# 主标题',
    '',
    '这是 **加粗** 和 `inline` 以及 [官网](https://example.com)',
    '',
    '> 第一行引用',
    '> 第二行引用',
    '',
    '- 列表一',
    '- 列表二',
    '',
    '1. 有序一',
    '2. 有序二',
    '',
    '---',
    '',
    '```ts',
    'const x = 1',
  ].join('\n')

  const blocks = parseMarkdown(sample)
  assert.equal(blocks[0].type, 'heading')
  if (blocks[0].type === 'heading') assert.equal(blocks[0].level, 1)
  assert.equal(blocks[1].type, 'paragraph')
  assert.equal(blocks[2].type, 'quote')
  assert.equal(blocks[3].type, 'list')
  if (blocks[3].type === 'list') {
    assert.equal(blocks[3].ordered, false)
    assert.equal(blocks[3].items.length, 2)
  }
  assert.equal(blocks[4].type, 'list')
  if (blocks[4].type === 'list') {
    assert.equal(blocks[4].ordered, true)
    assert.equal(blocks[4].items[1].index, 2)
  }
  assert.equal(blocks[5].type, 'hr')
  assert.equal(blocks[6].type, 'code')
  if (blocks[6].type === 'code') {
    assert.equal(blocks[6].lang, 'ts')
    assert.equal(blocks[6].code, 'const x = 1')
  }

  const inlines = parseInline('**粗体** *斜体* `code` [链接](https://a.com)')
  assert.ok(inlines.some((s) => s.kind === 'bold' && s.text === '粗体'))
  assert.ok(inlines.some((s) => s.kind === 'italic' && s.text === '斜体'))
  assert.ok(inlines.some((s) => s.kind === 'code' && s.text === 'code'))
  assert.ok(inlines.some((s) => s.kind === 'link' && s.url === 'https://a.com'))

  assert.equal(stripMarkdown('## 标题\n**你好** [链接](https://x.com)'), '标题\n你好 链接')
})

test('chat 时间轴：按 externalId 精确去重、保留离线 mobile 消息并生成日期分隔', () => {
  const base = new Date(2026, 11, 30, 12, 0, 0).getTime()
  const yesterday = base - 24 * 3_600_000

  const merged = mergeChatTimeline(
    [{ taskId: 'tsk-1', createdAt: base - 2000 }],
    [
      { id: 1, source: 'mobile', role: 'user', content: '离线消息', createdAt: yesterday },
      { id: 2, source: 'mobile', role: 'user', content: '重复Prompt', externalId: 'tsk-1:prompt', createdAt: base - 1900 },
      { id: 3, source: 'task', role: 'assistant', content: '重复Result', externalId: 'tsk-1:result', createdAt: base - 1800 },
      { id: 4, source: 'web', role: 'user', content: '网页端消息', createdAt: base - 1000 },
    ],
    base,
  )

  assert.equal(merged.length, 3)
  assert.equal(merged[0].kind, 'web_msg')
  assert.equal(merged[0].dateLabel, '昨天')
  assert.equal(merged[0].showDate, true)

  assert.equal(merged[1].kind, 'task')
  assert.equal(merged[1].dateLabel, '今天')
  assert.equal(merged[1].showDate, true)

  assert.equal(merged[2].kind, 'web_msg')
  assert.equal(merged[2].showDate, false)

  assert.equal(formatDateDivider(base, base), '今天')
  assert.equal(messageSourceLabel('desktop'), '桌面端')
  assert.equal(replyStyleLabel('reasoning'), '推理')
})

test('diff 解析与模板变量提取/替换', () => {
  const diffText = '@@ -1,2 +1,2 @@\n-old\n+new\n ctx'
  assert.equal(looksLikeDiff(diffText), true)
  assert.equal(looksLikeDiff('普通文本'), false)
  const lines = parseDiffLines(diffText)
  assert.deepEqual(lines.map((l) => l.kind), ['hdr', 'del', 'add', 'ctx'])

  const tpl = '围绕 {主题} 为 {受众} 写一段介绍，再次强调 {主题}'
  assert.deepEqual(extractTemplateVars(tpl), ['主题', '受众'])
  assert.equal(
    fillTemplateVars(tpl, { 主题: 'AI 工作台' }),
    '围绕 AI 工作台 为 {受众} 写一段介绍，再次强调 AI 工作台',
  )
})

test('导出对话与长期记忆为 Markdown', () => {
  const md = exportTimelineToMarkdown('周报讨论', [
    { kind: 'task', task: { prompt: '整理本周进度', resultText: '已完成 3 项' } },
    { kind: 'web_msg', msg: { role: 'user', source: 'web', content: '补充下周计划' } },
  ])
  assert.match(md, /^# 周报讨论/)
  assert.match(md, /整理本周进度/)
  assert.match(md, /已完成 3 项/)
  assert.match(md, /我（网页端）/)

  const memMd = exportMemoriesToMarkdown([
    { title: '输出偏好', category: 'style', text: '结论先行' },
  ])
  assert.match(memMd, /## 输出偏好（style）/)
  assert.match(memMd, /结论先行/)
  assert.match(exportMemoriesToMarkdown([]), /暂无记录/)
})
