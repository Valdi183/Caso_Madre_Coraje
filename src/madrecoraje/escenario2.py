"""Escenario 2 — Sin sensores: modelo de llenado estimado con el histórico de recogidas.

Modelo
------
Lo depositado en el contenedor i durante el día d es

    λ_i(d) = a_i · exp( s_{r, q(d)} + e_{g, q(d)} + β_r · años(d) )

- a_i     ritmo base del contenedor (kg/día). Jerárquico: log a_i ~ N(μ_{r,ubicación}, τ²_r).
          Así los contenedores con poca historia (o ninguna) se apoyan en los de su
          mismo tipo de ubicación (shrinkage / empirical Bayes).
- s_{r,q} estacionalidad del residuo r por quincena q (24 por año), suavizada.
- e_{g,q} desviación estacional de grupos especiales: colegio (vacaciones escolares)
          y hostelería (bares y mercados: Navidad, Semana Santa, Feria).
- β_r     tendencia anual (crecimiento año a año).

Lo acumulado entre dos visitas es A_v = Σ_{d ∈ [visita anterior, visita)} λ_i(d) y se
observa con ruido lognormal: log A_v ~ N(log E_v, σ_r²). Tipos de observación:

- Peso registrado y no desbordado  → densidad normal de log kg.
- Desbordado (dato CENSURADO)       → P(A_v ≥ capacidad)        (Tobit).
- Sin peso (4 %)                    → P(lo ≤ A_v ≤ hi) según el estado observado
                                      (casi vacío <25 %, medio 25-75 %, lleno ≥75 %).

Se estima por máxima verosimilitud penalizada (L-BFGS con gradiente analítico).
La incertidumbre de la predicción combina σ_r (variabilidad del proceso) y el error
de estimación de a_i (mayor cuanto menos historia tiene el contenedor).

El efecto fin de semana no es identificable con el histórico (todos los intervalos
cubren semanas completas): se asume reparto uniforme dentro de la semana.

Uso:  python -m madrecoraje.escenario2
"""
from __future__ import annotations

from dataclasses import dataclass

import numpy as np
import pandas as pd
from scipy.optimize import minimize
from scipy.stats import norm

from . import data_io

INICIO = pd.Timestamp("2024-11-01")
FIN = pd.Timestamp("2026-12-31")
FECHA_CORTE_VALIDACION = pd.Timestamp("2026-08-31")
TIPOS = ["TEX", "ACE"]
GRUPOS = {"colegio": "colegio", "zona de bares": "hosteleria", "mercado": "hosteleria"}
DEV = ["colegio", "hosteleria"]
NQ = 24
LAMBDA_SUAVE = 20.0     # penalización de suavidad estacional
LAMBDA_DEV = 2.0        # ridge de las desviaciones de grupo
LAMBDA_CERO = 100.0     # la estacionalidad media es 0 (identificabilidad)

DIAS = pd.date_range(INICIO, FIN, freq="D")
Q_DIA = ((DIAS.month - 1) * 2 + (DIAS.day > 15)).to_numpy()
ANIOS_DIA = ((DIAS - INICIO).days / 365.25).to_numpy()
BIN = np.zeros((len(DIAS), NQ))
BIN[np.arange(len(DIAS)), Q_DIA] = 1.0


def _phi_logsf(z):
    """φ(z)/S(z) (inverse Mills) estable."""
    return np.exp(norm.logpdf(z) - norm.logsf(z))


@dataclass
class Modelo:
    ids: list
    tipo: np.ndarray          # 0 TEX, 1 ACE por contenedor
    grupo: np.ndarray         # -1 ninguno, 0 colegio, 1 hostelería
    ubic: np.ndarray          # índice de (tipo, ubicación)
    ubic_nombres: list
    cap: np.ndarray
    loga: np.ndarray
    mu: np.ndarray
    s: np.ndarray             # 2 x 24
    e: np.ndarray             # 2 x 24
    beta: np.ndarray          # 2
    sigma: np.ndarray         # 2
    tau: np.ndarray           # 2
    se_loga: np.ndarray       # error de estimación de log a_i

    def factor_diario(self, k: int) -> np.ndarray:
        """exp(estacionalidad + tendencia) por día para el contenedor k."""
        r, g = self.tipo[k], self.grupo[k]
        lf = self.s[r][Q_DIA] + self.beta[r] * ANIOS_DIA
        if g >= 0:
            lf = lf + self.e[g][Q_DIA]
        return np.exp(lf)

    def acumulado(self, k: int, desde: pd.Timestamp, hasta: pd.Timestamp) -> float:
        """E[log-media] de lo depositado entre dos instantes (días fraccionarios)."""
        f = self.factor_diario(k)
        cum = np.r_[0.0, np.cumsum(f)]
        def F(t):
            x = (t - INICIO) / pd.Timedelta(days=1)
            i = int(np.floor(x))
            return cum[i] + (x - i) * f[min(i, len(f) - 1)]
        return np.exp(self.loga[k]) * (F(hasta) - F(desde))

    def sigma_pred(self, k: int) -> float:
        return float(np.hypot(self.sigma[self.tipo[k]], self.se_loga[k]))

    def tabla_parametros(self) -> pd.DataFrame:
        return pd.DataFrame({"id": self.ids, "tipo": np.array(TIPOS)[self.tipo],
                             "ubicacion": [self.ubic_nombres[u] for u in self.ubic],
                             "ritmo_base_kg_dia": np.exp(self.loga).round(2),
                             "se_log_ritmo": self.se_loga.round(3)})


# --------------------------------------------------------------------------- datos

def preparar(h: pd.DataFrame, cont: pd.DataFrame, params: dict) -> tuple[pd.DataFrame, pd.DataFrame]:
    cont = cont[cont.tipo != "BASE"].reset_index(drop=True).copy()
    cont["k"] = np.arange(len(cont))
    cont["r"] = cont["tipo"].map({t: i for i, t in enumerate(TIPOS)})
    cont["g"] = cont["ubicacion"].map(lambda u: DEV.index(GRUPOS[u]) if u in GRUPOS else -1)
    cont["ubic_key"] = cont["tipo"] + "|" + cont["ubicacion"]
    est = params["estados"]
    h = h.merge(cont[["id", "k", "r", "fecha_alta", "capacidad_kg"]], on="id")
    h["prev"] = h.groupby("id")["fecha"].shift(1)
    h["prev"] = h["prev"].fillna(h["fecha_alta"].where(h["fecha_alta"] > INICIO, INICIO))
    h["obs"] = np.select(
        [h["estado_observado"].eq("desbordado"), h["kg_recogidos"].notna()], ["C", "U"], "I")
    lo = h["estado_observado"].map({"casi vacío": 0.0, "medio": est["casi_vacio_max"],
                                    "lleno": est["medio_max"]}).fillna(1.0)
    hi = h["estado_observado"].map({"casi vacío": est["casi_vacio_max"],
                                    "medio": est["medio_max"], "lleno": 1.0}).fillna(np.inf)
    h["lo"], h["hi"] = lo * h["capacidad_kg"], hi * h["capacidad_kg"]
    return h.reset_index(drop=True), cont


def _matriz_visitas(h: pd.DataFrame) -> np.ndarray:
    V = np.zeros((len(h), len(DIAS)))
    a = ((h["prev"] - INICIO).dt.days).to_numpy()
    b = ((h["fecha"] - INICIO).dt.days).to_numpy()
    for v in range(len(h)):
        V[v, a[v]:b[v]] = 1.0
    return V


# --------------------------------------------------------------------------- ajuste

class _Problema:
    def __init__(self, h, cont, tau):
        self.h, self.cont, self.tau = h, cont, np.asarray(tau, float)
        self.V = _matriz_visitas(h)
        self.kv = h["k"].to_numpy()
        self.rv = h["r"].to_numpy()
        self.gv = cont["g"].to_numpy()[self.kv]
        self.obs = h["obs"].to_numpy()
        self.logkg = np.log(np.clip(h["kg_recogidos"].to_numpy(), 0.5, None))
        self.logcap = np.log(h["capacidad_kg"].to_numpy())
        self.loglo = np.log(np.clip(h["lo"].to_numpy(), 1e-9, None))
        self.loghi = np.log(h["hi"].to_numpy())
        self.ubic_codes, self.ubic_names = pd.factorize(cont["ubic_key"])
        self.nk, self.nu = len(cont), len(self.ubic_names)
        self.rk = cont["r"].to_numpy()
        n = self.nk
        self.sl = {"loga": slice(0, n), "mu": slice(n, n + self.nu),
                   "s": slice(n + self.nu, n + self.nu + 2 * NQ),
                   "e": slice(n + self.nu + 2 * NQ, n + self.nu + 4 * NQ),
                   "beta": slice(n + self.nu + 4 * NQ, n + self.nu + 4 * NQ + 2),
                   "logsig": slice(n + self.nu + 4 * NQ + 2, n + self.nu + 4 * NQ + 4)}
        self.dim = n + self.nu + 4 * NQ + 4

    def unpack(self, th):
        g = {k: th[v] for k, v in self.sl.items()}
        g["s"] = g["s"].reshape(2, NQ)
        g["e"] = g["e"].reshape(2, NQ)
        return g

    def __call__(self, th):
        P = self.unpack(th)
        # factores diarios por (tipo, grupo) de cada visita
        lf = P["s"][self.rv][:, Q_DIA] + P["beta"][self.rv][:, None] * ANIOS_DIA[None, :]
        has_g = self.gv >= 0
        lf[has_g] += P["e"][self.gv[has_g]][:, Q_DIA]
        Wraw = self.V * np.exp(lf)
        X = Wraw.sum(1)
        W = Wraw / X[:, None]
        m = P["loga"][self.kv] + np.log(X)
        sig = np.exp(P["logsig"])[self.rv]

        ll = np.zeros(len(m)); dm = np.zeros(len(m)); ds = np.zeros(len(m))
        U = self.obs == "U"
        z = (self.logkg[U] - m[U]) / sig[U]
        ll[U] = -np.log(sig[U]) - 0.5 * z ** 2
        dm[U] = z / sig[U]
        ds[U] = (-1 + z ** 2)               # d/dlogσ
        C = self.obs == "C"
        zc = (self.logcap[C] - m[C]) / sig[C]
        ll[C] = norm.logsf(zc)
        mills = _phi_logsf(zc)
        dm[C] = mills / sig[C]
        ds[C] = mills * zc
        I = self.obs == "I"
        zl = (self.loglo[I] - m[I]) / sig[I]
        zh = (self.loghi[I] - m[I]) / sig[I]
        Pr = np.clip(norm.cdf(zh) - norm.cdf(zl), 1e-300, None)
        ll[I] = np.log(Pr)
        pl, ph = norm.pdf(zl), norm.pdf(zh)
        zl_f = np.where(np.isfinite(zl), zl, 0.0); zh_f = np.where(np.isfinite(zh), zh, 0.0)
        dm[I] = -(ph - pl) / (sig[I] * Pr)
        ds[I] = -(ph * zh_f - pl * zl_f) / Pr

        f = -ll.sum()
        G = {k: np.zeros_like(v) for k, v in P.items()}
        G["loga"] = -np.bincount(self.kv, dm, self.nk)
        WB = W @ BIN
        WY = W @ ANIOS_DIA
        for r in range(2):
            sel = self.rv == r
            G["s"][r] = -(dm[sel] @ WB[sel])
            G["beta"][r] = -(dm[sel] @ WY[sel])
            G["logsig"][r] = -ds[sel].sum()
        for g in range(2):
            sel = self.gv == g
            G["e"][g] = -(dm[sel] @ WB[sel])

        # penalizaciones: jerarquía, suavidad, identificabilidad
        tau = self.tau[self.rk]
        res = P["loga"] - P["mu"][self.ubic_codes]
        f += 0.5 * np.sum(res ** 2 / tau ** 2)
        G["loga"] += res / tau ** 2
        G["mu"] -= np.bincount(self.ubic_codes, res / tau ** 2, self.nu)
        for name, lam_r in (("s", 0.0), ("e", LAMBDA_DEV)):
            x = P[name]
            dif = x - np.roll(x, 1, axis=1)
            f += LAMBDA_SUAVE * np.sum(dif ** 2) + lam_r * np.sum(x ** 2)
            G[name] += 2 * LAMBDA_SUAVE * (dif - np.roll(dif, -1, axis=1)) + 2 * lam_r * x
            tot = x.sum(1)
            f += LAMBDA_CERO * np.sum(tot ** 2)
            G[name] += 2 * LAMBDA_CERO * tot[:, None]
        grad = np.concatenate([G[k].ravel() for k in ["loga", "mu", "s", "e", "beta", "logsig"]])
        self._last = dict(m=m, sig=sig)
        return f, grad


def ajustar(h: pd.DataFrame, cont: pd.DataFrame, params: dict, verbose: bool = False) -> Modelo:
    """Ajuste en dos etapas: τ amplio → τ empírico (varianza entre contenedores) → reajuste."""
    hp, cp = preparar(h, cont, params)
    th = None
    tau = np.array([1.0, 1.0])
    for etapa in range(2):
        pb = _Problema(hp, cp, tau)
        if th is None:
            th = np.zeros(pb.dim)
            tmp = hp.assign(kgf=hp["kg_recogidos"].fillna(hp["capacidad_kg"]),
                            dias=(hp["fecha"] - hp["prev"]).dt.days).groupby("k")[["kgf", "dias"]].sum()
            base = np.log(tmp["kgf"] / tmp["dias"].clip(lower=1))
            th[pb.sl["loga"]] = base.reindex(range(pb.nk)).fillna(base.median()).to_numpy()
            th[pb.sl["logsig"]] = np.log(0.3)
        sol = minimize(pb, th, jac=True, method="L-BFGS-B", options={"maxiter": 3000, "maxfun": 6000})
        th = sol.x
        P = pb.unpack(th)
        n_vis = np.bincount(pb.kv, minlength=pb.nk)
        res = P["loga"] - P["mu"][pb.ubic_codes]
        tau = np.array([max(np.std(res[(pb.rk == r) & (n_vis >= 5)]), 0.05) for r in range(2)])
        if verbose:
            print(f"etapa {etapa}: f={sol.fun:.1f} it={sol.nit} {sol.message} τ={tau.round(3)}")

    P = pb.unpack(th)
    sig = np.exp(P["logsig"])
    # error de estimación de log a_i (aprox. de Laplace con información efectiva)
    w_obs = pd.Series(np.where(hp["obs"] == "U", 1.0, 0.5)).groupby(pb.kv).sum().reindex(range(pb.nk)).fillna(0)
    prec = w_obs.to_numpy() / sig[pb.rk] ** 2 + 1 / pb.tau[pb.rk] ** 2
    return Modelo(ids=cp["id"].tolist(), tipo=pb.rk, grupo=cp["g"].to_numpy(), ubic=pb.ubic_codes,
                  ubic_nombres=list(pb.ubic_names), cap=cp["capacidad_kg"].to_numpy(),
                  loga=P["loga"], mu=P["mu"], s=P["s"], e=P["e"], beta=P["beta"], sigma=sig,
                  tau=pb.tau, se_loga=1 / np.sqrt(prec))


# --------------------------------------------------------------------------- predicción

def predecir_visitas(mod: Modelo, visitas: pd.DataFrame) -> pd.DataFrame:
    """Para cada visita (id, prev, fecha) predice kg esperados y P(desborde)."""
    idx = {c: k for k, c in enumerate(mod.ids)}
    out = []
    for v in visitas.itertuples():
        k = idx[v.id]
        mu = np.log(mod.acumulado(k, v.prev, v.fecha))
        out.append(_resumen_lognormal(mu, mod.sigma_pred(k), mod.cap[k]))
    return pd.concat([visitas.reset_index(drop=True), pd.DataFrame(out)], axis=1)


def _resumen_lognormal(mu: float, sd: float, cap: float) -> dict:
    lc = np.log(cap)
    p_over = float(norm.sf((lc - mu) / sd))
    e_trunc = np.exp(mu + sd ** 2 / 2) * norm.cdf((lc - mu - sd ** 2) / sd)
    return {"kg_pred": float(e_trunc + cap * p_over), "kg_mediana": float(np.exp(mu)),
            "p_desborde": p_over, "mu_log": mu, "sd_log": sd}


# --------------------------------------------------------------------------- validación

def validar(params: dict | None = None, alfas=tuple(np.round(np.arange(0.05, 0.71, 0.05), 2))) -> dict:
    """Entrena hasta el 31-08-2026 y predice todas las recogidas posteriores."""
    params = params or data_io.params()
    h, cont = data_io.historico(), data_io.contenedores()
    train = h[h["fecha"] <= FECHA_CORTE_VALIDACION]
    mod = ajustar(train, cont, params)
    hp, _ = preparar(h, cont, params)
    val = hp[hp["fecha"] > FECHA_CORTE_VALIDACION][
        ["fecha", "prev", "id", "tipo", "kg_recogidos", "estado_observado", "capacidad_kg"]]
    pred = predecir_visitas(mod, val)
    pred["desbordado"] = pred["estado_observado"].eq("desbordado")

    # Referencia ingenua: ritmo medio del contenedor en entrenamiento (sin estacionalidad ni censura)
    tp, _ = preparar(train, cont, params)
    tp["dias"] = (tp["fecha"] - tp["prev"]).dt.days
    tp["dias_con_peso"] = tp["dias"].where(tp["kg_recogidos"].notna(), 0)
    por_id = tp.groupby("id")[["kg_recogidos", "dias_con_peso"]].sum()
    por_tipo = tp.groupby("tipo")[["kg_recogidos", "dias_con_peso"]].sum()
    ritmo_naif = pred["id"].map(por_id["kg_recogidos"] / por_id["dias_con_peso"]).fillna(
        pred["tipo"].map(por_tipo["kg_recogidos"] / por_tipo["dias_con_peso"]))
    pred["kg_naif"] = np.minimum(ritmo_naif * (pred["fecha"] - pred["prev"]).dt.days, pred["capacidad_kg"])

    filas_err, filas_alfa = [], []
    for tipo, d in pred.groupby("tipo"):
        conpeso = d[d["kg_recogidos"].notna()]
        nc = conpeso[~conpeso["desbordado"]]
        filas_err.append({
            "tipo": tipo, "visitas_validacion": len(d), "con_peso": len(conpeso),
            "MAE_kg": (conpeso["kg_pred"] - conpeso["kg_recogidos"]).abs().mean(),
            "MAE_kg_no_censurados": (nc["kg_pred"] - nc["kg_recogidos"]).abs().mean(),
            "sesgo_kg": (conpeso["kg_pred"] - conpeso["kg_recogidos"]).mean(),
            "MAE_kg_ingenuo": (conpeso["kg_naif"] - conpeso["kg_recogidos"]).abs().mean(),
            "desbordes_reales": int(d["desbordado"].sum()),
            "P_media_en_desbordes": d.loc[d["desbordado"], "p_desborde"].mean(),
            "P_media_en_no_desbordes": d.loc[~d["desbordado"], "p_desborde"].mean(),
            "desbordes_esperados_modelo": d["p_desborde"].sum(),
        })
        for a in alfas:
            alarma = d["p_desborde"] >= a
            fn, fp = int((~alarma & d["desbordado"]).sum()), int((alarma & ~d["desbordado"]).sum())
            r = params["residuos"][tipo]
            filas_alfa.append({"tipo": tipo, "alfa": a,
                               "anticipados": int((alarma & d["desbordado"]).sum()),
                               "no_anticipados": fn, "falsas_alarmas": fp,
                               "desbordes_reales": int(d["desbordado"].sum()),
                               # coste de decidir con este umbral: desborde no anticipado = C,
                               # falsa alarma = una visita marginal innecesaria
                               "coste_decision": fn * r["coste_desborde"] + fp * r["coste_marginal_visita"]})
    calib = pred.assign(bin=pd.cut(pred["p_desborde"], [0, .05, .2, .4, .6, .8, .95, 1.0], include_lowest=True)) \
        .groupby(["tipo", "bin"], observed=True).agg(n=("id", "size"), p_media=("p_desborde", "mean"),
                                                     frec_real=("desbordado", "mean")).reset_index()
    return {"modelo": mod, "pred": pred, "errores": pd.DataFrame(filas_err),
            "alfas": pd.DataFrame(filas_alfa), "calibracion": calib}


# --------------------------------------------------------------------------- planificación 23-nov

def estado_dia(mod: Modelo, fecha: str | pd.Timestamp | None = None, alfa: dict | None = None,
               params: dict | None = None) -> pd.DataFrame:
    """Tabla compatible con escenario1.planificar: nivel estimado, P(desborde) y decisión."""
    params = params or data_io.params()
    fecha = pd.Timestamp(fecha or params["fecha_planificacion"])
    alfa = alfa or params["seleccion"]["alfa_escenario2"]
    h = data_io.historico()
    h = h[h["fecha"] < fecha]
    cont = data_io.contenedores().query("tipo != 'BASE'").set_index("id")
    ultima = h.groupby("id")["fecha"].max()
    t_lect = fecha + pd.Timedelta(hours=6)
    filas = []
    for k, cid in enumerate(mod.ids):
        c = cont.loc[cid]
        tipo, cap = c["tipo"], c["capacidad_kg"]
        desde = ultima.get(cid, max(c["fecha_alta"], INICIO)) + pd.Timedelta(hours=12)
        sig = pd.Timestamp(params["residuos"][tipo]["siguiente_oportunidad"]) + pd.Timedelta(hours=15)
        sd = mod.sigma_pred(k)
        ahora = _resumen_lognormal(np.log(mod.acumulado(k, desde, t_lect)), sd, cap)
        hoy = _resumen_lognormal(np.log(mod.acumulado(k, desde, t_lect + pd.Timedelta(hours=5))), sd, cap)
        prox = _resumen_lognormal(np.log(mod.acumulado(k, desde, sig)), sd, cap)
        filas.append({
            "id": cid, "tipo": tipo, "barrio": c["barrio"], "ubicacion": c["ubicacion"],
            "lat": c["lat"], "lon": c["lon"], "zona_restringida": c["zona_restringida"],
            "ultima_recogida": desde.normalize().date(),
            "nivel_pct": round(100 * ahora["kg_pred"] / cap, 1),
            "nivel_mediana_pct": round(100 * min(ahora["kg_mediana"], cap) / cap, 1),
            "p_lleno_ya": round(ahora["p_desborde"], 4),
            "nivel_proyectado_pct": round(100 * prox["kg_mediana"] / cap, 1),
            "sigma_log": round(sd, 3),
            "p_desborde": round(prox["p_desborde"], 4),
            "kg_esperados": round(hoy["kg_pred"], 1),
        })
    df = pd.DataFrame(filas)
    a = df["tipo"].map(alfa)
    df["decision"] = np.where(df["p_desborde"] >= a, "obligatorio",
                              np.where(df["p_desborde"] >= 0.001, "opcional", "no"))
    return df


def comparar_con_sensores(estado: pd.DataFrame, fecha: str) -> pd.DataFrame:
    """Error del nivel estimado el día de planificación frente a la lectura real del sensor."""
    lec = data_io.lecturas()
    lec = lec[lec["fecha"] == pd.Timestamp(fecha)][["id", "nivel_pct"]].rename(columns={"nivel_pct": "nivel_sensor"})
    d = estado.merge(lec, on="id", how="left")
    cap = d["tipo"].map({t: v["capacidad_contenedor_kg"] for t, v in data_io.params()["residuos"].items()})
    d["error_pp"] = d["nivel_pct"] - d["nivel_sensor"]
    d["error_kg"] = d["error_pp"] / 100 * cap
    return d


def figuras(mod: Modelo, v: dict, out) -> None:
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    q = np.arange(NQ) / 2 + 1
    fig, axes = plt.subplots(1, 2, figsize=(12, 3.8), sharey=True)
    for ax, r, extra in ((axes[0], 0, [("colegio", 0)]), (axes[1], 1, [("colegio", 0), ("hostelería", 1)])):
        ax.step(q, np.exp(mod.s[r]), where="post", lw=2, label=f"{TIPOS[r]} general")
        for nom, g in extra:
            ax.step(q, np.exp(mod.s[r] + mod.e[g]), where="post", ls="--", label=nom)
        ax.axhline(1, color="grey", lw=0.8)
        ax.set_xticks(range(1, 13))
        ax.set_xlabel("mes")
        ax.set_title(f"{TIPOS[r]}: factor estacional estimado (por quincena)")
        ax.legend()
    axes[0].set_ylabel("× ritmo medio")
    fig.tight_layout()
    fig.savefig(out / "estacionalidad_estimada.png", dpi=130)

    fig, axes = plt.subplots(1, 2, figsize=(11, 3.8))
    for ax, (tipo, d) in zip(axes, v["alfas"].groupby("tipo")):
        ax.plot(d["alfa"], d["coste_decision"], marker="o")
        best = d.loc[d["coste_decision"].idxmin()]
        ax.axvline(best["alfa"], color="k", ls="--", lw=1)
        ax.set_title(f"{tipo}: coste de decisión en validación (α* = {best['alfa']:.2f})")
        ax.set_xlabel("α (riesgo máximo aceptado)")
        ax.set_ylabel("€ (desbordes no anticipados + falsas alarmas)")
    fig.tight_layout()
    fig.savefig(out / "eleccion_alfa.png", dpi=130)


def main() -> None:
    from . import escenario1

    out = data_io.OUTPUTS / "escenario2"
    out.mkdir(parents=True, exist_ok=True)
    params = data_io.params()
    pd.set_option("display.width", 200)

    print("== Validación (entrenamiento hasta 31-08-2026) ==")
    v = validar(params)
    v["errores"].round(3).to_csv(out / "validacion_errores.csv", index=False)
    v["alfas"].to_csv(out / "validacion_umbral.csv", index=False)
    v["calibracion"].round(3).to_csv(out / "validacion_calibracion.csv", index=False)
    v["pred"].to_csv(out / "validacion_predicciones.csv", index=False)
    print(v["errores"].round(3).T.to_string())
    print(v["alfas"].to_string(index=False))
    mejor = v["alfas"].loc[v["alfas"].groupby("tipo")["coste_decision"].idxmin()]
    print("α de mínimo coste en validación:", dict(zip(mejor["tipo"], mejor["alfa"])),
          "| α configurado:", params["seleccion"]["alfa_escenario2"])
    print(v["calibracion"].round(3).to_string(index=False))

    print("\n== Modelo final (todo el histórico) y ruta del 23-nov ==")
    mod = ajustar(data_io.historico(), data_io.contenedores(), params, verbose=True)
    mod.tabla_parametros().to_csv(out / "parametros_contenedores.csv", index=False)
    pd.DataFrame({"quincena": range(NQ), "TEX": np.exp(mod.s[0]), "ACE": np.exp(mod.s[1]),
                  "colegio": np.exp(mod.e[0]), "hosteleria": np.exp(mod.e[1])}).round(3) \
        .to_csv(out / "estacionalidad.csv", index=False)
    figuras(mod, v, out)
    print("tendencia anual:", dict(zip(TIPOS, (np.exp(mod.beta) - 1).round(3))), "σ:", mod.sigma.round(3))

    estado = estado_dia(mod, params=params)
    cmp = comparar_con_sensores(estado, params["fecha_planificacion"])
    cmp.to_csv(out / "comparacion_sensores_23nov.csv", index=False)
    print(cmp.groupby("tipo")[["error_pp", "error_kg"]].agg(lambda s: s.abs().mean()).round(2)
          .rename(columns=lambda c: "MAE_" + c).to_string())

    cont = data_io.contenedores()
    filas = []
    for tipo in TIPOS:
        sol, est = escenario1.planificar(estado, tipo, params=params)
        est.to_csv(out / f"estado_{tipo}.csv", index=False)
        sol.hoja_ruta(cont).to_csv(out / f"hoja_ruta_{tipo}.csv", index=False)
        c_des = params["residuos"][tipo]["coste_desborde"]
        filas.append({**sol.resumen(), "desbordes_esperados": round(est["desborde_esperado"].sum(), 2),
                      "coste_desbordes_esperado": round(est["desborde_esperado"].sum() * c_des, 2),
                      "obligatorios": int((est.decision == "obligatorio").sum())})
        print(f"\n=== {tipo} ===")
        print(sol.hoja_ruta(cont).to_string(index=False))
        print("Aplazados (obligatorios que no caben):", sol.aplazados or "ninguno")
    res = pd.DataFrame(filas)
    res.to_csv(out / "resumen.csv", index=False)
    print("\n", res.T.to_string())


if __name__ == "__main__":
    main()
