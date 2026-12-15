/** The first entry is active. Keys stay on the host and never enter the public view. */
import { randomUUID } from 'node:crypto'

export interface Profile {
  id: string
  model: string
  baseUrl: string
  key: string
}

/** Stored credential record of one model family; only `grant` records carry switchable profiles. */
interface StoredRecord {
  kind?: string
  payload?: unknown
  env?: { BASE_URL?: string; MODEL?: string }
  key?: string
}

/** Keep only rows that carry the fields a request needs. */
function validRows(rows: unknown): Profile[] {
  if (!Array.isArray(rows)) return []
  return rows.filter((row): row is Profile =>
    Boolean(row) &&
    typeof row.id === 'string' &&
    typeof row.model === 'string' &&
    typeof row.baseUrl === 'string' &&
    typeof row.key === 'string',
  )
}

/** Read a family's profiles, keeping the pre-`grant` single-profile record readable. */
export function recordProfiles(record: StoredRecord | undefined | null): Profile[] {
  if (!record) return []
  if (record.kind === 'grant') return validRows((record.payload as { models?: unknown } | undefined)?.models)
  return [{ id: 'legacy', baseUrl: record.env?.BASE_URL ?? '', model: record.env?.MODEL ?? '', key: record.key ?? '' }]
}

/** Return the currently selected model and all switchable choices without credentials. */
export function profileView(rows: Profile[]) {
  const models = rows.map(({ id, model, baseUrl, key }) => ({ id, model, baseUrl, hasKey: Boolean(key) }))
  const active = models[0] ?? { baseUrl: '', model: '', hasKey: false }
  return { ...active, models }
}

/** Reject invalid edits before persistence, including references to deleted profiles. */
export class ProfileError extends Error {}

/** Apply a single edit without reusing another profile's key or implicitly changing selection. */
export function changeProfiles(rows: Profile[], input: unknown): Profile[] {
  if (!input || typeof input !== 'object') throw new ProfileError()
  const { action, id, model, baseUrl, key, clear } = input as Record<string, unknown>
  const index = rows.findIndex(row => row.id === id)
  if (id !== undefined && index < 0) throw new ProfileError()
  if (action === 'select' && index >= 0) return [rows[index], ...rows.filter(row => row.id !== id)]
  if (action === 'remove' && index > 0) return rows.filter(row => row.id !== id)
  if (action !== 'save' && action !== 'add') throw new ProfileError()
  if (typeof baseUrl !== 'string' || typeof model !== 'string' || !model.trim() || typeof key !== 'string' ||
      typeof clear !== 'boolean' || /[\r\n]/.test(key) || /[?#\\\s]/.test(baseUrl) || !URL.canParse(baseUrl)) throw new ProfileError()
  const url = new URL(baseUrl)
  const local = url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (url.username || url.password || (!local && url.protocol !== 'https:')) throw new ProfileError()
  const target = action === 'add' ? rows.length : Math.max(index, 0)
  const previous = rows[target]
  const retained = previous?.baseUrl === baseUrl ? previous.key : ''
  const replaceLegacy = previous?.id === 'legacy' && (baseUrl !== previous.baseUrl || model.trim() !== previous.model)
  const next = [...rows]
  next[target] = { id: replaceLegacy ? randomUUID() : previous?.id ?? randomUUID(), model: model.trim(), baseUrl, key: clear ? '' : key.trim() || retained }
  return next
}
