import { fileURLToPath } from 'node:url'
import type { ModelAsset } from './model-manager'

/** Pinned TinyASR revision whose single-thread SIMD WebAssembly build is vendored here. */
export const TINYASR_REVISION = 'ded454fb883c967cbb970a866170ada4b7f85fc9'
/** Pinned Hugging Face model revision for the gzipped runtime files. */
export const TINYASR_HF_REVISION = '0b8ad96c026b90e3d47e20fa2b3d7b0c87a68239'

function urls(path: string): Record<string, string> {
  const hf = `TelegramMessenger/TinyASR/resolve/${TINYASR_HF_REVISION}/models/${path}`
  return {
    'https://huggingface.co': `https://huggingface.co/${hf}`,
    'https://hf-mirror.com': `https://hf-mirror.com/${hf}`,
    'https://raw.githubusercontent.com': `https://raw.githubusercontent.com/dkaraush/tinyasr/${TINYASR_REVISION}/models/${path}`
  }
}

/** Gzipped runtime files; the recognizer gunzips them in memory when it loads. */
export const TINYASR_ASSETS: readonly ModelAsset[] = [
  {
    filename: 'en-ru-uk.tzf.gz',
    bytes: 33_400_935,
    sha256: '5215d4e6c90b9c119f1267862d83833ba5b6ea9c28c5df4ebefe4265e26f2f53',
    urls: urls('en-ru-uk.tzf.gz')
  },
  {
    filename: 'silero_vad.onnx.gz',
    bytes: 1_936_861,
    sha256: '4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13',
    urls: urls('silero_vad.onnx.gz')
  },
  {
    filename: 'tinypar.tpar.gz',
    bytes: 714_826,
    sha256: 'cc84c450dd4e4fd84932e09f1e4154cced22ce2026a2e949d26ceeca072a4d50',
    urls: urls('tinypar.tpar.gz')
  }
]

export const TINYASR_WASM_PATH = fileURLToPath(
  new URL('../assets/tinyasr/tinyasr.wasm', import.meta.url)
)
