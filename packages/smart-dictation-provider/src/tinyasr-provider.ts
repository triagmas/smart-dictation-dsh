import type {
  SpeechInput,
  SpeechPreparation,
  SpeechPreparationOptions,
  SpeechPreparationState,
  SpeechProvider,
  SpeechProviderId,
  SpeechProviderInfo,
  Transcript
} from '@deepseek-ai/dsh-experimental-speech-to-text'
import type { ModelSnapshot } from './model-manager'
import type { ProviderModelSource, ProviderRecognizer } from './provider'
import { TinyAsrRecognizer } from './tinyasr'
import { decodeWav } from './wav'

const MAX_AUDIO_SECONDS = 120
const MAX_AUDIO_SAMPLES = MAX_AUDIO_SECONDS * 16000
const MAX_WAV_BYTES = 44 + MAX_AUDIO_SAMPLES * 2
const MAX_PENDING_JOBS = 4
const SUPPORTED_LANGUAGES = ['ru', 'en', 'auto'] as const

export interface TinyAsrPaths {
  wasm: string
  model: string
  vad: string
  para: string
}

export type CreateTinyAsrRecognizer = (
  paths: TinyAsrPaths,
  options: { threads: number }
) => Promise<ProviderRecognizer>

export interface TinyAsrProviderOptions {
  model: ProviderModelSource
  wasmPath: string
  threads?: number
  createRecognizer?: CreateTinyAsrRecognizer
}

function isAbort(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'name' in error && error.name === 'AbortError'
}

function abortError(): Error {
  const error = new Error('transcription aborted')
  error.name = 'AbortError'
  return error
}

/**
 * Host-local TinyASR provider (Telegram's INT4 Zipformer models). Supports Russian and
 * English from the shared en-ru-uk pack; transcription is serialized because one wasm
 * instance owns a single mutable model.
 */
export class TinyAsrProvider implements SpeechProvider {
  readonly info: SpeechProviderInfo
  readonly preparation: SpeechPreparation

  private readonly model: ProviderModelSource
  private readonly wasmPath: string
  private readonly threads: number
  private readonly createRecognizer: CreateTinyAsrRecognizer
  private recognizer: ProviderRecognizer | undefined
  private recognizerPromise: Promise<ProviderRecognizer> | undefined
  private tail: Promise<unknown> = Promise.resolve()
  private pendingJobs = 0
  private closed = false
  private preparing = false
  private prepareStartedAt = 0
  private phase: ModelSnapshot['state'] = 'unprepared'
  private phaseStartedAt = Date.now()

  constructor(options: TinyAsrProviderOptions) {
    this.model = options.model
    this.wasmPath = options.wasmPath
    this.threads = options.threads ?? 4
    this.createRecognizer = options.createRecognizer ?? (async (paths, settings) =>
      TinyAsrRecognizer.create(paths, { threads: settings.threads }))

    this.info = {
      id: 'tinyasr-local' as SpeechProviderId,
      name: 'TinyASR (Telegram, RU/EN, local)',
      location: 'host-local',
      languages: [...SUPPORTED_LANGUAGES],
      downloadSources: [...this.model.sources()],
      setupEstimate: {
        recommendedDiskBytes: 150 * 1024 * 1024,
        expectedMemoryBytes: 300 * 1024 * 1024,
        minimumMinutes: 1,
        maximumMinutes: 5
      }
    }

    this.preparation = {
      snapshot: () => this.preparationSnapshot(),
      subscribe: (listener) => this.model.subscribe(() => listener()),
      prepare: (options?: SpeechPreparationOptions) => { this.startPreparation(options) },
      cancel: async () => {
        await this.model.cancel()
        this.preparing = false
      }
    }
  }

  transcribe(input: SpeechInput, signal: AbortSignal): Promise<Transcript> {
    if (this.closed) return Promise.reject(new Error('TinyASR provider is closed'))
    if (signal.aborted) return Promise.reject(abortError())
    if (this.pendingJobs >= MAX_PENDING_JOBS) {
      return Promise.reject(new Error('TinyASR provider is busy: transcription queue is full'))
    }
    this.pendingJobs += 1
    const run = async (): Promise<Transcript> => {
      this.pendingJobs -= 1
      return await this.perform(input, signal)
    }
    const job = this.tail.then(run, run)
    this.tail = job.then(() => undefined, () => undefined)
    return job
  }

  async close(): Promise<void> {
    if (this.closed) return
    this.closed = true
    await this.model.cancel().catch(() => undefined)
    // Wait for active inference and queued jobs before freeing the wasm model;
    // queued jobs observe `closed` and reject without starting work.
    await this.tail.catch(() => undefined)
    const pending = this.recognizerPromise
    if (pending) await pending.catch(() => undefined)
    try {
      if (this.recognizer) await this.recognizer.close()
    } finally {
      this.recognizer = undefined
      this.recognizerPromise = undefined
    }
  }

  private startPreparation(options?: SpeechPreparationOptions): void {
    if (this.closed) return
    this.preparing = true
    this.prepareStartedAt = Date.now()
    const preparation = options?.downloadSource === undefined
      ? this.model.prepare()
      : this.model.prepare({ downloadSource: options.downloadSource })
    void preparation.catch(() => undefined).finally(() => {
      this.preparing = false
    })
  }

  private preparationSnapshot(): SpeechPreparationState {
    const model = this.model.snapshot()
    if (this.preparing && (model.state === 'unprepared' || model.state === 'ready')) {
      return { phase: 'checking', startedAt: this.prepareStartedAt, step: 'check' }
    }
    if (model.state !== this.phase) {
      this.phase = model.state
      this.phaseStartedAt = Date.now()
    }
    switch (model.state) {
      case 'checking':
        return { phase: 'checking', startedAt: this.phaseStartedAt, step: 'verify' }
      case 'downloading':
        return model.progress
          ? {
              phase: 'downloading',
              resource: model.progress.filename,
              completedBytes: model.progress.downloadedBytes,
              totalBytes: model.progress.totalBytes,
              step: 'model'
            }
          : { phase: 'downloading', resource: 'model', completedBytes: 0, step: 'model' }
      case 'loading':
        return { phase: 'loading', startedAt: this.phaseStartedAt, step: 'load' }
      case 'ready':
        return { phase: 'ready' }
      case 'failed':
        return { phase: 'failed', message: model.error?.message ?? 'model preparation failed' }
      case 'cancelled':
        return { phase: 'cancelled' }
      case 'unprepared':
      default:
        return { phase: 'unprepared' }
    }
  }

  private async perform(input: SpeechInput, signal: AbortSignal): Promise<Transcript> {
    if (this.closed) throw new Error('TinyASR provider is closed')
    if (signal.aborted) throw abortError()
    if (!(SUPPORTED_LANGUAGES as readonly string[]).includes(input.language)) {
      throw new Error(`unsupported language: ${input.language}`)
    }
    // Validate the request before touching the model or allocating audio samples.
    if (input.audio.byteLength > MAX_WAV_BYTES) throw new Error('audio is longer than 120 seconds')
    const { samples } = decodeWav(input.audio, MAX_AUDIO_SAMPLES)
    if (samples.length === 0) throw new Error('empty audio')
    if (this.closed) throw new Error('TinyASR provider is closed')
    if (signal.aborted) throw abortError()

    let preparedNow = false
    if (this.model.snapshot().state !== 'ready') {
      // Load on first use so dictation after a restart needs no separate manual step.
      this.preparing = true
      this.prepareStartedAt = Date.now()
      const onAbort = () => { void this.model.cancel().catch(() => undefined) }
      signal.addEventListener('abort', onAbort, { once: true })
      try {
        await this.model.prepare()
      } catch (error) {
        if (signal.aborted) throw abortError()
        throw error
      } finally {
        signal.removeEventListener('abort', onAbort)
        this.preparing = false
      }
      if (this.closed) throw new Error('TinyASR provider is closed')
      if (signal.aborted) throw abortError()
      if (this.model.snapshot().state !== 'ready') throw new Error('TinyASR model is not prepared')
      preparedNow = true
    }

    const recognizer = await this.ensureRecognizer(!preparedNow)
    if (this.closed) throw new Error('TinyASR provider is closed')
    if (signal.aborted) throw abortError()
    const startedAt = performance.now()
    const language = input.language === 'auto' ? 'ru' : input.language
    let text: string
    try {
      text = await recognizer.transcribe(input.audio, signal, language)
    } catch (error) {
      if (signal.aborted || isAbort(error)) throw error
      throw error
    }
    if (this.closed) throw new Error('TinyASR provider is closed')
    if (signal.aborted) throw abortError()
    const inferenceSeconds = (performance.now() - startedAt) / 1000
    return {
      text,
      audioSeconds: samples.length / 16000,
      inferenceSeconds
    }
  }

  private async ensureRecognizer(verifyModel: boolean): Promise<ProviderRecognizer> {
    if (this.closed) throw new Error('TinyASR provider is closed')
    if (this.recognizer) return this.recognizer
    if (!this.recognizerPromise) {
      const creation = (async () => {
        if (verifyModel) await this.model.verify?.()
        if (this.closed) throw new Error('TinyASR provider is closed')
        return await this.createRecognizer({
          wasm: this.wasmPath,
          model: this.model.pathOf('en-ru-uk.tzf.gz'),
          vad: this.model.pathOf('silero_vad.onnx.gz'),
          para: this.model.pathOf('tinypar.tpar.gz')
        }, { threads: this.threads })
      })().then(
        async (recognizer) => {
          if (this.closed) {
            await recognizer.close().catch(() => undefined)
            throw new Error('TinyASR provider is closed')
          }
          this.recognizer = recognizer
          return recognizer
        },
        (error: unknown) => {
          this.recognizerPromise = undefined
          throw error
        }
      ).catch((error: unknown) => {
        this.recognizerPromise = undefined
        throw error
      })
      this.recognizerPromise = creation
    }
    const recognizer = await this.recognizerPromise
    if (this.closed) throw new Error('TinyASR provider is closed')
    return recognizer
  }
}
