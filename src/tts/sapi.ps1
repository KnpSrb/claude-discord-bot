# Озвучка для Клода: голос Windows (SAPI, по умолчанию «Microsoft Irina Desktop»).
# Постоянный процесс: строка на входе = «id rate path_base64 text_base64», на выходе «OK id» или «ERR id сообщение».
# WAV пишется сразу в формате Discord: 48 кГц, 16 бит, стерео.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
$s = New-Object System.Speech.Synthesis.SpeechSynthesizer
if ($env:CLAUDE_TTS_VOICE) { try { $s.SelectVoice($env:CLAUDE_TTS_VOICE) } catch { } }
else {
  $ru = $s.GetInstalledVoices() | Where-Object { $_.Enabled -and $_.VoiceInfo.Culture.Name -eq 'ru-RU' } | Select-Object -First 1
  if ($ru) { $s.SelectVoice($ru.VoiceInfo.Name) }
}
$fmt = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(48000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Stereo)
[Console]::Out.WriteLine('READY ' + $s.Voice.Name)
[Console]::Out.Flush()
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  $p = $line.Split(' ')
  try {
    $path = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($p[2]))
    $text = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($p[3]))
    $s.Rate = [int]$p[1]
    $s.SetOutputToWaveFile($path, $fmt)
    $s.Speak($text)
    $s.SetOutputToNull()
    [Console]::Out.WriteLine('OK ' + $p[0])
  } catch {
    try { $s.SetOutputToNull() } catch { }
    [Console]::Out.WriteLine('ERR ' + $p[0] + ' ' + $_.Exception.Message)
  }
  [Console]::Out.Flush()
}
