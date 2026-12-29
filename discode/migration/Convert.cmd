@echo off
setlocal
py -3 "%~dp0convert.py" --choose
set "result=%errorlevel%"
pause
exit /b %result%
