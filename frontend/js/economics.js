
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

    const COLORS = {
        green: "#598b75",
        gold: "#d6a652",
        blue: "#778bc0",
        dark: "#244e3d",
        muted: "#718078",
        grid: "#e7ede9",
        fija: "#94a39c",
        sensores: "#8062bf",
        estimacion: "#3978c6",
        parcial: "#287a5a"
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

        return n === null
            ? "—"
            : `${n > 0 ? "+" : ""}${fmt(
                Math.abs(n) < 0.0000001 ? 0 : n,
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
       02. LECTURA DE DATOS REALES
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
            icon: "chart-scatter"
        },
        {
            id: "daily",
            label: "Comparación diaria",
            icon: "calendar-days"
        },
        {
            id: "robust",
            label: "Robustez y precisión",
            icon: "activity"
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
                    <canvas id="${id}"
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

        const robustPanel =
            $("robustness-chart").closest("article.panel");

        const estimationPanel =
            $("estimation-table").closest("article.panel");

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
            <button type="button"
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
        const robustTab = makeTab("robust");
        const sensitivityTab = makeTab("sensitivity");

        root.append(
            annualTab,
            dailyTab,
            robustTab,
            sensitivityTab
        );

        annualTab.append(annualPanel);
        dailyTab.append(dailyPanel);
        robustTab.append(robustPanel, estimationPanel);
        sensitivityTab.append(sensitivityPanel);


        /* Gráfico de Pareto */

        const overflowPanel =
            $("annual-overflow-chart")
                .closest(".economic-chart-panel");

        overflowPanel.innerHTML = `
            <h3>Eficiencia económica y operativa</h3>

            <p>
                Menor coste y menos desbordamientos.
                Alternativas no dominadas.
            </p>

            <div class="chart-container large">
                <canvas id="pareto-chart"
                        role="img"
                        aria-label="Frontera de Pareto">
                </canvas>
            </div>
        `;

        const annualCharts =
            $("annual-cost-chart").closest(".economic-charts");

        annualCharts.prepend(overflowPanel);

        const paretoNote = document.createElement("div");

        paretoNote.id = "pareto-insight";
        paretoNote.className = "analysis-insight";

        annualCharts.after(paretoNote);


        /* Coeficiente de variación */

        const variationPanel = document.createElement("article");

        variationPanel.className = "panel";

        variationPanel.innerHTML = `
            <div class="panel-header">
                <div>
                    <h2>Estabilidad económica por política</h2>

                    <p>
                        Variabilidad relativa del coste anual
                        entre semillas.
                    </p>
                </div>

                <i data-lucide="activity"></i>
            </div>

            <div class="chart-container large">
                <canvas id="variation-chart"
                        role="img"
                        aria-label="Coeficiente de variación por política">
                </canvas>
            </div>

            <div id="variation-insight"
                 class="analysis-insight">
            </div>

            <details class="economic-details">
                <summary>
                    Consultar medias y desviaciones típicas
                </summary>

                <div id="variation-table"
                     class="table-wrapper">
                </div>
            </details>

            <p class="economic-footnote">
                CV = desviación típica / coste medio × 100.
                Un valor menor indica menor dispersión relativa,
                no necesariamente menor coste.
                Resultados conjuntos de textil y aceite.
            </p>
        `;

        robustPanel.after(variationPanel);


        /* Explicación de las semillas */

        const seedExplanation = document.createElement("details");

        seedExplanation.className =
            "economic-details seed-explanation";

        seedExplanation.innerHTML = `
            <summary>
                ¿Qué es una semilla de simulación?
            </summary>

            <div class="seed-explanation-content">

                <p>
                    Una semilla determina la secuencia de números
                    pseudoaleatorios de una simulación.
                    Cambiarla permite generar un año simulado
                    diferente, manteniendo el modelo matemático.
                </p>

                <div id="seed-list"
                     class="seed-list">
                </div>

                <p>
                    Las políticas se comparan bajo las mismas
                    condiciones aleatorias dentro de cada semilla.
                    Así podemos estudiar si las conclusiones cambian
                    entre ejecuciones.
                </p>

                <p class="economic-footnote"
                   id="seed-note">
                </p>

            </div>
        `;

        $("robustness-chart")
            .closest(".chart-container")
            .before(seedExplanation);


        /* Indicadores de robustez */

        const robustnessCards = document.createElement("div");

        robustnessCards.id = "robustness-kpis";
        robustnessCards.className = "economic-card-grid";

        $("robustness-chart")
            .closest(".chart-container")
            .before(robustnessCards);


        /* Gráficos de precisión */

        const estimationCharts = document.createElement("div");

        estimationCharts.className =
            "comparison-grid economic-charts";

        estimationCharts.innerHTML =

            chartPanel(
                "Error medio de llenado",
                "Error absoluto medio, en puntos porcentuales.",
                "mae-chart"
            ) +

            chartPanel(
                "Errores elevados",
                "Porcentaje de errores superiores a 15 pp.",
                "high-error-chart"
            );

        $("estimation-table").before(estimationCharts);

        const estimationInsight = document.createElement("div");

        estimationInsight.id = "estimation-insight";
        estimationInsight.className = "analysis-insight";

        estimationCharts.after(estimationInsight);


        /* Simulador económico */

        const simulator = document.createElement("article");

        simulator.className = "panel";
        simulator.innerHTML = createSimulatorHTML();

        sensitivityTab.prepend(simulator);


        /* Diferenciar umbrales originales y dinámicos */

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
            "daily-economic-table",
            "Consultar indicadores diarios detallados"
        );

        wrapTable(
            "economic-table",
            "Consultar resultados económicos completos"
        );

        wrapTable(
            "estimation-table",
            "Consultar métricas estadísticas detalladas"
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
            throw new Error("Chart.js no está disponible.");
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

            animation: {
                duration: 250
            },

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


    /* Etiquetas sobre las barras */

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
            throw new Error("Faltan datos diarios.");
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

                        backgroundColor: COLORS.green,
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

            table(
                [
                    "Indicador",
                    "Con sensores",
                    "Sin sensores"
                ],

                [
                    [
                        "Contenedores",
                        ...selected.map(r =>
                            fmt(r.contenedores)
                        )
                    ],
                    [
                        "Viajes",
                        ...selected.map(r =>
                            fmt(r.viajes)
                        )
                    ],
                    [
                        "Kg planificados",
                        ...selected.map(r =>
                            fmt(r.kg_plan, 1)
                        )
                    ],
                    [
                        "Distancia",
                        ...selected.map(r =>
                            `${fmt(r.km, 2)} km`
                        )
                    ],
                    [
                        "Hora de fin",
                        ...selected.map(r => r.hora_fin)
                    ],
                    [
                        "Coste de ruta",
                        ...selected.map(r =>
                            money(r.coste_ruta)
                        )
                    ],
                    [
                        "Desbordes esperados evaluados",

                        ...selected.map(r =>
                            fmt(r.desbordes_esperados_reales, 2)
                        )
                    ],
                    [
                        "Coste esperado de desbordes",
                        ...selected.map(r =>
                            money(r.coste_desbordes)
                        )
                    ],
                    [
                        "Coste total diario",
                        ...selected.map(r =>
                            money(r.coste_total)
                        )
                    ]
                ]
            )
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
        const method = $("economic-method").value;

        const mean = method === "multiseed";

        const rows = getAnnualRows(waste, method);

        const best = rows[0];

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
                LABELS[best.politica],

                mean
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

        renderPareto(rows, mean);
        renderAnnualCosts(rows);

        const difference =
            metric(partial, "coste_total") -
            metric(estimation, "coste_total");

        html(
            "annual-economic-insight",

            insight(
                "Estimación frente a sensorización parcial",

                `La política parcial ${
                    difference < 0
                        ? "reduce"
                        : difference > 0
                            ? "incrementa"
                            : "no modifica"
                } el coste anual ` +

                `en ${money(Math.abs(difference))} ` +

                "respecto a la estimación sin sensores. " +

                `Sus desbordamientos ${
                    mean ? "medios" : "simulados"
                } son ${fmt(partial.desbordes, 1)}, ` +

                `frente a ${fmt(estimation.desbordes, 1)}. ` +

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
       08. FRONTERA DE PARETO
    ====================================================== */

    function calculatePareto(rows) {
        const points = rows.map(row => ({
            policy: row.politica,
            x: metric(row, "coste_total"),
            y: metric(row, "desbordes")
        }));

        const efficient = points.filter(point =>

            !points.some(other =>

                other !== point &&

                other.x <= point.x &&

                other.y <= point.y &&

                (
                    other.x < point.x ||
                    other.y < point.y
                )
            )

        ).sort((a, b) => a.x - b.x);

        return {
            points,
            efficient
        };
    }

    function renderPareto(rows, mean) {
        const { points, efficient } =
            calculatePareto(rows);

        const efficientIds = new Set(
            efficient.map(point => point.policy)
        );

        const xValues = points.map(p => p.x);
        const yValues = points.map(p => p.y);

        const minCost = Math.min(...xValues);
        const maxCost = Math.max(...xValues);

        const costMargin = Math.max(
            (maxCost - minCost) * 0.18,
            maxCost * 0.025,
            1
        );


        /* Símbolos diferentes para puntos próximos */

        const pointStyles = {
            fija: "rectRounded",
            sensores: "rectRot",
            estimacion: "circle",
            parcial: "circle"
        };

        const datasets = points.map(point => ({
            type: "scatter",

            label: SHORT_LABELS[point.policy],

            data: [{
                x: point.x,
                y: point.y
            }],

            pointStyle: pointStyles[point.policy],

            backgroundColor:
                point.policy === "parcial"
                    ? "rgba(40,122,90,0.06)"
                    : COLORS[point.policy],

            borderColor:
                point.policy === "parcial"
                    ? COLORS.parcial
                    : "#ffffff",

            borderWidth:
                point.policy === "parcial" ? 3 : 1.5,

            pointRadius:
                point.policy === "parcial" ? 11 : 6,

            pointHoverRadius:
                point.policy === "parcial" ? 13 : 8,

            pointHitRadius: 10,

            order:
                point.policy === "parcial" ? 2 : 1
        }));

        datasets.push({
            type: "line",
            label: "Frontera de Pareto",

            data: efficient.map(point => ({
                x: point.x,
                y: point.y
            })),

            borderColor: COLORS.green,
            borderDash: [5, 5],
            borderWidth: 2,
            pointRadius: 0,
            pointHitRadius: 0,
            fill: false,
            order: 10
        });


        /* Etiquetas automáticas sin alterar coordenadas */

        const paretoLabels = {
            id: "paretoPointLabels",

            afterDatasetsDraw(chart) {
                const { ctx, chartArea } = chart;

                const occupied = [];

                ctx.save();

                ctx.font = "600 11px DM Sans, sans-serif";
                ctx.textBaseline = "middle";

                points.forEach((point, index) => {

                    if (!chart.isDatasetVisible(index)) {
                        return;
                    }

                    const element =
                        chart.getDatasetMeta(index).data[0];

                    if (!element) return;

                    const label = SHORT_LABELS[point.policy];

                    const width =
                        ctx.measureText(label).width + 8;

                    const height = 18;

                    const candidates = [
                        [14, -25],
                        [-width - 14, -25],
                        [14, 14],
                        [-width - 14, 14],
                        [-width / 2, -42],
                        [-width / 2, 28],
                        [20, -45],
                        [-width - 20, -45]
                    ];

                    const box = candidates
                        .map(([dx, dy]) => ({
                            x: element.x + dx,
                            y: element.y + dy,
                            width,
                            height
                        }))
                        .find(candidate => {

                            const inside =
                                candidate.x >= chartArea.left &&
                                candidate.y >= chartArea.top &&
                                candidate.x + width <= chartArea.right &&
                                candidate.y + height <= chartArea.bottom;

                            const overlaps = occupied.some(other =>
                                candidate.x < other.x + other.width + 3 &&
                                candidate.x + width + 3 > other.x &&
                                candidate.y < other.y + other.height + 3 &&
                                candidate.y + height + 3 > other.y
                            );

                            const coversPoint = points.some(p => {

                                const px =
                                    chart.scales.x.getPixelForValue(p.x);

                                const py =
                                    chart.scales.y.getPixelForValue(p.y);

                                return (
                                    px >= candidate.x - 12 &&
                                    px <= candidate.x + width + 12 &&
                                    py >= candidate.y - 12 &&
                                    py <= candidate.y + height + 12
                                );
                            });

                            return inside &&
                                !overlaps &&
                                !coversPoint;
                        });

                    if (!box) return;

                    occupied.push(box);

                    const anchorX = Math.max(
                        box.x,
                        Math.min(element.x, box.x + width)
                    );

                    const anchorY = box.y + height / 2;

                    ctx.strokeStyle = COLORS[point.policy];
                    ctx.lineWidth = 1;

                    ctx.beginPath();
                    ctx.moveTo(element.x, element.y);
                    ctx.lineTo(anchorX, anchorY);
                    ctx.stroke();

                    ctx.fillStyle = "rgba(255,255,255,0.94)";

                    ctx.fillRect(
                        box.x,
                        box.y,
                        width,
                        height
                    );

                    ctx.fillStyle = COLORS[point.policy];
                    ctx.textAlign = "left";

                    ctx.fillText(
                        label,
                        box.x + 4,
                        anchorY
                    );
                });

                ctx.restore();
            }
        };

        createChart("pareto-chart", {
            type: "scatter",

            data: {
                datasets
            },

            plugins: [
                paretoLabels
            ],

            options: {
                responsive: true,
                maintainAspectRatio: false,

                interaction: {
                    mode: "point",
                    intersect: true
                },

                layout: {
                    padding: 12
                },

                plugins: {

                    legend: {
                        position: "bottom",

                        labels: {
                            usePointStyle: true,
                            boxWidth: 8,

                            font: {
                                size: 10
                            }
                        }
                    },

                    tooltip: {
                        filter: item =>
                            item.dataset.type === "scatter",

                        callbacks: {
                            label(context) {
                                return [
                                    context.dataset.label,

                                    `Coste: ${
                                        money(context.parsed.x)
                                    }`,

                                    `Desbordes: ${
                                        fmt(context.parsed.y, 1)
                                    }`
                                ];
                            }
                        }
                    }
                },

                scales: {

                    x: {
                        type: "linear",

                        min: Math.max(
                            0,
                            minCost - costMargin
                        ),

                        max: maxCost + costMargin,

                        title: {
                            display: true,
                            text: "Coste total anual (€)"
                        },

                        grid: {
                            color: COLORS.grid
                        },

                        ticks: {
                            callback: value => fmt(value)
                        }
                    },

                    y: {
                        min: -Math.max(...yValues, 1) * 0.035,

                        suggestedMax:
                            Math.max(...yValues, 1) * 1.15,

                        title: {
                            display: true,
                            text: "Desbordamientos anuales"
                        },

                        grid: {
                            color: COLORS.grid
                        },

                        ticks: {
                            callback: value =>
                                value < 0
                                    ? ""
                                    : fmt(value, mean ? 1 : 0)
                        }
                    }
                }
            }
        });

        const efficientNames = efficient.map(
            point => LABELS[point.policy]
        );

        const dominated = points.filter(
            point => !efficientIds.has(point.policy)
        );

        const listFormatter = new Intl.ListFormat(
            "es",
            { type: "conjunction" }
        );

        html(
            "pareto-insight",

            insight(
                "Alternativas no dominadas",

                listFormatter.format(efficientNames) +

                (
                    efficientNames.length === 1
                        ? " constituye"
                        : " constituyen"
                ) +

                " la frontera de Pareto " +

                `de los resultados ${
                    mean ? "medios" : "individuales"
                }. ` +

                (
                    dominated.length

                        ? "Las políticas dominadas son: " +

                          listFormatter.format(
                              dominated.map(
                                  point => LABELS[point.policy]
                              )
                          ) +

                          ". Existe otra alternativa que mejora " +
                          "al menos uno de los objetivos sin " +
                          "empeorar el otro. "

                        : "Ninguna de las alternativas está dominada. "
                ) +

                "La frontera compara únicamente las políticas evaluadas.",

                "chart-scatter"
            )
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

                        backgroundColor: COLORS.green,
                        borderRadius: 4,
                        maxBarThickness: 35
                    },

                    {
                        label: "Desbordes",

                        data: rows.map(row =>
                            metric(row, "coste_desbordes")
                        ),

                        backgroundColor: COLORS.gold,
                        borderRadius: 4,
                        maxBarThickness: 35
                    },

                    {
                        label: "Sensores",

                        data: rows.map(row =>
                            metric(row, "coste_sensores")
                        ),

                        backgroundColor: COLORS.blue,
                        borderRadius: 4,
                        maxBarThickness: 35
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
            (a, b) => Number(a.semilla) - Number(b.semilla)
        );

        html(
            "seed-list",

            rows.map(row => `
                <div class="seed-chip">
                    <span>Semilla</span>
                    <strong>${escape(row.semilla)}</strong>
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
            throw new Error("No hay semillas disponibles.");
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

        const equal = values.length -
            cheaper - moreExpensive;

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


        /* Línea de diferencia media */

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

                ctx.strokeStyle = COLORS.estimacion;
                ctx.lineWidth = 2;

                ctx.setLineDash([6, 4]);

                ctx.beginPath();
                ctx.moveTo(chartArea.left, y);
                ctx.lineTo(chartArea.right, y);
                ctx.stroke();

                ctx.setLineDash([]);

                ctx.fillStyle = COLORS.estimacion;
                ctx.font = "600 11px DM Sans, sans-serif";
                ctx.textAlign = "right";

                ctx.fillText(
                    `Media: ${money(average)}`,
                    chartArea.right,
                    y - 7
                );

                ctx.restore();
            }
        };

        const options = chartOptions({
            legend: false
        });

        options.scales.y.grace = "20%";

        createChart("robustness-chart", {
            type: "bar",

            data: {

                labels: rows.map(
                    row => `Semilla ${row.semilla}`
                ),

                datasets: [{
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
                }]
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

                "La línea discontinua representa la diferencia media. " +

                "Un menor coste medio no implica que la política " +
                "sea más económica en todas las ejecuciones.",

                "activity"
            )
        );

        renderVariation();
    }


    /* ======================================================
       11. ESTABILIDAD: COEFICIENTE DE VARIACIÓN
    ====================================================== */

    function renderVariation() {

        const rows = getAnnualRows("TOTAL", "multiseed")
            .map(row => {

                const mean = metric(row, "coste_total");
                const sd = metric(row, "coste_total_sd");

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
            })
            .sort((a, b) => a.cv - b.cv);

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

                datasets: [{
                    label: "Coeficiente de variación",

                    data: rows.map(row => row.cv),

                    backgroundColor: rows.map(
                        row => COLORS[row.policy]
                    ),

                    borderRadius: 5,
                    maxBarThickness: 42
                }]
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

        const cheapest = [...rows].sort(
            (a, b) => a.mean - b.mean
        )[0];

        html(
            "variation-insight",

            insight(
                "Estabilidad frente a rentabilidad",

                `${LABELS[stable.policy]} presenta la menor ` +
                `variabilidad relativa (${fmt(stable.cv, 2)} %), ` +

                `mientras que ${LABELS[variable.policy]} ` +
                `presenta la mayor (${fmt(variable.cv, 2)} %). ` +

                `La política de menor coste medio es ` +
                `${LABELS[cheapest.policy]}. ` +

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
       12. CALIDAD DE LAS ESTIMACIONES
    ====================================================== */

    function renderEstimation() {
        const rows = [...data.estimation].sort(
            (a, b) => a.tipo.localeCompare(b.tipo)
        );

        const labels = rows.map(row =>
            row.tipo === "ACE"
                ? "Aceite"
                : row.tipo === "TEX"
                    ? "Textil"
                    : row.tipo
        );

        const colors = rows.map(row =>
            row.tipo === "ACE"
                ? COLORS.green
                : COLORS.blue
        );

        const configs = [
            {
                id: "mae-chart",
                field: "MAE_pp",
                label: "Error absoluto medio",
                suffix: " pp"
            },

            {
                id: "high-error-chart",
                field: "pct_error_mayor_15pp",
                label: "Errores superiores a 15 pp",
                suffix: " %"
            }
        ];

        configs.forEach(config => {

            const options = chartOptions({
                horizontal: true,
                currency: false,
                legend: false,
                suffix: config.suffix
            });

            options.scales.x.grace = "25%";

            createChart(config.id, {
                type: "bar",

                data: {
                    labels,

                    datasets: [{
                        label: config.label,

                        data: rows.map(row =>
                            metric(row, config.field)
                        ),

                        backgroundColor: colors,
                        borderRadius: 5,
                        maxBarThickness: 42
                    }]
                },

                options,

                plugins: [
                    valueLabels({
                        horizontal: true,

                        formatter: value =>
                            `${fmt(value, 2)}${config.suffix}`
                    })
                ]
            });
        });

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

                rows.map((row, index) => [
                    labels[index],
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
            metric(a, "MAE_pp") >= metric(b, "MAE_pp")
                ? a
                : b
        );

        html(
            "estimation-insight",

            insight(
                "Fiabilidad del modelo de llenado",

                `El mayor error absoluto medio corresponde a ${
                    worst.tipo === "TEX" ? "textil" : "aceite"
                }, con ${fmt(worst.MAE_pp, 2)} puntos porcentuales. ` +

                "Este resultado permite identificar dónde conviene " +
                "estudiar el valor adicional de las mediciones. " +

                "La evaluación corresponde únicamente al día analizado.",

                "calculator"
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

                    <output id="${id}-value"
                            for="${id}">
                    </output>

                </div>

                <input type="range"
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
                    <h2>Simulador de sensibilidad económica</h2>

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
                        0, 350, 1,
                        DEFAULTS.installation,
                        "€"
                    )}

                    ${sliderHTML(
                        "sim-monthly",
                        "Cuota mensual por sensor",
                        0, 6, 0.1,
                        DEFAULTS.monthly,
                        "€"
                    )}

                    ${sliderHTML(
                        "sim-textile",
                        "Coste de desborde textil",
                        0, 180, 1,
                        DEFAULTS.textile,
                        "€"
                    )}

                    ${sliderHTML(
                        "sim-oil",
                        "Coste de desborde aceite",
                        0, 120, 1,
                        DEFAULTS.oil,
                        "€"
                    )}

                    <div class="sim-annual-sensor">
                        <span>Coste anual por sensor</span>
                        <strong id="sim-sensor-annual">—</strong>
                    </div>

                    <button type="button"
                            class="secondary-button full-width"
                            id="sim-reset">

                        <i data-lucide="rotate-ccw"></i>
                        Restablecer parámetros originales

                    </button>

                </div>

                <div class="simulator-results">

                    <div id="simulator-kpis"
                         class="economic-card-grid">
                    </div>

                    <div class="economic-chart-panel">

                        <h3>Coste anual recalculado</h3>

                        <p>
                            Comparación de las cuatro políticas.
                        </p>

                        <div class="chart-container large">
                            <canvas id="simulation-chart"
                                    role="img"
                                    aria-label="Coste anual recalculado">
                            </canvas>
                        </div>

                    </div>

                    <div id="simulation-insight"
                         class="analysis-insight">
                    </div>

                </div>

            </div>


            <!-- Umbral dinámico de rentabilidad -->

            <section class="break-even-section">

                <div class="panel-header">

                    <div>
                        <h2>Umbral de rentabilidad</h2>

                        <p>
                            Sensorización parcial frente a
                            estimación sin sensores.
                        </p>
                    </div>

                    <i data-lucide="chart-no-axes-combined"></i>

                </div>

                <div id="break-even-kpis"
                     class="economic-card-grid">
                </div>

                <div class="break-even-layout">

                    <div class="economic-chart-panel">

                        <h3>Precio de equilibrio por sensor</h3>

                        <p>
                            Diferencia de coste anual entre ambas políticas.
                        </p>

                        <div class="chart-container large">

                            <canvas id="break-even-chart"
                                    role="img"
                                    aria-label="Umbral económico de sensorización">
                            </canvas>

                        </div>

                    </div>

                    <div id="break-even-insight"
                         class="analysis-insight">
                    </div>

                </div>

                <div class="break-even-legend">

                    <span>
                        <i class="break-even-dot green"></i>
                        Diferencia negativa: parcial más económica
                    </span>

                    <span>
                        <i class="break-even-dot gold"></i>
                        Diferencia positiva: sin sensores más económica
                    </span>

                </div>

                <p class="economic-footnote">
                    El umbral se recalcula con los parámetros
                    seleccionados. Se mantienen constantes
                    las rutas, los desbordamientos y los
                    contenedores sensorizados.
                    Solo compara estas dos políticas.
                </p>

            </section>


            <div id="simulation-table"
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

            // Número de sensores a partir del coste
            // anual original de sensorización.

            const sensors = Math.round(
                metric(total, "coste_sensores") /
                originalSensorCost
            );

            const routes = metric(total, "coste_rutas");

            const textileOverflows =
                metric(textile, "desbordes");

            const oilOverflows =
                metric(oil, "desbordes");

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

                baseline: metric(total, "coste_total"),

                overflowCount: metric(total, "desbordes")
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
            row => Math.abs(row.total - best.total) < 0.005
        );

        html(
            "simulator-kpis",

            card(
                "Política de menor coste",

                tied.length > 1
                    ? "Empate económico"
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

                data: rows.map(row => row.routes),

                backgroundColor: COLORS.green,
                borderRadius: 4,
                maxBarThickness: 35
            },

            {
                label: "Desbordes",

                data: rows.map(row => row.overflows),

                backgroundColor: COLORS.gold,
                borderRadius: 4,
                maxBarThickness: 35
            },

            {
                label: "Sensores",

                data: rows.map(row => row.sensorCost),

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

                    ? "Varias políticas tienen el mismo coste"

                    : changed

                        ? "Cambia la política de menor coste"

                        : "Se mantiene la política de menor coste",

                `Con estos parámetros, ${
                    new Intl.ListFormat(
                        "es",
                        { type: "conjunction" }
                    ).format(
                        tied.map(row => LABELS[row.policy])
                    )
                } ${
                    tied.length > 1 ? "presentan" : "presenta"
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

        // Actualizar el umbral dinámico con los mismos
        // parámetros y resultados del simulador.

        renderBreakEven(params, rows);
    }


    /* ======================================================
       15. UMBRAL DINÁMICO DE RENTABILIDAD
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


        /* Pendiente de la función de coste */

        const slope =
            extraSensors / DEFAULTS.lifetime;

        if (slope <= 0) {
            throw new Error(
                "No existe una diferencia positiva de sensores."
            );
        }


        /* Precio que iguala el coste de las dos políticas */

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

        const differenceAt = price =>
            difference +
            slope * (price - params.installation);

        const equal =
            Math.abs(difference) < 0.005;


        /* Indicadores del punto de equilibrio */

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


        /* Datos del gráfico */

        const datasets = [
            {
                type: "line",

                label: "Parcial − sin sensores",

                data: [
                    {
                        x: min,
                        y: differenceAt(min)
                    },
                    {
                        x: max,
                        y: differenceAt(max)
                    }
                ],

                borderColor: COLORS.dark,
                borderWidth: 2.5,
                pointRadius: 0,
                fill: false,
                tension: 0,
                order: 2
            },

            {
                type: "line",

                label: "Igualdad de costes",

                data: [
                    {
                        x: min,
                        y: 0
                    },
                    {
                        x: max,
                        y: 0
                    }
                ],

                borderColor: "#94a39c",
                borderWidth: 1.5,
                borderDash: [5, 5],
                pointRadius: 0,
                fill: false,
                order: 3
            },

            {
                type: "scatter",

                label: "Precio seleccionado",

                data: [{
                    x: params.installation,
                    y: difference
                }],

                backgroundColor: COLORS.estimacion,
                borderColor: "#ffffff",
                borderWidth: 2,
                pointRadius: 8,
                pointHoverRadius: 10,
                order: 0
            },

            {
                type: "scatter",

                label: "Punto de equilibrio",

                data:
                    threshold >= min && threshold <= max

                        ? [{
                            x: threshold,
                            y: 0
                        }]

                        : [],

                backgroundColor: COLORS.gold,
                borderColor: "#ffffff",
                borderWidth: 2,
                pointRadius: 7,
                pointHoverRadius: 9,
                order: 0
            }
        ];


        /* Zonas económicas */

        const economicZones = {
            id: "breakEvenZones",

            beforeDraw(chart) {
                const {
                    ctx,
                    chartArea,
                    scales
                } = chart;

                if (!chartArea) return;

                const zero = Math.min(
                    chartArea.bottom,

                    Math.max(
                        chartArea.top,
                        scales.y.getPixelForValue(0)
                    )
                );

                ctx.save();

                // Zona favorable a la política parcial.

                ctx.fillStyle =
                    "rgba(89,139,117,0.09)";

                ctx.fillRect(
                    chartArea.left,
                    zero,
                    chartArea.right - chartArea.left,
                    chartArea.bottom - zero
                );

                // Zona favorable a la estimación.

                ctx.fillStyle =
                    "rgba(214,166,82,0.09)";

                ctx.fillRect(
                    chartArea.left,
                    chartArea.top,
                    chartArea.right - chartArea.left,
                    zero - chartArea.top
                );

                ctx.restore();
            }
        };


        /* Actualización dinámica del gráfico */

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

                plugins: [
                    economicZones
                ],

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
                                boxWidth: 9,

                                font: {
                                    size: 10
                                },

                                filter: (item, chartData) =>
                                    chartData.datasets[
                                        item.datasetIndex
                                    ].data.length > 0
                            }
                        },

                        tooltip: {
                            backgroundColor: COLORS.dark,

                            callbacks: {

                                label(context) {

                                    return [
                                        context.dataset.label,

                                        `Instalación: ${
                                            money(context.parsed.x)
                                        }`,

                                        `Diferencia anual: ${
                                            signed(context.parsed.y)
                                        } €`
                                    ];
                                }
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
                            beginAtZero: true,
                            grace: "15%",

                            title: {
                                display: true,

                                text:
                                    "Diferencia de coste anual (€)"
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
                }
            });
        }


        /* Interpretación económica automática */

        let description;

        if (threshold < 0) {

            description =
                "No existe un precio de instalación no negativo " +
                "que permita igualar o reducir el coste de la " +
                "estimación sin sensores bajo los parámetros " +
                "seleccionados. Incluso con instalación gratuita, " +
                "la política parcial sería más costosa.";

        } else if (threshold === 0) {

            description =
                "Las políticas solo igualan su coste con " +
                "instalación gratuita. Cualquier precio positivo " +
                "favorece económicamente a la estimación sin sensores.";

        } else if (threshold > max) {

            description =
                `El precio de equilibrio es ${money(threshold)}, ` +
                "superior al máximo del control. La sensorización " +
                "parcial resulta más económica en todo el rango " +
                "de precios mostrado.";

        } else {

            description =
                `Por debajo de ${money(threshold)} por sensor, ` +
                "la política parcial presenta un menor coste anual. " +
                "Por encima, resulta más económica la estimación " +
                "sin sensores. En el umbral ambas cuestan lo mismo.";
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

            " Esta comparación no determina necesariamente " +
            "la política de menor coste entre las cuatro alternativas.";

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
       18. EVENTOS
    ====================================================== */

    function bindEvents() {

        document.querySelectorAll("[data-economic-tab]")
            .forEach(button => {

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

        $("economic-method").addEventListener(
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

        document.querySelectorAll("[data-economic-tab]")
            .forEach(button => {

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

                    const next =
                        (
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
