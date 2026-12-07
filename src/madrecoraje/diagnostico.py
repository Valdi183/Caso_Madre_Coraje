"""Pregunta 1 — Diagnóstico del sistema actual de rutas fijas (año 2025).

Métricas por residuo: visitas, kg recogidos, % casi vacíos, % desbordes,
km aproximados de las rutas fijas y coste por kg recogido.

Km aproximados: cada día de ruta fija se reconstruye con los contenedores
visitados ese día y se resuelve su ruta óptima (mismo solver que el modelo
dinámico, con capacidad, varios viajes y ventana del centro), usando como
carga los kg anotados. Es una cota inferior razonable de lo que recorre el
conductor real. Los pesos ausentes se imputan con la mediana de kg del mismo
residuo y estado observado.

Coste: km × €/km + horas de conductor (de 08:00 a fin de la última descarga) × 21 €/h.

Uso:  python -m madrecoraje.diagnostico
"""
from __future__ import annotations

import pandas as pd

from . import data_io, vrp

ANIO = 2025


def imputar_kg(h: pd.DataFrame) -> pd.DataFrame:
    h = h.copy()
    med = h.groupby(["tipo", "estado_observado"])["kg_recogidos"].transform("median")
    h["kg_imputado"] = h["kg_recogidos"].isna()
    h["kg"] = h["kg_recogidos"].fillna(med)
    return h


def rutas_fijas(h: pd.DataFrame, tiempo_limite_s: float = 1.0) -> pd.DataFrame:
    dist, cont, params = data_io.distancias(), data_io.contenedores(), data_io.params()
    filas = []
    for (tipo, fecha), d in h.groupby(["tipo", "fecha"]):
        sol = vrp.resolver(tipo, dict(zip(d["id"], d["kg"])), dist=dist, cont=cont,
                           params=params, tiempo_limite_s=tiempo_limite_s)
        filas.append({"fecha": fecha, "tipo": tipo, "sector": None, **sol.resumen(),
                      "fin_min": sol.fin_min, "factible": sol.factible})
    df = pd.DataFrame(filas)
    sect = cont.set_index("id")["sector_actual"]
    df["sector"] = [
        "/".join(sorted(h[(h.tipo == r.tipo) & (h.fecha == r.fecha)]["id"].map(sect).unique()))
        for r in df.itertuples()
    ]
    return df


def resumen(h: pd.DataFrame, rutas: pd.DataFrame) -> pd.DataFrame:
    filas = []
    for tipo, d in h.groupby("tipo"):
        r = rutas[rutas.tipo == tipo]
        coste = r["coste_total"].sum()
        filas.append({
            "tipo": tipo,
            "dias_ruta": len(r),
            "visitas": len(d),
            "kg_registrados": d["kg_recogidos"].sum(),
            "kg_recogidos_con_imputacion": d["kg"].sum(),
            "visitas_sin_peso": int(d["kg_imputado"].sum()),
            "pct_casi_vacio": 100 * d["estado_observado"].eq("casi vacío").mean(),
            "pct_medio": 100 * d["estado_observado"].eq("medio").mean(),
            "pct_lleno": 100 * d["estado_observado"].eq("lleno").mean(),
            "pct_desbordado": 100 * d["estado_observado"].eq("desbordado").mean(),
            "km": r["km"].sum(),
            "viajes": r["viajes"].sum(),
            "horas_conductor": r["fin_min"].sum() / 60,
            "coste_km": r["coste_km"].sum(),
            "coste_conductor": r["coste_conductor"].sum(),
            "coste_rutas": coste,
            "coste_por_kg": coste / d["kg"].sum(),
            "desbordes": int(d["estado_observado"].eq("desbordado").sum()),
            "coste_desbordes": d["estado_observado"].eq("desbordado").sum()
            * data_io.params()["residuos"][tipo]["coste_desborde"],
            "coste_total_con_desbordes": coste + d["estado_observado"].eq("desbordado").sum()
            * data_io.params()["residuos"][tipo]["coste_desborde"],
            "coste_total_por_kg": (coste + d["estado_observado"].eq("desbordado").sum()
                                   * data_io.params()["residuos"][tipo]["coste_desborde"]) / d["kg"].sum(),
            "kg_por_visita": d["kg"].mean(),
            "km_por_dia": r["km"].mean(),
        })
    return pd.DataFrame(filas).set_index("tipo").T


def por_contenedor(h: pd.DataFrame) -> pd.DataFrame:
    """Ritmo de llenado aparente (kg/día) en visitas no censuradas y % de desbordes.

    Es un ritmo 'naive' (ignora estacionalidad y censura): sirve sólo para
    mostrar la heterogeneidad que explica el fallo de la política fija.
    """
    cap = {t: v["capacidad_contenedor_kg"] for t, v in data_io.params()["residuos"].items()}
    h = h.copy()
    h["ritmo"] = h["kg"] / h["dias_desde_ultima"]
    nc = h[h.estado_observado != "desbordado"]
    g = h.groupby(["tipo", "id"])
    out = pd.DataFrame({
        "visitas": g.size(),
        "pct_desbordado": 100 * g["estado_observado"].apply(lambda s: s.eq("desbordado").mean()),
        "pct_casi_vacio": 100 * g["estado_observado"].apply(lambda s: s.eq("casi vacío").mean()),
        "ritmo_kg_dia_no_censurado": nc.groupby(["tipo", "id"])["ritmo"].median(),
    }).reset_index()
    out["dias_hasta_lleno"] = out["tipo"].map(cap) / out["ritmo_kg_dia_no_censurado"]
    cont = data_io.contenedores()[["id", "barrio", "ubicacion", "sector_actual"]]
    return out.merge(cont, on="id", how="left").sort_values(["tipo", "dias_hasta_lleno"])


def por_mes(h: pd.DataFrame) -> pd.DataFrame:
    h = h.assign(mes=h["fecha"].dt.month)
    return (h.groupby(["tipo", "mes"])
             .agg(visitas=("id", "size"), kg_medio=("kg", "mean"),
                  pct_desbordado=("estado_observado", lambda s: 100 * s.eq("desbordado").mean()),
                  pct_casi_vacio=("estado_observado", lambda s: 100 * s.eq("casi vacío").mean()))
             .round(1).reset_index())


def figuras(pc: pd.DataFrame, pm: pd.DataFrame, out) -> None:
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    fig, axes = plt.subplots(1, 2, figsize=(11, 4))
    for ax, (tipo, d), intervalo in zip(axes, pc.groupby("tipo"), [None, None]):
        intervalo = 14 if tipo == "TEX" else 28
        ax.scatter(d["dias_hasta_lleno"], d["pct_desbordado"], s=20, label="desbordes")
        ax.scatter(d["dias_hasta_lleno"], d["pct_casi_vacio"], s=20, marker="x", label="casi vacío")
        ax.axvline(intervalo, color="k", ls="--", lw=1)
        ax.text(intervalo, ax.get_ylim()[1] * 0.95, f" ruta fija: {intervalo} d", va="top")
        ax.set_xlabel("Días hasta llenarse (ritmo mediano)")
        ax.set_ylabel("% de visitas")
        ax.set_title(f"{tipo}: cada punto es un contenedor (2025)")
        ax.legend()
    fig.tight_layout()
    fig.savefig(out / "heterogeneidad_contenedores.png", dpi=130)

    fig, axes = plt.subplots(1, 2, figsize=(11, 3.5), sharey=True)
    for ax, (tipo, d) in zip(axes, pm.groupby("tipo")):
        ax.bar(d["mes"] - 0.2, d["pct_desbordado"], width=0.4, label="% desbordado")
        ax.bar(d["mes"] + 0.2, d["pct_casi_vacio"], width=0.4, label="% casi vacío")
        ax.set_xticks(range(1, 13))
        ax.set_title(f"{tipo}: estado por mes (2025)")
        ax.set_xlabel("mes")
        ax.legend()
    fig.tight_layout()
    fig.savefig(out / "estacionalidad_estado.png", dpi=130)


def main() -> None:
    out = data_io.OUTPUTS / "diagnostico"
    out.mkdir(parents=True, exist_ok=True)
    h = imputar_kg(data_io.historico())
    h = h[h["fecha"].dt.year == ANIO]

    rutas = rutas_fijas(h)
    res = resumen(h, rutas)
    pc = por_contenedor(h)
    pm = por_mes(h)

    rutas.to_csv(out / "rutas_fijas_2025.csv", index=False)
    res.to_csv(out / "resumen_2025.csv")
    pc.to_csv(out / "contenedores_2025.csv", index=False)
    pm.to_csv(out / "mensual_2025.csv", index=False)
    figuras(pc, pm, out)

    pd.set_option("display.float_format", lambda x: f"{x:,.2f}")
    print(res.to_string())
    print(f"\nDías infactibles en la reconstrucción: {(~rutas['factible']).sum()}")
    print(f"Ficheros en {out}")


if __name__ == "__main__":
    main()
