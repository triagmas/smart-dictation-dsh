import { readFile } from 'node:fs/promises'
import { gunzipSync } from 'node:zlib'
import type { ProviderRecognizer } from './provider'
import type { TinyAsrPaths } from './tinyasr-provider'
import { decodeWav } from './wav'

const CHUNK_SAMPLES = 80_000
const ERR_BUF_SIZE = 512
const PARA_ERR_BUF_SIZE = 256
const MAX_AUDIO_SAMPLES = 120 * 16000
const MODEL_LANGUAGES = ['ru', 'en', 'uk'] as const

interface TinyAsrWasm {
  memory: WebAssembly.Memory
  tinyasr_alloc(size: number): number
  tinyasr_dealloc(ptr: number, size: number): void
  tinyasr_load(asr: number, asrLen: number, vad: number, vadLen: number, err: number, errLen: number): number
  tinyasr_free(model: number): void
  tinyasr_lang_count(model: number): number
  tinyasr_lang(model: number, index: number): number
  tinyasr_file_new(model: number, lang: number, beam: number, err: number, errLen: number): number
  tinyasr_file_push(file: number, pcm: number, samples: number): void
  tinyasr_file_finish(file: number): void
  tinyasr_file_next(file: number): number
  tinyasr_file_free(file: number): void
  tinyasr_set_para?(model: number, para: number, paraLen: number, err: number, errLen: number): number
}

export interface TinyAsrRecognizerOptions {
  /** Full-context beam width: 1 = greedy/fastest, 4 = library default and most accurate. */
  beam?: number
  /** Accepted for parity with the GigaAM config; the vendored wasm build runs on the caller thread. */
  threads?: number
}

function readCString(x: TinyAsrWasm, ptr: number): string | null {
  if (!ptr) return null
  const bytes = new Uint8Array(x.memory.buffer)
  let end = ptr
  while (bytes[end] !== 0) end += 1
  return new TextDecoder().decode(bytes.subarray(ptr, end))
}

/** Join word pieces returned by tinyasr_file_next without doubling spaces at boundaries. */
export function joinTinyAsrPieces(pieces: readonly string[]): string {
  let out = ''
  for (const piece of pieces) {
    if (!piece) continue
    if (!out) {
      out = piece
      continue
    }
    const last = out.charCodeAt(out.length - 1)
    const first = piece.charCodeAt(0)
    const lastIsSpace = last === 32 || last === 10 || last === 13 || last === 9
    const firstIsSpace = first === 32 || first === 10 || first === 13 || first === 9
    out += lastIsSpace || firstIsSpace ? piece : ` ${piece}`
  }
  return out
}

async function readGunzipped(path: string): Promise<Buffer> {
  return gunzipSync(await readFile(path))
}

/**
 * One TinyASR recognizer backed by the vendored single-thread SIMD wasm build.
 * Calls are synchronous inside wasm; the provider serializes them and checks the
 * abort signal around each call.
 */
export class TinyAsrRecognizer implements ProviderRecognizer {
  private closed = false

  private constructor(
    private readonly x: TinyAsrWasm,
    private readonly modelPtr: number,
    private readonly beam: number
  ) {}

  static async create(paths: TinyAsrPaths, options: TinyAsrRecognizerOptions = {}): Promise<TinyAsrRecognizer> {
    const beam = options.beam ?? 4
    if (!Number.isInteger(beam) || beam < 0) throw new Error('TinyASR beam must be a non-negative integer')
    const [wasmBytes, modelBytes, vadBytes, paraBytes] = await Promise.all([
      readFile(paths.wasm),
      readGunzipped(paths.model),
      readGunzipped(paths.vad),
      readFile(paths.para).then((raw) => gunzipSync(raw)).catch(() => undefined)
    ])

    let module: WebAssembly.Module
    try {
      module = new WebAssembly.Module(wasmBytes)
    } catch (error) {
      throw new Error(`TinyASR wasm is invalid: ${error instanceof Error ? error.message : String(error)}`)
    }
    for (const parameter of WebAssembly.Module.imports(module)) {
      if (parameter.module !== 'env' || parameter.name !== 'now') {
        throw new Error(`TinyASR wasm has unsupported import ${parameter.module}.${parameter.name}`)
      }
    }
    const instance = new WebAssembly.Instance(module, {
      env: { now: () => performance.now() / 1000 }
    })
    const x = instance.exports as unknown as TinyAsrWasm
    for (const name of [
      'memory', 'tinyasr_alloc', 'tinyasr_dealloc', 'tinyasr_load', 'tinyasr_free',
      'tinyasr_file_new', 'tinyasr_file_push', 'tinyasr_file_finish', 'tinyasr_file_next', 'tinyasr_file_free'
    ] as const) {
      if (!(name in x)) throw new Error(`TinyASR wasm is missing export ${name}`)
    }

    const allocate = (bytes: Uint8Array): number => {
      const pointer = x.tinyasr_alloc(bytes.byteLength)
      if (!pointer) throw new Error(`TinyASR wasm is out of memory for ${bytes.byteLength} bytes`)
      // Recreate the view after alloc: growth detaches earlier views.
      new Uint8Array(x.memory.buffer, pointer, bytes.byteLength).set(bytes)
      return pointer
    }

    let modelPtr = 0
    let modelInput = 0
    let vadInput = 0
    let paraInput = 0
    let errPtr = 0
    let paraErrPtr = 0
    try {
      modelInput = allocate(modelBytes)
      vadInput = allocate(vadBytes)
      errPtr = x.tinyasr_alloc(ERR_BUF_SIZE)
      if (!errPtr) throw new Error('TinyASR wasm is out of memory for the error buffer')
      new Uint8Array(x.memory.buffer)[errPtr] = 0
      modelPtr = x.tinyasr_load(
        modelInput, modelBytes.byteLength,
        vadInput, vadBytes.byteLength,
        errPtr, ERR_BUF_SIZE
      )
      if (!modelPtr) {
        throw new Error(`TinyASR model could not be loaded: ${readCString(x, errPtr) ?? 'unknown error'}`)
      }
      if (paraBytes && x.tinyasr_set_para) {
        paraInput = allocate(paraBytes)
        paraErrPtr = x.tinyasr_alloc(PARA_ERR_BUF_SIZE)
        if (!paraErrPtr) throw new Error('TinyASR wasm is out of memory for the paragraph error buffer')
        new Uint8Array(x.memory.buffer)[paraErrPtr] = 0
        const ok = x.tinyasr_set_para(modelPtr, paraInput, paraBytes.byteLength, paraErrPtr, PARA_ERR_BUF_SIZE)
        if (!ok) {
          throw new Error(`TinyASR paragraph model could not be loaded: ${readCString(x, paraErrPtr) ?? 'unknown error'}`)
        }
      }
    } catch (error) {
      if (modelPtr) x.tinyasr_free(modelPtr)
      throw error
    } finally {
      if (modelInput) x.tinyasr_dealloc(modelInput, modelBytes.byteLength)
      if (vadInput) x.tinyasr_dealloc(vadInput, vadBytes.byteLength)
      if (paraInput && paraBytes) x.tinyasr_dealloc(paraInput, paraBytes.byteLength)
      if (errPtr) x.tinyasr_dealloc(errPtr, ERR_BUF_SIZE)
      if (paraErrPtr) x.tinyasr_dealloc(paraErrPtr, PARA_ERR_BUF_SIZE)
    }

    return new TinyAsrRecognizer(x, modelPtr, beam)
  }

  async transcribe(wav: Uint8Array, signal?: AbortSignal, language = 'ru'): Promise<string> {
    if (this.closed) throw new Error('TinyASR recognizer is closed')
    signal?.throwIfAborted()
    const code = language.toLowerCase()
    if (!(MODEL_LANGUAGES as readonly string[]).includes(code)) {
      throw new Error(`TinyASR does not support language: ${language}`)
    }
    const { samples } = decodeWav(wav)
    if (samples.length === 0) throw new Error('empty audio')
    if (samples.length > MAX_AUDIO_SAMPLES) throw new Error('TinyASR audio is longer than 120 seconds')
    const text = this.transcribePcm(samples, code)
    signal?.throwIfAborted()
    return text
  }

  private transcribePcm(samples: Float32Array, language: string): string {
    const x = this.x
    const langBytes = new TextEncoder().encode(`${language}\0`)
    let langPtr = 0
    let errPtr = 0
    let filePtr = 0
    let audioPtr = 0
    const chunkSamples = Math.min(CHUNK_SAMPLES, samples.length)
    const audioBytes = chunkSamples * 4
    const pieces: string[] = []

    const drain = (): void => {
      for (;;) {
        const jsonPtr = x.tinyasr_file_next(filePtr)
        if (!jsonPtr) break
        const json = readCString(x, jsonPtr)
        if (!json) continue
        let parsed: unknown
        try {
          parsed = JSON.parse(json)
        } catch {
          throw new Error('TinyASR returned invalid JSON')
        }
        if (!Array.isArray(parsed)) continue
        for (const item of parsed) {
          if (typeof item === 'object' && item !== null && 'text' in item && typeof item.text === 'string' && item.text.length > 0) {
            pieces.push(item.text)
          }
        }
      }
    }

    try {
      const allocate = (bytes: Uint8Array): number => {
        const pointer = x.tinyasr_alloc(bytes.byteLength)
        if (!pointer) throw new Error(`TinyASR wasm is out of memory for ${bytes.byteLength} bytes`)
        new Uint8Array(x.memory.buffer, pointer, bytes.byteLength).set(bytes)
        return pointer
      }
      langPtr = allocate(langBytes)
      errPtr = x.tinyasr_alloc(ERR_BUF_SIZE)
      if (!errPtr) throw new Error('TinyASR wasm is out of memory for the error buffer')
      new Uint8Array(x.memory.buffer)[errPtr] = 0
      filePtr = x.tinyasr_file_new(this.modelPtr, langPtr, this.beam, errPtr, ERR_BUF_SIZE)
      if (!filePtr) {
        throw new Error(`TinyASR file could not start: ${readCString(x, errPtr) ?? 'unknown error'}`)
      }
      audioPtr = x.tinyasr_alloc(audioBytes)
      if (!audioPtr) throw new Error('TinyASR wasm is out of memory for audio')
      for (let offset = 0; offset < samples.length; offset += chunkSamples) {
        const count = Math.min(chunkSamples, samples.length - offset)
        // A previous push may have grown wasm memory; recreate the view each time.
        new Float32Array(x.memory.buffer, audioPtr, count).set(samples.subarray(offset, offset + count))
        x.tinyasr_file_push(filePtr, audioPtr, count)
        drain()
      }
      x.tinyasr_file_finish(filePtr)
      drain()
      return joinTinyAsrPieces(pieces)
    } finally {
      if (filePtr) x.tinyasr_file_free(filePtr)
      if (audioPtr) x.tinyasr_dealloc(audioPtr, audioBytes)
      if (langPtr) x.tinyasr_dealloc(langPtr, langBytes.byteLength)
      if (errPtr) x.tinyasr_dealloc(errPtr, ERR_BUF_SIZE)
    }
  }

  async close(): Promise<void> {
    if (this.closed) return
    this.closed = true
    this.x.tinyasr_free(this.modelPtr)
  }
}
