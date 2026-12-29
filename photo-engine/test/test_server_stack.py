"""Die Kurvenglättung löst ein System mit 129 Unbekannten im Auftrags-Thread: Der Stapel muss dafür reichen.

Ein zu kleiner Stapel beendet den Prozess ohne Fehlermeldung, deshalb läuft die Probe in einem eigenen Prozess.
"""
import subprocess
import sys
from pathlib import Path

PROBE = """
import threading
import numpy as np
from engine import server
threading.stack_size(server.STACK)
def work():
    for n in (129, 900):
        a = np.random.rand(n, n) + np.eye(n) * n
        np.linalg.solve(a, a[0])
    print("fertig", flush=True)
t = threading.Thread(target=work); t.start(); t.join()
"""
r = subprocess.run([sys.executable, "-c", PROBE], capture_output=True, text=True,
                   cwd=Path(__file__).resolve().parents[1])
assert r.returncode == 0 and "fertig" in r.stdout, (r.returncode, r.stderr[-500:])
src = (Path(__file__).resolve().parents[1] / "engine" / "server.py").read_text(encoding="utf-8")
assert src.index("threading.stack_size(STACK)") < src.index("srv = ThreadingHTTPServer(")
print("Stapelgröße: ok")
