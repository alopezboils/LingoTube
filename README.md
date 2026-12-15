# LingoTube

Aplicación web local en modo oscuro para aprender idiomas con vídeos de YouTube: **transcripción karaoke palabra por palabra**, **traducción ocultable con blur** (con o sin API key), **subrayador inteligente con pausa automática**, **explicaciones contextuales con Gemini IA**, **modo Shadowing (bucle A-B)**, **flashcards integradas**, **exportación a Anki** y **mejora opcional de subtítulos en local con Whisper**.

---

## Características principales

- **Interfaz de 3 columnas redimensionables (`h-screen`):** vocabulario a la izquierda, reproductor 16:9 + subtítulos grandes en el centro y transcripción interactiva a la derecha.
- **Karaoke sincronizado palabra por palabra:** resalta en tiempo real (~60 ms) la frase y la palabra exacta que suena, con salto instantáneo al hacer clic en cualquier palabra, auto-scroll inteligente (pausa 5 s al hacer scroll manual) y ajuste fino de sincronización (`Offset: -0.2s / 0.0s / +0.2s`) guardado por vídeo.
- **Traducción garantizada en 3 niveles (no requiere API key):**
  1. **YouTube nativo:** pista manual o auto-traducida si existe.
  2. **Gemini IA (opcional, mejor calidad contextual):** traduce bloques de 20 frases con contexto si tienes `GEMINI_API_KEY`.
  3. **Respaldo gratuito sin API key:** traduce automáticamente mediante Google Translate / MyMemory si no configuras clave o si Gemini falla.
  - Incluye modo **blur** (*"Ocultar traducción"* + revelado nítido al pasar el ratón) y selector de idioma destino.
- **Subrayador inteligente + diccionario contextual:** arrastra sobre cualquier palabra o frase (en la transcripción o en el subtítulo) para pausar el vídeo automáticamente, elegir categoría (**Vocabulario**, **Frase hecha** o **Gramática**), guardar la tarjeta al instante, reanudar el vídeo y recibir significado, registro, modismo/traducción literal y ejemplo extra en segundo plano.
- **Memoria local persistente (SQLite):** todo tu historial reciente, el último segundo visto de cada vídeo, el offset de sincronización, las transcripciones cacheadas y tu vocabulario se guardan en `backend/lingotube.db`.
- **Modo Shadowing, Flashcards y Anki:** repetición de frase en bucle A-B, modal de repaso con tarjetas giratorias y exportación directa a `.csv` UTF-8 listo para importar en Anki (con `#separator:Semicolon`, `#html:true` y enlace exacto `&t=` a YouTube).
- **Mejora opcional con Whisper local:** botón discreto **"Mejorar con Whisper"** junto a la insignia `AUTO` para re-transcribir localmente con `faster-whisper` (`word_timestamps=True`), añadir puntuación/mayúsculas reales y sustituir la transcripción sin interrumpir el vídeo.
- **Modo móvil (PWA) + Flashcards offline:** diseño adaptable con pestañas inferiores en teléfono/tablet, instalable en la pantalla de inicio, accesible desde tu red Wi-Fi local o **Tailscale**, y con caché offline de tus Flashcards para repasar incluso cuando el PC está apagado (sincroniza al reconectar).
- **Extensión de 1 clic (`/extension`):** extensión Manifest V3 para Chrome / Edge / Brave que añade un botón **"Estudiar en LingoTube"** en cualquier vídeo de YouTube y lo abre en tu app en el segundo exacto.

---

## Requisitos previos

Para ejecutar LingoTube necesitas tener instalados en tu equipo:

| Herramienta | Versión recomendada | Obligatorio | Para qué sirve |
| :--- | :--- | :---: | :--- |
| **Python** | 3.11 o superior *(probado en 3.14)* | Sí | Backend FastAPI, SQLite, `yt-dlp`, IA y Whisper |
| **Node.js + npm** | 18 LTS o superior | Sí | Frontend React + Vite + TypeScript |
| **FFmpeg** | Cualquiera reciente | Solo para Whisper | Decodificación de respaldo de audio en `faster-whisper` |
| **Deno** *(opcional)* | Última versión | Opcional | Runtime JS para `yt-dlp` si YouTube restringe algún vídeo |

---

## Instalación y arranque rápido

### Opción A — Windows (1 clic, recomendada)

1. Clona o descarga este repositorio.
2. Haz doble clic en **`start.bat`** (o ejecútalo desde PowerShell/Warp con `.\start.bat`).

La primera vez, `start.bat` crea automáticamente `backend/.venv`, instala las dependencias de Python y `frontend/node_modules`, levanta el backend (`http://127.0.0.1:8000`) y el frontend (`http://localhost:5173`) y abre LingoTube en tu navegador. Al pulsar `Ctrl+C` detiene ambos servidores limpiamente.

### Opción B — macOS / Linux / Git Bash (Warp)

1. Instala las dependencias la primera vez:
   ```bash
   # Backend (Python)
   python3 -m venv backend/.venv
   backend/.venv/bin/pip install -r backend/requirements.txt

   # Frontend (Node)
   npm --prefix frontend install
   ```
2. Arranca ambos servicios simultáneamente:
   ```bash
   chmod +x start.sh
   ./start.sh
   ```

---

## Configuración opcional (`backend/.env`)

LingoTube funciona **sin crear ningún archivo `.env`** (las traducciones usan YouTube + respaldo gratuito y puedes editar significados manualmente).

Si quieres activar **Gemini IA**, **cookies de YouTube** o ajustar **Whisper**, crea tu archivo local a partir de la plantilla:

```bash
cp backend/.env.example backend/.env
```
*(En Windows PowerShell: `Copy-Item backend\.env.example backend\.env`)*

### 1. Explicaciones contextuales y traducción IA con Google Gemini (recomendado)

Obtén una API key gratuita en [Google AI Studio](https://aistudio.google.com/apikey) y añádela en `backend/.env`:

```env
GEMINI_API_KEY=tu_clave_aqui
GEMINI_MODEL=gemini-3.5-flash-lite
```

- Si el modelo configurado devuelve `404` o sufre una saturación puntual (`503`/`429`), LingoTube cambia automáticamente a otros modelos Flash vigentes y respalda la respuesta con traducción gratuita si hiciera falta.
- Los cambios en `backend/.env` se leen dinámicamente sin necesidad de reiniciar.

### 2. Cookies de YouTube (solo si algún vídeo muestra bloqueo anti-bot)

LingoTube incluye un Plan B automático (`youtube-transcript-api` + clientes alternativos de `yt-dlp`), pero si YouTube exige iniciar sesión en un vídeo concreto, configura una de estas dos opciones en `backend/.env`:

- **Opción recomendada en Windows (`cookies.txt`):** exporta las cookies de `youtube.com` en formato Netscape (p. ej. con la extensión *"Get cookies.txt LOCALLY"*), guárdalo como `backend/cookies.txt` (ignorado por Git) y añade:
  ```env
  YTDLP_COOKIES_FILE=cookies.txt
  ```
- **Opción rápida (navegador):**
  ```env
  YTDLP_COOKIES_BROWSER=firefox
  ```
  *(Valores válidos: `firefox`, `chrome`, `edge`, `brave`, `opera`, `vivaldi`, `chromium`. En Windows, Chrome y Edge bloquean su base de cookies mientras están abiertos; en ese caso usa Firefox o `cookies.txt`.)*

### 3. Mejora local de subtítulos con `faster-whisper` (opcional)

No viene instalada por defecto para mantener la instalación ligera y rápida. Para activar el botón **"Mejorar con Whisper"**:

1. Instala `faster-whisper` dentro del entorno virtual del backend:
   - **Windows:**
     ```powershell
     backend\.venv\Scripts\python.exe -m pip install faster-whisper
     ```
   - **macOS / Linux:**
     ```bash
     backend/.venv/bin/pip install faster-whisper
     ```
2. *(Recomendado)* Asegúrate de tener `ffmpeg` instalado (en Windows: `winget install Gyan.FFmpeg`; en macOS: `brew install ffmpeg`; en Ubuntu/Debian: `sudo apt install ffmpeg`).
3. *(Opcional)* Ajusta el modelo en `backend/.env`:
   ```env
   WHISPER_MODEL=small       # base (más rápido), small (equilibrado), medium (más preciso)
   WHISPER_DEVICE=auto       # auto (detecta GPU CUDA o usa CPU), cpu, cuda
   WHISPER_COMPUTE_TYPE=auto # auto (float16 en GPU / int8 en CPU)
   ```

*(La primera vez que ejecutes Whisper se descargará automáticamente el modelo elegido — ~250 MB para `small`.)*

---

## Atajos de teclado

Los atajos se desactivan automáticamente cuando escribes en un buscador, nota o modal.

| Tecla | Acción |
| :---: | :--- |
| `Espacio` | Play / Pausa del vídeo *(en Flashcards: girar tarjeta)* |
| `←` | Retroceder a la frase anterior |
| `→` | Avanzar a la frase siguiente |
| `R` | Activar / desactivar bucle de frase actual (*Modo Shadowing A-B*) |
| `B` | Alternar efecto borroso (*blur*) en la traducción |
| `1` / `2` / `3` | Calificar tarjeta en modo Flashcards (*No me acordaba / Me costó / Dominada*) |
| `?` | Abrir chuleta de atajos |

---

## Cómo subrayar y guardar vocabulario

- **Clic simple** en una palabra: salta el vídeo a ese segundo exacto.
- **Arrastrar** (o **doble clic** sobre una palabra) en la transcripción derecha o en el subtítulo central: pausa el vídeo automáticamente y abre el menú flotante para guardar en **Vocabulario**, **Frase hecha** o **Gramática**. Al guardar o cerrar con `Esc`/clic fuera, el vídeo se reanuda solo.

---

## Uso en móvil (PWA + Wi-Fi / Tailscale) y Flashcards offline

1. Al arrancar `start.bat` o `./start.sh`, la consola muestra la dirección de tu red local (por ejemplo `http://192.168.1.42:5173`).
2. Ábrela desde el navegador de tu móvil conectado a la misma Wi-Fi *(si el Firewall de Windows pregunta, permite el acceso en red privada)* y pulsa **"Añadir a pantalla de inicio"** para instalarla como app.
3. Si abres LingoTube en el móvil cuando tu PC está apagado, entra automáticamente en **modo sin conexión** y te permite repasar tus **Flashcards** guardadas; tus calificaciones se sincronizan con SQLite la próxima vez que reconectes.
4. Para usarla también fuera de casa de forma privada y gratuita, instala [Tailscale](https://tailscale.com/) en tu PC y móvil y abre `http://<tu-ip-tailscale>:5173`.

---

## Extensión de 1 clic para Chrome / Edge / Brave

En la carpeta [`extension/`](extension/) tienes una extensión ligera (Manifest V3) para mandar cualquier vídeo de YouTube a LingoTube sin copiar URLs:

1. Abre `chrome://extensions` (o `edge://extensions` / `brave://extensions`).
2. Activa **Modo de desarrollador** (arriba a la derecha).
3. Pulsa **Cargar descomprimida** y selecciona la carpeta `extension/`.

Verás un botón **`▶ Estudiar en LingoTube`** en YouTube (y el icono en la barra superior) que pausa YouTube y abre el vídeo en LingoTube en el segundo exacto.

---

## Stack y estructura del proyecto

```text
lingotube/
├── start.bat / start.sh     # Lanzadores simultáneos backend + frontend (localhost + LAN móvil)
├── extension/               # Extensión Manifest V3 de 1 clic para Chrome / Edge / Brave
├── backend/                 # Python · FastAPI · Uvicorn · SQLite (WAL) · yt-dlp · google-genai
│   ├── .env.example         # Plantilla de configuración
│   ├── requirements.txt     # Dependencias Python
│   ├── app/                 # Endpoints REST, esquema SQLite y servicios (YouTube, IA, Whisper)
│   └── tests/               # Tests unitarios (python -m unittest discover -s backend/tests -v)
└── frontend/                # React 19 · Vite 6 · TypeScript estricto · Tailwind CSS v4 · PWA
    ├── public/              # manifest.webmanifest, icon.svg y Service Worker (sw.js)
    └── src/                 # Componentes responsive, API dinámica, hook YT IFrame y caché offline
```

---

## Desarrollo y tests

```bash
# Tests unitarios del backend
backend/.venv/Scripts/python.exe -m unittest discover -s backend/tests -v

# Compilación y chequeo estricto de TypeScript del frontend
npm --prefix frontend run build
```

---

## Privacidad y archivos locales

Tus claves (`backend/.env`), cookies (`backend/cookies.txt`) y tu base de datos personal (`backend/lingotube.db`) están excluidos en `.gitignore` y permanecen siempre en tu equipo.
