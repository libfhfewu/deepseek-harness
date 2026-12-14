import { readFile } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import type { DocumentParser, ParsedDocument } from './types.ts'

/** 默认直接按 UTF-8 文本解析的文件后缀集合。 */
const PLAIN_TEXT_EXTENSIONS = new Set([
  '.md',
  '.mdx',
  '.txt',
  '.json',
  '.yaml',
  '.yml',
  '.toml',
  '.ini',
  '.csv',
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.py',
  '.go',
  '.rs',
  '.java',
  '.c',
  '.cpp',
  '.h',
  '.hpp',
  '.cs',
  '.sql',
  '.sh',
  '.ps1',
  '.html',
  '.css',
  '.vue',
  '.svelte',
  '.xml',
])

/**
 * 可插拔文档解析器注册表。
 * 后续接入 MinerU / Docling 等高级 PDF 解析器时，只需注册覆盖 `.pdf` 即可。
 */
export class DocumentParserRegistry {
  private readonly parsers = new Map<string, DocumentParser>()

  constructor() {
    this.register('.pdf', parsePdfDocument)
    this.register('.docx', parseDocxDocument)
    this.register('.xlsx', parseWorkbook)
  }

  /** 注册或覆盖某个扩展名对应的解析器。 */
  register(ext: string, parser: DocumentParser): void {
    const normalized = ext.startsWith('.') ? ext.toLowerCase() : `.${ext.toLowerCase()}`
    this.parsers.set(normalized, parser)
  }

  /** 判断指定文件路径是否支持解析。 */
  supports(filePath: string): boolean {
    const ext = extname(filePath).toLowerCase()
    return this.parsers.has(ext) || PLAIN_TEXT_EXTENSIONS.has(ext)
  }

  /** 读取并解析文件内容。 */
  async parseFile(filePath: string): Promise<ParsedDocument> {
    const buffer = await readFile(filePath)
    const ext = extname(filePath).toLowerCase()
    const custom = this.parsers.get(ext)
    if (custom) {
      return custom(filePath, buffer)
    }
    if (PLAIN_TEXT_EXTENSIONS.has(ext)) {
      const content = buffer.toString('utf8').replace(/^\uFEFF/, '')
      return {
        title: inferTitle(filePath, content, ext),
        content,
        format: ext.slice(1) || 'txt',
      }
    }
    throw new Error(`暂不支持解析文件格式: ${ext || '(无扩展名)'}`)
  }
}

/** 从文件名或 Markdown 一级标题推导文档标题。 */
function inferTitle(filePath: string, content: string, ext: string): string {
  if (ext === '.md' || ext === '.mdx') {
    const match = content.match(/^#\s+(.+?)\s*$/m)
    if (match?.[1]) return match[1].trim()
  }
  return basename(filePath, ext)
}

/** Each visible sheet is a section. Retain cell positions and cached formula results. */
async function parseWorkbook(filePath: string, buffer: Buffer): Promise<ParsedDocument> {
  const { default: ExcelJS } = await import('exceljs')
  const book = new ExcelJS.Workbook()
  await book.xlsx.load(Uint8Array.from(buffer).buffer)
  const sheets: string[] = []
  for (const sheet of book.worksheets) {
    if (sheet.state !== 'visible') continue
    const lines: string[] = []
    sheet.eachRow((row, number) => {
      const cells: string[] = []
      row.eachCell(cell => {
        if (cell.text.trim()) cells.push(`${cell.address}: ${cell.text.replace(/\s+/g, ' ')}`)
      })
      if (cells.length) lines.push(`第 ${number} 行 | ${cells.join(' | ')}`)
    })
    if (lines.length) sheets.push(`## ${sheet.name}\n\n${lines.join('\n')}`)
  }
  if (!sheets.length) throw new Error('没有可读取的工作表内容')
  return { title: basename(filePath, extname(filePath)), content: sheets.join('\n\n'), format: 'xlsx' }
}

/** 使用 unpdf（纯 JS）提取 PDF 文本内容。 */
async function parsePdfDocument(filePath: string, buffer: Buffer): Promise<ParsedDocument> {
  const { extractText } = await import('unpdf')
  const { text } = await extractText(new Uint8Array(buffer), { mergePages: false })
  const pages = Array.isArray(text) ? text : [String(text ?? '')]
  const content = pages
    .map((pageText, index) => `## Page ${index + 1}\n\n${pageText.trim()}`)
    .filter((block) => block.trim().length > 0)
    .join('\n\n')
  return {
    title: basename(filePath, extname(filePath)),
    content,
    format: 'pdf',
  }
}

/** 使用 mammoth（纯 JS）将 Word (.docx) 转为保留标题层级与表格结构的 Markdown。 */
async function parseDocxDocument(filePath: string, buffer: Buffer): Promise<ParsedDocument> {
  const mammoth = await import('mammoth')
  const result = await mammoth.convertToHtml({ buffer })
  const markdown = htmlToStructuredMarkdown(result.value)
  return {
    title: basename(filePath, extname(filePath)),
    content: markdown,
    format: 'docx',
  }
}

/** 将 mammoth 输出的精简 HTML 转换为保留标题与表格的 Markdown。 */
function htmlToStructuredMarkdown(html: string): string {
  const decodeEntities = (input: string): string =>
    input
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")

  const stripTags = (input: string): string =>
    decodeEntities(input.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, ''))
      .replace(/\s+/g, ' ')
      .trim()

  // 1. 先把 <table>...</table> 转成标准 Markdown 表格
  let text = html.replace(/<table[\s\S]*?<\/table>/gi, (tableHtml) => {
    const rowMatches = tableHtml.match(/<tr[\s\S]*?<\/tr>/gi) ?? []
    const rows = rowMatches
      .map((rowHtml) => {
        const cellMatches = rowHtml.match(/<t[hd][\s\S]*?<\/t[hd]>/gi) ?? []
        return cellMatches.map((cell) => stripTags(cell).replace(/\|/g, '\\|'))
      })
      .filter((cells) => cells.some((c) => c.length > 0))

    if (rows.length === 0) return ''
    const maxCols = Math.max(...rows.map((r) => r.length))
    const normalized = rows.map((r) => {
      const padded = [...r]
      while (padded.length < maxCols) padded.push('')
      return `| ${padded.join(' | ')} |`
    })
    const separator = `| ${Array(maxCols).fill('---').join(' | ')} |`
    return `\n\n${normalized[0]}\n${separator}\n${normalized.slice(1).join('\n')}\n\n`
  })

  // 2. 转换标题 h1-h6
  text = text.replace(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi, (_m, level, inner) => {
    const clean = stripTags(inner)
    return clean ? `\n\n${'#'.repeat(Number(level))} ${clean}\n\n` : ''
  })

  // 3. 转换列表项与段落
  text = text
    .replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, (_m, inner) => {
      const clean = stripTags(inner)
      return clean ? `\n- ${clean}` : ''
    })
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')

  return decodeEntities(text)
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}
