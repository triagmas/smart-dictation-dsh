import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { joinTinyAsrPieces, TinyAsrRecognizer } from '../src/tinyasr'
import { TINYASR_WASM_PATH } from '../src/tinyasr-assets'

describe('joinTinyAsrPieces', () => {
  it('joins word pieces with single spaces and respects existing whitespace', () => {
    expect(joinTinyAsrPieces(['Привет', 'мир'])).toBe('Привет мир')
    expect(joinTinyAsrPieces(['Hello', ' world'])).toBe('Hello world')
    expect(joinTinyAsrPieces(['line', '\n', 'next'])).toBe('line\nnext')
    expect(joinTinyAsrPieces([])).toBe('')
  })
})

const fixture = process.env.TINYASR_FIXTURE_DIR
const model = fixture ? join(fixture, 'en-ru-uk.tzf.gz') : ''
const vad = fixture ? join(fixture, 'silero_vad.onnx.gz') : ''
const para = fixture ? join(fixture, 'tinypar.tpar.gz') : ''
const ruWav = fixture ? join(fixture, 'ru2-16k.wav') : ''
const enWav = fixture ? join(fixture, 'en.wav') : ''
const canRun = Boolean(fixture && existsSync(model) && existsSync(vad) && existsSync(para) && existsSync(ruWav) && existsSync(enWav))

describe.skipIf(!canRun)('TinyASR wasm integration', () => {
  it('loads the vendored wasm and transcribes Russian and English audio', async () => {
    const recognizer = await TinyAsrRecognizer.create({ wasm: TINYASR_WASM_PATH, model, vad, para }, { beam: 4 })
    try {
      const ru = await recognizer.transcribe(new Uint8Array(await readFile(ruWav)), undefined, 'ru')
      expect(ru.toLocaleLowerCase('ru-RU')).toMatch(/транзакц|платеж/u)
      const en = await recognizer.transcribe(new Uint8Array(await readFile(enWav)), undefined, 'en')
      expect(en.toLocaleLowerCase('en-US')).toMatch(/quilter/u)
      const aborted = new AbortController()
      aborted.abort()
      await expect(recognizer.transcribe(new Uint8Array(await readFile(ruWav)), aborted.signal, 'ru'))
        .rejects.toMatchObject({ name: 'AbortError' })
      await expect(recognizer.transcribe(new Uint8Array(await readFile(ruWav)), undefined, 'de'))
        .rejects.toThrow(/does not support/u)
    } finally {
      await recognizer.close()
    }
    await expect(recognizer.transcribe(new Uint8Array(await readFile(ruWav)), undefined, 'ru'))
      .rejects.toThrow(/closed/u)
  }, 60_000)
})
