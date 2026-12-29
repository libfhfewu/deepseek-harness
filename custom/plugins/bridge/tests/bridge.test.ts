import assert from 'node:assert/strict'
import test from 'node:test'
import { buildMultiTurnMessages } from '../src/chat-context.ts'

test('buildMultiTurnMessages 正确拼装多轮上下文、去重本轮指令、合并相邻同角色并确保首条为 user', () => {
  const history = [
    { role: 'assistant', content: '孤立的开场助手消息应被跳过' },
    { role: 'user', content: '帮我写 3 个短视频选题' },
    { role: 'user', content: '偏职场效率方向' },
    { role: 'assistant', content: '好的：1. 会议纪要自动化；2. 周报生成；3. 邮件分类。' },
    { role: 'user', content: '把第 2 个扩写成 60 秒脚本' },
  ]
  const out = buildMultiTurnMessages(history, '把第 2 个扩写成 60 秒脚本', '把第 2 个扩写成 60 秒脚本', 10)
  assert.equal(out.length, 3)
  assert.equal(out[0].role, 'user')
  assert.match(out[0].content[0].text, /帮我写 3 个短视频选题\n\n偏职场效率方向/)
  assert.equal(out[1].role, 'assistant')
  assert.match(out[1].content[0].text, /周报生成/)
  assert.equal(out[2].role, 'user')
  assert.equal(out[2].content[0].text, '把第 2 个扩写成 60 秒脚本')
})
