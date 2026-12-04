@echo off
cd /d "%~dp0"
start "" http://localhost:3131
node server.js
pause
