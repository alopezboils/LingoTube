import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.services.transcript_parser import (
    attach_translations,
    parse_json3_transcript,
    parse_vtt_transcript,
    split_words_proportionally,
)
from app.services.youtube_service import extract_youtube_id


class TranscriptParserTests(unittest.TestCase):
    def test_proportional_word_fallback(self) -> None:
        # "hi" (2 chars) + "world!" (6 chars) = 8 chars over 4.0s -> 1.0s and 3.0s
        words = split_words_proportionally("hi world!", 10.0, 14.0)
        self.assertEqual(len(words), 2)
        self.assertEqual(words[0], {"word": "hi", "start": 10.0, "end": 11.0})
        self.assertEqual(words[1], {"word": "world!", "start": 11.0, "end": 14.0})

    def test_json3_phrase_only_uses_proportional_fallback(self) -> None:
        payload = {
            "events": [
                {
                    "tStartMs": 1000,
                    "dDurationMs": 4000,
                    "segs": [{"utf8": "Learn fast\nwith LingoTube"}],
                }
            ]
        }
        segments = parse_json3_transcript(payload)
        self.assertEqual(len(segments), 1)
        seg = segments[0]
        self.assertEqual(seg["id"], 1)
        self.assertEqual(seg["start"], 1.0)
        self.assertEqual(seg["end"], 5.0)
        self.assertEqual(seg["text"], "Learn fast with LingoTube")
        self.assertEqual([w["word"] for w in seg["words"]], ["Learn", "fast", "with", "LingoTube"])
        self.assertEqual(seg["words"][0]["start"], 1.0)
        self.assertEqual(seg["words"][-1]["end"], 5.0)
        for w in seg["words"]:
            self.assertLess(w["start"], w["end"])

    def test_json3_word_offsets_and_overlap_clamping(self) -> None:
        payload = {
            "events": [
                {
                    "tStartMs": 1000,
                    "dDurationMs": 5500,  # Overlaps next event at 3200ms
                    "segs": [
                        {"utf8": "Hello"},
                        {"utf8": " world", "tOffsetMs": 600},
                        {"utf8": " today", "tOffsetMs": 1400},
                    ],
                },
                {"tStartMs": 3100, "dDurationMs": 50, "aAppend": 1, "segs": [{"utf8": "\n"}]},
                {
                    "tStartMs": 3200,
                    "dDurationMs": 2000,
                    "segs": [
                        {"utf8": "Next"},
                        {"utf8": " sentence", "tOffsetMs": 500},
                    ],
                },
            ]
        }
        segments = parse_json3_transcript(payload)
        self.assertEqual(len(segments), 2)

        first = segments[0]
        self.assertEqual(first["start"], 1.0)
        self.assertEqual(first["end"], 3.2)
        self.assertEqual(
            first["words"],
            [
                {"word": "Hello", "start": 1.0, "end": 1.6},
                {"word": "world", "start": 1.6, "end": 2.4},
                {"word": "today", "start": 2.4, "end": 3.2},
            ],
        )

    def test_strict_segment_and_word_non_overlap_with_outlier_offset(self) -> None:
        # Mirrors YouTube AUTO captions where dDurationMs and a trailing tOffsetMs
        # stretch past next_segment.start
        payload = {
            "events": [
                {
                    "tStartMs": 4029,
                    "dDurationMs": 16961,
                    "segs": [
                        {"utf8": "das"},
                        {"utf8": " ist", "tOffsetMs": 1000},
                        {"utf8": " mein", "tOffsetMs": 1151},
                        {"utf8": " wieder", "tOffsetMs": 12750},
                    ],
                },
                {
                    "tStartMs": 8000,
                    "dDurationMs": 3000,
                    "segs": [
                        {"utf8": "naechster"},
                        {"utf8": " satz", "tOffsetMs": 450},
                    ],
                },
            ]
        }
        segments = parse_json3_transcript(payload)
        self.assertEqual(len(segments), 2)
        first, second = segments[0], segments[1]

        # Strict segment trim: first.end <= second.start
        self.assertLessEqual(first["end"], second["start"])
        self.assertEqual(first["end"], 8.0)

        # Real tStartMs + tOffsetMs preserved for in-range words
        self.assertEqual(first["words"][0]["start"], 4.029)
        self.assertEqual(first["words"][1]["start"], 5.029)
        self.assertEqual(first["words"][2]["start"], 5.18)

        # Strict word non-overlap and bounds within [start, end]
        for seg in segments:
            for idx, word in enumerate(seg["words"]):
                self.assertGreaterEqual(word["start"], seg["start"])
                self.assertLessEqual(word["end"], seg["end"])
                self.assertLessEqual(word["start"], word["end"])
                if idx + 1 < len(seg["words"]):
                    self.assertLessEqual(word["end"], seg["words"][idx + 1]["start"])

    def test_attach_translations(self) -> None:
        primary = [
            {"id": 1, "start": 0.0, "end": 3.0, "text": "Hello everyone", "translation": None, "words": []},
            {"id": 2, "start": 3.0, "end": 6.0, "text": "Welcome back", "translation": None, "words": []},
        ]
        translated = [
            {"id": 1, "start": 0.1, "end": 2.9, "text": "Hola a todos", "translation": None, "words": []},
            {"id": 2, "start": 3.1, "end": 5.8, "text": "Bienvenidos de nuevo", "translation": None, "words": []},
        ]
        merged = attach_translations(primary, translated)
        self.assertEqual(merged[0]["translation"], "Hola a todos")
        self.assertEqual(merged[1]["translation"], "Bienvenidos de nuevo")

    def test_extract_youtube_id(self) -> None:
        self.assertEqual(extract_youtube_id("https://www.youtube.com/watch?v=dQw4w9WgXcQ"), "dQw4w9WgXcQ")
        self.assertEqual(extract_youtube_id("https://youtu.be/dQw4w9WgXcQ?t=42"), "dQw4w9WgXcQ")
        self.assertEqual(extract_youtube_id("https://www.youtube.com/shorts/dQw4w9WgXcQ"), "dQw4w9WgXcQ")
        self.assertEqual(extract_youtube_id("https://www.youtube.com/embed/dQw4w9WgXcQ"), "dQw4w9WgXcQ")
        self.assertIsNone(extract_youtube_id("https://example.com/not-youtube"))

    def test_json3_merges_non_empty_aappend_event(self) -> None:
        payload = {
            "events": [
                {
                    "tStartMs": 1000,
                    "dDurationMs": 2000,
                    "segs": [{"utf8": "Hello"}],
                },
                {
                    "tStartMs": 1600,
                    "dDurationMs": 1500,
                    "aAppend": 1,
                    "segs": [{"utf8": "world", "tOffsetMs": 200}],
                },
            ]
        }
        segments = parse_json3_transcript(payload)
        self.assertEqual(len(segments), 1)
        self.assertEqual(segments[0]["text"], "Hello world")
        self.assertEqual([w["word"] for w in segments[0]["words"]], ["Hello", "world"])
        self.assertEqual(segments[0]["words"][0]["start"], 1.0)
        self.assertEqual(segments[0]["words"][1]["start"], 1.8)

    def test_parse_vtt_transcript_fallback(self) -> None:
        vtt = """WEBVTT

00:00:01.000 --> 00:00:03.500
<c>Hallo</c> zusammen!

00:00:03.200 --> 00:00:05.000
Heute lernen wir Deutsch.
"""
        segments = parse_vtt_transcript(vtt)
        self.assertEqual(len(segments), 2)
        self.assertEqual(segments[0]["text"], "Hallo zusammen!")
        self.assertLessEqual(segments[0]["end"], segments[1]["start"])
        self.assertEqual([w["word"] for w in segments[0]["words"]], ["Hallo", "zusammen!"])


if __name__ == "__main__":
    unittest.main()
