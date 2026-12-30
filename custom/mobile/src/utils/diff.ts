/**
 * 零依赖统一 Diff 行解析与模板 `{变量}` 提取/填充工具。
 * 便于小程序端直观展示代码修改差异与支持场景模板参数化填空。
 */

export interface DiffLine {
  readonly kind: 'add' | 'del' | 'hdr' | 'ctx'
  readonly text: string
}

/**
 * 将包含统一 Diff 标记的文本行分类，用于红绿高亮渲染。
 * @param text 原始 Diff 文本
 * @returns 带类型标注的行数组
 */
export function parseDiffLines(text: string): DiffLine[] {
  return String(text || '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => {
      if (line.startsWith('@@') || line.startsWith('diff --git') || line.startsWith('--- ') || line.startsWith('+++ ')) {
        return { kind: 'hdr', text: line }
      }
      if (line.startsWith('+')) return { kind: 'add', text: line }
      if (line.startsWith('-')) return { kind: 'del', text: line }
      return { kind: 'ctx', text: line }
    })
}

/**
 * 判断文本是否疑似包含代码 Diff（至少同时含 hunk 头或增删行）。
 * @param text 原始文本
 * @returns 是否建议按 Diff 卡片展示
 */
export function looksLikeDiff(text: string): boolean {
  const s = String(text || '')
  return /^@@\s+-\d+/m.test(s) || (/^diff --git\s/m.test(s) && /^[+-]/m.test(s))
}

/**
 * 从模板提示词中提取去重后的 `{变量}` 占位符名称列表。
 * 忽略空白与嵌套大括号。
 * @param prompt 模板提示词文本
 * @returns 占位符变量名数组
 */
export function extractTemplateVars(prompt: string): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  const re = /\{([^{}\n]{1,24})\}/g
  let match: RegExpExecArray | null
  while ((match = re.exec(String(prompt || ''))) !== null) {
    const name = match[1].trim()
    if (name && !seen.has(name)) {
      seen.add(name)
      result.push(name)
    }
  }
  return result
}

/**
 * 用用户填写的值替换模板中的 `{变量}` 占位符；未填写的变量保留原占位符或替换为空。
 * @param prompt 原始模板提示词
 * @param values 变量键值映射
 * @returns 填充后的提示词文本
 */
export function fillTemplateVars(prompt: string, values: Record<string, string>): string {
  return String(prompt || '').replace(/\{([^{}\n]{1,24})\}/g, (whole, rawName: string) => {
    const name = rawName.trim()
    const val = values[name]
    return typeof val === 'string' && val.trim() ? val.trim() : whole
  })
}
