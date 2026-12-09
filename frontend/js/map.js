/* ==========================================================
   MADRE CORAJE | GESTIÓN LOGÍSTICA INTELIGENTE
   map.js - Cartografía, contenedores y rutas

   - Mapa base de OpenStreetMap aclarado y desaturado por CSS.
     Sin conexión se dibuja un fondo neutro y todo lo demás
     (rutas, contenedores, base) sigue funcionando.
   - Rutas por calles precalculadas (frontend/data/rutas);
     los tramos sin trazado se dibujan rectos y punteados.
   - Paradas numeradas: relleno = nivel de llenado,
     borde grueso del color del viaje = se recoge hoy.
========================================================== */

"use strict";

const MapService = (() => {

    const maps = new Map();
    const escape = DataService.escapeHTML;
    const format = DataService.formatNumber;

    let selectHandler = null;

    const reducedMotion = () =>
        window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

    const ICONS = {
        warehouse:
            '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" ' +
            'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
            '<path d="M18 21V10a1 1 0 0 0-1-1H7a1 1 0 0 0-1 1v11"/>' +
            '<path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8.35a2 2 0 0 1 1.26-1.86l8-3.2a2 2 0 0 1 1.48 0l8 3.2A2 2 0 0 1 22 8.35Z"/>' +
            '<path d="M6 13h12"/><path d="M6 17h12"/></svg>',
        arrow:
            '<svg viewBox="0 0 16 16" aria-hidden="true">' +
            '<path d="M4 3l6 5-6 5" fill="none" stroke="currentColor" stroke-width="2.6" ' +
            'stroke-linecap="round" stroke-linejoin="round"/></svg>'
    };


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

        // Mapa base de OpenStreetMap; el CSS lo aclara y desatura para que
        // destaquen rutas y contenedores (operations.css · .leaflet-tile-pane).
        const tiles = L.tileLayer(
            "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
            {
                maxZoom: 19,
                attribution:
                    '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
            }
        ).addTo(map);

        // Sin conexión: fondo neutro y un aviso discreto.
        const warning = L.control({ position: "bottomleft" });

        warning.onAdd = () => {
            const div = L.DomUtil.create("div", "map-warning");
            div.textContent = "Sin conexión: se muestra el recorrido sin mapa base.";
            return div;
        };

        let tileErrors = 0;
        let warningVisible = false;

        tiles.on("tileerror", () => {
            tileErrors += 1;
            if (tileErrors >= 4 && !warningVisible) {
                map.getContainer().classList.add("map-offline");
                warning.addTo(map);
                warningVisible = true;
            }
        });

        // Solo una tesela cargada de verdad indica que vuelve a haber conexión
        // («load» también se dispara cuando todas las teselas han fallado).
        tiles.on("tileload", () => {
            if (warningVisible) {
                map.getContainer().classList.remove("map-offline");
                warning.remove();
                warningVisible = false;
                tileErrors = 0;
            }
        });

        // Capas en orden: zona centro < rutas < flechas < contenedores < paradas.
        [
            ["zonePane", 390],
            ["routesPane", 410],
            ["arrowsPane", 415],
            ["containersPane", 420],
            ["stopsPane", 640]
        ].forEach(([name, z]) => {
            map.createPane(name);
            map.getPane(name).style.zIndex = z;
        });

        map.getPane("arrowsPane").style.pointerEvents = "none";

        const context = {
            id,
            map,
            zoneLayer: L.layerGroup().addTo(map),
            routeLayer: L.layerGroup().addTo(map),
            markerLayer: L.layerGroup().addTo(map),
            bounds: null,
            markers: new Map(),
            focusedId: null
        };

        // Botón para volver a encuadrar.
        const resetControl = L.control({ position: "topright" });

        resetControl.onAdd = () => {
            const button = L.DomUtil.create("button", "map-reset-button");
            button.type = "button";
            button.title = "Encuadrar la ruta";
            button.setAttribute("aria-label", "Encuadrar la ruta");
            button.innerHTML =
                '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" ' +
                'stroke-width="2" stroke-linecap="round" aria-hidden="true">' +
                '<path d="M3 7V5a2 2 0 0 1 2-2h2"/><path d="M17 3h2a2 2 0 0 1 2 2v2"/>' +
                '<path d="M21 17v2a2 2 0 0 1-2 2h-2"/><path d="M7 21H5a2 2 0 0 1-2-2v-2"/>' +
                '<circle cx="12" cy="12" r="3"/></svg>';
            L.DomEvent.disableClickPropagation(button);
            L.DomEvent.on(button, "click", () => {
                map.closePopup();
                fitMap(context, true);
            });
            return button;
        };

        resetControl.addTo(map);

        map.on("popupclose", () => setFocused(context, null));

        // El mapa se adapta al plegado del menú lateral o al cambio de vista.
        if (typeof ResizeObserver !== "undefined") {
            let lastWidth = 0;
            context.observer = new ResizeObserver(() => {
                const width = map.getContainer().offsetWidth;
                if (width > 0 && width !== lastWidth) {
                    const wasHidden = lastWidth === 0;
                    lastWidth = width;
                    map.invalidateSize({ pan: false });
                    if (wasHidden) fitMap(context);
                }
            });
            context.observer.observe(map.getContainer());
        }

        maps.set(id, context);

        return context;
    }


    /* ======================================================
       02. ENCUADRE
    ====================================================== */

    function fitMap(context, animate = false) {

        const map = context.map;
        const container = map.getContainer();

        if (!container.offsetWidth || !container.offsetHeight) {
            return;
        }

        map.invalidateSize({ pan: false });

        if (context.bounds?.isValid()) {
            const size = map.getSize();
            const padding = Math.max(28, Math.min(56, Math.round(Math.min(size.x, size.y) * 0.08)));
            map.fitBounds(context.bounds, {
                padding: [padding, padding],
                maxZoom: 15,
                animate: animate && !reducedMotion()
            });
        }
    }


    /* ======================================================
       03. FORMATOS
    ====================================================== */

    function formatDate(value) {
        const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value || "");
        return match ? `${match[3]}/${match[2]}/${match[1]}` : (value || "—");
    }

    function levelClass(container) {
        return DataService.getLevel(container.nivel_pct).clase;
    }

    function isEstimated(container, data) {
        return Number(data.scenario) === 2 || container.nivel_imputado;
    }


    /* ======================================================
       04. POPUP DEL CONTENEDOR (mismo contenido en las dos vistas)
    ====================================================== */

    function popupRow(label, value, extraClass = "") {
        return `
            <div class="popup-row ${extraClass}">
                <span>${escape(label)}</span>
                <strong>${value}</strong>
            </div>`;
    }

    function createPopup(container, data, stop, trip) {

        const level = DataService.getLevel(container.nivel_pct);
        const percentage = container.nivel_pct === null
            ? 0
            : Math.max(0, Math.min(container.nivel_pct, 100));

        const decisions = {
            obligatorio: ["Obligatoria", "red"],
            opcional: ["Opcional", "yellow"],
            no: ["No necesaria", "gray"]
        };
        const [decisionText, decisionColor] =
            decisions[container.decision] || ["—", "gray"];

        const status = container.aplazado
            ? `<span class="badge red">Aplazado</span>`
            : container.recogido
                ? `<span class="badge blue">Viaje ${escape(container.viaje ?? stop?.viaje ?? "")}` +
                  `${stop ? ` · parada ${escape(stop.orden)}` : ""}</span>`
                : `<span class="badge gray">No se recoge hoy</span>`;

        const nextDate = data.waste === "TEX" ? "mié 25/11" : "lun 30/11";

        const origin = Number(data.scenario) === 2
            ? "Estimado por el modelo"
            : container.nivel_imputado
                ? "Sensor sin lectura (imputado)"
                : "Lectura del sensor";

        const risk = container.p_desborde === null
            ? "—"
            : DataService.formatProbability(container.p_desborde);

        return `
            <div class="container-popup" ${trip ? `style="--trip-accent:${trip.color}"` : ""}>

                <div class="popup-header">
                    <div>
                        <h3>${escape(container.id)}</h3>
                        <p>${escape(container.barrio)} · ${escape(container.ubicacion)}</p>
                    </div>
                    ${status}
                </div>

                <div class="popup-level">
                    <span>Nivel de llenado<small>${escape(origin)}</small></span>
                    <strong style="color:${level.color}">
                        ${DataService.formatPercent(container.nivel_pct)}
                    </strong>
                </div>

                <div class="progress-track">
                    <div class="progress-fill ${level.clase}" style="width:${percentage}%"></div>
                </div>

                <div class="popup-details">
                    ${popupRow("Prob. de desbordar si no se recoge", escape(risk))}
                    ${popupRow(`Nivel previsto (${nextDate})`,
                        escape(DataService.formatPercent(container.nivel_proyectado_pct)))}
                    ${popupRow("Decisión", `<span class="badge ${decisionColor}">${decisionText}</span>`)}
                    ${popupRow("Kg esperados",
                        container.kg_esperados === null ? "—" : `${format(container.kg_esperados, 1)} kg`)}
                    ${stop ? popupRow("Hora de llegada", escape(stop.hora_llegada || "—")) : ""}
                    ${stop ? popupRow("Carga acumulada",
                        stop.carga_acumulada == null ? "—" : `${format(stop.carga_acumulada, 1)} kg`) : ""}
                    ${Number(data.scenario) === 2 ? popupRow("Última recogida",
                        escape(formatDate(container.ultima_recogida))) : ""}
                    ${Number(data.scenario) === 2 ? popupRow("Incertidumbre (σ log)",
                        container.sigma_log === null ? "—" : format(container.sigma_log, 3)) : ""}
                </div>

                ${container.zona_restringida ? `
                    <div class="popup-alert">
                        Zona centro: la recogida debe terminar antes de las 11:00.
                    </div>` : ""}

            </div>`;
    }


    /* ======================================================
       05. ZONA CENTRO (horario restringido)
       Envolvente convexa de los contenedores marcados como
       zona restringida, ampliada ligeramente: es orientativa.
    ====================================================== */

    function convexHull(points) {

        const pts = [...points].sort((a, b) => a[1] - b[1] || a[0] - b[0]);
        if (pts.length < 3) return pts;

        const cross = (o, a, b) =>
            (a[1] - o[1]) * (b[0] - o[0]) - (a[0] - o[0]) * (b[1] - o[1]);

        const lower = [];
        for (const p of pts) {
            while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
            lower.push(p);
        }
        const upper = [];
        for (const p of [...pts].reverse()) {
            while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
            upper.push(p);
        }
        return lower.slice(0, -1).concat(upper.slice(0, -1));
    }

    function drawRestrictedZone(context, data) {

        const hull = convexHull(data.restrictedPoints || []);
        if (hull.length < 3) return;

        const lat = hull.reduce((t, p) => t + p[0], 0) / hull.length;
        const lon = hull.reduce((t, p) => t + p[1], 0) / hull.length;
        // Se amplía un 25 % y ~120 m para que los contenedores queden dentro.
        const ring = hull.map(([a, b]) => {
            const dLat = a - lat;
            const dLon = b - lon;
            const norm = Math.hypot(dLat, dLon) || 1;
            return [
                lat + dLat * 1.25 + (dLat / norm) * 0.0011,
                lon + dLon * 1.25 + (dLon / norm) * 0.0013
            ];
        });

        L.polygon(ring, {
            pane: "zonePane",
            color: "#b7791f",
            weight: 1.5,
            dashArray: "6 6",
            fillColor: "#f6c453",
            fillOpacity: 0.12
        })
            .bindTooltip("Zona centro: recogida entre las 08:00 y las 11:00", {
                sticky: true,
                className: "zone-tooltip"
            })
            .addTo(context.zoneLayer);
    }


    /* ======================================================
       06. BASE LOGÍSTICA
    ====================================================== */

    function drawBase(context, data) {

        const icon = L.divIcon({
            className: "base-pin-icon",
            html: `<div class="base-pin">${ICONS.warehouse}</div>`,
            iconSize: [36, 36],
            iconAnchor: [18, 18],
            popupAnchor: [0, -18]
        });

        const marker = L.marker([data.base.lat, data.base.lon], {
            icon,
            pane: "stopsPane",
            zIndexOffset: 3000,
            title: "Base logística",
            alt: "Base logística",
            keyboard: true
        });

        marker.bindPopup(`
            <div class="container-popup">
                <div class="popup-header">
                    <div>
                        <h3>Base logística</h3>
                        <p>${escape(data.base.barrio)}</p>
                    </div>
                    <span class="badge blue">Salida y descarga</span>
                </div>
                <p class="popup-text">${escape(data.base.ubicacion)}</p>
                ${popupRow("Descarga", `${data.waste === "TEX" ? 20 : 15} min al final de cada viaje`)}
            </div>`, { maxWidth: 300 });

        marker.bindTooltip("Base logística · " + escape(data.base.barrio), {
            direction: "top",
            offset: [0, -18]
        });

        marker.addTo(context.markerLayer);
    }


    /* ======================================================
       07. RUTAS POR VIAJE (por calles o rectas)
    ====================================================== */

    function pixelAngle(map, a, b) {
        const pa = map.options.crs.latLngToPoint(L.latLng(a), 15);
        const pb = map.options.crs.latLngToPoint(L.latLng(b), 15);
        return Math.atan2(pb.y - pa.y, pb.x - pa.x) * 180 / Math.PI;
    }

    // Punto a mitad de recorrido de una línea y su dirección.
    function midpoint(map, coords) {

        const crs = map.options.crs;
        const pts = coords.map(c => crs.latLngToPoint(L.latLng(c), 15));
        const seg = [];
        let total = 0;

        for (let i = 1; i < pts.length; i++) {
            const d = pts[i].distanceTo(pts[i - 1]);
            seg.push(d);
            total += d;
        }

        if (total < 30) return null; // tramo demasiado corto para una flecha

        let target = total / 2;

        for (let i = 0; i < seg.length; i++) {
            if (target <= seg[i] && seg[i] > 0) {
                const t = target / seg[i];
                const p = L.point(
                    pts[i].x + (pts[i + 1].x - pts[i].x) * t,
                    pts[i].y + (pts[i + 1].y - pts[i].y) * t
                );
                return {
                    latlng: crs.pointToLatLng(p, 15),
                    angle: pixelAngle(map, coords[i], coords[i + 1])
                };
            }
            target -= seg[i];
        }
        return null;
    }

    function drawRoutes(context, trips) {

        const map = context.map;

        for (const trip of trips) {

            for (const leg of trip.legs || []) {

                const straight = leg.source !== "calle";

                // Contorno blanco para que la línea se lea sobre el mapa.
                L.polyline(leg.coordinates, {
                    pane: "routesPane",
                    color: "#ffffff",
                    weight: 8,
                    opacity: 0.9,
                    lineJoin: "round",
                    lineCap: "round",
                    interactive: false
                }).addTo(context.routeLayer);

                const line = L.polyline(leg.coordinates, {
                    pane: "routesPane",
                    color: trip.color,
                    weight: 4.5,
                    opacity: 0.95,
                    lineJoin: "round",
                    lineCap: "round",
                    dashArray: straight ? "1 9" : null
                });

                line.bindTooltip(
                    `<strong>Viaje ${escape(trip.id)}</strong> · ` +
                    `${leg.from === "BASE" ? "Base" : escape(leg.from)} → ` +
                    `${leg.to === "BASE" ? "Base" : escape(leg.to)}` +
                    (straight ? "<br><small>Tramo sin trazado por calles</small>" : ""),
                    { sticky: true }
                );

                line.addTo(context.routeLayer);

                // Flecha de sentido en la mitad del tramo.
                const mid = midpoint(map, leg.coordinates);

                if (mid) {
                    L.marker(mid.latlng, {
                        pane: "arrowsPane",
                        interactive: false,
                        keyboard: false,
                        icon: L.divIcon({
                            className: "route-arrow-icon",
                            html: `<span class="route-arrow" style="color:${trip.color};` +
                                  `transform:rotate(${mid.angle.toFixed(1)}deg)">${ICONS.arrow}</span>`,
                            iconSize: [18, 18],
                            iconAnchor: [9, 9]
                        })
                    }).addTo(context.routeLayer);
                }
            }
        }
    }


    /* ======================================================
       08. CONTENEDORES Y PARADAS
    ====================================================== */

    function setFocused(context, id) {

        if (context.focusedId) {
            context.markers.get(context.focusedId)?.getElement?.()
                ?.querySelector(".stop-pin")?.classList.remove("is-focused");
        }

        context.focusedId = id;

        if (id) {
            context.markers.get(id)?.getElement?.()
                ?.querySelector(".stop-pin")?.classList.add("is-focused");
        }
    }

    function drawContainers(context, data, trips, driver) {

        const stopTrip = new Map();
        for (const trip of trips) {
            for (const stop of trip.stops) {
                stopTrip.set(stop.id, { stop, trip });
            }
        }

        const filtered = trips.length !== data.trips.length;

        // 1) Contenedores que no son parada visible: puntos pequeños.
        for (const container of data.containers) {

            if (stopTrip.has(container.id)) continue;

            const level = DataService.getLevel(container.nivel_pct);
            const muted = driver || filtered;

            const marker = L.circleMarker([container.lat, container.lon], {
                pane: "containersPane",
                radius: driver ? 4.5 : 6,
                fillColor: level.color,
                fillOpacity: muted ? 0.45 : 0.9,
                color: container.recogido ? "#26364d" : "#ffffff",
                weight: container.recogido ? 2.5 : 1.5,
                opacity: muted ? 0.6 : 1
            });

            marker.bindPopup(createPopup(container, data, null, null), { maxWidth: 320, autoPanPadding: [24, 24] });
            marker.bindTooltip(
                `${escape(container.id)} · ${DataService.formatPercent(container.nivel_pct)}`
            );
            marker.on("click", () => selectHandler?.(container.id, context.id));
            marker.addTo(context.markerLayer);
            context.markers.set(container.id, marker);
        }

        // 2) Paradas de la ruta: marcador numerado.
        for (const [id, { stop, trip }] of stopTrip) {

            const container = data.containers.find(c => c.id === id);
            if (!container) {
                throw new Error(`No se encuentra el contenedor ${id}.`);
            }

            const estimated = isEstimated(container, data);
            const order = stop.orden ?? "";

            const icon = L.divIcon({
                className: "stop-pin-icon",
                html: `
                    <div class="stop-pin level-${levelClass(container)}${estimated ? " is-estimated" : ""}"
                         style="--trip:${trip.color}">
                        <span>${escape(order)}</span>
                    </div>`,
                iconSize: [30, 30],
                iconAnchor: [15, 15],
                popupAnchor: [0, -16]
            });

            const marker = L.marker([container.lat, container.lon], {
                icon,
                pane: "stopsPane",
                zIndexOffset: 1000 - Number(order || 0),
                title: `Parada ${order} · ${container.id}`,
                alt: `Parada ${order} · ${container.id}`,
                keyboard: true,
                riseOnHover: true
            });

            marker.bindPopup(createPopup(container, data, stop, trip), { maxWidth: 320, autoPanPadding: [24, 24] });
            marker.bindTooltip(
                `<strong>${escape(order)}. ${escape(container.id)}</strong> · ${escape(stop.hora_llegada || "")}`,
                { direction: "top", offset: [0, -14] }
            );

            marker.on("click", () => {
                setFocused(context, id);
                selectHandler?.(id, context.id);
            });

            marker.addTo(context.markerLayer);
            context.markers.set(id, marker);
        }
    }


    /* ======================================================
       09. LEYENDA Y NOTA
    ====================================================== */

    function renderLegend(elementId, data, trips) {

        const element = document.getElementById(elementId);
        if (!element) return;

        const straight = trips.some(trip => (trip.legs || []).some(leg => leg.source !== "calle"));
        const unknown = data.distribution.some(l => l.clase === "unknown" && l.cantidad > 0);

        element.innerHTML = `
            <div class="legend-group" aria-label="Nivel de llenado">
                <span class="legend-title">Nivel</span>
                <span><i class="legend-dot low"></i>&lt; 50 %</span>
                <span><i class="legend-dot medium"></i>50–75 %</span>
                <span><i class="legend-dot high"></i>75–90 %</span>
                <span><i class="legend-dot critical"></i>≥ 90 %</span>
                ${unknown ? '<span><i class="legend-dot unknown"></i>Sin dato</span>' : ""}
            </div>
            <div class="legend-group" aria-label="Ruta">
                <span class="legend-title">Ruta</span>
                ${trips.map(trip => `
                    <span><i class="legend-line" style="background:${trip.color}"></i>Viaje ${escape(trip.id)}</span>
                `).join("")}
                ${straight ? '<span><i class="legend-line is-straight"></i>Tramo recto</span>' : ""}
                <span><i class="legend-stop"></i>Parada (borde grueso: se recoge)</span>
                ${Number(data.scenario) === 2 || data.containers.some(c => c.nivel_imputado)
                    ? '<span><i class="legend-stop is-estimated"></i>Nivel estimado</span>' : ""}
                <span><i class="legend-base"></i>Base</span>
                <span><i class="legend-zone"></i>Zona centro</span>
            </div>`;
    }

    function renderNote(elementId, data, trips) {

        const element = document.getElementById(elementId);
        if (!element) return;

        const kmModel = data.summary.km;
        const allStreet = trips.length && trips.every(t => t.km_calle !== null);
        const kmStreet = trips.reduce((t, trip) => t + (trip.km_calle || 0), 0);
        const filtered = trips.length !== data.trips.length;

        const official = filtered
            ? "Los km y costes oficiales son los del modelo para toda la jornada"
            : `Distancia oficial del modelo: ${format(kmModel, 2)} km`;

        element.innerHTML = allStreet
            ? `<i data-lucide="info"></i><span>Trazado por calles orientativo (OpenStreetMap, ` +
              `${format(kmStreet, 1)} km${filtered ? " en los viajes mostrados" : ""}). ` +
              `${official}; los km por calle no se usan en los cálculos.</span>`
            : `<i data-lucide="info"></i><span>Las líneas unen las paradas en orden de visita` +
              `${trips.some(t => t.streetLegs) ? " (por calles donde hay trazado; punteadas, en línea recta)" : ""}. ` +
              `${official}.</span>`;
    }


    /* ======================================================
       10. RENDERIZADO
    ====================================================== */

    function render(id, data, selectedTrip = "all", options = {}) {

        const context = createMap(id);
        const driver = id === "driver-map";

        const trips = data.trips.filter(trip =>
            selectedTrip === "all" || String(trip.id) === String(selectedTrip)
        );

        context.map.closePopup();
        context.zoneLayer.clearLayers();
        context.routeLayer.clearLayers();
        context.markerLayer.clearLayers();
        context.markers = new Map();
        context.focusedId = null;

        const showZone = !driver || trips.some(trip =>
            trip.stops.some(stop => data.containers.find(c => c.id === stop.id)?.zona_restringida)
        );

        if (showZone) drawRestrictedZone(context, data);

        drawRoutes(context, trips);
        drawContainers(context, data, trips, driver);
        drawBase(context, data);

        // Encuadre: toda la red (delegada) o la ruta visible (conductor / viaje elegido).
        const points = [[data.base.lat, data.base.lon]];

        if (!driver && selectedTrip === "all") {
            data.containers.forEach(c => points.push([c.lat, c.lon]));
        }

        trips.forEach(trip => (trip.legs || []).forEach(leg => points.push(...leg.coordinates)));

        context.bounds = L.latLngBounds(points);

        requestAnimationFrame(() => fitMap(context));

        if (options.legend) renderLegend(options.legend, data, trips);
        if (options.note) renderNote(options.note, data, trips);
    }


    /* ======================================================
       11. SELECCIÓN DESDE FUERA (lista ↔ mapa)
    ====================================================== */

    function focusStop(id, containerId) {

        const context = maps.get(id);
        const marker = context?.markers.get(containerId);
        if (!marker) return;

        const map = context.map;
        const target = marker.getLatLng();
        const zoom = Math.max(map.getZoom(), 15);

        setFocused(context, containerId);

        if (reducedMotion()) {
            map.setView(target, zoom, { animate: false });
            marker.openPopup();
        } else {
            map.once("moveend", () => marker.openPopup());
            map.flyTo(target, zoom, { duration: 0.5 });
        }
    }

    function onSelect(handler) {
        selectHandler = handler;
    }


    /* ======================================================
       12. LIMPIEZA
    ====================================================== */

    function clear() {
        maps.forEach(context => {
            context.zoneLayer.clearLayers();
            context.routeLayer.clearLayers();
            context.markerLayer.clearLayers();
            context.markers = new Map();
            context.bounds = null;
            context.focusedId = null;
        });
        ["map-legend", "driver-map-legend", "map-note", "driver-map-note"]
            .forEach(id => document.getElementById(id)?.replaceChildren());
    }


    return Object.freeze({
        render,
        focusStop,
        onSelect,
        clear
    });

})();
