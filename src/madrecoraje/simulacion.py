"""Simulación anual de políticas de recogida (pregunta 4 y sensibilidad).

"Realidad" simulada
-------------------
Depósito diario del contenedor i el día d:
    D_i(d) = a*_i · estacionalidad(d) · tendencia(d) · perfil_semanal(d) · ε_id
- a*_i = â_i · exp(N(0, se_i)): ritmo verdadero = el estimado por el modelo del
  escenario 2 más su error de estimación (así el escenario 2 no juega con ventaja).
- perfil_semanal: el observado en los sensores (más depósitos el fin de semana).
- ε_id ~ Gamma con media 1 y CV calibrado para reproducir la dispersión del histórico.
Si el contenido supera la capacidad, hay un desborde (se cuenta una vez por ciclo
entre vaciados) y el exceso se pierde.

Políticas (mismos números aleatorios para todas):
- fija:       calendario de sectores actual (textil cada 14 días, aceite cada 28).
- sensores:   cada día de ruta se lee el nivel (±4 pp, 2 % sin lectura) y se decide con
              la regla del escenario 1.
- estimacion: sin sensores; nivel estimado con el modelo del escenario 2 desde la
              última recogida (regla del escenario 2 con su α).
- mixta:      sensores sólo en un subconjunto; el resto por estimación.
Cada día de ruta se resuelve el VRP real (capacidad, viajes, jornada, centro).
"""
from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np
import pandas as pd
from scipy.stats import norm

from . import data_io, escenario1, escenario2, vrp

INICIO_SIM = pd.Timestamp("2026-01-05")   # lunes
SEMANAS = 52
CALENTAMIENTO = 28                        # días previos que no se contabilizan
REF_SECTORES = pd.Timestamp("2024-11-04")
SECTOR_TEX = {(0, 0): "L1", (0, 1): "L2", (2, 0): "X1", (2, 1): "X2", (4, 0): "V1", (4, 1): "V2"}
SECTOR_ACE = ["A", "B", "C", "D"]
HORIZONTE_INTERVALO = {"TEX": 14, "ACE": 28}
SIGMA_SENSOR = 4 / 1.96                   # ±4 pp como intervalo del 95 %
PREMIO_MINIMO = 1.0                       # € (la visita marginal más barata cuesta ≈1,4 €)


@dataclass
class Mundo:
    """Datos comunes a todas las políticas (realidad simulada + modelo estimado)."""
    ids: list
    tipo: np.ndarray            # 'TEX'/'ACE'
    cap: np.ndarray
    sector: np.ndarray
    dias: pd.DatetimeIndex
    media_real: np.ndarray      # dias x contenedores: E[D_i(d)] verdadera
    deposito: np.ndarray        # dias x contenedores: realización
    media_modelo: np.ndarray    # dias x contenedores: lo que cree el modelo del escenario 2 (sin perfil semanal)
    sd_log_modelo: np.ndarray   # contenedores
    cv_diario: dict
    perfil: pd.DataFrame
    ruido_sensor: np.ndarray    # dias x contenedores
    lectura_falta: np.ndarray   # dias x contenedores (bool)


def construir_mundo(semilla: int = 2026, params: dict | None = None, modelo=None) -> Mundo:
    params = params or data_io.params()
    rng = np.random.default_rng(semilla)
    mod = modelo or escenario2.ajustar(data_io.historico(), data_io.contenedores(), params)
    cont = data_io.contenedores().set_index("id").loc[mod.ids]
    dias = pd.date_range(INICIO_SIM - pd.Timedelta(days=CALENTAMIENTO),
                         INICIO_SIM + pd.Timedelta(days=7 * SEMANAS - 1), freq="D")
    i0 = (dias[0] - escenario2.INICIO).days
    perfil = escenario1.perfil_semanal(escenario1.matriz_niveles(data_io.lecturas(), pd.Timestamp("2026-11-23")))

    n, nd = len(mod.ids), len(dias)
    media_modelo = np.zeros((nd, n))
    for k in range(n):
        media_modelo[:, k] = np.exp(mod.loga[k]) * mod.factor_diario(k)[i0:i0 + nd]
    a_real = np.exp(rng.normal(0, mod.se_loga))
    tipos = cont["tipo"].to_numpy()
    dow_dep = dias.dayofweek.to_numpy()
    sem = np.column_stack([perfil[t].to_numpy()[dow_dep] for t in tipos])
    media_real = media_modelo * a_real[None, :] * sem
    # CV diario tal que lo acumulado en un intervalo típico tenga la dispersión σ del modelo
    cv = {t: float(mod.sigma[i] * np.sqrt(HORIZONTE_INTERVALO[t])) for i, t in enumerate(escenario2.TIPOS)}
    cvk = np.array([cv[t] for t in tipos])
    shape = 1 / cvk ** 2
    deposito = rng.gamma(shape[None, :], (media_real / shape[None, :]))
    return Mundo(ids=mod.ids, tipo=tipos, cap=cont["capacidad_kg"].to_numpy(),
                 sector=cont["sector_actual"].to_numpy(), dias=dias, media_real=media_real,
                 deposito=deposito, media_modelo=media_modelo,
                 sd_log_modelo=np.array([mod.sigma_pred(k) for k in range(n)]), cv_diario=cv,
                 perfil=perfil, ruido_sensor=rng.normal(0, SIGMA_SENSOR, (nd, n)),
                 lectura_falta=rng.random((nd, n)) < params["sensores"]["tasa_lecturas_ausentes"])


@dataclass
class Resultado:
    politica: str
    dias: list = field(default_factory=list)       # una fila por día de ruta y residuo
    por_contenedor: pd.DataFrame | None = None

    def resumen(self) -> pd.DataFrame:
        d = pd.DataFrame(self.dias)
        r = d.groupby("tipo").agg(dias_ruta=("fecha", "size"), visitas=("visitas", "sum"),
                                  kg=("kg", "sum"), km=("km", "sum"), horas=("horas", "sum"),
                                  coste_km=("coste_km", "sum"), coste_conductor=("coste_conductor", "sum"),
                                  aplazados=("aplazados", "sum"))
        r["desbordes"] = self.por_contenedor.groupby("tipo")["desbordes"].sum()
        r["pct_visitas_desbordadas"] = 100 * r["desbordes"] / r["visitas"]
        return r


def _siguiente(fecha: pd.Timestamp, tipo: str, params: dict) -> pd.Timestamp:
    dias_ok = params["residuos"][tipo]["dias_recogida"]
    f = fecha + pd.Timedelta(days=1)
    while f.dayofweek not in dias_ok:
        f += pd.Timedelta(days=1)
    return f


def simular(mundo: Mundo, politica: str, params: dict | None = None, sensorizados: set | None = None,
            alfa1: float | None = None, alfa2: dict | None = None, overrides: dict | None = None,
            tiempo_vrp: float = 1.0, verbose: bool = False) -> Resultado:
    """politica ∈ {'fija', 'sensores', 'estimacion', 'mixta'}; overrides = {tipo: {param: valor}}."""
    params = params or data_io.params()
    overrides = overrides or {}
    alfa1 = params["seleccion"]["alfa_escenario1"] if alfa1 is None else alfa1
    alfa2 = alfa2 or params["seleccion"]["alfa_escenario2"]
    if politica == "sensores":
        sensorizados = set(mundo.ids)
    elif politica in ("estimacion", "fija"):
        sensorizados = set()
    con_sensor = np.array([i in sensorizados for i in mundo.ids])
    dist, cont_df = data_io.distancias(), data_io.contenedores()

    n = len(mundo.ids)
    contenido = 0.5 * mundo.media_real[:14].sum(0) * np.where(mundo.tipo == "ACE", 2, 1)  # estado inicial
    contenido = np.minimum(contenido, mundo.cap)
    ult_vaciado = np.zeros(n, int)          # índice de día del último vaciado (para la estimación)
    desbordado = np.zeros(n, bool)          # ya desbordó en el ciclo actual
    n_desb = np.zeros(n); n_vis = np.zeros(n)
    res = Resultado(politica)

    for t, fecha in enumerate(mundo.dias):
        contabiliza = t >= CALENTAMIENTO
        dep = mundo.deposito[t]
        for tipo in ("TEX", "ACE"):
            sel_t = mundo.tipo == tipo
            p = {**params["residuos"][tipo], **overrides.get(tipo, {})}
            if politica == "fija":
                if tipo == "TEX" and fecha.dayofweek in (0, 2, 4):
                    s = SECTOR_TEX[(fecha.dayofweek, ((fecha - REF_SECTORES).days // 7) % 2)]
                elif tipo == "ACE" and fecha.dayofweek == 2:
                    s = SECTOR_ACE[((fecha - REF_SECTORES).days // 7) % 4]
                else:
                    continue
                elegir = np.where(sel_t & (mundo.sector == s))[0]
                pen, urg = {mundo.ids[k]: None for k in elegir}, None
            else:
                if fecha.dayofweek not in p["dias_recogida"]:
                    continue
                prox = _siguiente(fecha, tipo, params)
                dias_h = np.arange(t, min(t + (prox - fecha).days + 1, len(mundo.dias)))
                elegir, pen, urg = [], {}, {}
                for k in np.where(sel_t)[0]:
                    cap = mundo.cap[k]
                    if con_sensor[k]:
                        # nivel medido (con error; si falta la lectura, más incertidumbre)
                        ruido = mundo.ruido_sensor[t, k] * (2.5 if mundo.lectura_falta[t, k] else 1)
                        nivel = np.clip(contenido[k] / cap * 100 + ruido, 0, 100)
                        mu_h = mundo.media_real[dias_h, k]
                        mu_h[-1] *= 0.625               # hasta las 15:00 del día siguiente de ruta
                        mu = nivel + 100 * mu_h.sum() / cap
                        sd = np.hypot(SIGMA_SENSOR * (2.5 if mundo.lectura_falta[t, k] else 1),
                                      100 * mundo.cv_diario[tipo] * np.sqrt((mu_h ** 2).sum()) / cap)
                        pk = 1.0 if nivel >= escenario1.SATURACION else float(norm.sf((100 - mu) / sd))
                        a, c_des = alfa1, p["coste_desborde"]
                    else:
                        acum = mundo.media_modelo[ult_vaciado[k]:t, k].sum() + 0.5 * mundo.media_modelo[t, k]
                        extra = mundo.media_modelo[dias_h, k].sum() - 0.5 * mundo.media_modelo[t, k]
                        mu_log = np.log(max(acum + extra, 1e-6))
                        pk = float(norm.sf((np.log(cap) - mu_log) / mundo.sd_log_modelo[k]))
                        a, c_des = alfa2[tipo], p["coste_desborde"]
                    if pk >= a:
                        elegir.append(k); pen[mundo.ids[k]] = None; urg[mundo.ids[k]] = pk
                    elif pk * c_des >= PREMIO_MINIMO:   # premios menores nunca compensan una visita
                        elegir.append(k); pen[mundo.ids[k]] = pk * c_des
                elegir = np.array(elegir, int)
            if len(elegir) == 0:
                continue
            # kg que hay en realidad al pasar (≈ mitad del depósito del día ya hecho)
            kg_real = {mundo.ids[k]: float(min(mundo.cap[k], contenido[k] + 0.5 * dep[k])) for k in elegir}
            if con_sensor.all() or politica == "fija":
                kg_plan = kg_real
            else:   # sin sensor se planifica con lo esperado, con sensor con lo medido
                kg_plan = {}
                for k in elegir:
                    if con_sensor[k]:
                        kg_plan[mundo.ids[k]] = kg_real[mundo.ids[k]]
                    else:
                        e = mundo.media_modelo[ult_vaciado[k]:t, k].sum() + 0.5 * mundo.media_modelo[t, k]
                        kg_plan[mundo.ids[k]] = float(min(mundo.cap[k], e))
            sol = vrp.resolver(tipo, kg_plan, pen, dist=dist, cont=cont_df, params=params,
                               tiempo_limite_s=tiempo_vrp, overrides=overrides.get(tipo), urgencias=urg)
            visit = [mundo.ids.index(i) for v in sol.viajes for pa in v.paradas for i in [pa.id]]
            for k in visit:
                n_vis[k] += contabiliza
                contenido[k] = -0.5 * dep[k]   # tras sumar el depósito del día queda la segunda mitad
                desbordado[k] = False
                ult_vaciado[k] = t
            if contabiliza:
                res.dias.append({"fecha": fecha, "tipo": tipo, "visitas": len(visit),
                                 "kg": sum(kg_real[mundo.ids[k]] for k in visit), "km": sol.km,
                                 "horas": sol.fin_min / 60, "coste_km": sol.coste_km,
                                 "coste_conductor": sol.coste_conductor, "aplazados": len(sol.aplazados)})
        # depósitos del día y desbordes (uno por ciclo entre vaciados)
        contenido = contenido + dep
        nuevo = (contenido > mundo.cap) & ~desbordado
        if contabiliza:
            n_desb += nuevo
        desbordado |= nuevo
        contenido = np.minimum(contenido, mundo.cap)
        if verbose and t % 60 == 0:
            print(politica, fecha.date())

    res.por_contenedor = pd.DataFrame({"id": mundo.ids, "tipo": mundo.tipo, "visitas": n_vis,
                                       "desbordes": n_desb, "sensor": con_sensor})
    return res


def costes(res: Resultado, params: dict | None = None, n_sensores: int | None = None,
           coste_desborde: dict | None = None, precio_sensor: float | None = None) -> pd.DataFrame:
    """Coste anual por residuo: rutas + desbordes + sensores (amortizados)."""
    params = params or data_io.params()
    s = params["sensores"]
    precio = s["coste_instalacion"] if precio_sensor is None else precio_sensor
    anual_sensor = precio / s["vida_util_anios"] + 12 * s["coste_mensual"]
    r = res.resumen()
    pc = res.por_contenedor
    r["coste_rutas"] = r["coste_km"] + r["coste_conductor"]
    cd = coste_desborde or {t: params["residuos"][t]["coste_desborde"] for t in r.index}
    r["coste_desbordes"] = [r.at[t, "desbordes"] * cd[t] for t in r.index]
    r["sensores"] = pc.groupby("tipo")["sensor"].sum().reindex(r.index).fillna(0)
    if n_sensores is not None:
        r["sensores"] = n_sensores
    r["coste_sensores"] = r["sensores"] * anual_sensor
    r["coste_total"] = r["coste_rutas"] + r["coste_desbordes"] + r["coste_sensores"]
    r["coste_por_kg"] = r["coste_total"] / r["kg"]
    r.insert(0, "politica", res.politica)
    return r
