import sys
import tempfile
import unittest
import wave
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app import database
from app.services import whisper_service


class WhisperServiceTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmpdir = tempfile.TemporaryDirectory()
        self._orig_db_path = database.DB_PATH
        database.DB_PATH = Path(self._tmpdir.name) / "test_whisper.db"
        database.init_db()
        with whisper_service._JOBS_LOCK:
            whisper_service._JOBS.clear()

    def tearDown(self) -> None:
        with whisper_service._JOBS_LOCK:
            whisper_service._JOBS.clear()
        database.DB_PATH = self._orig_db_path
        self._tmpdir.cleanup()

    def test_graceful_degradation_when_faster_whisper_missing(self) -> None:
        with patch.object(whisper_service, "is_faster_whisper_installed", return_value=False):
            status_before = whisper_service.get_whisper_status("abc12345678")
            self.assertFalse(status_before["available"])
            self.assertEqual(status_before["status"], "unavailable")
            self.assertIn("faster-whisper", status_before["message"] or "")

            res = whisper_service.start_whisper_transcription("abc12345678")
            self.assertFalse(res["available"])
            self.assertEqual(res["status"], "unavailable")
            self.assertIn("pip install faster-whisper", res["message"] or "")

    def test_start_raises_lookup_error_when_video_not_cached(self) -> None:
        with patch.object(whisper_service, "is_faster_whisper_installed", return_value=True):
            with self.assertRaises(LookupError):
                whisper_service.start_whisper_transcription("missing12345")

    def test_normalize_whisper_segments_enforces_non_overlap_and_preserves_punctuation(self) -> None:
        fake_segments = [
            SimpleNamespace(
                start=0.5,
                end=3.2,  # intentionally overlaps next segment at 2.6
                text="  Guten Tag, wie geht es dir? ",
                words=[
                    SimpleNamespace(word=" Guten", start=0.5, end=1.3),
                    SimpleNamespace(word=" Tag,", start=1.1, end=1.8),  # overlaps previous
                    SimpleNamespace(word=" wie", start=1.8, end=2.1),
                    SimpleNamespace(word=" geht", start=2.1, end=2.4),
                    SimpleNamespace(word=" es", start=2.4, end=2.6),
                    SimpleNamespace(word=" dir?", start=2.6, end=3.1),
                ],
            ),
            SimpleNamespace(
                start=2.6,
                end=4.5,
                text="Mir geht es sehr gut!",
                words=[
                    SimpleNamespace(word=" Mir", start=2.6, end=3.0),
                    SimpleNamespace(word=" geht", start=3.0, end=3.3),
                    SimpleNamespace(word=" es", start=3.3, end=3.6),
                    SimpleNamespace(word=" sehr", start=3.6, end=4.0),
                    SimpleNamespace(word=" gut!", start=4.0, end=4.5),
                ],
            ),
        ]

        normalized = whisper_service.normalize_whisper_segments(fake_segments)
        self.assertEqual(len(normalized), 2)

        seg1, seg2 = normalized[0], normalized[1]
        self.assertEqual(seg1["text"], "Guten Tag, wie geht es dir?")
        self.assertLessEqual(seg1["end"], seg2["start"])

        # Words inside each segment must be strictly non-overlapping and within [start, end]
        for seg in normalized:
            self.assertGreater(len(seg["words"]), 0)
            for idx, w in enumerate(seg["words"]):
                self.assertGreaterEqual(w["start"], seg["start"])
                self.assertLessEqual(w["end"], seg["end"])
                if idx + 1 < len(seg["words"]):
                    self.assertLessEqual(w["end"], seg["words"][idx + 1]["start"])

    def test_run_whisper_job_updates_sqlite_preserves_translations_and_cleans_temp_audio(self) -> None:
        video_id = "whisp123456"
        database.save_cached_transcript(
            {
                "video_id": video_id,
                "url": f"https://www.youtube.com/watch?v={video_id}",
                "title": "German Test Video",
                "language": "de",
                "subtitle_source": "automatic",
                "translation_language": "es-auto",
                "available_languages": ["de"],
                "segments": [
                    {
                        "id": 1,
                        "start": 0.0,
                        "end": 2.4,
                        "text": "hallo zusammen willkommen",
                        "translation": "Hola a todos, bienvenidos.",
                        "words": [],
                    },
                    {
                        "id": 2,
                        "start": 2.4,
                        "end": 5.0,
                        "text": "heute lernen wir deutsch",
                        "translation": "Hoy aprendemos alemán.",
                        "words": [],
                    },
                ],
            },
            target_language="es",
        )

        created_audio_paths: list[Path] = []

        def fake_download(video_id: str, temp_dir: Path, progress_cb):
            audio_file = temp_dir / f"{video_id}.m4a"
            audio_file.write_bytes(b"fake-audio-bytes")
            created_audio_paths.append(audio_file)
            progress_cb(25, "Descargando pista de audio (baja calidad)...")
            return audio_file, 5.0

        class FakeWhisperModel:
            def transcribe(self, audio_input, **_kwargs):
                # Audio array decoded from temp file must be passed cleanly
                if audio_input is None:
                    raise RuntimeError("Missing decoded audio during transcribe")
                segs = [
                    SimpleNamespace(
                        start=0.0,
                        end=2.4,
                        text="Hallo zusammen, willkommen!",
                        words=[
                            SimpleNamespace(word="Hallo", start=0.0, end=0.7),
                            SimpleNamespace(word="zusammen,", start=0.7, end=1.5),
                            SimpleNamespace(word="willkommen!", start=1.5, end=2.4),
                        ],
                    ),
                    SimpleNamespace(
                        start=2.4,
                        end=5.0,
                        text="Heute lernen wir Deutsch.",
                        words=[
                            SimpleNamespace(word="Heute", start=2.4, end=3.0),
                            SimpleNamespace(word="lernen", start=3.0, end=3.7),
                            SimpleNamespace(word="wir", start=3.7, end=4.1),
                            SimpleNamespace(word="Deutsch.", start=4.1, end=5.0),
                        ],
                    ),
                ]
                info = SimpleNamespace(language="de", duration=5.0)
                return iter(segs), info

        with (
            patch.object(whisper_service, "is_faster_whisper_installed", return_value=True),
            patch.object(whisper_service, "_resolve_whisper_runtime", return_value=("small", "cpu", "int8")),
            patch.object(whisper_service, "_download_low_quality_audio", side_effect=fake_download),
            patch.object(whisper_service, "_decode_audio_to_16k_mono", return_value=[0.0, 0.1]),
            patch.object(whisper_service, "_get_or_load_whisper_model", return_value=FakeWhisperModel()),
        ):
            whisper_service._run_whisper_job(video_id, "es", "de")

        # 1. Temporary audio file & folder must have been cleaned up automatically
        self.assertEqual(len(created_audio_paths), 1)
        self.assertFalse(created_audio_paths[0].exists())
        self.assertFalse(created_audio_paths[0].parent.exists())

        # 2. Job status must be completed at 100%
        status = whisper_service.get_whisper_status(video_id)
        self.assertEqual(status["status"], "completed")
        self.assertEqual(status["progress"], 100)
        self.assertEqual(status["segments_count"], 2)

        # 3. SQLite cached transcript must be marked WHISPER with punctuation + preserved translations
        reloaded = database.get_cached_transcript(video_id, target_language="es")
        assert reloaded is not None
        self.assertEqual(reloaded["subtitle_source"], "WHISPER")
        self.assertEqual(reloaded["segments"][0]["text"], "Hallo zusammen, willkommen!")
        self.assertEqual(reloaded["segments"][0]["translation"], "Hola a todos, bienvenidos.")
        self.assertEqual(reloaded["segments"][1]["text"], "Heute lernen wir Deutsch.")
        self.assertEqual(reloaded["segments"][1]["translation"], "Hoy aprendemos alemán.")
        self.assertEqual(reloaded["segments"][0]["words"][0]["word"], "Hallo")

    def test_decode_audio_to_16k_mono_compatible_with_pyav19(self) -> None:
        if not whisper_service.is_faster_whisper_installed():
            self.skipTest("faster-whisper/numpy not installed")
        wav_path = Path(self._tmpdir.name) / "sample.wav"
        with wave.open(str(wav_path), "wb") as wf:
            wf.setnchannels(1)
            wf.setsampwidth(2)
            wf.setframerate(16000)
            wf.writeframes(b"\x00\x00" * 4000)  # 0.25 s of silence

        samples = whisper_service._decode_audio_to_16k_mono(wav_path)
        self.assertEqual(str(samples.dtype), "float32")
        self.assertEqual(samples.ndim, 1)
        self.assertGreaterEqual(samples.shape[0], 3900)


if __name__ == "__main__":
    unittest.main()
