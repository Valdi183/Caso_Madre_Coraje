"""Comando único del proyecto Madre Coraje.

    python run.py                 Abre la aplicación (http://localhost:8000/frontend/)
    python run.py --recalcular    Regenera todos los resultados y después abre la aplicación
    python run.py --recalcular --multisemilla
                                  Incluye la robustez con 5 semillas (≈ 25 min más)
    python run.py --puerto 8080   Usa otro puerto

Los resultados ya calculados están en outputs/, así que para usar la aplicación
no hace falta recalcular nada.
"""
from __future__ import annotations

import argparse
import functools
import http.server
import sys
import time
import webbrowser
from pathlib import Path

RAIZ = Path(__file__).resolve().parent
sys.path.insert(0, str(RAIZ / "src"))

PASOS = [
    ("Pregunta 1 · Diagnóstico 2025", "madrecoraje.diagnostico"),
    ("Pregunta 2 · Escenario 1 (sensores)", "madrecoraje.escenario1"),
    ("Pregunta 3 · Escenario 2 (estimación)", "madrecoraje.escenario2"),
    ("Preguntas 4 y 6 · Economía y sensibilidad", "madrecoraje.economia"),
]


def recalcular(multisemilla: bool) -> None:
    import importlib

    pasos = PASOS + ([("Robustez · 5 semillas", "madrecoraje.multisemilla")] if multisemilla else [])
    for nombre, modulo in pasos:
        t = time.time()
        print(f"\n{'=' * 70}\n{nombre}\n{'=' * 70}", flush=True)
        mod = importlib.import_module(modulo)
        if modulo.endswith("economia"):
            mod.main(cache=False)
        else:
            mod.main()
        print(f"--> {nombre}: {time.time() - t:.0f} s", flush=True)


def servir(puerto: int, abrir: bool) -> None:
    class Handler(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *args):   # silencioso
            pass

        def end_headers(self):          # que el navegador no use CSV antiguos tras recalcular
            self.send_header("Cache-Control", "no-store")
            super().end_headers()

    handler = functools.partial(Handler, directory=str(RAIZ))
    for p in range(puerto, puerto + 10):
        try:
            srv = http.server.ThreadingHTTPServer(("127.0.0.1", p), handler)
            break
        except OSError:
            continue
    else:
        sys.exit(f"No hay ningún puerto libre entre {puerto} y {puerto + 9}.")
    url = f"http://localhost:{p}/frontend/"
    print(f"\nAplicación en {url}   (Ctrl+C para cerrar)", flush=True)
    if abrir:
        webbrowser.open(url)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print("\nServidor cerrado.")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--recalcular", action="store_true", help="regenera outputs/ antes de abrir la app")
    ap.add_argument("--multisemilla", action="store_true", help="con --recalcular, incluye las 5 semillas")
    ap.add_argument("--puerto", type=int, default=8000)
    ap.add_argument("--sin-navegador", action="store_true", help="no abre el navegador automáticamente")
    a = ap.parse_args()
    if a.recalcular:
        recalcular(a.multisemilla)
    servir(a.puerto, not a.sin_navegador)


if __name__ == "__main__":
    main()
