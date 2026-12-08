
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

                String(trip.id) === selectedTrip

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

                data.scenario === 1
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
       03. DESCARGA DEL ARCHIVO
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


    
function downloadRoute(data, selectedTrip = "all") {

    if (!data) {
        throw new Error("No hay una planificación disponible.");
    }

    if (!window.jspdf?.jsPDF) {
        throw new Error("No se ha podido cargar el generador PDF.");
    }

    const { jsPDF } = window.jspdf;

    const doc = new jsPDF({
        orientation: "portrait",
        unit: "mm",
        format: "a4"
    });

    if (typeof doc.autoTable !== "function") {
        throw new Error("No se ha cargado AutoTable.");
    }

    const format = DataService.formatNumber;

    const green = [18, 55, 45];
    const secondary = [101, 117, 110];
    const lightGreen = [232, 244, 237];

    const pageWidth = 210;
    const margin = 14;

    const trips = data.trips.filter(trip =>
        selectedTrip === "all" ||
        String(trip.id) === selectedTrip
    );

    const byId = new Map(
        data.containers.map(container => [
            container.id,
            container
        ])
    );

    const totalContainers = trips.reduce(
        (sum, trip) => sum + trip.contenedores, 0
    );

    const totalKg = trips.reduce(
        (sum, trip) => sum + trip.kg, 0
    );

    const selection = selectedTrip === "all"
        ? "Jornada completa"
        : `Viaje ${selectedTrip}`;

    const scenario = data.scenario === 1
        ? "Con sensores"
        : "Sin sensores";

    const date = DataService.CONFIG.fecha
        .split("-").reverse().join("/");


    /* CABECERA DEL DOCUMENTO */

    doc.setFillColor(...green);
    doc.rect(0, 0, pageWidth, 32, "F");

    doc.setTextColor(255, 255, 255);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(21);

    doc.text("Madre Coraje", margin, 13);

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


    /* TÍTULO */

    doc.setTextColor(...green);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(21);

    doc.text("Hoja de ruta del conductor", margin, 45);

    doc.setFont("helvetica", "normal");
    doc.setFontSize(10);
    doc.setTextColor(...secondary);

    doc.text(
        `${data.config.vehiculo} | ${data.config.nombre} | ${scenario}`,
        margin,
        52
    );

    doc.text(selection, margin, 58);


    /* RESUMEN OPERATIVO */

    const indicators = [

        ["Recogidas", String(totalContainers)],

        ["Carga prevista", `${format(totalKg, 1)} kg`],

        ["Viajes", String(trips.length)],

        [
            "Capacidad por viaje",
            `${format(data.config.capacidadVehiculo)} kg`
        ],

        [
            "Distancia diaria",
            `${format(data.summary.km, 2)} km`
        ],

        [
            "Fin de jornada",
            data.summary.hora_fin || "-"
        ]

    ];

    const cardWidth = 58;
    const cardHeight = 19;
    const gap = 4;

    indicators.forEach(([label, value], index) => {

        const x = margin +
            (index % 3) * (cardWidth + gap);

        const y = 65 +
            Math.floor(index / 3) * (cardHeight + gap);

        doc.setFillColor(243, 247, 244);

        doc.roundedRect(
            x, y,
            cardWidth, cardHeight,
            2, 2, "F"
        );

        doc.setTextColor(...secondary);
        doc.setFontSize(8);
        doc.setFont("helvetica", "normal");

        doc.text(label, x + 4, y + 6);

        doc.setFont("helvetica", "bold");
        doc.setFontSize(13);
        doc.setTextColor(...green);

        doc.text(value, x + 4, y + 13);

    });


    /* TABLAS DE RECOGIDA */

    let y = 117;

    for (const trip of trips) {

        if (y > 235) {

            doc.addPage();

            y = 18;

        }

        doc.setFillColor(trip.color);

        doc.roundedRect(
            margin, y,
            pageWidth - margin * 2,
            10, 2, 2, "F"
        );

        doc.setFont("helvetica", "bold");
        doc.setTextColor(255, 255, 255);
        doc.setFontSize(11);

        doc.text(
            `VIAJE ${trip.id}`,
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

                format(stop.kg_esperados, 1),

                format(stop.carga_acumulada, 1),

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

        doc.autoTable({

            startY: y + 13,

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
                top: 16,
                bottom: 20,
                left: margin,
                right: margin
            },

            showHead: "everyPage",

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

                0: { cellWidth: 9 },

                1: { cellWidth: 22 },

                2: { cellWidth: 23 },

                3: { cellWidth: 38 },

                4: { cellWidth: 15 },

                5: {
                    cellWidth: 14,
                    halign: "right"
                },

                6: {
                    cellWidth: 23,
                    halign: "right"
                },

                7: { cellWidth: 38 }

            },

            didParseCell(hook) {

                if (hook.section !== "body") return;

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

        });

        y = doc.lastAutoTable.finalY + 13;

    }


    /* INSTRUCCIONES FINALES */

    if (y > 235) {

        doc.addPage();

        y = 18;

    }

    doc.setTextColor(...green);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(11);

    doc.text("Instrucciones de recogida", margin, y);

    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.setTextColor(...secondary);

    const instructions = [

        "Realizar las recogidas en el orden establecido.",

        "Respetar las restricciones horarias de cada parada.",

        "Regresar a la base y descargar al finalizar cada viaje.",

        "La carga acumulada de las filas BASE corresponde al peso antes de descargar.",

        "Las horas y cantidades indicadas son previsiones del modelo de simulación."

    ];

    const wrapped = doc.splitTextToSize(

        instructions.join("\n"),

        pageWidth - margin * 2

    );

    doc.text(wrapped, margin, y + 6);


    /* CONTENEDORES APLAZADOS */

    if (data.postponed.length > 0) {

        doc.addPage();

        doc.setTextColor(...green);
        doc.setFont("helvetica", "bold");
        doc.setFontSize(14);

        doc.text(
            "Recogidas aplazadas de la jornada",
            margin,
            18
        );

        doc.setFont("helvetica", "normal");
        doc.setFontSize(9);

        doc.text(
            "No incorporar estas paradas al recorrido asignado.",
            margin,
            25
        );

        doc.autoTable({

            startY: 32,

            head: [[
                "Contenedor",
                "Barrio",
                "Ubicación"
            ]],

            body: data.postponed.map(container => [

                container.id,

                container.barrio,

                container.ubicacion || "-"

            ]),

            theme: "striped",

            headStyles: {
                fillColor: green
            },

            margin: {
                left: margin,
                right: margin,
                bottom: 20
            }

        });

    }


    /* PIE DE PÁGINA */

    const pages = doc.getNumberOfPages();

    for (let page = 1; page <= pages; page++) {

        doc.setPage(page);

        doc.setDrawColor(210, 224, 215);

        doc.line(
            margin, 281,
            pageWidth - margin, 281
        );

        doc.setFont("helvetica", "normal");
        doc.setFontSize(8);
        doc.setTextColor(...secondary);

        doc.text(
            "Madre Coraje | Documento de planificación",
            margin,
            287
        );

        doc.text(
            `Página ${page} de ${pages}`,
            pageWidth - margin,
            287,
            { align: "right" }
        );

    }


    /* DESCARGA DIRECTA DEL PDF */

    const tripName = selectedTrip === "all"
        ? "jornada_completa"
        : `viaje_${selectedTrip}`;

    doc.save(

        `Hoja_Ruta_${DataService.CONFIG.fecha}_` +
        `E${data.scenario}_${data.waste}_${tripName}.pdf`

    );

}



    /* ======================================================
       04. EXPORTACIÓN DE CONTENEDORES APLAZADOS
    ====================================================== */

    function downloadPostponed(data) {

        if (!data) {
            throw new Error("No hay datos disponibles.");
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

        for (const container of data.postponed) {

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
       05. IMPRESIÓN Y GUARDADO COMO PDF
    ====================================================== */

    function printRoute() {

        const sheet =
            document.getElementById("view-sheet");

        if (!sheet?.classList.contains("active")) {
            throw new Error(
                "Abre primero la hoja de ruta."
            );
        }

        document.body.classList.add("printing-route");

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


    return Object.freeze({

        getRows,

        buildCSV,

        downloadRoute,

        downloadPostponed,

        printRoute

    });

})();
