' Запускает start-bot.cmd без чёрного окна (для автозапуска Windows)
Set fso = CreateObject("Scripting.FileSystemObject")
dir = fso.GetParentFolderName(WScript.ScriptFullName)
CreateObject("WScript.Shell").Run """" & dir & "\start-bot.cmd""", 0, False
