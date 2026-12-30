import { extractLearningCandidates, mergeCandidate, type GlossaryEntry, type LearningCandidate } from '@smart-dictation/core'

export interface DraftStateLike {
  readonly draft: string
  readonly draftRev: number
  readonly phase: string
}

export interface DictationInsertionRecord {
  readonly draftBefore: string
  readonly start: number
  readonly end: number
  readonly draftRev?: number
}

export interface DictationRecord {
  readonly raw: string
  readonly clean: string
  readonly draftRev?: number
  readonly sessionId?: string
  /** Exact insertion span and the draft before it; learning is limited to this fragment. */
  readonly insertion?: DictationInsertionRecord
}

export interface LearningCardSnapshot {
  readonly candidates: readonly LearningCandidate[]
  readonly status: 'open' | 'saving' | 'error'
  readonly error?: string
}

export interface LearningGlossary {
  readonly entries: readonly GlossaryEntry[]
  replaceEntries(entries: readonly GlossaryEntry[]): Promise<unknown>
  /** Re-reads the Host and applies a delta; prevents lost concurrent edits. */
  updateEntries?(mutator: (entries: readonly GlossaryEntry[]) => readonly GlossaryEntry[]): Promise<unknown>
}

export interface LearningControllerOptions {
  glossary: LearningGlossary
  enabled: () => boolean
  now?: () => string
}

interface PendingSend {
  readonly final: string
  readonly sessionId: string | undefined
  readonly record: DictationRecord
}

/** Watches exactly one dictation until the next successful send, then asks before learning. */
export class LearningController {
  private readonly glossary: LearningGlossary
  private readonly enabled: () => boolean
  private readonly now: () => string
  private record: DictationRecord | undefined
  private lastState: DraftStateLike | undefined
  private pendingSend: PendingSend | undefined
  private card: LearningCardSnapshot | undefined
  private readonly listeners = new Set<() => void>()

  constructor(options: LearningControllerOptions) {
    this.glossary = options.glossary
    this.enabled = options.enabled
    this.now = options.now ?? (() => new Date().toISOString())
  }

  get current(): LearningCardSnapshot | undefined {
    return this.card
  }

  recordDictation(record: DictationRecord): void {
    this.record = record
    this.pendingSend = undefined
    this.set(undefined)
  }

  observe(state: DraftStateLike, sessionId?: string): void {
    const previous = this.lastState
    this.lastState = state

    if (this.pendingSend) {
      if (state.phase !== 'plain') return
      const pending = this.pendingSend
      this.pendingSend = undefined
      // The composer clears its draft only after the Host accepts the message.
      // A failed/cancelled send restores the draft; keep the record for a retry.
      if (state.draft !== '') return
      this.finishSend(pending, sessionId ?? pending.sessionId)
      return
    }

    if (previous === undefined || previous.phase !== 'plain' || state.phase !== 'sending') return
    const record = this.record
    if (record === undefined) return
    this.pendingSend = { final: previous.draft, sessionId, record }
  }

  async accept(): Promise<void> {
    const card = this.card
    if (card === undefined || card.status === 'saving') return
    this.set({ ...card, status: 'saving' })
    try {
      const apply = (source: readonly GlossaryEntry[]): GlossaryEntry[] => {
        let entries = [...source]
        for (const candidate of card.candidates) {
          entries = mergeCandidate(entries, candidate, this.now())
        }
        return entries
      }
      if (this.glossary.updateEntries) await this.glossary.updateEntries(apply)
      else await this.glossary.replaceEntries(apply(this.glossary.entries))
      this.set(undefined)
    } catch (error) {
      this.set({
        ...card,
        status: 'error',
        error: error instanceof Error ? error.message : 'Не удалось сохранить термин.'
      })
    }
  }

  reject(): void {
    this.set(undefined)
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private finishSend(pending: PendingSend, sessionId: string | undefined): void {
    const record = pending.record
    this.record = undefined
    if (!this.enabled()) return
    if (record.sessionId !== undefined && sessionId !== undefined && record.sessionId !== sessionId) return
    if (record.sessionId !== undefined && sessionId === undefined) return
    const insertion = record.insertion
    if (insertion === undefined) return
    const final = pending.final
    const before = insertion.draftBefore
    if (!Number.isInteger(insertion.start) || !Number.isInteger(insertion.end)) return
    if (insertion.start < 0 || insertion.end < insertion.start || insertion.end > before.length) return
    const prefix = before.slice(0, insertion.start)
    const suffix = before.slice(insertion.end)
    if (!final.startsWith(prefix) || !final.endsWith(suffix)) return
    if (final.length < prefix.length + suffix.length) return
    const fragment = final.slice(prefix.length, final.length - suffix.length)
    if (fragment === record.clean) return
    const candidates = extractLearningCandidates({
      clean: record.clean,
      final: fragment,
      existing: this.glossary.entries
    })
    if (candidates.length === 0) return
    this.set({ candidates, status: 'open' })
  }

  private set(card: LearningCardSnapshot | undefined): void {
    this.card = card
    for (const listener of this.listeners) listener()
  }
}
