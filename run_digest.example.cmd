@echo off
rem Monthly digest -> Slack. Started by Windows Task Scheduler on the 1st of each month.
rem Fix the path to python.exe below (find it with: where python).
cd /d "%~dp0"
echo ===== %date% %time% >> digest.log
"C:\Path\To\Python\python.exe" -X utf8 monthly_digest.py --slack >> digest.log 2>&1
echo exit code %errorlevel% >> digest.log
