"""Carga de datos y parámetros. Los ficheros de data/raw nunca se modifican."""
from __future__ import annotations

from functools import lru_cache
from pathlib import Path

import pandas as pd
import yaml

ROOT = Path(__file__).resolve().parents[2]
RAW = ROOT / "data" / "raw"
OUTPUTS = ROOT / "outputs"
CONFIG = ROOT / "config" / "params.yaml"


@lru_cache
def params() -> dict:
    with open(CONFIG, encoding="utf-8") as f:
        return yaml.safe_load(f)


def contenedores() -> pd.DataFrame:
    df = pd.read_csv(RAW / "contenedores.csv", encoding="utf-8", parse_dates=["fecha_alta"])
    df["zona_restringida"] = df["zona_restringida"].eq("si")
    return df


def historico() -> pd.DataFrame:
    df = pd.read_csv(RAW / "historico_recogidas.csv", encoding="utf-8", parse_dates=["fecha"])
    return df.sort_values(["id", "fecha"]).reset_index(drop=True)


def lecturas() -> pd.DataFrame:
    df = pd.read_csv(RAW / "lecturas_sensores.csv", parse_dates=["fecha_hora"])
    df["fecha"] = df["fecha_hora"].dt.normalize()
    return df


def distancias() -> pd.DataFrame:
    return pd.read_csv(RAW / "matriz_distancias.csv", index_col=0)
