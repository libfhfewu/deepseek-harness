import assert from 'node:assert/strict'
import test from 'node:test'
import { parsePlan } from '../src/plan.ts'

test('从带围栏的输出里取出镜头，视频时长收敛到 6 或 10', () => {
  const body = JSON.stringify({
    title: '雨夜',
    shots: [
      { type: 'image', prompt: '霓虹街头', duration: 3, ref: 0 },
      { type: 'video', prompt: '推近', duration: 9, ref: 1 },
      { type: 'video', prompt: '转身', duration: 4, ref: 99 },
    ],
  })
  const plan = parsePlan('```json\n' + body + '\n```', 5)
  assert.equal(plan.title, '雨夜')
  assert.deepEqual(
    plan.shots.map((shot) => [shot.type, shot.duration, shot.ref]),
    [
      ['image', 3, 0],
      ['video', 10, 1],
      ['video', 6, 0],
    ],
  )
})

test('丢弃空提示词与非法条目，并按上限截断', () => {
  const plan = parsePlan(
    JSON.stringify({
      shots: [
        { type: 'image', prompt: '' },
        { type: 'image', prompt: '第一镜' },
        null,
        { type: 'image', prompt: '第二镜' },
        { type: 'image', prompt: '第三镜' },
      ],
    }),
    2,
  )
  assert.equal(plan.title, '未命名分镜')
  assert.deepEqual(
    plan.shots.map((shot) => shot.prompt),
    ['第一镜', '第二镜'],
  )
})

test('没有 JSON 或没有可用镜头时给出可读错误', () => {
  assert.throws(() => parsePlan('我想拍个片子', 5), /没有返回分镜 JSON/)
  assert.throws(() => parsePlan('{"shots":', 5), /没有返回分镜 JSON/)
  assert.throws(() => parsePlan('{"shots":[]}', 5), /没有给出可用的镜头/)
})

test('分镜草稿保留非空旁白，忽略空串并截断超长文本', () => {
  const longText = '啊'.repeat(260)
  const plan = parsePlan(
    JSON.stringify({
      title: '配音片',
      shots: [
        { type: 'image', prompt: '画面一', narration: '  夜色降临  ' },
        { type: 'video', prompt: '画面二', narration: '   ' },
        { type: 'image', prompt: '画面三', narration: longText },
      ],
    }),
    5,
  )
  assert.equal(plan.shots[0]?.narration, '夜色降临')
  assert.equal(plan.shots[1]?.narration, undefined)
  assert.equal(plan.shots[2]?.narration?.length, 200)
})
