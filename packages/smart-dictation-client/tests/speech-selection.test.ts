import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_SPEECH_SELECTION,
  getSpeechSelection,
  reconcileSpeechSelection,
  setSpeechSelection
} from '../src/speech-selection'

afterEach(() => {
  setSpeechSelection(DEFAULT_SPEECH_SELECTION)
  vi.unstubAllGlobals()
})

describe('speech selection', () => {
  it('defaults to gigaam-local and Russian', () => {
    expect(getSpeechSelection()).toEqual({ providerId: 'gigaam-local', language: 'ru' })
  })

  it('persists a provider/language choice', () => {
    const storage = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => { storage.set(key, value) }
    })
    setSpeechSelection({ providerId: 'tinyasr-local', language: 'en' })
    expect(getSpeechSelection()).toEqual({ providerId: 'tinyasr-local', language: 'en' })
  })

  it('moves to the first provider and a supported language when the saved choice is gone', () => {
    setSpeechSelection({ providerId: 'missing', language: 'de' })
    expect(reconcileSpeechSelection([
      { id: 'gigaam-local', languages: ['ru', 'auto'] }
    ])).toBe(true)
    expect(getSpeechSelection()).toEqual({ providerId: 'gigaam-local', language: 'ru' })
  })

  it('keeps a language change for the same provider', () => {
    setSpeechSelection({ providerId: 'tinyasr-local', language: 'ru' })
    expect(reconcileSpeechSelection([
      { id: 'tinyasr-local', languages: ['ru', 'en', 'auto'] }
    ])).toBe(false)
    expect(reconcileSpeechSelection([
      { id: 'tinyasr-local', languages: ['ru', 'en', 'auto'] }
    ])).toBe(false)
  })

  it('drops unsupported languages bought by an earlier provider', () => {
    setSpeechSelection({ providerId: 'tinyasr-local', language: 'en' })
    expect(reconcileSpeechSelection([
      { id: 'gigaam-local', languages: ['ru', 'auto'] },
      { id: 'tinyasr-local', languages: ['ru', 'en', 'auto'] }
    ])).toBe(false)
    setSpeechSelection({ providerId: 'gigaam-local', language: 'en' })
    expect(reconcileSpeechSelection([
      { id: 'gigaam-local', languages: ['ru', 'auto'] }
    ])).toBe(true)
    expect(getSpeechSelection()).toEqual({ providerId: 'gigaam-local', language: 'ru' })
  })
})
