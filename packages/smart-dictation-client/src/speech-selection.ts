/** Speech provider + language choice persisted in localStorage (cache; Host receives it per request). */
export interface SpeechSelection {
  readonly providerId: string
  readonly language: string
}

export const DEFAULT_SPEECH_SELECTION: SpeechSelection = {
  providerId: 'gigaam-local',
  language: 'ru'
}

const STORAGE_KEY = 'dsh.smart-dictation.speech.v1'

let current: SpeechSelection | undefined

function valid(value: unknown): value is SpeechSelection {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  return typeof record.providerId === 'string' && record.providerId.length > 0
    && typeof record.language === 'string' && record.language.length > 0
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
  if (current) return current
  const saved = stored()
  current = saved ? { ...saved } : { ...DEFAULT_SPEECH_SELECTION }
  return current
}

export function setSpeechSelection(selection: SpeechSelection): void {
  current = { providerId: selection.providerId, language: selection.language }
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(current))
  } catch {
    // Storage is only a cache; the in-memory selection still applies to this page.
  }
}

/**
 * Keep a selection compatible with the advertised providers and pick a language the
 * provider accepts. Returns true when the stored selection had to change.
 */
export function reconcileSpeechSelection(
  providers: readonly { id: string; languages: readonly string[] }[]
): boolean {
  const selected = getSpeechSelection()
  const provider = providers.find((item) => item.id === selected.providerId) ?? providers[0]
  if (!provider) return false
  const offered = provider.languages.filter((language) => language !== 'auto')
  const language = provider.languages.includes(selected.language)
    ? selected.language
    : offered[0] ?? 'auto'
  if (provider.id === selected.providerId && language === selected.language) return false
  setSpeechSelection({ providerId: provider.id, language })
  return true
}
