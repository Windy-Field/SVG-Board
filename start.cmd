@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"

REM 可配置的默认本地服务端口与离线产物路径
set "APP_PORT=5173"
set "OFFLINE_FILE=artifacts\dist\editor.html"

where npm >nul 2>nul
if errorlevel 1 (
  if exist "%OFFLINE_FILE%" (
    echo [提示] 当前环境未找到 npm，正在直接打开本地离线画板...
    start "" "%OFFLINE_FILE%"
    exit /b 0
  )
  echo [错误] 当前环境未找到 npm，且本地不存在离线画板产物 "%OFFLINE_FILE%"
  echo 请先安装 Node.js 18 或更高版本后重试
  pause
  exit /b 1
)

if not exist node_modules (
  echo [1/2] 首次启动，正在安装项目依赖...
  call npm ci
  if errorlevel 1 (
    echo [错误] 依赖安装失败，请检查网络连接或 npm 配置
    pause
    exit /b 1
  )
)

echo [2/2] 正在启动 SVG-Board 快捷入口，就绪后会自动打开浏览器...
call npm start -- --port %APP_PORT%
if errorlevel 1 (
  echo [错误] 快捷启动执行失败，请根据上方提示排查原因
  pause
  exit /b 1
)

endlocal
