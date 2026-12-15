import os
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.services import ai_service


class AIExplainServiceTests(unittest.TestCase):
    def test_graceful_fallback_without_api_key(self) -> None:
        with patch.object(ai_service, "_get_api_key", return_value=None):
            res = ai_service.explain_selection(
                selected_text="life hack",
                context_sentence="So I want to start by offering you a free no-tech life hack.",
                target_language="Español",
            )
        self.assertFalse(res["available"])
        self.assertIsNone(res["meaning"])
        self.assertIn("GEMINI_API_KEY", res["message"])

    def test_structured_gemini_idiom_response(self) -> None:
        fake_parsed = ai_service.GeminiExplanationSchema(
            meaning="Truco ingenioso que facilita una tarea cotidiana",
            is_idiom=True,
            literal_translation="pirateo de la vida",
            register="Coloquial",
            extra_example="Using a binder clip to organize cables is a great life hack. — Usar una pinza para organizar cables es un gran truco práctico.",
        )

        class FakeModels:
            def generate_content(self, **_kwargs):
                return SimpleNamespace(parsed=fake_parsed, text="")

        class FakeClient:
            def __init__(self, api_key: str, http_options=None):
                self.api_key = api_key
                assert http_options is not None and http_options.timeout == ai_service.GEMINI_TIMEOUT_MS
                self.models = FakeModels()

        with (
            patch.object(ai_service, "_get_api_key", return_value="test-key-123"),
            patch("google.genai.Client", FakeClient),
        ):
            res = ai_service.explain_selection(
                selected_text="life hack",
                context_sentence="So I want to start by offering you a free no-tech life hack.",
                target_language="Español",
            )

        self.assertTrue(res["available"])
        self.assertIsNone(res["message"])
        self.assertEqual(res["meaning"], fake_parsed.meaning)
        self.assertTrue(res["is_idiom"])
        self.assertEqual(res["literal_translation"], "pirateo de la vida")
        self.assertEqual(res["register"], "Coloquial")
        self.assertIn("binder clip", res["extra_example"])

    def test_non_idiom_clears_literal_translation(self) -> None:
        fake_parsed = ai_service.GeminiExplanationSchema(
            meaning="Ofrecer o proponer algo",
            is_idiom=False,
            literal_translation="ofreciendo",
            register="Neutro",
            extra_example="She is offering free workshops. — Ella ofrece talleres gratuitos.",
        )

        class FakeModels:
            def generate_content(self, **_kwargs):
                return SimpleNamespace(parsed=fake_parsed, text="")

        class FakeClient:
            def __init__(self, api_key: str, http_options=None):
                self.api_key = api_key
                self.http_options = http_options
                self.models = FakeModels()

        with (
            patch.object(ai_service, "_get_api_key", return_value="test-key-123"),
            patch("google.genai.Client", FakeClient),
        ):
            res = ai_service.explain_selection(
                selected_text="offering",
                context_sentence="offering you a free no-tech life hack",
                target_language="Español",
            )

        self.assertTrue(res["available"])
        self.assertFalse(res["is_idiom"])
        self.assertIsNone(res["literal_translation"])
        self.assertEqual(res["register"], "Neutro")

    def test_translate_segments_batch_fallback_without_api_key(self) -> None:
        with patch.object(ai_service, "_get_api_key", return_value=None):
            res = ai_service.translate_segments_batch(
                segments=[{"id": 1, "text": "Hallo Welt"}],
                target_language="es",
                source_language="de",
            )
        self.assertFalse(res["available"])
        self.assertEqual(res["translations"], {})
        self.assertIn("GEMINI_API_KEY", res["message"])

    def test_translate_segments_batch_structured_response(self) -> None:
        fake_parsed = ai_service.GeminiBatchTranslationSchema(
            translations=[
                ai_service.SegmentTranslationItem(id=1, translation="Hola mundo"),
                ai_service.SegmentTranslationItem(id=2, translation="¿Cómo estás?"),
            ]
        )

        class FakeModels:
            def generate_content(self, **_kwargs):
                return SimpleNamespace(parsed=fake_parsed, text="")

        class FakeClient:
            def __init__(self, api_key: str, http_options=None):
                self.api_key = api_key
                assert http_options is not None and http_options.timeout == ai_service.GEMINI_TIMEOUT_MS
                self.models = FakeModels()

        with (
            patch.object(ai_service, "_get_api_key", return_value="test-key-123"),
            patch("google.genai.Client", FakeClient),
        ):
            res = ai_service.translate_segments_batch(
                segments=[
                    {"id": 1, "text": "Hallo Welt"},
                    {"id": 2, "text": "Wie geht es dir?"},
                ],
                target_language="es",
                source_language="de",
            )

        self.assertTrue(res["available"])
        self.assertEqual(res["translations"], {1: "Hola mundo", 2: "¿Cómo estás?"})

    def test_gemini_model_404_automatically_falls_back_to_current_flash_model(self) -> None:
        ai_service._RESOLVED_MODEL_CACHE.clear()
        fake_parsed = ai_service.GeminiBatchTranslationSchema(
            translations=[ai_service.SegmentTranslationItem(id=1, translation="Hola mundo")]
        )
        attempted_models: list[str] = []

        class FakeModels:
            def generate_content(self, model: str, **_kwargs):
                attempted_models.append(model)
                if model == "gemini-2.5-flash":
                    raise RuntimeError("404 NOT_FOUND: model no longer available")
                return SimpleNamespace(parsed=fake_parsed, text="")

        class FakeClient:
            def __init__(self, api_key: str, http_options=None):
                self.models = FakeModels()

        with (
            patch.object(ai_service, "_get_api_key", return_value="test-key-123"),
            patch.object(ai_service, "_get_model_name", return_value="gemini-2.5-flash"),
            patch("google.genai.Client", FakeClient),
        ):
            res = ai_service.translate_segments_batch(
                segments=[{"id": 1, "text": "Hallo Welt"}],
                target_language="es",
                source_language="de",
            )

        self.assertTrue(res["available"])
        self.assertEqual(res["translations"], {1: "Hola mundo"})
        self.assertEqual(attempted_models[0], "gemini-2.5-flash")
        self.assertEqual(attempted_models[1], "gemini-3.5-flash-lite")

    def test_translate_with_fallback_works_without_gemini_key_using_free_translator(self) -> None:
        with (
            patch.object(ai_service, "_get_api_key", return_value=None),
            patch.object(
                ai_service,
                "_translate_google_gtx",
                return_value="Hola mundo\n¿Cómo estás?",
            ),
        ):
            res = ai_service.translate_segments_with_fallback(
                segments=[
                    {"id": 1, "text": "Hallo Welt"},
                    {"id": 2, "text": "Wie geht es dir?"},
                ],
                target_language="es",
                source_language="de",
                force_ai=False,
            )

        self.assertTrue(res["available"])
        self.assertEqual(res["provider"], "free")
        self.assertIsNone(res["message"])
        self.assertEqual(res["translations"], {1: "Hola mundo", 2: "¿Cómo estás?"})

    def test_translate_with_fallback_uses_free_when_gemini_fails(self) -> None:
        with (
            patch.object(ai_service, "_get_api_key", return_value="test-key-123"),
            patch.object(
                ai_service,
                "translate_segments_batch",
                return_value={
                    "available": False,
                    "message": "No se pudo traducir el bloque con Gemini (ClientError).",
                    "translations": {},
                },
            ),
            patch.object(
                ai_service,
                "_translate_google_gtx",
                return_value="solo estar y tú conmigo en el mío",
            ),
        ):
            res = ai_service.translate_segments_with_fallback(
                segments=[{"id": 28, "text": "bloß sein und du mit in mein"}],
                target_language="es",
                source_language="de",
                force_ai=False,
            )

        self.assertTrue(res["available"])
        self.assertEqual(res["provider"], "free")
        self.assertIsNone(res["message"])
        self.assertEqual(res["translations"], {28: "solo estar y tú conmigo en el mío"})

    def test_explain_selection_recovers_from_transient_server_error_via_fallback_model(self) -> None:
        ai_service._RESOLVED_MODEL_CACHE.clear()
        fake_parsed = ai_service.GeminiExplanationSchema(
            meaning="Charco de barro (error de transcripción por Matschpfützen)",
            is_idiom=False,
            literal_translation=None,
            register="Coloquial",
            extra_example="Die Kinder springen in Matschpfützen. — Los niños saltan en charcos de barro.",
        )
        attempted_models: list[str] = []

        class ServerError(Exception):
            code = 503

        class FakeModels:
            def generate_content(self, model: str, **_kwargs):
                attempted_models.append(model)
                if len(attempted_models) == 1:
                    raise ServerError("503 UNAVAILABLE: model overloaded")
                return SimpleNamespace(parsed=fake_parsed, text="")

        class FakeClient:
            def __init__(self, api_key: str, http_options=None):
                self.models = FakeModels()

        with (
            patch.object(ai_service, "_get_api_key", return_value="test-key-123"),
            patch.object(ai_service, "_get_model_name", return_value="gemini-3.5-flash-lite"),
            patch.object(ai_service.time, "sleep", return_value=None),
            patch("google.genai.Client", FakeClient),
        ):
            res = ai_service.explain_selection(
                selected_text="Matschup",
                context_sentence="Bei uns heißt das, in Matschup fützen herumzuspringen.",
                target_language="Español",
                source_language="de",
            )

        self.assertTrue(res["available"])
        self.assertEqual(attempted_models, ["gemini-3.5-flash-lite", "gemini-3.5-flash"])
        self.assertIn("barro", res["meaning"])

    def test_explain_selection_falls_back_to_free_translator_when_all_gemini_models_fail(self) -> None:
        ai_service._RESOLVED_MODEL_CACHE.clear()

        class ServerError(Exception):
            code = 503

        class FakeModels:
            def generate_content(self, **_kwargs):
                raise ServerError("503 UNAVAILABLE")

        class FakeClient:
            def __init__(self, api_key: str, http_options=None):
                self.models = FakeModels()

        with (
            patch.object(ai_service, "_get_api_key", return_value="test-key-123"),
            patch.object(ai_service, "_get_model_name", return_value="gemini-3.5-flash-lite"),
            patch.object(ai_service.time, "sleep", return_value=None),
            patch("google.genai.Client", FakeClient),
            patch.object(
                ai_service,
                "_translate_google_gtx",
                side_effect=["tonterías", "no solo hay tonterías ahí"],
            ),
        ):
            res = ai_service.explain_selection(
                selected_text="unsinn",
                context_sentence="da steht gar nicht nur unsinn",
                target_language="Español",
                source_language="de",
            )

        self.assertTrue(res["available"])
        self.assertEqual(res["meaning"], "tonterías")
        self.assertEqual(res["register"], "Neutro")
        self.assertIn("no solo hay tonterías ahí", res["extra_example"])


if __name__ == "__main__":
    unittest.main()
