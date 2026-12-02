#!/usr/bin/env python3
"""Offline speech-to-text with faster-whisper. Transcribes an audio file into
utterances. If a turn manifest is given (our own sample recordings), each
transcribed segment is labeled with the speaker whose time range it falls in —
mirroring the diarized utterances that Deepgram / Aircall return in production.

Usage: transcribe.py <audio> [manifest.json]
Output (stdout): {"language": "...", "utterances": [{"speaker","text","start","end"}]}
"""
import json, subprocess, sys
import numpy as np
from faster_whisper import WhisperModel

MODEL = "base.en"  # good accuracy on CPU; swap for tiny.en (faster) or small.en (better)


def load_audio(path: str, sr: int = 16000) -> "np.ndarray":
    # Decode to 16 kHz mono float32 with ffmpeg (robust across PyAV versions).
    pcm = subprocess.run(
        ["ffmpeg", "-nostdin", "-threads", "1", "-i", path,
         "-f", "s16le", "-ac", "1", "-ar", str(sr), "-"],
        capture_output=True, check=True,
    ).stdout
    return np.frombuffer(pcm, np.int16).astype(np.float32) / 32768.0


def speaker_for(mid: float, turns):
    # The turn whose [start,end] contains the segment midpoint; nearest if none.
    for t in turns:
        if t["start"] <= mid <= t["end"]:
            return t["speaker"]
    return min(turns, key=lambda t: abs((t["start"] + t["end"]) / 2 - mid))["speaker"] if turns else "speaker"


def main() -> int:
    audio = sys.argv[1]
    turns = json.load(open(sys.argv[2]))["turns"] if len(sys.argv) > 2 else None

    model = WhisperModel(MODEL, device="cpu", compute_type="int8")
    segments, info = model.transcribe(load_audio(audio), beam_size=5, vad_filter=True)

    utterances = []
    for s in segments:
        text = s.text.strip()
        if not text:
            continue
        spk = speaker_for((s.start + s.end) / 2, turns) if turns else "speaker"
        # Merge consecutive segments from the same speaker into one utterance.
        if utterances and utterances[-1]["speaker"] == spk:
            utterances[-1]["text"] += " " + text
            utterances[-1]["end"] = round(s.end, 2)
        else:
            utterances.append({"speaker": spk, "text": text,
                               "start": round(s.start, 2), "end": round(s.end, 2)})

    json.dump({"language": info.language, "utterances": utterances}, sys.stdout)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
