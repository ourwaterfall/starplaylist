"""
Pure helpers for the Cadence GPU transcription server (no GPU, no model imports), so they can be
unit-tested anywhere with `python -m unittest scripts/stt-server/test_stt_shapes.py`.

Every route of modal_app.py answers the app's one common shape (src/utils/transcriptionModels.ts
parseGpuServerOutput):

    {"model": str, "text": str, "language": str | None,
     "words": [{"text": str, "start": float, "end": float, "confidence"?: float}],
     "segments": [{"text": str, "start": float, "end": float}]}
"""
from __future__ import annotations

import re
from typing import Iterable


def r3(x: float) -> float:
    return round(float(x), 3)


def common_reply(model: str, words: Iterable[dict], segments: Iterable[dict] = (), language: str | None = None, text: str | None = None) -> dict:
    """Clean words (strip, drop empty / untimed, end >= start) into the common reply."""
    out_words = []
    for w in words:
        t = str(w.get("text", w.get("word", ""))).strip()
        s, e = w.get("start"), w.get("end")
        if not t or s is None:
            continue
        s = float(s)
        e = float(e) if e is not None else s + 0.25
        item = {"text": t, "start": r3(s), "end": r3(max(e, s + 0.05))}
        if w.get("confidence") is not None:
            item["confidence"] = r3(float(w["confidence"]))
        out_words.append(item)
    out_segs = []
    for sg in segments:
        t = str(sg.get("text", "")).strip()
        if not t or sg.get("start") is None or sg.get("end") is None:
            continue
        out_segs.append({"text": t, "start": r3(sg["start"]), "end": r3(max(float(sg["end"]), float(sg["start"])))})
    return {
        "model": model,
        "text": text.strip() if isinstance(text, str) and text.strip() else " ".join(w["text"] for w in out_words),
        "language": language or None,
        "words": out_words,
        "segments": out_segs,
    }


def hf_chunks_to_words(chunks: Iterable[dict], offset: float = 0.0) -> list[dict]:
    """transformers pipeline `return_timestamps="word"` chunks [{text, timestamp: (s, e)}] → words."""
    words = []
    chunks = list(chunks or [])
    for i, c in enumerate(chunks):
        ts = c.get("timestamp") or (None, None)
        s, e = (ts[0], ts[1]) if len(ts) == 2 else (None, None)
        if s is None:
            continue
        if e is None:
            nxt = next((x for x in chunks[i + 1 :] if (x.get("timestamp") or (None,))[0] is not None), None)
            e = nxt["timestamp"][0] if nxt else s + 0.3
        words.append({"text": str(c.get("text", "")).strip(), "start": float(s) + offset, "end": float(e) + offset})
    return [w for w in words if w["text"]]


def spread_segments(segments: Iterable[dict]) -> list[dict]:
    """Segment-level times (VibeVoice: Start / End / Content) → words spread evenly inside each."""
    words = []
    for sg in segments:
        text = str(sg.get("text", sg.get("Content", ""))).strip()
        s = sg.get("start", sg.get("Start"))
        e = sg.get("end", sg.get("End"))
        if not text or s is None or e is None:
            continue
        s, e = float(s), float(e)
        toks = text.split()
        for k, tok in enumerate(toks):
            words.append({"text": tok, "start": s + (e - s) * k / len(toks), "end": s + (e - s) * (k + 1) / len(toks)})
    return words


# ----------------------------------------- VocalParse ------------------------------------------

NOTE_VALUES = {
    "32": 0.125, "DOT_32": 0.1875, "16": 0.25, "DOT_16": 0.375, "8": 0.5, "DOT_8": 0.75,
    "4": 1.0, "DOT_4": 1.5, "2": 2.0, "DOT_2": 3.0, "1": 4.0, "DOT_1": 6.0,
}
_TOKEN = re.compile(r"<P_(\d+)>|<NOTE_((?:DOT_)?\d+)>|<BPM_(\d+)>|<[^>]*>|([^\s<]+)")


def parse_vocalparse(text: str, offset: float = 0.0, max_end: float | None = None) -> tuple[list[dict], int | None]:
    """
    VocalParse AST text ("感 <P_68> <NOTE_4> 受 <P_60> <NOTE_8> ... <BPM_89>", optionally with a
    "lyrics<|file_sep|>" CoT prefix) → words with times from the note lengths: a note lasts
    60 / BPM * value seconds (docs/note_tokens.md, quarter note = 1 beat). Rests are not tokens, so
    the times are cumulative from the start of the clip - approximate; the app's sync then snaps
    them to the vocal onsets.
    """
    if "<|file_sep|>" in text:
        text = text.split("<|file_sep|>", 1)[1]
    bpm = None
    m = re.search(r"<BPM_(\d+)>", text)
    if m:
        bpm = int(m.group(1)) or None
    beat = 60.0 / (bpm or 120)
    words: list[dict] = []
    t = offset
    cur: dict | None = None
    for tok in _TOKEN.finditer(text):
        pitch, note, _bpm, lyric = tok.group(1), tok.group(2), tok.group(3), tok.group(4)
        if lyric:
            cur = {"text": lyric, "start": t, "end": t}
            words.append(cur)
        elif note and cur is not None:
            t += beat * NOTE_VALUES.get(note, 1.0)
            cur["end"] = t
    if max_end is not None:
        for w in words:
            w["start"] = min(w["start"], max_end)
            w["end"] = min(max(w["end"], w["start"]), max_end)
    return words, bpm


# -------------------------------------- Montreal Forced Aligner ---------------------------------

def parse_mfa_json(doc: dict) -> list[dict]:
    """
    MFA `--output_format json`: {"start", "end", "tiers": {"words": {"entries": [[s, e, "word"], ...]}}}
    (with several speakers the tier is "<speaker> - words"). Silences ("", "<eps>", "sil", "sp") are dropped.
    """
    tiers = doc.get("tiers") or {}
    words: list[dict] = []
    for name, tier in tiers.items():
        if not str(name).lower().endswith("words"):
            continue
        for entry in tier.get("entries") or []:
            if isinstance(entry, dict):
                s, e, label = entry.get("start"), entry.get("end"), entry.get("label", entry.get("text", ""))
            else:
                s, e, label = entry[0], entry[1], entry[2]
            label = str(label).strip()
            if not label or label.lower() in {"<eps>", "sil", "sp", "spn", "<unk>"}:
                continue
            words.append({"text": label, "start": float(s), "end": float(e)})
    words.sort(key=lambda w: w["start"])
    return words


def restore_lyric_spelling(aligned: list[dict], lyrics: str) -> list[dict]:
    """MFA lower-cases and strips punctuation; put the official spelling back word by word when the counts line up."""
    official = [t for t in re.split(r"\s+", lyrics) if re.search(r"\w", t)]
    norm = lambda s: re.sub(r"[^\w']+", "", s.lower())
    out, j = [], 0
    for w in aligned:
        while j < len(official) and norm(official[j]) != norm(w["text"]) and len(official) - j > len(aligned) - len(out):
            j += 1
        if j < len(official) and norm(official[j]) == norm(w["text"]):
            out.append({**w, "text": official[j]})
            j += 1
        else:
            out.append(w)
    return out


MFA_MODELS = {
    # ISO-639-1 → MFA 3 pretrained acoustic model / dictionary name (english also has a g2p model for words not in the dictionary)
    "en": "english_mfa", "es": "spanish_mfa", "fr": "french_mfa", "de": "german_mfa", "it": "italian_mfa",
    "pt": "portuguese_mfa", "ru": "russian_mfa", "ja": "japanese_mfa", "ko": "korean_mfa", "zh": "mandarin_mfa",
    "pl": "polish_mfa", "tr": "turkish_mfa", "uk": "ukrainian_mfa", "vi": "vietnamese_mfa", "th": "thai_mfa",
    "sv": "swedish_mfa", "hi": "hindi_mfa",
}

COHERE_LANGS = {"ar", "de", "el", "en", "es", "fr", "it", "ja", "ko", "nl", "pl", "pt", "vi", "zh"}


def check_bearer(header: str | None, token: str | None) -> bool:
    """Constant-time check of "Bearer <token>"; with no token configured every call is refused."""
    import hmac

    if not token:
        return False
    got = (header or "").removeprefix("Bearer ").strip()
    return hmac.compare_digest(got.encode(), token.encode())
