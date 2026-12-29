# @triagmas/dsh-smart-dictation-provider

Host-local speech recognition providers for the DSH `speech-to-text` service:

- **GigaAM v3 E2E CTC** (`gigaam-local`) — Russian, ONNX Runtime, ~225 MB INT8 model.
- **TinyASR** (`tinyasr-local`, Telegram's TinyASR) — Russian and English from the shared `en-ru-uk`
  pack, single-thread SIMD WebAssembly, ~36 MB of compressed model assets.

Both keep audio and transcripts on the machine; no cloud API is called. Model files are downloaded
once into the DSH data directory, verified by SHA-256, and a corrupt cached file is replaced
automatically. The provider also exposes the durable glossary through the `glossary/read` and
`glossary/replace` Typert remotes.

## Configuration

```yaml
dataRoot: /absolute/path/to/gigaam-cache
tinyasrRoot: /absolute/path/to/tinyasr-cache   # optional; default: sibling tinyasr next to dataRoot
glossaryRoot: /absolute/path/to/glossary
threads: 4
```

`dataRoot`, `tinyasrRoot`, and `glossaryRoot` must be absolute. The bundle supplies them through
`dshHomePath`.

## Models and assets

- **GigaAM v3 E2E CTC**, SALUTE AI / T-Bank, MIT. ONNX conversion by
  [istupakov/gigaam-v3-onnx](https://huggingface.co/istupakov/gigaam-v3-onnx). The small front-end
  preprocessor (`assets/gigaam_v3.onnx`) ships in this package.
- **TinyASR**, [dkaraush/tinyasr](https://github.com/dkaraush/tinyasr), Apache-2.0. The single-thread
  SIMD wasm build (`assets/tinyasr/tinyasr.wasm`) ships in this package; the `en-ru-uk` model,
  Silero VAD (MIT), and paragraph model are downloaded from
  [TelegramMessenger/TinyASR](https://huggingface.co/TelegramMessenger/TinyASR) and verified by
  SHA-256.

## License

MIT. Third-party notices are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md); TinyASR assets
also carry `assets/tinyasr/NOTICE.md` and the Apache-2.0 license text.
