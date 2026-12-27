import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

/** 对中英文文本执行轻量分词，供 FTS5 索引使用（与 kb 分词风格兼容）。 */
function tokenizeForFts(text: string): string {
  const parts: string[] = []
  const cleaned = text.toLowerCase()
  for (const m of cleaned.matchAll(/[a-z0-9_]+|[\u4e00-\u9fff]+/g)) {
    const token = m[0]
    if (!token) continue
    if (/^[a-z0-9_]+$/.test(token)) {
      parts.push(token)
    } else if (token.length <= 2) {
      parts.push(token)
    } else {
      for (let i = 0; i < token.length - 1; i += 1) {
        parts.push(token.slice(i, i + 2))
      }
    }
  }
  return parts.join(' ')
}

/**
 * 将一段 Markdown 文档安全写入或覆盖更新到 `kb.sqlite` 指定集合（同步更新 FTS5 索引）。
 * 若目标库尚未初始化，自动创建与 `kb` 插件一致的最小表结构。
 */
export function saveMarkdownToKb(
  kbDbPath: string,
  input: { collectionName: string; sourcePath: string; title: string; markdown: string },
): { docId: string; collectionId: string; replaced: boolean } {
  const content = input.markdown.trim()
  if (!content) throw new Error('文档内容不能为空')
  const title = input.title.trim() || '未命名归档'
  const collectionName = input.collectionName.trim() || '工作台归档'
  const sourcePath = input.sourcePath.trim()
  if (!sourcePath) throw new Error('sourcePath 不能为空')

  mkdirSync(dirname(kbDbPath), { recursive: true })
  const existed = existsSync(kbDbPath)
  const db = new DatabaseSync(kbDbPath)
  try {
    db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000;')
    if (!existed || !db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='kb_collections'").get()) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS kb_collections (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL UNIQUE,
          description TEXT NOT NULL DEFAULT '',
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS kb_documents (
          id TEXT PRIMARY KEY,
          collection_id TEXT NOT NULL REFERENCES kb_collections(id) ON DELETE CASCADE,
          source_path TEXT NOT NULL,
          title TEXT NOT NULL,
          sha256 TEXT NOT NULL,
          mtime_ms INTEGER NOT NULL,
          toc_json TEXT NOT NULL,
          total_chars INTEGER NOT NULL,
          parent_count INTEGER NOT NULL,
          chunk_count INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS kb_parents (
          id TEXT PRIMARY KEY,
          doc_id TEXT NOT NULL REFERENCES kb_documents(id) ON DELETE CASCADE,
          seq INTEGER NOT NULL,
          heading_path TEXT NOT NULL,
          content TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS kb_chunks (
          id TEXT PRIMARY KEY,
          parent_id TEXT NOT NULL REFERENCES kb_parents(id) ON DELETE CASCADE,
          doc_id TEXT NOT NULL REFERENCES kb_documents(id) ON DELETE CASCADE,
          collection_id TEXT NOT NULL REFERENCES kb_collections(id) ON DELETE CASCADE,
          seq INTEGER NOT NULL,
          heading_path TEXT NOT NULL,
          content TEXT NOT NULL,
          context_text TEXT NOT NULL,
          embedding_blob BLOB,
          embedding_dim INTEGER,
          embedding_model TEXT
        );
        CREATE VIRTUAL TABLE IF NOT EXISTS kb_chunks_fts USING fts5(
          chunk_id UNINDEXED,
          collection_id UNINDEXED,
          doc_id UNINDEXED,
          tokens
        );
      `)
    }

    const now = Date.now()
    const colRow = db.prepare('SELECT id FROM kb_collections WHERE name = ?').get(collectionName) as { id: string } | undefined
    const collectionId = colRow?.id ?? randomUUID()
    if (!colRow) {
      db.prepare('INSERT INTO kb_collections (id, name, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
        .run(collectionId, collectionName, '来自工作台/画布自动沉淀', now, now)
    }

    const oldDoc = db
      .prepare('SELECT id FROM kb_documents WHERE collection_id = ? AND source_path = ?')
      .get(collectionId, sourcePath) as { id: string } | undefined
    const replaced = Boolean(oldDoc)
    if (oldDoc) {
      db.prepare('DELETE FROM kb_chunks_fts WHERE doc_id = ?').run(oldDoc.id)
      db.prepare('DELETE FROM kb_documents WHERE id = ?').run(oldDoc.id)
    }

    const docId = oldDoc?.id ?? randomUUID()
    const sha256 = createHash('sha256').update(content).digest('hex')
    const sections = content.split(/\n(?=##\s+)/).map((s) => s.trim()).filter(Boolean)
    const toc = sections.map((sec, seq) => {
      const heading = sec.split(/\r?\n/)[0]?.replace(/^#+\s*/, '').trim() || title
      return { level: 2, title: heading, headingPath: heading, startParentSeq: seq, parentCount: 1 }
    })

    db.prepare(`
      INSERT INTO kb_documents (id, collection_id, source_path, title, sha256, mtime_ms, toc_json, total_chars, parent_count, chunk_count, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(docId, collectionId, sourcePath, title, sha256, now, JSON.stringify(toc), content.length, sections.length, sections.length, now)

    const insParent = db.prepare('INSERT INTO kb_parents (id, doc_id, seq, heading_path, content) VALUES (?, ?, ?, ?, ?)')
    const insChunk = db.prepare(
      'INSERT INTO kb_chunks (id, parent_id, doc_id, collection_id, seq, heading_path, content, context_text) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    )
    const insFts = db.prepare('INSERT INTO kb_chunks_fts (chunk_id, collection_id, doc_id, tokens) VALUES (?, ?, ?, ?)')

    sections.forEach((sec, seq) => {
      const headingPath = toc[seq]?.headingPath || title
      const parentId = randomUUID()
      const chunkId = randomUUID()
      const contextText = `[${title} > ${headingPath}]\n${sec}`
      insParent.run(parentId, docId, seq, headingPath, sec)
      insChunk.run(chunkId, parentId, docId, collectionId, seq, headingPath, sec, contextText)
      insFts.run(chunkId, collectionId, docId, tokenizeForFts(`${title} ${headingPath} ${sec}`))
    })
    db.prepare('UPDATE kb_collections SET updated_at = ? WHERE id = ?').run(now, collectionId)
    return { docId, collectionId, replaced }
  } finally {
    db.close()
  }
}
