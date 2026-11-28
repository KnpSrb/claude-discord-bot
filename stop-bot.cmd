@echo off
rem Stop the Claude bot and its auto-restart loop.
powershell -NoProfile -Command "Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*start-bot.cmd*' -or ($_.Name -eq 'node.exe' -and $_.CommandLine -like '*src*index.js*') } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"
echo Claude bot stopped.
