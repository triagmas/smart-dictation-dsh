# @triagmas/dsh-smart-dictation-client

DSH Web client for Smart Dictation.

- One fixed 28×28 microphone control in `conversation.input.activity`.
- Records 16 kHz mono PCM16 WAV, shows level in the same icon, never auto-sends.
- Cleans filler words conservatively, applies the personal glossary, and inserts editable text; the
  user can disable postprocessing to insert the raw transcript.
- Offers a confirmation card only after a term corrected inside the inserted fragment was sent
  successfully; the Host glossary is authoritative and the card's draft range is tracked by session.
- Selects only `gigaam-local` and `tinyasr-local`; a missing local provider disables dictation rather
  than calling another provider. The full glossary cache in `localStorage` is scoped to the Host
  glossary root for migration.
- Adds a dedicated Settings section with model preparation, glossary import/export, learning, and
  the postprocessing toggle.

## License

MIT.
