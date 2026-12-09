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
    let activeTab = "annual";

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
        green: "#2f9e68",
        route: "#1557a3",
        gold: "#e0a93b",
        blue: "#8a7cc4",
        dark: "#0a2c55",
        muted: "#56657b",
        grid: "#e7ecf2",
        fija: "#9aa6b6",
        sensores: "#8a7cc4",
        estimacion: "#4f9fd1",
        parcial: "#084284"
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

    /* Variabilidad de la simulación: desviación típica del coste anual
       entre semillas. Una diferencia de coste menor que esta no permite
       afirmar que una política sea más barata que otra (empate técnico). */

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
            id: "annual",
            label: "Análisis anual",
            icon: "chart-column"
        },
        {
            id: "daily",
            label: "Comparación diaria",
            icon: "calendar-days"
        },
        {
            id: "sensitivity",
            label: "Simulador económico",
            icon: "sliders-horizontal"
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

    function chartPanel(title, description, id, height = "") {
        return `
            <article class="economic-chart-panel">

                <h3>${escape(title)}</h3>

                <p>${escape(description)}</p>

                <div class="chart-container large ${height}">

                    <canvas
                        id="${id}"
                        role="img"
                        aria-label="${escape(title)}">
                    </canvas>

                </div>

            </article>
        `;
    }

    function setupLayout() {

        if (initialized) return;

        const root = $("view-economics");

        const dailyPanel =
            $("daily-cost-chart").closest("article.panel");

        const annualPanel =
            $("annual-cost-chart").closest("article.panel");



        const sensitivityPanel =
            $("sensitivity-table").closest("article.panel");


        /* Navegación económica */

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

        const annualTab = makeTab("annual");
        const dailyTab = makeTab("daily");
        const sensitivityTab = makeTab("sensitivity");

        root.append(
            annualTab,
            dailyTab,
            sensitivityTab
        );

        annualTab.append(annualPanel);

        dailyTab.append(dailyPanel);

        sensitivityTab.append(sensitivityPanel);

        /* ==================================================
           TARJETAS COMPARATIVAS DE POLÍTICAS
        ================================================== */

        const annualCharts =
            $("annual-cost-chart").closest(".economic-charts");

        const oldOverflowCanvas =
            $("annual-overflow-chart") ||
            $("pareto-chart");

        if (oldOverflowCanvas) {

            const existingChart =
                Chart.getChart(oldOverflowCanvas);

            if (existingChart) {
                existingChart.destroy();
            }

            const oldPanel =
                oldOverflowCanvas.closest(".economic-chart-panel");

            if (oldPanel) {
                oldPanel.remove();
            }
        }

        const oldInsight = $("pareto-insight");

        if (oldInsight) {
            oldInsight.remove();
        }

        const policyPanel = document.createElement("article");

        policyPanel.className =
            "economic-chart-panel policy-comparison-panel";

        policyPanel.innerHTML = `
            <h3>Comparación de políticas de recogida</h3>

            <p id="policy-comparison-subtitle">
                Evaluación económica y operativa.
            </p>

            <div
                id="policy-comparison-cards"
                class="policy-comparison-grid">
            </div>

            <div class="policy-comparison-note">

                <i data-lucide="info"></i>

                <span>
                    El ahorro y la reducción de desbordamientos
                    se calculan respecto a la política de rutas fijas.
                </span>

            </div>
        `;

        annualCharts.prepend(policyPanel);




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


        /* Tablas desplegables */

        wrapTable(
            "economic-table",
            "Consultar resultados económicos completos"
        );

        wrapTable(
            "estimation-table",
            "Consultar la tabla de errores de estimación"
        );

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

            button.setAttribute(
                "aria-selected",
                String(selected)
            );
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

                    backgroundColor: COLORS.dark,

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


    /* Etiquetas de valores */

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

                ctx.fillStyle = COLORS.dark;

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
       06. COMPARACIÓN DIARIA
    ====================================================== */

    /* Tabla comparativa del mismo día: con sensores frente a estimación.
       better: "lower" si un valor menor es mejor; null si no se compara. */

    function minutesOf(time) {
        const match = String(time || "").match(/^(\d{1,2}):(\d{2})$/);
        return match ? Number(match[1]) * 60 + Number(match[2]) : null;
    }

    function compareTable(a, b) {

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
                <td class="numeric${best === side ? " is-better" : ""}">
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
                        <th scope="col" class="numeric">Con sensores</th>
                        <th scope="col" class="numeric">Sin sensores</th>
                        <th scope="col" class="numeric">Diferencia</th>
                    </tr>
                </thead>
                <tbody>${body}</tbody>
            </table>`;
    }

    function renderDaily() {

        const waste = $("economic-daily-waste").value;

        const rows = data.daily.filter(
            row => row.tipo === waste
        );

        const sensors = rows.find(
            row => String(row.escenario).startsWith("1")
        );

        const estimation = rows.find(
            row => String(row.escenario).startsWith("2")
        );

        if (!sensors || !estimation) {

            throw new Error(
                "Faltan datos diarios."
            );
        }

        const selected = [sensors, estimation];

        const a = metric(sensors, "coste_total");

        const b = metric(estimation, "coste_total");

        const difference = b - a;

        html(
            "daily-economic-kpis",

            card(
                "Con sensores",
                money(a),
                "Ruta + coste esperado de desbordes",
                "radio"
            ) +

            card(
                "Sin sensores",
                money(b),
                "Ruta + coste esperado de desbordes",
                "calculator"
            ) +

            card(
                "Diferencia de coste",
                `${signed(difference)} €`,
                "Sin sensores menos con sensores",
                "arrow-left-right"
            )
        );

        createChart("daily-cost-chart", {

            type: "bar",

            data: {

                labels: [
                    "Con sensores",
                    "Sin sensores"
                ],

                datasets: [

                    {
                        label: "Coste de ruta",

                        data: selected.map(row =>
                            metric(row, "coste_ruta")
                        ),

                        backgroundColor: COLORS.route,

                        borderRadius: 4,

                        maxBarThickness: 85
                    },

                    {
                        label: "Coste esperado de desbordes",

                        data: selected.map(row =>
                            metric(row, "coste_desbordes")
                        ),

                        backgroundColor: COLORS.gold,

                        borderRadius: 4,

                        maxBarThickness: 85
                    }
                ]
            },

            options: chartOptions({
                stacked: true
            }),

            plugins: [

                valueLabels({
                    stacked: true
                })
            ]
        });

        const best =
            difference > 0

                ? "Con sensores"

                : difference < 0

                    ? "Sin sensores"

                    : "Mismo coste";

        html(
            "daily-economic-insight",

            insight(

                difference === 0

                    ? best

                    : `${best}: menor coste diario`,

                `La diferencia asciende a ${
                    money(Math.abs(difference))
                }. Ambos planes se evalúan utilizando ` +

                "las lecturas de los sensores como referencia. " +
                "La inversión anual en sensorización no está " +
                "incluida en esta comparación.",

                "lightbulb"
            )
        );

        html(
            "daily-economic-table",
            compareTable(sensors, estimation)
        );
    }


    /* ======================================================
       07. RESULTADOS ANUALES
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

    function renderAnnual() {

        const waste = $("economic-annual-waste").value;

        const method = "multiseed";

        const mean = true;

        const rows = getAnnualRows(waste, method);

        const best = rows[0];

        const tied = rows.filter(row =>
            metric(row, "coste_total") -
            metric(best, "coste_total") <=
            costTolerance(best.politica, row.politica, waste)
        );

        const fixed = rows.find(
            row => row.politica === "fija"
        );

        const partial = rows.find(
            row => row.politica === "parcial"
        );

        const estimation = rows.find(
            row => row.politica === "estimacion"
        );

        const saving =
            metric(fixed, "coste_total") -
            metric(best, "coste_total");

        const savingPct = reduction(
            metric(fixed, "coste_total"),
            metric(best, "coste_total")
        );

        const overflowReduction = reduction(
            metric(fixed, "desbordes"),
            metric(best, "desbordes")
        );

        html(
            "economic-kpis",

            card(
                "Política de menor coste",

                tied.length > 1

                    ? "Empate técnico"

                    : LABELS[best.politica],

                tied.length > 1

                    ? tied.map(row => SHORT_LABELS[row.politica]).join(" ≈ ") +
                      " · diferencia menor que la variabilidad"

                    : mean

                        ? "Según la media multisemilla"

                        : "Según la simulación individual",

                "target"
            ) +

            card(
                mean

                    ? "Coste anual mínimo medio"

                    : "Coste anual mínimo",

                money(best.coste_total),

                "Rutas, desbordes y sensores",

                "euro"
            ) +

            card(
                "Ahorro frente a rutas fijas",

                money(saving),

                `${pct(savingPct)} de reducción`,

                "trending-down"
            ) +

            card(
                "Reducción de desbordes",

                pct(overflowReduction),

                "Política de menor coste frente a fija",

                "shield-check"
            )
        );


        /* Representación visual de las políticas */

        renderPolicyCards(rows, mean);

        renderAnnualCosts(rows);


        /* Interpretación de resultados */

        const difference =
            metric(partial, "coste_total") -
            metric(estimation, "coste_total");

        let costDescription;

        const tolerance = costTolerance("parcial", "estimacion", waste);

        if (metric(partial, "coste_sensores") === 0) {

            costDescription =
                "En este residuo la política parcial no instala " +
                "ningún sensor: es la misma política que la estimación " +
                "sin sensores y su coste coincide.";

        } else if (Math.abs(difference) <= tolerance) {

            costDescription =
                `La diferencia entre la política parcial y la ` +
                `estimación sin sensores (${money(Math.abs(difference))} ` +
                `al año) es menor que la variabilidad de la simulación ` +
                `(±${money(tolerance)}): ambas son equivalentes en coste.`;

        } else if (Math.abs(difference) < 0.005) {

            costDescription =
                "La política parcial y la estimación sin sensores " +
                "presentan prácticamente el mismo coste anual.";

        } else if (difference < 0) {

            costDescription =
                `La política parcial reduce el coste anual en ${
                    money(-difference)
                } respecto a la estimación sin sensores.`;

        } else {

            costDescription =
                `La política parcial incrementa el coste anual en ${
                    money(difference)
                } respecto a la estimación sin sensores.`;
        }

        html(
            "annual-economic-insight",

            insight(
                "Estimación frente a sensorización parcial",

                costDescription + " " +

                `Sus desbordamientos ${
                    mean ? "medios" : "simulados"
                } son ${fmt(partial.desbordes, mean ? 1 : 0)}, ` +

                `frente a ${
                    fmt(estimation.desbordes, mean ? 1 : 0)
                }. ` +

                (
                    mean

                        ? "Consulta la robustez antes de interpretar las diferencias."

                        : "El resultado depende de la ejecución seleccionada."
                ),

                "lightbulb"
            )
        );

        const headers = [
            "Política",
            "Visitas",
            "Km",
            "Coste rutas",
            "Desbordes",
            "Coste desbordes",
            "Coste sensores",
            "Coste total",
            mean ? "Desv. típica" : "Nº sensores"
        ];

        html(
            "economic-table",

            table(

                headers,

                rows.map(row => [
                    LABELS[row.politica],

                    fmt(row.visitas, mean ? 1 : 0),

                    fmt(row.km, 1),

                    money(row.coste_rutas),

                    fmt(row.desbordes, mean ? 1 : 0),

                    money(row.coste_desbordes),

                    money(row.coste_sensores),

                    money(row.coste_total),

                    mean

                        ? money(row.coste_total_sd)

                        : fmt(row.sensores)
                ])
            )
        );

        text(
            "annual-source",

            mean

                ? "Fuente: multisemilla/anual_media.csv. " +
                  "Medias de las ejecuciones simuladas."

                : "Fuente: anual.csv. Simulación individual."
        );
    }


    /* ======================================================
       08. TARJETAS COMPARATIVAS DE POLÍTICAS
    ====================================================== */

    function renderPolicyCards(rows, mean) {

        const fixed = rows.find(
            row => row.politica === "fija"
        );

        const minCost = Math.min(
            ...rows.map(row =>
                metric(row, "coste_total")
            )
        );

        const minOverflows = Math.min(
            ...rows.map(row =>
                metric(row, "desbordes")
            )
        );

        const fixedCost = metric(
            fixed,
            "coste_total"
        );

        const fixedOverflows = metric(
            fixed,
            "desbordes"
        );

        const notes = {

            fija:
                "Sistema de referencia",

            sensores:
                "Medición de todos los contenedores",

            estimacion:
                "Estimación del llenado",

            parcial:
                "Sensores en puntos seleccionados"
        };

        text(
            "policy-comparison-subtitle",

            mean

                ? "Resultados medios anuales · Ordenados por coste"

                : "Simulación individual · Ordenados por coste"
        );

        // Políticas cuyo coste no se distingue del mínimo (empate técnico).
        const cheapestRow = rows.find(item =>
            metric(item, "coste_total") === minCost
        );

        const tiedCount = rows.filter(item =>
            metric(item, "coste_total") - minCost <=
            Math.max(
                0.005,
                costTolerance(cheapestRow.politica, item.politica, item.tipo)
            )
        ).length;

        html(
            "policy-comparison-cards",

            rows.map(row => {

                const policy = row.politica;

                const cost = metric(
                    row,
                    "coste_total"
                );

                const overflows = metric(
                    row,
                    "desbordes"
                );

                const saving = fixedCost - cost;

                const savingPercent = reduction(
                    fixedCost,
                    cost
                );

                const decrease = reduction(
                    fixedOverflows,
                    overflows
                );

                const bar = Math.max(
                    0,
                    Math.min(100, decrease ?? 0)
                );

                const cheapest = rows.find(item =>
                    metric(item, "coste_total") === minCost
                );

                const best =
                    cost - minCost <=
                    Math.max(
                        0.005,
                        costTolerance(cheapest.politica, policy, row.tipo)
                    );

                const bestOverflows =
                    Math.abs(overflows - minOverflows) < 0.005;

                let badge = "";

                if (best) {

                    badge = `
                        <span class="policy-card-badge">

                            <i data-lucide="check-circle"></i>

                            ${
                                tiedCount > 1
                                    ? "Empate en coste"
                                    : mean
                                        ? "Menor coste medio"
                                        : "Menor coste"
                            }

                        </span>
                    `;

                } else if (bestOverflows) {

                    badge = `
                        <span class="policy-card-badge">

                            <i data-lucide="shield-check"></i>

                            Menos desbordamientos

                        </span>
                    `;
                }

                return `
                    <article
                        class="policy-card ${best ? "is-best" : ""}"
                        data-policy="${escape(policy)}">

                        <div class="policy-card-header">

                            <span class="policy-card-dot"></span>

                            <div class="policy-card-title">

                                <h4>
                                    ${escape(LABELS[policy])}
                                </h4>

                                <p>
                                    ${escape(notes[policy])}
                                </p>

                            </div>

                        </div>

                        ${badge}

                        <div class="policy-card-cost">

                            <strong>
                                ${money(cost)}
                            </strong>

                            <span>
                                ${
                                    mean
                                        ? "Coste anual medio"
                                        : "Coste anual"
                                }
                            </span>

                        </div>

                        <div class="policy-card-metrics">

                            <div class="policy-card-metric">

                                <span>
                                    Desbordamientos anuales
                                </span>

                                <strong>
                                    ${fmt(overflows, mean ? 1 : 0)}
                                </strong>

                            </div>

                            <div class="policy-card-metric">

                                <span>
                                    ${
                                        saving < 0
                                            ? "Sobrecoste"
                                            : "Ahorro"
                                    } frente a rutas fijas
                                </span>

                                <strong class="${
                                    saving < 0

                                        ? "extra-cost"

                                        : saving > 0

                                            ? "saving"

                                            : ""
                                }">

                                    ${money(Math.abs(saving))}

                                </strong>

                                <span>
                                    ${
                                        savingPercent === null
                                            ? "—"
                                            : pct(Math.abs(savingPercent))
                                    }
                                </span>

                            </div>

                        </div>

                        <div class="policy-card-progress">

                            <div class="policy-progress-heading">

                                <span>

                                    ${
                                        decrease !== null &&
                                        decrease < 0

                                            ? "Aumento de desbordamientos"

                                            : "Reducción de desbordamientos"
                                    }

                                </span>

                                <strong>

                                    ${
                                        pct(
                                            decrease === null
                                                ? null
                                                : Math.abs(decrease)
                                        )
                                    }

                                </strong>

                            </div>

                            <div
                                class="policy-progress-track"
                                role="img"
                                aria-label="${
                                    escape(
                                        decrease === null
                                            ? "Reducción no calculable"
                                            : `Reducción: ${pct(decrease)}`
                                    )
                                }">

                                <div
                                    class="policy-progress-fill"
                                    style="width:${bar}%">
                                </div>

                            </div>

                        </div>

                    </article>
                `;

            }).join("")
        );
    }


    /* ======================================================
       09. COMPOSICIÓN DEL COSTE ANUAL
    ====================================================== */

    function renderAnnualCosts(rows) {

        const options = chartOptions({
            stacked: true,
            horizontal: true
        });

        options.scales.x.grace = "25%";

        createChart("annual-cost-chart", {

            type: "bar",

            data: {

                labels: rows.map(
                    row => SHORT_LABELS[row.politica]
                ),

                datasets: [

                    {
                        label: "Rutas",

                        data: rows.map(row =>
                            metric(row, "coste_rutas")
                        ),

                        backgroundColor: COLORS.route,

                        borderRadius: 4,

                        barPercentage: 0.72,

                        categoryPercentage: 0.82,

                        maxBarThickness: 58
                    },

                    {
                        label: "Desbordes",

                        data: rows.map(row =>
                            metric(row, "coste_desbordes")
                        ),

                        backgroundColor: COLORS.gold,

                        borderRadius: 4,

                        barPercentage: 0.72,

                        categoryPercentage: 0.82,

                        maxBarThickness: 58
                    },

                    {
                        label: "Sensores",

                        data: rows.map(row =>
                            metric(row, "coste_sensores")
                        ),

                        backgroundColor: COLORS.blue,

                        borderRadius: 4,

                        barPercentage: 0.72,

                        categoryPercentage: 0.82,

                        maxBarThickness: 58
                    }
                ]
            },

            options,

            plugins: [

                valueLabels({
                    stacked: true,
                    horizontal: true
                })
            ]
        });
    }


    /* ======================================================
       10. ROBUSTEZ ENTRE SEMILLAS
    ====================================================== */

    function renderRobustness() {

        const rows = [...data.robustness].sort(

            (a, b) =>
                Number(a.semilla) - Number(b.semilla)
        );

        html(
            "seed-list",

            rows.map(row => `
                <div class="seed-chip">

                    <span>Semilla</span>

                    <strong>
                        ${escape(row.semilla)}
                    </strong>

                </div>
            `).join("")
        );

        text(
            "seed-note",

            `Las ${rows.length} semillas permiten realizar una ` +

            "evaluación de robustez, pero no garantizan por sí " +

            "solas la generalización estadística."
        );

        const values = rows.map(
            row => metric(row, "parcial")
        );

        if (!values.length) {

            throw new Error(
                "No hay semillas disponibles."
            );
        }

        const average =
            values.reduce((a, b) => a + b, 0) /
            values.length;

        const tolerance = 0.005;

        const cheaper = values.filter(
            v => v < -tolerance
        ).length;

        const moreExpensive = values.filter(
            v => v > tolerance
        ).length;

        const equal =
            values.length - cheaper - moreExpensive;

        html(
            "robustness-kpis",

            card(
                "Parcial más económica",

                `${cheaper}/${values.length}`,

                "Semillas con menor coste",

                "trending-down"
            ) +

            card(
                "Parcial más costosa",

                `${moreExpensive}/${values.length}`,

                "Semillas con mayor coste",

                "trending-up"
            ) +

            card(
                "Diferencia media",

                `${signed(average)} €`,

                "Parcial menos estimación",

                "activity"
            )
        );


        /* Línea horizontal de la media */

        const averageLine = {

            id: "economicAverageLine",

            afterDatasetsDraw(chart) {

                const {
                    ctx,
                    chartArea,
                    scales
                } = chart;

                const y =
                    scales.y.getPixelForValue(average);

                ctx.save();

                ctx.strokeStyle = COLORS.parcial;

                ctx.lineWidth = 2;

                ctx.setLineDash([6, 4]);

                ctx.beginPath();

                ctx.moveTo(chartArea.left, y);

                ctx.lineTo(chartArea.right, y);

                ctx.stroke();

                ctx.restore();
            }
        };

        const options = chartOptions({
            legend: false
        });

        options.scales.y.grace = "20%";

        options.plugins.subtitle = {

            display: true,

            text:
                `Línea azul discontinua: media ${signed(average)} €`,

            color: COLORS.dark,

            padding: {
                bottom: 12
            },

            font: {
                size: 12,
                weight: "600"
            }
        };

        options.scales.y.grid.color = context =>

            context.tick.value === 0

                ? COLORS.fija

                : COLORS.grid;

        options.scales.y.grid.lineWidth = context =>

            context.tick.value === 0 ? 2 : 1;

        createChart("robustness-chart", {

            type: "bar",

            data: {

                labels: rows.map(
                    row => `Semilla ${row.semilla}`
                ),

                datasets: [

                    {
                        label: "Parcial − estimación",

                        data: values,

                        backgroundColor: values.map(value =>

                            value < -tolerance

                                ? COLORS.green

                                : value > tolerance

                                    ? COLORS.gold

                                    : COLORS.fija
                        ),

                        borderRadius: 5,

                        maxBarThickness: 55
                    }
                ]
            },

            options,

            plugins: [

                valueLabels({

                    formatter: value =>
                        `${signed(value, 1)} €`
                }),

                averageLine
            ]
        });

        html(
            "robustness-insight",

            insight(
                "La ventaja económica no es uniforme",

                `La política parcial es más barata en ` +

                `${cheaper} de ${values.length} semillas, ` +

                `más costosa en ${moreExpensive} ` +

                `y empata en ${equal}. ` +

                "La línea azul discontinua representa la " +
                "diferencia media. " +

                "Un menor coste medio no implica que la política " +

                "sea más económica en todas las ejecuciones.",

                "activity"
            )
        );

        renderVariation();
    }


    /* ======================================================
       11. ESTABILIDAD ECONÓMICA POR POLÍTICA
    ====================================================== */

    function renderVariation() {

        const rows = getAnnualRows(
            "TOTAL",
            "multiseed"
        ).map(row => {

            const mean = metric(
                row,
                "coste_total"
            );

            const sd = metric(
                row,
                "coste_total_sd"
            );

            if (mean <= 0 || sd < 0) {

                throw new Error(
                    "Datos no válidos para el coeficiente de variación."
                );
            }

            return {

                policy: row.politica,

                mean,

                sd,

                cv: 100 * sd / mean
            };

        }).sort((a, b) => a.cv - b.cv);

        const options = chartOptions({

            horizontal: true,

            currency: false,

            legend: false,

            suffix: " %"
        });

        options.scales.x.min = 0;

        options.scales.x.grace = "25%";

        options.scales.x.title = {

            display: true,

            text: "Coeficiente de variación (%)"
        };

        options.scales.x.ticks.callback = value =>
            `${fmt(value, 2)} %`;

        options.plugins.tooltip.callbacks.label = context => {

            const row = rows[context.dataIndex];

            return [

                `Variabilidad relativa: ${fmt(row.cv, 2)} %`,

                `Coste medio: ${money(row.mean)}`,

                `Desviación típica: ${money(row.sd)}`
            ];
        };

        createChart("variation-chart", {

            type: "bar",

            data: {

                labels: rows.map(
                    row => LABELS[row.policy]
                ),

                datasets: [

                    {
                        label: "Coeficiente de variación",

                        data: rows.map(
                            row => row.cv
                        ),

                        backgroundColor: rows.map(
                            row => COLORS[row.policy]
                        ),

                        borderRadius: 5,

                        maxBarThickness: 42
                    }
                ]
            },

            options,

            plugins: [

                valueLabels({

                    horizontal: true,

                    formatter: value =>
                        `${fmt(value, 2)} %`
                })
            ]
        });

        const stable = rows[0];

        const variable = rows[rows.length - 1];

        const byCost = [...rows].sort(
            (a, b) => a.mean - b.mean
        );

        const cheapest = byCost[0];

        const cheapestTied = byCost.filter(row =>
            row.mean - cheapest.mean <=
            Math.max(row.sd, cheapest.sd)
        );

        const cheapestText = cheapestTied.length > 1

            ? `Las políticas de menor coste medio (${
                  new Intl.ListFormat("es", { type: "conjunction" })
                      .format(cheapestTied.map(row => LABELS[row.policy]))
              }) están empatadas: su diferencia es menor que la ` +
              "desviación típica entre semillas. "

            : `La política de menor coste medio es ` +
              `${LABELS[cheapest.policy]}. `;

        html(
            "variation-insight",

            insight(
                "Estabilidad frente a rentabilidad",

                `${LABELS[stable.policy]} presenta la menor ` +

                `variabilidad relativa (${fmt(stable.cv, 2)} %), ` +

                `mientras que ${LABELS[variable.policy]} ` +

                `presenta la mayor (${fmt(variable.cv, 2)} %). ` +

                cheapestText +

                "Una política más estable no tiene por qué " +

                "ser la más económica. Estas conclusiones " +

                "describen las semillas evaluadas.",

                "activity"
            )
        );

        html(
            "variation-table",

            table(

                [
                    "Política",
                    "Coste medio anual",
                    "Desviación típica",
                    "Coeficiente de variación"
                ],

                rows.map(row => [

                    LABELS[row.policy],

                    money(row.mean),

                    money(row.sd),

                    `${fmt(row.cv, 2)} %`
                ])
            )
        );
    }


    /* ======================================================
       12. CALIDAD DEL MODELO DE ESTIMACIÓN
    ====================================================== */

    function renderEstimation() {

        const order = { TEX: 0, ACE: 1 };

        const rows = [...data.estimation].sort(
            (a, b) => (order[a.tipo] ?? 9) - (order[b.tipo] ?? 9)
        );

        if (!rows.length) {
            throw new Error("No hay resultados de estimación.");
        }

        const name = tipo => tipo === "ACE"
            ? "Aceite"
            : tipo === "TEX" ? "Textil" : tipo;

        const selected = $("economic-daily-waste")?.value;

        const maxError = Math.max(
            ...rows.map(row => metric(row, "error_max_pp")),
            1
        );

        html("estimation-cards", rows.map(row => {

            const bias = metric(row, "sesgo_pp");
            const high = metric(row, "pct_error_mayor_15pp");
            const worst = metric(row, "error_max_pp");

            const biasText = Math.abs(bias) < 0.5
                ? "Sin sesgo apreciable"
                : bias < 0
                    ? "Tiende a estimar menos llenado del real"
                    : "Tiende a estimar más llenado del real";

            return `
                <article class="estimation-card${
                    row.tipo === selected ? " is-selected" : ""
                }" data-waste="${escape(row.tipo)}">

                    <header class="estimation-card-header">
                        <h4>${escape(name(row.tipo))}</h4>
                        <span>${fmt(row.contenedores)} contenedores evaluados</span>
                    </header>

                    <div class="estimation-main">
                        <strong>${fmt(row.MAE_pp, 2)}<small> pp</small></strong>
                        <span>Error medio por contenedor · ${fmt(row.MAE_kg, 2)} kg</span>
                    </div>

                    <dl class="estimation-stats">
                        <div>
                            <dt>Sesgo</dt>
                            <dd>${signed(bias)} pp</dd>
                            <small>${escape(biasText)}</small>
                        </div>
                        <div>
                            <dt>Error máximo</dt>
                            <dd>${fmt(worst, 1)} pp</dd>
                            <span class="estimation-bar" aria-hidden="true">
                                <span style="width:${(worst / maxError * 100).toFixed(1)}%"></span>
                            </span>
                        </div>
                    </dl>

                    <div class="estimation-threshold">
                        <div>
                            <span>Contenedores con error mayor de 15 pp</span>
                            <strong>${fmt(high, 1)} %</strong>
                        </div>
                        <span class="estimation-bar is-${high > 10 ? "warning" : "ok"}"
                              role="img"
                              aria-label="${fmt(high, 1)} % de contenedores con error mayor de 15 puntos">
                            <span style="width:${Math.max(high, 1.5).toFixed(1)}%"></span>
                        </span>
                    </div>

                </article>`;
        }).join(""));

        html(
            "estimation-table",

            table(
                [
                    "Residuo",
                    "Evaluados",
                    "MAE (pp)",
                    "MAE (kg)",
                    "Sesgo",
                    "Error máximo",
                    "Error > 15 pp"
                ],

                rows.map(row => [
                    name(row.tipo),
                    fmt(row.contenedores),
                    `${fmt(row.MAE_pp, 2)} pp`,
                    `${fmt(row.MAE_kg, 2)} kg`,
                    `${signed(row.sesgo_pp)} pp`,
                    `${fmt(row.error_max_pp, 2)} pp`,
                    `${fmt(row.pct_error_mayor_15pp, 2)} %`
                ])
            )
        );

        const worst = rows.reduce((a, b) =>
            metric(a, "MAE_pp") >= metric(b, "MAE_pp") ? a : b
        );

        const best = rows.find(row => row !== worst);

        html(
            "estimation-insight",

            insight(
                "Dónde aportan más los sensores",

                `La estimación falla más en ${name(worst.tipo).toLowerCase()} ` +
                `(${fmt(worst.MAE_pp, 2)} pp de error medio` +
                (best ? ` frente a ${fmt(best.MAE_pp, 2)} pp en ${name(best.tipo).toLowerCase()}` : "") +
                "). Por eso el plan sin sensores de ese residuo acumula más " +
                "desbordes esperados en la comparación del día. " +
                "La evaluación corresponde únicamente al 23 de noviembre.",

                "lightbulb"
            )
        );
    }


    /* ======================================================
       13. INTERFAZ DEL SIMULADOR ECONÓMICO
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
                        Simulador de sensibilidad económica
                    </h2>

                    <p>
                        Explora cómo cambian los costes anuales
                        al modificar los parámetros económicos.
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


    /* ======================================================
       14. RECÁLCULO ECONÓMICO
    ====================================================== */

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


    /* ======================================================
       15. PRECIO DE EQUILIBRIO POR SENSOR
    ====================================================== */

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

                borderColor: "#ffffff",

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

                backgroundColor: COLORS.dark,

                borderColor: "#ffffff",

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
                    COLORS.dark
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

                            backgroundColor: COLORS.dark,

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

                "La línea azul representa el coste anual de " +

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


    /* ======================================================
       16. RESTABLECER PARÁMETROS
    ====================================================== */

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


    /* ======================================================
       17. UMBRALES DEL MODELO ORIGINAL
    ====================================================== */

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
       18. EVENTOS Y CONTROLES
    ====================================================== */

    function bindEvents() {

        document.querySelectorAll(
            "[data-economic-tab]"
        ).forEach(button => {

            button.addEventListener("click", () => {

                selectTab(
                    button.dataset.economicTab
                );
            });
        });

        $("economic-daily-waste").addEventListener(
            "change",
            safeRender
        );

        $("economic-annual-waste").addEventListener(
            "change",
            safeRender
        );


        [
            "sim-installation",
            "sim-monthly",
            "sim-textile",
            "sim-oil"
        ].forEach(id => {

            $(id).addEventListener(
                "input",
                safeRender
            );
        });

        $("sim-reset").addEventListener(
            "click",
            resetSimulator
        );


        /* Navegación mediante teclado */

        document.querySelectorAll(
            "[data-economic-tab]"
        ).forEach(button => {

            button.addEventListener("keydown", event => {

                if (
                    event.key !== "ArrowLeft" &&
                    event.key !== "ArrowRight"
                ) {
                    return;
                }

                event.preventDefault();

                const current = TABS.findIndex(

                    tab => tab.id === activeTab
                );

                const direction =

                    event.key === "ArrowRight" ? 1 : -1;

                const next = (

                    current +

                    direction +

                    TABS.length

                ) % TABS.length;

                selectTab(TABS[next].id);

                $(`econ-button-${TABS[next].id}`).focus();
            });
        });
    }


    /* ======================================================
       19. RENDERIZADO
    ====================================================== */

    function render() {

        if (!data) return;

        switch (activeTab) {

            case "annual":

                renderAnnual();

                break;

            case "daily":

                renderDaily();

                renderEstimation();

                break;

            case "robust":

                renderRobustness();

                renderEstimation();

                break;

            case "sensitivity":

                renderSensitivity();

                break;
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
       20. INICIALIZACIÓN DEL MÓDULO
    ====================================================== */

    async function open(waste = "TEX") {

        const status = $("economics-status");

        try {

            setupLayout();

            status.hidden = false;

            status.className = "feature-pending";

            status.textContent =
                "Cargando resultados económicos...";

            await load();

            if (
                !$("view-economics")
                    .classList.contains("active")
            ) {

                return;
            }

            $("economic-daily-waste").value = waste;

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