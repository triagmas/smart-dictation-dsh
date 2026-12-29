# Smart Dictation

Local Russian and English dictation for the DSH composer. Speech recognition, punctuation, glossary
correction and learning all run on your machine. English developer terms stay in Latin script.

## Install

From npm:

```bash
dsh plugin --profile web add @triagmas/dsh-smart-dictation
```

Or from the GitHub Release:

```bash
dsh plugin --profile web add https://github.com/triagmas/smart-dictation-dsh/releases/download/v1.1.0/smart-dictation-dsh-bundle-1.1.0.tgz
```

Restart DSH and allow microphone access for the DSH Web origin.

## Use

1. Click the microphone in the composer. The same icon stops recording; it never grows into a toolbar.
2. The recognised text is inserted into the draft. Check and edit it before sending.
3. Open **Settings → Smart Dictation** to choose the model and language, prepare the model,
   import/export the glossary, or disable learning.

Two local models are available:

- **GigaAM v3** — Russian speech (~225 MB), downloaded to the DSH data directory and verified on
  every start.
- **TinyASR (Telegram)** — Russian and English (~36 MB), WebAssembly inference. Pick `ru` or `en` in
  Settings; the first use downloads the model pack and support files.

## Glossary

The glossary starts with common developer terms (Kubernetes, Docker, TypeScript, C++, C#, PR, CI,
Codex, package.json and others). Variants you dictate are corrected automatically. Delete a term you
do not want.

After you edit a term in the draft and send the message, DSH may offer to remember the correction.
Nothing is learned without pressing **Да**. Learning can be disabled in Settings.

## Privacy

Audio is held in browser memory only for the active recording and sent to the local DSH Host. No cloud
speech API is used. The glossary lives in the DSH data directory; `localStorage` is only a cache.

## Requirements and limits

- DSH `^0.4.0-rc.2` (`0.4.x`), Node.js 22.19+.
- ~400 MB free disk for GigaAM with `onnxruntime-node`, or ~100 MB for TinyASR.
- GigaAM is Russian-only; choose TinyASR with language `en` for English speech.
- No auto-send, wake word, streaming subtitles, or speech synthesis.
- Do not enable the official experimental Voice Input bundle at the same time.
