import { processTranscript, type GlossaryEntry, type ProcessResult } from '@smart-dictation/core'
import { base64Wav } from './recorder'
import {
  DEFAULT_SPEECH_SELECTION,
  isLocalSpeechProviderId,
  providerAcceptsLanguage
} from './speech-selection'

export interface InsertionActions {
  captureInsertion(): unknown
  insertText(text: string, span: unknown): boolean
}

export interface SpeechRequest {
  audioBase64: string
  language?: string
  providerId?: string
}

export type SpeechTranscriber = (
  request: SpeechRequest,
  signal?: AbortSignal
) => Promise<
  | { ok: true; value: { text: string } }
  | { ok: false; error: { message: string } }
>

export interface DictationInsertion {
  readonly draftBefore: string
  readonly start: number
  readonly end: number
  readonly draftRev?: number
}

export type DictationOutcome =
  | {
      status: 'inserted'
      text: string
      raw: string
      changes: ProcessResult['changes']
      replacements: number
      dictionarySource: string
      insertion: DictationInsertion
    }
  | { status: 'pending'; text: string; raw: string; changes: ProcessResult['changes']; replacements: number; dictionarySource: string }
  | { status: 'empty' }
  | { status: 'cancelled' }
  | { status: 'failed'; message: string }

export interface DictationSelection {
  providerId?: string
  language?: string
}

export interface DictationControllerOptions {
  insert: InsertionActions
  transcribe: SpeechTranscriber
  glossary?: () => readonly GlossaryEntry[]
  glossarySource?: () => string
  selection?: () => DictationSelection
  draft?: () => string
  /** False inserts the raw ASR transcript without cleanup, glossary or repeat collapse. */
  postprocess?: () => boolean
}

function insertionForSpan(span: unknown, draftBefore: string): DictationInsertion {
  const value = typeof span === 'object' && span !== null
    ? span as { start?: unknown; end?: unknown; draftRev?: unknown }
    : {}
  return {
    draftBefore,
    start: typeof value.start === 'number' ? value.start : 0,
    end: typeof value.end === 'number' ? value.end : 0,
    ...typeof value.draftRev === 'number' ? { draftRev: value.draftRev } : {}
  }
}

/** Keeps the insertion span and a conflicting transcript until the user decides. */
export class DictationController {
  private readonly insertActions: InsertionActions
  private readonly transcribeSpeech: SpeechTranscriber
  private readonly glossaryEntries: () => readonly GlossaryEntry[]
  private readonly source: () => string
  private readonly selected: () => DictationSelection
  private readonly draft: (() => string) | undefined
  private readonly postprocess: (() => boolean) | undefined
  private span: unknown
  private hasSpan = false
  private draftBefore = ''
  private pendingText = ''
  private pendingOutcome: Extract<DictationOutcome, { status: 'pending' }> | undefined
  private cancelled = false

  constructor(options: DictationControllerOptions) {
    this.insertActions = options.insert
    this.transcribeSpeech = options.transcribe
    this.glossaryEntries = options.glossary ?? (() => [])
    this.source = options.glossarySource ?? (() => 'empty')
    this.selected = options.selection ?? (() => ({}))
    this.draft = options.draft
    this.postprocess = options.postprocess
  }

  get pending(): string {
    return this.pendingText
  }

  /** Draft revision captured by begin(); used to associate learning with one message. */
  get spanRevision(): number | undefined {
    if (typeof this.span !== 'object' || this.span === null) return undefined
    const revision = (this.span as { draftRev?: unknown }).draftRev
    return typeof revision === 'number' ? revision : undefined
  }

  begin(draft?: string): void {
    this.cancelled = false
    this.draftBefore = draft ?? this.draft?.() ?? ''
    this.span = this.insertActions.captureInsertion()
    this.hasSpan = true
  }

  cancel(): void {
    this.cancelled = true
    this.pendingText = ''
    this.pendingOutcome = undefined
    this.span = undefined
    this.hasSpan = false
    this.draftBefore = ''
  }

  async insert(wav: Uint8Array, signal?: AbortSignal): Promise<DictationOutcome> {
    if (this.cancelled || signal?.aborted) return { status: 'cancelled' }
    if (!this.hasSpan) this.begin()
    const selection = this.selected()
    const providerId = selection.providerId ?? DEFAULT_SPEECH_SELECTION.providerId
    const language = selection.language ?? DEFAULT_SPEECH_SELECTION.language
    if (!isLocalSpeechProviderId(providerId) || !providerAcceptsLanguage(providerId, language)) {
      return { status: 'failed', message: `Недопустимый локальный провайдер или язык: ${providerId}/${language}.` }
    }
    const result = await this.transcribeSpeech({
      audioBase64: base64Wav(wav),
      language,
      providerId
    }, signal)
    if (this.cancelled || signal?.aborted) return { status: 'cancelled' }
    if (!result.ok) return { status: 'failed', message: result.error.message }
    const raw = result.value.text
    const processed = this.postprocess?.() === false
      ? { raw, clean: raw.trim(), changes: [] as ProcessResult['changes'] }
      : processTranscript(raw, this.glossaryEntries())
    const text = processed.clean.trim()
    const fingerprint = {
      raw,
      changes: processed.changes,
      replacements: processed.changes.filter((change) => change.kind === 'glossary').length,
      dictionarySource: this.source()
    }
    if (text === '') return { status: 'empty' }
    if (this.cancelled || signal?.aborted) return { status: 'cancelled' }
    const span = this.span
    const insertion = insertionForSpan(span, this.draftBefore)
    if (!this.insertActions.insertText(text, span)) {
      this.pendingText = text
      this.pendingOutcome = { status: 'pending', text, ...fingerprint }
      this.span = undefined
      this.hasSpan = false
      return this.pendingOutcome
    }
    this.span = undefined
    this.hasSpan = false
    return { status: 'inserted', text, ...fingerprint, insertion }
  }

  retry(draft?: string): DictationOutcome | undefined {
    const pending = this.pendingOutcome
    if (pending === undefined) return undefined
    const span = this.insertActions.captureInsertion()
    const draftBefore = draft ?? this.draft?.() ?? ''
    if (!this.insertActions.insertText(pending.text, span)) return undefined
    const insertion = insertionForSpan(span, draftBefore)
    this.pendingText = ''
    this.pendingOutcome = undefined
    this.span = undefined
    this.hasSpan = false
    this.draftBefore = draftBefore
    return { ...pending, status: 'inserted', insertion }
  }
}
