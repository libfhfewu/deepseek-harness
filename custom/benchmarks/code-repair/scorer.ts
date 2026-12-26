import { execFile } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

/** 代码修复 pass@1 客观校验结果。 */
export interface CodeRepairScore {
  readonly passed: boolean
  readonly reason: string
}

/** 剥离模型输出中的 Markdown 代码围栏。 */
function stripCodeFence(raw: string): string {
  const match = raw.match(/```(?:[a-zA-Z]+)?\s*([\s\S]*?)```/)
  return (match?.[1] ?? raw).trim()
}

/**
 * 在隔离临时目录中写入候选实现与断言测试并执行 Node 验证（pass@1）。
 * 自动设置超时并清理临时目录，不污染工作区。
 */
export async function scoreCodeRepair(
  candidateCode: string,
  testCode: string,
  timeoutMs = 5_000,
): Promise<CodeRepairScore> {
  const cleaned = stripCodeFence(candidateCode)
  if (!cleaned) {
    return { passed: false, reason: '修复代码为空' }
  }
  const dir = mkdtempSync(join(tmpdir(), 'wuli-cr-'))
  try {
    writeFileSync(join(dir, 'solution.mjs'), `${cleaned}\n`, 'utf8')
    writeFileSync(join(dir, 'verify.mjs'), `${testCode}\n`, 'utf8')
    await execFileAsync(process.execPath, [join(dir, 'verify.mjs')], {
      timeout: timeoutMs,
      windowsHide: true,
    })
    return { passed: true, reason: '全部断言通过 (pass@1)' }
  } catch (error) {
    const err = error as { stderr?: string; message?: string }
    const detail = (err.stderr || err.message || '执行失败').trim().split('\n')[0]?.slice(0, 180)
    return { passed: false, reason: `断言或执行失败: ${detail}` }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
