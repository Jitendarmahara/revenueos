#!/usr/bin/env python3
"""Turn a call script (closer/customer turns) into one MP3 "recording" plus a
turn manifest. Each turn is synthesized with a distinct voice (espeak-ng) and the
segments are concatenated with ffmpeg, so we get a real audio file whose speaker
boundaries we know by construction. The manifest lets the local transcriber label
speakers; the production path (Deepgram diarize / Aircall utterances) labels them
from the audio itself.

Usage: gen_audio.py <call.json> <out_dir>
"""
import json, os, subprocess, sys, wave, contextlib

VOICE = {
    # (espeak voice, words-per-minute, pitch 0-99)
    "closer":   ("en-us+m3", 168, 42),
    "customer": ("en-us+f3", 158, 58),
}


def wav_duration(path: str) -> float:
    with contextlib.closing(wave.open(path, "r")) as w:
        return w.getnframes() / float(w.getframerate())


def main() -> int:
    call_path, out_dir = sys.argv[1], sys.argv[2]
    call = json.load(open(call_path))
    slug = call["slug"]
    seg_dir = os.path.join(out_dir, f"_{slug}_segs")
    os.makedirs(seg_dir, exist_ok=True)

    turns, list_lines, t = [], [], 0.0
    for i, turn in enumerate(call["turns"]):
        voice, wpm, pitch = VOICE[turn["speaker"]]
        seg = os.path.join(seg_dir, f"{i:02d}.wav")
        subprocess.run(
            ["espeak-ng", "-v", voice, "-s", str(wpm), "-p", str(pitch), "-w", seg, turn["text"]],
            check=True,
        )
        dur = wav_duration(seg)
        turns.append({"speaker": turn["speaker"], "text": turn["text"],
                      "start": round(t, 2), "end": round(t + dur, 2)})
        t += dur
        list_lines.append(f"file '{os.path.abspath(seg)}'")

    # Concatenate the segments into one 16 kHz mono MP3 (whisper-friendly).
    list_path = os.path.join(seg_dir, "list.txt")
    open(list_path, "w").write("\n".join(list_lines) + "\n")
    mp3 = os.path.join(out_dir, f"call_{slug}.mp3")
    subprocess.run(
        ["ffmpeg", "-y", "-f", "concat", "-safe", "0", "-i", list_path,
         "-ar", "16000", "-ac", "1", "-b:a", "64k", mp3],
        check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    manifest = os.path.join(out_dir, f"call_{slug}.manifest.json")
    json.dump({"slug": slug, "scenario": call.get("scenario", ""),
               "order_total_cents": call.get("order_total_cents", 0),
               "duration": round(t, 2), "turns": turns},
              open(manifest, "w"), indent=2)
    print(f"{mp3}  ({t:.1f}s, {len(turns)} turns)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
