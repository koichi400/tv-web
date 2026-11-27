@rem Sample: replace <USERDIR> with the profile folder of the account that owns the Mirakurun install.
@echo off
set USERPROFILE=<USERDIR>
set HOME=<USERDIR>
set LOCALAPPDATA=<USERDIR>\AppData\Local
cd /d <USERDIR>\DTV\mirakurun\node_modules\mirakurun
"<USERDIR>\DTV\node16-x\node-v16.20.2-win-x64\node.exe" -r source-map-support/register bin/init.win32.js >> <USERDIR>\DTV\mirakurun-svc.log 2>&1
