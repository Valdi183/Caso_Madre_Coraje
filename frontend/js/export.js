/* ==========================================================
   MADRE CORAJE | GESTIÓN LOGÍSTICA INTELIGENTE
   export.js - Exportación e impresión de rutas
========================================================== */

"use strict";

const ExportService = (() => {

    /* ======================================================
       01. FILTRAR LAS FILAS DE LA RUTA
    ====================================================== */

    function getRows(data, selectedTrip = "all") {

        if (!data) {
            throw new Error("No hay datos disponibles.");
        }

        return data.trips
            .filter(trip =>
                selectedTrip === "all" ||
                String(trip.id) === String(selectedTrip)
            )
            .flatMap(trip => [
                ...trip.stops,
                ...(trip.discharge
                    ? [trip.discharge]
                    : [])
            ]);
    }


    /* ======================================================
       02. FORMATO CSV COMPATIBLE CON EXCEL
    ====================================================== */

    function numeric(value) {

        if (
            value === null ||
            value === undefined ||
            value === ""
        ) {
            return "";
        }

        const number = Number(value);

        if (!Number.isFinite(number)) {
            return "";
        }

        return String(number).replace(".", ",");
    }


    function csvCell(value) {

        let text = String(value ?? "");

        // Evita interpretar textos como fórmulas de Excel.

        if (/^[=+\-@\t\r\n]/.test(text)) {
            text = "'" + text;
        }

        return '"' + text.replace(/"/g, '""') + '"';
    }


    function buildCSV(data, selectedTrip = "all") {

        const rows = getRows(data, selectedTrip);

        const byId = new Map(
            data.containers.map(container => [
                container.id,
                container
            ])
        );

        const header = [
            "fecha",
            "escenario",
            "residuo",
            "viaje",
            "orden",
            "contenedor",
            "barrio",
            "hora_llegada",
            "kg_esperados",
            "carga_acumulada",
            "zona_restringida",
            "observaciones"
        ];

        const lines = [
            header.map(csvCell).join(";")
        ];

        for (const row of rows) {

            const container = byId.get(row.id);

            const restricted =
                Boolean(container?.zona_restringida);

            const observations = row.es_base

                ? "Regreso a base y descarga"

                : restricted

                    ? "Ventana de recogida 08:00-11:00"

                    : "";

            const values = [

                DataService.CONFIG.fecha,

                Number(data.scenario) === 1
                    ? "Con sensores"
                    : "Sin sensores",

                data.config.nombre,

                row.viaje,

                row.es_base ? "" : row.orden,

                row.id,

                row.es_base
                    ? data.base.barrio
                    : row.barrio,

                row.hora_llegada,

                numeric(row.kg_esperados),

                numeric(row.carga_acumulada),

                restricted ? "Sí" : "No",

                observations

            ];

            lines.push(
                values.map(csvCell).join(";")
            );
        }

        return "\uFEFF" + lines.join("\r\n");
    }


    /* ======================================================
       03. DESCARGA DE ARCHIVOS CSV
    ====================================================== */

    function saveFile(content, filename) {

        const blob = new Blob(
            [content],
            {
                type: "text/csv;charset=utf-8;"
            }
        );

        const url = URL.createObjectURL(blob);

        const link = document.createElement("a");

        link.href = url;

        link.download = filename;

        document.body.appendChild(link);

        link.click();

        link.remove();

        setTimeout(() => {

            URL.revokeObjectURL(url);

        }, 1000);

    }


    /* ======================================================
       04. GENERACIÓN DE LA HOJA DE RUTA PDF
    ====================================================== */

    function downloadRoute(data, selectedTrip = "all") {

        if (!data) {
            throw new Error(
                "No hay una planificación disponible."
            );
        }

        if (!window.jspdf?.jsPDF) {
            throw new Error(
                "No se ha podido cargar el generador PDF."
            );
        }

        const { jsPDF } = window.jspdf;

        const pdfOptions = {

            orientation: "portrait",

            unit: "mm",

            format: "a4"

        };

        const doc = new jsPDF(pdfOptions);

        if (typeof doc.autoTable !== "function") {

            throw new Error(
                "No se ha cargado AutoTable."
            );

        }


        /* --------------------------------------------------
           CONFIGURACIÓN VISUAL
        -------------------------------------------------- */

        const format = DataService.formatNumber;

        const green = [18, 55, 45];

        const secondary = [101, 117, 110];

        const lightGreen = [232, 244, 237];

        const pageWidth = doc.internal.pageSize.getWidth();

        const pageHeight = doc.internal.pageSize.getHeight();

        const margin = 14;

        const contentWidth = pageWidth - margin * 2;

        const bottomMargin = 20;

        const contentBottom = pageHeight - bottomMargin;

        const continuationStart = 30;

        const tableContinuationTop = 42;

        const tripHeaderHeight = 10;

        const tripTableOffset = 13;


        /* --------------------------------------------------
           DATOS DE LA PLANIFICACIÓN
        -------------------------------------------------- */

        const allTrips = selectedTrip === "all";

        const trips = data.trips.filter(trip =>

            allTrips ||

            String(trip.id) === String(selectedTrip)

        );

        if (!trips.length) {

            throw new Error(
                "No hay viajes disponibles para exportar."
            );

        }

        const byId = new Map(

            data.containers.map(container => [

                container.id,

                container

            ])

        );

        const totalContainers = trips.reduce(

            (sum, trip) =>
                sum + Number(trip.contenedores || 0),

            0

        );

        const totalKg = trips.reduce(

            (sum, trip) =>
                sum + Number(trip.kg || 0),

            0

        );

        const selection = allTrips

            ? "Jornada completa"

            : `Viaje ${selectedTrip}`;

        const scenario = Number(data.scenario) === 1

            ? "Con sensores"

            : "Sin sensores";

        const date = DataService.CONFIG.fecha
            .split("-")
            .reverse()
            .join("/");

        const vehicleDescription =

            `${data.config.vehiculo} | ` +

            `${data.config.nombre} | ${scenario}`;


        /* --------------------------------------------------
           04.1. CABECERA PRINCIPAL
        -------------------------------------------------- */

        function drawMainHeader() {

            doc.setFillColor(...green);

            doc.rect(
                0,
                0,
                pageWidth,
                32,
                "F"
            );

            doc.setTextColor(255, 255, 255);

            doc.setFont("helvetica", "bold");

            doc.setFontSize(21);

            doc.text(
                "Madre Coraje",
                margin,
                13
            );

            doc.setFont("helvetica", "normal");

            doc.setFontSize(10);

            doc.text(

                "Logística inteligente | Delegación de Jerez",

                margin,

                21

            );

            doc.text(

                date,

                pageWidth - margin,

                13,

                { align: "right" }

            );


            // Título del documento.

            doc.setTextColor(...green);

            doc.setFont("helvetica", "bold");

            doc.setFontSize(21);

            doc.text(

                "Hoja de ruta del conductor",

                margin,

                45

            );

            doc.setFont("helvetica", "normal");

            doc.setFontSize(10);

            doc.setTextColor(...secondary);

            doc.text(

                vehicleDescription,

                margin,

                52

            );

            doc.text(
                selection,
                margin,
                58
            );

        }


        /* --------------------------------------------------
           04.2. CABECERA DE PÁGINAS ADICIONALES
        -------------------------------------------------- */

        function drawContinuationHeader() {

            doc.setFillColor(...green);

            doc.rect(

                0,

                0,

                pageWidth,

                17,

                "F"

            );

            doc.setTextColor(255, 255, 255);

            doc.setFont("helvetica", "bold");

            doc.setFontSize(12);

            doc.text(

                "Madre Coraje | Hoja de ruta",

                margin,

                10.5

            );

            doc.setFont("helvetica", "normal");

            doc.setFontSize(9);

            doc.text(

                date,

                pageWidth - margin,

                10.5,

                { align: "right" }

            );

            doc.setTextColor(...secondary);

            doc.setFontSize(8);

            doc.text(

                `${vehicleDescription} | ${selection}`,

                margin,

                23

            );

        }


        function addContentPage() {

            doc.addPage();

            drawContinuationHeader();

            return continuationStart;

        }


        /* --------------------------------------------------
           04.3. RESUMEN OPERATIVO
        -------------------------------------------------- */

        function drawIndicators() {

            const indicators = [

                [
                    "Recogidas",
                    String(totalContainers)
                ],

                [
                    "Carga prevista",
                    `${format(totalKg, 1)} kg`
                ],

                [
                    "Viajes",
                    String(trips.length)
                ],

                [
                    "Capacidad por viaje",
                    `${format(
                        data.config.capacidadVehiculo
                    )} kg`
                ]

            ];


            // En una exportación completa se muestran
            // los indicadores globales de la jornada.

            if (allTrips) {

                indicators.push(

                    [
                        "Distancia diaria",
                        `${format(
                            data.summary.km,
                            2
                        )} km`
                    ],

                    [
                        "Fin de jornada",
                        data.summary.hora_fin || "-"
                    ]

                );

            } else {

                // Para un viaje individual se muestran
                // sus horarios, sin confundirlos con
                // los de toda la jornada.

                const trip = trips[0];

                indicators.push(

                    [
                        "Primera llegada",

                        trip.stops[0]?.hora_llegada ||
                        "-"
                    ],

                    [
                        "Regreso a base",

                        trip.discharge?.hora_llegada ||
                        "-"
                    ]

                );

            }


            const gap = 4;

            const cardWidth =

                (contentWidth - gap * 2) / 3;

            const cardHeight = 19;


            indicators.forEach(
                ([label, value], index) => {

                    const x = margin +

                        (index % 3) *

                        (cardWidth + gap);

                    const y = 65 +

                        Math.floor(index / 3) *

                        (cardHeight + gap);


                    doc.setFillColor(243, 247, 244);

                    doc.roundedRect(

                        x,

                        y,

                        cardWidth,

                        cardHeight,

                        2,

                        2,

                        "F"

                    );

                    doc.setTextColor(...secondary);

                    doc.setFontSize(8);

                    doc.setFont(
                        "helvetica",
                        "normal"
                    );

                    doc.text(

                        label,

                        x + 4,

                        y + 6

                    );

                    doc.setFont(
                        "helvetica",
                        "bold"
                    );

                    doc.setFontSize(13);

                    doc.setTextColor(...green);

                    doc.text(

                        String(value),

                        x + 4,

                        y + 13

                    );

                }
            );

        }


        /* --------------------------------------------------
           04.4. CONSTRUIR LAS FILAS DE CADA VIAJE
        -------------------------------------------------- */

        function buildTripRows(trip) {

            const rows = trip.stops.map(stop => {

                const container = byId.get(stop.id);

                const observations =

                    container?.zona_restringida

                        ? "Zona restringida: 08:00-11:00"

                        : "";


                return [

                    String(stop.orden),

                    stop.id,

                    stop.barrio,

                    container?.ubicacion || "-",

                    stop.hora_llegada,

                    format(
                        stop.kg_esperados,
                        1
                    ),

                    format(
                        stop.carga_acumulada,
                        1
                    ),

                    observations

                ];

            });


            if (trip.discharge) {

                rows.push([

                    "-",

                    "BASE",

                    data.base.barrio,

                    "Regreso y descarga",

                    trip.discharge.hora_llegada,

                    "-",

                    format(

                        trip.discharge.carga_acumulada,

                        1

                    ),

                    "Descargar vehículo"

                ]);

            }

            return rows;

        }


        /* --------------------------------------------------
           04.5. CABECERA DE CADA VIAJE
        -------------------------------------------------- */

        function drawTripHeader(
            trip,
            y,
            continued = false
        ) {

            doc.setFillColor(
                trip.color || "#5075b6"
            );

            doc.roundedRect(

                margin,

                y,

                contentWidth,

                tripHeaderHeight,

                2,

                2,

                "F"

            );

            doc.setFont("helvetica", "bold");

            doc.setTextColor(255, 255, 255);

            doc.setFontSize(11);

            const title = continued

                ? `VIAJE ${trip.id} - Continuación`

                : `VIAJE ${trip.id}`;

            doc.text(

                title,

                margin + 4,

                y + 6.5

            );

            doc.setFontSize(9);

            doc.text(

                `${format(trip.kg, 1)} kg | ` +

                `${format(trip.ocupacion, 1)} % de capacidad`,

                pageWidth - margin - 4,

                y + 6.5,

                { align: "right" }

            );

        }


        /* --------------------------------------------------
           04.6. CONFIGURACIÓN DE LAS TABLAS
        -------------------------------------------------- */

        function getTripTableOptions(rows) {

            return {

                head: [[

                    "Nº",

                    "Contenedor",

                    "Barrio",

                    "Ubicación",

                    "Hora",

                    "Kg",

                    "Carga acum.",

                    "Avisos"

                ]],

                body: rows,

                theme: "striped",

                margin: {

                    top: tableContinuationTop,

                    bottom: bottomMargin,

                    left: margin,

                    right: margin

                },

                showHead: "everyPage",

                pageBreak: "auto",

                rowPageBreak: "avoid",

                styles: {

                    font: "helvetica",

                    fontSize: 8,

                    cellPadding: 2.5,

                    overflow: "linebreak",

                    valign: "middle",

                    textColor: [25, 44, 38]

                },

                headStyles: {

                    fillColor: green,

                    textColor: [255, 255, 255],

                    fontStyle: "bold"

                },

                alternateRowStyles: {

                    fillColor: [246, 249, 247]

                },

                columnStyles: {

                    0: {
                        cellWidth: 9
                    },

                    1: {
                        cellWidth: 22
                    },

                    2: {
                        cellWidth: 23
                    },

                    3: {
                        cellWidth: 38
                    },

                    4: {
                        cellWidth: 15
                    },

                    5: {

                        cellWidth: 14,

                        halign: "right"

                    },

                    6: {

                        cellWidth: 23,

                        halign: "right"

                    },

                    7: {
                        cellWidth: 38
                    }

                },

                didParseCell(hook) {

                    if (hook.section !== "body") {
                        return;
                    }

                    if (hook.row.raw[1] === "BASE") {

                        hook.cell.styles.fillColor =
                            lightGreen;

                        hook.cell.styles.fontStyle =
                            "bold";

                    } else if (hook.row.raw[7]) {

                        hook.cell.styles.fillColor =
                            [255, 247, 226];

                    }

                }

            };

        }


        /* --------------------------------------------------
           04.7. MEDICIÓN PREVIA DE LAS TABLAS
        -------------------------------------------------- */

        /*
           Se utiliza un documento auxiliar para calcular
           cuánto ocupa realmente cada tabla.

           Este documento no se descarga ni se incorpora
           al PDF final.

           La medición incluye las filas, los textos que
           ocupan varias líneas y la cabecera de la tabla.
        */

        function measureTripTable(rows) {

            const probe = new jsPDF(pdfOptions);

            const options =
                getTripTableOptions(rows);

            probe.autoTable({

                ...options,

                startY: 0,

                margin: {

                    top: 0,

                    bottom: 0,

                    left: margin,

                    right: margin

                }

            });

            // Si la tabla supera una página completa,
            // deberá dividirse necesariamente.

            if (probe.getNumberOfPages() > 1) {

                return Infinity;

            }

            return probe.lastAutoTable.finalY;

        }


        /* --------------------------------------------------
           04.8. INSTRUCCIONES DEL CONDUCTOR
        -------------------------------------------------- */

        const instructions = [

            "Realizar las recogidas en el orden establecido.",

            "Respetar las restricciones horarias de cada parada.",

            "Regresar a la base y descargar al finalizar cada viaje.",

            "La carga acumulada de las filas BASE corresponde al peso antes de descargar.",

            "Las horas y cantidades indicadas son previsiones del modelo de simulación."

        ];


        function getInstructionLines() {

            doc.setFont(
                "helvetica",
                "normal"
            );

            doc.setFontSize(9);

            return doc.splitTextToSize(

                instructions.join("\n"),

                contentWidth

            );

        }


        function measureInstructions() {

            const lines = getInstructionLines();

            const lineHeight = 9 * 1.15 /

                doc.internal.scaleFactor;

            return 8 +

                lines.length * lineHeight +

                4;

        }


        function drawInstructions(y) {

            const requiredHeight =
                measureInstructions();

            if (
                y + requiredHeight >
                contentBottom
            ) {

                y = addContentPage();

            }

            doc.setTextColor(...green);

            doc.setFont("helvetica", "bold");

            doc.setFontSize(11);

            doc.text(

                "Instrucciones de recogida",

                margin,

                y

            );

            const wrapped = getInstructionLines();

            doc.setTextColor(...secondary);

            doc.text(

                wrapped,

                margin,

                y + 6

            );

        }


        /* --------------------------------------------------
           04.9. CONSTRUCCIÓN DEL DOCUMENTO
        -------------------------------------------------- */

        drawMainHeader();

        drawIndicators();

        let y = 117;


        for (
            let index = 0;
            index < trips.length;
            index++
        ) {

            const trip = trips[index];

            const rows = buildTripRows(trip);

            const tableHeight =
                measureTripTable(rows);

            const isLastTrip =

                index === trips.length - 1;


            // Altura completa del bloque de viaje.

            const requiredHeight =

                tripTableOffset +

                tableHeight +

                3;


            // En el último viaje intentamos mantener
            // también las instrucciones en la misma
            // página, si existe espacio suficiente.

            const instructionsHeight = isLastTrip

                ? 13 + measureInstructions()

                : 0;


            const fullBlockHeight =

                requiredHeight +

                instructionsHeight;


            const availableHeight =

                contentBottom - y;


            const freshPageHeight =

                contentBottom -

                continuationStart;


            // Si el viaje completo no cabe en la
            // página actual, comenzar una nueva.

            if (
                requiredHeight > availableHeight
            ) {

                y = addContentPage();

            } else if (

                isLastTrip &&

                index > 0 &&

                fullBlockHeight > availableHeight &&

                fullBlockHeight <= freshPageHeight

            ) {

                // Si el último viaje cabe junto con
                // las instrucciones en una nueva
                // página, mantener ambos agrupados.

                y = addContentPage();

            }


            // Dibujar la cabecera del viaje únicamente
            // después de decidir su página.

            drawTripHeader(
                trip,
                y
            );


            const options =
                getTripTableOptions(rows);


            doc.autoTable({

                ...options,

                startY: y + tripTableOffset,

                /*
                   Si un viaje es demasiado largo para
                   caber en una sola página, se permite
                   continuar en la siguiente.

                   En ese caso se repiten la cabecera
                   corporativa y el título del viaje.
                */

                didDrawPage(hook) {

                    if (hook.pageNumber > 1) {

                        drawContinuationHeader();

                        drawTripHeader(

                            trip,

                            continuationStart,

                            true

                        );

                    }

                }

            });


            // Posición real al terminar la tabla.

            y = doc.lastAutoTable.finalY + 13;

        }


        /* --------------------------------------------------
           04.10. INSTRUCCIONES FINALES
        -------------------------------------------------- */

        drawInstructions(y);


        /* --------------------------------------------------
           04.11. CONTENEDORES APLAZADOS
        -------------------------------------------------- */

        const postponed = data.postponed || [];

        if (postponed.length > 0) {

            const postponedY = addContentPage();

            doc.setTextColor(...green);

            doc.setFont(
                "helvetica",
                "bold"
            );

            doc.setFontSize(14);

            doc.text(

                "Recogidas aplazadas de la jornada",

                margin,

                postponedY + 5

            );

            doc.setFont(
                "helvetica",
                "normal"
            );

            doc.setFontSize(9);

            doc.setTextColor(...secondary);

            doc.text(

                "No incorporar estas paradas al recorrido asignado.",

                margin,

                postponedY + 12

            );

            doc.autoTable({

                startY: postponedY + 19,

                head: [[

                    "Contenedor",

                    "Barrio",

                    "Ubicación"

                ]],

                body: postponed.map(container => [

                    container.id,

                    container.barrio,

                    container.ubicacion || "-"

                ]),

                theme: "striped",

                styles: {

                    font: "helvetica",

                    fontSize: 9,

                    cellPadding: 3

                },

                headStyles: {

                    fillColor: green,

                    textColor: [255, 255, 255]

                },

                alternateRowStyles: {

                    fillColor: [246, 249, 247]

                },

                showHead: "everyPage",

                rowPageBreak: "avoid",

                margin: {

                    top: continuationStart,

                    left: margin,

                    right: margin,

                    bottom: bottomMargin

                },

                didDrawPage(hook) {

                    if (hook.pageNumber > 1) {

                        drawContinuationHeader();

                    }

                }

            });

        }


        /* --------------------------------------------------
           04.12. PIE DE PÁGINA Y NUMERACIÓN
        -------------------------------------------------- */

        const pages = doc.getNumberOfPages();

        for (
            let page = 1;
            page <= pages;
            page++
        ) {

            doc.setPage(page);

            doc.setDrawColor(210, 224, 215);

            doc.setLineWidth(0.3);

            doc.line(

                margin,

                pageHeight - 16,

                pageWidth - margin,

                pageHeight - 16

            );

            doc.setFont(
                "helvetica",
                "normal"
            );

            doc.setFontSize(8);

            doc.setTextColor(...secondary);

            doc.text(

                "Madre Coraje | Documento de planificación",

                margin,

                pageHeight - 10

            );

            doc.text(

                `Página ${page} de ${pages}`,

                pageWidth - margin,

                pageHeight - 10,

                { align: "right" }

            );

        }


        /* --------------------------------------------------
           04.13. DESCARGA DIRECTA DEL PDF
        -------------------------------------------------- */

        const tripName = allTrips

            ? "jornada_completa"

            : `viaje_${selectedTrip}`;

        doc.save(

            `Hoja_Ruta_${DataService.CONFIG.fecha}_` +

            `E${data.scenario}_${data.waste}_${tripName}.pdf`

        );

    }


    /* ======================================================
       05. EXPORTACIÓN DE CONTENEDORES APLAZADOS
    ====================================================== */

    function downloadPostponed(data) {

        if (!data) {

            throw new Error(
                "No hay datos disponibles."
            );

        }

        const header = [

            "fecha",

            "contenedor",

            "barrio",

            "nivel_pct",

            "decision",

            "observaciones"

        ];

        const lines = [

            header.map(csvCell).join(";")

        ];

        for (
            const container of data.postponed || []
        ) {

            lines.push([

                DataService.CONFIG.fecha,

                container.id,

                container.barrio,

                numeric(container.nivel_pct),

                container.decision,

                "Recogida obligatoria no asignada"

            ].map(csvCell).join(";"));

        }

        saveFile(

            "\uFEFF" + lines.join("\r\n"),

            `aplazados_${DataService.CONFIG.fecha}_` +

            `escenario${data.scenario}_${data.waste}.csv`

        );

    }


    /* ======================================================
       06. IMPRESIÓN Y GUARDADO COMO PDF
    ====================================================== */

    function printRoute() {

        const sheet =

            document.getElementById("view-sheet");

        if (
            !sheet?.classList.contains("active")
        ) {

            throw new Error(

                "Abre primero la hoja de ruta."

            );

        }

        document.body.classList.add(
            "printing-route"
        );

        const cleanup = () => {

            document.body.classList.remove(

                "printing-route"

            );

        };

        window.addEventListener(

            "afterprint",

            cleanup,

            { once: true }

        );

        try {

            window.print();

        } finally {

            cleanup();

        }

    }


    /* ======================================================
       07. INTERFAZ PÚBLICA
    ====================================================== */

    return Object.freeze({

        getRows,

        buildCSV,

        downloadRoute,

        downloadPostponed,

        printRoute

    });

})();