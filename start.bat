@echo off
setlocal
chcp 65001 >nul
title LingoTube
cd /d "%~dp0"

echo ==================================================
echo   Iniciando LingoTube...
echo ==================================================
echo.

:: 1. First-run check for Backend virtualenv
if not exist "backend\.venv\Scripts\python.exe" (
    echo [1/2] Creando entorno virtual de Python en backend\.venv...
    where python >nul 2>&1
    if errorlevel 1 (
        echo Error: Python no esta instalado o no esta en el PATH.
        echo Instala Python 3.11+ desde https://www.python.org/downloads/
        pause
        exit /b 1
    )
    python -m venv "backend\.venv"
    if errorlevel 1 (
        echo Error al crear backend\.venv.
        pause
        exit /b 1
    )
    echo Instalando dependencias del backend...
    "backend\.venv\Scripts\python.exe" -m pip install -r "backend\requirements.txt"
    if errorlevel 1 (
        echo Error al instalar las dependencias de Python.
        pause
        exit /b 1
    )
)

:: 2. First-run check for Frontend node_modules
if not exist "frontend\node_modules\vite\bin\vite.js" (
    echo [2/2] Instalando dependencias del frontend...
    where npm >nul 2>&1
    if errorlevel 1 (
        echo Error: Node.js / npm no esta instalado o no esta en el PATH.
        echo Instala Node.js LTS desde https://nodejs.org/
        pause
        exit /b 1
    )
    call npm --prefix "frontend" install
    if errorlevel 1 (
        echo Error al instalar las dependencias del frontend.
        pause
        exit /b 1
    )
)

:: 3. Launch Backend + Frontend, wait until ready, open browser, and clean up on exit
set "LINGOTUBE_ROOT=%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$ErrorActionPreference = 'Stop'; " ^
  "$root = $env:LINGOTUBE_ROOT.TrimEnd('\'); " ^
  "$backendDir = Join-Path $root 'backend'; " ^
  "$frontendDir = Join-Path $root 'frontend'; " ^
  "$pythonExe = Join-Path $backendDir '.venv\Scripts\python.exe'; " ^
  "$backendUrl = 'http://127.0.0.1:8000/api/health'; " ^
  "$frontendUrl = 'http://localhost:5173/'; " ^
  "function Test-Url($u) { try { $r = Invoke-WebRequest -Uri $u -UseBasicParsing -TimeoutSec 1; return ($r.StatusCode -eq 200) } catch { return $false } }; " ^
  "if ((Test-Url $backendUrl) -and (Test-Url $frontendUrl)) { " ^
  "  Write-Host 'LingoTube ya estaba en ejecucion. Abriendo en el navegador...' -ForegroundColor Cyan; " ^
  "  if ($env:LINGOTUBE_NO_OPEN -ne '1') { Start-Process $frontendUrl }; " ^
  "  exit 0; " ^
  "}; " ^
  "$backendProc = $null; $frontendProc = $null; " ^
  "try { " ^
  "  $backendProc = Start-Process -FilePath $pythonExe -ArgumentList '-m','uvicorn','app.main:app','--host','0.0.0.0','--port','8000','--reload','--reload-dir','app' -WorkingDirectory $backendDir -NoNewWindow -PassThru; " ^
  "  $frontendProc = Start-Process -FilePath 'node' -ArgumentList 'node_modules\vite\bin\vite.js','--host','--port','5173','--strictPort' -WorkingDirectory $frontendDir -NoNewWindow -PassThru; " ^
  "  $ready = $false; " ^
  "  for ($i = 0; $i -lt 60; $i++) { " ^
  "    if ($backendProc.HasExited) { throw 'El backend de FastAPI se detuvo inesperadamente.' }; " ^
  "    if ($frontendProc.HasExited) { throw 'El frontend de Vite se detuvo inesperadamente.' }; " ^
  "    if ((Test-Url $backendUrl) -and (Test-Url $frontendUrl)) { $ready = $true; break }; " ^
  "    Start-Sleep -Milliseconds 250; " ^
  "  }; " ^
  "  if (-not $ready) { throw 'Tiempo de espera agotado al arrancar LingoTube.' }; " ^
  "  $lanIp = $null; " ^
  "  try { $s = New-Object System.Net.Sockets.Socket([System.Net.Sockets.AddressFamily]::InterNetwork,[System.Net.Sockets.SocketType]::Dgram,[System.Net.Sockets.ProtocolType]::Udp); $s.Connect('8.8.8.8',80); $lanIp = $s.LocalEndPoint.Address.ToString(); $s.Close() } catch {}; " ^
  "  Write-Host ''; " ^
  "  Write-Host '==================================================' -ForegroundColor Green; " ^
  "  Write-Host '  LingoTube esta listo: http://localhost:5173' -ForegroundColor Green; " ^
  "  if ($lanIp) { Write-Host ('  Movil (misma Wi-Fi):  http://' + $lanIp + ':5173') -ForegroundColor Cyan }; " ^
  "  Write-Host '  Backend API:          http://127.0.0.1:8000' -ForegroundColor DarkGray; " ^
  "  Write-Host '==================================================' -ForegroundColor Green; " ^
  "  Write-Host '  Deja esta ventana minimizada mientras estudias.'; " ^
  "  Write-Host '  Pulsa Ctrl+C o cierra esta ventana para detener LingoTube.'; " ^
  "  Write-Host ''; " ^
  "  if ($env:LINGOTUBE_NO_OPEN -ne '1') { Start-Process $frontendUrl }; " ^
  "  if ($env:LINGOTUBE_AUTO_STOP_SECONDS) { Start-Sleep -Seconds ([int]$env:LINGOTUBE_AUTO_STOP_SECONDS) } else { " ^
  "    while (-not $backendProc.HasExited -and -not $frontendProc.HasExited) { Start-Sleep -Milliseconds 400 } " ^
  "  } " ^
  "} finally { " ^
  "  $ErrorActionPreference = 'SilentlyContinue'; " ^
  "  Write-Host ''; Write-Host 'Cerrando LingoTube...' -ForegroundColor Yellow; " ^
  "  foreach ($p in @($frontendProc, $backendProc)) { " ^
  "    if ($p) { " ^
  "      Get-CimInstance Win32_Process -Filter \"ParentProcessId = $($p.Id)\" | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }; " ^
  "      if (-not $p.HasExited) { Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue }; " ^
  "    } " ^
  "  }; " ^
  "  Write-Host 'Backend y frontend detenidos correctamente.' -ForegroundColor Green; " ^
  "}"

if errorlevel 1 (
    echo.
    echo Hubo un problema al iniciar LingoTube. Revisa el mensaje anterior.
    pause
)
endlocal
