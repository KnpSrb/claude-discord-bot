"""
Офлайн-распознавание речи для голосовой модерации. Держит модель в памяти.
  python asr_worker.py giga <папка модели>   — GigaAM v3 (sherpa-onnx, CTC): точнее на русском
  python asr_worker.py vosk <папка модели>   — Vosk small: легче, есть уверенность по словам
Протокол по stdin/stdout:
  вход  — кадры: 4 байта длина (LE) + 4 байта id (LE) + PCM 16 кГц моно s16le;
  выход — по строке JSON на кадр: {"id": N, "text": "...", "words": [{"w": "...", "c": 0.93}, ...]}.
Первая строка после загрузки модели: {"ready": true}.
"""
import json
import os
import struct
import sys


def make_giga(model_dir):
    import numpy as np
    import sherpa_onnx

    rec = sherpa_onnx.OfflineRecognizer.from_nemo_ctc(
        model=os.path.join(model_dir, "model.int8.onnx"),
        tokens=os.path.join(model_dir, "tokens.txt"),
        num_threads=2,
        sample_rate=16000,
        feature_dim=64,
        decoding_method="greedy_search",
    )

    def run(data):
        samples = np.frombuffer(data, dtype=np.int16).astype(np.float32) / 32768.0
        s = rec.create_stream()
        s.accept_waveform(16000, samples)
        rec.decode_stream(s)
        text = s.result.text.strip().lower()
        # у CTC нет уверенности по словам — считаем все слова уверенными
        return text, [{"w": w, "c": 1.0} for w in text.split()]

    return run


def make_vosk(model_dir):
    from vosk import KaldiRecognizer, Model, SetLogLevel

    SetLogLevel(-1)
    model = Model(model_dir)

    def run(data):
        rec = KaldiRecognizer(model, 16000)
        rec.SetWords(True)
        words = []
        for i in range(0, len(data), 16000):
            if rec.AcceptWaveform(data[i:i + 16000]):
                words += json.loads(rec.Result()).get("result", [])
        words += json.loads(rec.FinalResult()).get("result", [])
        out = [{"w": w.get("word", ""), "c": round(w.get("conf", 0), 3)} for w in words]
        return " ".join(w["w"] for w in out), out

    return run


def main():
    engine, model_dir = sys.argv[1], sys.argv[2]
    run = make_giga(model_dir) if engine == "giga" else make_vosk(model_dir)
    out = sys.stdout
    out.write(json.dumps({"ready": True, "engine": engine}) + "\n")
    out.flush()
    inp = sys.stdin.buffer
    while True:
        head = inp.read(8)
        if len(head) < 8:
            return
        size, fid = struct.unpack("<II", head)
        data = inp.read(size)
        res = {"id": fid, "text": "", "words": []}
        try:
            res["text"], res["words"] = run(data)
        except Exception as e:  # noqa: BLE001 — отвечаем всегда, чтобы Node не ждал вечно
            res["error"] = str(e)
        out.write(json.dumps(res, ensure_ascii=False) + "\n")
        out.flush()


if __name__ == "__main__":
    main()
