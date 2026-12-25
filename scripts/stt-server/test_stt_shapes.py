"""python -m unittest discover -s scripts/stt-server -p 'test_*.py'  (no GPU, no Modal needed)"""
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(__file__))

from stt_shapes import (  # noqa: E402
    check_bearer,
    common_reply,
    hf_chunks_to_words,
    parse_mfa_json,
    parse_vocalparse,
    restore_lyric_spelling,
    spread_segments,
)


class Shapes(unittest.TestCase):
    def test_common_reply_cleans_words(self):
        r = common_reply("gpu-whisper", [{"text": " hi ", "start": 0.1, "end": 0.05}, {"text": "", "start": 1, "end": 2}, {"word": "there", "start": 0.4, "end": 0.9}])
        self.assertEqual([w["text"] for w in r["words"]], ["hi", "there"])
        self.assertGreaterEqual(r["words"][0]["end"], r["words"][0]["start"])
        self.assertEqual(r["text"], "hi there")

    def test_hf_chunks(self):
        ws = hf_chunks_to_words([{"text": " a", "timestamp": (0.0, 0.5)}, {"text": " b", "timestamp": (0.6, None)}, {"text": " c", "timestamp": (1.2, 1.5)}], offset=10)
        self.assertEqual(ws[1]["end"], 11.2)
        self.assertEqual(ws[0]["start"], 10.0)

    def test_vibevoice_segments_spread(self):
        ws = spread_segments([{"Start": 0, "End": 2, "Content": "one two"}])
        self.assertEqual([(w["start"], w["end"]) for w in ws], [(0.0, 1.0), (1.0, 2.0)])

    def test_vocalparse_note_lengths(self):
        ws, bpm = parse_vocalparse("感受<|file_sep|>感 <P_68> <NOTE_4> 受 <P_60> <NOTE_8> <BPM_120>", offset=5)
        self.assertEqual(bpm, 120)
        self.assertEqual([w["text"] for w in ws], ["感", "受"])
        self.assertAlmostEqual(ws[0]["end"] - ws[0]["start"], 0.5)  # quarter note at 120 BPM
        self.assertAlmostEqual(ws[1]["end"] - ws[1]["start"], 0.25)
        self.assertAlmostEqual(ws[0]["start"], 5.0)

    def test_mfa_json(self):
        doc = {"start": 0, "end": 3, "tiers": {"words": {"type": "interval", "entries": [[0.1, 0.4, "hello"], [0.4, 0.6, ""], [0.6, 1.0, "world"]]}, "phones": {"entries": [[0, 1, "HH"]]}}}
        ws = parse_mfa_json(doc)
        self.assertEqual([w["text"] for w in ws], ["hello", "world"])
        self.assertEqual(restore_lyric_spelling(ws, "Hello, World!")[0]["text"], "Hello,")

    def test_bearer(self):
        self.assertTrue(check_bearer("Bearer abc12345", "abc12345"))
        self.assertFalse(check_bearer("Bearer nope", "abc12345"))
        self.assertFalse(check_bearer("Bearer x", ""))


if __name__ == "__main__":
    unittest.main()
