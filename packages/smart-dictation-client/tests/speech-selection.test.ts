import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_SPEECH_SELECTION,
  filterLocalProviders,
  getSpeechSelection,
  LOCAL_SPEECH_PROVIDER_IDS,
  reconcileSpeechSelection,
  resolveLocalSpeechRequest,
  setSpeechSelection
} from '../src/speech-selection'

afterEach(() => {
  setSpeechSelection(DEFAULT_SPEECH_SELECTION)
  vi.unstubAllGlobals()
  vi.resetModules()
})

describe('speech selection', () => {
  it('exposes only the two local providers', () => {
    expect(LOCAL_SPEECH_PROVIDER_IDS).toEqual(['gigaam-local', 'tinyasr-local'])
  })

  it('defaults to gigaam-local and Russian', () => {
    expect(getSpeechSelection()).toEqual({ providerId: 'gigaam-local', language: 'ru' })
  })

  it('persists a valid provider/language choice', () => {
    const storage = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => { storage.set(key, value) }
    })
    expect(setSpeechSelection({ providerId: 'tinyasr-local', language: 'en' })).toBe(true)
    expect(getSpeechSelection()).toEqual({ providerId: 'tinyasr-local', language: 'en' })
  })

  it('rejects unknown and remote providers without persisting them', () => {
    const storage = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => { storage.set(key, value) }
    })
    expect(setSpeechSelection({ providerId: 'cloud-synthetic', language: 'en' })).toBe(false)
    expect(setSpeechSelection({ providerId: 'tinyasr-local', language: 'de' })).toBe(false)
    expect(setSpeechSelection({ providerId: 'gigaam-local', language: 'en' })).toBe(false)
    expect(storage.size).toBe(0)
    expect(getSpeechSelection()).toEqual(DEFAULT_SPEECH_SELECTION)
  })

  it('ignores stale storage pointing at an unknown or remote provider', async () => {
    vi.stubGlobal('localStorage', {
      getItem: () => JSON.stringify({ providerId: 'cloud-remote', language: 'en' }),
      setItem: () => undefined
    })
    vi.resetModules()
    const fresh = await import('../src/speech-selection')
    expect(fresh.getSpeechSelection()).toEqual(DEFAULT_SPEECH_SELECTION)
  })

  it('never selects a remote provider even when it is first in the catalog', async () => {
    const storage = new Map<string, string>([[ 'dsh.smart-dictation.speech.v1', JSON.stringify({ providerId: 'cloud-remote', language: 'en' }) ]])
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => { storage.set(key, value) }
    })
    vi.resetModules()
    const fresh = await import('../src/speech-selection')
    const providers = [
      { id: 'cloud-synthetic', languages: ['ru', 'en'] },
      { id: 'gigaam-local', languages: ['ru', 'auto'] }
    ]
    expect(fresh.filterLocalProviders(providers)).toEqual([
      { id: 'gigaam-local', languages: ['ru', 'auto'] }
    ])
    expect(fresh.reconcileSpeechSelection(providers)).toBe(false)
    expect(fresh.getSpeechSelection()).toEqual({ providerId: 'gigaam-local', language: 'ru' })
    expect(JSON.parse(storage.get('dsh.smart-dictation.speech.v1')!).providerId).toBe('cloud-remote')
  })

  it('keeps the selection unchanged when no local provider is registered', () => {
    setSpeechSelection({ providerId: 'tinyasr-local', language: 'en' })
    expect(reconcileSpeechSelection([{ id: 'cloud-synthetic', languages: ['ru', 'en'] }])).toBe(false)
    expect(getSpeechSelection()).toEqual({ providerId: 'tinyasr-local', language: 'en' })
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

  it('drops unsupported languages from a provider that does not offer them', () => {
    setSpeechSelection({ providerId: 'tinyasr-local', language: 'en' })
    expect(reconcileSpeechSelection([
      { id: 'tinyasr-local', languages: ['ru', 'en', 'auto'] }
    ])).toBe(false)
    setSpeechSelection({ providerId: 'gigaam-local', language: 'en' })
    expect(setSpeechSelection({ providerId: 'gigaam-local', language: 'en' })).toBe(false)
    setSpeechSelection({ providerId: 'gigaam-local', language: 'ru' })
    expect(reconcileSpeechSelection([
      { id: 'gigaam-local', languages: ['ru', 'auto'] }
    ])).toBe(false)
  })

  it('resolves only catalogued local providers and languages', () => {
    const catalog = [
      { id: 'cloud-synthetic', languages: ['ru', 'en'] },
      { id: 'gigaam-local', languages: ['ru', 'auto'] },
      { id: 'tinyasr-local', languages: ['ru', 'en', 'auto'] }
    ]
    expect(resolveLocalSpeechRequest(catalog, { providerId: 'cloud-synthetic', language: 'ru' }, DEFAULT_SPEECH_SELECTION))
      .toMatchObject({ ok: false })
    expect(resolveLocalSpeechRequest(catalog, { providerId: 'gigaam-local', language: 'en' }, DEFAULT_SPEECH_SELECTION))
      .toMatchObject({ ok: false })
    expect(resolveLocalSpeechRequest(catalog, { providerId: 'tinyasr-local', language: 'en' }, DEFAULT_SPEECH_SELECTION))
      .toEqual({ ok: true, providerId: 'tinyasr-local', language: 'en' })
    expect(resolveLocalSpeechRequest([{ id: 'cloud-synthetic', languages: ['ru'] }], { providerId: 'gigaam-local' }, DEFAULT_SPEECH_SELECTION))
      .toMatchObject({ ok: false })
    expect(resolveLocalSpeechRequest(catalog, { providerId: 'gigaam-local', language: 'de' }, DEFAULT_SPEECH_SELECTION))
      .toMatchObject({ ok: false })
  })

  it('drops unsupported languages from the filtered catalog', () => {
    expect(filterLocalProviders([
      { id: 'gigaam-local', languages: ['ru', 'en', 'auto'] },
      { id: 'tinyasr-local', languages: ['de'] },
      { id: 'other', languages: ['ru'] }
    ])).toEqual([{ id: 'gigaam-local', languages: ['ru', 'auto'] }])
  })
})
