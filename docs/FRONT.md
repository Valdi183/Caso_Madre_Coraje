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
| Rutas dibujadas por viajes | `outputs/escenario{1,2}/hoja_ruta_{TEX,ACE}.csv` | `viaje`, `orden`, `id`. Cada viaje empieza y termina en la `BASE` (coordenadas en `data/raw/contenedores.csv`). Un color por viaje. El dibujo por calles sale de `frontend/data/rutas/` (ver más abajo); si falta un tramo, se dibuja en línea recta discontinua |
| Selector de escenario | carpeta `escenario1` (sensores) / `escenario2` (sin sensores) | |
| Selector de residuo | sufijo `_TEX` / `_ACE` | |
| Indicadores del día | `outputs/escenario{1,2}/resumen.csv` | `contenedores`, `kg`, `km`, `hora_fin`, `coste_total`, `desbordes_esperados` |
| Desbordes esperados | `resumen.csv` → `desbordes_esperados`; por contenedor: `estado_*.csv` → `desborde_esperado` (P de desbordar de los no recogidos) | |
| Hoja de ruta descargable (PDF y CSV) | `hoja_ruta_*.csv` | `orden`, `id`, `barrio`, `hora_llegada`, `kg_esperados` (+ `viaje`, `carga_acumulada`). Las filas `BASE (descarga)` marcan el fin de cada viaje |
| Contenedores aplazados | `estado_*.csv` → `aplazado=True` (obligatorios que no cupieron). El 23-nov no hay ninguno, pero la hoja debe poder listarlos | |

### Columnas útiles para el detalle de un contenedor (popup)
- `p_desborde`: probabilidad de desbordar antes de la siguiente ruta si no se recoge hoy.
- `decision`: `obligatorio` / `opcional` / `no`.
- `recogido`, `viaje`: si entra en la ruta y en qué viaje.
- `nivel_proyectado_pct`: nivel previsto en la siguiente oportunidad (mié 25 textil / lun 30 aceite).
- Escenario 2: `ultima_recogida`, `sigma_log` (incertidumbre).

Sugerencia de colores para el nivel: verde < 50 %, amarillo 50–75 %, naranja 75–90 %, rojo ≥ 90 %. Borde grueso si `recogido=True`.

## Trazado por calles (solo visual)

Las rutas del modelo se calculan con `data/raw/matriz_distancias.csv`, que no tiene geometría. Para dibujarlas siguiendo las calles se precalcula el recorrido de cada tramo con OSRM (OpenStreetMap):

```
python scripts/trazado_calles.py
```

- Genera `frontend/data/rutas/escenario{1,2}_{TEX,ACE}.geojson` (una línea por tramo, con `fuente` = `calle` o `recta`) y `km_comparacion.csv`.
- Solo necesita internet al ejecutarlo; la web lee los ficheros ya generados y funciona sin conexión.
- Los km por calle son **orientativos** y la web los muestra como nota. Los km, horas y costes oficiales siguen siendo los de `resumen.csv`.
- Hay que volver a ejecutarlo si cambian las hojas de ruta.

## Vistas (lo que pregunta el enunciado: «¿qué ve el conductor y qué ve la delegada?»)
- **Conductor**: la hoja de ruta del día (orden, contenedor, barrio, hora, kg), el mapa con su ruta y avisos (zona centro antes de las 11:00, descargas en la base).
- **Delegada**: indicadores y coste del día, comparación de escenarios (`outputs/economia/mismo_dia_23nov.csv`), coste anual por política (`outputs/economia/anual.csv` o la media multisemilla en `outputs/economia/multisemilla/anual_media.csv`) y desbordes esperados.

### Qué muestra cada vista en la aplicación

| Perfil | Vista | Contenido |
|---|---|---|
| Delegada | Supervisión operativa | Indicadores del día (animados al cambiar de selección), mapa de toda la red con las rutas a todo el ancho y, debajo, distribución de niveles y avisos, contenedores pendientes por riesgo y aplazados |
| Delegada | Análisis económico | *Panel de control* con tres desplegables (escenario, residuo y política de referencia) que actualizan todo: indicadores con su variación, coste anual por política, reparto del coste, coste del 23-nov con y sin sensores, desbordes al año, indicadores del día, precisión de la estimación y ranking de políticas. *¿Compensa sensorizar?*: simulador del precio de los sensores, cuotas y coste de desborde (preguntas 4 y 6) |
| Conductor | Mi jornada | Arriba, el mapa con las paradas numeradas y la lista de paradas sincronizada con él; después, vehículo y horario, indicadores y avisos (zona centro antes de las 11:00, descargas) |
| Conductor | Hoja de ruta | Tabla por viajes con salidas y descargas, aplazados, descarga en PDF y CSV (de toda la jornada o de un viaje) e impresión |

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


## Organización del código de la web

| Ruta | Contenido |
|---|---|
| `frontend/index.html` | Estructura de la página: menú lateral, cambio de perfil (delegada / conductor) y las cuatro vistas |
| `frontend/js/data.js` | Lectura de los CSV de `outputs/` y de las rutas por calles; agrupación en viajes, horarios y avisos |
| `frontend/js/app.js` | Estado de la aplicación, navegación, indicadores, tablas y avisos |
| `frontend/js/map.js` | Mapas Leaflet: paradas por nivel, base, zona centro, rutas, ventanas de detalle y leyenda |
| `frontend/js/charts.js` | Gráfico de niveles y tema común de Chart.js (tipografía, colores, tooltips) |
| `frontend/js/economics.js` | Análisis económico: panel de control con desplegables y simulador de costes |
| `frontend/js/export.js` | Hoja de ruta en PDF (jsPDF) y CSV, y listado de aplazados |
| `frontend/css/tokens.css` | Variables de diseño: colores de la marca, tipografía, espacios y sombras |
| `frontend/css/base.css`, `layout.css`, `components.css` | Estilos generales, estructura de la página y componentes comunes |
| `frontend/css/views/*.css` | Estilos propios de cada vista (`operations`, `driver`, `sheet`, `economics`) |
| `frontend/css/theme.css` | Aspecto final en blanco y azul: menú lateral blanco, banda azul a todo el ancho detrás de la cabecera con las primeras tarjetas flotando sobre ella, iconos con degradados de color y sombras suaves. Solo actúa en pantalla (`@media screen`): la impresión y el PDF no cambian. Los colores de los gráficos están en `charts.js` (`THEME`) y `economics.js` (`COLORS`) |
| `frontend/css/print.css` | Versión impresa de la hoja de ruta |
| `frontend/data/rutas/` | Rutas por calles precalculadas (ver arriba) |
| `frontend/assets/` | Logotipo de Madre Coraje y su símbolo (también icono de la pestaña) |
| `frontend/vendor/` | Librerías copiadas en local (Leaflet, Chart.js, jsPDF, PapaParse, Lucide) para funcionar sin conexión |

Sin conexión solo falta el fondo del mapa: se muestra una cuadrícula neutra con un aviso y se siguen dibujando contenedores y rutas.
