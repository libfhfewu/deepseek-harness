import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { scoreCodeRepair } from '../scorer.ts'

interface CodeRepairItem {
  id: string
  split: 'train' | 'hidden_val'
  buggyCode: string
  goldCode: string
  testCode: string
}

const datasetPath = join(import.meta.dirname, '..', 'dataset.json')
const dataset = JSON.parse(readFileSync(datasetPath, 'utf8')) as {
  train: CodeRepairItem[]
  hidden_val: CodeRepairItem[]
}

test('code-repair 基准集中所有缺陷代码必须失败、所有标准修复代码必须通过 pass@1', async () => {
  const all = [...dataset.train, ...dataset.hidden_val]
  assert.ok(dataset.train.length >= 6)
  assert.ok(dataset.hidden_val.length >= 4)

  for (const item of all) {
    const buggy = await scoreCodeRepair(item.buggyCode, item.testCode)
    assert.equal(buggy.passed, false, `${item.id} 缺陷代码不应通过`)

    const gold = await scoreCodeRepair(`\`\`\`js\n${item.goldCode}\n\`\`\``, item.testCode)
    assert.equal(gold.passed, true, `${item.id} 标准修复未通过: ${gold.reason}`)
  }
})
