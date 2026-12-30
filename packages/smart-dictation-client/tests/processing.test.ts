import { describe, expect, it, vi } from 'vitest'
import { DictationController } from '../src/dictation'
import type { GlossaryEntry } from '@smart-dictation/core'

const entry: GlossaryEntry = {
  id: 'k8s', canonical: 'Kubernetes', variants: ['кубернетес'], source: 'manual',
  confidence: 1, seen: 0, createdAt: '2026-11-12T00:00:00.000Z', updatedAt: '2026-11-12T00:00:00.000Z'
}
const wav = new Uint8Array([1, 2, 3])

function actions() {
  return {
    calls: [] as string[],
    captureInsertion() { this.calls.push('capture'); return { at: 1 } },
    insertText(text: string) { this.calls.push(`insert:${text}`); return true }
  }
}

describe('processed dictation', () => {
  it('runs cleanup and glossary replacement and reports the dictionary source', async () => {
    const input = actions()
    const transcribe = vi.fn(async () => ({ ok: true as const, value: { text: 'ну  задеплой кубернетес' } }))
    const subject = new DictationController({
      insert: input,
      transcribe,
      glossary: () => [entry],
      glossarySource: () => 'host'
    })
    subject.begin()
    const outcome = await subject.insert(wav)
    expect(outcome).toMatchObject({
      status: 'inserted',
      text: 'задеплой Kubernetes',
      raw: 'ну  задеплой кубернетес',
      replacements: 1,
      dictionarySource: 'host'
    })
    expect(outcome.status === 'inserted' && outcome.changes.length).toBeGreaterThan(0)
    expect(input.calls.at(-1)).toBe('insert:задеплой Kubernetes')
  })

  it('keeps the raw transcript available for “show source”', async () => {
    const subject = new DictationController({
      insert: actions(),
      transcribe: async () => ({ ok: true, value: { text: 'сырой текст' } })
    })
    subject.begin()
    const outcome = await subject.insert(wav)
    expect(outcome.status === 'inserted' && outcome.raw).toBe('сырой текст')
  })
})

describe('dictation privacy and postprocessing controls', () => {
  it('never calls an unknown or remote provider', async () => {
    const transcribe = vi.fn(async () => ({ ok: true as const, value: { text: 'x' } }))
    const subject = new DictationController({
      insert: actions(),
      transcribe: transcribe as never,
      selection: () => ({ providerId: 'cloud-synthetic', language: 'ru' })
    })
    subject.begin()
    await expect(subject.insert(wav)).resolves.toMatchObject({ status: 'failed' })
    expect(transcribe).not.toHaveBeenCalled()
  })

  it('inserts the raw transcript when postprocessing is disabled', async () => {
    const input = actions()
    const subject = new DictationController({
      insert: input,
      transcribe: async () => ({ ok: true, value: { text: '  ну  задеплой кубернетес  ' } }),
      glossary: () => [entry],
      postprocess: () => false
    })
    subject.begin()
    await expect(subject.insert(wav)).resolves.toMatchObject({
      status: 'inserted', text: 'ну  задеплой кубернетес', raw: '  ну  задеплой кубернетес  '
    })
    expect(input.calls.at(-1)).toBe('insert:ну  задеплой кубернетес')
  })

  it('records the exact insertion span and draft for learning', async () => {
    const calls: string[] = []
    const insert = {
      captureInsertion: () => ({ start: 6, end: 6, draftRev: 4 }),
      insertText: (text: string) => { calls.push(text); return true }
    }
    const subject = new DictationController({
      insert,
      transcribe: async () => ({ ok: true, value: { text: 'привет' } })
    })
    subject.begin('старт ')
    const outcome = await subject.insert(wav)
    expect(outcome).toMatchObject({
      status: 'inserted',
      insertion: { draftBefore: 'старт ', start: 6, end: 6, draftRev: 4 }
    })
    expect(calls).toEqual(['привет'])
  })
})

describe('dictation cancellation', () => {
  it('does not insert a deferred response after the signal aborts', async () => {
    const input = actions()
    let resolve!: (value: { ok: true; value: { text: string } }) => void
    const pending = new Promise<{ ok: true; value: { text: string } }>((done) => { resolve = done })
    const subject = new DictationController({ insert: input, transcribe: () => pending })
    subject.begin()
    const controller = new AbortController()
    const job = subject.insert(wav, controller.signal)
    controller.abort()
    resolve({ ok: true, value: { text: 'привет' } })
    await expect(job).resolves.toEqual({ status: 'cancelled' })
    expect(input.calls).toEqual(['capture'])
  })

  it('does not insert a deferred response after cancel()', async () => {
    const input = actions()
    let resolve!: (value: { ok: true; value: { text: string } }) => void
    const pending = new Promise<{ ok: true; value: { text: string } }>((done) => { resolve = done })
    const subject = new DictationController({ insert: input, transcribe: () => pending })
    subject.begin()
    const job = subject.insert(wav)
    subject.cancel()
    resolve({ ok: true, value: { text: 'привет' } })
    await expect(job).resolves.toEqual({ status: 'cancelled' })
    expect(input.calls).toEqual(['capture'])
  })
})
