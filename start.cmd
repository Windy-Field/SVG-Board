@echo off
setlocal
set "OFFLINE_FILE=artifacts\dist\editor.html"
cd /d "%~dp0"
if errorlevel 1 exit /b 1

where npm.cmd >nul 2>nul
if errorlevel 1 (
  if exist "%OFFLINE_FILE%" (
    start "" "%OFFLINE_FILE%"
    exit /b 0
  )
  echo npm not found. Install Node.js 22.12 or newer
  pause
  exit /b 1
)

if not exist "node_modules\.bin\tsx.cmd" (
  call npm.cmd ci
  if errorlevel 1 (
    echo Dependency installation failed
    pause
    exit /b 1
  )
)

call npm.cmd start -- %*
if errorlevel 1 (
  echo SVG-Board could not start. See the error above
  pause
  exit /b 1
)

endlocal
