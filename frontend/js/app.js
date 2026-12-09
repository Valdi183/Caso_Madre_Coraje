
/* ==========================================================
   MADRE CORAJE | GESTIÓN LOGÍSTICA INTELIGENTE
   app.js - Control principal y perfiles de usuario
========================================================== */

"use strict";

const App = (() => {

    /* ======================================================
       01. ESTADO DE LA APLICACIÓN
    ====================================================== */

    const state = {

        profile: "delegada",

        scenario: 1,

        waste: "TEX",

        trip: "all",

        view: "dashboard",

        data: null,

        loading: false,

        requestId: 0,

        riskExpanded: false

    };


    const profiles = {

        delegada: {

            name: "Delegada",

            description: "Gestión y supervisión",

            icon: "user-round",

            eyebrow: "GESTIÓN Y SUPERVISIÓN",

            defaultView: "dashboard",

            views: [

                "dashboard",

                "economics",

            ],

            navigation: [

                {
                    label: "OPERACIONES",
                    items: ["dashboard"]
                },

                {
                    label: "GESTIÓN Y ESTRATEGIA",
                    items: ["economics"]
                }

            ]

        },

        conductor: {

            name: "Conductor",

            description: "Recogida y transporte",

            icon: "truck",

            eyebrow: "MI PLANIFICACIÓN",

            defaultView: "routes",

            views: [

                "routes",

                "sheet"

            ],

            navigation: [

                {
                    label: "MI TRABAJO",
                    items: ["routes", "sheet"]
                }

            ]

        }

    };


    const views = {

        dashboard: {

            title: "Supervisión operativa",

            icon: "layout-dashboard",

            description:
                "Supervisión de la red de contenedores, " +
                "planificación diaria y riesgos operativos."

        },

        routes: {

            title: "Mi jornada",

            icon: "calendar-days",

            description:
                "Consulta tu vehículo, las recogidas asignadas " +
                "y los recorridos previstos para hoy."

        },

        sheet: {

            title: "Hoja de ruta",

            icon: "clipboard-list",

            description:
                "Orden de visitas, horarios, cargas previstas " +
                "y descargas en la base logística."

        },

        economics: {

            title: "Análisis económico",

            icon: "chart-no-axes-combined",

            description:
                "Evaluación de costes y comparación " +
                "de las políticas de recogida."

        },


    };


    /* ======================================================
       02. UTILIDADES
    ====================================================== */

    const $ = id => document.getElementById(id);

    const format = DataService.formatNumber;

    const escape = DataService.escapeHTML;


    function refreshIcons() {

        if (window.lucide) {
            lucide.createIcons();
        }
    }


    function setText(id, value) {

        const element = $(id);

        if (element) {
            element.textContent = value;
        }
    }


    /* Indicadores con recuento animado al cambiar de escenario o residuo.
       Se interpreta el texto ya formateado ("2.204,2", "32,89 km",
       "78,54 €", "11:05") y se anima solo la parte numérica. */

    const kpiValues = new Map();

    const reduceMotion = () =>
        window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

    function parseKPI(text) {

        const value = String(text ?? "").trim();

        const time = value.match(/^(\d{1,2}):(\d{2})$/);

        if (time) {
            return {
                value: Number(time[1]) * 60 + Number(time[2]),
                render: v => {
                    const m = Math.round(v);
                    return `${String(Math.floor(m / 60)).padStart(2, "0")}:` +
                        `${String(m % 60).padStart(2, "0")}`;
                }
            };
        }

        const number = value.match(/^(-?\d[\d.]*(?:,(\d+))?)(.*)$/);

        if (!number) return null;

        const decimals = number[2] ? number[2].length : 0;

        const formatter = new Intl.NumberFormat("es-ES", {
            minimumFractionDigits: decimals,
            maximumFractionDigits: decimals,
            useGrouping: "always"
        });

        return {
            value: Number(number[1].replace(/\./g, "").replace(",", ".")),
            render: v => formatter.format(v) + number[3]
        };
    }

    function animateKPI(id, finalText) {

        const element = $(id);

        if (!element) return;

        const text = String(finalText ?? "—");
        const target = parseKPI(text);
        const from = kpiValues.get(id);

        kpiValues.set(id, target ? target.value : null);
        cancelAnimationFrame(element._kpiFrame);

        if (!target || reduceMotion() || from === target.value) {
            element.textContent = text;
            return;
        }

        const card = element.closest(".kpi-card");

        if (card) {
            card.classList.remove("is-updated");
            void card.offsetWidth;
            card.classList.add("is-updated");
        }

        const start = performance.now();
        const origin = Number.isFinite(from) ? from : 0;
        const duration = 700;

        const step = now => {
            const t = Math.min(1, (now - start) / duration);
            const eased = 1 - Math.pow(1 - t, 3);

            element.textContent = t < 1
                ? target.render(origin + (target.value - origin) * eased)
                : text;

            if (t < 1) {
                element._kpiFrame = requestAnimationFrame(step);
            }
        };

        element._kpiFrame = requestAnimationFrame(step);
    }


    function setHTML(id, value) {

        const element = $(id);

        if (element) {
            element.innerHTML = value;
        }
    }


    function setStatus(message, type = "success") {

        const element = $("data-status");

        element.className = "filter-status";

        if (type !== "success") {
            element.classList.add(type);
        }

        element.innerHTML = `

            <span class="status-dot"></span>

            <span>${escape(message)}</span>

        `;
    }


    function timeMinutes(value) {

        if (!/^\d{2}:\d{2}$/.test(value || "")) {
            return null;
        }

        const [h, m] = value.split(":").map(Number);

        if (h > 23 || m > 59) {
            return null;
        }

        return h * 60 + m;
    }


    function activeTrips() {

        if (!state.data) {
            return [];
        }

        return state.data.trips.filter(trip =>

            state.trip === "all" ||

            String(trip.id) === state.trip

        );
    }


    function scenarioName() {

        return state.scenario === 1

            ? "Con sensores"

            : "Sin sensores";
    }


    function showDownloadError(error) {

        console.error(error);

        window.alert(

            error?.message ||

            "No se ha podido generar el documento."

        );
    }


    /* ======================================================
       03. GESTIÓN DE PERFILES
    ====================================================== */

    function renderProfileNavigation() {

        // Solo las vistas del perfil activo: el cambio de perfil se hace
        // con el selector Delegada / Conductor de la barra superior.
        setHTML(
            "profile-navigation",
            [[state.profile, profiles[state.profile]]].map(([key, profile]) => `
                <div class="nav-group is-current"
                     role="group"
                     aria-label="${profile.name}">
                    <span class="nav-label">
                        <i data-lucide="${profile.icon}"></i>
                        <span>${profile.name}</span>
                    </span>
                    ${profile.views.map(view => {
                        const active = state.view === view;
                        return `
                        <button type="button"
                                class="nav-item ${active ? "active" : ""}"
                                data-profile="${key}"
                                data-view="${view}"
                                title="${views[view].title}"
                                ${active ? 'aria-current="page"' : ""}>
                            <i data-lucide="${views[view].icon}"></i>
                            <span>${views[view].title}</span>
                        </button>`;
                    }).join("")}
                </div>
            `).join("")
        );
    }


    function changeProfile(profileName, view) {

        if (!profiles[profileName]) {
            return;
        }

        const profile = profiles[profileName];

        if (state.profile !== profileName) {
            state.trip = "all";
        }

        state.profile = profileName;

        document.body.dataset.profile = profileName;

        document.querySelectorAll("#role-switch [data-profile]")
            .forEach(button => {
                const selected = button.dataset.profile === profileName;
                button.setAttribute("aria-checked", String(selected));
                button.tabIndex = selected ? 0 : -1;
            });

        setText("breadcrumb-profile", profile.name);

        setText("page-eyebrow", profile.eyebrow);

        navigate(view || profile.defaultView);
    }


    /* ======================================================
       04. NAVEGACIÓN SEGÚN EL PERFIL
    ====================================================== */

    function navigate(view) {

        const allowed = profiles[state.profile].views;

        // El conductor no puede acceder a las vistas
        // de gestión mediante el menú de demostración.

        if (!allowed.includes(view)) {

            view = profiles[state.profile].defaultView;

        }

        state.view = view;

        document.querySelectorAll(".view")

            .forEach(element => {

                element.classList.toggle(

                    "active",

                    element.id === `view-${view}`

                );
            });

        renderProfileNavigation();

        setText(

            "page-title",

            views[view].title

        );

        setHTML(

            "page-icon",

            `<i data-lucide="${views[view].icon}"></i>`

        );

        setText(

            "breadcrumb-current",

            views[view].title

        );

        setText(

            "page-description",

            views[view].description

        );

        // Los filtros solo aparecen en las vistas
        // donde tienen un efecto real.

        $("global-filters").hidden =

            view === "economics";

        // En economía se compararán ambos escenarios.
        // No tiene sentido seleccionar solo uno.

        $("scenario-filter").hidden =
            view === "economics";

        $("simulation-note").hidden =
            state.profile !== "conductor";

        const driver =
            state.profile === "conductor";

        $("download-route").hidden = !driver;

        $("print-route").hidden = !driver;

        document.querySelector(".app-layout")

            .classList.remove("mobile-menu-open");

        if (state.data) {

            renderCurrentView();

        } else {

            renderTripButtons();

        }

        updateActionButtons();

        // Cargar los resultados económicos exclusivamente
        // al acceder al módulo de gestión.

        if (view === "economics") {

            EconomicsService.open({
                scenario: state.scenario,
                waste: state.waste
            });

        }

        window.scrollTo({

            top: 0,

            behavior: "auto"

        });

        refreshIcons();

    }


    /* ======================================================
       05. INDICADORES DE LA DELEGADA
    ====================================================== */

    function renderKPIs() {

        if (!state.data) return;

        const summary = state.data.summary;

        animateKPI(

            "kpi-containers",

            format(summary.contenedores)

        );

        setText(

            "kpi-containers-detail",

            `De ${state.data.containers.length} ` +

            "contenedores disponibles"

        );

        animateKPI(

            "kpi-kg",

            format(summary.kg, 1)

        );

        animateKPI(

            "kpi-km",

            summary.km === null

                ? "—"

                : `${format(summary.km, 2)} km`

        );

        animateKPI(

            "kpi-time",

            summary.hora_fin || "—"

        );

        animateKPI(

            "kpi-cost",

            DataService.formatMoney(

                summary.coste_total

            )

        );

        animateKPI(

            "kpi-overflows",

            format(summary.desbordes_esperados, 2)

        );

        $("kpi-overflows").title =

            "Número esperado de desbordamientos " +

            "entre los contenedores no recogidos.";

    }


    /* ======================================================
       06. INDICADORES DEL CONDUCTOR
    ====================================================== */

    function renderDriverKPIs() {

        if (!state.data) return;

        const data = state.data;

        const summary = data.summary;

        setText(

            "driver-vehicle",

            `${data.config.vehiculo} · ${data.config.nombre}`

        );

        setText(

            "driver-vehicle-capacity",

            `Capacidad máxima: ` +

            `${format(data.config.capacidadVehiculo)} kg por viaje`

        );

        setText(

            "driver-plan-label",

            `Plan asignado · ${scenarioName()}`

        );

        setText(

            "driver-shift-end",

            summary.hora_fin || "—"

        );

        animateKPI(

            "driver-kpi-containers",

            format(summary.contenedores)

        );

        animateKPI(

            "driver-kpi-kg",

            summary.kg === null

                ? "—"

                : `${format(summary.kg, 1)} kg`

        );

        animateKPI(

            "driver-kpi-km",

            summary.km === null

                ? "—"

                : `${format(summary.km, 2)} km`

        );

        animateKPI(

            "driver-kpi-trips",

            data.trips.length

        );
    }


    function clearKPIs() {

        [

            "kpi-containers",
            "kpi-kg",
            "kpi-km",
            "kpi-time",
            "kpi-cost",
            "kpi-overflows",

            "driver-kpi-containers",
            "driver-kpi-kg",
            "driver-kpi-km",
            "driver-kpi-trips",

            "driver-shift-end",
            "driver-vehicle",
            "driver-vehicle-capacity"

        ].forEach(id => animateKPI(id, "—"));

        setText("driver-plan-label", "");

        setText(

            "kpi-containers-detail",

            "Seleccionados para recogida"

        );

    }


    /* ======================================================
       07. SELECCIÓN DE VIAJES
    ====================================================== */

    function renderTripButtons() {

        const options = [

            {

                id: "all",

                label: "Todos los viajes",

                color: null

            },

            ...(state.data?.trips || []).map(trip => ({

                id: String(trip.id),

                label: `Viaje ${trip.id}`,

                color: trip.color

            }))

        ];

        const html = options.map(option => `

            <button type="button"

                    class="trip-filter ${
                        state.trip === option.id
                            ? "active"
                            : ""
                    }"

                    data-trip="${option.id}"

                    aria-pressed="${
                        state.trip === option.id
                    }"

                    ${!state.data || state.loading
                        ? "disabled"
                        : ""}>

                ${option.color ? `

                    <span class="trip-dot"
                          style="background:${option.color}">
                    </span>

                ` : ""}

                ${option.label}

            </button>

        `).join("");

        [

            "trip-buttons",

            "driver-trip-buttons",

            "sheet-trip-buttons"

        ].forEach(id => setHTML(id, html));

        if (state.data) {

            setText(

                "vehicle-info",

                `${state.data.config.vehiculo} · ` +

                `${format(
                    state.data.config.capacidadVehiculo
                )} kg por viaje`

            );

        }
    }


    function selectTrip(trip) {

        if (!state.data || state.loading) {
            return;
        }

        if (

            trip !== "all" &&

            !state.data.trips.some(

                item => String(item.id) === trip

            )

        ) {

            return;
        }

        state.trip = trip;

        renderCurrentView();

    }


    /* ======================================================
       08. RESUMEN CONTEXTUAL DEL VIAJE
    ====================================================== */

    function overviewStat(label, value) {

        return `

            <div class="trip-overview-stat">

                <span>${escape(label)}</span>

                <strong>${escape(value)}</strong>

            </div>

        `;
    }


    function renderTripOverview() {

        const trips = activeTrips();

        const targetIds = [

            "trip-overview",

            "driver-trip-overview",

            "sheet-trip-overview"

        ];

        if (!trips.length) {

            targetIds.forEach(id => setHTML(

                id,

                state.data

                    ? '<p class="empty-state">' +

                      'No hay viajes planificados.</p>'

                    : ""

            ));

            return;
        }

        const containers = trips.reduce(

            (total, trip) =>

                total + trip.contenedores,

            0

        );

        const kg = trips.reduce(

            (total, trip) =>

                total + trip.kg,

            0

        );

        const first = trips[0];

        const last = trips[trips.length - 1];

        const single = trips.length === 1;

        const title = single

            ? `Viaje ${first.id}`

            : `Planificación completa · ${trips.length} viajes`;

        const html = `

            <div class="trip-overview-title">

                ${single ? `

                    <span class="trip-indicator"
                          style="background:${first.color}">
                    </span>

                ` : ""}

                ${title}

            </div>

            <div class="trip-overview-grid">

                ${overviewStat(

                    "Contenedores",

                    containers

                )}

                ${overviewStat(

                    "Carga prevista",

                    `${format(kg, 1)} kg`

                )}

                ${overviewStat(

                    "Primera llegada",

                    first.primera_llegada || "—"

                )}

                ${overviewStat(

                    "Regreso a base",

                    last.llegada_base || "—"

                )}

            </div>

            ${single ? `

                <div class="trip-overview-capacity">

                    <div class="trip-capacity">

                        <span>

                            Capacidad:
                            ${format(first.capacidad)} kg

                        </span>

                        <strong>

                            ${format(first.ocupacion, 1)} %

                        </strong>

                    </div>

                    <div class="progress-track">

                        <div class="progress-fill"
                             style="
                                width:${Math.min(
                                    first.ocupacion, 100
                                )}%;
                                background:${first.color};
                             ">
                        </div>

                    </div>

                </div>

            ` : ""}

        `;

        targetIds.forEach(id => setHTML(id, html));

    }


    /* ======================================================
       09. DISTRIBUCIÓN DE LLENADO
       EXCLUSIVA DE LA DELEGADA
    ====================================================== */

    function renderFillSummary() {

        if (!state.data) return;

        const distribution = state.data.distribution

            .filter(level =>

                level.clase !== "unknown" ||

                level.cantidad > 0

            );

        setHTML(

            "fill-summary",

            distribution.map(level => `

                <div class="fill-row">

                    <span class="legend-dot"
                          style="background:${level.color}">
                    </span>

                    <span class="fill-name">

                        ${level.nombre}

                    </span>

                    <strong>

                        ${level.cantidad}
                        (${format(level.porcentaje, 1)} %)

                    </strong>

                </div>

            `).join("")

        );

    }


    /* ======================================================
       10. TABLA DE RIESGOS DE LA DELEGADA
    ====================================================== */

    function renderRiskTable() {

        if (!state.data) return;

        const pending = state.data.containers

            .filter(container => !container.recogido)

            .sort((a, b) =>

                (b.p_desborde ?? -1) -

                (a.p_desborde ?? -1)

            );

        const RISK_PREVIEW = 10;

        const visible = state.riskExpanded
            ? pending
            : pending.slice(0, RISK_PREVIEW);

        const toggle = $("risk-table-toggle");

        if (toggle) {
            toggle.hidden = pending.length <= RISK_PREVIEW;
            toggle.setAttribute("aria-expanded", String(Boolean(state.riskExpanded)));
            toggle.querySelector("span").textContent = state.riskExpanded
                ? "Mostrar solo los de mayor riesgo"
                : `Ver los ${pending.length} contenedores pendientes`;
        }

        setText(
            "risk-table-count",
            pending.length
                ? `Mostrando ${visible.length} de ${pending.length}`
                : ""
        );

        const rows = visible.map(container => {

            const level = DataService.getLevel(

                container.nivel_pct

            );

            const risk = container.p_desborde;

            const riskClass = risk === null

                ? ""

                : risk >= 0.5

                    ? "high"

                    : risk >= 0.1

                        ? "medium"

                        : "low";

            const decision = container.aplazado

                ? "Aplazado"

                : container.decision === "obligatorio"

                    ? "Obligatorio"

                    : container.decision === "opcional"

                        ? "Opcional"

                        : "No prioritario";

            return `

                <tr>

                    <td class="container-id">

                        ${escape(container.id)}

                    </td>

                    <td>

                        ${escape(container.barrio)}

                    </td>

                    <td>

                        <span class="risk-level-indicator">

                            <i class="legend-dot"
                               style="background:${level.color}">
                            </i>

                            ${DataService.formatPercent(
                                container.nivel_pct
                            )}

                        </span>

                    </td>

                    <td>

                        ${DataService.formatPercent(
                            container.nivel_proyectado_pct
                        )}

                    </td>

                    <td>

                        <span class="risk-value ${riskClass}">

                            ${DataService.formatProbability(risk)}

                        </span>

                    </td>

                    <td>

                        <span class="badge ${
                            container.aplazado

                                ? "red"

                                : container.decision === "obligatorio"

                                    ? "orange"

                                    : "gray"
                        }">

                            ${escape(decision)}

                        </span>

                    </td>

                </tr>

            `;

        }).join("");

        setHTML(

            "risk-table-body",

            rows || `

                <tr>

                    <td colspan="6"
                        class="empty-state">

                        No hay contenedores pendientes de recogida.

                    </td>

                </tr>

            `

        );

    }


    /* ======================================================
       11. AVISOS OPERATIVOS POR PERFIL
    ====================================================== */

    function alertItem(type, icon, title, description) {

        return `

            <div class="alert-item ${type}">

                <div class="alert-icon">

                    <i data-lucide="${icon}"></i>

                </div>

                <div>

                    <strong>${escape(title)}</strong>

                    <p>${escape(description)}</p>

                </div>

            </div>

        `;
    }


    function getOperationalAlerts() {

        if (!state.data) return [];

        const data = state.data;

        const trips = activeTrips();

        const alerts = [];

        const byId = new Map(

            data.containers.map(container => [

                container.id,

                container

            ])

        );

        const stops = trips.flatMap(

            trip => trip.stops

        );

        const restricted = stops.filter(

            stop => byId.get(stop.id)?.zona_restringida

        );

        const dischargeMinutes =

            data.waste === "TEX" ? 20 : 15;

        const serviceMinutes =

            data.waste === "TEX" ? 6 : 4;


        // Restricciones horarias.

        if (restricted.length) {

            const invalid = restricted.filter(stop => {

                const time = timeMinutes(

                    stop.hora_llegada

                );

                return time === null ||

                    time < 8 * 60 ||

                    time + serviceMinutes > 11 * 60;

            });

            alerts.push(

                alertItem(

                    invalid.length

                        ? "danger"

                        : "warning",

                    "clock",

                    `${restricted.length} ${
                        restricted.length === 1
                            ? "parada"
                            : "paradas"
                    } en zona restringida`,

                    invalid.length

                        ? "Revisar el cumplimiento de la ventana 08:00–11:00."

                        : "Completar la recogida entre las 08:00 y las 11:00."

                )

            );
        }


        // Descargas del vehículo.

        if (trips.length) {

            alerts.push(

                alertItem(

                    "info",

                    "warehouse",

                    `${trips.length} ${
                        trips.length === 1
                            ? "descarga"
                            : "descargas"
                    } en la base`,

                    `Tiempo previsto de descarga: ` +

                    `${dischargeMinutes} minutos por viaje.`

                )

            );

        }


        // Comprobación de capacidades.

        if (trips.length) {

            const overloaded = trips.some(

                trip => trip.kg > trip.capacidad + 0.1

            );

            alerts.push(

                alertItem(

                    overloaded ? "danger" : "success",

                    "truck",

                    overloaded

                        ? "Revisar capacidad"

                        : "Capacidad respetada",

                    overloaded

                        ? "Algún viaje supera la capacidad nominal."

                        : `La carga prevista de cada viaje respeta ` +

                          `el límite de ${format(
                              data.config.capacidadVehiculo
                          )} kg.`

                )

            );

        }


        // Jornada laboral completa.

        const end = timeMinutes(summaryEnd(data));

        alerts.push(

            alertItem(

                end === null || end > 15 * 60

                    ? "warning"

                    : "info",

                "calendar-check",

                `Fin previsto: ${summaryEnd(data)}`,

                "Horario de jornada: 08:00–15:00. " +

                "El fin previsto incluye la descarga final."

            )

        );

        return alerts;

    }


    function summaryEnd(data) {

        return data.summary.hora_fin || "—";

    }


    function renderDriverAlerts() {

        const html = getOperationalAlerts().join("");

        setHTML("driver-alerts", html);

    }


    function renderDelegateAlerts() {

        if (!state.data) return;

        const data = state.data;

        const alerts = getOperationalAlerts();


        // Contenedores críticos que no se recogen.

        const critical = data.containers.filter(

            container =>

                container.nivel_pct !== null &&

                container.nivel_pct >= 90 &&

                !container.recogido

        );

        if (critical.length) {

            alerts.push(

                alertItem(

                    "danger",

                    "triangle-alert",

                    `${critical.length} contenedores críticos sin recogida`,

                    "Nivel igual o superior al 90 %. " +

                    "Consultar el riesgo antes de la próxima ruta."

                )

            );

        }


        // Riesgo global de desbordamiento.

        alerts.push(

            alertItem(

                "info",

                "activity",

                `${format(
                    data.summary.desbordes_esperados, 2
                )} desbordes esperados`,

                "Suma de probabilidades de la jornada completa, " +

                "no un recuento de desbordamientos observados."

            )

        );


        // Información sobre las lecturas.

        if (data.scenario === 1) {

            const imputed = data.containers.filter(

                container => container.nivel_imputado

            );

            if (imputed.length) {

                alerts.push(

                    alertItem(

                        "warning",

                        "radio",

                        `${imputed.length} ${
                            imputed.length === 1
                                ? "lectura imputada"
                                : "lecturas imputadas"
                        }`,

                        "Se han utilizado estimaciones ante " +

                        "la ausencia de lecturas válidas."

                    )

                );

            }

        } else {

            alerts.push(

                alertItem(

                    "info",

                    "calculator",

                    "Escenario sin sensores",

                    "Los niveles proceden del modelo estadístico " +

                    "de estimación del llenado."

                )

            );

        }


        alerts.push(

            alertItem(

                data.postponed.length

                    ? "danger"

                    : "success",

                data.postponed.length

                    ? "alert-circle"

                    : "check-circle",

                data.postponed.length

                    ? `${data.postponed.length} recogidas aplazadas`

                    : "Sin recogidas obligatorias aplazadas",

                "Resultado de la planificación completa."

            )

        );

        setHTML(

            "operational-alerts",

            alerts.join("")

        );

    }


    /* ======================================================
       12. CONTENEDORES APLAZADOS
    ====================================================== */

    function renderPostponed() {

        if (!state.data) return;

        const postponed = state.data.postponed;

        setText("postponed-count", postponed.length ? String(postponed.length) : "0");

        if (!postponed.length) {

            const html = `
                <div class="success-state">
                    <strong>Sin contenedores aplazados.</strong>
                    Todas las recogidas obligatorias de la jornada están en la ruta.
                </div>`;

            setHTML("postponed-containers", html);
            setHTML("delegate-postponed", html);
            return;
        }

        // La delegada ve el riesgo de cada aplazado.
        setHTML(
            "delegate-postponed",
            postponed.map(container => alertItem(
                "danger",
                "triangle-alert",
                `${container.id} · ${container.barrio}`,
                `Nivel: ${DataService.formatPercent(container.nivel_pct)}. ` +
                `Riesgo: ${DataService.formatProbability(container.p_desborde)}.`
            )).join("")
        );

        // El conductor recibe instrucciones, no probabilidades.
        setHTML(
            "postponed-containers",
            `<div class="table-wrapper">
                <table class="data-table">
                    <thead>
                        <tr>
                            <th scope="col">Contenedor</th>
                            <th scope="col">Barrio</th>
                            <th scope="col">Ubicación</th>
                            <th scope="col" class="numeric">Nivel</th>
                            <th scope="col">Indicación</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${postponed.map(container => `
                            <tr class="postponed-row">
                                <td class="container-id">${escape(container.id)}</td>
                                <td>${escape(container.barrio)}</td>
                                <td>${escape(container.ubicacion || "")}</td>
                                <td class="numeric">${DataService.formatPercent(container.nivel_pct)}</td>
                                <td>No añadir a la ruta sin autorización</td>
                            </tr>`).join("")}
                    </tbody>
                </table>
            </div>
            <button type="button"
                    id="download-postponed"
                    class="secondary-button postponed-download">
                <i data-lucide="download"></i>
                Descargar listado de aplazados (CSV)
            </button>`
        );
    }


    /* ======================================================
       13. HOJA DE RUTA DEL CONDUCTOR
    ====================================================== */

    function dischargeMinutes() {
        return state.data?.config.descargaMin ?? 0;
    }


    // Panel lateral: secuencia de paradas por viaje, separadas
    // por las descargas en la base. Cada parada centra el mapa.
    function renderDriverItinerary() {

        if (!state.data) return;

        const data = state.data;
        const trips = activeTrips();
        const byId = new Map(data.containers.map(c => [c.id, c]));
        const discharge = dischargeMinutes();

        const stopItem = (stop, trip) => {

            const container = byId.get(stop.id) || {};
            const level = DataService.getLevel(container.nivel_pct);
            const restricted = container.zona_restringida;

            return `
                <li>
                    <button type="button"
                            class="itinerary-stop itinerary-stop-button${restricted ? " is-restricted" : ""}"
                            data-stop-id="${escape(stop.id)}"
                            aria-label="Parada ${escape(stop.orden)}: ${escape(stop.id)}, ${escape(stop.barrio || container.barrio || "")}, llegada ${escape(stop.hora_llegada || "")}. Ver en el mapa">
                        <span class="itinerary-number">${escape(stop.orden)}</span>
                        <span class="itinerary-body">
                            <strong>${escape(stop.id)}</strong>
                            <small>${escape(stop.barrio || container.barrio || "")} · ${escape(container.ubicacion || "")}</small>
                            <span class="itinerary-metrics">
                                <span><i class="legend-dot ${level.clase}"></i>${DataService.formatPercent(container.nivel_pct)}</span>
                                <span>${format(stop.kg_esperados, 1)} kg</span>
                                <span>Carga ${format(stop.carga_acumulada, 1)} kg</span>
                            </span>
                            ${restricted ? '<span class="itinerary-flag"><i data-lucide="clock"></i>Zona centro · antes de 11:00</span>' : ""}
                        </span>
                        <time>${escape(stop.hora_llegada || "—")}</time>
                    </button>
                </li>`;
        };

        setHTML("driver-itinerary-list", trips.map(trip => `
            <section class="itinerary-trip" style="--trip-accent:${escape(trip.color)}" aria-label="Viaje ${escape(trip.id)}">

                <header class="itinerary-trip-header">
                    <span class="itinerary-trip-name"><i></i>Viaje ${escape(trip.id)}</span>
                    <span>${escape(trip.contenedores)} paradas · ${format(trip.kg, 1)} kg</span>
                </header>

                <div class="itinerary-capacity">
                    <span>Ocupación del vehículo</span>
                    <strong>${format(trip.ocupacion, 1)} %</strong>
                </div>
                <div class="progress-track">
                    <div class="progress-fill" style="width:${Math.max(0, Math.min(100, Number(trip.ocupacion) || 0))}%;background:var(--trip-accent)"></div>
                </div>

                <ol class="itinerary-stops">
                    <li class="itinerary-stop itinerary-base">
                        <span class="itinerary-number"><i data-lucide="warehouse"></i></span>
                        <span class="itinerary-body">
                            <strong>Salida de la base</strong>
                            <small>${escape(data.base.barrio)}</small>
                        </span>
                        <time>${escape(trip.salida || "—")}</time>
                    </li>
                    ${trip.stops.map(stop => stopItem(stop, trip)).join("")}
                    ${trip.discharge ? `
                    <li class="itinerary-stop itinerary-base itinerary-discharge">
                        <span class="itinerary-number"><i data-lucide="package-open"></i></span>
                        <span class="itinerary-body">
                            <strong>BASE (descarga)</strong>
                            <small>Descarga de ${format(trip.discharge.carga_acumulada ?? trip.kg, 1)} kg · ${discharge} min</small>
                        </span>
                        <time>${escape(trip.discharge.hora_llegada || "—")}</time>
                    </li>` : ""}
                </ol>

            </section>`).join("") || '<p class="empty-state">No hay viajes planificados.</p>');
    }


    // Avisos visibles junto al mapa: ventana del centro y descargas.
    function renderDriverRouteAlerts() {

        if (!state.data) return;

        const data = state.data;
        const trips = activeTrips();
        const byId = new Map(data.containers.map(c => [c.id, c]));

        const restricted = trips.flatMap(trip => trip.stops)
            .filter(stop => byId.get(stop.id)?.zona_restringida);

        const late = restricted.filter(stop => {
            const time = timeMinutes(stop.hora_llegada);
            return time === null || time + (data.waste === "TEX" ? 6 : 4) > 11 * 60;
        });

        const chips = [];

        if (restricted.length) {
            chips.push(`
                <div class="route-alert ${late.length ? "danger" : "warning"}">
                    <i data-lucide="clock"></i>
                    <span><strong>Zona centro antes de las 11:00</strong>
                    ${restricted.map(stop => `${escape(stop.id)} (${escape(stop.hora_llegada)})`).join(", ")}</span>
                </div>`);
        } else {
            chips.push(`
                <div class="route-alert neutral">
                    <i data-lucide="clock"></i>
                    <span><strong>Sin paradas en la zona centro</strong>No aplica la ventana 08:00–11:00</span>
                </div>`);
        }

        const discharges = trips.filter(trip => trip.discharge);

        if (discharges.length) {
            chips.push(`
                <div class="route-alert info">
                    <i data-lucide="warehouse"></i>
                    <span><strong>${discharges.length} ${discharges.length === 1 ? "descarga" : "descargas"} en la base</strong>
                    ${discharges.map(trip => `${escape(trip.discharge.hora_llegada)} (viaje ${escape(trip.id)})`).join(", ")} · ${dischargeMinutes()} min cada una</span>
                </div>`);
        }

        chips.push(`
            <div class="route-alert neutral">
                <i data-lucide="flag"></i>
                <span><strong>Fin de jornada ${escape(summaryEnd(data))}</strong>Horario 08:00–15:00</span>
            </div>`);

        setHTML("driver-route-alerts", chips.join(""));
    }


    // Resalta una parada en la lista (al pulsarla en el mapa o en la lista).
    function highlightItineraryStop(id, scroll = true) {

        const list = $("driver-itinerary-list");
        if (!list) return;

        list.querySelectorAll(".itinerary-stop-button.is-selected")
            .forEach(item => {
                item.classList.remove("is-selected");
                item.removeAttribute("aria-current");
            });

        const item = list.querySelector(`[data-stop-id="${CSS.escape(id)}"]`);
        if (!item) return;

        item.classList.add("is-selected");
        item.setAttribute("aria-current", "true");

        if (scroll) {
            const top = item.offsetTop - list.offsetTop - list.clientHeight / 2 + item.offsetHeight / 2;
            list.scrollTo({
                top: Math.max(0, top),
                behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth"
            });
        }
    }


    function renderRouteTable() {

        if (!state.data) return;

        const data = state.data;
        const byId = new Map(data.containers.map(c => [c.id, c]));

        setText(
            "sheet-context",
            `Lunes 23/11/2026 · ${data.config.vehiculo} · ${data.config.nombre} · ` +
            `${scenarioName()} · Fin previsto ${data.summary.hora_fin || "—"}`
        );

        const html = activeTrips().map(trip => {

            const header = `
                <tr class="trip-row" style="--trip-accent:${escape(trip.color)}">
                    <th scope="rowgroup" colspan="7">
                        <span class="trip-row-name"><i></i>Viaje ${escape(trip.id)}</span>
                        <span class="trip-row-meta">
                            Salida ${escape(trip.salida || "—")} ·
                            regreso ${escape(trip.discharge?.hora_llegada || "—")} ·
                            ${escape(trip.contenedores)} paradas ·
                            ${format(trip.kg, 1)} kg (${format(trip.ocupacion, 0)} %)
                        </span>
                    </th>
                </tr>`;

            const stops = trip.stops.map(stop => {

                const container = byId.get(stop.id);
                const restricted = container?.zona_restringida;

                return `
                    <tr class="${restricted ? "restricted-row" : ""}">
                        <td><span class="order-number">${escape(stop.orden)}</span></td>
                        <td class="time-cell">${escape(stop.hora_llegada || "—")}</td>
                        <td class="container-id">${escape(stop.id)}</td>
                        <td>${escape(stop.barrio || container?.barrio || "")}
                            <small class="cell-sub">${escape(container?.ubicacion || "")}</small></td>
                        <td class="numeric">${format(stop.kg_esperados, 1)}</td>
                        <td class="numeric">${format(stop.carga_acumulada, 1)}</td>
                        <td>${restricted
                            ? '<span class="badge yellow"><i data-lucide="clock"></i>Zona centro · antes de 11:00</span>'
                            : ""}</td>
                    </tr>`;
            }).join("");

            const discharge = trip.discharge ? `
                <tr class="base-row">
                    <td><span class="order-number is-base"><i data-lucide="warehouse"></i></span></td>
                    <td class="time-cell">${escape(trip.discharge.hora_llegada || "—")}</td>
                    <td class="container-id">BASE (descarga)</td>
                    <td>${escape(data.base.barrio)}</td>
                    <td class="numeric">—</td>
                    <td class="numeric">${format(trip.discharge.carga_acumulada ?? trip.kg, 1)}</td>
                    <td><span class="badge blue"><i data-lucide="package-open"></i>Descargar · ${escape(data.config.descargaMin)} min</span></td>
                </tr>` : "";

            return header + stops + discharge;

        }).join("");

        setHTML(
            "route-table-body",
            html || `<tr><td colspan="7" class="empty-state">No hay recogidas planificadas.</td></tr>`
        );
    }


    /* ======================================================
       14. MAPAS Y GRÁFICOS
    ====================================================== */

    function renderVisibleMap() {

        if (!state.data) return;

        const data = state.data;

        try {

            if (state.view === "dashboard") {
                MapService.render("map", data, state.trip, {
                    legend: "map-legend",
                    note: "map-note"
                });
            }

            if (state.view === "routes") {
                MapService.render("driver-map", data, state.trip, {
                    legend: "driver-map-legend",
                    note: "driver-map-note"
                });
            }

        } catch (error) {

            console.error("Error del mapa:", error);

            const id = state.view === "routes"
                ? "driver-route-alerts"
                : "trip-overview";

            $(id)?.insertAdjacentHTML(
                "beforeend",
                `<div class="error-state">${escape(error.message)}</div>`
            );
        }
    }


    function renderCharts() {

        if (

            !state.data ||

            state.view !== "dashboard" ||

            state.profile !== "delegada"

        ) {

            return;
        }

        try {

            ChartService.renderFill(state.data);

        } catch (error) {

            console.error("Error del gráfico:", error);

            $("fill-summary")?.insertAdjacentHTML(

                "beforeend",

                `<div class="error-state">

                    No se ha podido cargar el gráfico.

                 </div>`

            );

        }

    }


    /* ======================================================
       15. RENDERIZADO SEGÚN LA VISTA ACTIVA
    ====================================================== */

    function renderCurrentView() {

        if (!state.data) return;

        renderTripButtons();

        renderTripOverview();

        if (state.profile === "delegada") {

            // Datos reservados al perfil de gestión.

            if (state.view === "dashboard") {

                renderKPIs();

                renderFillSummary();

                renderDelegateAlerts();

                renderRiskTable();

                renderPostponed();

                renderVisibleMap();

                renderCharts();

            }

        } else {

            // Datos exclusivamente operativos.

            renderDriverKPIs();

            renderDriverAlerts();
            renderDriverItinerary();

            renderDriverRouteAlerts();

            renderRouteTable();

            renderPostponed();

            if (state.view === "routes") {

                renderVisibleMap();

            }

        }

        updateActionButtons();

        refreshIcons();

    }


    /* ======================================================
       16. BOTONES DE DESCARGA E IMPRESIÓN
    ====================================================== */

    function updateActionButtons() {

        const available =

            state.profile === "conductor" &&

            Boolean(state.data) &&

            !state.loading;

        $("download-route").disabled = !available;

        if ($("download-route-csv")) $("download-route-csv").disabled = !available;

        $("print-route").disabled = !available;

        $("open-route-sheet").disabled = !available;

    }


    async function downloadRoute() {

        if (state.profile !== "conductor" || !state.data || state.loading) {
            return;
        }

        const button = $("download-route");
        button.disabled = true;
        button.setAttribute("aria-busy", "true");

        try {
            await ExportService.downloadRoute(state.data, state.trip);
        } catch (error) {
            showDownloadError(error);
        } finally {
            button.removeAttribute("aria-busy");
            updateActionButtons();
        }
    }


    function downloadRouteCSV() {

        if (state.profile !== "conductor" || !state.data || state.loading) {
            return;
        }

        try {
            ExportService.downloadCSV(state.data, state.trip);
        } catch (error) {
            showDownloadError(error);
        }
    }


    function printRoute() {

        if (

            state.profile !== "conductor" ||

            !state.data ||

            state.loading

        ) {

            return;
        }

        try {

            navigate("sheet");

            ExportService.printRoute();

        } catch (error) {

            showDownloadError(error);

        }
    }


    /* ======================================================
       17. LIMPIEZA DE RESULTADOS ANTERIORES
    ====================================================== */

    function clearResults() {

        clearKPIs();

        MapService.clear();

        ChartService.clear();

        [

            "fill-summary",

            "trip-overview",

            "driver-trip-overview",

            "sheet-trip-overview",

            "route-table-body",

            "risk-table-body",

            "postponed-containers",

            "delegate-postponed",

            "vehicle-info",

            "driver-itinerary-list",
            "driver-route-alerts",

            "driver-alerts",

            "sheet-instructions"

        ].forEach(id => {

            $(id)?.replaceChildren();

        });

        setText(

            "sheet-context",

            "Planificación de la jornada."

        );

        setHTML(

            "operational-alerts",

            '<p class="empty-state">Cargando datos...</p>'

        );

    }


    /* ======================================================
       18. CARGA DE ESCENARIO Y RESIDUO
    ====================================================== */

    async function refreshData() {

        const requestId = ++state.requestId;

        state.loading = true;

        state.data = null;

        clearResults();

        renderTripButtons();

        updateActionButtons();

        setStatus("Cargando datos...", "loading");

        try {

            const data = await DataService.load(

                state.scenario,

                state.waste

            );

            // Evitar que una petición antigua sobrescriba
            // una selección más reciente.

            if (requestId !== state.requestId) {
                return;
            }

            state.data = data;

            state.loading = false;

            if (

                state.trip !== "all" &&

                !data.trips.some(

                    trip => String(trip.id) === state.trip

                )

            ) {

                state.trip = "all";

            }

            renderCurrentView();

            setStatus("Datos cargados");

            console.info(

                "Planificación cargada:",

                data

            );

        } catch (error) {

            if (requestId !== state.requestId) {
                return;
            }

            state.data = null;

            state.loading = false;

            clearResults();

            renderTripButtons();

            setStatus("Error de datos", "error");

            const message = `

                <div class="error-state">

                    ${escape(error.message)}

                </div>

            `;

            [

                "operational-alerts",

                "driver-alerts",

                "trip-overview",

                "driver-trip-overview",

                "sheet-trip-overview"

            ].forEach(id => setHTML(id, message));

            console.error(error);

        } finally {

            if (requestId === state.requestId) {

                state.loading = false;

                updateActionButtons();

                refreshIcons();

            }

        }

    }


    /* ======================================================
       19. MENÚ LATERAL
    ====================================================== */

    function toggleSidebar() {

        const layout =

            document.querySelector(".app-layout");

        if (window.innerWidth <= 560) {

            layout.classList.toggle("mobile-menu-open");

        } else {

            layout.classList.toggle("sidebar-collapsed");

        }

    }


    /* ======================================================
       20. EVENTOS DE LA APLICACIÓN
    ====================================================== */

    function bindEvents() {

        // Cambio de perfil (control segmentado, también con las flechas).

        const roleSwitch = $("role-switch");

        roleSwitch.addEventListener("click", event => {
            const button = event.target.closest("[data-profile]");
            if (button) changeProfile(button.dataset.profile);
        });

        roleSwitch.addEventListener("keydown", event => {
            if (!["ArrowLeft", "ArrowRight"].includes(event.key)) return;
            event.preventDefault();
            const keys = Object.keys(profiles);
            const step = event.key === "ArrowRight" ? 1 : -1;
            const next = keys[(keys.indexOf(state.profile) + step + keys.length) % keys.length];
            changeProfile(next);
            roleSwitch.querySelector(`[data-profile="${next}"]`)?.focus();
        });


        // Cambio de escenario.

        $("scenario-select").addEventListener(

            "change",

            event => {

                state.scenario = Number(event.target.value);

                state.trip = "all";

                refreshData();

            }

        );


        // Cambio de residuo.

        $("waste-select").addEventListener(

            "change",

            event => {

                state.waste = event.target.value;

                state.trip = "all";

                refreshData();

            }

        );


        // Navegación dinámica.

        $("profile-navigation").addEventListener(

            "click",

            event => {

                const button =

                    event.target.closest("[data-view]");

                if (!button) return;

                if (button.dataset.profile && button.dataset.profile !== state.profile) {
                    changeProfile(button.dataset.profile, button.dataset.view);
                } else {
                    navigate(button.dataset.view);
                }

            }

        );


        // Selectores contextuales de viaje.

        [

            "trip-buttons",

            "driver-trip-buttons",

            "sheet-trip-buttons"

        ].forEach(id => {

            $(id).addEventListener(

                "click",

                event => {

                    const button =

                        event.target.closest("[data-trip]");

                    if (!button) return;

                    selectTrip(button.dataset.trip);

                }

            );

        });


        // Itinerario: al pulsar una parada se centra el mapa.
        $("driver-itinerary-list").addEventListener("click", event => {
            const button = event.target.closest("[data-stop-id]");
            if (!button) return;
            highlightItineraryStop(button.dataset.stopId, false);
            MapService.focusStop("driver-map", button.dataset.stopId);

            // En móvil el mapa queda encima de la lista: se lleva a la vista.
            if (window.matchMedia("(max-width: 650px)").matches) {
                $("driver-map").scrollIntoView({
                    behavior: reduceMotion() ? "auto" : "smooth",
                    block: "center"
                });
            }
        });

        // Tabla de pendientes: mostrar todos o solo los de mayor riesgo.
        $("risk-table-toggle")?.addEventListener("click", () => {
            state.riskExpanded = !state.riskExpanded;
            renderRiskTable();
        });

        // Mapa: al pulsar una parada se resalta en la lista.
        MapService.onSelect((id, mapId) => {
            if (mapId === "driver-map") highlightItineraryStop(id);
        });


        // Descarga de la hoja de ruta.

        $("download-route").addEventListener(

            "click",

            downloadRoute

        );


        // Hoja de ruta en CSV.
        $("download-route-csv").addEventListener(
            "click",
            downloadRouteCSV
        );


        // Impresión.

        $("print-route").addEventListener(

            "click",

            printRoute

        );


        // Acceso directo a la hoja de ruta.

        $("open-route-sheet").addEventListener(

            "click",

            () => navigate("sheet")

        );


        // Exportación de aplazados, si existen.

        $("postponed-containers").addEventListener(

            "click",

            event => {

                if (

                    !event.target.closest("#download-postponed") ||

                    state.profile !== "conductor" ||

                    !state.data ||

                    state.loading

                ) {

                    return;
                }

                try {

                    ExportService.downloadPostponed(state.data);

                } catch (error) {

                    showDownloadError(error);

                }
            }

        );


        // Menú lateral.

        $("toggle-sidebar").addEventListener(

            "click",

            toggleSidebar

        );


        // Cierre del menú móvil.

        document.addEventListener(

            "keydown",

            event => {

                if (event.key === "Escape") {

                    document.querySelector(".app-layout")

                        .classList.remove("mobile-menu-open");

                }

            }

        );


        document.querySelector(".main-content")

            .addEventListener(

                "click",

                event => {

                    const layout =

                        document.querySelector(".app-layout");

                    if (

                        layout.classList.contains("mobile-menu-open") &&

                        !event.target.closest("#toggle-sidebar")

                    ) {

                        layout.classList.remove("mobile-menu-open");

                    }

                }

            );

    }


    /* ======================================================
       21. INICIALIZACIÓN
    ====================================================== */

    async function init() {

        state.scenario = Number(

            $("scenario-select").value

        );

        state.waste = $("waste-select").value;

        bindEvents();

        changeProfile(state.profile);

        await refreshData();

    }


    /* ======================================================
       22. INTERFAZ PÚBLICA
    ====================================================== */

    return Object.freeze({

        init,

        getState: () => state,

        refreshData,

        navigate,

        selectTrip,

        changeProfile

    });

})();


document.addEventListener(

    "DOMContentLoaded",

    () => App.init()

);
