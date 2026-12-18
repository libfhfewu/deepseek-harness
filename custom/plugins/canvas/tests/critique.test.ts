import assert from 'node:assert/strict'
import test from 'node:test'
import { parseCritique } from '../src/critique.ts'

test('解析带围栏的评审结果，分数收敛到 1–10', () => {
  const body = JSON.stringify({
    score: 14,
    summary: '画面信息完整。',
    strengths: ['光线具体', '  ', '主体明确'],
    issues: ['缺少动作'],
    suggestion: '雨夜街头，女孩抱起发光的猫',
  })
  const result = parseCritique('```json\n' + body + '\n```')
  assert.equal(result.score, 10)
  assert.equal(result.summary, '画面信息完整。')
  assert.deepEqual(result.strengths, ['光线具体', '主体明确'])
  assert.deepEqual(result.issues, ['缺少动作'])
  assert.equal(result.suggestion, '雨夜街头，女孩抱起发光的猫')
})

test('缺字段时给出保底值，非数组字段按空处理', () => {
  const result = parseCritique('{"score":"5"}')
  assert.equal(result.score, 5)
  assert.equal(result.summary, '没有给出结论')
  assert.deepEqual(result.strengths, [])
  assert.deepEqual(result.issues, [])
  assert.equal(result.suggestion, '')
})

test('没有 JSON 时给出可读错误', () => {
  assert.throws(() => parseCritique('这个镜头还行'), /没有返回评审 JSON/)
})
