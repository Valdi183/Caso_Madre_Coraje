"""Pregunta 4 (¿sensores sí o no?) y pregunta 6 (sensibilidad).

1. Mismo día (23-nov): rutas de los dos escenarios evaluadas con la verdad de los sensores.
2. Año simulado: rutas fijas vs. sensores vs. estimación vs. sensorización parcial.
3. Sensorización parcial: se sensoriza un contenedor si su ahorro anual simulado
   (visitas × coste marginal + desbordes × coste de desborde, estimación − sensores)
   supera el coste anual de su sensor (165/5 + 12·1,80 = 54,6 €).
4. Sensibilidad: valores exactos en los que cambia la decisión.

Uso:  python -m madrecoraje.economia            (≈ 15 min: simula 4 políticas)
"""
from __future__ import annotations

import pickle

import numpy as np
import pandas as pd

from . import data_io, simulacion as sim, vrp

OUT = data_io.OUTPUTS / "economia"


def coste_anual_sensor(params: dict, precio: float | None = None) -> float:
    s = params["sensores"]
    return (s["coste_instalacion"] if precio is None else precio) / s["vida_util_anios"] + 12 * s["coste_mensual"]


# --------------------------------------------------------------------------- mismo día

def comparacion_mismo_dia(params: dict) -> pd.DataFrame:
    filas = []
    for tipo in ("TEX", "ACE"):
        C = params["residuos"][tipo]["coste_desborde"]
        e1 = pd.read_csv(data_io.OUTPUTS / "escenario1" / f"estado_{tipo}.csv")
        e2 = pd.read_csv(data_io.OUTPUTS / "escenario2" / f"estado_{tipo}.csv")
        verdad = e1.set_index("id")["p_desborde"]        # P(desborde) según el sensor real
        for esc, e in (("1 sensores", e1), ("2 estimación", e2)):
            r = pd.read_csv(data_io.OUTPUTS / ("escenario1" if esc[0] == "1" else "escenario2") / "resumen.csv")
            r = r[r.tipo == tipo].iloc[0]
            no_rec = e.loc[~e["recogido"], "id"]
            desb = verdad.loc[no_rec].sum()
            filas.append({"tipo": tipo, "escenario": esc, "contenedores": r["contenedores"], "viajes": r["viajes"],
                          "kg_plan": r["kg"], "km": r["km"], "hora_fin": r["hora_fin"],
                          "coste_ruta": r["coste_total"],
                          "desbordes_esperados_reales": round(desb, 2),
                          "coste_desbordes": round(desb * C, 2),
                          "coste_total": round(r["coste_total"] + desb * C, 2)})
    return pd.DataFrame(filas)


def error_estimacion_23nov() -> pd.DataFrame:
    d = pd.read_csv(data_io.OUTPUTS / "escenario2" / "comparacion_sensores_23nov.csv")
    d = d[d["nivel_sensor"].notna()]
    return d.groupby("tipo").agg(
        contenedores=("id", "size"),
        MAE_pp=("error_pp", lambda s: s.abs().mean()),
        MAE_kg=("error_kg", lambda s: s.abs().mean()),
        sesgo_pp=("error_pp", "mean"),
        error_max_pp=("error_pp", lambda s: s.abs().max()),
        pct_error_mayor_15pp=("error_pp", lambda s: 100 * (s.abs() > 15).mean()),
    ).round(2).reset_index()


# --------------------------------------------------------------------------- año simulado

def ahorro_por_contenedor(r_est: sim.Resultado, r_sen: sim.Resultado, params: dict) -> pd.DataFrame:
    cm = {t: params["residuos"][t]["coste_marginal_visita"] for t in ("TEX", "ACE")}
    cd = {t: params["residuos"][t]["coste_desborde"] for t in ("TEX", "ACE")}
    a, b = r_est.por_contenedor.set_index("id"), r_sen.por_contenedor.set_index("id")
    d = pd.DataFrame({"tipo": a["tipo"], "visitas_est": a["visitas"], "visitas_sen": b["visitas"],
                      "desbordes_est": a["desbordes"], "desbordes_sen": b["desbordes"]})
    d["coste_est"] = d["visitas_est"] * d["tipo"].map(cm) + d["desbordes_est"] * d["tipo"].map(cd)
    d["coste_sen"] = d["visitas_sen"] * d["tipo"].map(cm) + d["desbordes_sen"] * d["tipo"].map(cd)
    d["ahorro_sensor"] = d["coste_est"] - d["coste_sen"]
    par = pd.read_csv(data_io.OUTPUTS / "escenario2" / "parametros_contenedores.csv").set_index("id")
    cont = data_io.contenedores().set_index("id")
    d = d.join(par[["ritmo_base_kg_dia", "se_log_ritmo"]]).join(cont[["barrio", "ubicacion"]])
    d["dias_hasta_lleno"] = cont.loc[d.index, "capacidad_kg"] / d["ritmo_base_kg_dia"]
    return d.sort_values("ahorro_sensor", ascending=False)


def igualar_residuos_sin_sensores(resultados: dict) -> dict:
    """En un residuo sin ningún sensor, la política parcial ES la estimación.

    La simulación la vuelve a ejecutar, pero el VRP con límite de tiempo no es
    determinista y las rutas divergen: las diferencias que aparecerían serían
    ruido del solver, no un efecto de la política. Se copian los resultados de
    la estimación para ese residuo.
    """
    import copy

    if "parcial" not in resultados or "estimacion" not in resultados:
        return resultados
    par, est = copy.deepcopy(resultados["parcial"]), resultados["estimacion"]
    pc = par.por_contenedor
    for tipo in pc["tipo"].unique():
        if pc.loc[pc["tipo"] == tipo, "sensor"].sum() == 0:
            par.dias = [d for d in par.dias if d["tipo"] != tipo] + [d for d in est.dias if d["tipo"] == tipo]
            otros = pc[pc["tipo"] != tipo]
            copia = est.por_contenedor[est.por_contenedor["tipo"] == tipo].assign(sensor=False)
            par.por_contenedor = pd.concat([otros, copia]).reset_index(drop=True)
            pc = par.por_contenedor
    return {**resultados, "parcial": par}


def tabla_anual(resultados: dict, params: dict) -> pd.DataFrame:
    filas = []
    for nombre, r in resultados.items():
        c = sim.costes(r, params)
        tot = c[["visitas", "kg", "km", "horas", "coste_rutas", "desbordes", "coste_desbordes",
                 "sensores", "coste_sensores", "coste_total"]].sum()
        for tipo in c.index:
            filas.append({"politica": nombre, "tipo": tipo, **c.loc[tipo].drop("politica").to_dict()})
        filas.append({"politica": nombre, "tipo": "TOTAL", **tot.to_dict(),
                      "coste_por_kg": tot["coste_total"] / tot["kg"]})
    return pd.DataFrame(filas)


# --------------------------------------------------------------------------- sensibilidad

def sensibilidad(anual: pd.DataFrame, params: dict, n_parcial: int) -> pd.DataFrame:
    """Valores de ruptura exactos (lineales en el parámetro, con las rutas simuladas fijas)."""
    T = anual[anual.tipo == "TOTAL"].set_index("politica")
    s = params["sensores"]
    vida, mes = s["vida_util_anios"], s["coste_mensual"]
    filas = []

    def rutas_desb(p):
        return T.at[p, "coste_rutas"] + T.at[p, "coste_desbordes"]

    # 1) Precio de instalación del sensor que iguala sensorizar todo con no sensorizar
    delta = rutas_desb("estimacion") - rutas_desb("sensores")          # ahorro operativo anual
    p_all = vida * (delta / 90 - 12 * mes)
    filas.append({"parametro": "precio instalación sensor (€)", "actual": s["coste_instalacion"],
                  "ruptura": round(p_all, 2),
                  "lectura": "por debajo, compensa sensorizar los 90 frente a no sensorizar ninguno"})
    if "parcial" in T.index and n_parcial > 0:
        delta_p = rutas_desb("estimacion") - rutas_desb("parcial")
        filas.append({"parametro": "precio instalación sensor (€) — parcial", "actual": s["coste_instalacion"],
                      "ruptura": round(vida * (delta_p / n_parcial - 12 * mes), 2),
                      "lectura": f"por debajo, compensa sensorizar los {n_parcial} elegidos frente a ninguno"})
        d_extra = rutas_desb("parcial") - rutas_desb("sensores")
        filas.append({"parametro": "precio instalación sensor (€) — de parcial a todos", "actual": s["coste_instalacion"],
                      "ruptura": round(vida * (d_extra / (90 - n_parcial) - 12 * mes), 2),
                      "lectura": "por debajo, compensa sensorizar también el resto"})
    # 2) Cuota mensual que iguala
    filas.append({"parametro": "cuota mensual sensor (€/mes)", "actual": mes,
                  "ruptura": round((delta / 90 - s["coste_instalacion"] / vida) / 12, 3),
                  "lectura": "por debajo, compensa sensorizar los 90"})
    # 3) Multiplicador del coste de desborde (los dos residuos a la vez)
    dD = T.at["estimacion", "coste_desbordes"] - T.at["sensores", "coste_desbordes"]
    dR = T.at["sensores", "coste_rutas"] + T.at["sensores", "coste_sensores"] - T.at["estimacion", "coste_rutas"]
    m = dR / dD if dD > 0 else np.inf
    filas.append({"parametro": "coste de desborde (×, textil 30 € / aceite 20 €)", "actual": 1.0,
                  "ruptura": round(m, 3),
                  "lectura": f"por encima (textil {30 * m:.1f} €, aceite {20 * m:.1f} €) compensa sensorizar los 90"})
    return pd.DataFrame(filas)


def capacidad_critica(params: dict) -> pd.DataFrame:
    """Carga útil a partir de la cual cambia el nº de viajes de la ruta del 23-nov (escenario 1)."""
    filas = []
    for tipo in ("TEX", "ACE"):
        e = pd.read_csv(data_io.OUTPUTS / "escenario1" / f"estado_{tipo}.csv")
        e = e[e["recogido"]]
        dem = dict(zip(e["id"], e["kg_esperados"]))
        base = params["residuos"][tipo]["capacidad_vehiculo_kg"]
        def viajes(q):
            return len(vrp.resolver(tipo, dem, params=params, tiempo_limite_s=2,
                                    overrides={"capacidad_vehiculo_kg": q}).viajes)
        v0 = viajes(base)
        # menor capacidad con la que bastan v0-1 viajes (si existe) y menor con la que bastan v0
        for objetivo, lo, hi in ((v0 - 1, base, sum(dem.values()) + 1), (v0, max(dem.values()), base)):
            if objetivo < 1 or viajes(hi) > objetivo:
                continue
            while hi - lo > 5:
                mid = (lo + hi) / 2
                if viajes(mid) <= objetivo:
                    hi = mid
                else:
                    lo = mid
            filas.append({"tipo": tipo, "viajes_actuales": v0, "viajes_objetivo": objetivo,
                          "capacidad_actual": base, "capacidad_ruptura_kg": round(hi)})
    return pd.DataFrame(filas)


def conductor_jornada_completa(anual: pd.DataFrame, params: dict) -> pd.DataFrame:
    """Supuesto B: se paga la jornada completa (7 h) cada día de ruta."""
    a = anual[anual.tipo != "TOTAL"].copy()
    jornada = 7 * params["general"]["coste_conductor_hora"]
    a["coste_conductor_B"] = a["dias_ruta"] * jornada
    a["coste_total_B"] = a["coste_total"] - a["coste_conductor"] + a["coste_conductor_B"]
    return a.groupby("politica")[["coste_total", "coste_total_B"]].sum().round(0)


# --------------------------------------------------------------------------- figura

def figura(anual: pd.DataFrame, ahorro: pd.DataFrame, params: dict) -> None:
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    T = anual[anual.tipo == "TOTAL"].set_index("politica")
    orden = [p for p in ["fija", "estimacion", "parcial", "sensores"] if p in T.index]
    fig, axes = plt.subplots(1, 2, figsize=(12, 4))
    ax = axes[0]
    bottom = np.zeros(len(orden))
    for col, lab in (("coste_rutas", "rutas"), ("coste_desbordes", "desbordes"), ("coste_sensores", "sensores")):
        v = T.loc[orden, col].to_numpy()
        ax.bar(orden, v, bottom=bottom, label=lab)
        bottom += v
    for i, v in enumerate(bottom):
        ax.text(i, v, f"{v:,.0f} €", ha="center", va="bottom")
    ax.set_ylabel("€ / año")
    ax.set_title("Coste anual simulado por política")
    ax.legend()
    ax = axes[1]
    umbral = coste_anual_sensor(params)
    a = ahorro.sort_values("ahorro_sensor", ascending=False)
    colores = ["tab:green" if v > umbral else "tab:grey" for v in a["ahorro_sensor"]]
    ax.bar(range(len(a)), a["ahorro_sensor"], color=colores)
    ax.axhline(umbral, color="k", ls="--", lw=1)
    ax.text(len(a) * 0.6, umbral, f" coste sensor {umbral:.1f} €/año", va="bottom")
    ax.set_xlabel("contenedores ordenados por ahorro")
    ax.set_ylabel("ahorro anual con sensor (€)")
    ax.set_title("¿Qué contenedores sensorizar?")
    fig.tight_layout()
    fig.savefig(OUT / "comparacion_anual.png", dpi=130)


def main(semilla: int = 2026, cache: bool = True) -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    params = data_io.params()
    pd.set_option("display.width", 220)

    print("== Mismo día (23-nov), evaluado con los sensores reales ==")
    md = comparacion_mismo_dia(params)
    md.to_csv(OUT / "mismo_dia_23nov.csv", index=False)
    print(md.to_string(index=False))
    err = error_estimacion_23nov()
    err.to_csv(OUT / "error_estimacion_23nov.csv", index=False)
    print(err.to_string(index=False))

    cache_f = OUT / f"simulacion_{semilla}.pkl"
    if cache and cache_f.exists():
        resultados, mundo = pickle.load(open(cache_f, "rb"))
    else:
        mundo = sim.construir_mundo(semilla, params)
        resultados = {}
        for pol in ("fija", "sensores", "estimacion"):
            print("simulando", pol, "...")
            resultados[pol] = sim.simular(mundo, pol, params)
    ahorro = ahorro_por_contenedor(resultados["estimacion"], resultados["sensores"], params)
    elegidos = set(ahorro.index[ahorro["ahorro_sensor"] > coste_anual_sensor(params)])
    if "parcial" not in resultados or set(resultados["parcial"].por_contenedor.query("sensor").id) != elegidos:
        print(f"simulando parcial ({len(elegidos)} sensores) ...")
        resultados["parcial"] = sim.simular(mundo, "mixta", params, sensorizados=elegidos)
    pickle.dump((resultados, mundo), open(cache_f, "wb"))

    ahorro["sensorizar"] = ahorro.index.isin(elegidos)
    ahorro.round(3).to_csv(OUT / "ahorro_por_contenedor.csv")
    anual = tabla_anual(igualar_residuos_sin_sensores(resultados), params)
    anual.round(2).to_csv(OUT / "anual.csv", index=False)
    print("\n== Año simulado ==")
    print(anual.round(1).to_string(index=False))
    print(f"\nSensorización parcial: {len(elegidos)} contenedores")
    print(ahorro[ahorro.sensorizar][["tipo", "barrio", "ubicacion", "ritmo_base_kg_dia", "dias_hasta_lleno",
                                     "se_log_ritmo", "desbordes_est", "desbordes_sen", "ahorro_sensor"]].round(2).to_string())

    print("\n== Sensibilidad ==")
    sens = sensibilidad(anual, params, len(elegidos))
    sens.to_csv(OUT / "sensibilidad.csv", index=False)
    print(sens.to_string(index=False))
    cap = capacidad_critica(params)
    cap.to_csv(OUT / "sensibilidad_capacidad.csv", index=False)
    print(cap.to_string(index=False))
    cb = conductor_jornada_completa(anual, params)
    cb.to_csv(OUT / "sensibilidad_conductor.csv")
    print(cb.to_string())
    figura(anual, ahorro, params)


if __name__ == "__main__":
    main()
