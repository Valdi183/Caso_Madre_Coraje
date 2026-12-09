/* ==========================================================
   MADRE CORAJE | GESTIÓN LOGÍSTICA INTELIGENTE
   export.js - Hoja de ruta en PDF y CSV, aplazados e impresión

   Todos los datos salen de la planificación del modelo
   (hoja_ruta_*.csv, estado_*.csv y resumen.csv).
========================================================== */

"use strict";

const ExportService = (() => {

    const format = (value, decimals = 0) => DataService.formatNumber(value, decimals);

    /* ======================================================
       01. FILAS DE LA RUTA (paradas + descarga de cada viaje)
    ====================================================== */

    function getRows(data, selectedTrip = "all") {

        if (!data) {
            throw new Error("No hay datos disponibles.");
        }

        return selectedTrips(data, selectedTrip)
            .flatMap(trip => [
                ...trip.stops,
                ...(trip.discharge ? [trip.discharge] : [])
            ]);
    }

    function selectedTrips(data, selectedTrip) {
        return data.trips.filter(trip =>
            selectedTrip === "all" || String(trip.id) === String(selectedTrip)
        );
    }

    function scenarioLabel(data) {
        return Number(data.scenario) === 1
            ? "Escenario 1 · con sensores"
            : "Escenario 2 · sin sensores (estimación)";
    }

    function dateLabel() {
        return DataService.CONFIG.fecha.split("-").reverse().join("/");
    }


    /* ======================================================
       02. CSV COMPATIBLE CON EXCEL (separador ;)
    ====================================================== */

    function numeric(value) {
        if (value === null || value === undefined || value === "") return "";
        const number = Number(value);
        return Number.isFinite(number) ? String(number).replace(".", ",") : "";
    }

    function csvCell(value) {
        let text = String(value ?? "");
        // Evita que Excel interprete textos como fórmulas.
        if (/^[=+\-@\t\r\n]/.test(text)) {
            text = "'" + text;
        }
        return '"' + text.replace(/"/g, '""') + '"';
    }

    function buildCSV(data, selectedTrip = "all") {

        const byId = new Map(data.containers.map(c => [c.id, c]));
        const scenario = Number(data.scenario) === 1 ? "Con sensores" : "Sin sensores";

        const header = [
            "tipo_fila", "fecha", "escenario", "residuo", "viaje", "orden",
            "contenedor", "barrio", "ubicacion", "hora_llegada",
            "kg_esperados", "carga_acumulada", "zona_restringida", "observaciones"
        ];

        const lines = [header.map(csvCell).join(";")];

        for (const trip of selectedTrips(data, selectedTrip)) {

            for (const row of [...trip.stops, ...(trip.discharge ? [trip.discharge] : [])]) {

                const container = byId.get(row.id);
                const restricted = Boolean(container?.zona_restringida);

                lines.push([
                    row.es_base ? "descarga" : "parada",
                    DataService.CONFIG.fecha,
                    scenario,
                    data.config.nombre,
                    row.viaje,
                    row.es_base ? "" : row.orden,
                    row.es_base ? "BASE" : row.id,
                    row.es_base ? data.base.barrio : row.barrio,
                    row.es_base ? "Regreso y descarga" : container?.ubicacion || "",
                    row.hora_llegada,
                    numeric(row.kg_esperados),
                    numeric(row.carga_acumulada),
                    restricted ? "Sí" : "No",
                    row.es_base
                        ? `Descargar el vehículo (${data.config.descargaMin} min)`
                        : restricted ? "Zona centro: terminar antes de las 11:00" : ""
                ].map(csvCell).join(";"));
            }
        }

        // Aplazados: obligatorios que no caben en la ruta de hoy.
        for (const container of data.postponed || []) {
            lines.push([
                "aplazado",
                DataService.CONFIG.fecha,
                scenario,
                data.config.nombre,
                "", "",
                container.id,
                container.barrio,
                container.ubicacion || "",
                "", "", "",
                container.zona_restringida ? "Sí" : "No",
                "Obligatorio no incluido en la ruta: no añadir sin autorización"
            ].map(csvCell).join(";"));
        }

        return "﻿" + lines.join("\r\n");
    }

    function saveFile(content, filename, type = "text/csv;charset=utf-8;") {

        const blob = new Blob([content], { type });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");

        link.href = url;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        link.remove();

        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    function fileBase(data, selectedTrip) {
        const part = selectedTrip === "all" ? "jornada_completa" : `viaje_${selectedTrip}`;
        return `Hoja_Ruta_${DataService.CONFIG.fecha}_E${data.scenario}_${data.waste}_${part}`;
    }

    function downloadCSV(data, selectedTrip = "all") {
        if (!data) throw new Error("No hay una planificación disponible.");
        saveFile(buildCSV(data, selectedTrip), fileBase(data, selectedTrip) + ".csv");
    }


    /* ======================================================
       03. LOGOTIPO (se incrusta en el PDF; si falla, se usa texto)
    ====================================================== */

    let logoPromise = null;

    function loadLogo() {

        if (!logoPromise) {
            logoPromise = fetch("assets/logo-madre-coraje.png")
                .then(response => (response.ok ? response.blob() : null))
                .then(blob => blob && createImageBitmap(blob))
                .then(bitmap => {
                    if (!bitmap) return null;
                    // Se reduce y se aplana sobre blanco para que el PDF pese poco.
                    const width = 480;
                    const height = Math.round(bitmap.height * width / bitmap.width);
                    const canvas = document.createElement("canvas");
                    canvas.width = width;
                    canvas.height = height;
                    const ctx = canvas.getContext("2d");
                    ctx.fillStyle = "#ffffff";
                    ctx.fillRect(0, 0, width, height);
                    ctx.drawImage(bitmap, 0, 0, width, height);
                    return { src: canvas.toDataURL("image/jpeg", 0.9), ratio: height / width };
                })
                .catch(() => null);
        }

        return logoPromise;
    }


    /* ======================================================
       04. HOJA DE RUTA EN PDF
    ====================================================== */

    // Paleta del PDF (misma identidad que la web).
    const C = {
        brand: [8, 66, 132],
        brandDark: [11, 55, 107],
        brandSoft: [241, 246, 253],
        brandLine: [198, 217, 242],
        ink: [22, 36, 58],
        muted: [86, 101, 123],
        line: [221, 227, 236],
        zebra: [248, 250, 252],
        amberBg: [255, 247, 224],
        amberLine: [241, 217, 152],
        amberInk: [122, 75, 0],
        greenBg: [228, 244, 234],
        greenInk: [31, 122, 77],
        redBg: [253, 232, 232],
        redInk: [180, 46, 46]
    };

    async function downloadRoute(data, selectedTrip = "all") {

        if (!data) {
            throw new Error("No hay una planificación disponible.");
        }

        if (!window.jspdf?.jsPDF) {
            throw new Error("No se ha podido cargar el generador PDF.");
        }

        const trips = selectedTrips(data, selectedTrip);

        if (!trips.length) {
            throw new Error("No hay viajes disponibles para exportar.");
        }

        const logo = await loadLogo();

        const { jsPDF } = window.jspdf;
        const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });

        if (typeof doc.autoTable !== "function") {
            throw new Error("No se ha cargado AutoTable.");
        }

        const W = doc.internal.pageSize.getWidth();
        const H = doc.internal.pageSize.getHeight();
        const M = 14;
        const CW = W - M * 2;
        const BOTTOM = H - 18;
        const CONT_TOP = 26;

        const allTrips = selectedTrip === "all";
        const byId = new Map(data.containers.map(c => [c.id, c]));
        const vehicle = `${data.config.vehiculo} · ${data.config.nombre}`;
        const selection = allTrips ? "Jornada completa" : `Viaje ${selectedTrip}`;
        const decorated = new Set();

        const text = (value, x, y, opts = {}) => {
            const { size = 9, style = "normal", color = C.ink, align = "left" } = opts;
            doc.setFont("helvetica", style);
            doc.setFontSize(size);
            doc.setTextColor(...color);
            doc.text(String(value), x, y, { align });
        };


        /* ---------- Cabeceras ---------- */

        function drawMainHeader() {

            doc.setFillColor(...C.brand);
            doc.rect(0, 0, W, 2.5, "F");

            if (logo) {
                doc.addImage(logo.src, "JPEG", M, 8, 36, 36 * logo.ratio, "logo");
            } else {
                text("MADRE CORAJE", M, 18, { size: 16, style: "bold", color: C.brand });
            }

            text("HOJA DE RUTA", W - M, 12, { size: 8, style: "bold", color: C.brand, align: "right" });
            text(`Lunes ${dateLabel()}`, W - M, 19, { size: 15, style: "bold", align: "right" });
            text(`${selection} · Delegación de Jerez de la Frontera`, W - M, 25, {
                size: 8.5, color: C.muted, align: "right"
            });

            doc.setDrawColor(...C.line);
            doc.setLineWidth(0.3);
            doc.line(M, 31, W - M, 31);

            text(vehicle, M, 40, { size: 15, style: "bold" });
            text(`${scenarioLabel(data)} · Capacidad ${format(data.config.capacidadVehiculo)} kg por viaje`,
                M, 46, { size: 9, color: C.muted });

            decorated.add(1);
        }

        function drawContinuationHeader() {

            const page = doc.internal.getCurrentPageInfo().pageNumber;
            if (decorated.has(page)) return;
            decorated.add(page);

            doc.setFillColor(...C.brand);
            doc.rect(0, 0, W, 2.5, "F");
            text("Madre Coraje · Hoja de ruta", M, 12, { size: 10, style: "bold", color: C.brand });
            text(`${vehicle} · ${selection} · ${dateLabel()}`, W - M, 12, {
                size: 8.5, color: C.muted, align: "right"
            });
            doc.setDrawColor(...C.line);
            doc.setLineWidth(0.3);
            doc.line(M, 16, W - M, 16);
        }

        function newPage() {
            doc.addPage();
            drawContinuationHeader();
            return CONT_TOP;
        }

        function ensureSpace(y, needed) {
            return y + needed > BOTTOM ? newPage() : y;
        }


        /* ---------- Indicadores ---------- */

        function drawIndicators(y) {

            const kg = trips.reduce((t, trip) => t + trip.kg, 0);
            const stops = trips.reduce((t, trip) => t + trip.contenedores, 0);
            const first = trips[0];
            const last = trips[trips.length - 1];

            const cards = allTrips
                ? [
                    ["Paradas", format(stops)],
                    ["Carga prevista", `${format(kg, 1)} kg`],
                    ["Viajes", format(trips.length)],
                    ["Distancia", `${format(data.summary.km, 1)} km`],
                    ["Salida", first.salida || "08:00"],
                    ["Fin previsto", data.summary.hora_fin || "—"]
                ]
                : [
                    ["Paradas", format(stops)],
                    ["Carga prevista", `${format(kg, 1)} kg`],
                    ["Ocupación", `${format(first.ocupacion, 1)} %`],
                    ["Salida", first.salida || "—"],
                    ["Regreso a base", last.discharge?.hora_llegada || "—"],
                    ["Fin de jornada", data.summary.hora_fin || "—"]
                ];

            const gap = 3;
            const w = (CW - gap * (cards.length - 1)) / cards.length;
            const h = 17;

            cards.forEach(([label, value], i) => {
                const x = M + i * (w + gap);
                doc.setFillColor(...C.brandSoft);
                doc.setDrawColor(...C.brandLine);
                doc.setLineWidth(0.2);
                doc.roundedRect(x, y, w, h, 2, 2, "FD");
                text(label, x + 3, y + 6, { size: 7, color: C.muted });
                text(value, x + 3, y + 13, { size: 12, style: "bold", color: C.brandDark });
            });

            return y + h + 6;
        }


        /* ---------- Avisos ---------- */

        function drawWarnings(y) {

            const restricted = trips.flatMap(trip => trip.stops)
                .filter(stop => byId.get(stop.id)?.zona_restringida);

            const items = [];

            items.push(restricted.length
                ? ["Zona centro antes de las 11:00",
                   restricted.map(s => `${s.id} (${s.hora_llegada})`).join(", ") +
                   ". El vaciado debe terminar antes de las 11:00."]
                : ["Zona centro", "Ninguna parada en la zona centro: no aplica la ventana 08:00–11:00."]);

            const discharges = trips.filter(trip => trip.discharge);
            if (discharges.length) {
                items.push(["Descargas en la base",
                    discharges.map(t => `${t.discharge.hora_llegada} (viaje ${t.id})`).join(", ") +
                    ` · ${data.config.descargaMin} min cada una.`]);
            }

            const overloaded = trips.some(trip => trip.kg > trip.capacidad + 0.1);
            items.push(["Capacidad",
                overloaded
                    ? "Algún viaje supera la capacidad nominal: avisar a la delegada."
                    : `Ningún viaje supera ${format(data.config.capacidadVehiculo)} kg.`]);

            doc.setFontSize(8.5);
            const wrapped = items.map(([title, body]) =>
                [title, doc.splitTextToSize(body, CW - 62)]);
            const h = 8 + wrapped.reduce((t, [, lines]) => t + lines.length * 4 + 1.5, 0);

            y = ensureSpace(y, h);

            doc.setFillColor(...C.amberBg);
            doc.setDrawColor(...C.amberLine);
            doc.setLineWidth(0.3);
            doc.roundedRect(M, y, CW, h, 2, 2, "FD");

            text("AVISOS DE LA JORNADA", M + 4, y + 5.5, { size: 7.5, style: "bold", color: C.amberInk });

            let ly = y + 11;
            for (const [title, lines] of wrapped) {
                text(title, M + 4, ly, { size: 8.5, style: "bold", color: C.amberInk });
                doc.setFont("helvetica", "normal");
                doc.setTextColor(...C.ink);
                doc.setFontSize(8.5);
                doc.text(lines, M + 56, ly);
                ly += lines.length * 4 + 1.5;
            }

            return y + h + 7;
        }


        /* ---------- Viajes ---------- */

        function tripRows(trip) {

            const rows = [{
                kind: "start",
                cells: ["", trip.salida || "—", "BASE", `Salida · ${data.base.barrio}`, "", "", "", ""]
            }];

            for (const stop of trip.stops) {
                const c = byId.get(stop.id);
                rows.push({
                    kind: c?.zona_restringida ? "restricted" : "stop",
                    cells: [
                        String(stop.orden ?? ""),
                        stop.hora_llegada || "—",
                        stop.id,
                        `${stop.barrio || c?.barrio || ""} · ${c?.ubicacion || ""}`,
                        format(stop.kg_esperados, 1),
                        format(stop.carga_acumulada, 1),
                        c?.zona_restringida ? "Zona centro: antes de 11:00" : "",
                        ""
                    ]
                });
            }

            if (trip.discharge) {
                rows.push({
                    kind: "discharge",
                    cells: [
                        "",
                        trip.discharge.hora_llegada || "—",
                        "BASE",
                        `Descarga · ${data.base.barrio}`,
                        "",
                        format(trip.discharge.carga_acumulada ?? trip.kg, 1),
                        `Descargar (${data.config.descargaMin} min)`,
                        ""
                    ]
                });
            }

            return rows;
        }

        function drawTripHeader(trip, y) {

            doc.setFillColor(...C.brandSoft);
            doc.roundedRect(M, y, CW, 10, 1.5, 1.5, "F");
            doc.setFillColor(trip.color);
            doc.rect(M, y, 2.2, 10, "F");

            text(`Viaje ${trip.id}`, M + 6, y + 6.6, { size: 11, style: "bold" });
            text(
                `Salida ${trip.salida || "—"} · Regreso ${trip.discharge?.hora_llegada || "—"} · ` +
                `${trip.contenedores} paradas · ${format(trip.kg, 1)} kg (${format(trip.ocupacion, 0)} % de capacidad)`,
                W - M - 4, y + 6.6, { size: 8.5, color: C.muted, align: "right" }
            );

            return y + 12;
        }

        function drawTrip(trip, y) {

            const rows = tripRows(trip);

            // Cabecera + al menos tres filas en la misma página.
            y = ensureSpace(y, 12 + 8 + 3 * 7);
            y = drawTripHeader(trip, y);

            doc.autoTable({
                startY: y,
                head: [["Nº", "Hora", "Contenedor", "Barrio · ubicación", "Kg", "Carga acum.", "Avisos", "Hecho"]],
                body: rows.map(r => r.cells),
                theme: "plain",
                margin: { top: CONT_TOP + 2, bottom: H - BOTTOM, left: M, right: M },
                showHead: "everyPage",
                rowPageBreak: "avoid",
                styles: {
                    font: "helvetica",
                    fontSize: 8.5,
                    cellPadding: { top: 2.2, bottom: 2.2, left: 2, right: 2 },
                    textColor: C.ink,
                    valign: "middle",
                    overflow: "linebreak",
                    lineColor: C.line,
                    lineWidth: { bottom: 0.15 }
                },
                headStyles: {
                    fillColor: C.brand,
                    textColor: [255, 255, 255],
                    fontStyle: "bold",
                    fontSize: 7.5
                },
                columnStyles: {
                    0: { cellWidth: 9, halign: "center", fontStyle: "bold" },
                    1: { cellWidth: 14, fontStyle: "bold" },
                    2: { cellWidth: 22, fontStyle: "bold" },
                    3: { cellWidth: 46 },
                    4: { cellWidth: 15, halign: "right" },
                    5: { cellWidth: 20, halign: "right" },
                    6: { cellWidth: 44 },
                    7: { cellWidth: 12, halign: "center" }
                },
                didParseCell(hook) {
                    if (hook.section === "head" && [4, 5].includes(hook.column.index)) {
                        hook.cell.styles.halign = "right";
                    }
                    if (hook.section === "head" && [0, 7].includes(hook.column.index)) {
                        hook.cell.styles.halign = "center";
                    }
                    if (hook.section !== "body") return;
                    const kind = rows[hook.row.index].kind;
                    if (kind === "start" || kind === "discharge") {
                        hook.cell.styles.fillColor = C.brandSoft;
                        hook.cell.styles.textColor = C.brandDark;
                        hook.cell.styles.fontStyle = "bold";
                    } else if (kind === "restricted") {
                        hook.cell.styles.fillColor = C.amberBg;
                        if (hook.column.index === 6) {
                            hook.cell.styles.textColor = C.amberInk;
                            hook.cell.styles.fontStyle = "bold";
                        }
                    } else if (hook.row.index % 2 === 0) {
                        hook.cell.styles.fillColor = C.zebra;
                    }
                },
                didDrawCell(hook) {
                    // Casilla para marcar cada parada y la descarga.
                    if (hook.section !== "body" || hook.column.index !== 7) return;
                    if (rows[hook.row.index].kind === "start") return;
                    const size = 3.6;
                    doc.setDrawColor(...C.muted);
                    doc.setLineWidth(0.3);
                    doc.roundedRect(
                        hook.cell.x + (hook.cell.width - size) / 2,
                        hook.cell.y + (hook.cell.height - size) / 2,
                        size, size, 0.6, 0.6, "S"
                    );
                },
                didDrawPage: drawContinuationHeader
            });

            return doc.lastAutoTable.finalY + 8;
        }


        /* ---------- Aplazados ---------- */

        function drawPostponed(y) {

            const postponed = data.postponed || [];

            y = ensureSpace(y, 24);

            text("Contenedores aplazados", M, y + 4, { size: 11, style: "bold" });
            text("Recogidas obligatorias que no caben en la ruta de hoy. No añadirlos sin autorización de la delegada.",
                M, y + 9.5, { size: 8, color: C.muted });
            y += 13;

            if (!postponed.length) {
                doc.setFillColor(...C.greenBg);
                doc.roundedRect(M, y, CW, 10, 1.5, 1.5, "F");
                text("Sin contenedores aplazados: todas las recogidas obligatorias del día están en la ruta.",
                    M + 4, y + 6.3, { size: 8.5, style: "bold", color: C.greenInk });
                return y + 17;
            }

            doc.autoTable({
                startY: y,
                head: [["Contenedor", "Barrio", "Ubicación", "Nivel", "Zona centro", "Observación"]],
                body: postponed.map(c => [
                    c.id,
                    c.barrio || "",
                    c.ubicacion || "",
                    c.nivel_pct === null ? "—" : `${format(c.nivel_pct, 1)} %`,
                    c.zona_restringida ? "Sí" : "No",
                    "Obligatorio no incluido en la ruta"
                ]),
                theme: "plain",
                margin: { top: CONT_TOP + 2, bottom: H - BOTTOM, left: M, right: M },
                styles: {
                    font: "helvetica", fontSize: 8.5, textColor: C.ink,
                    cellPadding: 2.2, lineColor: C.line, lineWidth: { bottom: 0.15 }
                },
                headStyles: { fillColor: C.redInk, textColor: [255, 255, 255], fontStyle: "bold", fontSize: 7.5 },
                bodyStyles: { fillColor: C.redBg },
                columnStyles: { 0: { fontStyle: "bold", cellWidth: 24 }, 3: { halign: "right", cellWidth: 16 } },
                didDrawPage: drawContinuationHeader
            });

            return doc.lastAutoTable.finalY + 8;
        }


        /* ---------- Instrucciones y observaciones ---------- */

        function drawClosing(y) {

            const instructions = [
                "Realizar las recogidas en el orden indicado y marcar cada parada al terminarla.",
                "En la zona centro, el vaciado debe terminar antes de las 11:00.",
                "Al final de cada viaje, volver a la base y descargar antes de empezar el siguiente.",
                "Horas y kilos son previsiones del modelo; anotar abajo cualquier incidencia (contenedor desbordado, acceso cortado...)."
            ];

            doc.setFontSize(8.5);
            const lines = instructions.map(item => doc.splitTextToSize(item, CW - 6));
            const listHeight = lines.reduce((t, l) => t + l.length * 4 + 1, 0);

            y = ensureSpace(y, 10 + listHeight + 38);

            text("Instrucciones", M, y + 4, { size: 11, style: "bold" });
            let ly = y + 10;
            doc.setFontSize(8.5);
            for (const l of lines) {
                doc.setFillColor(...C.brand);
                doc.circle(M + 1.2, ly - 1.1, 0.7, "F");
                doc.setFont("helvetica", "normal");
                doc.setTextColor(...C.ink);
                doc.text(l, M + 4, ly);
                ly += l.length * 4 + 1;
            }

            // Recuadro para el conductor.
            const boxY = ly + 4;
            doc.setDrawColor(...C.line);
            doc.setLineWidth(0.3);
            doc.roundedRect(M, boxY, CW, 30, 2, 2, "S");
            text("Observaciones del conductor", M + 4, boxY + 6, { size: 8, style: "bold", color: C.muted });
            for (let i = 0; i < 3; i++) {
                doc.line(M + 4, boxY + 13 + i * 6, M + CW * 0.66, boxY + 13 + i * 6);
            }
            text("Firma", M + CW * 0.72, boxY + 6, { size: 8, style: "bold", color: C.muted });
            doc.line(M + CW * 0.72, boxY + 25, W - M - 4, boxY + 25);

            return boxY + 34;
        }


        /* ---------- Montaje ---------- */

        drawMainHeader();

        let y = drawIndicators(52);
        y = drawWarnings(y);

        for (const trip of trips) {
            y = drawTrip(trip, y);
        }

        y = drawPostponed(y);
        drawClosing(y);

        // Pie y numeración.
        const pages = doc.getNumberOfPages();

        for (let page = 1; page <= pages; page++) {
            doc.setPage(page);
            doc.setDrawColor(...C.line);
            doc.setLineWidth(0.3);
            doc.line(M, H - 12, W - M, H - 12);
            text(`Madre Coraje · ${scenarioLabel(data)} · Datos previstos por el modelo de planificación`,
                M, H - 7, { size: 7.5, color: C.muted });
            text(`Página ${page} de ${pages}`, W - M, H - 7, { size: 7.5, color: C.muted, align: "right" });
        }

        doc.save(fileBase(data, selectedTrip) + ".pdf");
    }


    /* ======================================================
       05. LISTADO DE APLAZADOS (CSV)
    ====================================================== */

    function downloadPostponed(data) {

        if (!data) {
            throw new Error("No hay datos disponibles.");
        }

        const header = ["fecha", "contenedor", "barrio", "ubicacion", "nivel_pct", "decision", "observaciones"];
        const lines = [header.map(csvCell).join(";")];

        for (const container of data.postponed || []) {
            lines.push([
                DataService.CONFIG.fecha,
                container.id,
                container.barrio,
                container.ubicacion || "",
                numeric(container.nivel_pct),
                container.decision,
                "Recogida obligatoria no asignada"
            ].map(csvCell).join(";"));
        }

        saveFile(
            "﻿" + lines.join("\r\n"),
            `aplazados_${DataService.CONFIG.fecha}_escenario${data.scenario}_${data.waste}.csv`
        );
    }


    /* ======================================================
       06. IMPRESIÓN
    ====================================================== */

    function printRoute() {

        const sheet = document.getElementById("view-sheet");

        if (!sheet?.classList.contains("active")) {
            throw new Error("Abre primero la hoja de ruta.");
        }

        document.body.classList.add("printing-route");

        const cleanup = () => document.body.classList.remove("printing-route");

        window.addEventListener("afterprint", cleanup, { once: true });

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
        downloadCSV,
        downloadPostponed,
        printRoute
    });

})();
