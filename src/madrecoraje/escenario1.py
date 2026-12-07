"""Escenario 1 — Contenedores sensorizados: estimación del ritmo, regla de selección y ruta.

1. Ritmo de llenado b_i (puntos %/día-equivalente) por contenedor: pendiente común
   dentro de los ciclos de llenado (entre vaciados) de las últimas semanas, con
   pesos exponenciales (más peso a lo reciente: capta tendencia y estacionalidad)
   y sólo lecturas no saturadas (<95 %). El tiempo se mide en "días efectivos"
   ponderados por el perfil semanal de depósitos (los fines de semana se deposita más).
2. Nivel del 23-nov a las 06:00: la lectura; si no llegó, la última lectura más
   b_i × días efectivos transcurridos (o desde el último vaciado si lo hubo).
3. Proyección hasta la siguiente oportunidad (miércoles 25 textil / lunes 30 aceite,
   a las 15:00 en el peor caso): μ = nivel + b_i · Σ f(día). Error σ(h) calibrado
   con un backtest sobre las propias series de sensores.
4. P(desborde) = 1 − Φ((100 − μ)/σ).
5. Regla: obligatorio si P ≥ α (nivel de servicio); el resto entra como opcional en
   el VRP con premio = P · coste_desborde (sólo se recoge si su coste marginal es
   menor que el coste esperado de desborde que evita).

Uso:  python -m madrecoraje.escenario1
"""
from __future__ import annotations

import numpy as np
import pandas as pd
from scipy.stats import norm

from . import data_io, vrp

SATURACION = 95.0   # por encima, la lectura no informa del ritmo
SALTO_VACIADO = -20.0
VENTANA_DIAS = 42
VIDA_MEDIA_DIAS = 14
HORA_LECTURA = 6     # 06:00
HORA_FIN = 15        # peor caso: recogida a última hora del día siguiente


def matriz_niveles(lect: pd.DataFrame, hasta: pd.Timestamp) -> pd.DataFrame:
    w = lect.pivot(index="fecha", columns="id", values="nivel_pct").asfreq("D")
    return w.loc[:hasta]


def perfil_semanal(w: pd.DataFrame) -> pd.DataFrame:
    """Factor multiplicativo por día de depósito (lunes=0) y residuo (media 1)."""
    d = w.diff()
    ok = (w.shift(1) < SATURACION) & (w < SATURACION) & (d > SALTO_VACIADO)
    inc = d.where(ok).stack().rename("inc").reset_index()
    inc["tipo"] = inc["id"].str[:3]
    inc["dow"] = (inc["fecha"] - pd.Timedelta(days=1)).dt.dayofweek
    f = inc.groupby(["tipo", "dow"])["inc"].mean().unstack(0)
    return f / f.mean()


def dias_efectivos(desde: pd.Timestamp, hasta: pd.Timestamp, factores: pd.Series) -> float:
    """Σ factor(día) entre dos instantes (admite fracciones de día)."""
    total, t = 0.0, desde
    while t < hasta:
        fin_dia = (t + pd.Timedelta(days=1)).normalize()
        tramo = min(fin_dia, hasta) - t
        total += factores[t.dayofweek] * tramo / pd.Timedelta(days=1)
        t = fin_dia
    return total


def _eje_efectivo(index: pd.DatetimeIndex, factores: pd.Series) -> np.ndarray:
    f = np.array([factores[(t - pd.Timedelta(days=1)).dayofweek] for t in index])
    f[0] = 0.0
    return np.cumsum(f)


def ritmo_contenedor(serie: pd.Series, F: np.ndarray) -> tuple[float, int]:
    """Pendiente ponderada dentro de ciclos. Devuelve (ritmo %/día-ef, nº lecturas usadas)."""
    y = serie.to_numpy()
    saltos = np.r_[False, np.diff(pd.Series(y).ffill().to_numpy()) < SALTO_VACIADO]
    ciclo = np.cumsum(saltos)
    edad = (serie.index[-1] - serie.index).days.to_numpy()
    peso = 0.5 ** (edad / VIDA_MEDIA_DIAS)
    m = ~np.isnan(y) & (y < SATURACION) & (edad < VENTANA_DIAS)
    sxy = sxx = 0.0
    n = 0
    for c in np.unique(ciclo[m]):
        k = m & (ciclo == c)
        if k.sum() < 2:
            continue
        wk, xk, yk = peso[k], F[k], y[k]
        xm, ym = np.average(xk, weights=wk), np.average(yk, weights=wk)
        sxy += np.sum(wk * (xk - xm) * (yk - ym))
        sxx += np.sum(wk * (xk - xm) ** 2)
        n += int(k.sum())
    return (max(sxy / sxx, 0.0) if sxx > 0 else np.nan), n


def ritmos(w: pd.DataFrame, perfil: pd.DataFrame) -> pd.Series:
    out = {}
    for cid in w.columns:
        F = _eje_efectivo(w.index, perfil[cid[:3]])
        out[cid] = ritmo_contenedor(w[cid], F)[0]
    s = pd.Series(out, name="ritmo")
    # Sin datos suficientes: mediana de su residuo
    return s.fillna(s.groupby(s.index.str[:3]).transform("median"))


def backtest_sigma(lect: pd.DataFrame, perfil: pd.DataFrame, origenes: int = 21,
                   horizontes=range(1, 9)) -> pd.DataFrame:
    """Error de proyección empírico por residuo y horizonte (días)."""
    w_full = lect.pivot(index="fecha", columns="id", values="nivel_pct").asfreq("D")
    fechas = w_full.index[-(origenes + max(horizontes)):-max(horizontes)]
    filas = []
    for t0 in fechas:
        w = w_full.loc[:t0]
        b = ritmos(w, perfil)
        for cid in w_full.columns:
            l0 = w_full.at[t0, cid]
            if np.isnan(l0) or l0 >= SATURACION:
                continue
            fac = perfil[cid[:3]]
            for h in horizontes:
                t1 = t0 + pd.Timedelta(days=h)
                tramo = w_full.loc[t0:t1, cid]
                if tramo.ffill().diff().min() < SALTO_VACIADO:
                    break  # vaciado en medio: deja de ser comparable
                real = w_full.at[t1, cid]
                if np.isnan(real) or real >= SATURACION:
                    continue
                pred = l0 + b[cid] * dias_efectivos(t0, t1, fac)
                filas.append({"tipo": cid[:3], "h": h, "error": real - pred})
    e = pd.DataFrame(filas)
    return e.groupby(["tipo", "h"])["error"].agg(["mean", "std", "count"]).reset_index()


def sigma_h(bt: pd.DataFrame, tipo: str, h: float) -> float:
    """σ(h)² = a + c·h ajustado por mínimos cuadrados sobre el backtest."""
    d = bt[bt.tipo == tipo]
    A = np.c_[np.ones(len(d)), d["h"]]
    a, c = np.linalg.lstsq(A, d["std"] ** 2, rcond=None)[0]
    return float(np.sqrt(max(a, 1.0) + max(c, 0.0) * h))


def estado_dia(fecha: str | pd.Timestamp | None = None, alfa: float | None = None,
               params: dict | None = None, bt: pd.DataFrame | None = None) -> pd.DataFrame:
    """Tabla por contenedor: nivel, ritmo, proyección, P(desborde) y decisión."""
    params = params or data_io.params()
    fecha = pd.Timestamp(fecha or params["fecha_planificacion"])
    alfa = params["seleccion"]["alfa_escenario1"] if alfa is None else alfa
    lect = data_io.lecturas()
    lect = lect[lect["fecha"] <= fecha]
    cont = data_io.contenedores().query("tipo != 'BASE'").set_index("id")
    hist = data_io.historico()

    w = matriz_niveles(lect, fecha)
    perfil = perfil_semanal(w)
    b = ritmos(w, perfil)
    bt = bt if bt is not None else backtest_sigma(lect, perfil)
    t_lect = fecha + pd.Timedelta(hours=HORA_LECTURA)

    filas = []
    for cid, c in cont.iterrows():
        tipo, fac = c["tipo"], perfil[c["tipo"]]
        cap = c["capacidad_kg"]
        nivel, imputado = w.at[fecha, cid] if cid in w else np.nan, False
        if np.isnan(nivel):
            imputado = True
            ult = w[cid].loc[:fecha].last_valid_index()
            visitas = hist[(hist.id == cid) & (hist.fecha > ult) & (hist.fecha <= fecha)]
            if len(visitas):   # vaciado después de la última lectura
                desde = visitas.fecha.max() + pd.Timedelta(hours=12)
                nivel = 0.0
            else:
                desde, nivel = ult + pd.Timedelta(hours=HORA_LECTURA), w.at[ult, cid]
            nivel = min(100.0, nivel + b[cid] * dias_efectivos(desde, t_lect, fac))
        sig = pd.Timestamp(params["residuos"][tipo]["siguiente_oportunidad"]) + pd.Timedelta(hours=HORA_FIN)
        h_ef = dias_efectivos(t_lect, sig, fac)
        h_real = (sig - t_lect) / pd.Timedelta(days=1)
        mu = nivel + b[cid] * h_ef
        sd = sigma_h(bt, tipo, h_real)
        if imputado:
            sd = np.hypot(sd, sigma_h(bt, tipo, 1.0))
        p = 1.0 if nivel >= SATURACION else float(1 - norm.cdf((100 - mu) / sd))
        # kg esperados al recogerlo hoy (≈ media mañana)
        kg = cap * min(100.0, nivel + b[cid] * dias_efectivos(t_lect, t_lect + pd.Timedelta(hours=5), fac)) / 100
        filas.append({
            "id": cid, "tipo": tipo, "barrio": c["barrio"], "ubicacion": c["ubicacion"],
            "lat": c["lat"], "lon": c["lon"], "zona_restringida": c["zona_restringida"],
            "nivel_pct": round(nivel, 1), "nivel_imputado": imputado,
            "ritmo_pct_dia": round(b[cid], 2), "nivel_proyectado_pct": round(mu, 1),
            "sigma_pct": round(sd, 1), "p_desborde": round(p, 4), "kg_esperados": round(kg, 1),
        })
    df = pd.DataFrame(filas)
    df["decision"] = np.where(df["p_desborde"] >= alfa, "obligatorio",
                              np.where(df["p_desborde"] >= 0.001, "opcional", "no"))
    return df


def planificar(estado: pd.DataFrame, tipo: str, params: dict | None = None,
               overrides: dict | None = None, **kw) -> tuple[vrp.Solucion, pd.DataFrame]:
    """Resuelve la ruta del día para un residuo a partir de la tabla de estado."""
    params = params or data_io.params()
    c_des = {**params["residuos"][tipo], **(overrides or {})}["coste_desborde"]
    d = estado[(estado.tipo == tipo) & (estado.decision != "no")]
    demandas = dict(zip(d["id"], d["kg_esperados"]))
    pen = {r.id: (None if r.decision == "obligatorio" else r.p_desborde * c_des) for r in d.itertuples()}
    # Los obligatorios se ordenan por urgencia: si no caben, sale antes el menos urgente.
    urg = dict(zip(d["id"], d["p_desborde"]))
    sol = vrp.resolver(tipo, demandas, pen, params=params, overrides=overrides, urgencias=urg, **kw)
    est = estado[estado.tipo == tipo].copy()
    visit = {p.id: (v.numero, p.llegada_min) for v in sol.viajes for p in v.paradas}
    est["recogido"] = est["id"].isin(visit)
    est["viaje"] = est["id"].map(lambda i: visit.get(i, (None,))[0])
    est["aplazado"] = est["id"].isin(sol.aplazados)
    # Riesgo residual: los que no se recogen siguen con su P(desborde)
    est["desborde_esperado"] = np.where(est["recogido"], 0.0, est["p_desborde"])
    return sol, est


def main() -> None:
    out = data_io.OUTPUTS / "escenario1"
    out.mkdir(parents=True, exist_ok=True)
    params = data_io.params()
    cont = data_io.contenedores()
    estado = estado_dia(params=params)
    filas = []
    for tipo in ["TEX", "ACE"]:
        sol, est = planificar(estado, tipo, params=params)
        est.to_csv(out / f"estado_{tipo}.csv", index=False)
        sol.hoja_ruta(cont).to_csv(out / f"hoja_ruta_{tipo}.csv", index=False)
        c_des = params["residuos"][tipo]["coste_desborde"]
        r = {**sol.resumen(), "desbordes_esperados": round(est["desborde_esperado"].sum(), 2),
             "coste_desbordes_esperado": round(est["desborde_esperado"].sum() * c_des, 2),
             "obligatorios": int((est.decision == "obligatorio").sum()),
             "opcionales_recogidos": int(((est.decision == "opcional") & est.recogido).sum())}
        filas.append(r)
        print(f"\n=== {tipo} ===")
        print(sol.hoja_ruta(cont).to_string(index=False))
        print("Aplazados (obligatorios que no caben):", sol.aplazados or "ninguno")
        print("Opcionales no rentables hoy:", sol.omitidos)
    res = pd.DataFrame(filas)
    res.to_csv(out / "resumen.csv", index=False)
    print("\n", res.T.to_string())


if __name__ == "__main__":
    main()
