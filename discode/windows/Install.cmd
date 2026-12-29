@echo off
setlocal DisableDelayedExpansion
if exist "%~dp0frontend\index.html" goto packaged
if not exist "%~dp0..\..\Build Discode.cmd" (
  echo Extract the entire Discode archive before starting Install.cmd.
  goto failed
)
call "%~dp0..\..\Build Discode.cmd" --install
if errorlevel 1 goto failed
exit /b 0

:packaged
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -STA -ExecutionPolicy RemoteSigned -File "%~dp0Install.ps1"
if errorlevel 1 goto failed
exit /b 0

:failed
echo Installation did not complete. See README.md in the Windows installer folder.
pause
exit /b 1
