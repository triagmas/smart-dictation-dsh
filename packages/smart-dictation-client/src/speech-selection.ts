/** Speech provider + language choice persisted in localStorage (cache; Host receives it per request). */
export interface SpeechSelection {
  readonly providerId: string
  readonly language: string
}

/**
 * Smart Dictation promises local inference. Only these two Host-local providers
 * may be selected or called; anything else in the shared DSH speech catalog is
 * ignored, and an empty local catalog fails closed.
 */
export const LOCAL_SPEECH_PROVIDERS = {
  'gigaam-local': ['ru', 'auto'],
  'tinyasr-local': ['ru', 'en', 'auto']
} as const

export type LocalSpeechProviderId = keyof typeof LOCAL_SPEECH_PROVIDERS

export const LOCAL_SPEECH_PROVIDER_IDS = Object.keys(LOCAL_SPEECH_PROVIDERS) as LocalSpeechProviderId[]

export const DEFAULT_SPEECH_SELECTION: SpeechSelection = {
  providerId: 'gigaam-local',
  language: 'ru'
}

const STORAGE_KEY = 'dsh.smart-dictation.speech.v1'

let current: SpeechSelection | undefined

export interface SpeechProviderLike {
  readonly id: string
  readonly languages: readonly string[]
}

export function isLocalSpeechProviderId(value: string): value is LocalSpeechProviderId {
  return Object.hasOwn(LOCAL_SPEECH_PROVIDERS, value)
}

export function languagesForProvider(providerId: LocalSpeechProviderId): readonly string[] {
  return LOCAL_SPEECH_PROVIDERS[providerId]
}

export function providerAcceptsLanguage(providerId: string, language: string): boolean {
  return isLocalSpeechProviderId(providerId)
    && (LOCAL_SPEECH_PROVIDERS[providerId] as readonly string[]).includes(language)
}

function valid(value: unknown): value is SpeechSelection {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  return typeof record.providerId === 'string'
    && typeof record.language === 'string'
    && providerAcceptsLanguage(record.providerId, record.language)
}

function stored(): SpeechSelection | undefined {
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY)
    if (!raw) return undefined
    const parsed: unknown = JSON.parse(raw)
    return valid(parsed) ? parsed : undefined
  } catch {
    return undefined
  }
}

export function getSpeechSelection(): SpeechSelection {
  if (current && valid(current)) return current
  const saved = stored()
  current = saved ? { ...saved } : { ...DEFAULT_SPEECH_SELECTION }
  return current
}

/** Invalid or remote provider IDs are rejected and never persisted. */
export function setSpeechSelection(selection: SpeechSelection): boolean {
  if (!valid(selection)) return false
  current = { providerId: selection.providerId, language: selection.language }
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(current))
  } catch {
    // Storage is only a cache; the in-memory selection still applies to this page.
  }
  return true
}

/** Keep only the two Smart Dictation local providers and languages they advertise. */
export function filterLocalProviders<T extends SpeechProviderLike>(providers: readonly T[]): T[] {
  const local: T[] = []
  for (const provider of providers) {
    if (!isLocalSpeechProviderId(provider.id)) continue
    const supported = LOCAL_SPEECH_PROVIDERS[provider.id] as readonly string[]
    const languages = provider.languages.filter((language) => supported.includes(language))
    if (languages.length === 0) continue
    local.push({ ...provider, languages })
  }
  return local
}

/**
 * Resolve one transcription request against the advertised local catalog.
 * A stale selection, an unknown provider or an unsupported language fails
 * before any remote call; it never falls back to another speech provider.
 */
export function resolveLocalSpeechRequest(
  providers: readonly SpeechProviderLike[],
  request: { providerId?: string; language?: string },
  fallback: SpeechSelection = getSpeechSelection()
): { ok: true; providerId: LocalSpeechProviderId; language: string } | { ok: false; message: string } {
  const local = filterLocalProviders(providers)
  if (local.length === 0) {
    return { ok: false, message: 'Локальные провайдеры Smart Dictation не зарегистрированы.' }
  }
  const providerId = request.providerId ?? fallback.providerId
  if (!isLocalSpeechProviderId(providerId)) {
    return { ok: false, message: `Провайдер ${providerId} не входит в локальный набор Smart Dictation.` }
  }
  const provider = local.find((item) => item.id === providerId)
  if (!provider) {
    return { ok: false, message: `Локальный провайдер ${providerId} недоступен.` }
  }
  const language = request.language ?? fallback.language
  if (!providerAcceptsLanguage(providerId, language) || !provider.languages.includes(language)) {
    return { ok: false, message: `Язык ${language} не поддерживается провайдером ${providerId}.` }
  }
  return { ok: true, providerId, language }
}

/**
 * Keep a selection compatible with the advertised local providers and pick a
 * language the provider accepts. Returns true when the stored selection had to change.
 */
export function reconcileSpeechSelection(providers: readonly SpeechProviderLike[]): boolean {
  const local = filterLocalProviders(providers)
  if (local.length === 0) return false
  const selected = getSpeechSelection()
  let provider = local.find((item) => item.id === selected.providerId)
  if (!provider) {
    provider = local.find((item) => item.id === DEFAULT_SPEECH_SELECTION.providerId) ?? local[0]
  }
  if (!provider) return false
  const offered = provider.languages.filter((language) => language !== 'auto')
  const language = provider.languages.includes(selected.language)
    ? selected.language
    : offered[0] ?? provider.languages[0] ?? 'auto'
  if (provider.id === selected.providerId && language === selected.language) return false
  setSpeechSelection({ providerId: provider.id, language })
  return true
}
