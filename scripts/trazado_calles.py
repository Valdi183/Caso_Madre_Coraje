"""Trazado por calles de las rutas planificadas (solo para dibujar en la web).

Lee las hojas de ruta ya calculadas (outputs/escenario{1,2}/hoja_ruta_{TEX,ACE}.csv)
y pide a OSRM el recorrido por calles de cada tramo (base → parada → … → base).
Guarda una línea GeoJSON por tramo en frontend/data/rutas/. Si un tramo no se puede
calcular, se guarda la línea recta y se marca con fuente="recta".

No modifica nada del modelo: los km y costes oficiales siguen siendo los de
resumen.csv (matriz_distancias.csv). Los km por calle son solo orientativos y se
resumen en frontend/data/rutas/km_comparacion.csv.

Uso (necesita internet solo al ejecutarlo; la web funciona sin él):
    python scripts/trazado_calles.py
    python scripts/trazado_calles.py --servidor http://localhost:5000
"""

from __future__ import annotations

import argparse
import json
import time
import urllib.error
import urllib.request
from pathlib import Path

import pandas as pd

RAIZ = Path(__file__).resolve().parents[1]
OUTPUTS = RAIZ / "outputs"
RAW = RAIZ / "data" / "raw"
DESTINO = RAIZ / "frontend" / "data" / "rutas"

ESCENARIOS = (1, 2)
RESIDUOS = ("TEX", "ACE")
SERVIDOR = "https://router.project-osrm.org"
DECIMALES = 5  # ~1 m de precisión; mantiene los ficheros pequeños


def coordenadas() -> dict[str, tuple[float, float]]:
    """id → (lon, lat), incluida la BASE."""
    cont = pd.read_csv(RAW / "contenedores.csv")
    return {r.id: (float(r.lon), float(r.lat)) for r in cont.itertuples()}


def secuencias(escenario: int, residuo: str) -> dict[int, list[str]]:
    """viaje → [BASE, paradas…, BASE] según la hoja de ruta."""
    hoja = pd.read_csv(OUTPUTS / f"escenario{escenario}" / f"hoja_ruta_{residuo}.csv")
    paradas = hoja[hoja["orden"].notna()].sort_values("orden")
    viajes: dict[int, list[str]] = {}
    for viaje, grupo in paradas.groupby("viaje", sort=True):
        viajes[int(viaje)] = ["BASE", *grupo["id"].astype(str), "BASE"]
    return viajes


def pedir_tramo(servidor: str, origen, destino, reintentos: int = 3):
    """Devuelve (coordenadas [[lon, lat], …], km) o None si OSRM no da ruta."""
    url = (
        f"{servidor}/route/v1/driving/"
        f"{origen[0]},{origen[1]};{destino[0]},{destino[1]}"
        "?overview=full&geometries=geojson&steps=false"
    )
    peticion = urllib.request.Request(url, headers={"User-Agent": "trazado-rutas-demo/1.0"})
    for intento in range(reintentos):
        try:
            with urllib.request.urlopen(peticion, timeout=20) as resp:
                datos = json.load(resp)
            if datos.get("code") != "Ok" or not datos.get("routes"):
                return None
            ruta = datos["routes"][0]
            return ruta["geometry"]["coordinates"], ruta["distance"] / 1000
        except (urllib.error.URLError, TimeoutError, json.JSONDecodeError):
            time.sleep(1.5 * (intento + 1))
    return None


def redondear(puntos) -> list[list[float]]:
    salida: list[list[float]] = []
    for lon, lat in puntos:
        p = [round(lon, DECIMALES), round(lat, DECIMALES)]
        if not salida or salida[-1] != p:
            salida.append(p)
    return salida


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--servidor", default=SERVIDOR, help="URL base de OSRM")
    parser.add_argument("--pausa", type=float, default=0.4, help="segundos entre peticiones")
    args = parser.parse_args()

    coords = coordenadas()
    matriz = pd.read_csv(RAW / "matriz_distancias.csv", index_col=0)
    DESTINO.mkdir(parents=True, exist_ok=True)

    cache: dict[tuple[str, str], tuple[list, float] | None] = {}
    comparacion = []

    for escenario in ESCENARIOS:
        for residuo in RESIDUOS:
            features = []
            for viaje, ids in secuencias(escenario, residuo).items():
                km_modelo_viaje = km_calle_viaje = 0.0
                tramos_rectos = 0
                for n, (a, b) in enumerate(zip(ids[:-1], ids[1:]), start=1):
                    if (a, b) not in cache:
                        cache[(a, b)] = pedir_tramo(args.servidor, coords[a], coords[b])
                        time.sleep(args.pausa)
                    resultado = cache[(a, b)]
                    km_modelo = float(matriz.loc[a, b])

                    if resultado is None:
                        linea, km_calle, fuente = [coords[a], coords[b]], km_modelo, "recta"
                        tramos_rectos += 1
                    else:
                        # OSRM ajusta los extremos a la calle más cercana: se añaden
                        # los puntos exactos para que la línea toque el marcador.
                        linea, km_calle, fuente = [coords[a], *resultado[0], coords[b]], resultado[1], "calle"

                    km_modelo_viaje += km_modelo
                    km_calle_viaje += km_calle
                    features.append({
                        "type": "Feature",
                        "properties": {
                            "viaje": viaje, "tramo": n, "desde": a, "hasta": b,
                            "fuente": fuente,
                            "km_calle": round(km_calle, 3),
                            "km_modelo": round(km_modelo, 3),
                        },
                        "geometry": {"type": "LineString", "coordinates": redondear(linea)},
                    })

                comparacion.append({
                    "escenario": escenario, "tipo": residuo, "viaje": viaje,
                    "tramos": len(ids) - 1, "tramos_rectos": tramos_rectos,
                    "km_modelo": round(km_modelo_viaje, 2),
                    "km_calle": round(km_calle_viaje, 2),
                    "diferencia_pct": round(100 * (km_calle_viaje / km_modelo_viaje - 1), 1),
                })

            geojson = {
                "type": "FeatureCollection",
                "metadata": {
                    "escenario": escenario, "tipo": residuo,
                    "fuente": "OSRM (perfil coche) sobre OpenStreetMap",
                    "generado": time.strftime("%Y-%m-%d"),
                    "nota": "Trazado orientativo; los km oficiales son los de resumen.csv",
                },
                "features": features,
            }
            fichero = DESTINO / f"escenario{escenario}_{residuo}.geojson"
            fichero.write_text(json.dumps(geojson, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
            print(f"✓ {fichero.relative_to(RAIZ)} ({len(features)} tramos)")

    tabla = pd.DataFrame(comparacion)
    tabla.to_csv(DESTINO / "km_comparacion.csv", index=False)
    print()
    print(tabla.to_string(index=False))


if __name__ == "__main__":
    main()
