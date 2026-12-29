# My GPU server (Cadence speech-to-text on Modal)

The open models that are too big for a phone or a browser, and that no free API serves with word
timestamps, run here on your own [Modal](https://modal.com) account. Modal's free **Starter** plan
includes **$30 of compute every month** (an L4 GPU costs about $0.74 an hour, so roughly 40 GPU
hours, or a few thousand songs, before you pay anything). Nothing is deployed until you run the
command below.

| Route | Model | What it is good for | GPU | Licence |
| --- | --- | --- | --- | --- |
| `/v1/whisper` | `openai/whisper-large-v3` | Whisper with real word timestamps (cross-attention alignment) | L4 | MIT |
| `/v1/cohere` | `CohereLabs/cohere-transcribe-2.0` | Most accurate open ASR model (14 languages), 10 ms word times | L4 | Apache-2.0 |
| `/v1/vibevoice` | `microsoft/VibeVoice-ASR-HF` | Long audio in one pass, who / when / what segments (words spread inside each segment) | L40S | MIT, but Microsoft says it is "for research and development purposes only" and does not recommend commercial use without further testing |
| `/v1/vocalparse` | `pymaster/VocalParse` | Singing transcription: lyrics + note lengths + tempo (times come from the notes; trained mostly on Chinese singing) | L4 | Apache-2.0 |
| `/v1/align` | Montreal Forced Aligner (Cohere aligner as backup) | Times the **official lyrics** against the audio, word by word | CPU (MFA) / L4 (Cohere) | MIT (MFA) |

Every route takes a multipart form (`file`, optional `language`, `prompt`, `lyrics`) with
`Authorization: Bearer <token>` and answers the app's common shape:
`{ model, text, language, words: [{ text, start, end }], segments: [...] }`.

## Deploy (one time, about 10 minutes)

```bash
pip install modal
modal setup                                   # opens the browser to sign in / create the free account
modal secret create cadence-stt CADENCE_STT_TOKEN="$(python -c 'import secrets; print(secrets.token_urlsafe(24))')"
modal deploy scripts/stt-server/modal_app.py  # prints https://<you>--cadence-stt-web.modal.run
```

Copy the token before you close the terminal (print it first with
`python -c 'import secrets; print(secrets.token_urlsafe(24))'` and paste it into the command if you
prefer): Modal does not show secret values again. To change it, run the `modal secret create` line
again with `--force` and update the token in Cadence.

Then in Cadence: **Settings → API keys → My GPU server**, paste the URL and the token, Save. The
picker now offers "My GPU server · …" models, "Free models first" uses the server's Whisper (and,
when the song's lyrics are known, the aligner first), and deep sync gets the server's Whisper,
Cohere and aligner as extra votes. On a server deployment of Cadence you can instead set the
environment secret `STT_SERVER="https://<you>--cadence-stt-web.modal.run <token>"`.

Check it: `curl https://<you>--cadence-stt-web.modal.run/health`

## Notes

- **First call is slow.** The first request to each route downloads the model into the
  `cadence-stt-cache` volume and loads it on a GPU (1–4 minutes; VibeVoice is a 7B model). After
  that a warm container answers in seconds and shuts down 5 minutes after the last request, so an
  idle server costs nothing.
- **Free credits.** Watch usage on the Modal dashboard; set a spending limit there if you add a card.
- **Montreal Forced Aligner** has English models baked in; other languages (`es`, `fr`, `de`, `it`,
  `pt`, `ru`, `ja`, `ko`, `zh`, …) download on first use. Singing is harder than speech for MFA, so the
  server uses a wide beam and falls back to Cohere's aligner (14 languages) when MFA cannot align.
  Isolated vocals align best.
- **VocalParse** works on 20-second windows and has no rest tokens, so its word times run from the
  start of each window and are approximate; the app's sync snaps them to the vocal onsets.
- **VibeVoice-ASR** gives segment times, not word times; the app spreads words inside each segment.
- Python helpers (no GPU needed) are tested with
  `python -m unittest discover -s scripts/stt-server -p 'test_*.py'`.
