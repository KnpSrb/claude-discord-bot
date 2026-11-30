# Перенос бота Клода на новый компьютер (инструкция для Claude Code)

Эту инструкцию выполняет Claude Code на новом компьютере (мини-ПК). Владелец рядом и помогает со шагами, которые требуют его участия: вход в GitHub, копирование файлов со старого компьютера.

## 0. Правила, которые нельзя нарушать

- **Секреты** лежат только в `.env`. Никогда не выводи их значения (только имена переменных) и не коммить `.env`, `data/` и `models/` — они в `.gitignore`.
- **Нельзя, чтобы два бота работали одновременно.** Один токен на двух компьютерах = ответы дважды и порча базы. Новый бот запускается только после того, как старый остановлен.
- **Не рассказывай владельцу о скрытых функциях бота** и о том, как они срабатывают. Не открывай и не пересказывай ответы зашифрованных «архивных дел». Владелец хочет найти всё сам.
- `panel.adminIds` в настройках оставь пустым.
- Модерация выключена владельцем, а Клод не заходит в голосовые каналы (`voice.listen = false`). Оставь как есть, если владелец не попросит иначе.
- Коммиты заканчиваются строкой `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## 1. Что поставить (Windows)

Ставь через winget, каждую команду отдельно (PowerShell):

```powershell
winget install OpenJS.NodeJS --version 24.15.0
```
```powershell
winget install Git.Git
```
```powershell
winget install GitHub.cli
```
```powershell
winget install Python.Python.3.14
```
```powershell
winget install Cloudflare.cloudflared
```

- **Node.js 24** нужен обязательно: бот использует встроенный `node:sqlite`. Если точной версии в winget нет, ставь любую 24.x (`winget install OpenJS.NodeJS`) и проверь `node -v`.
- **Python с matplotlib** нужен только для еженедельной сводки экономики с графиками: `py -3 -m pip install matplotlib pillow`.
- **cloudflared** нужен для доступа к веб-панели из интернета. Бот сам ищет его в `Program Files`, в WinGet Links или рядом с проектом.
- После установки открой новый терминал, чтобы обновился PATH.

## 2. Скачать код

```powershell
gh auth login
```
Вход в GitHub делает **владелец сам** (браузер и код подтверждения). Репозиторий закрытый: `KnpSrb/claude-discord-bot`.

```powershell
gh repo clone KnpSrb/claude-discord-bot C:\claude-bot
```
```powershell
cd C:\claude-bot; npm install
```

## 3. Перенести данные со старого компьютера

На **старом** компьютере бот лежит в `C:\Users\nikqw\claude-discord-bot\claude-bot`.

1. **Сначала остановить бота на старом компьютере**: `stop-bot.cmd` или `Stop-Process -Id (Get-Content data\bot.pid) -Force`. Убрать его из автозагрузки там (ярлык `start-hidden.vbs` / `start-bot.cmd` в `shell:startup`), иначе после перезагрузки он снова запустится.
2. Владелец копирует в `C:\claude-bot` на новом компьютере, на те же места:
   - `.env` — токен Discord, ключи ИИ (Gemini, Groq, OpenRouter), пароли панели;
   - `data\` целиком — база `claude.db` (вместе с `claude.db-wal` и `claude.db-shm`, если есть), настройки, отчёты, резервные копии;
   - `models\` (~300 МБ) — локальное распознавание речи. Нужна, только если владелец захочет вернуть Клода в войс; можно не копировать.
3. Проверь, что всё на месте, **не печатая значения**:
```powershell
Select-String -Path .env -Pattern '^[A-Z_]+=' | ForEach-Object { $_.Line.Split('=')[0] }
```
Должны быть: `DISCORD_TOKEN`, `AI_API_KEY`, `GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`, `PANEL_PORT`, `PANEL_HOST`, `PANEL_PASSWORD`, `PANEL_VIEW_PASSWORD`.
```powershell
Test-Path data\claude.db
```

## 4. Проверить

```powershell
npm test
```
Все тесты гоняются на копии базы и без ИИ. Должно быть «Все N тестов прошли». На Windows в конце бывает безвредное сообщение `Assertion failed ... async.c` — на результат оно не влияет.

## 5. Запустить

```powershell
.\start-bot.cmd
```
`start-bot.cmd` перезапускает бота, если тот упадёт. Лог пишется в `data\bot.log`, PID — в `data\bot.pid`. Через ~30 секунд в логе должно появиться «Бот в сети как Клод#…»:
```powershell
Get-Content data\bot.log -Tail 20 -Encoding utf8
```
Остановить: `stop-bot.cmd`. Перезапустить после правок кода: `Stop-Process -Id (Get-Content data\bot.pid) -Force` — `start-bot.cmd` поднимет бота сам.

## 6. Автозапуск и питание

- Автозапуск без окна: ярлык на `start-hidden.vbs` в папку автозагрузки (`Win+R` → `shell:startup`).
- Запретить сон: `powercfg /change standby-timeout-ac 0`, `powercfg /change hibernate-timeout-ac 0`.
- Включить вход в Windows без пароля **владелец решает сам**, иначе после перезагрузки бот не стартует, пока никто не войдёт.

## 7. Проверить в Discord

- Клод отвечает в чате, работают `/help`, `/daily`, `/comic`.
- Веб-панель: локально `http://127.0.0.1:<PANEL_PORT>`; адрес из интернета бот пишет в лог («Сайт доступен из интернета») и шлёт владельцу в ЛС.
- Когда всё работает на новом компьютере, **старую копию не запускать**. Её папку можно оставить как резервную копию.

## Полезное о проекте

- Node 24 ESM, discord.js 14, база — `node:sqlite` (`data/claude.db`), настройки и состояние — в таблице `kv`.
- Настройки по умолчанию — `src/settings.js`; сохранённые настройки лежат в базе (`kv 'settings'`) и важнее значений по умолчанию.
- Команды боту из скрипта (флаги в `kv`, бот проверяет их раз в 20–60 секунд):
  - `autoPost:now` — автопост сейчас (`true` или вид: `fact`, `riddle`, `comic`…);
  - `autoPost:due` — автопосты по расписанию (массив меток времени);
  - `comic:now` — комикс по последним сообщениям основного канала;
  - `econReport:now` — сводка экономики владельцу в ЛС;
  - `bjtour:now` / `bjtour:ping` — турнир по блэкджеку / повторить сообщение о старте;
  - `court:retry`, `court:refresh` — суд.
- Скрипты с ИИ на копии базы: `$env:DATA_DIR = '<копия>'` + `node --env-file=.env ...`. Бесплатные лимиты ИИ общие с живым ботом (Gemini flash-lite: 20 запросов в минуту, 500 в сутки), поэтому не гоняй большие прогоны без нужды.
- Часовой пояс бота — Москва (`personality.timezone`). Владелец решил оставить так.
