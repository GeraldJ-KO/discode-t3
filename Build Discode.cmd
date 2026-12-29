@echo off
setlocal DisableDelayedExpansion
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
if not exist "dist\discode.svg" goto failed
echo.
echo Frontend folder: "%CD%\dist"
if /i "%~1"=="--install" goto install
if /i "%~1"=="--package" goto package
if /i "%~1"=="--web" goto done
echo For an existing compatible profile, press Alt in T3 Code and select View ^> Use Custom Frontend.
echo Choose this folder. To revert, switch back to the built-in frontend.
echo For an isolated profile, use discode\windows\Install.cmd instead.
goto done

:install
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -STA -ExecutionPolicy RemoteSigned -File "%~dp0discode\windows\Install.ps1" -Frontend "%CD%\dist"
if errorlevel 1 goto failed
goto done

:package
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy RemoteSigned -File "%~dp0discode\windows\Package.ps1"
if errorlevel 1 goto failed

:done
popd
exit /b 0

:failed
echo Discode could not finish. Review the messages above before using the output.
popd
exit /b 1
