@echo off
setlocal
pushd "%~dp0" || exit /b 1
where vp >nul 2>&1
if errorlevel 1 (
  echo Install Vite+ from https://viteplus.dev/guide/ and reopen your terminal.
  goto failed
)
set "T3CODE_WEB_SOURCEMAP=0"
set "MIMALLOC_ALLOW_THP=0"
set "DISCODE_WEB=0"
if /i "%~1"=="--web" set "DISCODE_WEB=1"
echo Installing the upstream workspace dependencies...
call vp i
if errorlevel 1 goto failed
cd /d apps\web || goto failed
echo Building the compiled Discode frontend...
call vp build --config vite.discode.config.ts
if errorlevel 1 goto failed
if not exist "dist\index.html" goto failed
echo.
echo Frontend folder: "%CD%\dist"
echo In official T3 Code, press Alt and select View ^> Use Custom Frontend.
echo Choose this folder. To revert, switch back to the built-in frontend.
popd
exit /b 0
:failed
echo Discode build failed. Review the messages above before using the output.
popd
exit /b 1
