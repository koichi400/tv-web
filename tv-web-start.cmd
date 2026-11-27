@echo off
rem Start tv-web next to this script (or in its tv-web subfolder).
cd /d %~dp0
if not exist server.js cd /d %~dp0tv-web
node server.js >> tv-web.log 2>&1
