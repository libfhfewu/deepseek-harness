import { randomUUID } from 'node:crypto'
import type { KbChildChunk, KbParentChunk, TocNode } from './types.ts'

/** 切片器配置参数。 */
export interface ChunkerOptions {
  parentMaxChars: number
  childMaxChars: number
  childOverlapChars: number
}

/** 切片输出结果（包含目录树、父块列表与子块列表）。 */
export interface ChunkingResult {
  toc: TocNode[]
  parents: KbParentChunk[]
  children: KbChildChunk[]
}

interface RawSection {
  level: number
  title: string
  headingPath: string
  body: string
}

/**
 * 按章节结构切分文档：
 * 1. 解析 Markdown 标题构建层级目录树（TOC）；
 * 2. 将每个章节切分为完整语义父块（Parent）；
 * 3. 将父块切分为带滑窗重叠的子块（Child），并注入 `[文档名 | 章节路径]` 上下文头。
 */
export function chunkDocument(
  docId: string,
  collectionId: string,
  docTitle: string,
  rawContent: string,
  options: ChunkerOptions,
): ChunkingResult {
  const normalized = rawContent.replace(/\r\n/g, '\n').trim()
  if (!normalized) {
    return { toc: [], parents: [], children: [] }
  }

  const sections = splitIntoSections(docTitle, normalized)
  const toc: TocNode[] = []
  const parents: KbParentChunk[] = []
  const children: KbChildChunk[] = []

  let parentSeq = 0
  let childSeq = 0

  for (const section of sections) {
    const trimmedBody = section.body.trim()
    if (!trimmedBody) continue

    const startParentSeq = parentSeq
    const parentTexts = splitTextWithOverlap(trimmedBody, options.parentMaxChars, 120)

    for (const parentText of parentTexts) {
      const parentId = randomUUID()
      parents.push({
        id: parentId,
        docId,
        seq: parentSeq,
        headingPath: section.headingPath,
        content: parentText,
      })

      const childTexts = splitTextWithOverlap(
        parentText,
        options.childMaxChars,
        options.childOverlapChars,
      )
      for (const childText of childTexts) {
        const contextHeader = `[${docTitle} | ${section.headingPath}]`
        children.push({
          id: randomUUID(),
          parentId,
          docId,
          collectionId,
          seq: childSeq,
          headingPath: section.headingPath,
          content: childText,
          contextText: `${contextHeader}\n${childText}`,
        })
        childSeq += 1
      }
      parentSeq += 1
    }

    toc.push({
      level: section.level,
      title: section.title,
      headingPath: section.headingPath,
      startParentSeq,
      parentCount: parentSeq - startParentSeq,
    })
  }

  return { toc, parents, children }
}

/**
 * 识别 Markdown 标题（忽略代码块内部的 `#`），将文档拆分为有序章节。
 */
function splitIntoSections(docTitle: string, text: string): RawSection[] {
  const lines = text.split('\n')
  const sections: RawSection[] = []
  const headingStack: Array<{ level: number; title: string }> = []

  let inFence = false
  let currentLevel = 1
  let currentTitle = docTitle
  let currentPath = docTitle
  let buffer: string[] = []

  const flush = () => {
    const body = buffer.join('\n').trim()
    if (body) {
      sections.push({
        level: currentLevel,
        title: currentTitle,
        headingPath: currentPath,
        body,
      })
    }
    buffer = []
  }

  for (const line of lines) {
    if (/^\s*(`{3,}|~{3,})/.test(line)) {
      inFence = !inFence
      buffer.push(line)
      continue
    }

    if (!inFence) {
      const headingMatch = line.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/)
      if (headingMatch) {
        flush()
        const level = headingMatch[1].length
        const title = headingMatch[2].trim()
        while (headingStack.length > 0 && headingStack[headingStack.length - 1].level >= level) {
          headingStack.pop()
        }
        headingStack.push({ level, title })
        currentLevel = level
        currentTitle = title
        currentPath = headingStack.map((item) => item.title).join(' > ')
        continue
      }
    }

    buffer.push(line)
  }

  flush()
  return sections
}

/**
 * 按段落优先、其次按句子/换行边界切分长文本，并保留重叠窗口。
 */
function splitTextWithOverlap(text: string, maxChars: number, overlapChars: number): string[] {
  const clean = text.trim()
  if (clean.length <= maxChars) return [clean]

  const safeOverlap = Math.max(0, Math.min(overlapChars, Math.floor(maxChars / 2)))
  const chunks: string[] = []
  let start = 0

  while (start < clean.length) {
    let end = Math.min(start + maxChars, clean.length)

    if (end < clean.length) {
      // 优先寻找段落、换行或中英文句末标点作为自然断点
      const minBreak = start + Math.floor(maxChars * 0.55)
      const windowText = clean.slice(minBreak, end)
      const breakOffset = findNaturalBreak(windowText)
      if (breakOffset > 0) {
        end = minBreak + breakOffset
      }
    }

    const piece = clean.slice(start, end).trim()
    if (piece) chunks.push(piece)
    if (end >= clean.length) break

    const nextStart = end - safeOverlap
    start = nextStart > start ? nextStart : end
  }

  return chunks
}

/** 在候选窗口内从后往前寻找最自然的切分位置。 */
function findNaturalBreak(windowText: string): number {
  const paragraphIdx = windowText.lastIndexOf('\n\n')
  if (paragraphIdx > 0) return paragraphIdx + 2

  const newlineIdx = windowText.lastIndexOf('\n')
  if (newlineIdx > 0) return newlineIdx + 1

  const sentenceMarks = ['。', '！', '？', '. ', '! ', '? ', '；', '; ']
  let best = -1
  for (const mark of sentenceMarks) {
    const idx = windowText.lastIndexOf(mark)
    if (idx > best) best = idx + mark.length
  }
  return best
}
