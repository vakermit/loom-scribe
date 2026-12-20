@echo off
rem Starts Loom Scribe in the background (and LM Studio with your model, if they are not up) and opens it in your browser.
bun "%~dp0src\cli.ts" open %*
if errorlevel 1 pause
