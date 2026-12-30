/**
 * 零依赖轻量 Markdown 解析器，专为微信小程序原生 <view>/<text> 渲染设计。
 * 支持：标题（H1–H4）、代码块（含语言标签）、引用块、无序/有序列表、分隔线、
 * 以及行内加粗、斜体、行内代码与链接文本提取。
 */

export interface MdInline {
  readonly kind: 'text' | 'bold' | 'italic' | 'code' | 'link'
  readonly text: string
  readonly url?: string
}

export type MdBlock =
  | { readonly type: 'heading'; readonly level: 1 | 2 | 3 | 4; readonly inlines: MdInline[] }
  | { readonly type: 'paragraph'; readonly inlines: MdInline[] }
  | { readonly type: 'code'; readonly lang: string; readonly code: string }
  | { readonly type: 'quote'; readonly inlines: MdInline[] }
  | { readonly type: 'list'; readonly ordered: boolean; readonly items: Array<{ index: number; inlines: MdInline[] }> }
  | { readonly type: 'hr' }

/**
 * 解析单行行内 Markdown 语法为结构化片段数组。
 * @param line 原始单行文本
 * @returns 便于模板直接渲染的行内片段列表
 */
export function parseInline(line: string): MdInline[] {
  const result: MdInline[] = []
  const pattern = /(`[^`]+`|\*\*[^*]+\*\*|__[^_]+__|\[[^\]]+\]\([^)\s]+\)|\*[^*\s][^*]*\*)/g
  let lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = pattern.exec(line)) !== null) {
    if (match.index > lastIndex) {
      result.push({ kind: 'text', text: line.slice(lastIndex, match.index) })
    }
    const token = match[0]
    if (token.startsWith('`') && token.endsWith('`')) {
      result.push({ kind: 'code', text: token.slice(1, -1) })
    } else if ((token.startsWith('**') && token.endsWith('**')) || (token.startsWith('__') && token.endsWith('__'))) {
      result.push({ kind: 'bold', text: token.slice(2, -2) })
    } else if (token.startsWith('[')) {
      const linkMatch = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(token)
      if (linkMatch) {
        result.push({ kind: 'link', text: linkMatch[1], url: linkMatch[2] })
      } else {
        result.push({ kind: 'text', text: token })
      }
    } else if (token.startsWith('*') && token.endsWith('*')) {
      result.push({ kind: 'italic', text: token.slice(1, -1) })
    } else {
      result.push({ kind: 'text', text: token })
    }
    lastIndex = match.index + token.length
  }
  if (lastIndex < line.length) {
    result.push({ kind: 'text', text: line.slice(lastIndex) })
  }
  return result.length > 0 ? result : [{ kind: 'text', text: '' }]
}

/**
 * 将 Markdown 全文解析为块级 AST 数组（容错未闭合的代码块，适合流式吐字场景）。
 * @param raw 原始 Markdown 文本
 * @returns 块级渲染节点列表
 */
export function parseMarkdown(raw: string): MdBlock[] {
  const input = String(raw || '').replace(/\r\n/g, '\n')
  if (!input.trim()) return []
  const lines = input.split('\n')
  const blocks: MdBlock[] = []
  let i = 0

  while (i < lines.length) {
    const line = lines[i]
    const trimmed = line.trim()

    if (!trimmed) {
      i += 1
      continue
    }

    // 围栏代码块（支持流式未闭合）
    const fence = /^```([a-zA-Z0-9_+#.-]*)\s*$/.exec(trimmed)
    if (fence) {
      const lang = fence[1] || ''
      const buf: string[] = []
      i += 1
      while (i < lines.length && !/^```\s*$/.test(lines[i].trim())) {
        buf.push(lines[i])
        i += 1
      }
      if (i < lines.length && /^```\s*$/.test(lines[i].trim())) {
        i += 1
      }
      blocks.push({ type: 'code', lang, code: buf.join('\n') })
      continue
    }

    // 分隔线
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push({ type: 'hr' })
      i += 1
      continue
    }

    // 标题
    const heading = /^(#{1,4})\s+(.+)$/.exec(trimmed)
    if (heading) {
      const level = Math.min(4, Math.max(1, heading[1].length)) as 1 | 2 | 3 | 4
      blocks.push({ type: 'heading', level, inlines: parseInline(heading[2].trim()) })
      i += 1
      continue
    }

    // 引用块（合并连续多行）
    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = []
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''))
        i += 1
      }
      blocks.push({ type: 'quote', inlines: parseInline(quoteLines.join('\n')) })
      continue
    }

    // 无序列表
    if (/^[-*+]\s+/.test(trimmed)) {
      const items: Array<{ index: number; inlines: MdInline[] }> = []
      while (i < lines.length && /^[-*+]\s+/.test(lines[i].trim())) {
        const text = lines[i].trim().replace(/^[-*+]\s+/, '')
        items.push({ index: items.length + 1, inlines: parseInline(text) })
        i += 1
      }
      blocks.push({ type: 'list', ordered: false, items })
      continue
    }

    // 有序列表
    if (/^\d+[.)]\s+/.test(trimmed)) {
      const items: Array<{ index: number; inlines: MdInline[] }> = []
      while (i < lines.length) {
        const m = /^(\d+)[.)]\s+(.+)$/.exec(lines[i].trim())
        if (!m) break
        items.push({ index: Number(m[1]), inlines: parseInline(m[2]) })
        i += 1
      }
      blocks.push({ type: 'list', ordered: true, items })
      continue
    }

    // 普通段落（合并连续普通行）
    const paraLines: string[] = []
    while (i < lines.length) {
      const cur = lines[i].trim()
      if (
        !cur ||
        /^```/.test(cur) ||
        /^#{1,4}\s+/.test(cur) ||
        cur.startsWith('>') ||
        /^[-*+]\s+/.test(cur) ||
        /^\d+[.)]\s+/.test(cur) ||
        /^(-{3,}|\*{3,}|_{3,})$/.test(cur)
      ) {
        break
      }
      paraLines.push(lines[i])
      i += 1
    }
    blocks.push({ type: 'paragraph', inlines: parseInline(paraLines.join('\n')) })
  }

  return blocks
}

/**
 * 将 Markdown 文本剥离标记还原为简洁纯文本（用于复制、TTS 朗读或预览摘要）。
 * @param raw 原始 Markdown 文本
 * @returns 纯文本字符串
 */
export function stripMarkdown(raw: string): string {
  return String(raw || '')
    .replace(/```[\s\S]*?```/g, (m) => m.replace(/^```[^\n]*\n?/, '').replace(/```$/, '').trim())
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/\*([^*\n]+)\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^>\s?/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}
