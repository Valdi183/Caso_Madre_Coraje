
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


        // Capas independientes para las rutas y los puntos.

        map.createPane("routesPane");
        map.getPane("routesPane").style.zIndex = 410;

        map.createPane("containersPane");
        map.getPane("containersPane").style.zIndex = 420;

        const routeLayer = L.layerGroup().addTo(map);

        const markerLayer = L.layerGroup().addTo(map);

        const context = {

            map,

            routeLayer,

            markerLayer,

            bounds: null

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

            if (warningVisible && !tiles.getContainer()
                ?.querySelector(".leaflet-tile:not(.leaflet-tile-loaded)")) {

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


        // El mapa se adapta al plegado del menú lateral.

        if (typeof ResizeObserver !== "undefined") {

            context.observer = new ResizeObserver(() => {

                if (map.getContainer().offsetWidth > 0) {

                    map.invalidateSize({
                        pan: false
                    });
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

        context.map.invalidateSize({
            pan: false
        });

        if (
            context.bounds &&
            context.bounds.isValid()
        ) {

            context.map.fitBounds(

                context.bounds,

                {
                    padding: [35, 35],
                    maxZoom: 15,
                    animate: false
                }

            );
        }
    }


    /* ======================================================
       03. INFORMACIÓN DEL CONTENEDOR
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
                    Math.min(container.nivel_pct, 100)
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

                        <h3>${escape(container.id)}</h3>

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

                    ${popupRow("Origen del nivel",
                        container.origen_nivel)}

                    ${popupRow("Estado", level.nombre)}

                    ${popupRow(
                        "Kg esperados",
                        container.kg_esperados === null
                            ? "—"
                            : `${format(container.kg_esperados, 1)} kg`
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

                    ${popupRow("Decisión", decision)}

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

                    ${data.scenario === 2 ? popupRow(
                        "Última recogida",
                        container.ultima_recogida || "—"
                    ) : ""}

                    ${data.scenario === 2 ? popupRow(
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

                <span>${escape(label)}</span>

                <strong>${escape(value)}</strong>

            </div>

        `;
    }


/* Información operativa para el conductor */

function createDriverPopup(container, data) {

    const stop = data.route.find(

        row => row.id === container.id

    );

    const level = DataService.getLevel(

        container.nivel_pct

    );

    const percentage = container.nivel_pct === null

        ? 0

        : Math.max(

            0,

            Math.min(container.nivel_pct, 100)

        );

    return `

        <div class="container-popup">

            <div class="popup-header">

                <div>

                    <h3>${escape(container.id)}</h3>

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
                            stop.kg_esperados, 1
                        )} kg`

                )}

                ${popupRow(

                    "Carga acumulada",

                    stop?.carga_acumulada == null

                        ? "—"

                        : `${format(
                            stop.carga_acumulada, 1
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
       04. BASE LOGÍSTICA
    ====================================================== */

    function drawBase(context, data) {

        const icon = L.divIcon({

            className: "custom-base-icon",

            html: '<div class="base-marker">B</div>',

            iconSize: [36, 36],

            iconAnchor: [18, 18],

            popupAnchor: [0, -18]

        });

        const marker = L.marker(

            [data.base.lat, data.base.lon],

            {
                icon,
                zIndexOffset: 1000
            }

        );

        marker.bindPopup(`

            <div class="container-popup">

                <div class="popup-header">
                    <div>
                        <h3>Base logística</h3>
                        <p>${escape(data.base.barrio)}</p>
                    </div>
                </div>

                <p>${escape(data.base.ubicacion)}</p>

                ${popupRow(
                    "Función",
                    "Salida, regreso y descarga"
                )}

            </div>

        `);

        marker.bindTooltip("Base logística");

        marker.addTo(context.markerLayer);
    }


    /* ======================================================
       05. RUTAS POR VIAJES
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

                    return [
                        container.lat,
                        container.lon
                    ];

                }),

                base

            ];

            // Contorno blanco para facilitar la lectura.

            L.polyline(coordinates, {

                pane: "routesPane",

                color: "#ffffff",

                weight: 7,

                opacity: 0.85,

                interactive: false

            }).addTo(context.routeLayer);


            // Línea principal del viaje.

            const line = L.polyline(coordinates, {

                pane: "routesPane",

                color: trip.color,

                weight: 4,

                opacity: 0.95,

                lineJoin: "round"

            });

            line.bindTooltip(`

                <strong>Viaje ${trip.id}</strong><br>

                ${trip.contenedores} contenedores<br>

                ${format(trip.kg, 1)} kg previstos

            `, {

                sticky: true

            });

            line.addTo(context.routeLayer);

        }
    }


    /* ======================================================
       06. MARCADORES DE CONTENEDORES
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

        for (const container of data.containers) {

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
                data.scenario === 2 ||
                container.nivel_imputado;

            const muted =
                trips.length !== data.trips.length &&
                !selected;

            const marker = L.circleMarker(

                [container.lat, container.lon],

                {

                    pane: "containersPane",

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

                // Número de parada según la hoja de ruta.

                marker.bindTooltip(

                    String(stop.orden),

                    {

                        permanent: true,

                        direction: "top",

                        offset: [0, -7],

                        className: "stop-number"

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
       07. LEYENDA DINÁMICA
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

                    Viaje ${trip.id}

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
       08. ACTUALIZACIÓN DEL MAPA
    ====================================================== */

    function render(id, data, selectedTrip = "all") {

        const context = createMap(id);

        const driver = id === "driver-map";

        const trips = data.trips.filter(

            trip =>

                selectedTrip === "all" ||

                String(trip.id) === selectedTrip

        );

        context.routeLayer.clearLayers();

        context.markerLayer.clearLayers();

        drawRoutes(context, data, trips);

        drawContainers(
            context, data, trips, driver
        );

        drawBase(context, data);


        // Si hay un viaje seleccionado, centramos
        // el mapa en sus paradas y en la base.

        const ids = new Set(

            trips.flatMap(
                trip => trip.stops.map(stop => stop.id)
            )

        );

        const locations = data.containers.filter(

            container =>

                (!driver && selectedTrip === "all") ||

                ids.has(container.id)

        );

        const points = [

            [data.base.lat, data.base.lon],

            ...locations.map(container => [

                container.lat,

                container.lon

            ])

        ];

        context.bounds = L.latLngBounds(points);

        requestAnimationFrame(() => {

            fitMap(context);

        });

        if (!driver) {
            renderLegend(trips, data);
        }
    }


    /* ======================================================
       09. LIMPIEZA
    ====================================================== */

    function clear() {

        maps.forEach(context => {

            context.routeLayer.clearLayers();

            context.markerLayer.clearLayers();

            context.bounds = null;

        });

        const legend =
            document.getElementById("route-legend");

        if (legend) {
            legend.replaceChildren();
        }
    }


    return Object.freeze({

        render,

        clear

    });

})();
