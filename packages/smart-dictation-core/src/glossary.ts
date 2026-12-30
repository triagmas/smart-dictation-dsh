export const MAX_ENTRIES = 5000
export const MAX_VARIANTS = 32

export type GlossarySource = 'manual' | 'learned' | 'import'

export interface GlossaryEntry {
  id: string
  canonical: string
  variants: string[]
  source: GlossarySource
  confidence: number
  seen: number
  createdAt: string
  updatedAt: string
}

export interface GlossaryDocument {
  version: 1
  revision: number
  entries: GlossaryEntry[]
  /**
   * Host response marker: this document is the in-memory starter vocabulary,
   * not a file on disk. It lets the client migrate a pre-Host cache instead of
   * mistaking the seed for user data.
   */
  origin?: 'seed'
  /** Stable identifier of the Host glossary root; scopes browser cache migration to one profile. */
  storeId?: string
}

export interface GlossaryCandidate {
  canonical: string
  variants: string[]
  source?: GlossarySource
  confidence?: number
}

function compareTerm(left: string, right: string): boolean {
  return left.toLocaleLowerCase('ru-RU') === right.toLocaleLowerCase('ru-RU')
}

function slug(value: string): string {
  const normalized = value
    .toLocaleLowerCase('ru-RU')
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/gu, '')
  return normalized || 'term'
}

/** Deterministic FNV-1a digest; keeps IDs distinct when slugs collide (C++ vs C#). */
function stableHash(value: string): string {
  let hash = 0x811c9dc5
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(36)
}

function baseId(canonical: string): string {
  const normalized = canonical.trim().toLocaleLowerCase('ru-RU')
  return `${slug(normalized)}-${stableHash(normalized)}`
}

function uniqueId(canonical: string, used: ReadonlySet<string>): string {
  const base = baseId(canonical)
  if (!used.has(base)) return base
  for (let suffix = 2; ; suffix += 1) {
    const candidate = `${base}-${suffix}`
    if (!used.has(candidate)) return candidate
  }
}

/**
 * Repair legacy duplicate/empty IDs without touching canonical terms, variants,
 * timestamps or revision. The first occurrence keeps its ID; later occurrences
 * get a fresh deterministic ID derived from their own canonical text.
 */
export function ensureUniqueGlossaryIds(entries: readonly GlossaryEntry[]): {
  entries: GlossaryEntry[]
  changed: boolean
} {
  const used = new Set<string>()
  let changed = false
  const next = entries.map((entry) => {
    const current = typeof entry.id === 'string' ? entry.id : ''
    if (current.length > 0 && !used.has(current)) {
      used.add(current)
      return entry
    }
    changed = true
    const canonical = typeof entry.canonical === 'string' ? entry.canonical : ''
    const id = uniqueId(canonical, used)
    used.add(id)
    return { ...entry, id }
  })
  return { entries: next, changed }
}

/**
 * Best-effort migration for raw JSON read from old files, backups, caches and
 * imports. Invalid shapes are left for the strict document validator to report.
 */
export function migrateGlossaryDocumentIds(value: unknown): { value: unknown; changed: boolean } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { value, changed: false }
  const document = value as { entries?: unknown }
  if (!Array.isArray(document.entries)) return { value, changed: false }
  if (document.entries.some((entry) => !entry || typeof entry !== 'object' || Array.isArray(entry))) {
    return { value, changed: false }
  }
  const entries = document.entries as GlossaryEntry[]
  const { entries: migrated, changed } = ensureUniqueGlossaryIds(entries)
  if (!changed) return { value, changed: false }
  return { value: { ...(value as object), entries: migrated }, changed: true }
}

export function validateGlossaryDocument(value: unknown): string[] {
  if (!value || typeof value !== 'object') return ['document must be an object']
  const document = value as Partial<GlossaryDocument>
  const errors: string[] = []
  if (document.version !== 1) errors.push('version must be 1')
  if (!Number.isInteger(document.revision) || (document.revision ?? -1) < 0) {
    errors.push('revision must be a non-negative integer')
  }
  if (!Array.isArray(document.entries)) {
    errors.push('entries must be an array')
    return errors
  }
  if (document.entries.length > MAX_ENTRIES) errors.push(`entries must contain at most ${MAX_ENTRIES} items`)
  const ids = new Set<string>()
  for (const entry of document.entries) {
    if (!entry || typeof entry !== 'object') {
      errors.push('each entry must be an object')
      continue
    }
    if (typeof entry.id !== 'string' || entry.id.length === 0) {
      errors.push('entry id is required')
    } else if (ids.has(entry.id)) {
      errors.push(`duplicate entry id: ${entry.id}`)
    } else {
      ids.add(entry.id)
    }
    if (typeof entry.canonical !== 'string' || entry.canonical.trim().length === 0) {
      errors.push('entry canonical is required')
    }
    if (!Array.isArray(entry.variants) || entry.variants.length > MAX_VARIANTS) {
      errors.push(`entry variants must contain at most ${MAX_VARIANTS} items`)
    }
  }
  return errors
}

/**
 * Add a candidate term to a glossary without mutating the input.
 * Existing canonical terms are case-insensitively merged; variants keep their first spelling.
 */
export function mergeCandidate(
  entries: readonly GlossaryEntry[],
  candidate: GlossaryCandidate,
  now = new Date().toISOString()
): GlossaryEntry[] {
  const canonical = candidate.canonical.trim()
  if (canonical.length === 0) throw new Error('canonical term is required')

  const variants = candidate.variants
    .map((variant) => variant.trim())
    .filter((variant) => variant.length > 0)
  if (variants.length === 0) throw new Error('at least one variant is required')
  if (variants.length > MAX_VARIANTS) {
    throw new Error(`variants must contain at most ${MAX_VARIANTS} items`)
  }

  const existingIndex = entries.findIndex((entry) => compareTerm(entry.canonical, canonical))
  if (existingIndex === -1 && entries.length >= MAX_ENTRIES) {
    throw new Error(`entries must contain at most ${MAX_ENTRIES} items`)
  }

  if (existingIndex === -1) {
    const used = new Set(entries.map((entry) => entry.id))
    return [
      ...entries,
      {
        id: uniqueId(canonical, used),
        canonical,
        variants,
        source: candidate.source ?? 'learned',
        confidence: candidate.confidence ?? 0.5,
        seen: 0,
        createdAt: now,
        updatedAt: now
      }
    ]
  }

  const existing = entries[existingIndex]!
  const mergedVariants = [...existing.variants]
  for (const variant of variants) {
    if (!mergedVariants.some((known) => compareTerm(known, variant))) {
      mergedVariants.push(variant)
    }
  }
  if (mergedVariants.length > MAX_VARIANTS) {
    throw new Error(`variants must contain at most ${MAX_VARIANTS} items`)
  }

  return entries.map((entry, index) => index === existingIndex
    ? { ...entry, variants: mergedVariants, updatedAt: now }
    : entry)
}
