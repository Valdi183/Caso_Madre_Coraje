/* ==========================================================
   MADRE CORAJE | GESTIÓN LOGÍSTICA INTELIGENTE
   economics.js
   Análisis económico, robustez y sensibilidad interactiva
========================================================== */

"use strict";

const EconomicsService = (() => {

    const $ = id => document.getElementById(id);
    const BASE_PATH = "../outputs/economia/";
    const charts = new Map();

    let data = null;
    let loadingPromise = null;
    let initialized = false;
    let activeTab = "dashboard";

    const POLICIES = [
        "fija",
        "sensores",
        "estimacion",
        "parcial"
    ];

    const LABELS = {
        fija: "Rutas fijas",
        sensores: "Sensores completos",
        estimacion: "Sin sensores",
        parcial: "Sensorización parcial"
    };

    const SHORT_LABELS = {
        fija: "Rutas fijas",
        sensores: "Completa",
        estimacion: "Sin sensores",
        parcial: "Parcial"
    };

    // Paleta de datos alineada con tokens.css (--brand-* y --data-*).
    const COLORS = {
        green: "#10b981",
        route: "#2563eb",
        gold: "#f59e0b",
        blue: "#8b5cf6",
        ink: "#0f1f3d",
        tooltip: "#0f1f3d",
        surface: "#ffffff",
        muted: "#5b6b84",
        grid: "#edf1f7",
        fija: "#94a3b8",
        sensores: "#8b5cf6",
        estimacion: "#0ea5e9",
        parcial: "#10b981"
    };

    const DEFAULTS = {
        installation: 165,
        monthly: 1.8,
        textile: 30,
        oil: 20,
        lifetime: 5
    };


    /* ======================================================
       01. UTILIDADES
    ====================================================== */

    function num(value) {
        if (
            value === null ||
            value === undefined ||
            String(value).trim() === ""
        ) {
            return null;
        }

        const n = Number(value);

        return Number.isFinite(n) ? n : null;
    }

    function fmt(value, decimals = 0) {
        const n = num(value);

        if (n === null) return "—";

        return new Intl.NumberFormat("es-ES", {
            minimumFractionDigits: decimals,
            maximumFractionDigits: decimals,
            useGrouping: "always"
        }).format(n);
    }

    function money(value) {
        return num(value) === null
            ? "—"
            : `${fmt(value, 2)} €`;
    }

    function signed(value, decimals = 2) {
        const n = num(value);

        if (n === null) return "—";

        const normalized =
            Math.abs(n) < 0.0000001 ? 0 : n;

        return `${normalized > 0 ? "+" : ""}${fmt(
            normalized,
            decimals
        )}`;
    }

    function escape(value) {
        return String(value ?? "—")
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#39;");
    }

    function costNoise(policy, waste = "TOTAL") {
        const row = data.multiseed.find(item =>
            item.politica === policy &&
            item.tipo === waste
        );

        return num(row?.coste_total_sd) ?? 0;
    }

    function costTolerance(policyA, policyB, waste = "TOTAL") {
        return Math.max(
            costNoise(policyA, waste),
            costNoise(policyB, waste)
        );
    }

    function metric(row, field) {
        const value = num(row?.[field]);

        if (value === null) {
            throw new Error(
                `Dato económico no válido: ${field}`
            );
        }

        return value;
    }

    function html(id, content) {
        const element = $(id);

        if (element) {
            element.innerHTML = content;
        }
    }

    function text(id, content) {
        const element = $(id);

        if (element) {
            element.textContent = content;
        }
    }

    function icons() {
        if (window.lucide) {
            lucide.createIcons();
        }
    }

    function reduction(previous, current) {
        return previous === 0
            ? null
            : (previous - current) / previous * 100;
    }

    function pct(value) {
        return value === null
            ? "—"
            : `${fmt(value, 1)} %`;
    }

    function card(label, value, detail, icon) {
        return `
            <article class="economic-metric">

                <div class="economic-metric-icon">
                    <i data-lucide="${icon}"></i>
                </div>

                <span>${escape(label)}</span>

                <strong>${escape(value)}</strong>

                <small>${escape(detail)}</small>

            </article>
        `;
    }

    function insight(title, description, icon = "info") {
        return `
            <div class="insight-icon">
                <i data-lucide="${icon}"></i>
            </div>

            <div>
                <h3>${escape(title)}</h3>
                <p>${escape(description)}</p>
            </div>
        `;
    }

    function table(headers, rows) {
        return `
            <table class="data-table economic-data-table">

                <thead>
                    <tr>
                        ${headers.map(header => `
                            <th scope="col">
                                ${escape(header)}
                            </th>
                        `).join("")}
                    </tr>
                </thead>

                <tbody>
                    ${rows.map(row => `
                        <tr>
                            ${row.map((cell, index) => `
                                <td class="${
                                    index === 0
                                        ? "container-id"
                                        : ""
                                }">
                                    ${escape(cell)}
                                </td>
                            `).join("")}
                        </tr>
                    `).join("")}
                </tbody>

            </table>
        `;
    }


    /* ======================================================
       02. LECTURA DE ARCHIVOS CSV
    ====================================================== */

    async function readCSV(path, required = []) {

        const response = await fetch(BASE_PATH + path);

        if (!response.ok) {
            throw new Error(
                `No se puede cargar ${path} (${response.status}).`
            );
        }

        const content = await response.text();

        const result = Papa.parse(content, {
            header: true,
            skipEmptyLines: "greedy",
            dynamicTyping: false,

            transformHeader: value =>
                value.replace(/^\uFEFF/, "").trim()
        });

        if (result.errors.length) {
            throw new Error(`CSV no válido: ${path}`);
        }

        const fields = result.meta.fields || [];

        const missing = required.filter(
            field => !fields.includes(field)
        );

        if (missing.length) {
            throw new Error(
                `${path}: faltan ${missing.join(", ")}`
            );
        }

        return result.data;
    }

    async function load() {

        if (data) return data;

        if (loadingPromise) return loadingPromise;

        loadingPromise = (async () => {

            const annualFields = [
                "politica",
                "tipo",
                "coste_rutas",
                "coste_desbordes",
                "coste_sensores",
                "coste_total",
                "desbordes"
            ];

            const [
                daily,
                annual,
                multiseed,
                robustness,
                estimation,
                sensitivity
            ] = await Promise.all([

                readCSV(
                    "mismo_dia_23nov.csv",
                    [
                        "tipo",
                        "escenario",
                        "coste_ruta",
                        "coste_desbordes",
                        "coste_total"
                    ]
                ),

                readCSV(
                    "anual.csv",
                    annualFields
                ),

                readCSV(
                    "multisemilla/anual_media.csv",
                    [...annualFields, "coste_total_sd"]
                ),

                readCSV(
                    "multisemilla/diferencia_vs_estimacion.csv",
                    ["semilla", "parcial"]
                ),

                readCSV(
                    "error_estimacion_23nov.csv",
                    ["tipo", "MAE_pp", "MAE_kg", "sesgo_pp"]
                ),

                readCSV(
                    "multisemilla/sensibilidad.csv",
                    ["parametro", "actual", "ruptura", "lectura"]
                )
            ]);

            data = {
                daily,
                annual,
                multiseed,
                robustness,
                estimation,
                sensitivity
            };

            return data;

        })();

        try {
            return await loadingPromise;
        } finally {
            loadingPromise = null;
        }
    }


    /* ======================================================
       03. ORGANIZACIÓN EN PESTAÑAS
    ====================================================== */

    const TABS = [
        {
            id: "dashboard",
            label: "Panel de control",
            icon: "layout-dashboard"
        },
        {
            id: "sensitivity",
            label: "¿Compensa sensorizar?",
            icon: "scale"
        }
    ];

    function makeTab(id) {

        const element = document.createElement("div");

        element.id = `econ-tab-${id}`;
        element.className = "econ-tab-content";
        element.hidden = id !== activeTab;

        element.setAttribute("role", "tabpanel");

        element.setAttribute(
            "aria-labelledby",
            `econ-button-${id}`
        );

        return element;
    }

    function wrapTable(id, label) {

        const element = $(id);

        if (!element) return;

        if (element.parentElement.tagName === "DETAILS") {
            return;
        }

        const details = document.createElement("details");

        details.className = "economic-details";

        const summary = document.createElement("summary");

        summary.textContent = label;

        element.before(details);

        details.append(summary, element);
    }

    function setupLayout() {

        if (initialized) return;

        const root = $("view-economics");

        const sensitivityPanel =
            $("sensitivity-table").closest("article.panel");


        /* Navegación entre el panel y el simulador */

        const tabBar = document.createElement("div");

        tabBar.className = "economic-tabs";

        tabBar.setAttribute("role", "tablist");

        tabBar.setAttribute(
            "aria-label",
            "Apartados del análisis económico"
        );

        tabBar.innerHTML = TABS.map(tab => `
            <button
                type="button"
                class="economic-tab-button"
                id="econ-button-${tab.id}"
                data-economic-tab="${tab.id}"
                role="tab"
                aria-controls="econ-tab-${tab.id}"
                aria-selected="${tab.id === activeTab}">

                <i data-lucide="${tab.icon}"></i>

                <span>${tab.label}</span>

            </button>
        `).join("");

        $("economics-status").after(tabBar);

        const dashboardTab = makeTab("dashboard");
        const sensitivityTab = makeTab("sensitivity");

        root.append(dashboardTab, sensitivityTab);

        dashboardTab.append($("econ-dashboard"));

        sensitivityTab.append(sensitivityPanel);


        /* Simulador económico */

        const simulator = document.createElement("article");

        simulator.className = "panel";

        simulator.innerHTML = createSimulatorHTML();

        sensitivityTab.prepend(simulator);


        /* Umbrales originales del modelo */

        const sensitivityTitle =
            sensitivityPanel.querySelector(".panel-header h2");

        const sensitivityDescription =
            sensitivityPanel.querySelector(".panel-header p");

        const sensitivityNote =
            sensitivityPanel.querySelector(".economic-footnote");

        if (sensitivityTitle) {
            sensitivityTitle.textContent =
                "Umbrales del modelo original";
        }

        if (sensitivityDescription) {
            sensitivityDescription.textContent =
                "Resultados de referencia con los parámetros económicos originales.";
        }

        if (sensitivityNote) {
            sensitivityNote.textContent =
                "Fuente: outputs/economia/multisemilla/sensibilidad.csv. " +
                "Estos umbrales no cambian con los controles. " +
                "Cada fila compara políticas concretas manteniendo " +
                "constantes los restantes parámetros. " +
                "Un umbral negativo de precio indica que reducirlo " +
                "a cero no basta para alcanzar el equilibrio " +
                "en esa comparación.";
        }

        wrapTable(
            "sensitivity-table",
            "Consultar umbrales de rentabilidad del modelo"
        );

        bindEvents();

        initialized = true;

        icons();
    }


    /* ======================================================
       04. NAVEGACIÓN INTERNA
    ====================================================== */

    function selectTab(tab) {

        if (!TABS.some(item => item.id === tab)) {
            return;
        }

        activeTab = tab;

        TABS.forEach(item => {

            const selected = item.id === tab;

            $(`econ-tab-${item.id}`).hidden = !selected;

            const button = $(`econ-button-${item.id}`);

            button.classList.toggle("active", selected);

            button.setAttribute("aria-selected", String(selected));

            button.tabIndex = selected ? 0 : -1;
        });

        safeRender();
    }



    /* ======================================================
       05. CONFIGURACIÓN DE GRÁFICOS
    ====================================================== */

    function createChart(id, config) {

        if (typeof Chart === "undefined") {

            throw new Error(
                "Chart.js no está disponible."
            );
        }

        const canvas = $(id);

        if (!canvas) return;

        const previous = Chart.getChart(canvas);

        if (previous) {
            previous.destroy();
        }

        const chart = new Chart(canvas, config);

        charts.set(id, chart);

        return chart;
    }

    function chartOptions({
        stacked = false,
        currency = true,
        horizontal = false,
        legend = true,
        suffix = ""
    } = {}) {

        const axis = horizontal ? "x" : "y";

        const category = horizontal ? "y" : "x";

        return {

            responsive: true,

            maintainAspectRatio: false,

            indexAxis: horizontal ? "y" : "x",

            layout: {
                padding: 12
            },

            plugins: {

                legend: {

                    display: legend,

                    position: "bottom",

                    labels: {

                        usePointStyle: true,

                        boxWidth: 9,

                        padding: 16,

                        font: {
                            family: "DM Sans",
                            size: 11
                        }
                    }
                },

                tooltip: {

                    backgroundColor: COLORS.tooltip,

                    padding: 12,

                    callbacks: {

                        label(context) {

                            const value = context.parsed[axis];

                            const output = currency
                                ? money(value)
                                : `${fmt(value, 2)}${suffix}`;

                            return `${
                                context.dataset.label || ""
                            }: ${output}`;
                        }
                    }
                }
            },

            scales: {

                [category]: {

                    stacked,

                    grid: {
                        display: false
                    },

                    ticks: {

                        color: COLORS.muted,

                        font: {
                            family: "DM Sans",
                            size: 11
                        }
                    }
                },

                [axis]: {

                    stacked,

                    beginAtZero: true,

                    grace: "15%",

                    grid: {
                        color: COLORS.grid
                    },

                    ticks: {

                        color: COLORS.muted,

                        callback(value) {

                            return currency
                                ? `${fmt(value)} €`
                                : `${fmt(value, 1)}${suffix}`;
                        }
                    }
                }
            }
        };
    }

    function valueLabels({
        stacked = false,
        horizontal = false,
        formatter = money
    } = {}) {

        return {

            id: "economicValueLabels",

            afterDatasetsDraw(chart) {

                const { ctx } = chart;

                ctx.save();

                ctx.font = "600 11px DM Sans, sans-serif";

                ctx.fillStyle = COLORS.ink;

                const visible = chart.data.datasets
                    .map((dataset, index) => index)
                    .filter(index =>
                        chart.isDatasetVisible(index)
                    );

                if (!visible.length) {

                    ctx.restore();

                    return;
                }

                if (stacked) {

                    const last = visible[visible.length - 1];

                    const meta = chart.getDatasetMeta(last);

                    meta.data.forEach((element, index) => {

                        const total = visible.reduce(
                            (sum, datasetIndex) =>

                                sum + Number(
                                    chart.data.datasets[
                                        datasetIndex
                                    ].data[index] || 0
                                ),

                            0
                        );

                        drawLabel(element, total);
                    });

                } else {

                    visible.forEach(datasetIndex => {

                        const meta =
                            chart.getDatasetMeta(datasetIndex);

                        meta.data.forEach((element, index) => {

                            drawLabel(
                                element,

                                Number(
                                    chart.data.datasets[
                                        datasetIndex
                                    ].data[index]
                                )
                            );
                        });
                    });
                }

                function drawLabel(element, value) {

                    if (!Number.isFinite(value)) return;

                    if (horizontal) {

                        ctx.textAlign =
                            value < 0 ? "right" : "left";

                        ctx.textBaseline = "middle";

                        ctx.fillText(
                            formatter(value),
                            element.x + (value < 0 ? -6 : 6),
                            element.y
                        );

                    } else {

                        ctx.textAlign = "center";

                        ctx.textBaseline =
                            value < 0 ? "top" : "bottom";

                        ctx.fillText(
                            formatter(value),
                            element.x,
                            element.y + (value < 0 ? 6 : -6)
                        );
                    }
                }

                ctx.restore();
            }
        };
    }


    /* ======================================================
       06. INDICADORES DEL 23 DE NOVIEMBRE
    ====================================================== */

    function minutesOf(time) {
        const match = String(time || "").match(/^(\d{1,2}):(\d{2})$/);
        return match ? Number(match[1]) * 60 + Number(match[2]) : null;
    }

    function compareTable(a, b, selected = 0) {

        const rows = [
            { label: "Contenedores recogidos", field: "contenedores", decimals: 0 },
            { label: "Viajes", field: "viajes", decimals: 0 },
            { label: "Kg planificados", field: "kg_plan", decimals: 1, unit: " kg" },
            { label: "Distancia", field: "km", decimals: 2, unit: " km", better: "lower" },
            { label: "Hora de fin", field: "hora_fin", time: true, better: "lower" },
            { label: "Coste de ruta", field: "coste_ruta", money: true, better: "lower" },
            { label: "Desbordes esperados (evaluados con lecturas reales)", field: "desbordes_esperados_reales", decimals: 2, better: "lower" },
            { label: "Coste esperado de desbordes", field: "coste_desbordes", money: true, better: "lower" },
            { label: "Coste total diario", field: "coste_total", money: true, better: "lower", total: true }
        ];

        const show = (row, value) => row.time
            ? escape(value)
            : row.money
                ? money(value)
                : `${fmt(value, row.decimals)}${row.unit || ""}`;

        const body = rows.map(row => {

            const va = row.time ? minutesOf(a[row.field]) : num(a[row.field]);
            const vb = row.time ? minutesOf(b[row.field]) : num(b[row.field]);
            const diff = va !== null && vb !== null ? vb - va : null;

            let diffText = "—";

            if (diff !== null) {
                diffText = row.time
                    ? `${signed(diff, 0)} min`
                    : row.money
                        ? `${signed(diff)} €`
                        : `${signed(diff, row.decimals)}${row.unit || ""}`;
            }

            const best = row.better === "lower" && diff
                ? (diff > 0 ? "a" : "b")
                : null;

            const cell = (side, raw) => `
                <td class="numeric${best === side ? " is-better" : ""}${
                    (side === "a" ? 1 : 2) === selected ? " is-selected" : ""
                }">
                    ${show(row, raw)}
                </td>`;

            return `
                <tr class="${row.total ? "is-total" : ""}">
                    <th scope="row">${escape(row.label)}</th>
                    ${cell("a", a[row.field])}
                    ${cell("b", b[row.field])}
                    <td class="numeric diff-cell${
                        best === "a" ? " is-worse" : best === "b" ? " is-gain" : ""
                    }">${diffText}</td>
                </tr>`;
        }).join("");

        return `
            <table class="data-table economic-data-table compare-table">
                <thead>
                    <tr>
                        <th scope="col">Indicador</th>
                        <th scope="col" class="numeric${selected === 1 ? " is-selected" : ""}">Con sensores</th>
                        <th scope="col" class="numeric${selected === 2 ? " is-selected" : ""}">Sin sensores</th>
                        <th scope="col" class="numeric">Diferencia</th>
                    </tr>
                </thead>
                <tbody>${body}</tbody>
            </table>`;
    }


    /* ======================================================
       07. DATOS ANUALES
    ====================================================== */

    function getAnnualRows(waste, method) {

        const source = method === "annual"

            ? data.annual

            : data.multiseed;

        return POLICIES.map(policy => {

            const row = source.find(item =>

                item.politica === policy &&

                item.tipo === waste
            );

            if (!row) {

                throw new Error(
                    `Falta la política ${policy} para ${waste}.`
                );
            }

            return row;

        }).sort((a, b) =>

            metric(a, "coste_total") -

            metric(b, "coste_total")
        );
    }


    /* ======================================================
       08. PANEL DE CONTROL ECONÓMICO
       Tres desplegables (escenario, residuo y política de
       referencia) gobiernan todos los indicadores y gráficos.
    ====================================================== */

    // Cada escenario del día corresponde a una política anual.
    const SCENARIO_POLICY = { 1: "sensores", 2: "estimacion" };

    const SCENARIO_LABEL = { 1: "Con sensores", 2: "Sin sensores" };

    const WASTE_LABEL = {
        TOTAL: "textil y aceite",
        TEX: "textil",
        ACE: "aceite"
    };

    const COST_PARTS = [
        { field: "coste_rutas", label: "Rutas", color: COLORS.route },
        { field: "coste_desbordes", label: "Desbordes", color: COLORS.gold },
        { field: "coste_sensores", label: "Sensores", color: COLORS.blue }
    ];

    const kpiMemory = new Map();

    function readFilters() {
        return {
            scenario: Number($("econ-scenario").value) === 2 ? 2 : 1,
            waste: $("econ-waste").value || "TOTAL",
            reference: $("econ-reference").value || "fija"
        };
    }

    function euros(value) {
        return `${fmt(value, 0)} €`;
    }

    function rgba(hex, alpha) {
        const n = parseInt(hex.slice(1), 16);
        return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
    }

    // La leyenda usa el color pleno de cada serie aunque algunas barras
    // vayan atenuadas para resaltar el escenario.
    function solidLegend(options, colors) {
        options.plugins.legend.labels.generateLabels = chart =>
            Chart.defaults.plugins.legend.labels.generateLabels(chart)
                .map((item, index) => ({
                    ...item,
                    fillStyle: colors[index],
                    strokeStyle: colors[index]
                }));
        return options;
    }

    function reduceMotion() {
        return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    }

    function annualRow(policy, waste) {

        const row = data.multiseed.find(item =>
            item.politica === policy && item.tipo === waste
        );

        if (!row) {
            throw new Error(`Falta la política ${policy} para ${waste}.`);
        }

        return row;
    }

    /* Plan del 23-nov de un escenario. Con "textil y aceite" se suman
       los dos vehículos; la hora de fin es la del último en terminar. */

    function dailyRow(scenario, waste) {

        const rows = data.daily.filter(row =>
            String(row.escenario).startsWith(String(scenario)) &&
            (waste === "TOTAL" || row.tipo === waste)
        );

        if (!rows.length) {
            throw new Error("Faltan datos del 23 de noviembre.");
        }

        if (rows.length === 1) return rows[0];

        const sum = field => rows.reduce((total, row) => total + metric(row, field), 0);

        const lastEnd = rows
            .map(row => row.hora_fin)
            .sort((a, b) => minutesOf(a) - minutesOf(b))
            .pop();

        return {
            tipo: "TOTAL",
            escenario: rows[0].escenario,
            contenedores: sum("contenedores"),
            viajes: sum("viajes"),
            kg_plan: sum("kg_plan"),
            km: sum("km"),
            hora_fin: lastEnd,
            coste_ruta: sum("coste_ruta"),
            desbordes_esperados_reales: sum("desbordes_esperados_reales"),
            coste_desbordes: sum("coste_desbordes"),
            coste_total: sum("coste_total")
        };
    }

    /* Políticas empatadas con la más barata (diferencia menor que la
       variabilidad entre semillas). */

    function cheapest(waste) {

        const rows = getAnnualRows(waste, "multiseed");
        const best = rows[0];

        const tied = rows.filter(row =>
            Math.abs(metric(row, "coste_total") - metric(best, "coste_total")) <=
            Math.max(0.005, costTolerance(best.politica, row.politica, waste))
        );

        return { rows, best, tied };
    }


    /* ---------- Variación frente a la referencia ---------- */

    function deltaBadge(diff, {
        unit = " €",
        decimals = 0,
        relative = null,
        vs = "",
        lowerIsBetter = true
    } = {}) {

        if (diff === null || !Number.isFinite(diff)) return "";

        const tiny = Math.abs(diff) < 0.5 * Math.pow(10, -decimals);

        const state = tiny
            ? "is-neutral"
            : (diff < 0) === lowerIsBetter ? "is-good" : "is-bad";

        const icon = tiny
            ? "equal"
            : diff < 0 ? "trending-down" : "trending-up";

        const rel = relative !== null && Number.isFinite(relative) && !tiny
            ? ` (${signed(relative, 0)} %)`
            : "";

        return `
            <span class="econ-delta ${state}">
                <i data-lucide="${icon}"></i>${escape(`${signed(diff, decimals)}${unit}${rel}`)}
            </span>
            <small class="econ-delta-label">${escape(vs)}</small>`;
    }

    function referenceBadge() {
        return `
            <span class="econ-delta is-neutral">
                <i data-lucide="flag"></i>Política de referencia
            </span>`;
    }

    function kpiTile({ key, scope, label, value, number, decimals = 0, suffix = "", icon, delta, primary = false }) {
        return `
            <article class="econ-kpi${primary ? " is-primary" : ""}">
                <div class="econ-kpi-top">
                    <span class="econ-kpi-icon"><i data-lucide="${icon}"></i></span>
                    <span class="econ-kpi-scope">${escape(scope)}</span>
                </div>
                <span class="econ-kpi-label">${escape(label)}</span>
                <strong class="econ-kpi-value"
                        data-key="${key}"
                        data-value="${number}"
                        data-decimals="${decimals}"
                        data-suffix="${escape(suffix)}">${escape(value)}</strong>
                <div class="econ-kpi-delta">${delta || ""}</div>
            </article>`;
    }

    /* Recuento animado de las cifras al cambiar un desplegable. */

    function animateKpis() {

        document.querySelectorAll("#econ-kpis [data-key]").forEach(element => {

            const key = element.dataset.key;
            const to = Number(element.dataset.value);
            const from = kpiMemory.has(key) ? kpiMemory.get(key) : 0;
            const decimals = Number(element.dataset.decimals) || 0;
            const suffix = element.dataset.suffix || "";
            const final = element.textContent;

            kpiMemory.set(key, to);

            if (!Number.isFinite(to) || from === to || reduceMotion()) return;

            const start = performance.now();

            const step = now => {
                const t = Math.min(1, (now - start) / 700);
                const eased = 1 - Math.pow(1 - t, 3);
                element.textContent = t < 1
                    ? `${fmt(from + (to - from) * eased, decimals)}${suffix}`
                    : final;
                if (t < 1) requestAnimationFrame(step);
            };

            requestAnimationFrame(step);
        });
    }


    /* ---------- Gráficos que se actualizan sin recrearse ---------- */

    function upsertChart(id, config) {

        const canvas = $(id);

        if (!canvas) return null;

        const chart = Chart.getChart(canvas);

        if (!chart || chart.config.type !== config.type) {
            return createChart(id, config);
        }

        chart.data.labels = config.data.labels;

        config.data.datasets.forEach((dataset, index) => {
            if (chart.data.datasets[index]) {
                Object.assign(chart.data.datasets[index], dataset);
            } else {
                chart.data.datasets.push(dataset);
            }
        });

        chart.data.datasets.length = config.data.datasets.length;
        chart.options = config.options;
        chart.update();

        return chart;
    }

    // Bigotes de ±1 desviación típica en barras horizontales.
    const errorBars = {
        id: "econErrorBars",
        afterDatasetsDraw(chart) {
            const dataset = chart.data.datasets[0];
            if (!dataset?.sd) return;
            const { ctx, scales: { x } } = chart;
            ctx.save();
            ctx.strokeStyle = COLORS.ink;
            ctx.lineWidth = 1.4;
            chart.getDatasetMeta(0).data.forEach((bar, index) => {
                const value = Number(dataset.data[index]);
                const sd = Number(dataset.sd[index]);
                if (!sd) return;
                const x1 = x.getPixelForValue(Math.max(0, value - sd));
                const x2 = x.getPixelForValue(value + sd);
                const y = bar.y;
                ctx.beginPath();
                ctx.moveTo(x1, y); ctx.lineTo(x2, y);
                ctx.moveTo(x1, y - 5); ctx.lineTo(x1, y + 5);
                ctx.moveTo(x2, y - 5); ctx.lineTo(x2, y + 5);
                ctx.stroke();
            });
            ctx.restore();
        }
    };

    // Total en el centro del gráfico circular.
    const donutCenter = {
        id: "econDonutCenter",
        afterDraw(chart) {
            const { ctx, chartArea } = chart;
            if (!chartArea) return;
            const total = chart.data.datasets[0].data.reduce((t, v) => t + Number(v || 0), 0);
            const x = (chartArea.left + chartArea.right) / 2;
            const y = (chartArea.top + chartArea.bottom) / 2;
            ctx.save();
            ctx.textAlign = "center";
            ctx.textBaseline = "middle";
            ctx.fillStyle = COLORS.ink;
            ctx.font = "800 20px Manrope, sans-serif";
            ctx.fillText(euros(total), x, y - 7);
            ctx.fillStyle = COLORS.muted;
            ctx.font = "600 11px 'DM Sans', sans-serif";
            ctx.fillText("al año", x, y + 13);
            ctx.restore();
        }
    };


    /* ---------- Secciones del panel ---------- */

    function renderFilterSummary(f, policy) {
        text(
            "econ-filter-summary",
            `${SCENARIO_LABEL[f.scenario]} equivale a la política «${LABELS[policy]}». ` +
            `Residuo: ${WASTE_LABEL[f.waste]}. ` +
            (policy === f.reference
                ? "Es también la política de referencia."
                : `Se compara con «${LABELS[f.reference]}».`)
        );
    }

    function renderKpis(f, policy) {

        const other = f.scenario === 1 ? 2 : 1;
        const current = annualRow(policy, f.waste);
        const reference = annualRow(f.reference, f.waste);
        const today = dailyRow(f.scenario, f.waste);
        const alternative = dailyRow(other, f.waste);
        const sameReference = policy === f.reference;

        const vsReference = `frente a ${LABELS[f.reference].toLowerCase()}`;
        const vsOther = `frente al plan ${SCENARIO_LABEL[other].toLowerCase()}`;

        const versus = (field, options = {}) => {
            if (sameReference) return referenceBadge();
            const a = metric(current, field);
            const b = metric(reference, field);
            return deltaBadge(a - b, {
                relative: b ? (a - b) / b * 100 : null,
                vs: vsReference,
                ...options
            });
        };

        const daily = (field, options = {}) => deltaBadge(
            metric(today, field) - metric(alternative, field),
            { vs: vsOther, ...options }
        );

        html("econ-kpis", [
            kpiTile({
                key: "annual-cost",
                scope: "Año simulado",
                label: "Coste anual total",
                value: euros(current.coste_total),
                number: metric(current, "coste_total"),
                suffix: " €",
                icon: "wallet",
                primary: true,
                delta: versus("coste_total")
            }),
            kpiTile({
                key: "annual-overflows",
                scope: "Año simulado",
                label: "Desbordes al año",
                value: fmt(current.desbordes, 1),
                number: metric(current, "desbordes"),
                decimals: 1,
                icon: "triangle-alert",
                delta: versus("desbordes", { unit: "", decimals: 1 })
            }),
            kpiTile({
                key: "annual-sensors",
                scope: "Año simulado",
                label: "Coste de sensores",
                value: euros(current.coste_sensores),
                number: metric(current, "coste_sensores"),
                suffix: " €",
                icon: "radio",
                delta: sameReference
                    ? referenceBadge()
                    : deltaBadge(
                        metric(current, "coste_sensores") - metric(reference, "coste_sensores"),
                        { vs: vsReference }
                    )
            }),
            kpiTile({
                key: "day-cost",
                scope: "23 de noviembre",
                label: "Coste del día",
                value: money(today.coste_total),
                number: metric(today, "coste_total"),
                decimals: 2,
                suffix: " €",
                icon: "calendar-days",
                delta: daily("coste_total", { unit: " €", decimals: 2 })
            }),
            kpiTile({
                key: "day-overflows",
                scope: "23 de noviembre",
                label: "Desbordes esperados",
                value: fmt(today.desbordes_esperados_reales, 2),
                number: metric(today, "desbordes_esperados_reales"),
                decimals: 2,
                icon: "activity",
                delta: daily("desbordes_esperados_reales", { unit: "", decimals: 2 })
            }),
            kpiTile({
                key: "day-km",
                scope: "23 de noviembre",
                label: "Distancia recorrida",
                value: `${fmt(today.km, 1)} km`,
                number: metric(today, "km"),
                decimals: 1,
                suffix: " km",
                icon: "route",
                delta: daily("km", { unit: " km", decimals: 1 })
            })
        ].join(""));

        animateKpis();
    }

    function renderAnnualChart(f, policy, ranking) {

        const rows = ranking.rows;

        const emphasis = row =>
            row.politica === policy || row.politica === f.reference ? 1 : 0.32;

        const tags = row => [
            row.politica === policy ? "Escenario" : "",
            row.politica === f.reference ? "Referencia" : ""
        ].filter(Boolean).join(" · ");

        const options = chartOptions({ stacked: true });

        options.plugins.tooltip.callbacks.footer = items => {
            const row = rows[items[0].dataIndex];
            return `Total: ${euros(row.coste_total)} (±${euros(row.coste_total_sd)})`;
        };

        options.scales.x.ticks.font = { weight: "600" };

        solidLegend(options, COST_PARTS.map(part => part.color));

        upsertChart("econ-annual-chart", {
            type: "bar",
            data: {
                labels: rows.map(row => {
                    const tag = tags(row);
                    return tag ? [SHORT_LABELS[row.politica], tag] : SHORT_LABELS[row.politica];
                }),
                datasets: COST_PARTS.map(part => ({
                    label: part.label,
                    data: rows.map(row => metric(row, part.field)),
                    backgroundColor: rows.map(row => rgba(part.color, emphasis(row))),
                    borderRadius: 4,
                    barPercentage: 0.62,
                    categoryPercentage: 0.8,
                    maxBarThickness: 76
                }))
            },
            options,
            plugins: [valueLabels({ stacked: true, formatter: euros })]
        });

        text(
            "econ-annual-subtitle",
            `Coste medio de un año para ${WASTE_LABEL[f.waste]} (5 simulaciones). ` +
            "Resaltadas: la política del escenario y la de referencia."
        );

        const tag = $("econ-best-tag");

        if (tag) {
            tag.className = `econ-tag${ranking.tied.length > 1 ? " is-tie" : ""}`;
            tag.innerHTML = ranking.tied.length > 1
                ? `<i data-lucide="scale"></i>Empate en coste: ${escape(ranking.tied.map(row => SHORT_LABELS[row.politica]).join(" ≈ "))}`
                : `<i data-lucide="award"></i>Más barata: ${escape(LABELS[ranking.best.politica])}`;
        }
    }

    function renderMixChart(f, policy) {

        const row = annualRow(policy, f.waste);
        const values = COST_PARTS.map(part => metric(row, part.field));
        const total = values.reduce((t, v) => t + v, 0);

        const options = chartOptions({ legend: false });

        delete options.scales;
        options.cutout = "70%";
        options.plugins.tooltip.callbacks.label = context =>
            `${context.label}: ${euros(context.parsed)} (${fmt(total ? context.parsed / total * 100 : 0, 1)} %)`;

        upsertChart("econ-mix-chart", {
            type: "doughnut",
            data: {
                labels: COST_PARTS.map(part => part.label),
                datasets: [{
                    data: values,
                    backgroundColor: COST_PARTS.map(part => part.color),
                    borderColor: COLORS.surface,
                    borderWidth: 3,
                    hoverOffset: 6
                }]
            },
            options,
            plugins: [donutCenter]
        });

        text(
            "econ-mix-subtitle",
            `${LABELS[policy]} · ${WASTE_LABEL[f.waste]}`
        );

        html("econ-mix-legend", COST_PARTS.map((part, index) => `
            <li>
                <span class="econ-mix-dot" style="background:${part.color}"></span>
                <span class="econ-mix-name">${escape(part.label)}</span>
                <strong>${euros(values[index])}</strong>
                <small>${fmt(total ? values[index] / total * 100 : 0, 1)} %</small>
            </li>`).join(""));
    }

    function renderDailyChart(f) {

        const plans = [1, 2].map(scenario => dailyRow(scenario, f.waste));
        const emphasis = index => index + 1 === f.scenario ? 1 : 0.32;

        upsertChart("econ-daily-chart", {
            type: "bar",
            data: {
                labels: [1, 2].map(scenario => scenario === f.scenario
                    ? [SCENARIO_LABEL[scenario], "Escenario seleccionado"]
                    : SCENARIO_LABEL[scenario]),
                datasets: [
                    {
                        label: "Coste de ruta",
                        data: plans.map(row => metric(row, "coste_ruta")),
                        backgroundColor: plans.map((row, index) => rgba(COLORS.route, emphasis(index))),
                        borderRadius: 4,
                        maxBarThickness: 90
                    },
                    {
                        label: "Coste esperado de desbordes",
                        data: plans.map(row => metric(row, "coste_desbordes")),
                        backgroundColor: plans.map((row, index) => rgba(COLORS.gold, emphasis(index))),
                        borderRadius: 4,
                        maxBarThickness: 90
                    }
                ]
            },
            options: solidLegend(chartOptions({ stacked: true }), [COLORS.route, COLORS.gold]),
            plugins: [valueLabels({ stacked: true })]
        });

        text(
            "econ-daily-subtitle",
            `Plan de ${WASTE_LABEL[f.waste]} de cada escenario, evaluado con las lecturas reales del día.`
        );
    }

    function renderOverflowChart(f, policy) {

        const rows = [...POLICIES]
            .map(item => annualRow(item, f.waste))
            .sort((a, b) => metric(a, "desbordes") - metric(b, "desbordes"));

        const emphasis = row =>
            row.politica === policy || row.politica === f.reference ? 1 : 0.32;

        const options = chartOptions({
            horizontal: true,
            currency: false,
            legend: false,
            suffix: " desbordes"
        });

        options.scales.x.grace = "8%";
        options.scales.x.ticks.callback = value => fmt(value, 0);
        options.plugins.tooltip.callbacks.label = context => {
            const row = rows[context.dataIndex];
            return `${fmt(row.desbordes, 1)} desbordes (±${fmt(row.desbordes_sd, 1)})`;
        };

        upsertChart("econ-overflow-chart", {
            type: "bar",
            data: {
                labels: rows.map(row => `${SHORT_LABELS[row.politica]} · ${fmt(row.desbordes, 1)}`),
                datasets: [{
                    label: "Desbordes al año",
                    data: rows.map(row => metric(row, "desbordes")),
                    sd: rows.map(row => num(row.desbordes_sd) || 0),
                    backgroundColor: rows.map(row => rgba(COLORS[row.politica], emphasis(row))),
                    borderRadius: 4,
                    barPercentage: 0.7,
                    maxBarThickness: 34
                }]
            },
            options,
            plugins: [errorBars]
        });
    }

    function renderDailyTable(f) {
        html(
            "econ-daily-table",
            compareTable(dailyRow(1, f.waste), dailyRow(2, f.waste), f.scenario)
        );
    }

    function renderEstimationPanel(f) {

        const order = { TEX: 0, ACE: 1 };

        const rows = data.estimation
            .filter(row => f.waste === "TOTAL" || row.tipo === f.waste)
            .sort((a, b) => (order[a.tipo] ?? 9) - (order[b.tipo] ?? 9));

        const name = tipo => tipo === "ACE" ? "Aceite" : tipo === "TEX" ? "Textil" : tipo;

        const intro = f.scenario === 2
            ? `<p class="econ-estimation-note is-active"><i data-lucide="info"></i>El escenario seleccionado planifica con estas estimaciones.</p>`
            : `<p class="econ-estimation-note"><i data-lucide="info"></i>Con sensores no se estima: es el error que se evita.</p>`;

        html("econ-estimation", intro + rows.map(row => {

            const bias = metric(row, "sesgo_pp");
            const high = metric(row, "pct_error_mayor_15pp");

            return `
                <article class="estimation-card is-compact">
                    <header class="estimation-card-header">
                        <h4>${escape(name(row.tipo))}</h4>
                        <span>${fmt(row.contenedores)} contenedores</span>
                    </header>
                    <div class="estimation-main">
                        <strong>${fmt(row.MAE_pp, 2)}<small> pp</small></strong>
                        <span>Error medio · ${fmt(row.MAE_kg, 2)} kg por contenedor</span>
                    </div>
                    <dl class="estimation-stats">
                        <div>
                            <dt>Sesgo</dt>
                            <dd>${signed(bias)} pp</dd>
                            <small>${bias < -0.5 ? "Estima menos llenado del real" : bias > 0.5 ? "Estima más llenado del real" : "Sin sesgo apreciable"}</small>
                        </div>
                        <div>
                            <dt>Error máximo</dt>
                            <dd>${fmt(row.error_max_pp, 1)} pp</dd>
                            <small>${fmt(high, 1)} % con error &gt; 15 pp</small>
                        </div>
                    </dl>
                    <span class="estimation-bar is-${high > 10 ? "warning" : "ok"}"
                          role="img"
                          aria-label="${fmt(high, 1)} % de contenedores con error mayor de 15 puntos">
                        <span style="width:${Math.max(high, 1.5).toFixed(1)}%"></span>
                    </span>
                </article>`;
        }).join(""));
    }

    function renderRanking(f, policy, ranking) {

        const reference = annualRow(f.reference, f.waste);
        const referenceTotal = metric(reference, "coste_total");
        const tiedIds = new Set(ranking.tied.map(row => row.politica));

        const body = ranking.rows.map((row, index) => {

            const total = metric(row, "coste_total");
            const diff = total - referenceTotal;

            const badges = [
                row.politica === policy ? '<span class="econ-badge is-scenario">Escenario</span>' : "",
                row.politica === f.reference ? '<span class="econ-badge is-reference">Referencia</span>' : "",
                tiedIds.has(row.politica)
                    ? `<span class="econ-badge is-best">${ranking.tied.length > 1 ? "Empate más barato" : "Más barata"}</span>`
                    : ""
            ].join("");

            return `
                <tr class="${row.politica === policy ? "is-selected" : ""}">
                    <td class="econ-rank">${index + 1}</td>
                    <th scope="row">
                        <span class="econ-policy">
                            <i style="background:${COLORS[row.politica]}"></i>${escape(LABELS[row.politica])}
                        </span>
                        <span class="econ-badges">${badges}</span>
                    </th>
                    <td class="numeric"><strong>${euros(total)}</strong><small class="cell-sub">±${euros(row.coste_total_sd)}</small></td>
                    <td class="numeric">${euros(row.coste_rutas)}</td>
                    <td class="numeric">${euros(row.coste_desbordes)}</td>
                    <td class="numeric">${euros(row.coste_sensores)}</td>
                    <td class="numeric">${fmt(row.desbordes, 1)}</td>
                    <td class="numeric ${row.politica === f.reference ? "" : diff < 0 ? "is-gain" : diff > 0 ? "is-worse" : ""}">
                        ${row.politica === f.reference ? "—" : `${signed(diff, 0)} €`}
                    </td>
                </tr>`;
        }).join("");

        html("econ-ranking", `
            <table class="data-table econ-ranking-table">
                <thead>
                    <tr>
                        <th scope="col">#</th>
                        <th scope="col">Política</th>
                        <th scope="col" class="numeric">Coste anual</th>
                        <th scope="col" class="numeric">Rutas</th>
                        <th scope="col" class="numeric">Desbordes (€)</th>
                        <th scope="col" class="numeric">Sensores</th>
                        <th scope="col" class="numeric">Desbordes / año</th>
                        <th scope="col" class="numeric">Frente a ${escape(SHORT_LABELS[f.reference].toLowerCase())}</th>
                    </tr>
                </thead>
                <tbody>${body}</tbody>
            </table>`);

        text(
            "econ-ranking-subtitle",
            `${WASTE_LABEL[f.waste][0].toUpperCase()}${WASTE_LABEL[f.waste].slice(1)}: ` +
            "ordenadas de menor a mayor coste anual medio."
        );
    }

    function renderDashboardInsight(f, policy, ranking) {

        const current = annualRow(policy, f.waste);
        const reference = annualRow(f.reference, f.waste);
        const diff = metric(current, "coste_total") - metric(reference, "coste_total");
        const rel = metric(reference, "coste_total")
            ? Math.abs(diff) / metric(reference, "coste_total") * 100
            : 0;

        const position = ranking.rows.findIndex(row => row.politica === policy) + 1;
        const tiedWith = ranking.tied
            .filter(row => row.politica !== policy)
            .map(row => LABELS[row.politica].toLowerCase());

        const other = f.scenario === 1 ? 2 : 1;
        const today = metric(dailyRow(f.scenario, f.waste), "coste_total");
        const alternative = metric(dailyRow(other, f.waste), "coste_total");

        let annual = `En un año, «${LABELS[policy]}» cuesta ${euros(current.coste_total)} ` +
            `en ${WASTE_LABEL[f.waste]}`;

        annual += policy === f.reference
            ? "."
            : `: ${euros(Math.abs(diff))} ${diff < 0 ? "menos" : "más"} que ` +
              `${LABELS[f.reference].toLowerCase()} (${fmt(rel, 1)} %).`;

        annual += ` Queda ${position}.ª de ${ranking.rows.length} en coste` +
            (tiedWith.length && ranking.tied.some(row => row.politica === policy)
                ? `, empatada con ${tiedWith.join(" y ")}.`
                : ".");

        const day = ` El 23 de noviembre su plan cuesta ${money(today)}, ` +
            `${money(Math.abs(today - alternative))} ${today <= alternative ? "menos" : "más"} ` +
            `que el plan ${SCENARIO_LABEL[other].toLowerCase()}.`;

        html(
            "econ-insight",
            insight(
                `Escenario ${SCENARIO_LABEL[f.scenario].toLowerCase()} · política «${LABELS[policy]}»`,
                annual + day,
                "lightbulb"
            )
        );
    }

    function renderDashboard() {

        const f = readFilters();
        const policy = SCENARIO_POLICY[f.scenario];
        const ranking = cheapest(f.waste);

        renderFilterSummary(f, policy);
        renderKpis(f, policy);
        renderAnnualChart(f, policy, ranking);
        renderMixChart(f, policy);
        renderDailyChart(f);
        renderOverflowChart(f, policy);
        renderDailyTable(f);
        renderEstimationPanel(f);
        renderRanking(f, policy, ranking);
        renderDashboardInsight(f, policy, ranking);
    }



    /* ======================================================
       09. SIMULADOR ECONÓMICO
    ====================================================== */

    function sliderHTML(
        id,
        label,
        min,
        max,
        step,
        value,
        unit
    ) {

        return `
            <div class="sim-control">

                <div class="sim-control-heading">

                    <label for="${id}">
                        ${escape(label)}
                    </label>

                    <output
                        id="${id}-value"
                        for="${id}">
                    </output>

                </div>

                <input
                    type="range"
                    id="${id}"
                    min="${min}"
                    max="${max}"
                    step="${step}"
                    value="${value}">

                <div class="sim-range-labels">

                    <span>${fmt(min)} ${unit}</span>

                    <span>${fmt(max)} ${unit}</span>

                </div>

            </div>
        `;
    }

    function createSimulatorHTML() {

        return `
            <div class="panel-header">

                <div>

                    <h2>
                        ¿Compensa sensorizar?
                    </h2>

                    <p>
                        Cambia el precio de los sensores o el coste de un
                        desborde y comprueba si la política más barata sigue
                        siendo la misma (preguntas 4 y 6 del caso). Se recalculan
                        los costes anuales con los resultados ya simulados:
                        las rutas y los desbordes no cambian.
                    </p>

                </div>

                <i data-lucide="sliders-horizontal"></i>

            </div>

            <div class="simulator-layout">

                <div class="simulator-controls">

                    <h3>Parámetros de decisión</h3>

                    <p class="economic-footnote">

                        Vida útil del sensor: 5 años.

                        Resultados medios de simulación.

                    </p>

                    ${sliderHTML(
                        "sim-installation",
                        "Instalación por sensor",
                        0,
                        350,
                        1,
                        DEFAULTS.installation,
                        "€"
                    )}

                    ${sliderHTML(
                        "sim-monthly",
                        "Cuota mensual por sensor",
                        0,
                        6,
                        0.1,
                        DEFAULTS.monthly,
                        "€"
                    )}

                    ${sliderHTML(
                        "sim-textile",
                        "Coste de desborde textil",
                        0,
                        180,
                        1,
                        DEFAULTS.textile,
                        "€"
                    )}

                    ${sliderHTML(
                        "sim-oil",
                        "Coste de desborde aceite",
                        0,
                        120,
                        1,
                        DEFAULTS.oil,
                        "€"
                    )}

                    <div class="sim-annual-sensor">

                        <span>
                            Coste anual por sensor
                        </span>

                        <strong id="sim-sensor-annual">
                            —
                        </strong>

                    </div>

                    <button
                        type="button"
                        class="secondary-button full-width"
                        id="sim-reset">

                        <i data-lucide="rotate-ccw"></i>

                        Restablecer parámetros originales

                    </button>

                </div>

                <div class="simulator-results">

                    <div
                        id="simulator-kpis"
                        class="economic-card-grid">
                    </div>

                    <div class="economic-chart-panel">

                        <h3>
                            Coste anual recalculado
                        </h3>

                        <p>
                            Comparación de las cuatro políticas.
                        </p>

                        <div class="chart-container large">

                            <canvas
                                id="simulation-chart"
                                role="img"
                                aria-label="Coste anual recalculado">
                            </canvas>

                        </div>

                    </div>

                    <div
                        id="simulation-insight"
                        class="analysis-insight">
                    </div>

                </div>

            </div>


            <!-- Umbral dinámico de rentabilidad -->

            <section class="break-even-section">

                <div class="panel-header">

                    <div>

                        <h2>
                            Umbral de rentabilidad
                        </h2>

                        <p>
                            Sensorización parcial frente a
                            estimación sin sensores.
                        </p>

                    </div>

                    <i data-lucide="chart-no-axes-combined"></i>

                </div>

                <div
                    id="break-even-kpis"
                    class="economic-card-grid">
                </div>

                <div class="break-even-layout">

                    <div class="economic-chart-panel">

                        <h3>
                            Precio de equilibrio por sensor
                        </h3>

                        <p>
                            Comparación del coste anual de ambas
                            políticas según el precio de instalación.
                        </p>

                        <div class="chart-container large">

                            <canvas
                                id="break-even-chart"
                                role="img"
                                aria-label="Umbral económico de sensorización">
                            </canvas>

                        </div>

                    </div>

                    <div
                        id="break-even-insight"
                        class="analysis-insight">
                    </div>

                </div>

                <p class="economic-footnote">

                    El umbral se recalcula con los parámetros
                    seleccionados. Se mantienen constantes
                    las rutas, los desbordamientos y los
                    contenedores sensorizados.

                    Solo compara estas dos políticas.

                </p>

            </section>

            <div
                id="simulation-table"
                class="table-wrapper">
            </div>

            <p class="economic-footnote">

                Este análisis modifica los costes económicos
                de las políticas multisemilla ya calculadas.

                Mantiene constantes las rutas, los desbordamientos
                y la selección de contenedores sensorizados.

                No ejecuta nuevamente el optimizador.

            </p>
        `;
    }

    function readSimulatorParameters() {

        return {

            installation: Number(
                $("sim-installation").value
            ),

            monthly: Number(
                $("sim-monthly").value
            ),

            textile: Number(
                $("sim-textile").value
            ),

            oil: Number(
                $("sim-oil").value
            )
        };
    }

    function calculateSimulation(params) {

        const annualSensorCost =

            params.installation / DEFAULTS.lifetime +

            12 * params.monthly;

        const originalSensorCost =

            DEFAULTS.installation / DEFAULTS.lifetime +

            12 * DEFAULTS.monthly;

        const rows = POLICIES.map(policy => {

            const total = data.multiseed.find(row =>

                row.politica === policy &&

                row.tipo === "TOTAL"
            );

            const textile = data.multiseed.find(row =>

                row.politica === policy &&

                row.tipo === "TEX"
            );

            const oil = data.multiseed.find(row =>

                row.politica === policy &&

                row.tipo === "ACE"
            );

            if (!total || !textile || !oil) {

                throw new Error(
                    `Faltan resultados para la política ${policy}.`
                );
            }


            /* Número de sensores a partir del coste original */

            const sensors = Math.round(

                metric(total, "coste_sensores") /

                originalSensorCost
            );

            const routes = metric(
                total,
                "coste_rutas"
            );

            const textileOverflows = metric(
                textile,
                "desbordes"
            );

            const oilOverflows = metric(
                oil,
                "desbordes"
            );

            const overflowCost =

                textileOverflows * params.textile +

                oilOverflows * params.oil;

            const sensorCost =

                sensors * annualSensorCost;

            return {

                policy,

                sensors,

                routes,

                overflows: overflowCost,

                sensorCost,

                total:

                    routes +

                    overflowCost +

                    sensorCost,

                baseline:

                    metric(total, "coste_total"),

                overflowCount:

                    metric(total, "desbordes")
            };

        }).sort((a, b) => a.total - b.total);

        return {
            rows,
            annualSensorCost
        };
    }

    function renderSimulator() {

        const params = readSimulatorParameters();

        text(
            "sim-installation-value",
            money(params.installation)
        );

        text(
            "sim-monthly-value",
            money(params.monthly)
        );

        text(
            "sim-textile-value",
            money(params.textile)
        );

        text(
            "sim-oil-value",
            money(params.oil)
        );

        const {
            rows,
            annualSensorCost
        } = calculateSimulation(params);

        text(
            "sim-sensor-annual",
            money(annualSensorCost)
        );

        const best = rows[0];

        const fixed = rows.find(
            row => row.policy === "fija"
        );

        const original = getAnnualRows(
            "TOTAL",
            "multiseed"
        )[0];

        const saving = fixed.total - best.total;

        const tied = rows.filter(

            row =>
                Math.abs(row.total - best.total) <=
                Math.max(0.005, costTolerance(best.policy, row.policy))
        );

        html(
            "simulator-kpis",

            card(
                "Política de menor coste",

                tied.length > 1

                    ? "Empate técnico"

                    : LABELS[best.policy],

                "Con los parámetros seleccionados",

                "target"
            ) +

            card(
                "Coste anual recalculado",

                money(best.total),

                tied.length > 1

                    ? "Varias políticas"

                    : `${best.sensors} sensores`,

                "euro"
            ) +

            card(
                "Ahorro frente a rutas fijas",

                money(saving),

                "Bajo las mismas condiciones económicas",

                "trending-down"
            )
        );

        const options = chartOptions({

            horizontal: true,

            stacked: true
        });

        options.scales.x.grace = "25%";

        const datasets = [

            {
                label: "Rutas",

                data: rows.map(
                    row => row.routes
                ),

                backgroundColor: COLORS.route,

                borderRadius: 4,

                maxBarThickness: 35
            },

            {
                label: "Desbordes",

                data: rows.map(
                    row => row.overflows
                ),

                backgroundColor: COLORS.gold,

                borderRadius: 4,

                maxBarThickness: 35
            },

            {
                label: "Sensores",

                data: rows.map(
                    row => row.sensorCost
                ),

                backgroundColor: COLORS.blue,

                borderRadius: 4,

                maxBarThickness: 35
            }
        ];

        const labels = rows.map(
            row => SHORT_LABELS[row.policy]
        );

        const chart = charts.get("simulation-chart");

        if (chart) {

            chart.data.labels = labels;

            chart.data.datasets = datasets;

            chart.update("none");

        } else {

            createChart("simulation-chart", {

                type: "bar",

                data: {
                    labels,
                    datasets
                },

                options,

                plugins: [

                    valueLabels({

                        horizontal: true,

                        stacked: true
                    })
                ]
            });
        }

        const changed =
            best.policy !== original.politica;

        html(
            "simulation-insight",

            insight(

                tied.length > 1

                    ? "Varias políticas empatan dentro de la variabilidad de la simulación"

                    : changed

                        ? "Cambia la política de menor coste"

                        : "Se mantiene la política de menor coste",

                `Con estos parámetros, ${

                    new Intl.ListFormat(
                        "es",
                        {
                            type: "conjunction"
                        }
                    ).format(

                        tied.map(row =>
                            LABELS[row.policy]
                        )
                    )

                } ${

                    tied.length > 1

                        ? "presentan"

                        : "presenta"

                } el menor coste calculado. ` +

                "La comparación conserva los resultados operativos " +

                "de la simulación original.",

                "lightbulb"
            )
        );

        html(
            "simulation-table",

            table(

                [
                    "Política",
                    "Sensores",
                    "Coste de rutas",
                    "Coste de desbordes",
                    "Coste de sensores",
                    "Coste recalculado",
                    "Variación frente al original"
                ],

                rows.map(row => [

                    LABELS[row.policy],

                    fmt(row.sensors),

                    money(row.routes),

                    money(row.overflows),

                    money(row.sensorCost),

                    money(row.total),

                    `${signed(row.total - row.baseline)} €`
                ])
            )
        );

        renderBreakEven(params, rows);
    }

    function renderBreakEven(params, rows) {

        const partial = rows.find(
            row => row.policy === "parcial"
        );

        const estimation = rows.find(
            row => row.policy === "estimacion"
        );

        if (!partial || !estimation) {

            throw new Error(
                "Faltan políticas para calcular el umbral."
            );
        }


        /* Diferencia de costes actual */

        const difference =

            partial.total - estimation.total;


        /* Número de sensores adicionales */

        const extraSensors =

            partial.sensors - estimation.sensors;


        /* Pendiente de la diferencia de costes */

        const slope =

            extraSensors / DEFAULTS.lifetime;

        if (slope <= 0) {

            throw new Error(
                "No existe una diferencia positiva de sensores."
            );
        }


        /* Precio que iguala el coste de ambas políticas */

        const rawThreshold =

            params.installation - difference / slope;

        const threshold =

            Math.abs(rawThreshold) < 1e-9

                ? 0

                : rawThreshold;

        const min = Number(
            $("sim-installation").min
        );

        const max = Number(
            $("sim-installation").max
        );

        const equal =

            Math.abs(difference) < 0.005;


        /* Indicadores principales */

        html(
            "break-even-kpis",

            card(
                "Precio seleccionado",

                money(params.installation),

                "Instalación por sensor",

                "tag"
            ) +

            card(
                "Precio de equilibrio",

                threshold >= 0

                    ? money(threshold)

                    : "No viable",

                threshold >= 0

                    ? "Iguala el coste de ambas políticas"

                    : `Umbral teórico: ${money(threshold)}`,

                "scale"
            ) +

            card(
                equal

                    ? "Equilibrio económico"

                    : difference < 0

                        ? "Ahorro anual de la política parcial"

                        : "Sobrecoste anual de la política parcial",

                money(Math.abs(difference)),

                "Frente a la estimación sin sensores",

                difference <= 0

                    ? "trending-down"

                    : "trending-up"
            )
        );


        /* Funciones de coste anual */

        const partialAt = price =>

            partial.total +

            partial.sensors / DEFAULTS.lifetime *

            (price - params.installation);

        const estimationAt = price =>

            estimation.total +

            estimation.sensors / DEFAULTS.lifetime *

            (price - params.installation);


        /* Dos rectas de coste anual */

        const datasets = [

            {
                type: "line",

                label: "Sensorización parcial",

                data: [min, max].map(x => ({
                    x,
                    y: partialAt(x)
                })),

                borderColor: COLORS.parcial,

                backgroundColor: COLORS.parcial,

                borderWidth: 3,

                pointRadius: 0,

                tension: 0
            },

            {
                type: "line",

                label: "Sin sensores",

                data: [min, max].map(x => ({
                    x,
                    y: estimationAt(x)
                })),

                borderColor: COLORS.gold,

                backgroundColor: COLORS.gold,

                borderWidth: 3,

                pointRadius: 0,

                tension: 0
            },

            {
                type: "scatter",

                label: "Precio seleccionado",

                data: [
                    {
                        x: params.installation,
                        y: partial.total
                    }
                ],

                backgroundColor: COLORS.estimacion,

                borderColor: COLORS.surface,

                borderWidth: 2,

                pointRadius: 7,

                order: -1
            },

            {
                type: "scatter",

                label: "Punto de equilibrio",

                data:

                    threshold >= min &&
                    threshold <= max

                        ? [
                            {
                                x: threshold,
                                y: partialAt(threshold)
                            }
                        ]

                        : [],

                backgroundColor: COLORS.ink,

                borderColor: COLORS.surface,

                borderWidth: 2,

                pointRadius: 8,

                order: -2
            }
        ];


        /* Líneas auxiliares */

        const referenceLines = {

            id: "breakEvenReferenceLines",

            beforeDatasetsDraw(chart) {

                const {
                    ctx,
                    chartArea,
                    scales
                } = chart;

                const selectedDataset =
                    chart.data.datasets[2];

                const equilibriumDataset =
                    chart.data.datasets[3];

                const selectedPrice =
                    selectedDataset.data[0]?.x;

                const equilibriumPrice =
                    equilibriumDataset.data[0]?.x;

                ctx.save();

                function drawVertical(value, color) {

                    if (!Number.isFinite(value)) {
                        return;
                    }

                    const x =
                        scales.x.getPixelForValue(value);

                    if (
                        x < chartArea.left ||
                        x > chartArea.right
                    ) {
                        return;
                    }

                    ctx.strokeStyle = color;

                    ctx.lineWidth = 1.5;

                    ctx.setLineDash([5, 5]);

                    ctx.beginPath();

                    ctx.moveTo(x, chartArea.top);

                    ctx.lineTo(x, chartArea.bottom);

                    ctx.stroke();
                }

                drawVertical(
                    equilibriumPrice,
                    COLORS.ink
                );

                

                ctx.restore();
            }
        };

        const existing = charts.get("break-even-chart");

        if (existing) {

            existing.data.datasets = datasets;

            existing.update("none");

        } else {

            createChart("break-even-chart", {

                type: "scatter",

                data: {
                    datasets
                },

                options: {

                    responsive: true,

                    maintainAspectRatio: false,

                    animation: false,

                    interaction: {

                        mode: "nearest",

                        intersect: false
                    },

                    layout: {
                        padding: 10
                    },

                    plugins: {

                        legend: {

                            position: "bottom",

                            labels: {

                                usePointStyle: true,

                                padding: 14,

                                filter: (item, chartData) =>

                                    chartData.datasets[
                                        item.datasetIndex
                                    ].data.length > 0
                            }
                        },

                        tooltip: {

                            backgroundColor: COLORS.tooltip,

                            callbacks: {

                                label: context => [

                                    context.dataset.label,

                                    `Instalación: ${
                                        money(context.parsed.x)
                                    }`,

                                    `Coste anual: ${
                                        money(context.parsed.y)
                                    }`
                                ]
                            }
                        }
                    },

                    scales: {

                        x: {

                            type: "linear",

                            min,

                            max,

                            title: {

                                display: true,

                                text:
                                    "Precio de instalación por sensor (€)"
                            },

                            ticks: {

                                callback: value =>
                                    `${fmt(value)} €`
                            },

                            grid: {
                                color: COLORS.grid
                            }
                        },

                        y: {

                            beginAtZero: false,

                            grace: "15%",

                            title: {

                                display: true,

                                text:
                                    "Coste anual (€) · escala ampliada"
                            },

                            ticks: {

                                callback: value =>
                                    `${fmt(value)} €`
                            },

                            grid: {
                                color: COLORS.grid
                            }
                        }
                    }
                },

                plugins: [
                    referenceLines
                ]
            });
        }


        /* Interpretación automática */

        let description;

        if (threshold < 0) {

            description =

                "Con los parámetros seleccionados, la política " +

                "sin sensores resulta más económica incluso " +

                "cuando la instalación de sensores es gratuita.";

        } else if (threshold === 0) {

            description =

                "Ambas políticas solo tienen el mismo coste " +

                "cuando la instalación es gratuita. Cualquier " +

                "precio positivo favorece a la estimación sin sensores.";

        } else if (threshold > max) {

            description =

                `El precio de equilibrio es ${money(threshold)}, ` +

                "superior al máximo del control. La sensorización " +

                "parcial resulta más económica en todo el rango " +

                "de precios mostrado.";

        } else {

            description =

                "La línea verde representa el coste anual de " +

                "la sensorización parcial y la línea dorada " +

                "el coste de la estimación sin sensores. " +

                "La política cuya línea está más abajo es " +

                "la más económica. " +

                `Ambas líneas se cruzan en ${money(threshold)} ` +

                "por sensor. Por debajo de ese precio resulta " +

                "más económica la sensorización parcial. " +

                "Por encima, resulta más económica la estimación " +

                "sin sensores.";
        }

        description +=

            ` Con el precio seleccionado de ${

                money(params.installation)

            }, ` +

            (
                equal

                    ? "ambas políticas tienen prácticamente el mismo coste."

                    : difference < 0

                        ? `la política parcial ahorra ${

                            money(-difference)

                        } al año.`

                        : `la política parcial cuesta ${

                            money(difference)

                        } más al año.`
            );

        description +=

            " Esta comparación analiza únicamente estas dos " +

            "políticas manteniendo los demás parámetros constantes.";

        html(
            "break-even-insight",

            insight(
                "Interpretación del punto de equilibrio",

                description,

                "lightbulb"
            )
        );
    }

    function resetSimulator() {

        $("sim-installation").value =
            DEFAULTS.installation;

        $("sim-monthly").value =
            DEFAULTS.monthly;

        $("sim-textile").value =
            DEFAULTS.textile;

        $("sim-oil").value =
            DEFAULTS.oil;

        safeRender();
    }

    function renderSensitivity() {

        renderSimulator();

        html(
            "sensitivity-table",

            table(

                [
                    "Parámetro",
                    "Valor original",
                    "Umbral de ruptura",
                    "Interpretación"
                ],

                data.sensitivity.map(row => [

                    row.parametro,

                    fmt(row.actual, 3),

                    fmt(row.ruptura, 3),

                    row.lectura
                ])
            )
        );
    }


    /* ======================================================
       10. EVENTOS
    ====================================================== */

    // El escenario y el residuo del panel se reflejan en los selectores
    // generales, para que las vistas operativas muestren lo mismo.
    function syncGlobalSelect(id, value) {

        const select = $(id);

        if (!select || select.value === value) return;

        select.value = value;
        select.dispatchEvent(new Event("change"));
    }

    function bindEvents() {

        document.querySelectorAll("[data-economic-tab]").forEach(button => {

            button.addEventListener("click", () => {
                selectTab(button.dataset.economicTab);
            });

            // Navegación con las flechas del teclado.
            button.addEventListener("keydown", event => {

                if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") {
                    return;
                }

                event.preventDefault();

                const current = TABS.findIndex(tab => tab.id === activeTab);
                const direction = event.key === "ArrowRight" ? 1 : -1;
                const next = (current + direction + TABS.length) % TABS.length;

                selectTab(TABS[next].id);

                $(`econ-button-${TABS[next].id}`).focus();
            });
        });

        $("econ-scenario").addEventListener("change", event => {
            syncGlobalSelect("scenario-select", event.target.value);
            safeRender();
        });

        $("econ-waste").addEventListener("change", event => {
            if (event.target.value !== "TOTAL") {
                syncGlobalSelect("waste-select", event.target.value);
            }
            safeRender();
        });

        $("econ-reference").addEventListener("change", safeRender);

        [
            "sim-installation",
            "sim-monthly",
            "sim-textile",
            "sim-oil"
        ].forEach(id => {
            $(id).addEventListener("input", safeRender);
        });

        $("sim-reset").addEventListener("click", resetSimulator);
    }


    /* ======================================================
       11. RENDERIZADO
    ====================================================== */

    function render() {

        if (!data) return;

        if (activeTab === "dashboard") {
            renderDashboard();
        } else {
            renderSensitivity();
        }

        icons();
    }

    function showError(error) {

        const status = $("economics-status");

        if (status) {

            status.hidden = false;

            status.className = "error-state";

            status.textContent =
                `Error de análisis económico: ${error.message}`;
        }

        console.error(error);
    }

    function safeRender() {

        try {

            render();

            if (data) {

                $("economics-status").hidden = true;
            }

        } catch (error) {

            showError(error);
        }
    }


    /* ======================================================
       12. INICIALIZACIÓN DEL MÓDULO
    ====================================================== */

    // options: { scenario, waste } con la selección general de la aplicación.
    async function open(options = {}) {

        const status = $("economics-status");

        try {

            setupLayout();

            const scenario = String(options.scenario || "");

            if (scenario === "1" || scenario === "2") {
                $("econ-scenario").value = scenario;
            }

            status.hidden = false;

            status.className = "feature-pending";

            status.textContent = "Cargando resultados económicos...";

            await load();

            if (!$("view-economics").classList.contains("active")) {
                return;
            }

            selectTab(activeTab);

        } catch (error) {

            showError(error);
        }
    }


    /* Interfaz pública utilizada por app.js */

    return Object.freeze({
        open,
        render
    });

})();
