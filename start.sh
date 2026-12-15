#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKEND_DIR="$ROOT_DIR/backend"
FRONTEND_DIR="$ROOT_DIR/frontend"
BACKEND_URL="http://127.0.0.1:8000"
FRONTEND_URL="http://localhost:5173"

if [[ -x "$BACKEND_DIR/.venv/Scripts/python.exe" ]]; then
  PYTHON_BIN="$BACKEND_DIR/.venv/Scripts/python.exe"
elif [[ -x "$BACKEND_DIR/.venv/bin/python" ]]; then
  PYTHON_BIN="$BACKEND_DIR/.venv/bin/python"
else
  echo "Error: No se encontró el entorno virtual en backend/.venv" >&2
  exit 1
fi

if [[ ! -f "$FRONTEND_DIR/node_modules/vite/bin/vite.js" ]]; then
  echo "Error: Dependencias del frontend no instaladas. Ejecuta: npm --prefix frontend install" >&2
  exit 1
fi

BACKEND_PID=""
FRONTEND_PID=""
CLEANED_UP=0

kill_tree() {
  local pid="$1"
  if [[ -z "$pid" ]]; then
    return
  fi

  case "$(uname -s)" in
    MINGW*|MSYS*|CYGWIN*)
      # Resolve native Windows PID BEFORE killing the MSYS wrapper process
      local win_pid=""
      win_pid="$(ps -W 2>/dev/null | awk -v p="$pid" '$1 == p { print $4; exit }')"
      if [[ -n "$win_pid" ]]; then
        taskkill //PID "$win_pid" //T //F >/dev/null 2>&1 || true
      fi
      ;;
  esac

  if kill -0 "$pid" 2>/dev/null; then
    kill "$pid" 2>/dev/null || true
  fi
}

cleanup() {
  if [[ "$CLEANED_UP" -eq 1 ]]; then
    return
  fi
  CLEANED_UP=1
  echo ""
  echo "Cerrando LingoTube..."
  kill_tree "$FRONTEND_PID"
  kill_tree "$BACKEND_PID"
  wait "$FRONTEND_PID" 2>/dev/null || true
  wait "$BACKEND_PID" 2>/dev/null || true
  echo "Backend y frontend detenidos correctamente."
}

trap cleanup INT TERM EXIT

wait_for_url() {
  local url="$1"
  local label="$2"
  local pid="$3"
  local attempts=40
  for ((i = 1; i <= attempts; i++)); do
    if ! kill -0 "$pid" 2>/dev/null; then
      echo "Error: El proceso de $label terminó inesperadamente al iniciar." >&2
      return 1
    fi
    if "$PYTHON_BIN" -c "import sys, urllib.request; urllib.request.urlopen(sys.argv[1], timeout=1)" "$url" >/dev/null 2>&1; then
      return 0
    fi
    sleep 0.25
  done
  echo "Error: Tiempo de espera agotado para $label ($url)" >&2
  return 1
}

check_port_free() {
  local port="$1"
  local service_name="$2"
  if ! "$PYTHON_BIN" -c "import socket, sys; s = socket.socket(); s.settimeout(0.5); busy = (s.connect_ex(('127.0.0.1', int(sys.argv[1]))) == 0); s.close(); sys.exit(1 if busy else 0)" "$port"; then
    echo "Error: El puerto $port ($service_name) ya está en uso. Cierra la instancia previa de LingoTube e inténtalo de nuevo." >&2
    exit 1
  fi
}

open_browser() {
  if [[ "${LINGOTUBE_NO_OPEN:-0}" == "1" ]]; then
    return
  fi
  case "$(uname -s)" in
    Darwin)
      open "$FRONTEND_URL" >/dev/null 2>&1 || true
      ;;
    MINGW*|MSYS*|CYGWIN*)
      cmd.exe //c start "" "$FRONTEND_URL" >/dev/null 2>&1 || true
      ;;
    *)
      if command -v xdg-open >/dev/null 2>&1; then
        xdg-open "$FRONTEND_URL" >/dev/null 2>&1 || true
      elif command -v wslview >/dev/null 2>&1; then
        wslview "$FRONTEND_URL" >/dev/null 2>&1 || true
      fi
      ;;
  esac
}

echo "Iniciando LingoTube..."

check_port_free 8000 "FastAPI backend"
check_port_free 5173 "Vite frontend"

(
  cd "$BACKEND_DIR"
  exec "$PYTHON_BIN" -m uvicorn app.main:app --host 0.0.0.0 --port 8000
) &
BACKEND_PID=$!

(
  cd "$FRONTEND_DIR"
  exec node node_modules/vite/bin/vite.js --host --port 5173 --strictPort
) &
FRONTEND_PID=$!

wait_for_url "$BACKEND_URL/api/health" "FastAPI backend" "$BACKEND_PID"
wait_for_url "$FRONTEND_URL" "Vite frontend" "$FRONTEND_PID"

LAN_IP="$("$PYTHON_BIN" -c "import socket; s=socket.socket(socket.AF_INET, socket.SOCK_DGRAM); s.connect(('8.8.8.8', 80)); print(s.getsockname()[0]); s.close()" 2>/dev/null || true)"

echo ""
echo "LingoTube está listo:"
echo "  Frontend: $FRONTEND_URL"
if [[ -n "$LAN_IP" ]]; then
  echo "  Móvil (Wi-Fi): http://$LAN_IP:5173"
fi
echo "  Backend:  $BACKEND_URL"
echo "  Pulsa Ctrl+C para detener ambos servicios."
echo ""

open_browser

wait "$BACKEND_PID" "$FRONTEND_PID"
