# Supuestos del modelo

Registro vivo de los supuestos que tomamos. Cada uno debe aparecer en el README final.

## Datos
- **Estados observados** (inferidos del histórico, kg/capacidad): casi vacío < 25 %, medio 25–75 %, lleno ≥ 75 %, desbordado = se anota la capacidad (dato censurado). La báscula tiene un ruido de ±5 % aprox.
- **Pesos ausentes (≈4 %)**: para el diagnóstico se imputan con la mediana de kg de su mismo residuo y estado observado.

## Costes
- **Conductor**: el enunciado da un coste de 21 €/hora, así que se pagan las horas efectivamente trabajadas: desde las 08:00 hasta que termina la última descarga en la base. La alternativa (pagar la jornada completa de 08:00 a 15:00 cada día de salida) convertiría al conductor en un coste fijo; el modelo minimizaría solo km y el ahorro de la planificación dinámica vendría casi entero de los desbordes evitados. Se descarta por ser una lectura menos natural del enunciado, pero se puede activar como caso alternativo en la sensibilidad. El acompañante es voluntario y no cuesta.
- **Coste de una ruta** = km × €/km del vehículo + horas de conductor × 21 €/h.

## Rutas
- **Zona centro**: el vaciado debe *terminar* antes de las 11:00 (llegada ≤ 10:54 en textil y ≤ 10:56 en aceite). Configurable en `config/params.yaml`.
- **Varios viajes**: cada viaje termina con la descarga en la base (20 min textil / 15 min aceite); el siguiente sale inmediatamente después.
- **Diagnóstico de rutas fijas**: los km se aproximan resolviendo de forma óptima la ruta de los contenedores visitados cada día (cota inferior de los km reales del conductor).

## Escenario 1
- **Lecturas saturadas**: el sensor no pasa del 100 %; las lecturas ≥ 95 % no se usan para estimar el ritmo y el contenedor se considera desbordado o a punto (P = 1, obligatorio).
- **Siguiente oportunidad**: se evalúa el riesgo hasta las 15:00 del día de la siguiente ruta (peor caso: ser el último en recogerse).
- **kg esperados** al recogerlo: nivel de las 06:00 más 5 h de depósitos, tope en la capacidad.
- **Error de proyección**: σ(h) empírico, a partir de un backtest de 21 días sobre las series de sensores (incluye el ±4 pp del sensor y la variabilidad diaria). Normal.
- **α = 5 %**: el riesgo máximo de desborde que se tolera sin recoger (se estudia en la sensibilidad).
- **Validación del solver**: en las instancias del 23-nov, el MILP exacto (SCIP, 300 s) encuentra la misma solución que OR-Tools (10 s), pero no cierra el gap. Justifica usar la heurística.
