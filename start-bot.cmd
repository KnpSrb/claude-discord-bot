@echo off
rem Claude bot launcher with auto-restart: if the bot crashes it starts again after 2 seconds.
cd /d "%~dp0"
if not exist data mkdir data
:loop
echo [%date% %time%] start >> data\bot.log
node --disable-warning=ExperimentalWarning src\index.js >> data\bot.log 2>&1
echo [%date% %time%] exited with code %errorlevel%, restarting in 2s >> data\bot.log
timeout /t 5 /nobreak >nul
goto loop
