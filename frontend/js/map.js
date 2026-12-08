
/* ==========================================================
   MADRE CORAJE | GESTIÓN LOGÍSTICA INTELIGENTE
   map.js - Cartografía, contenedores y rutas
========================================================== */

"use strict";

const MapService = (() => {

    const maps = new Map();

    const escape = DataService.escapeHTML;

    const format = DataService.formatNumber;


    /* ======================================================
       01. CREACIÓN DEL MAPA
    ====================================================== */

    function createMap(id) {

        if (maps.has(id)) {
            return maps.get(id);
        }

        if (typeof L === "undefined") {
            throw new Error("No se ha cargado Leaflet.");
        }

        const map = L.map(id, {

            zoomControl: true,

            scrollWheelZoom: false,

            preferCanvas: true

        }).setView([36.69, -6.13], 13);


        // Cartografía real de OpenStreetMap.

        const tiles = L.tileLayer(

            "https://tile.openstreetmap.org/{z}/{x}/{y}.png",

            {
                maxZoom: 19,

                attribution:
                    '&copy; <a href="https://www.openstreetmap.org/copyright">' +
                    'OpenStreetMap</a> contributors'
            }

        ).addTo(map);


        // Sin conexión no cargan las teselas: los contenedores y las rutas
        // se siguen dibujando; se avisa de que falta el mapa base.

        let tileErrors = 0;

        tiles.on("tileerror", () => {

            tileErrors += 1;

            if (tileErrors === 4) {

                map.getContainer().classList.add("map-offline");

                map.attributionControl.addAttribution(
                    "Sin conexión: mapa base no disponible"
                );

            }

        });


        // Capas independientes para las rutas,
        // los contenedores y las recogidas seleccionadas.

        map.createPane("routesPane");

        map.getPane("routesPane").style.zIndex = 410;


        map.createPane("containersPane");

        map.getPane("containersPane").style.zIndex = 420;


        map.createPane("selectedContainersPane");

        map.getPane("selectedContainersPane").style.zIndex = 430;


        const routeLayer = L.layerGroup().addTo(map);

        const markerLayer = L.layerGroup().addTo(map);

        const labelLayer = L.layerGroup().addTo(map);


        const context = {

            map,

            routeLayer,

            markerLayer,

            labelLayer,

            bounds: null,

            basePosition: null,

            stopLabels: [],

            layoutFrame: null

        };


        // Aviso si no se puede cargar la cartografía.

        const warning = L.control({
            position: "bottomleft"
        });

        warning.onAdd = function () {

            const div = L.DomUtil.create(
                "div", "map-warning"
            );

            div.textContent =
                "No se ha podido cargar parte de la cartografía.";

            return div;
        };

        let warningVisible = false;

        tiles.on("tileerror", () => {

            if (!warningVisible) {

                warning.addTo(map);

                warningVisible = true;

            }
        });

        tiles.on("load", () => {

            if (
                warningVisible &&
                !tiles.getContainer()
                    ?.querySelector(
                        ".leaflet-tile:not(.leaflet-tile-loaded)"
                    )
            ) {

                warning.remove();

                warningVisible = false;

            }
        });


        // Control para volver a centrar el mapa.

        const resetControl = L.control({
            position: "topright"
        });

        resetControl.onAdd = function () {

            const button = L.DomUtil.create(
                "button", "map-reset-button"
            );

            button.type = "button";

            button.textContent = "⌖";

            button.title = "Centrar mapa";

            button.setAttribute(
                "aria-label",
                "Centrar mapa"
            );

            L.DomEvent.disableClickPropagation(button);

            L.DomEvent.on(button, "click", () => {

                fitMap(context);

            });

            return button;
        };

        resetControl.addTo(map);


        // Actualizar las etiquetas cuando cambia
        // el zoom o el desplazamiento del mapa.

        map.on("zoomend moveend resize", () => {

            scheduleLabelLayout(context);

        });


        // El mapa se adapta al plegado del menú lateral.

        if (typeof ResizeObserver !== "undefined") {

            context.observer = new ResizeObserver(() => {

                if (map.getContainer().offsetWidth > 0) {

                    map.invalidateSize({
                        pan: false
                    });

                    scheduleLabelLayout(context);

                }

            });

            context.observer.observe(
                map.getContainer()
            );
        }

        maps.set(id, context);

        return context;
    }


    /* ======================================================
       02. AJUSTE DEL ENCUADRE
    ====================================================== */

    function fitMap(context) {

        const map = context.map;

        const container = map.getContainer();

        if (
            container.offsetWidth === 0 ||
            container.offsetHeight === 0
        ) {
            return;
        }

        map.invalidateSize({
            pan: false
        });

        if (
            context.bounds &&
            context.bounds.isValid()
        ) {

            const size = map.getSize();

            const padding = Math.max(
                30,
                Math.min(
                    65,
                    Math.round(
                        Math.min(size.x, size.y) * 0.10
                    )
                )
            );

            map.fitBounds(

                context.bounds,

                {

                    paddingTopLeft: [
                        padding,
                        padding + 15
                    ],

                    paddingBottomRight: [
                        padding,
                        padding
                    ],

                    maxZoom: 15,

                    animate: false

                }

            );

        }

        scheduleLabelLayout(context);
    }


    /* ======================================================
       03. DISTRIBUCIÓN INTELIGENTE DE ETIQUETAS
    ====================================================== */

    function scheduleLabelLayout(context) {

        if (context.layoutFrame !== null) {

            cancelAnimationFrame(
                context.layoutFrame
            );

        }

        context.layoutFrame = requestAnimationFrame(() => {

            context.layoutFrame = null;

            layoutStopLabels(context);

        });
    }


    // Comprueba si dos rectángulos se superponen.

    function intersects(a, b, margin = 3) {

        return (

            a.left < b.right + margin &&

            a.right > b.left - margin &&

            a.top < b.bottom + margin &&

            a.bottom > b.top - margin

        );
    }


    // Crea un rectángulo centrado en un punto.

    function createRectangle(x, y, width, height) {

        return {

            left: x - width / 2,

            right: x + width / 2,

            top: y - height / 2,

            bottom: y + height / 2

        };
    }


    // Comprueba si una etiqueta queda dentro del mapa.

    function isInsideMap(rectangle, size) {

        const margin = 5;

        return (

            rectangle.left >= margin &&

            rectangle.top >= margin &&

            rectangle.right <= size.x - margin &&

            rectangle.bottom <= size.y - margin

        );
    }


    function layoutStopLabels(context) {

        const map = context.map;

        const mapContainer = map.getContainer();

        if (
            mapContainer.offsetWidth === 0 ||
            mapContainer.offsetHeight === 0
        ) {
            return;
        }

        context.labelLayer.clearLayers();

        if (!context.stopLabels.length) return;


        const size = map.getSize();

        const occupied = [];

        const obstacles = [];


        // Reservar el espacio ocupado por la base.

        if (context.basePosition) {

            const basePoint = map.latLngToContainerPoint(
                context.basePosition
            );

            obstacles.push(

                createRectangle(
                    basePoint.x,
                    basePoint.y,
                    34,
                    34
                )

            );
        }


        // Reservar el espacio ocupado por los controles.

        obstacles.push({

            left: 0,

            right: 48,

            top: 0,

            bottom: 90

        });

        obstacles.push({

            left: size.x - 55,

            right: size.x,

            top: 0,

            bottom: 55

        });


        // Proteger también los marcadores de las paradas.

        const stopPoints = context.stopLabels.map(item => ({

            ...item,

            point: map.latLngToContainerPoint(
                item.latlng
            )

        }));


        for (const item of stopPoints) {

            obstacles.push(

                createRectangle(

                    item.point.x,

                    item.point.y,

                    24,

                    24

                )

            );
        }


        // Ordenar según la secuencia de visita.

        stopPoints.sort(

            (a, b) =>
                Number(a.orden) - Number(b.orden)

        );


        for (const item of stopPoints) {

            const point = item.point;

            const label = String(item.orden);


            // No dibujar etiquetas de puntos fuera
            // del área visible del mapa.

            if (

                point.x < 0 ||

                point.x > size.x ||

                point.y < 0 ||

                point.y > size.y

            ) {
                continue;
            }


            const width = Math.max(
                24,
                label.length * 8 + 12
            );

            const height = 24;


            // Probar distintas posiciones alrededor
            // de cada marcador sin alterar sus coordenadas.

            const candidates = [

                [0, -27],

                [0, 27],

                [29, 0],

                [-29, 0],

                [27, -25],

                [-27, -25],

                [27, 25],

                [-27, 25],

                [0, -43],

                [0, 43],

                [44, 0],

                [-44, 0],

                [42, -38],

                [-42, -38],

                [42, 38],

                [-42, 38],

                [0, -60],

                [0, 60],

                [60, 0],

                [-60, 0]

            ];


            let chosen = null;


            // Buscar una posición que no se superponga
            // con la base, los marcadores u otras etiquetas.

            for (const [dx, dy] of candidates) {

                const x = point.x + dx;

                const y = point.y + dy;

                const rectangle = createRectangle(
                    x,
                    y,
                    width,
                    height
                );

                if (!isInsideMap(rectangle, size)) {
                    continue;
                }

                const collision = [

                    ...occupied,

                    ...obstacles

                ].some(other =>

                    intersects(rectangle, other)

                );

                if (!collision) {

                    chosen = {

                        x,

                        y,

                        dx,

                        dy,

                        rectangle

                    };

                    break;

                }

            }


            // Si el zoom es demasiado bajo y no existe
            // espacio libre, seleccionar la alternativa
            // con el menor número de superposiciones.

            if (!chosen) {

                let bestScore = Infinity;

                for (const [dx, dy] of candidates) {

                    const x = point.x + dx;

                    const y = point.y + dy;

                    const rectangle = createRectangle(
                        x,
                        y,
                        width,
                        height
                    );

                    if (!isInsideMap(rectangle, size)) {
                        continue;
                    }

                    const obstacleCount =
                        obstacles.filter(other =>

                            intersects(rectangle, other)

                        ).length;

                    const labelCount =
                        occupied.filter(other =>

                            intersects(rectangle, other)

                        ).length;

                    const score =

                        obstacleCount * 10 +

                        labelCount * 5 +

                        Math.hypot(dx, dy) * 0.01;

                    if (score < bestScore) {

                        bestScore = score;

                        chosen = {

                            x,

                            y,

                            dx,

                            dy,

                            rectangle

                        };

                    }

                }

            }

            if (!chosen) continue;


            occupied.push(
                chosen.rectangle
            );


            const labelLatLng =
                map.containerPointToLatLng([

                    chosen.x,

                    chosen.y

                ]);


            // Línea auxiliar que conecta el número
            // de parada con su marcador geográfico real.

            L.polyline(

                [

                    item.latlng,

                    labelLatLng

                ],

                {

                    pane: "selectedContainersPane",

                    color: "#52685c",

                    weight: 1.2,

                    opacity: 0.75,

                    interactive: false

                }

            ).addTo(context.labelLayer);


            const icon = L.divIcon({

                className: "custom-stop-label",

                html: `

                    <div class="map-stop-number">

                        ${escape(label)}

                    </div>

                `,

                iconSize: [
                    width,
                    height
                ],

                iconAnchor: [
                    width / 2,
                    height / 2
                ]

            });


            // La etiqueta se coloca de forma independiente
            // del marcador real.

            const labelMarker = L.marker(

                labelLatLng,

                {

                    icon,

                    interactive: false,

                    keyboard: false,

                    zIndexOffset: 1500

                }

            );

            labelMarker.addTo(
                context.labelLayer
            );

        }

    }


    /* ======================================================
       04. INFORMACIÓN DEL CONTENEDOR - DELEGADA
    ====================================================== */

    function createPopup(container, data) {

        const level = DataService.getLevel(
            container.nivel_pct
        );

        const percentage =

            container.nivel_pct === null

                ? 0

                : Math.max(

                    0,

                    Math.min(
                        container.nivel_pct,
                        100
                    )

                );

        const decisionLabels = {

            obligatorio: "Recogida obligatoria",

            opcional: "Recogida opcional",

            no: "No prioritario"

        };

        const decision =

            decisionLabels[container.decision] ||

            "No disponible";

        const status = container.aplazado

            ? "Aplazado"

            : container.recogido

                ? `Viaje ${container.viaje}`

                : "No recogido hoy";


        const nextDate =

            data.waste === "TEX"

                ? "25/11/2026"

                : "30/11/2026";


        const stop = data.route.find(

            row => row.id === container.id

        );


        return `

            <div class="container-popup">

                <div class="popup-header">

                    <div>

                        <h3>
                            ${escape(container.id)}
                        </h3>

                        <p>

                            ${escape(container.barrio)}

                            ·

                            ${escape(container.ubicacion)}

                        </p>

                    </div>

                    <span class="badge ${

                        container.aplazado

                            ? "red"

                            : container.recogido

                                ? "green"

                                : "gray"

                    }">

                        ${escape(status)}

                    </span>

                </div>


                <div class="popup-level">

                    <span>Nivel de llenado</span>

                    <strong style="color:${level.color}">

                        ${DataService.formatPercent(
                            container.nivel_pct
                        )}

                    </strong>

                </div>


                <div class="progress-track">

                    <div class="progress-fill"

                         style="

                            width:${percentage}%;

                            background:${level.color};

                         ">

                    </div>

                </div>


                <div class="popup-details">

                    ${popupRow(

                        "Origen del nivel",

                        container.origen_nivel

                    )}

                    ${popupRow(

                        "Estado",

                        level.nombre

                    )}

                    ${popupRow(

                        "Kg esperados",

                        container.kg_esperados === null

                            ? "—"

                            : `${format(
                                container.kg_esperados,
                                1
                            )} kg`

                    )}

                    ${popupRow(

                        "Riesgo si no se recoge",

                        DataService.formatProbability(
                            container.p_desborde
                        )

                    )}

                    ${popupRow(

                        "Nivel proyectado",

                        DataService.formatPercent(
                            container.nivel_proyectado_pct
                        )

                    )}

                    ${popupRow(

                        "Siguiente oportunidad",

                        nextDate

                    )}

                    ${popupRow(

                        "Decisión",

                        decision

                    )}

                    ${popupRow(

                        "Zona restringida",

                        container.zona_restringida

                            ? "08:00 – 11:00"

                            : "No"

                    )}

                    ${stop ? popupRow(

                        "Orden de recogida",

                        stop.orden

                    ) : ""}

                    ${stop ? popupRow(

                        "Hora de llegada",

                        stop.hora_llegada

                    ) : ""}

                    ${Number(data.scenario) === 2 ? popupRow(

                        "Última recogida",

                        container.ultima_recogida || "—"

                    ) : ""}

                    ${Number(data.scenario) === 2 ? popupRow(

                        "Incertidumbre (σ log)",

                        format(container.sigma_log, 3)

                    ) : ""}

                </div>


                <div class="popup-footer">

                    El riesgo de desbordamiento representa

                    la probabilidad antes de la siguiente

                    oportunidad de recogida si no se vacía hoy.

                </div>

            </div>

        `;
    }


    function popupRow(label, value) {

        return `

            <div class="popup-row">

                <span>
                    ${escape(label)}
                </span>

                <strong>
                    ${escape(value)}
                </strong>

            </div>

        `;
    }


    /* ======================================================
       05. INFORMACIÓN DEL CONTENEDOR - CONDUCTOR
    ====================================================== */

    function createDriverPopup(container, data) {

        const stop = data.route.find(

            row => row.id === container.id

        );

        const level = DataService.getLevel(

            container.nivel_pct

        );

        const percentage =

            container.nivel_pct === null

                ? 0

                : Math.max(

                    0,

                    Math.min(
                        container.nivel_pct,
                        100
                    )

                );


        return `

            <div class="container-popup">

                <div class="popup-header">

                    <div>

                        <h3>
                            ${escape(container.id)}
                        </h3>

                        <p>

                            ${escape(container.barrio)}

                            ·

                            ${escape(container.ubicacion)}

                        </p>

                    </div>

                    <span class="badge green">

                        Recogida asignada

                    </span>

                </div>


                <div class="popup-level">

                    <span>Nivel de llenado</span>

                    <strong style="color:${level.color}">

                        ${DataService.formatPercent(
                            container.nivel_pct
                        )}

                    </strong>

                </div>


                <div class="progress-track">

                    <div class="progress-fill"

                         style="

                            width:${percentage}%;

                            background:${level.color};

                         ">

                    </div>

                </div>


                <div class="popup-details">

                    ${popupRow(

                        "Origen del nivel",

                        container.origen_nivel

                    )}

                    ${popupRow(

                        "Viaje",

                        stop?.viaje ?? "—"

                    )}

                    ${popupRow(

                        "Orden de visita",

                        stop?.orden ?? "—"

                    )}

                    ${popupRow(

                        "Hora de llegada",

                        stop?.hora_llegada || "—"

                    )}

                    ${popupRow(

                        "Kg esperados",

                        stop?.kg_esperados == null

                            ? "—"

                            : `${format(
                                stop.kg_esperados,
                                1
                            )} kg`

                    )}

                    ${popupRow(

                        "Carga acumulada",

                        stop?.carga_acumulada == null

                            ? "—"

                            : `${format(
                                stop.carga_acumulada,
                                1
                            )} kg`

                    )}

                    ${popupRow(

                        "Zona restringida",

                        container.zona_restringida

                            ? "08:00 – 11:00"

                            : "No"

                    )}

                </div>


                <div class="popup-footer">

                    ${container.zona_restringida

                        ? "Respetar la ventana horaria de recogida."

                        : "Realizar la recogida en el orden asignado."

                    }

                </div>

            </div>

        `;
    }


    /* ======================================================
       06. BASE LOGÍSTICA
    ====================================================== */

    function drawBase(context, data) {

        const position = [

            data.base.lat,

            data.base.lon

        ];

        context.basePosition = position;


        // Marcador compacto para reducir el solapamiento
        // con los contenedores cercanos a la nave.

        const icon = L.divIcon({

            className: "custom-base-icon",

            html: `

                <div class="base-marker compact-base-marker">

                    B

                </div>

            `,

            iconSize: [28, 28],

            iconAnchor: [14, 14],

            popupAnchor: [0, -14]

        });

        const marker = L.marker(

            position,

            {

                icon,

                zIndexOffset: 1000,

                title: "Base logística",

                alt: "Base logística"

            }

        );


        marker.bindPopup(`

            <div class="container-popup">

                <div class="popup-header">

                    <div>

                        <h3>Base logística</h3>

                        <p>
                            ${escape(data.base.barrio)}
                        </p>

                    </div>

                </div>

                <p>
                    ${escape(data.base.ubicacion)}
                </p>

                ${popupRow(

                    "Función",

                    "Salida, regreso y descarga"

                )}

            </div>

        `);

        marker.bindTooltip(

            "Base logística",

            {

                direction: "bottom",

                offset: [0, 14]

            }

        );

        marker.addTo(context.markerLayer);

    }


    /* ======================================================
       07. RUTAS POR VIAJES
    ====================================================== */

    function drawRoutes(context, data, trips) {

        const byId = new Map(

            data.containers.map(

                container => [

                    container.id,

                    container

                ]

            )

        );

        const base = [

            data.base.lat,

            data.base.lon

        ];


        for (const trip of trips) {

            const coordinates = [

                base,

                ...trip.stops.map(stop => {

                    const container =
                        byId.get(stop.id);

                    if (!container) {

                        throw new Error(

                            `No se encuentra el contenedor ${stop.id}.`

                        );

                    }

                    return [

                        container.lat,

                        container.lon

                    ];

                }),

                base

            ];


            // Contorno blanco para facilitar la lectura.

            L.polyline(

                coordinates,

                {

                    pane: "routesPane",

                    color: "#ffffff",

                    weight: 7,

                    opacity: 0.85,

                    interactive: false

                }

            ).addTo(context.routeLayer);


            // Línea principal del viaje.
            // Representa la secuencia de recogida,
            // no un recorrido navegable por carretera.

            const line = L.polyline(

                coordinates,

                {

                    pane: "routesPane",

                    color: trip.color,

                    weight: 4,

                    opacity: 0.95,

                    lineJoin: "round"

                }

            );

            line.bindTooltip(`

                <strong>Viaje ${escape(trip.id)}</strong><br>

                ${format(trip.contenedores)} contenedores<br>

                ${format(trip.kg, 1)} kg previstos

            `, {

                sticky: true

            });

            line.addTo(context.routeLayer);

        }

    }


    /* ======================================================
       08. MARCADORES DE CONTENEDORES
    ====================================================== */

    function drawContainers(context, data, trips, driver) {

        const visibleStops = new Map();

        for (const trip of trips) {

            for (const stop of trip.stops) {

                visibleStops.set(

                    stop.id,

                    stop

                );

            }

        }


        // Dibujar primero los contenedores secundarios.
        // Después se representan las recogidas programadas
        // en una capa superior.

        const orderedContainers = [

            ...data.containers

        ].sort((a, b) =>

            Number(visibleStops.has(a.id)) -

            Number(visibleStops.has(b.id))

        );


        for (const container of orderedContainers) {

            const stop = visibleStops.get(

                container.id

            );


            // En la vista del conductor se muestran
            // únicamente las paradas asignadas.

            if (driver && !stop) continue;


            const level = DataService.getLevel(

                container.nivel_pct

            );

            const selected = Boolean(stop);

            const estimated =

                Number(data.scenario) === 2 ||

                container.nivel_imputado;

            const muted =

                trips.length !== data.trips.length &&

                !selected;


            const position = [

                container.lat,

                container.lon

            ];


            const marker = L.circleMarker(

                position,

                {

                    pane: selected

                        ? "selectedContainersPane"

                        : "containersPane",

                    radius: selected ? 9 : 6,

                    fillColor: level.color,

                    fillOpacity: muted ? 0.28 : 0.93,

                    color: container.recogido

                        ? "#243f36"

                        : estimated

                            ? "#65756e"

                            : "#ffffff",

                    weight: container.recogido ? 3 : 1.5,

                    dashArray: estimated ? "3 3" : null,

                    opacity: muted ? 0.5 : 1

                }

            );


            marker.bindPopup(

                driver

                    ? createDriverPopup(container, data)

                    : createPopup(container, data),

                {

                    maxWidth: 310

                }

            );


            if (selected) {

                // Guardar las paradas para colocar
                // sus etiquetas después del encuadre.

                context.stopLabels.push({

                    id: container.id,

                    orden: stop.orden,

                    viaje: stop.viaje,

                    latlng: L.latLng(position)

                });


                // Mostrar información breve al pasar
                // el cursor sobre el marcador.

                marker.bindTooltip(

                    `Parada ${escape(stop.orden)} · ` +

                    `${escape(container.id)}`,

                    {

                        direction: "auto",

                        permanent: false

                    }

                );

            } else {

                marker.bindTooltip(

                    `${escape(container.id)} · ` +

                    DataService.formatPercent(

                        container.nivel_pct

                    )

                );

            }

            marker.addTo(context.markerLayer);

        }

    }


    /* ======================================================
       09. LEYENDA DINÁMICA
    ====================================================== */

    function renderLegend(trips, data) {

        const element =

            document.getElementById("route-legend");

        if (!element) return;


        element.innerHTML = `

            ${trips.map(trip => `

                <span>

                    <i class="legend-line"

                       style="background:${trip.color}">

                    </i>

                    Viaje ${escape(trip.id)}

                </span>

            `).join("")}


            <span>

                <i class="legend-base"></i>

                Base logística

            </span>


            <span>

                <i class="legend-dot selected"></i>

                Recogida programada

            </span>


            <span>

                <i class="legend-dot estimated"></i>

                Nivel estimado

            </span>


            ${data.distribution.some(

                level =>

                    level.clase === "unknown" &&

                    level.cantidad > 0

            ) ? `

                <span>

                    <i class="legend-dot unknown"></i>

                    Sin dato válido

                </span>

            ` : ""}

        `;

    }


    /* ======================================================
       10. ACTUALIZACIÓN DEL MAPA
    ====================================================== */

    function render(id, data, selectedTrip = "all") {

        const context = createMap(id);

        const driver = id === "driver-map";


        const trips = data.trips.filter(

            trip =>

                selectedTrip === "all" ||

                String(trip.id) === String(selectedTrip)

        );


        // Limpiar la planificación anterior.

        context.routeLayer.clearLayers();

        context.markerLayer.clearLayers();

        context.labelLayer.clearLayers();

        context.stopLabels = [];

        context.basePosition = null;


        if (context.layoutFrame !== null) {

            cancelAnimationFrame(

                context.layoutFrame

            );

            context.layoutFrame = null;

        }


        // Representar la nueva planificación.

        drawRoutes(

            context,

            data,

            trips

        );

        drawContainers(

            context,

            data,

            trips,

            driver

        );

        drawBase(

            context,

            data

        );


        // Si hay un viaje seleccionado, centrar el mapa
        // en sus paradas y en la base logística.

        const ids = new Set(

            trips.flatMap(

                trip => trip.stops.map(

                    stop => stop.id

                )

            )

        );


        const locations = data.containers.filter(

            container =>

                (!driver && selectedTrip === "all") ||

                ids.has(container.id)

        );


        const points = [

            [

                data.base.lat,

                data.base.lon

            ],

            ...locations.map(container => [

                container.lat,

                container.lon

            ])

        ];


        context.bounds = L.latLngBounds(points);


        // Ajustar primero el encuadre y después distribuir
        // las etiquetas según la posición final del mapa.

        requestAnimationFrame(() => {

            fitMap(context);

        });


        if (!driver) {

            renderLegend(trips, data);

        }

    }


    /* ======================================================
       11. LIMPIEZA
    ====================================================== */

    function clear() {

        maps.forEach(context => {

            context.routeLayer.clearLayers();

            context.markerLayer.clearLayers();

            context.labelLayer.clearLayers();

            context.stopLabels = [];

            context.basePosition = null;

            context.bounds = null;


            if (context.layoutFrame !== null) {

                cancelAnimationFrame(

                    context.layoutFrame

                );

                context.layoutFrame = null;

            }

        });


        const legend =

            document.getElementById("route-legend");

        if (legend) {

            legend.replaceChildren();

        }

    }


    /* ======================================================
       12. INTERFAZ PÚBLICA
    ====================================================== */

    return Object.freeze({

        render,

        clear

    });

})();
