import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { KnowledgeBaseEngine } from '../src/engine.ts'

test('KnowledgeBaseEngine 全链路测试：入库、增量跳过、目录树、中文/英文检索、精读与删除', async () => {
  const workDir = mkdtempSync(join(tmpdir(), 'dsh-kb-test-'))
  const docsDir = join(workDir, 'docs')
  const dbPath = join(workDir, 'kb.sqlite')

  const engine = new KnowledgeBaseEngine({
    dbPath,
    parentMaxChars: 600,
    childMaxChars: 180,
    childOverlapChars: 40,
  })

  try {
    // 准备测试文档
    const { mkdirSync } = await import('node:fs')
    mkdirSync(docsDir, { recursive: true })

    const doc1Path = join(docsDir, 'relay-architecture.md')
    writeFileSync(
      doc1Path,
      [
        '# 跨端中继架构设计',
        '',
        '## 一、背景与痛点',
        '微信小程序强制要求备案域名和 HTTPS/WSS 协议，无法直接访问用户本地电脑的 127.0.0.1 端口。',
        '',
        '## 二、核心方案',
        '采用桌面端主动出站建立 WSS 长连接至云端中继网关（Relay Service），云端只负责信令转发与 OSS 文件中转，重算力任务仍在本地桌面端执行。',
        '',
        '## 三、安全审批',
        '远程触发的高危操作（例如 Shell 执行与删除文件）必须拦截并推送到小程序端进行人工二次确认。',
      ].join('\n'),
      'utf8',
    )

    const doc2Path = join(docsDir, 'video-pipeline.txt')
    writeFileSync(
      doc2Path,
      '短视频创作流水线分为五个阶段：选题与脚本、分镜拆解、AI生图与生视频、TTS配音字幕对齐、FFmpeg本地合成渲染交付。',
      'utf8',
    )

    // 1. 首次导入目录
    const first = await engine.ingest('workspace', docsDir, { description: '测试知识库' })
    assert.equal(first.scanned, 2)
    assert.equal(first.ingested, 2)
    assert.equal(first.skipped, 0)
    assert.equal(first.failed.length, 0)
    assert.ok(first.totalChunksWritten >= 3)

    // 2. 再次导入未改动目录，应全部跳过
    const second = await engine.ingest('workspace', docsDir)
    assert.equal(second.ingested, 0)
    assert.equal(second.skipped, 2)

    // 3. 列出集合与目录树（TOC）
    const cols = engine.listCollections()
    assert.equal(cols.length, 1)
    assert.equal(cols[0].name, 'workspace')
    assert.equal(cols[0].documentCount, 2)

    const tree = engine.getTree({ collection: 'workspace' })
    assert.equal(tree.documents.length, 2)
    const archDoc = tree.documents.find((d) => d.title === '跨端中继架构设计')
    assert.ok(archDoc)
    assert.ok(archDoc.toc.length >= 3)

    // 4. 中文与中英混合检索（含自然语言问句停用词） + 父块回溯
    const searchZh = await engine.search({
      query: '请帮我查一下这篇文档里关于小程序怎么连接本地桌面端的主要内容',
      collection: 'workspace',
      topK: 3,
    })
    assert.equal(searchZh.mode, 'fts-only')
    assert.ok(searchZh.hits.length >= 1)
    assert.equal(searchZh.hits[0].title, '跨端中继架构设计')
    assert.ok(searchZh.hits[0].parentContent?.includes('WSS'))

    // 4.1 运行时模型配置持久化与脱敏读取
    engine.updateModelSettings({
      embeddingBaseUrl: 'https://api.siliconflow.cn/v1',
      embeddingApiKey: 'sk-test-1234567890abcd',
      embeddingModel: 'BAAI/bge-m3',
    })
    const view = engine.getModelSettingsView()
    assert.equal(view.embeddingModel, 'BAAI/bge-m3')
    assert.equal(view.hasEmbeddingApiKey, true)
    assert.equal(view.embeddingApiKeyMasked, 'sk-t****abcd')
    assert.equal(engine.getCapabilities().embeddingEnabled, true)

    // 留空 Key 再次保存时应保留原 Key
    engine.updateModelSettings({
      embeddingBaseUrl: 'https://api.siliconflow.cn/v1',
      embeddingApiKey: '',
      embeddingModel: 'BAAI/bge-m3',
    })
    assert.equal(engine.getModelSettingsView().hasEmbeddingApiKey, true)

    // 测试完毕清空测试配置，保持后续检索步骤离线确定性
    engine.updateModelSettings({
      embeddingBaseUrl: '',
      clearEmbeddingApiKey: true,
      embeddingModel: '',
    })
    assert.equal(engine.getCapabilities().embeddingEnabled, false)

    const searchEn = await engine.search({ query: 'FFmpeg 渲染交付', topK: 3 })
    assert.ok(searchEn.hits.length >= 1)
    assert.equal(searchEn.hits[0].title, 'video-pipeline')

    // 5. 按 docId + seq 精读章节
    const readRes = engine.readSections(archDoc.docId, 0, 2)
    assert.ok(readRes)
    assert.equal(readRes.sections.length, 2)
    assert.ok(readRes.sections[0].content.includes('127.0.0.1'))

    // 6. 删除单文档 & 删除集合
    const delDoc = engine.delete({ docId: archDoc.docId })
    assert.equal(delDoc.deleted, true)
    assert.equal(engine.listCollections()[0].documentCount, 1)

    const delCol = engine.delete({ collection: 'workspace' })
    assert.equal(delCol.deleted, true)
    assert.equal(engine.listCollections().length, 0)
  } finally {
    engine.close()
    rmSync(workDir, { recursive: true, force: true })
  }
})
