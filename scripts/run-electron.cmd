@echo off
rem 启动 Electron 版（Liquid Glass）。
rem 有些环境会设置 ELECTRON_RUN_AS_NODE=1（Electron 被当成纯 Node 跑），这里清掉再启动。
setlocal
set "ELECTRON_RUN_AS_NODE="
set "ROOT=%~dp0.."
set "APP=%ROOT%\electron"
if not exist "%APP%\node_modules\electron\dist\electron.exe" (
  echo [run] 未安装依赖，先执行：cd electron ^&^& npm install
  exit /b 1
)
if "%~1"=="" (
  "%APP%\node_modules\electron\dist\electron.exe" "%APP%"
) else (
  "%APP%\node_modules\electron\dist\electron.exe" "%APP%" %*
)
exit /b %ERRORLEVEL%
