"""Robustez de la pregunta 4/6: repite la simulación anual con varias semillas.

1. Para cada semilla (en paralelo): fija, sensores y estimación.
2. Ahorro por contenedor = media entre semillas → se sensoriza si supera 54,6 €/año.
3. Política parcial con ese conjunto en todas las semillas.
4. Media y desviación del coste anual por política; sensibilidad sobre la media.

Uso:  python -m madrecoraje.multisemilla [semillas...]   (por defecto 2026 1 2 3 4)
"""
from __future__ import annotations

import pickle
import sys
from concurrent.futures import ProcessPoolExecutor

import numpy as np
import pandas as pd

from . import data_io, economia, simulacion as sim

OUT = data_io.OUTPUTS / "economia" / "multisemilla"


def _cache(semilla: int):
    return OUT / f"semilla_{semilla}.pkl"


def _fase1(semilla: int) -> int:
    f = _cache(semilla)
    if f.exists():
        return semilla
    params = data_io.params()
    mundo = sim.construir_mundo(semilla, params)
    res = {pol: sim.simular(mundo, pol, params) for pol in ("fija", "sensores", "estimacion")}
    pickle.dump((res, mundo), open(f, "wb"))
    return semilla


def _fase2(args) -> int:
    semilla, elegidos = args
    res, mundo = pickle.load(open(_cache(semilla), "rb"))
    prev = res.get("parcial")
    if prev is None or set(prev.por_contenedor.query("sensor").id) != elegidos:
        res["parcial"] = sim.simular(mundo, "mixta", data_io.params(), sensorizados=elegidos)
        pickle.dump((res, mundo), open(_cache(semilla), "wb"))
    return semilla


def main(semillas=(2026, 1, 2, 3, 4)) -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    params = data_io.params()
    pd.set_option("display.width", 220)
    with ProcessPoolExecutor(max_workers=min(len(semillas), 6)) as ex:
        for s in ex.map(_fase1, semillas):
            print("fase 1 lista: semilla", s, flush=True)

    ahorros = []
    for s in semillas:
        res, _ = pickle.load(open(_cache(s), "rb"))
        ahorros.append(economia.ahorro_por_contenedor(res["estimacion"], res["sensores"], params)["ahorro_sensor"])
    A = pd.concat(ahorros, axis=1)
    base = economia.ahorro_por_contenedor(res["estimacion"], res["sensores"], params).drop(
        columns=["visitas_est", "visitas_sen", "desbordes_est", "desbordes_sen", "coste_est", "coste_sen", "ahorro_sensor"])
    base["ahorro_medio"] = A.mean(1)
    base["ahorro_sd"] = A.std(1)
    umbral = economia.coste_anual_sensor(params)
    base["sensorizar"] = base["ahorro_medio"] > umbral
    elegidos = set(base.index[base["sensorizar"]])
    base.sort_values("ahorro_medio", ascending=False).round(2).to_csv(OUT / "ahorro_por_contenedor.csv")
    print(f"elegidos ({len(elegidos)}):", sorted(elegidos), flush=True)

    with ProcessPoolExecutor(max_workers=min(len(semillas), 6)) as ex:
        for s in ex.map(_fase2, [(s, elegidos) for s in semillas]):
            print("fase 2 lista: semilla", s, flush=True)

    tablas = []
    for s in semillas:
        res, _ = pickle.load(open(_cache(s), "rb"))
        t = economia.tabla_anual(economia.igualar_residuos_sin_sensores(res), params)
        t["semilla"] = s
        tablas.append(t)
    T = pd.concat(tablas)
    T.round(2).to_csv(OUT / "anual_por_semilla.csv", index=False)
    cols = ["visitas", "km", "coste_rutas", "desbordes", "coste_desbordes", "coste_sensores", "coste_total"]
    media = T.groupby(["politica", "tipo"])[cols].mean()
    sd = T.groupby(["politica", "tipo"])[cols].std().add_suffix("_sd")
    resumen = media.join(sd[["coste_total_sd", "desbordes_sd"]]).round(1)
    resumen.to_csv(OUT / "anual_media.csv")
    print("\n== Media de", len(semillas), "semillas ==")
    print(resumen.to_string())

    # Diferencia pareada (misma semilla) frente a la estimación
    tot = T[T.tipo == "TOTAL"].pivot(index="semilla", columns="politica", values="coste_total")
    dif = tot.sub(tot["estimacion"], axis=0)
    print("\nCoste total menos 'estimacion' por semilla:\n", dif.round(0).to_string())
    dif.round(1).to_csv(OUT / "diferencia_vs_estimacion.csv")

    anual_medio = media.reset_index()
    for c in ("kg", "horas", "sensores", "coste_km", "coste_conductor", "dias_ruta"):
        anual_medio[c] = T.groupby(["politica", "tipo"])[c].mean().to_numpy() if c in T else np.nan
    sens = economia.sensibilidad(anual_medio, params, len(elegidos))
    sens.to_csv(OUT / "sensibilidad.csv", index=False)
    print("\n== Sensibilidad (media) ==")
    print(sens.to_string(index=False))


if __name__ == "__main__":
    main(tuple(int(x) for x in sys.argv[1:]) or (2026, 1, 2, 3, 4))
