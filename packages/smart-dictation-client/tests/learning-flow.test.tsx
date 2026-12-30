import { describe, expect, it, vi } from 'vitest'
import { LearningController, type DictationRecord } from '../src/learning'
import type { GlossaryEntry } from '@smart-dictation/core'

const latency: GlossaryEntry = {
  id: 'latency', canonical: 'latency', variants: ['латентность'], source: 'manual',
  confidence: 1, seen: 0, createdAt: '2026-11-12T00:00:00Z', updatedAt: '2026-11-12T00:00:00Z'
}

function setup(entries: GlossaryEntry[] = [], enabled = true) {
  const replaced: GlossaryEntry[][] = []
  const glossary = {
    entries,
    replaceEntries: vi.fn(async (next: readonly GlossaryEntry[]) => {
      replaced.push([...next])
      return { document: { version: 1, revision: replaced.length, entries: [...next] } }
    })
  }
  const subject = new LearningController({ glossary, enabled: () => enabled, now: () => '2026-11-12T00:00:00Z' })
  return { subject, glossary, replaced }
}

const SESSION = 'session-1'

function record(overrides: Partial<DictationRecord> = {}): DictationRecord {
  return {
    raw: 'задеплой кубернетес',
    clean: 'задеплой кубернетес',
    draftRev: 1,
    sessionId: SESSION,
    insertion: { draftBefore: '', start: 0, end: 0, draftRev: 1 },
    ...overrides
  }
}

function observe(subject: LearningController, draft: string, phase: string, draftRev = 1, sessionId = SESSION) {
  subject.observe({ draft, draftRev, phase }, sessionId)
}

/** Simulate insertion, edit, send request and confirmed Host acceptance. */
function send(subject: LearningController, edited: string, recordValue = record()) {
  subject.recordDictation(recordValue)
  observe(subject, recordValue.clean, 'plain', 1)
  observe(subject, edited, 'plain', 2)
  observe(subject, edited, 'sending', 3)
}

describe('LearningController', () => {
  it('learns from the edited inserted fragment only after the Host accepts the send', () => {
    const { subject } = setup()
    send(subject, 'задеплой Kubernetes')
    expect(subject.current).toBeUndefined()
    observe(subject, '', 'plain', 4)
    expect(subject.current).toMatchObject({
      status: 'open',
      candidates: [{ canonical: 'Kubernetes', variants: ['кубернетес'] }]
    })
  })

  it('does not show a card when punctuation or an ordinary word changed', () => {
    const { subject } = setup()
    send(subject, 'задеплой кубернетес.')
    observe(subject, '', 'plain', 4)
    expect(subject.current).toBeUndefined()
  })

  it('does not learn before the send is confirmed or when the send fails', () => {
    const { subject } = setup()
    subject.recordDictation(record())
    observe(subject, 'задеплой кубернетес', 'plain', 1)
    observe(subject, 'задеплой Kubernetes', 'plain', 2)
    observe(subject, 'задеплой Kubernetes', 'sending', 3)
    expect(subject.current).toBeUndefined()
    // Failed/cancelled send restores the draft and keeps the pending record.
    observe(subject, 'задеплой Kubernetes', 'plain', 4)
    expect(subject.current).toBeUndefined()
    observe(subject, 'задеплой Kubernetes', 'plain', 5)
    observe(subject, 'задеплой Kubernetes', 'sending', 6)
    expect(subject.current).toBeUndefined()
    observe(subject, '', 'plain', 7)
    expect(subject.current?.candidates).toHaveLength(1)
  })

  it('requires matching prefix and suffix around the inserted span', () => {
    const { subject } = setup()
    const inserted = record({
      clean: 'кубернетес',
      insertion: { draftBefore: 'до  после', start: 3, end: 3, draftRev: 1 }
    })
    send(subject, 'до Kubernetes после', inserted)
    observe(subject, '', 'plain', 4)
    expect(subject.current?.candidates).toMatchObject([{ canonical: 'Kubernetes', variants: ['кубернетес'] }])
  })

  it('skips learning when text outside the insertion span was edited', () => {
    const { subject } = setup()
    const inserted = record({
      clean: 'кубернетес',
      insertion: { draftBefore: 'до  после', start: 3, end: 3, draftRev: 1 }
    })
    send(subject, 'потом Kubernetes после', inserted)
    observe(subject, '', 'plain', 4)
    expect(subject.current).toBeUndefined()
  })

  it('skips learning when the insertion span no longer aligns', () => {
    const { subject } = setup()
    const inserted = record({
      clean: 'кубернетес',
      insertion: { draftBefore: 'до  после', start: 3, end: 3, draftRev: 1 }
    })
    send(subject, 'до Kubernetes потом', inserted)
    observe(subject, '', 'plain', 4)
    expect(subject.current).toBeUndefined()
  })

  it('does not learn across sessions', () => {
    const { subject } = setup()
    subject.recordDictation(record())
    observe(subject, 'задеплой кубернетес', 'plain', 1)
    observe(subject, 'задеплой Kubernetes', 'plain', 2, 'session-2')
    observe(subject, 'задеплой Kubernetes', 'sending', 3, 'session-2')
    observe(subject, '', 'plain', 4, 'session-2')
    expect(subject.current).toBeUndefined()
  })

  it('binds a second dictation to its own insertion span', () => {
    const { subject } = setup()
    send(subject, 'задеплой Kubernetes')
    expect(subject.current).toBeUndefined()
    const second = record({
      raw: 'докер',
      clean: 'докер',
      insertion: { draftBefore: 'задеплой Kubernetes ', start: 20, end: 20, draftRev: 3 }
    })
    send(subject, 'задеплой Kubernetes Docker', second)
    observe(subject, '', 'plain', 8)
    expect(subject.current?.candidates).toMatchObject([{ canonical: 'Docker', variants: ['докер'] }])
  })

  it('does not learn a record without an insertion span', () => {
    const { subject } = setup()
    send(subject, 'задеплой Kubernetes', {
      raw: 'x', clean: 'задеплой кубернетес', sessionId: SESSION
    })
    observe(subject, '', 'plain', 4)
    expect(subject.current).toBeUndefined()
  })

  it('does not learn the same dictation twice', () => {
    const { subject } = setup()
    send(subject, 'задеплой Kubernetes')
    observe(subject, '', 'plain', 4)
    expect(subject.current).toBeDefined()
    subject.reject()
    observe(subject, 'Кубернетес Kubernetes', 'plain', 5)
    observe(subject, 'Кубернетес Kubernetes', 'sending', 6)
    observe(subject, '', 'plain', 7)
    expect(subject.current).toBeUndefined()
  })

  it('closes an older card when a new dictation starts', () => {
    const { subject } = setup()
    send(subject, 'задеплой Kubernetes')
    observe(subject, '', 'plain', 4)
    expect(subject.current).toBeDefined()
    subject.recordDictation(record({ raw: 'y', clean: 'привет', draftRev: 5 }))
    expect(subject.current).toBeUndefined()
  })

  it('accepts candidates into the glossary and rejects without writing', async () => {
    const { subject, replaced } = setup([latency])
    send(subject, 'задеплой Kubernetes')
    observe(subject, '', 'plain', 4)
    await subject.accept()
    expect(replaced).toHaveLength(1)
    expect(replaced[0]!.map((entry) => entry.canonical)).toEqual(['latency', 'Kubernetes'])
    expect(subject.current).toBeUndefined()
  })

  it('keeps the card open with the Host error', async () => {
    const { subject, glossary } = setup()
    glossary.replaceEntries.mockRejectedValueOnce(new Error('offline'))
    send(subject, 'задеплой Kubernetes')
    observe(subject, '', 'plain', 4)
    await subject.accept()
    expect(subject.current).toMatchObject({ status: 'error', error: 'offline' })
  })

  it('does not show a card when learning is disabled', () => {
    const { subject } = setup([], false)
    send(subject, 'задеплой Kubernetes')
    observe(subject, '', 'plain', 4)
    expect(subject.current).toBeUndefined()
  })
})
