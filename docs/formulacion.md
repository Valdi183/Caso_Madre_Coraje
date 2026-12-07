# Escenario 1 — Regla de selección y formulación del problema de rutas

## 1. Regla de selección (qué se recoge hoy)

Para cada contenedor *i* y la fecha de planificación (lunes 23-nov, lectura de las 06:00):

1. **Nivel actual** $L_i$ (% de llenado). Si la lectura no llegó (≈2 %), se imputa: última lectura + ritmo × días efectivos transcurridos (o desde el último vaciado del histórico).
2. **Ritmo** $b_i$ (puntos/día efectivo): pendiente común dentro de los ciclos de llenado de las últimas 6 semanas, sólo con lecturas no saturadas (<95 %) y pesos exponenciales (vida media 14 días) para captar la tendencia reciente.
3. **Días efectivos**: los depósitos no son uniformes en la semana; el perfil $f(\text{día})$ se estima de las lecturas (sábado y domingo ≈ +15–35 %).
4. **Proyección** a la siguiente oportunidad (mié 25 textil / lun 30 aceite, a las 15:00, el peor caso):
   $\mu_i = L_i + b_i \sum_{d} f(d)$, con error $\sigma(h)$ calibrado con un backtest sobre las propias series ($\sigma^2(h) = a + c\,h$).
5. **Probabilidad de desborde** $p_i = 1-\Phi\big((100-\mu_i)/\sigma(h)\big)$; si $L_i \ge 95$ %, $p_i = 1$.

**Regla:**
- $p_i \ge \alpha$ → **obligatorio** (nivel de servicio; $\alpha = 5\,\%$).
- $0{,}1\,\% \le p_i < \alpha$ → **opcional**: entra al modelo con un premio $\pi_i = p_i \cdot C_{\text{desb}}$ y sólo se recoge si su coste marginal en la ruta es menor que el coste esperado de desborde que evita.
- Resto → no se recoge.

## 2. Modelo matemático (un vehículo, varios viajes, ventanas, premios)

**Conjuntos:** $N$ contenedores candidatos, $0$ base, $V = N \cup \{0\}$, $K$ viajes posibles del vehículo.

**Parámetros:** $d_{ij}$ km; $\tau_{ij} = d_{ij}/v$ min; $s$ min de vaciado; $U$ min de descarga; $q_i$ kg esperados; $Q$ carga útil; $H = 420$ min (08:00–15:00); $T_c = 180$ min (11:00); $c_{km}$ €/km; $c_h$ €/min de conductor; $\pi_i$ premio (∞ si obligatorio); $R \subset N$ zona centro.

**Variables:**
- $x_{ijk} \in \{0,1\}$: el viaje $k$ recorre el arco $(i,j)$
- $y_{ik} \in \{0,1\}$: el contenedor $i$ se recoge en el viaje $k$
- $z_i \in \{0,1\}$: el contenedor $i$ se aplaza
- $w_k \in \{0,1\}$: se usa el viaje $k$
- $t_i \ge 0$: inicio del vaciado de $i$; $S_k, E_k \ge 0$: salida y fin (descargado) del viaje $k$

**Función objetivo** (coste del día + coste esperado de lo que se deja):
$$\min \; \sum_{k}\sum_{(i,j)} c_{km}\, d_{ij}\, x_{ijk} \;+\; c_h\, E_{|K|} \;+\; \sum_{i\in N} \pi_i\, z_i$$

**Restricciones:**

| | |
|---|---|
| Recogida única o aplazamiento | $\sum_k y_{ik} + z_i = 1 \quad \forall i$; $\;z_i = 0$ si $i$ obligatorio |
| Conservación de flujo | $\sum_j x_{ijk} = \sum_j x_{jik} = y_{ik} \quad \forall i,k$ |
| Cada viaje sale y vuelve a la base | $\sum_j x_{0jk} = \sum_j x_{j0k} = w_k$ |
| **Capacidad** por viaje | $\sum_i q_i\, y_{ik} \le Q\, w_k$ |
| **Tiempos** (y eliminan subciclos) | $t_j \ge t_i + s + \tau_{ij} - M(1-x_{ijk})$; $\;t_j \ge S_k + \tau_{0j} - M(1-x_{0jk})$ |
| Fin del viaje con descarga | $E_k \ge t_i + s + \tau_{i0} + U - M(1-x_{i0k})$ |
| **Varios viajes** encadenados | $S_{k+1} \ge E_k$, $\;w_{k+1} \le w_k$ |
| **Jornada** | $S_1 \ge 0,\; E_{|K|} \le H$ |
| **Ventana zona centro** | $t_i + s \le T_c \quad \forall i \in R$ |

Los obligatorios que no quepan se aplazan en orden de urgencia (llevan un premio muy alto más un término creciente en $q_i$), y la hoja de ruta los lista (**regla de prioridad**).

## 3. Método de resolución

- **Heurística (producción):** OR-Tools Routing. Solución inicial por *parallel cheapest insertion* y mejora por *guided local search* (10 s). Los viajes se modelan como vehículos virtuales encadenados en el tiempo, y los opcionales como disyunciones con penalización $\pi_i$.
- **Exacto (validación):** el MILP anterior con SCIP, para medir el gap en las instancias del 23-nov.
- **Justificación:** el problema es NP-difícil (generaliza el TSP con ventanas). Con la red de Jerez el exacto es viable para ~10 nodos, pero su tiempo crece exponencialmente y no escala a los 1.512 contenedores y 20 naves reales. La heurística da soluciones óptimas o casi óptimas en segundos y escala bien.
