# TinyASR assets

- `tinyasr.wasm` is the single-thread SIMD WebAssembly build from TinyASR revision
  `ded454fb883c967cbb970a866170ada4b7f85fc9`, https://github.com/dkaraush/tinyasr, Apache-2.0.
- Runtime model assets are downloaded on demand from https://huggingface.co/TelegramMessenger/TinyASR:
  `en-ru-uk.tzf.gz` (model), `silero_vad.onnx.gz` (Silero VAD, MIT), and `tinypar.tpar.gz`
  (paragraph model from TinyASR).

The `en-ru-uk` model was trained primarily on YODAS v3 (ESPnet, CC BY 3.0); see
https://huggingface.co/datasets/espnet/yodas3 for per-source attribution.
