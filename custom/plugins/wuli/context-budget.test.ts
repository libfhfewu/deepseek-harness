import assert from 'node:assert/strict'
import test from 'node:test'
import { DEFAULT_CONTEXT_BUDGETS, estimateTokens, fitSegmentsToBudget, trimContextText } from './context-budget.ts'

test('fitSegmentsToBudget 执行重复父块去重、预算封顶与自然标点截断', () => {
  assert.equal(DEFAULT_CONTEXT_BUDGETS.kbMaxTokens, 2500)
  assert.equal(DEFAULT_CONTEXT_BUDGETS.memoryMaxTokens, 600)
  assert.equal(estimateTokens(''), 0)

  const longParagraph = '这是一段很长的知识库正文内容。'.repeat(20)
  const result = fitSegmentsToBudget(
    [
      { id: 's1', header: '[原文 1] 标题 A', text: longParagraph },
      // 归一化内容完全一致，模拟 Small-to-Big 多子块命中同一父块
      { id: 's2', header: '[原文 2] 标题 A', text: `  ${longParagraph}  ` },
      { id: 's3', header: '[原文 3] 标题 B', text: '另一段完全不同的补充说明。'.repeat(18) },
      { id: 's4', header: '[原文 4] 标题 C', text: '超预算后应被丢弃的内容。'.repeat(12) },
    ],
    460,
    { minPartialTokens: 60 },
  )

  assert.equal(result.dedupedCount, 1, '重复父块应只保留一份')
  assert.ok(result.usedTokens <= 460, `实际占用 ${result.usedTokens} 不应超过预算 460`)
  assert.ok(result.savedTokens > 0)
  assert.ok(result.droppedCount >= 1 || result.truncatedCount >= 1)
  assert.ok(result.kept.length >= 1)
})

test('trimContextText 去重并按行裁剪至 Token 上限', () => {
  const input = [
    '长期有效记忆：',
    '- 始终使用简体中文回复。',
    '- 始终使用简体中文回复。',
    '- 代码注释保持简洁专业。',
    ...Array.from({ length: 20 }, (_, i) => `- 额外规则条目 ${i + 1}：保持模块化与清晰边界。`),
  ].join('\n')

  const trimmed = trimContextText(input, 120)
  assert.ok(trimmed.usedTokens <= 120)
  assert.ok(trimmed.savedTokens > 0)
  assert.equal(trimmed.text.split('始终使用简体中文回复').length - 1, 1, '重复记忆行应去重')
})
