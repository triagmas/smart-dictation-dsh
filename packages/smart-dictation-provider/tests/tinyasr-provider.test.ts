import { describe, expect, it, vi } from 'vitest'
import type { ProviderModelSource, ProviderRecognizer } from '../src/provider'
import type { ModelSnapshot } from '../src/model-manager'
import { TinyAsrProvider } from '../src/tinyasr-provider'

function pcm16(samples: number[]): Uint8Array {
  const data = Buffer.alloc(samples.length * 2)
  samples.forEach((sample, index) => data.writeInt16LE(sample, index * 2))
  const header = Buffer.alloc(44)
  header.write('RIFF', 0, 'ascii')
  header.writeUInt32LE(36 + data.length, 4)
  header.write('WAVE', 8, 'ascii')
  header.write('fmt ', 12, 'ascii')
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(1, 22)
  header.writeUInt32LE(16000, 24)
  header.writeUInt32LE(32000, 28)
  header.writeUInt16LE(2, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36, 'ascii')
  header.writeUInt32LE(data.length, 40)
  return new Uint8Array(Buffer.concat([header, data]))
}

function manager(overrides: Partial<ProviderModelSource> = {}): ProviderModelSource {
  let snapshot: ModelSnapshot = { state: 'ready' }
  return {
    snapshot: () => snapshot,
    subscribe: () => () => undefined,
    prepare: vi.fn(async () => undefined),
    cancel: vi.fn(async () => undefined),
    pathOf: (filename) => `/models/${filename}`,
    sources: () => ['https://huggingface.co', 'https://hf-mirror.com', 'https://raw.githubusercontent.com'],
    ...overrides
  }
}

function provider(source = manager(), text = 'привет') {
  const recognizer = {
    transcribe: vi.fn(async () => text),
    close: vi.fn(async () => undefined)
  }
  const createRecognizer = vi.fn(async () => recognizer as ProviderRecognizer)
  const subject = new TinyAsrProvider({
    model: source,
    wasmPath: '/assets/tinyasr/tinyasr.wasm',
    createRecognizer
  })
  return { subject, recognizer, createRecognizer }
}

describe('TinyAsrProvider', () => {
  it('exposes host-local Russian, English, and auto metadata', () => {
    const { subject } = provider()
    expect(subject.info.id).toBe('tinyasr-local')
    expect(subject.info.name).toContain('TinyASR')
    expect(subject.info.languages).toEqual(expect.arrayContaining(['ru', 'en', 'auto']))
    expect(subject.info.location).toBe('host-local')
    expect(subject.info.setupEstimate?.recommendedDiskBytes).toBeGreaterThan(0)
    expect(subject.info.downloadSources).toEqual([
      'https://huggingface.co', 'https://hf-mirror.com', 'https://raw.githubusercontent.com'
    ])
  })

  it('passes the selected language and model paths to the recognizer', async () => {
    const { subject, recognizer, createRecognizer } = provider()
    const result = await subject.transcribe({ audio: pcm16([1, 2, 3]), language: 'en' }, new AbortController().signal)
    expect(result.text).toBe('привет')
    expect(result.audioSeconds).toBeCloseTo(3 / 16000)
    expect(result.inferenceSeconds).toBeGreaterThanOrEqual(0)
    expect(createRecognizer).toHaveBeenCalledWith({
      wasm: '/assets/tinyasr/tinyasr.wasm',
      model: '/models/en-ru-uk.tzf.gz',
      vad: '/models/silero_vad.onnx.gz',
      para: '/models/tinypar.tpar.gz'
    }, { threads: 4 })
    expect(recognizer.transcribe).toHaveBeenCalledWith(expect.any(Uint8Array), expect.any(AbortSignal), 'en')
  })

  it('maps auto to Russian and rejects unsupported languages', async () => {
    const { subject, recognizer } = provider()
    await subject.transcribe({ audio: pcm16([1]), language: 'auto' }, new AbortController().signal)
    expect(recognizer.transcribe).toHaveBeenLastCalledWith(expect.any(Uint8Array), expect.any(AbortSignal), 'ru')
    await expect(subject.transcribe({ audio: pcm16([1]), language: 'de' }, new AbortController().signal))
      .rejects.toThrow(/unsupported language/u)
    expect(recognizer.transcribe).toHaveBeenCalledTimes(1)
  })

  it('rejects audio longer than 120 seconds before inference', async () => {
    const { subject, recognizer } = provider()
    const tooLong = pcm16(new Array(120 * 16000 + 1).fill(0))
    await expect(subject.transcribe({ audio: tooLong, language: 'ru' }, new AbortController().signal))
      .rejects.toThrow(/120/u)
    expect(recognizer.transcribe).not.toHaveBeenCalled()
  })

  it('prepares the model automatically before the first transcription', async () => {
    let state: ModelSnapshot = { state: 'unprepared' }
    const prepare = vi.fn(async () => { state = { state: 'ready' } })
    const source = manager({ snapshot: () => state, prepare })
    const { subject, recognizer } = provider(source)
    const result = await subject.transcribe({ audio: pcm16([1]), language: 'ru' }, new AbortController().signal)
    expect(prepare).toHaveBeenCalledOnce()
    expect(result.text).toBe('привет')
    expect(recognizer.transcribe).toHaveBeenCalledOnce()
  })

  it('reports a preparation failure before transcription', async () => {
    const source = manager({
      snapshot: () => ({ state: 'unprepared' }),
      prepare: vi.fn(async () => { throw new Error('download failed') })
    })
    const { subject, recognizer } = provider(source)
    await expect(subject.transcribe({ audio: pcm16([1]), language: 'ru' }, new AbortController().signal))
      .rejects.toThrow(/download failed/u)
    expect(recognizer.transcribe).not.toHaveBeenCalled()
  })

  it('serializes transcriptions on one wasm instance', async () => {
    let active = 0
    let peak = 0
    const gates: Array<() => void> = []
    const recognizer = {
      transcribe: vi.fn(async () => {
        active += 1
        peak = Math.max(peak, active)
        await new Promise<void>((resolve) => gates.push(resolve))
        active -= 1
        return 'ok'
      }),
      close: vi.fn(async () => undefined)
    }
    const subject = new TinyAsrProvider({
      model: manager(),
      wasmPath: '/wasm',
      createRecognizer: async () => recognizer
    })
    const first = subject.transcribe({ audio: pcm16([1]), language: 'ru' }, new AbortController().signal)
    const second = subject.transcribe({ audio: pcm16([1]), language: 'en' }, new AbortController().signal)
    await vi.waitFor(() => expect(gates.length).toBe(1))
    gates.shift()?.()
    await vi.waitFor(() => expect(gates.length).toBe(1))
    gates.shift()?.()
    await expect(Promise.all([first, second])).resolves.toHaveLength(2)
    expect(peak).toBe(1)
  })

  it('closes the recognizer and retries a failed creation', async () => {
    const { subject, recognizer } = provider()
    await subject.transcribe({ audio: pcm16([1]), language: 'ru' }, new AbortController().signal)
    await subject.close()
    expect(recognizer.close).toHaveBeenCalledOnce()

    const second = {
      transcribe: vi.fn(async () => 'ok'),
      close: vi.fn(async () => undefined)
    }
    let calls = 0
    const retry = new TinyAsrProvider({
      model: manager(),
      wasmPath: '/wasm',
      createRecognizer: async () => {
        calls += 1
        if (calls === 1) throw new Error('wasm failed to load')
        return second
      }
    })
    await expect(retry.transcribe({ audio: pcm16([1]), language: 'ru' }, new AbortController().signal))
      .rejects.toThrow(/wasm failed/u)
    await expect(retry.transcribe({ audio: pcm16([1]), language: 'ru' }, new AbortController().signal))
      .resolves.toMatchObject({ text: 'ok' })
    expect(calls).toBe(2)
  })
})

describe('TinyAsrProvider lifecycle and bounds', () => {
  it('rejects unsupported language and oversized audio before preparing the model', async () => {
    const prepare = vi.fn(async () => undefined)
    const source = manager({ snapshot: () => ({ state: 'unprepared' }), prepare })
    const { subject, createRecognizer } = provider(source)
    await expect(subject.transcribe({ audio: pcm16([1]), language: 'de' }, new AbortController().signal))
      .rejects.toThrow(/unsupported language/u)
    const tooLong = pcm16(new Array(120 * 16000 + 1).fill(0))
    await expect(subject.transcribe({ audio: tooLong, language: 'ru' }, new AbortController().signal))
      .rejects.toThrow(/120|too long/u)
    expect(prepare).not.toHaveBeenCalled()
    expect(createRecognizer).not.toHaveBeenCalled()
  })

  it('rejects new work when the bounded queue is full', async () => {
    const { subject } = provider()
    const signal = new AbortController().signal
    const pending = Array.from({ length: 4 }, () => subject.transcribe({ audio: pcm16([1]), language: 'ru' }, signal))
    await expect(subject.transcribe({ audio: pcm16([1]), language: 'ru' }, signal))
      .rejects.toThrow(/busy|queue/iu)
    await expect(Promise.all(pending)).resolves.toHaveLength(4)
  })

  it('close cancels in-flight preparation and closes a late recognizer', async () => {
    let rejectPrepare: ((error: Error) => void) | undefined
    const prepare = vi.fn(() => new Promise<void>((_resolve, reject) => { rejectPrepare = reject }))
    const cancel = vi.fn(async () => { rejectPrepare?.(new Error('preparation cancelled')) })
    const source = manager({ snapshot: () => ({ state: 'unprepared' }), prepare, cancel })
    const { subject, createRecognizer } = provider(source)
    const job = subject.transcribe({ audio: pcm16([1]), language: 'ru' }, new AbortController().signal)
    await vi.waitFor(() => expect(prepare).toHaveBeenCalled())
    const closing = subject.close()
    await expect(job).rejects.toThrow(/cancelled/u)
    await closing
    expect(createRecognizer).not.toHaveBeenCalled()
  })
})
