import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app import database


class SavedItemsDatabaseTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmpdir = tempfile.TemporaryDirectory()
        self._orig_db_path = database.DB_PATH
        database.DB_PATH = Path(self._tmpdir.name) / "test_lingotube.db"
        database.init_db()

    def tearDown(self) -> None:
        database.DB_PATH = self._orig_db_path
        self._tmpdir.cleanup()

    def test_crud_and_filters(self) -> None:
        item1 = database.create_saved_item(
            {
                "video_id": "vidA",
                "video_title": "TED Talk",
                "text": "life hack",
                "context_sentence": "So I want to start by offering you a free no-tech life hack,",
                "timestamp": 20.1,
                "category": "frase_hecha",
                "notes": "truco útil",
            }
        )
        self.assertEqual(item1["color"], "purple")
        self.assertEqual(item1["mastery_level"], 0)

        item2 = database.create_saved_item(
            {
                "video_id": "vidB",
                "video_title": "Grammar Lesson",
                "text": "used to",
                "context_sentence": "I used to live in Madrid.",
                "timestamp": 12.5,
                "category": "gramatica",
                "meaning": "solía",
            }
        )
        self.assertEqual(item2["color"], "blue")

        # Filter by video_id
        self.assertEqual(len(database.list_saved_items(video_id="vidA")), 1)
        # Filter by category
        self.assertEqual(len(database.list_saved_items(category="gramatica")), 1)
        # Search across text, notes, meaning
        self.assertEqual(len(database.list_saved_items(search="truco")), 1)
        self.assertEqual(len(database.list_saved_items(search="solía")), 1)

        # Partial update
        updated = database.update_saved_item(
            item1["id"],
            {"meaning": "truco práctico", "mastery_level": 2},
        )
        self.assertIsNotNone(updated)
        assert updated is not None
        self.assertEqual(updated["meaning"], "truco práctico")
        self.assertEqual(updated["mastery_level"], 2)

        # Delete
        self.assertTrue(database.delete_saved_item(item1["id"]))
        self.assertFalse(database.delete_saved_item(item1["id"]))
        self.assertEqual(len(database.list_saved_items()), 1)

    def test_video_progress_persistence(self) -> None:
        database.touch_video_history("vidProg1234", "https://www.youtube.com/watch?v=vidProg1234", "Demo", "en")
        self.assertEqual(database.get_video_progress("vidProg1234"), 0.0)

        saved = database.update_video_progress("vidProg1234", 84.37)
        self.assertEqual(saved, 84.37)
        self.assertEqual(database.get_video_progress("vidProg1234"), 84.37)

        recents = database.list_recent_videos()
        self.assertEqual(recents[0]["video_id"], "vidProg1234")
        self.assertEqual(recents[0]["last_position_seconds"], 84.37)

    def test_sync_offset_and_cached_batch_translation_update(self) -> None:
        database.touch_video_history("vidSync1234", "https://www.youtube.com/watch?v=vidSync1234", "Sync", "de")
        self.assertEqual(database.get_video_sync_offset("vidSync1234"), 0.0)

        saved_offset = database.update_video_sync_offset("vidSync1234", -0.4)
        self.assertEqual(saved_offset, -0.4)
        self.assertEqual(database.get_video_sync_offset("vidSync1234"), -0.4)
        # Clamped to [-5.0, 5.0]
        self.assertEqual(database.update_video_sync_offset("vidSync1234", 12.0), 5.0)

        database.save_cached_transcript(
            {
                "video_id": "vidSync1234",
                "url": "https://www.youtube.com/watch?v=vidSync1234",
                "title": "Sync Demo",
                "language": "de",
                "subtitle_source": "automatic",
                "translation_language": None,
                "available_languages": ["de"],
                "segments": [
                    {"id": 1, "start": 0.0, "end": 2.0, "text": "Hallo Welt", "translation": None, "words": []},
                    {"id": 2, "start": 2.0, "end": 4.0, "text": "Wie geht es dir?", "translation": None, "words": []},
                ],
            },
            target_language="es",
        )

        ok = database.update_cached_segment_translations(
            video_id="vidSync1234",
            target_language="es",
            translations_by_id={1: "Hola mundo", 2: "¿Cómo estás?"},
            translation_language_label="es-ai",
        )
        self.assertTrue(ok)

        reloaded = database.get_cached_transcript("vidSync1234", target_language="es")
        assert reloaded is not None
        self.assertEqual(reloaded["translation_language"], "es-ai")
        self.assertEqual(reloaded["segments"][0]["translation"], "Hola mundo")
        self.assertEqual(reloaded["segments"][1]["translation"], "¿Cómo estás?")

    def test_sqlite_wal_mode_and_deterministic_recent_videos(self) -> None:
        with database.get_connection() as conn:
            journal_mode = conn.execute("PRAGMA journal_mode;").fetchone()[0]
            busy_timeout = conn.execute("PRAGMA busy_timeout;").fetchone()[0]
        self.assertEqual(str(journal_mode).lower(), "wal")
        self.assertGreaterEqual(int(busy_timeout), 5000)

        database.touch_video_history("vidDet12345", "https://www.youtube.com/watch?v=vidDet12345", "Old Title", "de")
        database.save_cached_transcript(
            {
                "video_id": "vidDet12345",
                "url": "https://www.youtube.com/watch?v=vidDet12345",
                "title": "Latest Title",
                "language": "de",
                "subtitle_source": "manual",
                "translation_language": "es",
                "available_languages": ["de", "es"],
                "segments": [],
            },
            target_language="es",
        )
        recents = database.list_recent_videos()
        self.assertEqual(len(recents), 1)
        self.assertEqual(recents[0]["title"], "Latest Title")


if __name__ == "__main__":
    unittest.main()
