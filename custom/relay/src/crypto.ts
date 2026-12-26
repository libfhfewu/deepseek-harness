import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'

const SCRYPT_KEYLEN = 64

/** 使用随机盐和 scrypt 生成不可逆密码哈希（格式：`saltHex:hashHex`）。 */
export function hashPassword(password: string): string {
  if (!password || password.length < 6) {
    throw new Error('密码长度至少为 6 位')
  }
  const salt = randomBytes(16).toString('hex')
  const derived = scryptSync(password, salt, SCRYPT_KEYLEN).toString('hex')
  return `${salt}:${derived}`
}

/** 恒定时间校验明文密码与已存 `saltHex:hashHex` 是否匹配。 */
export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split(':')
  if (parts.length !== 2) return false
  const [salt, hashHex] = parts
  if (!salt || !hashHex) return false
  const expected = Buffer.from(hashHex, 'hex')
  const actual = scryptSync(password, salt, expected.length)
  return expected.length === actual.length && timingSafeEqual(expected, actual)
}

/** 计算令牌 SHA-256 摘要，数据库中不保存会话明文令牌。 */
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

/** 从任意长度主密钥字符串派生 32 字节 AES-256 密钥。 */
function deriveAesKey(masterKey: string): Buffer {
  return createHash('sha256').update(masterKey).digest()
}

/** 使用 AES-256-GCM 加密用户自带 API 密钥（输出：`ivHex:tagHex:cipherHex`）。 */
export function encryptSecret(plain: string, masterKey: string): string {
  const key = deriveAesKey(masterKey)
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`
}

/** 解密 `AES-256-GCM` 密文；密钥错误或密文被篡改时会抛错。 */
export function decryptSecret(payload: string, masterKey: string): string {
  const parts = payload.split(':')
  if (parts.length !== 3) throw new Error('密文格式无效')
  const [ivHex, tagHex, dataHex] = parts
  const key = deriveAesKey(masterKey)
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'))
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'))
  const decrypted = Buffer.concat([decipher.update(Buffer.from(dataHex, 'hex')), decipher.final()])
  return decrypted.toString('utf8')
}

/** 生成用于界面回显的脱敏密钥占位符，避免明文外泄。 */
export function maskSecret(plain: string): string {
  const trimmed = plain.trim()
  if (trimmed.length <= 8) return '****'
  return `${trimmed.slice(0, 4)}****${trimmed.slice(-4)}`
}
