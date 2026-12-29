# @triagmas/dsh-smart-dictation

Installable DSH bundle for local Russian and English dictation with a personal glossary.

From npm:

```bash
dsh plugin --profile web add @triagmas/dsh-smart-dictation
```

Or from the GitHub Release:

```bash
dsh plugin --profile web add https://github.com/triagmas/smart-dictation-dsh/releases/download/v1.1.0/smart-dictation-dsh-bundle-1.1.0.tgz
```

Restart DSH after installation. The first dictation downloads the selected model to the DSH data
directory; later starts reuse it. Two local providers are included:

- **GigaAM v3** — Russian speech, ~225 MB, ONNX Runtime.
- **TinyASR (Telegram)** — Russian and English speech, ~36 MB, WebAssembly; pick the language in
  Settings → Smart Dictation.

No audio or transcript leaves the machine. Use the microphone in the composer, then edit and send as
usual. There is no auto-send. The **Settings → Smart Dictation** section selects the provider and
language, prepares the model, and manages the glossary.

Do not enable the experimental official Voice Input bundle at the same time: both register the
`speech-to-text` service row and would compete for the microphone provider.

## Requirements

- DSH `^0.4.0-rc.2` (`0.4.x`)
- Node.js 22.19+
- A working microphone and browser permission for the DSH Web origin
- ~400 MB free disk for GigaAM with `onnxruntime-node`, or ~100 MB for TinyASR

## Privacy

Audio is captured only while recording, sent to the local Host over the authenticated DSH API, and
kept in memory until transcription. Transcripts are inserted into the draft; they are not logged.
The glossary is stored in the DSH data directory and cached in browser storage for offline reading.

## License

MIT. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
