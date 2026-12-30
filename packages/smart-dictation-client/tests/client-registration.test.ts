import { describe, expect, it, vi } from 'vitest'

vi.mock('@deepseek-ai/dsh-experimental-api-speech-to-text/remote', () => ({ TYPERT_REMOTE: {} }))
vi.mock('@triagmas/dsh-smart-dictation-provider/remote', () => ({ TYPERT_REMOTE: {} }))

import { apply } from '../src/client'

interface Registration {
  name: string
  key?: string
  id?: string
  inject?: () => unknown
}

function setup() {
  const registrations: Registration[] = []
  const injected: string[] = []
  const injections: { name: string; dispose: ReturnType<typeof vi.fn> }[] = []
  const services: string[] = []
  const context = {
    remote: {
      $mount: vi.fn(async () => vi.fn()),
      speech: {
        transcribe: vi.fn(),
        prepare: vi.fn(),
        catalog: vi.fn(async () => ({
          ok: true,
          value: {
            providers: [
              { id: 'gigaam-local', name: 'GigaAM v3 E2E CTC (INT8, local)', languages: ['ru', 'auto'], preparation: { phase: 'ready' } },
              { id: 'tinyasr-local', name: 'TinyASR (Telegram, RU/EN, local)', languages: ['ru', 'en', 'auto'], preparation: { phase: 'unprepared' } }
            ]
          }
        }))
      },
      glossary: {
        read: vi.fn(async () => ({ ok: true, value: { version: 1, revision: 0, entries: [{
          id: 'kubernetes', canonical: 'Kubernetes', variants: ['кубернетес'], source: 'manual',
          confidence: 1, seen: 1, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z'
        }] } })),
        replace: vi.fn()
      }
    },
    slots: {
      inject(name: string, callback: () => unknown) {
        injected.push(name)
        callback()
        const dispose = vi.fn()
        injections.push({ name, dispose })
        return { dispose }
      },
      register(options: Registration) {
        registrations.push(options)
        return { dispose: vi.fn() }
      }
    },
    effect: vi.fn((callback: () => () => void) => callback()),
    get: vi.fn(() => undefined),
    inject(names: readonly string[], callback: (scope: unknown) => unknown) {
      services.push(...names)
      const result = Promise.resolve(callback(context))
      return Object.assign(result, { dispose: vi.fn(async () => {}) })
    }
  }
  return { context, registrations, injected, services }
}

describe('client registration', () => {

  it('filters the shared catalog to the two local providers only', async () => {
    const { context, registrations } = setup()
    context.remote.speech.catalog.mockResolvedValue({
      ok: true,
      value: {
        providers: [
          { id: 'cloud-synthetic', name: 'Cloud', languages: ['ru', 'en'], preparation: { phase: 'ready' } },
          { id: 'gigaam-local', name: 'GigaAM', languages: ['ru', 'en', 'auto'], preparation: { phase: 'ready' } },
          { id: 'tinyasr-local', name: 'TinyASR', languages: ['ru', 'en', 'auto'], preparation: { phase: 'unprepared' } }
        ]
      }
    })
    const dispose = await apply(context as never)
    const actions = registrations.find((item) => item.name === 'settings.section')?.inject?.() as {
      speechModels(): Promise<Array<{ id: string; languages: string[] }>>
      prepareModel(id: string): Promise<void>
    }
    const models = await actions.speechModels()
    expect(models.map((item) => item.id)).toEqual(['gigaam-local', 'tinyasr-local'])
    expect(models[0]!.languages).toEqual(['ru'])
    await expect(actions.prepareModel('cloud-synthetic')).rejects.toThrow(/локальный/iu)
    expect(context.remote.speech.prepare).not.toHaveBeenCalled()
    await dispose()
  })

  it('refuses to transcribe with a remote or unsupported request before calling the Host', async () => {
    const { context, registrations } = setup()
    context.remote.speech.catalog.mockResolvedValue({
      ok: true,
      value: {
        providers: [
          { id: 'cloud-synthetic', name: 'Cloud', languages: ['ru', 'en'], preparation: { phase: 'ready' } },
          { id: 'gigaam-local', name: 'GigaAM', languages: ['ru', 'auto'], preparation: { phase: 'ready' } },
          { id: 'tinyasr-local', name: 'TinyASR', languages: ['ru', 'en', 'auto'], preparation: { phase: 'ready' } }
        ]
      }
    })
    const dispose = await apply(context as never)
    const actions = registrations.find((item) => item.name === 'conversation.input.activity')?.inject?.() as {
      transcribe(request: { audioBase64: string; providerId?: string; language?: string }): Promise<{ ok: boolean }>
    }
    const remote = context.remote.speech.transcribe
    await expect(actions.transcribe({ audioBase64: 'AQID', providerId: 'cloud-synthetic', language: 'ru' }))
      .resolves.toMatchObject({ ok: false })
    await expect(actions.transcribe({ audioBase64: 'AQID', providerId: 'gigaam-local', language: 'en' }))
      .resolves.toMatchObject({ ok: false })
    expect(remote).not.toHaveBeenCalled()

    remote.mockResolvedValueOnce({ ok: true, value: { text: 'hello' } })
    await expect(actions.transcribe({ audioBase64: 'AQID', providerId: 'tinyasr-local', language: 'en' }))
      .resolves.toMatchObject({ ok: true })
    expect(remote).toHaveBeenCalledWith(
      { audioBase64: 'AQID', providerId: 'tinyasr-local', language: 'en' },
      undefined
    )
    remote.mockClear()

    context.remote.speech.catalog.mockResolvedValue({
      ok: false, error: { message: 'catalog unavailable' }
    } as never)
    await expect(actions.transcribe({ audioBase64: 'AQID', providerId: 'gigaam-local', language: 'ru' }))
      .resolves.toMatchObject({ ok: false })
    expect(remote).not.toHaveBeenCalled()

    context.remote.speech.catalog.mockResolvedValue({
      ok: true,
      value: { providers: [{ id: 'cloud-synthetic', name: 'Cloud', languages: ['ru'], preparation: { phase: 'ready' } }] }
    })
    await expect(actions.transcribe({ audioBase64: 'AQID', providerId: 'gigaam-local', language: 'ru' }))
      .resolves.toMatchObject({ ok: false })
    expect(remote).not.toHaveBeenCalled()
    await dispose()
  })
  it('adds a Smart Dictation page to Settings', async () => {
    const { context, registrations, injected, services } = setup()
    const dispose = await apply(context as never)
    expect(services).toEqual(['remote:speech', 'remote:glossary'])
    expect(injected).toContain('settings.section')
    expect(registrations).toContainEqual(expect.objectContaining({
      name: 'settings.section',
      id: 'smart-dictation',
      label: 'Smart Dictation'
    }))
    const actions = registrations.find((item) => item.name === 'settings.section')?.inject?.() as {
      glossary: { current: { document: { entries: { canonical: string }[] } } }
    } | undefined
    expect(actions?.glossary.current.document.entries.map((entry) => entry.canonical)).toEqual(['Kubernetes'])
    await dispose()
  })

  it('keeps the bundle page configuration entry', async () => {
    const { context, registrations } = setup()
    const dispose = await apply(context as never)
    expect(registrations).toContainEqual(expect.objectContaining({
      name: 'plugins.bundle.config',
      key: '@triagmas/dsh-smart-dictation'
    }))
    await dispose()
  })
})
