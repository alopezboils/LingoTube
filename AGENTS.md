# AGENTS.md — Manual Operativo Permanente de LingoTube

Este archivo define la arquitectura real, el protocolo de trabajo obligatorio, los estándares de calidad y los límites operativos que **todo agente** debe seguir en cada sesión sobre este repositorio.

---

## 1. Arquitectura real del proyecto

**LingoTube** es una aplicación web local para aprender idiomas con vídeos de YouTube (3 columnas redimensionables en modo oscuro, karaoke palabra por palabra, traducción con blur, subrayador con pausa automática, explicaciones contextuales con Gemini, flashcards y exportación a Anki).

### Estructura actual de carpetas

```text
lingotube/
├── AGENTS.md                         # Este manual operativo
├── CAPACIDADES.txt                   # Inventario real: hecho, pendiente y tareas manuales
├── FALLOS_Y_REGLAS.md                # Auditoría viva, reglas preventivas (R-01..R-19) e historial de bugs
├── README.md                         # Guía rápida de configuración (.env) y arranque
├── start.bat                         # Lanzador Windows de doble clic (autoinstalación, --reload, LAN móvil y cierre limpio)
├── start.sh                          # Lanzador simultáneo backend + frontend (UTF-8, LF, chmod +x, LAN móvil)
├── extension/                        # Extensión Manifest V3 de 1 clic para Chrome / Edge / Brave (popup + botón en YouTube)
├── backend/
│   ├── .env.example                  # Plantilla documentada (GEMINI_API_KEY, GEMINI_MODEL, YTDLP_COOKIES_*, WHISPER_*)
│   ├── .env                          # Secretos locales (NO existe por defecto; ignorado por git)
│   ├── lingotube.db                  # Base de datos SQLite local (ignorada por git)
│   ├── requirements.txt              # Dependencias Python (entorno virtual en backend/.venv)
│   ├── app/
│   │   ├── main.py                   # App FastAPI, CORS y endpoints REST
│   │   ├── database.py               # Conexiones sqlite3 (@contextmanager), esquema y CRUD
│   │   ├── schemas.py                # Modelos Pydantic v2 de entrada/salida
│   │   └── services/
│   │       ├── youtube_service.py    # Extracción multicapa (yt-dlp + cookies + youtube-transcript-api), limpieza ANSI y caché
│   │       ├── transcript_parser.py  # Parser json3, normalizador de snippets, fallback proporcional y alineación de traducción
│   │       ├── ai_service.py         # Integración Google Gemini (google-genai) y degradación elegante
│   │       └── whisper_service.py    # Mejora opcional bajo demanda en segundo plano con faster-whisper (word_timestamps)
│   └── tests/
│       ├── test_transcript_parser.py # Unit tests del parser json3 y URLs YouTube
│       ├── test_youtube_service.py   # Unit tests de limpieza ANSI, cookies, errores anti-bot y fallback
│       ├── test_saved_items.py       # Unit tests de CRUD saved_items y progreso de vídeo
│       ├── test_ai_explain.py        # Unit tests de /api/ai/explain y translate-batch (sin clave y mock Gemini)
│       ├── test_whisper_service.py   # Unit tests de whisper_service (degradación, no-solapamiento y limpieza temporal)
│       └── verify_live_endpoint.py   # Script de verificación en vivo contra YouTube
└── frontend/
    ├── index.html
    ├── public/                       # manifest.webmanifest, icon.svg y sw.js (PWA instalable en móvil)
    ├── package.json                  # Scripts dev/build/preview
    ├── tsconfig*.json                # TypeScript estricto (strict, noUnusedLocals/Parameters)
    ├── vite.config.ts                # Vite + React + @tailwindcss/vite (puerto 5173 estricto, host: true)
    └── src/
        ├── App.tsx                   # Layout 3 columnas (desktop) / pestañas inferiores (móvil), deep-link, offline Flashcards y flujo principal
        ├── main.tsx / index.css      # Montaje React, registro SW PWA y estilos Tailwind v4 + scrollbars oscuros
        ├── types.ts                  # Tipos compartidos de dominio y API
        ├── types/youtube.d.ts        # Tipado global de la API YouTube IFrame Player
        ├── api/client.ts             # Cliente HTTP dinámico (127.0.0.1 en PC / host LAN-Tailscale en móvil)
        ├── hooks/useYouTubePlayer.ts # Carga e integración de YT.Player + loop rAF (~60 ms)
        ├── utils/
        │   ├── transcriptSync.ts     # Búsqueda O(1)/O(log N) de frase/palabra activa y timestamps
        │   ├── highlights.ts         # Captura multi-span DOM y mapa de subrayados permanentes
        │   ├── offlineCache.ts       # Caché localStorage de Flashcards offline y cola de sincronización
        │   └── ankiExport.ts         # Generación y descarga de CSV UTF-8 para Anki
        └── components/
            ├── TopBar.tsx            # Input URL, botón Cargar vídeo, atajos (?) e Historial reciente
            ├── VocabularyPanel.tsx   # Columna izquierda (25%): filtros, tarjetas, dominio, Repasar y Anki
            ├── PlayerPanel.tsx       # Columna central (45%): iframe 16:9, subtítulo karaoke, blur y Shadowing
            ├── TranscriptPanel.tsx   # Columna derecha (30%): karaoke React.memo y auto-scroll inteligente
            ├── HighlightPopover.tsx  # Popover flotante de subrayado por categoría y nota rápida
            ├── FlashcardModal.tsx    # Modal de repaso con giro (Espacio/clic) y calificación 1/2/3
            ├── ShortcutsModal.tsx    # Modal chuleta de atajos (?)
            └── ResizeHandle.tsx      # Divisores verticales arrastrables
```

### Stack, puertos y base de datos

- **Frontend (`http://localhost:5173`):** React 19, Vite 6, TypeScript estricto, Tailwind CSS v4 (`@tailwindcss/vite`), `lucide-react`.
- **Backend (`http://127.0.0.1:8000`):** Python 3.14 (`backend/.venv`), FastAPI, Uvicorn, `sqlite3` nativo, `yt-dlp`, `youtube-transcript-api`, `python-dotenv`, `google-genai` (modelo `gemini-3.5-flash-lite` con fallback automático 404 y respaldo de traducción gratuita sin API key), más soporte opcional bajo demanda para `faster-whisper`.
- **CORS:** habilitado en FastAPI para `http://localhost:5173`, `http://127.0.0.1:5173` y orígenes privados LAN/Tailscale en puerto `5173`.
- **SQLite (`backend/lingotube.db`):**
  - `videos`: historial de vídeos vistos (`youtube_id`, `url`, `title`, `language`, `last_position_seconds`, `sync_offset_seconds`, `last_watched_at`).
  - `video_transcripts`: caché de transcripciones normalizadas por `(video_id, target_language)`.
  - `saved_items`: palabras/frases guardadas (`video_id`, `video_title`, `text`, `context_sentence`, `timestamp`, `category`, `color`, `meaning`, `is_idiom`, `literal_translation`, `register`, `extra_example`, `notes`, `mastery_level` 0–3, `created_at`).
  - *(Nota: la tabla `vocabulary` de la Fase 1 existe en `database.py`, pero está sin uso; no introducir nueva lógica sobre ella.)*

### Flujo de datos principal

1. **Carga de vídeo (`POST /api/video/load`):** busca primero en caché SQLite por `video_id` extraído localmente; si no existe, `yt-dlp` extrae metadatos y pistas `json3` sin descargar vídeo, `transcript_parser.py` normaliza segmentos/palabras (con fallback proporcional si no hay `tOffsetMs`) y alinea traducciones, y el resultado se cachea en `video_transcripts`.
2. **Sincronización karaoke:** `useYouTubePlayer` consulta `player.getCurrentTime()` vía `requestAnimationFrame` (~60 ms) solo mientras se reproduce; `findActiveSyncState` actualiza estado únicamente cuando cambia `(segmentIndex, wordIndex)`. El progreso se guarda en `PATCH/POST /api/video/{video_id}/progress` y se reanuda desde `GET /api/videos/recent`.
3. **Subrayador + IA en segundo plano:** al seleccionar texto en transcripción o subtítulos, se pausa el vídeo si estaba sonando y se abre `HighlightPopover`. Al elegir categoría, se guarda al instante (`POST /api/items`), se marca el texto de forma permanente, se reanuda el vídeo y se dispara `POST /api/ai/explain` en segundo plano; si Gemini devuelve resultado, se persiste automáticamente con `PATCH /api/items/{id}`.
4. **Repaso y exportación:** `FlashcardModal` actualiza `mastery_level` vía `PATCH /api/items/{id}`; `ankiExport.ts` genera y descarga el `.csv` UTF-8 listo para Anki en el navegador.

---

## 2. Protocolo obligatorio de inicio y cierre de sesión

### Antes de programar (Inicio de sesión)

1. **Leer siempre** `FALLOS_Y_REGLAS.md` y `CAPACIDADES.txt` antes de proponer o editar código.
2. Revisar qué reglas preventivas (`R-01` a `R-19`) y qué fallos abiertos en `FALLOS_Y_REGLAS.md` afectan al área que vas a tocar para no introducir regresiones.
3. Confirmar en `CAPACIDADES.txt` el estado real de la funcionalidad y su prioridad.

### Antes de cerrar cualquier tarea (Cierre de sesión)

1. **Verificar compilación del frontend:** ejecutar `npm --prefix frontend run build` (`tsc -b && vite build`) y confirmar 0 errores.
2. **Verificar backend:** ejecutar `backend/.venv/Scripts/python.exe -m unittest discover -s backend/tests -v` (o `backend/.venv/bin/python` en Unix) y confirmar arranque limpio de Uvicorn (`GET /api/health` -> `200 OK`). Si se modifica UI o flujo interactivo, verificar también comportamiento en navegador sin errores de consola.
3. **Actualizar `FALLOS_Y_REGLAS.md`:**
   - Si resolviste un fallo listado en la sección 1, retíralo de allí y añádelo a la sección 3 con el formato estándar: `[ID] Fecha | Síntoma | Causa raíz | Regla para no repetirlo`.
   - Si detectaste un riesgo nuevo o aprendiste una restricción técnica, documéntalo en la sección 1 y añade su regla preventiva en la sección 2.
4. **Actualizar `CAPACIDADES.txt`:**
   - Marca con `[x]` en `[LO QUE EL PROGRAMA YA PUEDE HACER]` solo lo que esté implementado y verificado en código real (nunca placeholders ni trabajo a medias).
   - Actualiza `[LO QUE FALTA POR PROGRAMAR O PULIR]` reflejando lo resuelto y los nuevos pendientes.
   - Añade o actualiza `[TAREAS PENDIENTES PARA MÍ (ACCIÓN MANUAL)]` si la tarea requiere alguna acción manual del usuario (nueva variable `.env`, herramienta del sistema, prueba concreta, etc.).

---

## 3. Estándares de calidad y diseño

- **Idioma del código vs. interfaz:**
  - **Código en inglés:** nombres de archivos, componentes, funciones, variables, tipos, rutas REST, tests y nombres de columnas/tablas SQL nuevas.
  - **UI, errores al usuario y docs vivos en español:** textos visibles, `placeholder`, `aria-label`, `title`, mensajes `detail` de `HTTPException` y los archivos `README.md`, `CAPACIDADES.txt`, `FALLOS_Y_REGLAS.md` y `AGENTS.md`.
  - **Compatibilidad de contratos existentes:** mantener los valores ya persistidos en SQLite para `category` (`"vocabulario" | "frase_hecha" | "gramatica"`) y `register` (`"Coloquial" | "Neutro" | "Formal"`) salvo migración explícita aprobada por el usuario.
- **Tipado estricto:**
  - Frontend: respetar `strict: true`, `noUnusedLocals` y `noUnusedParameters`; evitar `any` y mantener tipadas las respuestas HTTP y la API de YouTube.
  - Backend: type hints explícitos en todas las funciones y validación mediante esquemas Pydantic v2 (`schemas.py`).
- **Manejo de errores claros:**
  - Nunca silenciar errores que impidan guardar, editar, borrar o cargar datos del usuario.
  - Responder desde FastAPI con códigos HTTP adecuados (`400`, `404`, `422`) y mensajes `detail` claros en español.
  - Degradar con elegancia los servicios externos opcionales (como Gemini sin `GEMINI_API_KEY` o traducción no disponible) sin bloquear los flujos locales.
- **Rendimiento y estética de la interfaz:**
  - Diseño en modo oscuro limpio, compacto y sin distracciones; mantener estrictamente `h-screen` sin scroll global (scroll interno independiente por columna).
  - Respetar las reglas `R-01` a `R-04` de `FALLOS_Y_REGLAS.md`: minimizar re-renders durante el polling karaoke (~60 ms) y evitar *layout shift* en las palabras resaltadas.
- **Gestión segura de secretos:**
  - Ninguna API key ni secreto puede escribirse en el código fuente, tests ni commits.
  - Todas las claves viven en `backend/.env` (ignorado en `.gitignore`) y se documentan con valores vacíos en `backend/.env.example`.
  - No volcar nunca valores de `.env` en logs ni respuestas HTTP.

---

## 4. Límites operativos

1. **Trabajo incremental:** priorizar cambios acotados, verificables y fáciles de revisar en lugar de reescrituras masivas. Seguir el orden lógico de prioridades de `CAPACIDADES.txt` y `FALLOS_Y_REGLAS.md`.
2. **Prohibido hacer cambios destructivos en SQLite sin aviso y aprobación previa:**
   - Nunca eliminar `backend/lingotube.db`, ejecutar `DROP TABLE`, truncar tablas ni recrear esquemas perdiendo datos del usuario sin pedir confirmación explícita primero.
   - Toda evolución de esquema debe ser aditiva e idempotente (`CREATE TABLE IF NOT EXISTS`, comprobación con `PRAGMA table_info(...)` y `ALTER TABLE ... ADD COLUMN`).
3. **No añadir dependencias innecesarias:**
   - Aprovechar primero la biblioteca estándar de Python (`sqlite3`, `unittest`, `urllib`), las APIs nativas del navegador y el stack ya instalado.
   - Si una tarea justifica instalar un paquete nuevo (p. ej. virtualización de listas largas), explicarlo antes y registrarlo en `requirements.txt` o `package.json`.
4. **Compatibilidad con el entorno del usuario (Windows + Warp):**
   - Mantener `start.sh` en UTF-8 sin BOM con finales de línea `LF` (`\n`) y permisos de ejecución (`chmod +x`), compatible tanto con Windows Git Bash en Warp como con macOS/Linux.
   - Cerrar siempre las conexiones SQLite (`conn.close()` en `finally`) para evitar bloqueos de archivos (`WinError 32`) en Windows.
5. **Publicación en GitHub siempre bajo control del usuario:**
   - **Nunca** ejecutar `git push` automáticamente ni ofrecerse a publicar cambios directamente en GitHub.
   - Al terminar una tarea, dejar los cambios en local para que el usuario los pruebe primero, preguntarle si desea publicarlos en GitHub y mostrarle los comandos exactos (`git add`, `git commit`, `git push`) para que lo haga él mismo cuando esté conforme.
