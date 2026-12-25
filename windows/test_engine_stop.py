"""Exercise cancellation during multi-PV analysis of a midgame with hidden pieces."""
from pathlib import Path
from queue import Queue
import re
import struct
import subprocess
import sys
import threading
import time

POSITIONS = (
    "2p1kx3/1r2aR3/3Cb4/3R5/4p4/P1PN2B2/4X1X2/6B2/5Knp1/2X3X2 w N1A1C1P3n1c1p1 - 5 22",
    "2p1kx3/1r2aR3/2C1b4/3R5/4p4/P1PN2B2/4X1X2/6B2/5Kn1p/2X3X2 w N1A1C1P3n1c1p1 - 7 23",
)


def check(binary):
    data = binary.read_bytes()
    pe = struct.unpack_from("<I", data, 0x3C)[0]
    assert data[pe:pe+4] == b"PE\x00\x00"
    assert struct.unpack_from("<Q", data, pe+24+72)[0] >= 8*1024*1024
    lines = Queue()
    with subprocess.Popen([binary], cwd=binary.parent, encoding="utf8", errors="replace",
                          stdin=subprocess.PIPE, stdout=subprocess.PIPE) as proc:
        def read():
            for line in proc.stdout:
                lines.put(line.strip())
            lines.put(None)

        def send(text):
            proc.stdin.write(text + "\n")
            proc.stdin.flush()

        def expect(prefix, timeout):
            deadline = time.monotonic() + timeout
            while True:
                line = lines.get(timeout=max(0, deadline - time.monotonic()))
                if line is None:
                    raise AssertionError(f"Engine exited: {proc.wait():#x}")
                if line.startswith(prefix):
                    return line

        threading.Thread(target=read, daemon=True).start()
        try:
            send("uci")
            expect("uciok", 8)
            for name, value in (("Threads", 8), ("Hash", 64), ("MultiPV", 3)):
                send(f"setoption name {name} value {value}")
            send("isready")
            expect("readyok", 8)
            latencies = []
            for i, delay in enumerate([6.5, 1.2] + [0, .01, .08, .25, .5]*6):
                send(f"position fen {POSITIONS[i%2]}\ngo depth 25")
                if i == 0:
                    expect("info nodes ", 8)
                    delay -= 5
                time.sleep(delay)
                start = time.monotonic()
                send("stop")
                assert re.match(r"bestmove [a-i]\d[a-i]\d", expect("bestmove ", 3.4))
                latencies.append(time.monotonic()-start)
            send(f"position fen {POSITIONS[0]}\ngo movetime 500")
            expect("bestmove ", 4)
            send("quit")
            assert proc.wait(timeout=5) == 0
            print(f"{len(latencies)} stops, slowest {max(latencies)*1000:.1f} ms, timed search OK")
        finally:
            if proc.poll() is None:
                proc.kill()


if __name__ == "__main__":
    check(Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else
          Path(__file__).resolve().parents[1] / "vendor/PikaJieQi.exe")
