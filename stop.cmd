@echo off
rem Stops Loom Scribe, and whatever start had to bring up for it.
bun "%~dp0src\cli.ts" stop %*
if errorlevel 1 pause
