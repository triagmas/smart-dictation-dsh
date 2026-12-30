# @triagmas/dsh-smart-dictation

Installable DSH bundle for local Russian and English dictation with a personal glossary.

From npm:

```bash
dsh plugin --profile web add @triagmas/dsh-smart-dictation
```

Or from the GitHub Release:

```bash
dsh plugin --profile web add https://github.com/triagmas/smart-dictation-dsh/releases/download/v1.1.1/smart-dictation-dsh-bundle-1.1.1.tgz
```

Restart DSH after installation. The first dictation downloads the selected model to the DSH data
directory; later starts reuse it. Two local providers are included:

- **GigaAM v3** — Russian speech, ~225 MB, ONNX Runtime.
- **TinyASR (Telegram)** — Russian and English speech, ~36 MB, WebAssembly; pick the language in
  Settings → Smart Dictation.
- Models come from pinned Hugging Face/GitHub revisions and are verified by SHA-256. One Host process
  downloads at a time (lock), each download has a 10-minute timeout, temp files are unique, and at
  most three corrupt copies (`.bad-*`) are kept per asset. Existing files are re-hashed before a new
  recognition session binds to them.

Speech recognition runs on the DSH Host with no cloud speech API; audio is not written to disk by the
plugin. If the Web client is connected to a remote Host, audio is sent to that Host. Use the
microphone in the composer, then edit and send as usual. There is no auto-send; after a manual send
DSH handles the message normally, including any configured remote LLM. Only `gigaam-local` and
`tinyasr-local` are selectable and callable: an empty local catalog disables dictation instead of
falling back to another provider. The **Settings → Smart Dictation** section selects the provider and
language, prepares the model, manages the glossary, and can disable postprocessing.

Do not enable the experimental official Voice Input bundle at the same time: both register the
`speech-to-text` service row and would compete for the microphone provider.

## Requirements

- DSH `^0.4.0-rc.2` (`0.4.x`)
- Node.js 22.19+
- A working microphone and browser permission for the DSH Web origin
- ~400 MB free disk for GigaAM with `onnxruntime-node`, or ~100 MB for TinyASR

## Privacy

Audio is captured only while recording, sent to the DSH Host over the authenticated API, and kept in
memory until transcription. Transcripts are inserted into the draft; they are not logged by the
plugin. The glossary is stored in the DSH data directory and cached in full in browser storage for
offline reading; cache migration between profiles is scoped by the Host glossary root ID. The Host
keeps one backup (`glossary.bak.json`) and quarantined corrupt copies (`glossary.corrupt-*.json`)
that are not deleted automatically.

## Limitations

- GigaAM (ONNX) and TinyASR (WASM) run synchronously in the Host process, so inference blocks the
  Host event loop and cancellation takes effect only after the current call finishes.
- Recordings are capped at 120 seconds.
- Real microphone capture and updated settings need a manual check in a browser.

## License

MIT. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
