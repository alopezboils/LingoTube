import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.services import youtube_service
from app.services.transcript_parser import normalize_transcript_snippets


class YouTubeServiceTests(unittest.TestCase):
    def test_strip_ansi_removes_escape_and_stray_sgr_codes(self) -> None:
        raw = "\x1b[0;31mERROR:\x1b[0m [youtube] chK3LhVvbK4: [0;31mSign in[0m [Music]"
        cleaned = youtube_service.strip_ansi(raw)
        self.assertNotIn("\x1b", cleaned)
        self.assertNotIn("[0;31m", cleaned)
        self.assertNotIn("[0m", cleaned)
        self.assertIn("[Music]", cleaned)
        self.assertIn("Sign in", cleaned)

    def test_format_extraction_error_translates_bot_block_to_spanish(self) -> None:
        raw = (
            "\x1b[0;31mERROR:\x1b[0m [youtube] chK3LhVvbK4: Sign in to confirm "
            "you're not a bot. Use --cookies-from-browser or --cookies for the authentication."
        )
        msg = youtube_service.format_extraction_error(raw)
        self.assertNotIn("[0;31m", msg)
        self.assertNotIn("\x1b", msg)
        self.assertIn("YTDLP_COOKIES_FILE", msg)
        self.assertIn("YTDLP_COOKIES_BROWSER", msg)
        self.assertIn("backend/.env", msg)

    def test_format_extraction_error_translates_windows_cookie_lock(self) -> None:
        raw = "ERROR: Could not copy Chrome cookie database. Permission denied."
        msg = youtube_service.format_extraction_error(raw, used_browser_cookies=True)
        self.assertIn("YTDLP_COOKIES_FILE", msg)
        self.assertIn("firefox", msg.lower())

    def test_parse_cookies_browser_and_cookie_file_priority(self) -> None:
        self.assertEqual(youtube_service._parse_cookies_browser("firefox"), ("firefox",))
        self.assertEqual(
            youtube_service._parse_cookies_browser("Chrome:Default"),
            ("chrome", "Default"),
        )
        with self.assertRaises(youtube_service.VideoExtractionError):
            youtube_service._parse_cookies_browser("invalid_browser_xyz")

        with tempfile.TemporaryDirectory() as tmpdir:
            cookies_path = Path(tmpdir) / "cookies.txt"
            cookies_path.write_text("# Netscape HTTP Cookie File\n", encoding="utf-8")

            def fake_env(key: str) -> str:
                if key == "YTDLP_COOKIES_FILE":
                    return str(cookies_path)
                if key == "YTDLP_COOKIES_BROWSER":
                    return "chrome"
                return ""

            with patch.object(youtube_service, "_read_env_value", side_effect=fake_env):
                c_file, c_browser = youtube_service.get_ytdlp_auth_config()
            self.assertEqual(c_file, cookies_path)
            self.assertIsNone(c_browser)

    def test_normalize_transcript_snippets_proportional_words(self) -> None:
        snippets = [
            {"text": "Hello\nworld", "start": 1.0, "duration": 3.0},
            {"text": "Next line", "start": 2.5, "duration": 2.0},
        ]
        segments = normalize_transcript_snippets(snippets)
        self.assertEqual(len(segments), 2)
        # First segment clamped at next segment's start (2.5s)
        self.assertEqual(segments[0]["start"], 1.0)
        self.assertEqual(segments[0]["end"], 2.5)
        self.assertEqual([w["word"] for w in segments[0]["words"]], ["Hello", "world"])
        self.assertEqual(segments[0]["words"][0]["start"], 1.0)
        self.assertEqual(segments[0]["words"][-1]["end"], 2.5)

    def test_fallback_to_transcript_api_when_ytdlp_blocked(self) -> None:
        fallback_payload = {
            "video_id": "chK3LhVvbK4",
            "url": "https://www.youtube.com/watch?v=chK3LhVvbK4",
            "title": "Demo Video",
            "channel": "Demo Channel",
            "duration": 10.0,
            "thumbnail": None,
            "language": "en",
            "subtitle_source": "automatic",
            "translation_language": "es",
            "available_languages": ["en"],
            "cached": False,
            "last_position_seconds": 0.0,
            "segments": [
                {
                    "id": 1,
                    "start": 0.0,
                    "end": 2.0,
                    "text": "Hello world",
                    "translation": "Hola mundo",
                    "words": [
                        {"word": "Hello", "start": 0.0, "end": 1.0},
                        {"word": "world", "start": 1.0, "end": 2.0},
                    ],
                }
            ],
        }

        with (
            patch.object(youtube_service, "get_cached_transcript", return_value=None),
            patch.object(youtube_service, "get_ytdlp_auth_config", return_value=(None, None)),
            patch.object(
                youtube_service,
                "_extract_with_ytdlp",
                side_effect=RuntimeError("\x1b[0;31mERROR:\x1b[0m Sign in to confirm you're not a bot"),
            ),
            patch.object(
                youtube_service,
                "_extract_with_transcript_api",
                return_value=fallback_payload,
            ) as mock_fallback,
            patch.object(youtube_service, "save_cached_transcript") as mock_save,
            patch.object(youtube_service, "touch_video_history") as mock_touch,
        ):
            res = youtube_service.load_video_transcript("https://www.youtube.com/watch?v=chK3LhVvbK4")

        mock_fallback.assert_called_once()
        mock_save.assert_called_once()
        mock_touch.assert_called_once()
        self.assertEqual(res["video_id"], "chK3LhVvbK4")
        self.assertEqual(res["segments"][0]["text"], "Hello world")


if __name__ == "__main__":
    unittest.main()
