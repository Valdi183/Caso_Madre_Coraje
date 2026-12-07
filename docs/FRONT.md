# Guía de datos para el front (pregunta 5)

Todo lo que la app tiene que mostrar ya está calculado en `outputs/`. Esta guía dice qué fichero alimenta cada requisito del enunciado. Los ficheros se regeneran con:

```
PYTHONPATH=src python -m madrecoraje.escenario1
PYTHONPATH=src python -m madrecoraje.escenario2
```

## Requisitos del enunciado → fuente de datos

| Requisito | Fichero(s) | Columnas clave |
|---|---|---|
| Mapa de contenedores | `outputs/escenario{1,2}/estado_{TEX,ACE}.csv` | `lat`, `lon`, `id`, `barrio`, `ubicacion`, `zona_restringida` |
| Color según nivel (medido o estimado) | mismos `estado_*.csv` | `nivel_pct` (0–100). En el escenario 1 es la lectura del sensor (`nivel_imputado=True` si faltó y se estimó); en el escenario 2 es la estimación del modelo |
| Rutas dibujadas por viajes | `outputs/escenario{1,2}/hoja_ruta_{TEX,ACE}.csv` | `viaje`, `orden`, `id`. Cada viaje empieza y termina en la `BASE` (coordenadas en `data/raw/contenedores.csv`). Un color por viaje; no hay red viaria, son líneas rectas |
| Selector de escenario | carpeta `escenario1` (sensores) / `escenario2` (sin sensores) | |
| Selector de residuo | sufijo `_TEX` / `_ACE` | |
| Indicadores del día | `outputs/escenario{1,2}/resumen.csv` | `contenedores`, `kg`, `km`, `hora_fin`, `coste_total`, `desbordes_esperados` |
| Desbordes esperados | `resumen.csv` → `desbordes_esperados`; por contenedor: `estado_*.csv` → `desborde_esperado` (P de desbordar de los no recogidos) | |
| Hoja de ruta descargable | `hoja_ruta_*.csv` | `orden`, `id`, `barrio`, `hora_llegada`, `kg_esperados` (+ `viaje`, `carga_acumulada`). Las filas `BASE (descarga)` marcan el fin de cada viaje |
| Contenedores aplazados | `estado_*.csv` → `aplazado=True` (obligatorios que no cupieron). El 23-nov no hay ninguno, pero la hoja debe poder listarlos | |

### Columnas útiles para el detalle de un contenedor (popup)
- `p_desborde`: probabilidad de desbordar antes de la siguiente ruta si no se recoge hoy.
- `decision`: `obligatorio` / `opcional` / `no`.
- `recogido`, `viaje`: si entra en la ruta y en qué viaje.
- `nivel_proyectado_pct`: nivel previsto en la siguiente oportunidad (mié 25 textil / lun 30 aceite).
- Escenario 2: `ultima_recogida`, `sigma_log` (incertidumbre).

Sugerencia de colores para el nivel: verde < 50 %, amarillo 50–75 %, naranja 75–90 %, rojo ≥ 90 %. Borde grueso si `recogido=True`.

## Vistas (lo que pregunta el enunciado: «¿qué ve el conductor y qué ve la delegada?»)
- **Conductor**: la hoja de ruta del día (orden, contenedor, barrio, hora, kg), el mapa con su ruta y avisos (zona centro antes de las 11:00, descargas en la base).
- **Delegada**: indicadores y coste del día, comparación de escenarios (`outputs/economia/mismo_dia_23nov.csv`), coste anual por política (`outputs/economia/anual.csv` o la media multisemilla en `outputs/economia/multisemilla/anual_media.csv`) y desbordes esperados.

## Comparativas ya calculadas (para la vista de la delegada)
- `outputs/economia/mismo_dia_23nov.csv`: los dos escenarios el 23-nov, evaluados con los sensores reales.
- `outputs/economia/error_estimacion_23nov.csv`: error de la estimación frente al sensor.
- `outputs/economia/anual.csv`: coste anual por política (fija, sensores, estimación, parcial).
- Figuras: `outputs/diagnostico/*.png`, `outputs/escenario2/*.png`, `outputs/economia/comparacion_anual.png`.

## Recalcular desde la app (opcional, para la demo)
Si se quiere cambiar un parámetro en directo (p. ej. α o la capacidad), se puede llamar al código:

```python
from madrecoraje import escenario1, data_io
estado = escenario1.estado_dia(alfa=0.10)                 # ~20 s (incluye backtest)
sol, est = escenario1.planificar(estado, "TEX")           # ~10 s
sol.resumen(); sol.hoja_ruta(data_io.contenedores())
```
