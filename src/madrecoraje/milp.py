"""Formulación exacta (MILP) del problema de rutas de un día, resuelta con OR-Tools (SCIP).

Sirve para validar la heurística de OR-Tools en las instancias del 23-nov
(son pequeñas: ~6-15 contenedores). Ver docs/formulacion.md.

Conjuntos: N contenedores candidatos, 0 = base, V = N ∪ {0}, K = {1..|K|} viajes.
Variables:
  x[i,j,k] ∈ {0,1}  el viaje k va de i a j
  y[i,k]   ∈ {0,1}  el contenedor i se recoge en el viaje k
  z[i]     ∈ {0,1}  el contenedor i se aplaza (sólo opcionales; obligatorios z=0)
  w[k]     ∈ {0,1}  se usa el viaje k
  t[i] ≥ 0          minuto de inicio del vaciado de i (desde las 08:00)
  S[k],E[k] ≥ 0     salida y fin (descargado) del viaje k
Objetivo:
  min Σ c_km·d_ij·x_ijk + c_h·E_|K| + Σ p_i·z_i
"""
from __future__ import annotations

from ortools.linear_solver import pywraplp

from . import data_io


def resolver_milp(tipo: str, demandas: dict[str, float], penalizaciones: dict | None = None,
                  n_viajes: int = 3, limite_s: int = 120, params: dict | None = None,
                  overrides: dict | None = None) -> dict:
    params = params or data_io.params()
    p = {**params["residuos"][tipo], **(overrides or {})}
    g = params["general"]
    penalizaciones = penalizaciones or {}
    dist, cont = data_io.distancias(), data_io.contenedores().set_index("id")

    N = list(demandas)
    V = ["BASE"] + N
    K = range(n_viajes)
    vel = g["velocidad_kmh"] / 60
    d = {(i, j): float(dist.at[i, j]) for i in V for j in V if i != j}
    tau = {a: d[a] / vel for a in d}
    s = {i: p["tiempo_vaciado_min"] for i in N}
    s["BASE"] = 0
    U, Q, H = p["tiempo_descarga_min"], p["capacidad_vehiculo_kg"], 420
    fin_centro = 180 - p["tiempo_vaciado_min"]
    M = H + 60
    ch = g["coste_conductor_hora"] / 60

    m = pywraplp.Solver.CreateSolver("SCIP") or pywraplp.Solver.CreateSolver("CBC")
    x = {(i, j, k): m.BoolVar(f"x[{i},{j},{k}]") for (i, j) in d for k in K}
    y = {(i, k): m.BoolVar(f"y[{i},{k}]") for i in N for k in K}
    z = {i: m.BoolVar(f"z[{i}]") for i in N}
    w = {k: m.BoolVar(f"w[{k}]") for k in K}
    t = {i: m.NumVar(0, H, f"t[{i}]") for i in N}
    S = {k: m.NumVar(0, H, f"S[{k}]") for k in K}
    E = {k: m.NumVar(0, H, f"E[{k}]") for k in K}
    last = n_viajes - 1

    m.Minimize(sum(p["coste_km"] * d[i, j] * x[i, j, k] for (i, j) in d for k in K)
               + ch * E[last]
               + sum((penalizaciones.get(i) or 0) * z[i] for i in N))

    for i in N:
        m.Add(sum(y[i, k] for k in K) + z[i] == 1)                          # se recoge una vez o se aplaza
        if penalizaciones.get(i) is None:
            m.Add(z[i] == 0)                                                 # obligatorio
        if bool(cont.at[i, "zona_restringida"]):
            m.Add(t[i] <= fin_centro)                                        # ventana centro
    for k in K:
        for i in N:
            m.Add(sum(x[i, j, k] for j in V if j != i) == y[i, k])          # sale una vez
            m.Add(sum(x[j, i, k] for j in V if j != i) == y[i, k])          # entra una vez
            m.Add(y[i, k] <= w[k])
        m.Add(sum(x["BASE", j, k] for j in N) == w[k])                      # sale de la base
        m.Add(sum(x[j, "BASE", k] for j in N) == w[k])                      # vuelve a la base
        m.Add(sum(demandas[i] * y[i, k] for i in N) <= Q * w[k])            # capacidad
        m.Add(E[k] >= S[k])
        for j in N:
            m.Add(t[j] >= S[k] + tau["BASE", j] - M * (1 - x["BASE", j, k]))  # tiempos (y anti-subciclos)
            m.Add(E[k] >= t[j] + s[j] + tau[j, "BASE"] + U - M * (1 - x[j, "BASE", k]))
            for i in N:
                if i != j:
                    m.Add(t[j] >= t[i] + s[i] + tau[i, j] - M * (1 - x[i, j, k]))
        if k < last:
            m.Add(S[k + 1] >= E[k])                                          # viajes encadenados
            m.Add(w[k + 1] <= w[k])                                          # rompe simetrías
    m.SetTimeLimit(int(limite_s * 1000))
    status = m.Solve()
    nombres = {pywraplp.Solver.OPTIMAL: "Optimal", pywraplp.Solver.FEASIBLE: "Feasible (límite de tiempo)",
               pywraplp.Solver.INFEASIBLE: "Infeasible"}
    km = sum(d[i, j] * x[i, j, k].solution_value() for (i, j) in d for k in K)
    return {
        "estado": nombres.get(status, str(status)),
        "objetivo": m.Objective().Value(),
        "cota": m.Objective().BestBound(),
        "km": km,
        "fin_min": E[last].solution_value(),
        "viajes": int(round(sum(w[k].solution_value() for k in K))),
        "recogidos": [i for i in N if z[i].solution_value() < 0.5],
    }
