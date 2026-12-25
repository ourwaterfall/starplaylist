"""
Cadence GPU transcription server on Modal (https://modal.com, Starter plan: $30 of free compute a
month). One URL, one token, one route per model; every route answers the app's common words + times
shape (see stt_shapes.py). Deploy:  modal deploy scripts/stt-server/modal_app.py  (README.md).

  POST /v1/whisper     openai/whisper-large-v3, word timestamps (transformers, cross-attention DTW)  L4
  POST /v1/cohere      CohereLabs/cohere-transcribe-2.0, word timestamps (10 ms)                      L4
  POST /v1/vibevoice   microsoft/VibeVoice-ASR-HF, who / when / what segments (words spread inside)   L40S
  POST /v1/vocalparse  pymaster/VocalParse, singing → lyrics + note lengths (times from the notes)    L4
  POST /v1/align       official lyrics + audio → word times: Montreal Forced Aligner, Cohere aligner backup
  GET  /health         no token needed

Form fields: file (audio), language (ISO-639-1, optional), prompt (Whisper / VibeVoice hotwords,
optional), lyrics (the official lyrics; required for /v1/align). Header: Authorization: Bearer <token>.
"""
from __future__ import annotations

import os
import subprocess
import tempfile
from pathlib import Path

import modal

APP_NAME = "cadence-stt"
HERE = Path(__file__).parent

app = modal.App(APP_NAME)

# model weights are downloaded once into this volume and reused by every container
cache = modal.Volume.from_name("cadence-stt-cache", create_if_missing=True)
CACHE = "/cache"
ENV = {"HF_HOME": f"{CACHE}/hf", "MFA_ROOT_DIR": f"{CACHE}/mfa", "HF_HUB_ENABLE_HF_TRANSFER": "1"}

# the token the app sends (Settings → API keys → My GPU server): modal secret create cadence-stt CADENCE_STT_TOKEN=...
secret = modal.Secret.from_name("cadence-stt")

base = (
    modal.Image.debian_slim(python_version="3.11")
    .apt_install("ffmpeg", "git")
    .pip_install("fastapi[standard]", "python-multipart", "numpy", "soundfile", "librosa", "hf_transfer")
    .env(ENV)
)

# Cohere Transcribe 2 needs transformers >= 5.27 (model card); VibeVoice-ASR is in transformers >= 5.3
transformers_image = base.pip_install("torch", "accelerate", "transformers[audio]>=5.27.0").add_local_file(HERE / "stt_shapes.py", "/root/stt_shapes.py")

# VocalParse is built on Qwen3-ASR (its own package); installed from its GitHub repo
vocalparse_image = (
    base.pip_install("torch", "torchaudio")
    .run_commands("git clone --depth 1 https://github.com/pymaster17/VocalParse /opt/VocalParse", "pip install -e /opt/VocalParse")
    .add_local_file(HERE / "stt_shapes.py", "/root/stt_shapes.py")
)

# Montreal Forced Aligner is a conda-forge package (Kaldi inside); English models baked into the image
mfa_image = (
    modal.Image.micromamba(python_version="3.11")
    .apt_install("ffmpeg")
    .micromamba_install("montreal-forced-aligner", channels=["conda-forge"])
    .env({"MFA_ROOT_DIR": "/opt/mfa"})
    .run_commands(
        "mfa model download acoustic english_mfa",
        "mfa model download dictionary english_mfa",
        "mfa model download g2p english_us_mfa",
    )
    .add_local_file(HERE / "stt_shapes.py", "/root/stt_shapes.py")
)

web_image = base.add_local_file(HERE / "stt_shapes.py", "/root/stt_shapes.py")

SCALEDOWN = 300  # keep a container warm 5 min after the last song (a whole import = several calls)


def to_wav16k(data: bytes) -> str:
    """Any audio → a 16 kHz mono WAV file path (ffmpeg)."""
    src = tempfile.NamedTemporaryFile(delete=False, suffix=".bin")
    src.write(data)
    src.close()
    dst = src.name + ".wav"
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", src.name, "-ac", "1", "-ar", "16000", dst], check=True)
    os.unlink(src.name)
    return dst


# ------------------------------------------------ Whisper large-v3 ------------------------------------------------

@app.cls(gpu="L4", image=transformers_image, volumes={CACHE: cache}, scaledown_window=SCALEDOWN, timeout=600)
class Whisper:
    @modal.enter()
    def load(self):
        import torch
        from transformers import AutoModelForSpeechSeq2Seq, AutoProcessor, pipeline

        mid = "openai/whisper-large-v3"
        model = AutoModelForSpeechSeq2Seq.from_pretrained(mid, torch_dtype=torch.float16, low_cpu_mem_usage=True).to("cuda")
        proc = AutoProcessor.from_pretrained(mid)
        self.pipe = pipeline("automatic-speech-recognition", model=model, tokenizer=proc.tokenizer, feature_extractor=proc.feature_extractor, torch_dtype=torch.float16, device="cuda")

    @modal.method()
    def transcribe(self, audio: bytes, language: str = "", prompt: str = "") -> dict:
        from stt_shapes import common_reply, hf_chunks_to_words

        path = to_wav16k(audio)
        gen = {"task": "transcribe", "condition_on_prev_tokens": False, "temperature": (0.0, 0.2, 0.4)}
        if language:
            gen["language"] = language
        # word timestamps from the cross-attention alignment heads (openai/whisper discussion #684)
        try:
            if prompt:
                gen["prompt_ids"] = self.pipe.tokenizer.get_prompt_ids(prompt[:700], return_tensors="pt").to("cuda")
            out = self.pipe(path, return_timestamps="word", chunk_length_s=30, batch_size=8, generate_kwargs=gen)
        except Exception:
            # some transformers versions refuse a prompt in chunked long-form mode: listen without it
            gen.pop("prompt_ids", None)
            out = self.pipe(path, return_timestamps="word", chunk_length_s=30, batch_size=8, generate_kwargs=gen)
        finally:
            os.unlink(path)
        return common_reply("gpu-whisper", hf_chunks_to_words(out.get("chunks") or []), language=language or None)


# --------------------------------------------- Cohere Transcribe 2 (+ aligner) ---------------------------------------------

@app.cls(gpu="L4", image=transformers_image, volumes={CACHE: cache}, scaledown_window=SCALEDOWN, timeout=600)
class Cohere:
    @modal.enter()
    def load(self):
        from transformers import AutoModelForSpeechSeq2Seq, AutoProcessor

        mid = "CohereLabs/cohere-transcribe-2.0"
        self.proc = AutoProcessor.from_pretrained(mid)
        self.model = AutoModelForSpeechSeq2Seq.from_pretrained(mid, device_map="cuda")

    @modal.method()
    def transcribe(self, audio: bytes, language: str = "") -> dict:
        from stt_shapes import COHERE_LANGS, common_reply

        path = to_wav16k(audio)
        lang = language if language in COHERE_LANGS else None
        inputs = self.proc.apply_transcription_request(path, language=lang, transcript_mode="verbatim").to(self.model.device, dtype=self.model.dtype)
        outputs = self.model.generate(**inputs, return_alignment_logits=True)
        texts = self.proc.decode(outputs.sequences, skip_special_tokens=True)
        stamps = self.proc.align_word_timestamps(texts, outputs.alignment_logits, inputs["attention_mask"], language=lang, audio_chunk_index=inputs["audio_chunk_index"])
        os.unlink(path)
        first = stamps[0] if isinstance(stamps, list) else stamps
        words = [{"text": c["text"], "start": c["timestamp"][0], "end": c["timestamp"][1]} for c in first.get("chunks", [])]
        return common_reply("gpu-cohere", words, language=lang, text=texts[0] if texts else None)

    @modal.method()
    def align(self, audio: bytes, lyrics: str, language: str = "en") -> dict:
        """Forced alignment of known text (model card: run the encoder only, then align_word_timestamps)."""
        import torch
        from stt_shapes import common_reply

        path = to_wav16k(audio)
        inputs = self.proc.apply_transcription_request(path, language=language).to(self.model.device, dtype=self.model.dtype)
        with torch.inference_mode():
            enc = self.model.model.encoder(inputs["input_features"], attention_mask=inputs["attention_mask"], output_hidden_states=True)
            logits = self.model.get_alignment_logits(enc, inputs["input_features"], inputs["attention_mask"])
        text = " ".join(lyrics.split())
        stamps = self.proc.align_word_timestamps(text, logits, inputs["attention_mask"], language=language, audio_chunk_index=inputs["audio_chunk_index"])
        os.unlink(path)
        words = [{"text": c["text"], "start": c["timestamp"][0], "end": c["timestamp"][1]} for c in stamps.get("chunks", [])]
        return common_reply("gpu-align", words, language=language, text=text)


# ------------------------------------------------- VibeVoice-ASR -------------------------------------------------

@app.cls(gpu="L40S", image=transformers_image, volumes={CACHE: cache}, scaledown_window=SCALEDOWN, timeout=900)
class VibeVoice:
    @modal.enter()
    def load(self):
        from transformers import AutoProcessor, VibeVoiceAsrForConditionalGeneration

        mid = "microsoft/VibeVoice-ASR-HF"
        self.proc = AutoProcessor.from_pretrained(mid)
        self.model = VibeVoiceAsrForConditionalGeneration.from_pretrained(mid, device_map="cuda")

    @modal.method()
    def transcribe(self, audio: bytes, prompt: str = "") -> dict:
        from stt_shapes import common_reply, spread_segments

        path = to_wav16k(audio)
        kw = {"prompt": prompt[:700]} if prompt else {}
        inputs = self.proc.apply_transcription_request(audio=path, **kw).to(self.model.device, self.model.dtype)
        ids = self.model.generate(**inputs)
        gen = ids[:, inputs["input_ids"].shape[1] :]
        parsed = self.proc.decode(gen, return_format="parsed")[0]
        os.unlink(path)
        segs = [{"text": p.get("Content", ""), "start": p.get("Start"), "end": p.get("End")} for p in parsed or []]
        return common_reply("gpu-vibevoice", spread_segments(segs), segments=segs)


# --------------------------------------------------- VocalParse ---------------------------------------------------

@app.cls(gpu="L4", image=vocalparse_image, volumes={CACHE: cache}, scaledown_window=SCALEDOWN, timeout=900)
class VocalParse:
    @modal.enter()
    def load(self):
        from huggingface_hub import snapshot_download
        from vocalparse import VocalParseTranscriber

        ckpt = snapshot_download("pymaster/VocalParse", local_dir=f"{CACHE}/vocalparse")
        self.trx = VocalParseTranscriber(checkpoint=ckpt, attn_implementation="sdpa")

    @modal.method()
    def transcribe(self, audio: bytes) -> dict:
        import librosa
        from stt_shapes import common_reply, parse_vocalparse

        path = to_wav16k(audio)
        wav, _ = librosa.load(path, sr=16000, mono=True)
        os.unlink(path)
        # trained on short sung phrases: 20 s windows, each timed from its own start
        win = 20 * 16000
        pieces = [wav[i : i + win] for i in range(0, len(wav), win)]
        texts = self.trx.transcribe([p.astype("float32") for p in pieces])
        words = []
        for k, t in enumerate(texts):
            ws, _bpm = parse_vocalparse(t, offset=k * 20.0, max_end=k * 20.0 + len(pieces[k]) / 16000)
            words.extend(ws)
        return common_reply("gpu-vocalparse", words)


# ------------------------------------------- Montreal Forced Aligner -------------------------------------------

@app.function(image=mfa_image, volumes={CACHE: cache}, cpu=4, memory=8192, timeout=900, scaledown_window=SCALEDOWN)
def mfa_align(audio: bytes, lyrics: str, language: str = "en") -> dict:
    import json
    import shutil

    from stt_shapes import MFA_MODELS, common_reply, parse_mfa_json, restore_lyric_spelling

    model = MFA_MODELS.get(language or "en")
    if not model:
        raise ValueError(f"No Montreal Forced Aligner model for language '{language}'.")
    if model != "english_mfa":
        # other languages: download once into the cache volume
        os.environ["MFA_ROOT_DIR"] = f"{CACHE}/mfa"
        for kind in ("acoustic", "dictionary"):
            subprocess.run(["mfa", "model", "download", kind, model], check=False)
    work = Path(tempfile.mkdtemp())
    corpus, out = work / "corpus", work / "out"
    corpus.mkdir()
    wav = to_wav16k(audio)
    shutil.move(wav, corpus / "song.wav")
    (corpus / "song.lab").write_text(" ".join(lyrics.split()), encoding="utf-8")
    cmd = ["mfa", "align", "--clean", "--single_speaker", "--beam", "100", "--retry_beam", "400", "--output_format", "json", str(corpus), model, model, str(out)]
    if model == "english_mfa":
        cmd[2:2] = ["--g2p_model_path", "english_us_mfa"]  # words not in the dictionary get a pronunciation
    subprocess.run(cmd, check=True, capture_output=True, text=True)
    doc = json.loads((out / "song.json").read_text(encoding="utf-8"))
    words = restore_lyric_spelling(parse_mfa_json(doc), lyrics)
    shutil.rmtree(work, ignore_errors=True)
    return common_reply("gpu-align", words, language=language)


# ---------------------------------------------------- Web router ----------------------------------------------------

@app.function(image=web_image, secrets=[secret], timeout=900)
@modal.concurrent(max_inputs=20)
@modal.asgi_app()
def web():
    from fastapi import FastAPI, File, Form, Header, HTTPException, UploadFile

    from stt_shapes import COHERE_LANGS, check_bearer

    api = FastAPI(title="Cadence STT", docs_url=None, redoc_url=None)
    token = os.environ.get("CADENCE_STT_TOKEN", "")
    max_bytes = 100 * 1024 * 1024

    async def read(file: UploadFile, authorization: str | None) -> bytes:
        if not check_bearer(authorization, token):
            raise HTTPException(401, "Wrong or missing token.")
        data = await file.read()
        if not data:
            raise HTTPException(400, "Attach the audio as 'file'.")
        if len(data) > max_bytes:
            raise HTTPException(413, "Audio is over 100 MB.")
        return data

    def lang_of(language: str) -> str:
        return (language or "").strip().lower()[:2]

    @api.get("/health")
    def health():
        return {"ok": True, "routes": ["whisper", "cohere", "vibevoice", "vocalparse", "align"]}

    @api.post("/v1/whisper")
    async def whisper(file: UploadFile = File(...), language: str = Form(""), prompt: str = Form(""), lyrics: str = Form(""), authorization: str | None = Header(None)):
        return await Whisper().transcribe.remote.aio(await read(file, authorization), lang_of(language), prompt)

    @api.post("/v1/cohere")
    async def cohere(file: UploadFile = File(...), language: str = Form(""), prompt: str = Form(""), lyrics: str = Form(""), authorization: str | None = Header(None)):
        return await Cohere().transcribe.remote.aio(await read(file, authorization), lang_of(language))

    @api.post("/v1/vibevoice")
    async def vibevoice(file: UploadFile = File(...), language: str = Form(""), prompt: str = Form(""), lyrics: str = Form(""), authorization: str | None = Header(None)):
        return await VibeVoice().transcribe.remote.aio(await read(file, authorization), prompt)

    @api.post("/v1/vocalparse")
    async def vocalparse(file: UploadFile = File(...), language: str = Form(""), prompt: str = Form(""), lyrics: str = Form(""), authorization: str | None = Header(None)):
        return await VocalParse().transcribe.remote.aio(await read(file, authorization))

    @api.post("/v1/align")
    async def align(file: UploadFile = File(...), language: str = Form(""), prompt: str = Form(""), lyrics: str = Form(""), authorization: str | None = Header(None)):
        data = await read(file, authorization)
        if not lyrics.strip():
            raise HTTPException(400, "Send the official lyrics as 'lyrics'.")
        lang = lang_of(language) or "en"
        try:
            return await mfa_align.remote.aio(data, lyrics, lang)
        except Exception as mfa_err:  # MFA could not align (no model for the language, a beam failure): Cohere's aligner
            if lang not in COHERE_LANGS:
                raise HTTPException(502, f"Montreal Forced Aligner failed: {str(mfa_err)[:200]}")
            return await Cohere().align.remote.aio(data, lyrics, lang)

    return api
