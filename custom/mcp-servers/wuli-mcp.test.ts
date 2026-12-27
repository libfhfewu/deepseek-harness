import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { handleMcpMessage, WULI_MCP_TOOLS } from './wuli-mcp.ts'

test('WuLi MCP Server 支持标准握手、工具列表与跨库工具调用', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'wuli-mcp-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))

  const init = handleMcpMessage({ jsonrpc: '2.0', id: 1, method: 'initialize' }, root)
  assert.equal((init?.result as { protocolVersion: string }).protocolVersion, '2024-11-05')

  assert.equal(handleMcpMessage({ jsonrpc: '2.0', method: 'notifications/initialized' }, root), undefined)

  const list = handleMcpMessage({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, root)
  assert.equal((list?.result as { tools: unknown[] }).tools.length, WULI_MCP_TOOLS.length)

  // 写入与检索双时序记忆
  const addRes = handleMcpMessage(
    {
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'wuli_mem_add', arguments: { topicKey: 'lang', content: '使用简体中文' } },
    },
    root,
  )
  assert.match(String((addRes?.result as { content: Array<{ text: string }> }).content[0].text), /已写入记忆/)

  const memSearch = handleMcpMessage(
    {
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'wuli_mem_search', arguments: { query: '中文' } },
    },
    root,
  )
  assert.match(String((memSearch?.result as { content: Array<{ text: string }> }).content[0].text), /简体中文/)

  // 创建分镜项目并列表核验
  const created = handleMcpMessage(
    {
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: {
        name: 'wuli_canvas_create_storyboard',
        arguments: {
          title: 'MCP 测试短片',
          shots: [{ type: 'image', prompt: '雨夜猫', narration: '开场白' }],
        },
      },
    },
    root,
  )
  assert.match(String((created?.result as { content: Array<{ text: string }> }).content[0].text), /"shotCount": 1/)

  const listCanvas = handleMcpMessage(
    { jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'wuli_canvas_list', arguments: {} } },
    root,
  )
  assert.match(String((listCanvas?.result as { content: Array<{ text: string }> }).content[0].text), /MCP 测试短片/)

  // 未知方法返回标准 -32601
  const unknown = handleMcpMessage({ jsonrpc: '2.0', id: 7, method: 'nonexistent/method' }, root)
  assert.equal(unknown?.error?.code, -32601)
})
