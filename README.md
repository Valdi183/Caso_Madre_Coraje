# Madre Coraje | Route Optimization

![Course](https://img.shields.io/badge/course-SIM-blue)
![Year](https://img.shields.io/badge/year-2026-lightgrey)
![Data](https://img.shields.io/badge/data-synthetic-orange)

Proyecto académico de optimización de rutas de recogida de textil y aceite para la delegación de Jerez de la Frontera de la Fundación Madre Coraje.

**Aplicación en vivo:** https://valdi183.github.io/Caso_Madre_Coraje/

**Presentación:** https://valdi183.github.io/Caso_Madre_Coraje/presentacion/presentacion.html ([código fuente](presentacion/presentacion.html))

## Cómo se ejecuta

```bash
pip install -r requirements.txt
python run.py
```

`run.py` sirve el proyecto en local y abre la aplicación en `http://localhost:8000/frontend/`. Los resultados ya están calculados en `outputs/`, así que no hace falta recalcular nada para usarla.

| Comando | Qué hace |
|---|---|
| `python run.py` | Abre la aplicación (sin recalcular) |
| `python run.py --recalcular` | Regenera todos los resultados (diagnóstico, escenarios 1 y 2, economía y sensibilidad, ≈ 20 min) y abre la aplicación |
| `python run.py --recalcular --multisemilla` | Además repite la simulación anual con 5 semillas (≈ 25 min más) |
| `python run.py --puerto 8080 --sin-navegador` | Otro puerto / sin abrir el navegador |

- La aplicación **no se puede abrir con doble clic** en `frontend/index.html`: el navegador bloquea la lectura de los CSV desde `file://`. Si se hace, la propia página muestra cómo arrancarla.
- **Publicable en GitHub Pages** (rama `main`, carpeta raíz): la raíz redirige a `frontend/`. Es la misma aplicación estática, sin servidor.
- **Funciona sin conexión**: las librerías y tipografías están copiadas en `frontend/vendor/`. Lo único que necesita internet es el fondo del mapa (OpenStreetMap); sin conexión, los contenedores y las rutas por calles (precalculadas en `frontend/data/rutas/`) se siguen dibujando sobre un fondo neutro.

### Estructura

| Carpeta | Contenido |
|---|---|
| `src/madrecoraje/` | Código: `diagnostico` (P1), `escenario1` (P2), `escenario2` (P3), `vrp` y `milp` (rutas), `simulacion`, `economia` y `multisemilla` (P4 y P6) |
| `config/params.yaml` | Todos los parámetros del caso (base del análisis de sensibilidad) |
| `outputs/` | Resultados en CSV y figuras, por pregunta |
| `frontend/` | Aplicación web (P5): mapa, rutas por viaje, indicadores, hojas de ruta en PDF y análisis económico |
| `scripts/` | `trazado_calles.py`: precalcula con OSRM el dibujo por calles de las rutas para la web (solo visual; los km oficiales son los del modelo) |
| `data/raw/` | Datos originales del caso, sin modificar |
| `presentacion/` | Diapositivas de la exposición (HTML autocontenido; también en `/presentacion/presentacion.html` de la web) |
| `docs/` | `assignment/ENUNCIADO.pdf` (enunciado), `SUPUESTOS.md` (supuestos del modelo), `formulacion.md` (modelo matemático), `FRONT.md` (datos de la aplicación) |

## El caso

La recogida actual sigue rutas fijas por sectores: unos contenedores se desbordan antes de la visita y otros se visitan casi vacíos. El objetivo es pasar a una planificación dinámica (qué contenedores recoger, cuándo y en qué orden) para una red ficticia de 60 contenedores de textil y 30 de aceite, con un camión de textil (1.400 kg) y una furgoneta de aceite (600 kg) que salen de la base de Guadalcacín. Se plantean dos escenarios para el **lunes 23 de noviembre de 2026**:

- **Escenario 1, con sensores:** lectura diaria del nivel de cada contenedor (±4 pp, un 2 % de lecturas perdidas).
- **Escenario 2, sin sensores:** el nivel se estima con el histórico de recogidas. Las lecturas de los sensores solo se usan para comprobar la estimación.

El enunciado completo está en [`docs/assignment/ENUNCIADO.pdf`](docs/assignment/ENUNCIADO.pdf). Los parámetros operativos (capacidades, costes, tiempos y horarios) están en [`config/params.yaml`](config/params.yaml), y los supuestos que hemos tomado, en [`docs/SUPUESTOS.md`](docs/SUPUESTOS.md).

## Resultados

| Pregunta | Resultado principal | Detalle |
|---|---|---|
| **1. Diagnóstico 2025** | Con rutas fijas se desborda el 19,6 % de las visitas de textil y el 17,8 % de las de aceite, y el 6,7 % y el 4,2 % de las visitas encuentran el contenedor casi vacío. Coste con desbordes: 0,085 €/kg en textil y 0,115 €/kg en aceite. | [`outputs/diagnostico/`](outputs/diagnostico/) |
| **2. Escenario 1** | Se recoge un contenedor si su probabilidad de desbordar antes de la siguiente ruta es al menos del 5 %. Las rutas se resuelven con un VRP de varios viajes y ventana horaria en el Centro (OR-Tools; el MILP exacto llega a la misma solución). El 23-nov: textil, 11 contenedores en 2 viajes (32,9 km, 78,5 €); aceite, 6 en 1 viaje (22,4 km, 38,3 €). Sin aplazados. | [`outputs/escenario1/`](outputs/escenario1/), [`docs/formulacion.md`](docs/formulacion.md) |
| **3. Escenario 2** | Modelo de llenado por contenedor con estacionalidad, tendencia, desbordes censurados (Tobit), pesos ausentes y *shrinkage* para los contenedores con poco histórico. En la validación (desde sep-2026), el error medio es de 17,9 kg en textil y 5,5 kg en aceite, un 30–37 % menos que la referencia ingenua. El 23-nov: 11 contenedores de textil y 6 de aceite. | [`outputs/escenario2/`](outputs/escenario2/) |
| **4. ¿Sensores?** | En la simulación de un año con 5 semillas, el coste medio es: rutas fijas 20.984 €, sensores en los 90 contenedores 18.563 €, estimación sin sensores 14.991 € y sensores en 8 contenedores de textil 14.934 €. **No compensa sensorizar toda la red**: cuesta unos 3.570 € más al año que la estimación. Sensorizar solo los 8 contenedores de textil empata con la estimación, ya que la diferencia es menor que la variabilidad entre semillas. | [`outputs/economia/`](outputs/economia/) |
| **5. Producto** | Aplicación web con una vista para la delegada y otra para el conductor: mapa con nivel medido o estimado, rutas por calles y por viaje, selectores de escenario y residuo, indicadores, desbordes esperados, hoja de ruta en PDF y CSV, comparación de políticas y simulador económico. | [`frontend/`](frontend/), [aplicación en vivo](https://valdi183.github.io/Caso_Madre_Coraje/) |
| **6. Sensibilidad** | La decisión cambia si el coste de un desborde se multiplica por 4,25 (127 € en textil y 85 € en aceite): a partir de ahí compensa sensorizar los 90. Los 8 sensores de textil son rentables mientras la instalación cueste menos de 200 €. Con una furgoneta de aceite de menos de 582 kg, el 23-nov haría falta un segundo viaje. | [`outputs/economia/multisemilla/`](outputs/economia/multisemilla/) |

## Datos

Los datos originales están en [`data/raw/`](data/raw/). Son sintéticos y con fines docentes, y no se modifican: toda transformación se hace en el código.

| Archivo | Contenido |
|---|---|
| `contenedores.csv` | 90 contenedores y la base: tipo, barrio, ubicación, coordenadas, capacidad, zona restringida, sector actual y fecha de alta |
| `historico_recogidas.csv` | 3.689 visitas (4-nov-2024 a 20-nov-2026): kg recogidos (con pesos ausentes), estado observado y días desde la anterior |
| `lecturas_sensores.csv` | Lecturas diarias a las 06:00 (28-sep a 23-nov-2026): nivel en % |
| `matriz_distancias.csv` | Distancias en km entre todos los puntos (ya incluye el factor 1,35) |
