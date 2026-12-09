
/* ==========================================================
   MADRE CORAJE | GESTIÓN LOGÍSTICA INTELIGENTE
   data.js - Carga y tratamiento de datos
========================================================== */

"use strict";

const DataService = (() => {

    /* ======================================================
       01. CONFIGURACIÓN
    ====================================================== */

    const ROOT = "../";

    const CONFIG = Object.freeze({

        fecha: "2026-11-23",

        escenarios: {
            1: "Con sensores",
            2: "Sin sensores"
        },

        residuos: {
            TEX: {
                nombre: "Textil",
                vehiculo: "Camión",
                capacidadVehiculo: 1400,
                capacidadContenedor: 220,
                descargaMin: 20,
                vaciadoMin: 6
            },

            ACE: {
                nombre: "Aceite",
                vehiculo: "Furgoneta",
                capacidadVehiculo: 600,
                capacidadContenedor: 130,
                descargaMin: 15,
                vaciadoMin: 4
            }
        },

        niveles: [
            {
                nombre: "Bajo",
                max: 50,
                color: "#2f9e68",
                clase: "low"
            },
            {
                nombre: "Moderado",
                max: 75,
                color: "#e5b82a",
                clase: "medium"
            },
            {
                nombre: "Alto",
                max: 90,
                color: "#ec8530",
                clase: "high"
            },
            {
                nombre: "Crítico",
                max: Infinity,
                color: "#d63c3c",
                clase: "critical"
            }
        ],

        // Colores de viaje: distintos de los del nivel de llenado
        // (verde, amarillo, naranja, rojo) para no confundirlos.
        coloresViajes: [
            "#1f5fbf",
            "#8a3ffc",
            "#00838f",
            "#c2185b",
            "#4e5d78",
            "#6d4c41"
        ]

    });

    // Evita descargar repetidamente los mismos archivos.
    const cache = new Map();


    /* ======================================================
       02. CONVERSIÓN DE VALORES
    ====================================================== */

    function number(value) {

        if (
            value === null ||
            value === undefined ||
            String(value).trim() === ""
        ) {
            return null;
        }

        const result = Number(value);

        return Number.isFinite(result) ? result : null;
    }


    function boolean(value) {

        return ["true", "1", "si", "sí", "yes"]
            .includes(
                String(value).trim().toLowerCase()
            );
    }


    function text(value) {

        return value === null || value === undefined
            ? ""
            : String(value).trim();
    }


    /* ======================================================
       03. FORMATO DE PRESENTACIÓN
    ====================================================== */

    function formatNumber(value, decimals = 0) {

        const n = number(value);

        if (n === null) return "—";

        return new Intl.NumberFormat("de-DE", {
            minimumFractionDigits: decimals,
            maximumFractionDigits: decimals,
            useGrouping: true
        }).format(n);;
    }


    function formatMoney(value) {

        const n = number(value);

        if (n === null) return "—";

        return new Intl.NumberFormat("es-ES", {
            style: "currency",
            currency: "EUR"
        }).format(n);
    }


    function formatPercent(value, decimals = 1) {

        const n = number(value);

        if (n === null) return "—";

        return `${formatNumber(n, decimals)} %`;
    }


    function formatProbability(value, decimals = 1) {

        const n = number(value);

        if (n === null) return "—";

        return formatPercent(n * 100, decimals);
    }


    function escapeHTML(value) {

        const element = document.createElement("div");

        element.textContent = text(value);

        return element.innerHTML;
    }


    /* ======================================================
       04. LECTURA DE ARCHIVOS CSV
    ====================================================== */

    async function readCSV(path, requiredColumns = []) {

        if (!cache.has(path)) {

            const request = (async () => {

                const response = await fetch(ROOT + path);

                if (!response.ok) {
                    throw new Error(
                        `No se pudo cargar ${path} ` +
                        `(HTTP ${response.status})`
                    );
                }

                const content = await response.text();

                if (typeof Papa === "undefined") {
                    throw new Error(
                        "No se ha cargado Papa Parse."
                    );
                }

                const result = Papa.parse(content, {

                    header: true,

                    skipEmptyLines: "greedy",

                    dynamicTyping: false,

                    transformHeader: header =>
                        header.replace(/^\uFEFF/, "").trim()

                });

                if (result.errors.length > 0) {

                    console.error(
                        `Errores de lectura en ${path}`,
                        result.errors
                    );

                    throw new Error(
                        `El CSV ${path} contiene errores.`
                    );
                }

                return {
                    rows: result.data,
                    fields: result.meta.fields || []
                };

            })();

            cache.set(path, request);

        }

        let result;

        try {

            result = await cache.get(path);

        } catch (error) {

            cache.delete(path);

            throw error;
        }

        const missing = requiredColumns.filter(
            column => !result.fields.includes(column)
        );

        if (missing.length > 0) {

            throw new Error(
                `Faltan columnas en ${path}: ` +
                missing.join(", ")
            );
        }

        return result.rows;
    }


    /* ======================================================
       05. CONTENEDORES ORIGINALES Y BASE
    ====================================================== */

    async function loadContainers() {

        const rows = await readCSV(
            "data/raw/contenedores.csv",
            ["id", "tipo", "lat", "lon", "capacidad_kg"]
        );

        return rows.map(row => ({

            ...row,

            id: text(row.id),
            tipo: text(row.tipo),
            barrio: text(row.barrio),
            ubicacion: text(row.ubicacion),

            lat: number(row.lat),
            lon: number(row.lon),

            capacidad_kg: number(row.capacidad_kg),

            zona_restringida:
                boolean(row.zona_restringida)

        }));
    }


    /* ======================================================
       06. ESTADO DE LOS CONTENEDORES
    ====================================================== */

    async function loadState(scenario, waste) {

        const path =
            `outputs/escenario${scenario}/estado_${waste}.csv`;

        const rows = await readCSV(path, [

            "id",
            "tipo",
            "lat",
            "lon",
            "nivel_pct",
            "recogido",
            "viaje",
            "aplazado",
            "p_desborde",
            "nivel_proyectado_pct",
            "desborde_esperado"

        ]);

        return rows.map(row => ({

            ...row,

            id: text(row.id),
            tipo: text(row.tipo),
            barrio: text(row.barrio),
            ubicacion: text(row.ubicacion),

            lat: number(row.lat),
            lon: number(row.lon),

            nivel_pct: number(row.nivel_pct),

            nivel_proyectado_pct:
                number(row.nivel_proyectado_pct),

            nivel_mediana_pct:
                number(row.nivel_mediana_pct),

            ritmo_pct_dia:
                number(row.ritmo_pct_dia),

            sigma_pct: number(row.sigma_pct),
            sigma_log: number(row.sigma_log),

            p_desborde: number(row.p_desborde),

            p_lleno_ya: number(row.p_lleno_ya),

            kg_esperados:
                number(row.kg_esperados),

            desborde_esperado:
                number(row.desborde_esperado),

            zona_restringida:
                boolean(row.zona_restringida),

            nivel_imputado:
                boolean(row.nivel_imputado),

            recogido: boolean(row.recogido),

            aplazado: boolean(row.aplazado),

            viaje: number(row.viaje),

            decision: text(row.decision),

            ultima_recogida:
                text(row.ultima_recogida),

            // Diferencia entre medición e imputación.
            origen_nivel:
                Number(scenario) === 2
                    ? "Estimación del modelo"
                    : boolean(row.nivel_imputado)
                        ? "Lectura imputada"
                        : "Lectura del sensor"

        }));
    }


    /* ======================================================
       07. HOJA DE RUTA DEL CONDUCTOR
    ====================================================== */

    async function loadRoute(scenario, waste) {

        const path =
            `outputs/escenario${scenario}/hoja_ruta_${waste}.csv`;

        const rows = await readCSV(path, [

            "orden",
            "viaje",
            "id",
            "barrio",
            "hora_llegada",
            "kg_esperados",
            "carga_acumulada"

        ]);

        return rows.map(row => ({

            orden: number(row.orden),

            viaje: number(row.viaje),

            id: text(row.id),

            barrio: text(row.barrio),

            hora_llegada: text(row.hora_llegada),

            kg_esperados: number(row.kg_esperados),

            carga_acumulada:
                number(row.carga_acumulada),

            es_base: text(row.id).startsWith("BASE")

        }));
    }


    /* ======================================================
       08. INDICADORES DIARIOS
    ====================================================== */

    async function loadSummary(scenario, waste) {

        const rows = await readCSV(

            `outputs/escenario${scenario}/resumen.csv`,

            [
                "tipo",
                "contenedores",
                "kg",
                "km",
                "hora_fin",
                "coste_total",
                "desbordes_esperados"
            ]

        );

        const row = rows.find(
            item => item.tipo === waste
        );

        if (!row) {

            throw new Error(
                `No existe resumen para ${waste}.`
            );
        }

        return {

            tipo: text(row.tipo),

            contenedores: number(row.contenedores),

            viajes: number(row.viajes),

            kg: number(row.kg),

            km: number(row.km),

            hora_fin: text(row.hora_fin),

            coste_km: number(row.coste_km),

            coste_conductor:
                number(row.coste_conductor),

            coste_total: number(row.coste_total),

            aplazados: number(row.aplazados),

            desbordes_esperados:
                number(row.desbordes_esperados),

            coste_desbordes_esperado:
                number(row.coste_desbordes_esperado),

            obligatorios:
                number(row.obligatorios),

            opcionales_recogidos:
                number(row.opcionales_recogidos)

        };
    }


    /* ======================================================
       08b. TRAZADO POR CALLES (opcional)
       GeoJSON precalculado con scripts/trazado_calles.py.
       Si no existe o no coincide con la hoja de ruta, cada
       tramo se dibuja como línea recta.
    ====================================================== */

    async function loadStreetRoutes(scenario, waste) {

        const path = `frontend/data/rutas/escenario${scenario}_${waste}.geojson`;

        try {
            const response = await fetch(ROOT + path);
            if (!response.ok) return null;
            const geojson = await response.json();
            return Array.isArray(geojson?.features) ? geojson : null;
        } catch (error) {
            console.warn(`Trazado por calles no disponible (${path}).`, error);
            return null;
        }
    }


    function attachStreetLegs(trips, containers, base, geojson) {

        const position = new Map(containers.map(c => [c.id, [c.lat, c.lon]]));
        position.set("BASE", [base.lat, base.lon]);

        const features = geojson?.features || [];

        for (const trip of trips) {

            const sequence = ["BASE", ...trip.stops.map(stop => stop.id), "BASE"];
            let kmStreet = 0;
            let streetLegs = 0;

            trip.legs = sequence.slice(0, -1).map((from, index) => {

                const to = sequence[index + 1];
                const feature = features.find(f =>
                    Number(f.properties?.viaje) === Number(trip.id) &&
                    f.properties?.desde === from &&
                    f.properties?.hasta === to
                );
                const street = feature?.properties?.fuente === "calle" &&
                    feature.geometry?.coordinates?.length > 1;

                if (street) {
                    streetLegs += 1;
                    kmStreet += Number(feature.properties.km_calle) || 0;
                }

                return {
                    from,
                    to,
                    source: street ? "calle" : "recta",
                    // GeoJSON guarda [lon, lat]; Leaflet usa [lat, lon].
                    coordinates: street
                        ? feature.geometry.coordinates.map(([lon, lat]) => [lat, lon])
                        : [position.get(from), position.get(to)]
                };
            });

            trip.streetLegs = streetLegs;
            trip.km_calle = streetLegs === trip.legs.length ? kmStreet : null;
        }
    }


    /* ======================================================
       09. AGRUPACIÓN DE VIAJES
    ====================================================== */

    function groupTrips(route, waste) {

        const groups = new Map();

        for (const row of route) {

            if (row.viaje === null) continue;

            if (!groups.has(row.viaje)) {

                groups.set(row.viaje, []);
            }

            groups.get(row.viaje).push(row);
        }

        return Array.from(groups.entries())

            .sort(([a], [b]) => a - b)

            .map(([id, rows], index) => {

                const stops = rows

                    .filter(row => !row.es_base)

                    .sort((a, b) => a.orden - b.orden);

                const discharge = rows.find(
                    row => row.es_base
                );

                const kg = stops.reduce(

                    (total, row) =>
                        total + (row.kg_esperados ?? 0),

                    0
                );

                const capacity =
                    CONFIG.residuos[waste].capacidadVehiculo;

                return {

                    id,

                    color: CONFIG.coloresViajes[
                        index % CONFIG.coloresViajes.length
                    ],

                    rows,

                    stops,

                    discharge,

                    contenedores: stops.length,

                    kg,

                    capacidad: capacity,

                    ocupacion: kg / capacity * 100,

                    primera_llegada:
                        stops[0]?.hora_llegada || "",

                    // Salida: 08:00 el primer viaje; los siguientes,
                    // al terminar la descarga del viaje anterior.
                    salida: "",

                    llegada_base:
                        discharge?.hora_llegada || ""

                };
            });
    }


    function addMinutes(time, minutes) {
        const match = /^(\d{1,2}):(\d{2})$/.exec(String(time || "").trim());
        if (!match) return "";
        const total = Number(match[1]) * 60 + Number(match[2]) + minutes;
        return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
    }


    function setDepartures(trips, waste) {
        const discharge = CONFIG.residuos[waste].descargaMin;
        trips.forEach((trip, index) => {
            const previous = trips[index - 1]?.discharge?.hora_llegada;
            trip.salida = index === 0
                ? "08:00"
                : previous ? addMinutes(previous, discharge) : "";
        });
        return trips;
    }


    /* ======================================================
       10. CATEGORÍAS DE LLENADO
    ====================================================== */

    function getLevel(value) {

        const level = number(value);

        if (level === null || level < 0 || level > 100) {

            return {
                nombre: "Sin dato válido",
                color: "#9aa6b6",
                clase: "unknown"
            };
        }

        return CONFIG.niveles.find(
            item => level < item.max
        );
    }


    function getDistribution(containers) {

        const categories = [

            ...CONFIG.niveles,

            {
                nombre: "Sin dato válido",
                color: "#9aa6b6",
                clase: "unknown"
            }

        ];

        return categories.map(level => {

            const count = containers.filter(

                container =>
                    getLevel(container.nivel_pct).clase
                    === level.clase

            ).length;

            return {

                ...level,

                cantidad: count,

                porcentaje: containers.length
                    ? count / containers.length * 100
                    : 0

            };
        });
    }


    /* ======================================================
       11. VALIDACIÓN DE LOS DATOS DEL FRONT
    ====================================================== */

    function validateData(data) {

        const errors = [];

        const ids = data.containers.map(
            container => container.id
        );

        const idSet = new Set(ids);

        if (ids.length !== idSet.size) {

            errors.push(
                "Existen identificadores duplicados."
            );
        }

        if (!data.base) {

            errors.push(
                "No se ha encontrado la base logística."
            );
        }

        const locations = [
            ...data.containers,
            ...(data.base ? [data.base] : [])
        ];

        for (const container of locations) {

            if (

                container.lat === null ||

                container.lon === null ||

                Math.abs(container.lat) > 90 ||

                Math.abs(container.lon) > 180

            ) {

                errors.push(
                    `Coordenadas inválidas: ${container.id}`
                );
            }
        }

        const routeStops = data.route.filter(
            row => !row.es_base
        );

        const routeIds = routeStops.map(
            row => row.id
        );

        for (const id of routeIds) {

            if (!idSet.has(id)) {

                errors.push(
                    `Contenedor desconocido en ruta: ${id}`
                );
            }
        }

        if (
            routeIds.length !== new Set(routeIds).size
        ) {

            errors.push(
                "Hay contenedores repetidos en la ruta."
            );
        }

        if (
            routeStops.length !== data.summary.contenedores
        ) {

            errors.push(
                "La hoja de ruta no coincide con el resumen."
            );
        }

        const selected = data.containers.filter(
            container => container.recogido
        );

        if (

            selected.length !== routeIds.length ||

            selected.some(
                container => !routeIds.includes(container.id)
            )

        ) {

            errors.push(
                "La selección de contenedores no coincide " +
                "con la hoja de ruta."
            );
        }

        for (const trip of data.trips) {

            if (!trip.discharge) {

                errors.push(
                    `El viaje ${trip.id} no tiene descarga.`
                );
            }

            if (trip.kg > trip.capacidad + 0.1) {

                errors.push(
                    `El viaje ${trip.id} supera la capacidad.`
                );
            }
        }

        return errors;
    }


    /* ======================================================
       12. CARGA COMPLETA DE UN ESCENARIO
    ====================================================== */

    async function load(scenario, waste) {

        scenario = Number(scenario);

        if (![1, 2].includes(scenario)) {

            throw new Error("Escenario no válido.");
        }

        if (!["TEX", "ACE"].includes(waste)) {

            throw new Error("Residuo no válido.");
        }

        const [
            original,
            containers,
            route,
            summary,

            streetRoutes
        ] = await Promise.all([

            loadContainers(),

            loadState(scenario, waste),

            loadRoute(scenario, waste),

            loadSummary(scenario, waste),

            loadStreetRoutes(scenario, waste)

        ]);

        const base = original.find(
            container => container.id === "BASE"
        );

        const originalById = new Map(
            original.map(container => [
                container.id,
                container
            ])
        );

        const mergedContainers = containers.map(
            container => ({

                ...originalById.get(container.id),

                ...container

            })
        );

        const data = {

            scenario,

            waste,

            config: CONFIG.residuos[waste],

            base,

            containers: mergedContainers,

            route,

            summary,

            trips: setDepartures(groupTrips(route, waste), waste),

            // Contenedores de la zona centro (ambos residuos):
            // sirven para dibujar el área con horario restringido.
            restrictedPoints: original
                .filter(c => c.id !== "BASE" && c.zona_restringida)
                .map(c => [c.lat, c.lon]),

            distribution:
                getDistribution(mergedContainers),

            postponed: mergedContainers.filter(
                container => container.aplazado
            ),

            selected: mergedContainers.filter(
                container => container.recogido
            )

        };

        attachStreetLegs(
            data.trips,
            data.containers,
            base,
            streetRoutes
        );

        data.streetRoutesAvailable = data.trips.length > 0 &&
            data.trips.every(trip => trip.streetLegs === trip.legs.length);

        data.errors = validateData(data);

        if (data.errors.length > 0) {

            throw new Error(
                data.errors.join(" | ")
            );
        }

        return data;
    }


    /* ======================================================
       13. RESULTADOS ECONÓMICOS
    ====================================================== */

    async function loadEconomics() {

        const [
            daily,
            annual,
            multiseed,
            estimation
        ] = await Promise.all([

            readCSV(
                "outputs/economia/mismo_dia_23nov.csv"
            ),

            readCSV(
                "outputs/economia/anual.csv"
            ),

            readCSV(
                "outputs/economia/multisemilla/anual_media.csv"
            ),

            readCSV(
                "outputs/economia/error_estimacion_23nov.csv"
            )

        ]);

        return {

            daily,

            annual,

            multiseed,

            estimation

        };
    }


    /* ======================================================
       14. FUNCIONES PÚBLICAS
    ====================================================== */

    return Object.freeze({

        CONFIG,

        load,

        loadEconomics,

        loadContainers,

        getLevel,

        getDistribution,

        formatNumber,

        formatMoney,

        formatPercent,

        formatProbability,

        escapeHTML,

        number,

        boolean,

        clearCache: () => cache.clear()

    });

})();
