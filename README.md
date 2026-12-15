# LingoTube

Aprende idiomas con vídeos de YouTube, transcripción karaoke sincronizada, subrayador contextual con Gemini, modo Shadowing, flashcards y exportación a Anki.

## 1. Configurar `GEMINI_API_KEY` (opcional)

Para activar las explicaciones contextuales automáticas con Gemini (`gemini-2.5-flash`):

1. Copia `backend/.env.example` a `backend/.env`:
   ```bash
   cp backend/.env.example backend/.env
   ```
2. Edita `backend/.env` y añade tu clave de [Google AI Studio](https://aistudio.google.com/apikey):
   ```env
   GEMINI_API_KEY=tu_clave_aqui
   ```

*(Si omites este paso, la app funciona igualmente y puedes editar significados y notas manualmente.)*

## 2. Arrancar la aplicación

- **Windows (recomendado):** haz doble clic en `start.bat` (o ejecuta `.\start.bat` en PowerShell/Warp). Si es la primera vez, instala automáticamente el entorno virtual y las dependencias.
- **Warp con Git Bash / macOS / Linux:** desde la raíz del proyecto ejecuta:

```bash
./start.sh
```

Ambos lanzadores inician simultáneamente el backend (`http://127.0.0.1:8000`) y el frontend (`http://localhost:5173`), abren LingoTube en tu navegador y detienen los dos procesos limpiamente al cerrar o pulsar `Ctrl+C`.

## Atajos de teclado

Pulsa `?` dentro de la app para abrir la chuleta de atajos (`Espacio`, `←`, `→`, `R`, `B`).
