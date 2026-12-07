"""Rutas de un vehículo con varios viajes (multi-trip CVRP con ventanas y premios).

Modelo
------
Un único vehículo sale de la base a las 08:00 y puede hacer varios viajes;
al final de cada uno descarga en la base. Se modela con K "vehículos virtuales"
(uno por viaje) que comparten un reloj: el viaje k+1 no puede empezar antes de
que termine (descargado) el viaje k. Los viajes vacíos duran 0.

- Capacidad: la carga de cada viaje <= carga útil.
- Jornada: el fin del último viaje (con descarga) <= 15:00.
- Zona centro: el vaciado en contenedores restringidos ocurre en [08:00, 11:00].
- Prioridad: cada contenedor opcional tiene una penalización (€) si se omite;
  el solver omite un contenedor sólo si recogerlo cuesta más que su penalización
  o si no cabe. Los obligatorios llevan una penalización enorme (más la urgencia),
  así que sólo se aplazan si no caben, y entonces primero los menos urgentes.

Objetivo: min  Σ coste_km·d_ij·x_ij  +  coste_conductor·(tiempo en ruta)  +  Σ penalización·(1-y_i)
"""
from __future__ import annotations

from dataclasses import dataclass, field

import pandas as pd
from ortools.constraint_solver import pywrapcp, routing_enums_pb2

from . import data_io

BIG_PENALTY_EUR = 10_000.0
MILLI = 1000  # costes en milésimas de euro


@dataclass
class Parada:
    id: str
    llegada_min: float   # minutos desde las 08:00 (inicio del vaciado)
    kg: float
    carga_acum: float
    km_desde_anterior: float


@dataclass
class Viaje:
    numero: int
    paradas: list[Parada]
    salida_min: float
    regreso_min: float   # llegada a la base (antes de descargar)
    fin_min: float       # tras la descarga
    km: float
    kg: float


@dataclass
class Solucion:
    tipo: str
    viajes: list[Viaje]
    aplazados: list[str]          # obligatorios que no caben (regla de prioridad)
    km: float
    kg: float
    fin_min: float
    coste_km: float
    coste_conductor: float
    factible: bool = True
    omitidos: list[str] = field(default_factory=list)  # opcionales que no compensa recoger
    info: dict = field(default_factory=dict)

    @property
    def coste_total(self) -> float:
        return self.coste_km + self.coste_conductor

    @property
    def n_contenedores(self) -> int:
        return sum(len(v.paradas) for v in self.viajes)

    def hora_fin(self) -> str:
        return minutos_a_hora(self.fin_min)

    def resumen(self) -> dict:
        return {
            "tipo": self.tipo,
            "contenedores": self.n_contenedores,
            "viajes": len(self.viajes),
            "kg": round(self.kg, 1),
            "km": round(self.km, 2),
            "hora_fin": self.hora_fin(),
            "coste_km": round(self.coste_km, 2),
            "coste_conductor": round(self.coste_conductor, 2),
            "coste_total": round(self.coste_total, 2),
            "aplazados": len(self.aplazados),
        }

    def hoja_ruta(self, contenedores: pd.DataFrame | None = None) -> pd.DataFrame:
        filas, orden = [], 0
        for v in self.viajes:
            for p in v.paradas:
                orden += 1
                filas.append({"orden": orden, "viaje": v.numero, "id": p.id,
                              "hora_llegada": minutos_a_hora(p.llegada_min),
                              "kg_esperados": round(p.kg, 1), "carga_acumulada": round(p.carga_acum, 1)})
            filas.append({"orden": None, "viaje": v.numero, "id": "BASE (descarga)",
                          "hora_llegada": minutos_a_hora(v.regreso_min), "kg_esperados": None,
                          "carga_acumulada": round(v.kg, 1)})
        df = pd.DataFrame(filas)
        if contenedores is not None and not df.empty:
            df = df.merge(contenedores[["id", "barrio"]], on="id", how="left")
            df = df[["orden", "viaje", "id", "barrio", "hora_llegada", "kg_esperados", "carga_acumulada"]]
        return df


def minutos_a_hora(m: float, inicio: str = "08:00") -> str:
    h0, m0 = map(int, inicio.split(":"))
    total = int(round(h0 * 60 + m0 + m))
    return f"{total // 60:02d}:{total % 60:02d}"


def _hhmm_a_min(s: str) -> int:
    h, m = map(int, s.split(":"))
    return h * 60 + m


def resolver(
    tipo: str,
    demandas: dict[str, float],
    penalizaciones: dict[str, float | None] | None = None,
    dist: pd.DataFrame | None = None,
    cont: pd.DataFrame | None = None,
    params: dict | None = None,
    tiempo_limite_s: float | None = None,
    max_viajes: int | None = None,
    overrides: dict | None = None,
    urgencias: dict[str, float] | None = None,
) -> Solucion:
    """Resuelve la ruta del día.

    demandas: id -> kg esperados a recoger.
    penalizaciones: id -> € por no recogerlo. None (o id ausente) = obligatorio.
    overrides: valores que sustituyen a los del residuo (p.ej. capacidad_vehiculo_kg) para sensibilidad.
    urgencias: id -> P(desborde) de los obligatorios; si no caben todos se aplazan los menos urgentes.
    """
    params = params or data_io.params()
    dist = dist if dist is not None else data_io.distancias()
    cont = cont if cont is not None else data_io.contenedores()
    p = {**params["residuos"][tipo], **(overrides or {})}
    g = params["general"]
    penalizaciones = penalizaciones or {}
    tiempo_limite_s = tiempo_limite_s or params["solver"]["tiempo_limite_s"]
    K = max_viajes or params["solver"]["max_viajes"]

    ids = list(demandas)
    nodos = ["BASE"] + ids
    n = len(nodos)
    D = dist.loc[nodos, nodos].to_numpy()
    vel = g["velocidad_kmh"] / 60.0  # km/min
    serv = [0.0] + [p["tiempo_vaciado_min"]] * len(ids)
    descarga = p["tiempo_descarga_min"]
    horizonte = _hhmm_a_min(g["fin_jornada"]) - _hhmm_a_min(g["inicio_jornada"])
    c0, c1 = (_hhmm_a_min(x) - _hhmm_a_min(g["inicio_jornada"]) for x in g["ventana_centro"])
    restringido = cont.set_index("id")["zona_restringida"].to_dict()
    coste_min = g["coste_conductor_hora"] / 60.0

    # Tiempos en segundos (enteros) para no perder precisión.
    def t_seg(i: int, j: int) -> int:
        if i == 0 and j == 0:
            return 0
        t = serv[i] + D[i, j] / vel + (descarga if j == 0 else 0.0)
        return int(round(t * 60))

    def coste(i: int, j: int) -> int:
        if i == 0 and j == 0:
            return 0
        eur = p["coste_km"] * D[i, j] + coste_min * t_seg(i, j) / 60.0
        return int(round(eur * MILLI))

    manager = pywrapcp.RoutingIndexManager(n, K, 0)
    routing = pywrapcp.RoutingModel(manager)

    cb_coste = routing.RegisterTransitCallback(
        lambda a, b: coste(manager.IndexToNode(a), manager.IndexToNode(b)))
    routing.SetArcCostEvaluatorOfAllVehicles(cb_coste)

    cb_t = routing.RegisterTransitCallback(
        lambda a, b: t_seg(manager.IndexToNode(a), manager.IndexToNode(b)))
    routing.AddDimension(cb_t, horizonte * 60, horizonte * 60, False, "Tiempo")
    tiempo = routing.GetDimensionOrDie("Tiempo")

    dem = [0] + [int(round(demandas[i] * 10)) for i in ids]  # décimas de kg
    cb_q = routing.RegisterUnaryTransitCallback(lambda a: dem[manager.IndexToNode(a)])
    routing.AddDimensionWithVehicleCapacity(cb_q, 0, [int(p["capacidad_vehiculo_kg"] * 10)] * K, True, "Carga")

    tiempo.CumulVar(routing.Start(0)).SetValue(0)
    solver = routing.solver()
    for k in range(K - 1):
        solver.Add(tiempo.CumulVar(routing.Start(k + 1)) >= tiempo.CumulVar(routing.End(k)))
    for k in range(K):
        routing.AddVariableMinimizedByFinalizer(tiempo.CumulVar(routing.End(k)))

    fin_ventana = c1 - (p["tiempo_vaciado_min"] if g.get("centro_servicio_completo_en_ventana", True) else 0)
    for idx, cid in enumerate(ids, start=1):
        if restringido.get(cid, False):
            tiempo.CumulVar(manager.NodeToIndex(idx)).SetRange(c0 * 60, int(fin_ventana * 60))
        pen = penalizaciones.get(cid)
        urg = (urgencias or {}).get(cid)
        pen_eur = pen if pen is not None else BIG_PENALTY_EUR * (1 + (urg if urg is not None else demandas[cid] / 1000))
        routing.AddDisjunction([manager.NodeToIndex(idx)], int(round(pen_eur * MILLI)))

    sp = pywrapcp.DefaultRoutingSearchParameters()
    sp.first_solution_strategy = routing_enums_pb2.FirstSolutionStrategy.PARALLEL_CHEAPEST_INSERTION
    sp.local_search_metaheuristic = routing_enums_pb2.LocalSearchMetaheuristic.GUIDED_LOCAL_SEARCH
    sp.time_limit.FromMilliseconds(int(tiempo_limite_s * 1000))
    sol = routing.SolveWithParameters(sp)
    if sol is None:   # sin primera solución en el tiempo dado: otra estrategia y más tiempo
        sp.first_solution_strategy = routing_enums_pb2.FirstSolutionStrategy.PATH_CHEAPEST_ARC
        sp.time_limit.FromMilliseconds(int(max(5.0, 3 * tiempo_limite_s) * 1000))
        sol = routing.SolveWithParameters(sp)

    if sol is None:
        return Solucion(tipo, [], ids, 0, 0, 0, 0, 0, factible=False)

    viajes, visitados = [], set()
    for k in range(K):
        idx = routing.Start(k)
        idx = sol.Value(routing.NextVar(idx))
        if routing.IsEnd(idx):
            continue
        paradas, carga, km, prev = [], 0.0, 0.0, 0
        salida = sol.Value(tiempo.CumulVar(routing.Start(k))) / 60
        while not routing.IsEnd(idx):
            node = manager.IndexToNode(idx)
            carga += demandas[nodos[node]]
            km += D[prev, node]
            paradas.append(Parada(nodos[node], sol.Value(tiempo.CumulVar(idx)) / 60,
                                  demandas[nodos[node]], carga, D[prev, node]))
            visitados.add(nodos[node])
            prev = node
            idx = sol.Value(routing.NextVar(idx))
        km += D[prev, 0]
        fin = sol.Value(tiempo.CumulVar(idx)) / 60
        viajes.append(Viaje(0, paradas, salida, fin - descarga, fin, km, carga))

    viajes.sort(key=lambda v: v.salida_min)
    # Recompactar el horario: cada viaje sale en cuanto termina la descarga del
    # anterior. Adelantar nunca viola la ventana del centro (empieza a las 08:00).
    reloj = 0.0
    for i, v in enumerate(viajes, start=1):
        v.numero = i
        v.salida_min, prev = reloj, 0
        for par in v.paradas:
            node = nodos.index(par.id)
            reloj += serv[prev] + D[prev, node] / vel
            par.llegada_min = reloj
            prev = node
        reloj += serv[prev] + D[prev, 0] / vel
        v.regreso_min = reloj
        reloj += descarga
        v.fin_min = reloj
    km = float(sum(v.km for v in viajes))
    fin = max((v.fin_min for v in viajes), default=0.0)
    return Solucion(
        tipo=tipo, viajes=viajes,
        aplazados=[i for i in ids if i not in visitados and penalizaciones.get(i) is None],
        omitidos=[i for i in ids if i not in visitados and penalizaciones.get(i) is not None],
        km=km, kg=float(sum(v.kg for v in viajes)), fin_min=fin,
        coste_km=km * p["coste_km"], coste_conductor=fin * coste_min,
        factible=fin <= horizonte + 1e-6,
        info={"objetivo_milli": sol.ObjectiveValue()},
    )
