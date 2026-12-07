"""Genera el tono original (WAV mono de 16 bits, sin dependencias externas)."""

import math
from pathlib import Path
import struct
import wave

RATE = 16_000
PATH = Path(__file__).resolve().parent.parent / "assets" / "offer.wav"

with wave.open(str(PATH), "wb") as sound:
    sound.setparams((1, 2, RATE, 0, "NONE", "not compressed"))
    for i in range(int(RATE * 0.48)):
        time = i / RATE
        frequency = 660 if time < 0.24 else 880
        note = time % 0.24
        envelope = max(0, min(1, note / 0.012, (0.24 - note) / 0.04))
        value = int(9700 * envelope * math.sin(2 * math.pi * frequency * time))
        sound.writeframesraw(struct.pack("<h", value))
