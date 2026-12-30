# @triagmas/dsh-smart-dictation-provider

Host-local speech recognition providers for the DSH `speech-to-text` service:

- **GigaAM v3 E2E CTC** (`gigaam-local`) — Russian, ONNX Runtime, ~225 MB INT8 model.
- **TinyASR** (`tinyasr-local`, Telegram's TinyASR) — Russian and English from the shared `en-ru-uk`
  pack, single-thread SIMD WebAssembly, ~36 MB of compressed model assets.

Both run on the DSH Host and call no cloud speech API; audio and transcripts are not written to disk
by the provider. Model files are downloaded once from pinned Hugging Face/GitHub revisions into the
DSH data directory, verified by SHA-256, and a corrupt cached file is replaced automatically. One
Host process downloads at a time under a lock; each asset download has a 10-minute timeout, unique
exclusive `.part` files, and at most three `.bad-*` copies per asset. Existing files are re-hashed
before a new ORT/WASM session binds to them. The provider also exposes the durable glossary through
the `glossary/read` and `glossary/replace` Typert remotes; the glossary root is 0700, the file 0600
when created, with one backup and quarantined corrupt copies that are not deleted automatically.

GigaAM ONNX and TinyASR WASM inference are synchronous in the Host process: abort is checked around
the call, not inside it, so cancellation and event-loop release happen after the current inference
finishes. Requests are validated (language, WAV size, 120-second sample cap) before model preparation
or sample allocation, and the pending queue is bounded.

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
  [TelegramMessenger/TinyASR](https://huggingface.co/TelegramMessenger/TinyASR) at pinned revision
  `0b8ad96c026b90e3d47e20fa2b3d7b0c87a68239` and verified by SHA-256.

## License

MIT. Third-party notices are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md); TinyASR assets
also carry `assets/tinyasr/NOTICE.md` and the Apache-2.0 license text.
