"""Live verification script for POST /api/video/load (extract + SQLite cache check)."""

import json
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent
TEST_URL = sys.argv[1] if len(sys.argv) > 1 else "https://www.youtube.com/watch?v=jNQXAC9IVRw"
API_URL = "http://127.0.0.1:8000/api/video/load"


def post_load(url: str, force_refresh: bool = False) -> tuple[dict, float]:
    body = json.dumps({"url": url, "target_language": "es", "force_refresh": force_refresh}).encode("utf-8")
    req = urllib.request.Request(
        API_URL,
        data=body,
        headers={"Content-Type": "application/json", "Origin": "http://localhost:5173"},
        method="POST",
    )
    t0 = time.perf_counter()
    with urllib.request.urlopen(req, timeout=45) as resp:
        elapsed = time.perf_counter() - t0
        data = json.loads(resp.read().decode("utf-8"))
    return data, elapsed


def wait_for_server(timeout: float = 10.0) -> None:
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            with urllib.request.urlopen("http://127.0.0.1:8000/api/health", timeout=2) as resp:
                if resp.status == 200:
                    return
        except Exception:
            time.sleep(0.25)
    raise RuntimeError("Uvicorn server did not start in time.")


def main() -> int:
    proc = subprocess.Popen(
        [sys.executable, "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", "8000"],
        cwd=str(BACKEND_DIR),
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    try:
        wait_for_server()

        print(f"[1/2] POST {API_URL} (force_refresh=True) -> {TEST_URL}")
        first, t1 = post_load(TEST_URL, force_refresh=True)
        print(f"  OK in {t1:.2f}s | cached={first['cached']} | video_id={first['video_id']}")
        print(f"  title={first['title']!r}")
        print(
            f"  language={first['language']} ({first['subtitle_source']}) | "
            f"translation_language={first['translation_language']} | "
            f"segments={len(first['segments'])}"
        )

        assert first["cached"] is False, "Expected fresh extraction on force_refresh=True"
        assert len(first["segments"]) > 0, "Expected at least one transcript segment"

        print("\n  Sample normalized segments:")
        for seg in first["segments"][:3]:
            print(
                f"    #{seg['id']} [{seg['start']}s - {seg['end']}s] "
                f"{seg['text']!r} | es={seg['translation']!r}"
            )
            print(f"       words ({len(seg['words'])}): {seg['words'][:4]}")
            assert seg["words"], f"Segment #{seg['id']} has no words"
            for w in seg["words"]:
                assert w["start"] <= w["end"], f"Invalid word timing: {w}"

        print(f"\n[2/2] POST {API_URL} (second call -> should hit SQLite cache)")
        second, t2 = post_load(TEST_URL, force_refresh=False)
        print(f"  OK in {t2*1000:.1f}ms | cached={second['cached']} | segments={len(second['segments'])}")
        assert second["cached"] is True, "Expected cached=True on second call"
        assert second["segments"] == first["segments"], "Cached segments should match fresh segments"

        print("\nVerification PASSED!")
        return 0
    except urllib.error.HTTPError as err:
        print(f"HTTP {err.code}: {err.read().decode('utf-8', errors='replace')}", file=sys.stderr)
        return 1
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()


if __name__ == "__main__":
    raise SystemExit(main())
