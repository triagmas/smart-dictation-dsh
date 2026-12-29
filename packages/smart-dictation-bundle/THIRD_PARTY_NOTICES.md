# Third-party notices

Smart Dictation is MIT-licensed. It downloads and runs the following third-party components locally.

## GigaAM v3

- Model: GigaAM v3 E2E CTC, SALUTE AI / T-Bank.
- Source: https://github.com/salute-developers/GigaAM
- ONNX conversion: https://huggingface.co/istupakov/gigaam-v3-onnx
- License: MIT (model card), https://huggingface.co/istupakov/gigaam-v3-onnx

## onnx-asr preprocessor

- `gigaam_v3.onnx` is taken from the `onnx-asr` Python package.
- Source: https://github.com/istupakov/onnx-asr
- License: MIT.

## ONNX Runtime

- `onnxruntime-node` is distributed under the MIT license.
- Source: https://github.com/microsoft/onnxruntime

## TinyASR

- Library and WebAssembly build: TinyASR, https://github.com/dkaraush/tinyasr, Apache-2.0.
- Model files, including the `en-ru-uk` pack (Russian, English, Ukrainian):
  https://huggingface.co/TelegramMessenger/TinyASR and https://github.com/dkaraush/tinyasr,
  Apache-2.0. Models were trained primarily on YODAS v3 (ESPnet,
  https://huggingface.co/datasets/espnet/yodas3, CC BY 3.0); see the dataset card for per-source
  attribution.
- Voice activity detection: Silero VAD, https://github.com/snakers4/silero-vad, MIT.
- The vendored `assets/tinyasr/tinyasr.wasm` is the single-thread SIMD WebAssembly build from the
  pinned TinyASR revision; see `assets/tinyasr/NOTICE.md` and `assets/tinyasr/LICENSE`.
