from contextlib import contextmanager
import json
import sqlite3
from collections.abc import Iterator
from pathlib import Path
from typing import Any

DB_PATH = Path(__file__).resolve().parent.parent / "lingotube.db"


@contextmanager
def get_connection() -> Iterator[sqlite3.Connection]:
    conn = sqlite3.connect(DB_PATH, timeout=15.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode = WAL;")
    conn.execute("PRAGMA synchronous = NORMAL;")
    conn.execute("PRAGMA busy_timeout = 5000;")
    conn.execute("PRAGMA foreign_keys = ON;")
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def init_db() -> None:
    with get_connection() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS videos (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                youtube_id TEXT UNIQUE NOT NULL,
                url TEXT NOT NULL,
                title TEXT,
                language TEXT,
                last_position_seconds REAL NOT NULL DEFAULT 0.0,
                sync_offset_seconds REAL NOT NULL DEFAULT 0.0,
                last_watched_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP
            );

            CREATE TABLE IF NOT EXISTS video_transcripts (
                video_id TEXT NOT NULL,
                target_language TEXT NOT NULL DEFAULT 'es',
                url TEXT NOT NULL,
                title TEXT NOT NULL,
                channel TEXT,
                duration REAL,
                thumbnail TEXT,
                language TEXT,
                subtitle_source TEXT,
                translation_language TEXT,
                available_languages_json TEXT NOT NULL DEFAULT '[]',
                segments_json TEXT NOT NULL DEFAULT '[]',
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (video_id, target_language)
            );

            CREATE TABLE IF NOT EXISTS vocabulary (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                term TEXT NOT NULL,
                translation TEXT,
                context_sentence TEXT,
                item_type TEXT DEFAULT 'word',
                video_id INTEGER,
                timestamp_seconds REAL,
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (video_id) REFERENCES videos(id) ON DELETE SET NULL
            );

            CREATE TABLE IF NOT EXISTS saved_items (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                video_id TEXT NOT NULL,
                video_title TEXT NOT NULL DEFAULT '',
                text TEXT NOT NULL,
                context_sentence TEXT NOT NULL DEFAULT '',
                timestamp REAL NOT NULL DEFAULT 0.0,
                category TEXT NOT NULL CHECK (category IN ('vocabulario', 'frase_hecha', 'gramatica')),
                color TEXT NOT NULL,
                meaning TEXT,
                is_idiom INTEGER NOT NULL DEFAULT 0,
                literal_translation TEXT,
                register TEXT,
                extra_example TEXT,
                notes TEXT,
                mastery_level INTEGER NOT NULL DEFAULT 0 CHECK (mastery_level BETWEEN 0 AND 3),
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP
            );

            CREATE INDEX IF NOT EXISTS idx_saved_items_video_id ON saved_items(video_id);
            CREATE INDEX IF NOT EXISTS idx_saved_items_category ON saved_items(category);
            """
        )

        # Idempotent migration for existing databases created before Phase 5
        existing_cols = {
            row["name"]
            for row in conn.execute("PRAGMA table_info(saved_items)").fetchall()
        }
        migrations = [
            ("is_idiom", "INTEGER NOT NULL DEFAULT 0"),
            ("literal_translation", "TEXT"),
            ("register", "TEXT"),
            ("extra_example", "TEXT"),
        ]
        for col_name, col_def in migrations:
            if col_name not in existing_cols:
                conn.execute(
                    f"ALTER TABLE saved_items ADD COLUMN {col_name} {col_def}"
                )

        video_cols = {
            row["name"]
            for row in conn.execute("PRAGMA table_info(videos)").fetchall()
        }
        if "last_position_seconds" not in video_cols:
            conn.execute(
                "ALTER TABLE videos ADD COLUMN last_position_seconds REAL NOT NULL DEFAULT 0.0"
            )
        if "sync_offset_seconds" not in video_cols:
            conn.execute(
                "ALTER TABLE videos ADD COLUMN sync_offset_seconds REAL NOT NULL DEFAULT 0.0"
            )


def touch_video_history(
    video_id: str,
    url: str,
    title: str | None,
    language: str | None,
) -> None:
    with get_connection() as conn:
        conn.execute(
            """
            INSERT INTO videos (youtube_id, url, title, language, last_watched_at)
            VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
            ON CONFLICT(youtube_id) DO UPDATE SET
                url = excluded.url,
                title = COALESCE(excluded.title, videos.title),
                language = COALESCE(excluded.language, videos.language),
                last_watched_at = CURRENT_TIMESTAMP
            """,
            (video_id, url, title, language),
        )


def get_cached_transcript(
    video_id: str,
    target_language: str = "es",
) -> dict[str, Any] | None:
    with get_connection() as conn:
        row = conn.execute(
            """
            SELECT
                video_id,
                url,
                title,
                channel,
                duration,
                thumbnail,
                language,
                subtitle_source,
                translation_language,
                available_languages_json,
                segments_json
            FROM video_transcripts
            WHERE video_id = ? AND target_language = ?
            """,
            (video_id, target_language),
        ).fetchone()

    if row is None:
        return None

    return {
        "video_id": row["video_id"],
        "url": row["url"],
        "title": row["title"],
        "channel": row["channel"],
        "duration": row["duration"],
        "thumbnail": row["thumbnail"],
        "language": row["language"],
        "subtitle_source": row["subtitle_source"],
        "translation_language": row["translation_language"],
        "available_languages": json.loads(row["available_languages_json"]),
        "segments": json.loads(row["segments_json"]),
        "cached": True,
    }


def save_cached_transcript(
    data: dict[str, Any],
    target_language: str = "es",
) -> None:
    with get_connection() as conn:
        conn.execute(
            """
            INSERT INTO video_transcripts (
                video_id,
                target_language,
                url,
                title,
                channel,
                duration,
                thumbnail,
                language,
                subtitle_source,
                translation_language,
                available_languages_json,
                segments_json,
                updated_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
            ON CONFLICT(video_id, target_language) DO UPDATE SET
                url = excluded.url,
                title = excluded.title,
                channel = excluded.channel,
                duration = excluded.duration,
                thumbnail = excluded.thumbnail,
                language = excluded.language,
                subtitle_source = excluded.subtitle_source,
                translation_language = excluded.translation_language,
                available_languages_json = excluded.available_languages_json,
                segments_json = excluded.segments_json,
                updated_at = CURRENT_TIMESTAMP
            """,
            (
                data["video_id"],
                target_language,
                data["url"],
                data["title"],
                data.get("channel"),
                data.get("duration"),
                data.get("thumbnail"),
                data.get("language"),
                data.get("subtitle_source"),
                data.get("translation_language"),
                json.dumps(data.get("available_languages", []), ensure_ascii=False),
                json.dumps(data.get("segments", []), ensure_ascii=False),
            ),
        )


def update_cached_segment_translations(
    video_id: str,
    target_language: str,
    translations_by_id: dict[int, str],
    translation_language_label: str | None = None,
) -> bool:
    """Merge translated lines into cached video_transcripts.segments_json in SQLite."""
    if not translations_by_id:
        return False

    norm_target = target_language.strip().lower() or "es"
    with get_connection() as conn:
        row = conn.execute(
            """
            SELECT segments_json, translation_language
            FROM video_transcripts
            WHERE video_id = ? AND target_language = ?
            """,
            (video_id, norm_target),
        ).fetchone()
        if row is None:
            return False

        segments = json.loads(row["segments_json"])
        changed = False
        for seg in segments:
            seg_id = seg.get("id")
            if isinstance(seg_id, int) and seg_id in translations_by_id:
                new_text = translations_by_id[seg_id].strip()
                if new_text and seg.get("translation") != new_text:
                    seg["translation"] = new_text
                    changed = True

        new_trans_lang = (
            translation_language_label
            or row["translation_language"]
            or norm_target
        )
        if changed or new_trans_lang != row["translation_language"]:
            conn.execute(
                """
                UPDATE video_transcripts
                SET segments_json = ?,
                    translation_language = ?,
                    updated_at = CURRENT_TIMESTAMP
                WHERE video_id = ? AND target_language = ?
                """,
                (
                    json.dumps(segments, ensure_ascii=False),
                    new_trans_lang,
                    video_id,
                    norm_target,
                ),
            )
        return True


def update_cached_whisper_transcript(
    video_id: str,
    target_language: str,
    segments: list[dict[str, Any]],
    language: str | None = None,
) -> bool:
    """Replace cached transcript segments with Whisper output and mark source as WHISPER."""
    norm_target = target_language.strip().lower() or "es"
    with get_connection() as conn:
        row = conn.execute(
            """
            SELECT video_id, language
            FROM video_transcripts
            WHERE video_id = ? AND target_language = ?
            """,
            (video_id, norm_target),
        ).fetchone()
        if row is None:
            return False

        final_lang = language or row["language"]
        conn.execute(
            """
            UPDATE video_transcripts
            SET segments_json = ?,
                subtitle_source = 'WHISPER',
                language = ?,
                updated_at = CURRENT_TIMESTAMP
            WHERE video_id = ? AND target_language = ?
            """,
            (
                json.dumps(segments, ensure_ascii=False),
                final_lang,
                video_id,
                norm_target,
            ),
        )
        if final_lang:
            conn.execute(
                "UPDATE videos SET language = ? WHERE youtube_id = ?",
                (final_lang, video_id),
            )
        return True


def get_video_sync_offset(video_id: str) -> float:
    with get_connection() as conn:
        row = conn.execute(
            "SELECT sync_offset_seconds FROM videos WHERE youtube_id = ?",
            (video_id,),
        ).fetchone()
    if row is None or row["sync_offset_seconds"] is None:
        return 0.0
    return round(max(-5.0, min(5.0, float(row["sync_offset_seconds"]))), 2)


def update_video_sync_offset(video_id: str, offset_seconds: float) -> float:
    safe_offset = round(max(-5.0, min(5.0, float(offset_seconds))), 2)
    with get_connection() as conn:
        cursor = conn.execute(
            """
            UPDATE videos
            SET sync_offset_seconds = ?
            WHERE youtube_id = ?
            """,
            (safe_offset, video_id),
        )
        if cursor.rowcount == 0:
            conn.execute(
                """
                INSERT INTO videos (youtube_id, url, sync_offset_seconds, last_watched_at)
                VALUES (?, ?, ?, CURRENT_TIMESTAMP)
                """,
                (
                    video_id,
                    f"https://www.youtube.com/watch?v={video_id}",
                    safe_offset,
                ),
            )
    return safe_offset


def get_video_progress(video_id: str) -> float:
    with get_connection() as conn:
        row = conn.execute(
            "SELECT last_position_seconds FROM videos WHERE youtube_id = ?",
            (video_id,),
        ).fetchone()
    if row is None or row["last_position_seconds"] is None:
        return 0.0
    return max(0.0, float(row["last_position_seconds"]))


def update_video_progress(video_id: str, position_seconds: float) -> float:
    safe_pos = round(max(0.0, float(position_seconds)), 2)
    with get_connection() as conn:
        cursor = conn.execute(
            """
            UPDATE videos
            SET last_position_seconds = ?, last_watched_at = CURRENT_TIMESTAMP
            WHERE youtube_id = ?
            """,
            (safe_pos, video_id),
        )
        if cursor.rowcount == 0:
            conn.execute(
                """
                INSERT INTO videos (youtube_id, url, last_position_seconds, last_watched_at)
                VALUES (?, ?, ?, CURRENT_TIMESTAMP)
                """,
                (
                    video_id,
                    f"https://www.youtube.com/watch?v={video_id}",
                    safe_pos,
                ),
            )
    return safe_pos


def list_recent_videos(limit: int = 15) -> list[dict[str, Any]]:
    with get_connection() as conn:
        rows = conn.execute(
            """
            SELECT
                v.youtube_id AS video_id,
                v.url AS url,
                COALESCE(vt.title, v.title, v.youtube_id) AS title,
                vt.channel AS channel,
                vt.duration AS duration,
                vt.thumbnail AS thumbnail,
                COALESCE(vt.language, v.language) AS language,
                COALESCE(v.last_position_seconds, 0.0) AS last_position_seconds,
                COALESCE(v.sync_offset_seconds, 0.0) AS sync_offset_seconds,
                v.last_watched_at AS last_watched_at
            FROM videos v
            LEFT JOIN (
                SELECT video_id, title, channel, duration, thumbnail, language
                FROM (
                    SELECT
                        video_id,
                        title,
                        channel,
                        duration,
                        thumbnail,
                        language,
                        ROW_NUMBER() OVER (
                            PARTITION BY video_id
                            ORDER BY updated_at DESC, target_language ASC
                        ) AS rn
                    FROM video_transcripts
                )
                WHERE rn = 1
            ) vt ON vt.video_id = v.youtube_id
            ORDER BY v.last_watched_at DESC
            LIMIT ?
            """,
            (limit,),
        ).fetchall()

    return [dict(row) for row in rows]


CATEGORY_DEFAULT_COLORS: dict[str, str] = {
    "vocabulario": "yellow",
    "frase_hecha": "purple",
    "gramatica": "blue",
}


_SAVED_ITEM_SELECT = """
    SELECT
        id,
        video_id,
        video_title,
        text,
        context_sentence,
        timestamp,
        category,
        color,
        meaning,
        is_idiom,
        literal_translation,
        register,
        extra_example,
        notes,
        mastery_level,
        created_at
    FROM saved_items
"""


def _row_to_saved_item(row: sqlite3.Row) -> dict[str, Any]:
    item = dict(row)
    item["is_idiom"] = bool(item.get("is_idiom", 0))
    return item


def list_saved_items(
    video_id: str | None = None,
    category: str | None = None,
    search: str | None = None,
) -> list[dict[str, Any]]:
    conditions: list[str] = []
    params: list[Any] = []

    if video_id:
        conditions.append("video_id = ?")
        params.append(video_id.strip())

    if category:
        conditions.append("category = ?")
        params.append(category.strip())

    if search and search.strip():
        like = f"%{search.strip().lower()}%"
        conditions.append(
            "(LOWER(text) LIKE ? OR LOWER(context_sentence) LIKE ? OR "
            "LOWER(COALESCE(meaning, '')) LIKE ? OR LOWER(COALESCE(notes, '')) LIKE ? OR "
            "LOWER(COALESCE(extra_example, '')) LIKE ? OR LOWER(video_title) LIKE ?)"
        )
        params.extend([like, like, like, like, like, like])

    where_clause = f"WHERE {' AND '.join(conditions)}" if conditions else ""
    query = f"""
        {_SAVED_ITEM_SELECT}
        {where_clause}
        ORDER BY datetime(created_at) DESC, id DESC
    """
    with get_connection() as conn:
        rows = conn.execute(query, params).fetchall()

    return [_row_to_saved_item(row) for row in rows]


def get_saved_item(item_id: int) -> dict[str, Any] | None:
    with get_connection() as conn:
        row = conn.execute(
            f"{_SAVED_ITEM_SELECT} WHERE id = ?",
            (item_id,),
        ).fetchone()
    return _row_to_saved_item(row) if row is not None else None


def create_saved_item(data: dict[str, Any]) -> dict[str, Any]:
    category = data["category"]
    color = data.get("color") or CATEGORY_DEFAULT_COLORS.get(category, "yellow")
    with get_connection() as conn:
        cursor = conn.execute(
            """
            INSERT INTO saved_items (
                video_id,
                video_title,
                text,
                context_sentence,
                timestamp,
                category,
                color,
                meaning,
                is_idiom,
                literal_translation,
                register,
                extra_example,
                notes,
                mastery_level
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                data["video_id"],
                data.get("video_title", ""),
                data["text"].strip(),
                data.get("context_sentence", "").strip(),
                float(data.get("timestamp", 0.0)),
                category,
                color,
                data.get("meaning"),
                1 if data.get("is_idiom") else 0,
                data.get("literal_translation"),
                data.get("register"),
                data.get("extra_example"),
                data.get("notes"),
                int(data.get("mastery_level", 0)),
            ),
        )
        item_id = int(cursor.lastrowid)

    created = get_saved_item(item_id)
    assert created is not None
    return created


def update_saved_item(item_id: int, updates: dict[str, Any]) -> dict[str, Any] | None:
    if not updates:
        return get_saved_item(item_id)

    allowed = {
        "text",
        "context_sentence",
        "timestamp",
        "category",
        "color",
        "meaning",
        "is_idiom",
        "literal_translation",
        "register",
        "extra_example",
        "notes",
        "mastery_level",
    }
    fields: list[str] = []
    params: list[Any] = []
    for key, value in updates.items():
        if key not in allowed:
            continue
        fields.append(f"{key} = ?")
        if key == "is_idiom":
            params.append(1 if value else 0)
        elif key in {"text", "context_sentence"} and isinstance(value, str):
            params.append(value.strip())
        else:
            params.append(value)

    if not fields:
        return get_saved_item(item_id)

    params.append(item_id)
    with get_connection() as conn:
        cursor = conn.execute(
            f"UPDATE saved_items SET {', '.join(fields)} WHERE id = ?",
            params,
        )
        if cursor.rowcount == 0:
            return None

    return get_saved_item(item_id)


def delete_saved_item(item_id: int) -> bool:
    with get_connection() as conn:
        cursor = conn.execute("DELETE FROM saved_items WHERE id = ?", (item_id,))
        return cursor.rowcount > 0


