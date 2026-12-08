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

## Escenario 2
- **Modelo**: depósito diario = ritmo del contenedor × estacionalidad quincenal del residuo (más una desviación para colegios y hostelería, es decir, bares y mercados) × tendencia anual. Ruido lognormal sobre lo acumulado entre visitas.
- **Censura**: las visitas "desbordado" solo informan de que lo depositado ≥ capacidad (verosimilitud Tobit). Los pesos ausentes se tratan como un intervalo según el estado observado (casi vacío < 25 %, medio 25–75 %, lleno ≥ 75 %).
- **Poca historia**: el ritmo de cada contenedor se contrae hacia la media de su tipo de ubicación (jerárquico, τ estimado por empirical Bayes). Un contenedor sin visitas usa la media de su grupo, con más incertidumbre.
- **Fin de semana**: no es identificable con el histórico (los intervalos son semanas completas); se asume un reparto uniforme dentro de la semana.
- **Inicio del acumulado**: el día de la última recogida a las 12:00.
- **Riesgo máximo aceptado (α)**: se elige minimizando en la validación el coste de desbordes no anticipados (C) más el de falsas alarmas (coste marginal de una visita, medido en 3,4 € en textil y 1,9 € en aceite como diferencia de coste de la ruta con y sin el contenedor). Sale α = 0,20 en textil y 0,15 en aceite; el óptimo teórico α* = c/C ≈ 0,10–0,11 está en el mismo orden.

## Comparación económica (simulación anual)
- **Año simulado**: 52 semanas desde el 05-01-2026, sin festivos ni cancelaciones, con 4 semanas de calentamiento que no se contabilizan.
- **Llenado "real"**: modelo del escenario 2 × perfil semanal de los sensores × ruido diario Gamma (CV calibrado con la σ del modelo), con el ritmo de cada contenedor perturbado según su error de estimación. Todas las políticas ven los mismos depósitos (números aleatorios comunes).
- **Validación del simulador**: la política fija simulada da un 17,8 % de desbordes en textil y un 16,7 % en aceite (19,6 % y 17,8 % reales en 2025).
- **Política con sensores**: conoce el ritmo esperado real (los sensores lo revelan) y mide el nivel con ±4 pp; es una cota optimista a favor de los sensores.
- **Coste del sensor**: 165 €/5 años + 1,80 €/mes = 54,6 € por sensor y año (sin valor residual ni coste de capital).
- **Desborde**: se cuenta uno por ciclo entre vaciados; el material excedente se pierde.
- **Robustez**: 5 semillas (`multisemilla.py`). La selección parcial usa el ahorro medio por contenedor entre semillas; las diferencias entre políticas se comparan de forma pareada (misma semilla).
- **Residuos sin sensores en la política parcial**: si la política parcial no instala ningún sensor en un residuo (aceite), es la misma política que la estimación y se le asignan sus mismos resultados. Volver a simularla solo añadiría ruido del solver, que tiene límite de tiempo y no es determinista.
- **Empate técnico**: en la aplicación, dos políticas se consideran empatadas si su diferencia de coste anual es menor que la desviación típica entre semillas.
