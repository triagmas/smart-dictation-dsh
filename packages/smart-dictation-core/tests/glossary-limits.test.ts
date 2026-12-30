import { describe, expect, it } from 'vitest'
import { MAX_ENTRIES, MAX_VARIANTS, mergeCandidate, migrateGlossaryDocumentIds, validateGlossaryDocument } from '../src/glossary'
import type { GlossaryEntry } from '../src/glossary'

function entry(index: number): GlossaryEntry {
  return {
    id: `e${index}`,
    canonical: `Term${index}`,
    variants: [`term${index}`],
    source: 'manual',
    confidence: 1,
    seen: 0,
    createdAt: '2026-11-12T00:00:00Z',
    updatedAt: '2026-11-12T00:00:00Z'
  }
}

describe('glossary limits', () => {
  it('rejects an empty canonical term', () => {
    expect(() => mergeCandidate([], { canonical: '  ', variants: ['x'] }))
      .toThrow(/canonical/i)
  })

  it('rejects more than 32 variants', () => {
    expect(() => mergeCandidate([], {
      canonical: 'Kubernetes',
      variants: Array.from({ length: MAX_VARIANTS + 1 }, (_, index) => `v${index}`)
    })).toThrow(/variants/i)
  })

  it('rejects a new entry when 5000 already exist', () => {
    const entries = Array.from({ length: MAX_ENTRIES }, (_, index) => entry(index))
    expect(() => mergeCandidate(entries, { canonical: 'NewTerm', variants: ['newterm'] }))
      .toThrow(/entries/i)
  })

  it('merges variants without duplicates and preserves createdAt', () => {
    const before: GlossaryEntry[] = [{
      ...entry(1),
      canonical: 'Kubernetes',
      variants: ['кубернетес'],
      createdAt: '2020-01-01T00:00:00Z'
    }]
    const after = mergeCandidate(before, {
      canonical: 'Kubernetes',
      variants: ['Кубернетес', 'кубернетс']
    })
    expect(after).toHaveLength(1)
    expect(after[0]!.createdAt).toBe('2020-01-01T00:00:00Z')
    expect(after[0]!.variants).toEqual(['кубернетес', 'кубернетс'])
  })
})

describe('glossary entry ids', () => {
  it('gives C++, C# and C distinct stable ids', () => {
    let entries = mergeCandidate([], { canonical: 'C++', variants: ['си плюс плюс'] })
    entries = mergeCandidate(entries, { canonical: 'C#', variants: ['си шарп'] })
    entries = mergeCandidate(entries, { canonical: 'C', variants: ['си'] })
    const ids = entries.map((item) => item.id)
    expect(new Set(ids).size).toBe(3)
    expect(ids[0]).toMatch(/^c-[a-z0-9]+$/u)
    // Same canonical text produces the same id deterministically.
    expect(mergeCandidate([], { canonical: 'C++', variants: ['x'] })[0]!.id).toBe(ids[0])
    // Deleting one entry leaves the others.
    expect(entries.filter((item) => item.id !== ids[1]).map((item) => item.canonical)).toEqual(['C++', 'C'])
    expect(validateGlossaryDocument({ version: 1, revision: 0, entries })).toEqual([])
  })

  it('validates duplicate entry ids', () => {
    const first = mergeCandidate([], { canonical: 'Kubernetes', variants: ['кубернетес'] })[0]!
    const errors = validateGlossaryDocument({
      version: 1,
      revision: 0,
      entries: [first, { ...first, canonical: 'Docker', variants: ['докер'] }]
    })
    expect(errors).toContain('duplicate entry id: ' + first.id)
  })

  it('migrates legacy duplicate ids without losing variants or revision', () => {
    const legacy = {
      version: 1,
      revision: 7,
      entries: [
        { ...entry(1), id: 'c', canonical: 'C++', variants: ['си плюс плюс'], createdAt: '2020-01-01T00:00:00Z' },
        { ...entry(2), id: 'c', canonical: 'C#', variants: ['си шарп'], createdAt: '2020-01-02T00:00:00Z' }
      ]
    }
    const migrated = migrateGlossaryDocumentIds(legacy)
    expect(migrated.changed).toBe(true)
    const document = migrated.value as typeof legacy
    expect(document.revision).toBe(7)
    expect(new Set(document.entries.map((item) => item.id)).size).toBe(2)
    expect(document.entries.map((item) => [item.canonical, item.variants, item.createdAt])).toEqual([
      ['C++', ['си плюс плюс'], '2020-01-01T00:00:00Z'],
      ['C#', ['си шарп'], '2020-01-02T00:00:00Z']
    ])
    // Second migration is a no-op and ids are stable.
    expect(migrateGlossaryDocumentIds(document).changed).toBe(false)
  })
})
