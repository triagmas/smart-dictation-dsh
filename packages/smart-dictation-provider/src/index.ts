import { dirname, isAbsolute, join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { GIGAAM_ASSETS, GIGAAM_PREPROCESSOR_PATH } from './gigaam-assets'
import { ModelManager } from './model-manager'
import { GigaAmProvider } from './provider'
import { TinyAsrProvider } from './tinyasr-provider'
import { TINYASR_ASSETS, TINYASR_WASM_PATH } from './tinyasr-assets'
import { TinyAsrRecognizer } from './tinyasr'
import { applyGlossaryRemote } from './glossary-remote'

export { GIGAAM_ASSETS, GIGAAM_PREPROCESSOR_PATH, GIGAAM_REVISION } from './gigaam-assets'
export { ModelManager, ModelPreparationError, type ModelAsset, type ModelSnapshot } from './model-manager'
export { GigaAmProvider, type GigaAmProviderOptions, type ProviderModelSource, type ProviderRecognizer } from './provider'
export { TinyAsrProvider, type TinyAsrProviderOptions, type TinyAsrPaths, type CreateTinyAsrRecognizer } from './tinyasr-provider'
export { TinyAsrRecognizer, type TinyAsrRecognizerOptions } from './tinyasr'
export { TINYASR_ASSETS, TINYASR_WASM_PATH, TINYASR_REVISION } from './tinyasr-assets'
export { GigaAmRecognizer, type GigaAmPaths, type GigaAmRecognizerOptions } from './recognizer'
export { GlossaryStore, GlossaryConflictError, GlossaryCorruptError, GlossaryValidationError } from './glossary-store'
export { GlossaryRemote, applyGlossaryRemote, type GlossaryRemoteConfig } from './glossary-remote'
export { decodeWav, type DecodedWav } from './wav'

export interface Config {
  dataRoot: string
  glossaryRoot: string
  threads: number
  /** Optional; defaults to the sibling `tinyasr` directory of `dataRoot`. */
  tinyasrRoot?: string
}

export const Config = z.object({
  dataRoot: z.string().min(1).required(),
  glossaryRoot: z.string().min(1).required(),
  threads: z.natural().min(1).max(32).default(4),
  tinyasrRoot: z.string()
})

export const name = 'smart-dictation'
export const inject = ['speechToText']

/**
 * Register the local GigaAM provider. Activation never downloads or loads a model;
 * the Settings UI starts preparation explicitly.
 */
export function apply(ctx: Context, config: Config): void {
  if (!isAbsolute(config.dataRoot)) throw new Error(`Smart Dictation data root must be absolute: ${config.dataRoot}`)
  if (!isAbsolute(config.glossaryRoot)) throw new Error(`Smart Dictation glossary root must be absolute: ${config.glossaryRoot}`)
  const tinyasrRoot = config.tinyasrRoot ?? join(dirname(config.dataRoot), 'tinyasr')
  if (!isAbsolute(tinyasrRoot)) throw new Error(`Smart Dictation TinyASR root must be absolute: ${tinyasrRoot}`)

  const model = new ModelManager({
    root: config.dataRoot,
    assets: GIGAAM_ASSETS,
    defaultSource: 'https://huggingface.co'
  })
  const provider = new GigaAmProvider({
    model,
    preprocessorPath: GIGAAM_PREPROCESSOR_PATH,
    threads: config.threads
  })
  const tinyasrModel = new ModelManager({
    root: tinyasrRoot,
    assets: TINYASR_ASSETS,
    defaultSource: 'https://huggingface.co'
  })
  const tinyasrProvider = new TinyAsrProvider({
    model: tinyasrModel,
    wasmPath: TINYASR_WASM_PATH,
    threads: config.threads
  })

  applyGlossaryRemote(ctx, { glossaryRoot: config.glossaryRoot })

  ctx.effect(() => {
    const unregisterGiga = ctx.speechToText.register(provider)
    const unregisterTiny = ctx.speechToText.register(tinyasrProvider)
    return async () => {
      await unregisterTiny()
      await unregisterGiga()
      await tinyasrProvider.close()
      await provider.close()
    }
  })
}
