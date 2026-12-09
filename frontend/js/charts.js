
/* ==========================================================
   MADRE CORAJE | GESTIÓN LOGÍSTICA INTELIGENTE
   charts.js - Visualización de indicadores
========================================================== */

"use strict";

const ChartService = (() => {

    let fillChart = null;


    /* Tema común de todos los gráficos (operación y economía):
       tipografía, colores de texto y rejilla, leyendas y tooltips. */

    const THEME = Object.freeze({
        font: '"DM Sans", system-ui, -apple-system, "Segoe UI", sans-serif',
        heading: 'Manrope, "DM Sans", system-ui, sans-serif',
        ink: "#0f1f3d",
        muted: "#5b6b84",
        grid: "#edf1f7",
        tooltip: "#0f1f3d",
        surface: "#ffffff"
    });

    function applyTheme() {

        if (typeof Chart === "undefined") return;

        const d = Chart.defaults;

        d.font.family = THEME.font;
        d.font.size = 11;
        d.color = THEME.muted;
        d.borderColor = THEME.grid;

        d.animation.duration = 550;
        d.animation.easing = "easeOutQuart";

        Object.assign(d.plugins.legend.labels, {
            usePointStyle: true,
            pointStyle: "circle",
            boxWidth: 8,
            boxHeight: 8,
            padding: 16,
            color: THEME.muted
        });

        Object.assign(d.plugins.tooltip, {
            backgroundColor: THEME.tooltip,
            titleColor: "#ffffff",
            bodyColor: "#dbe6f7",
            padding: 10,
            cornerRadius: 8,
            boxPadding: 4,
            usePointStyle: true,
            titleFont: { family: THEME.heading, size: 12, weight: "700" },
            bodyFont: { family: THEME.font, size: 12 }
        });

        d.elements.bar.borderRadius = 4;
        d.elements.bar.borderSkipped = "start";
    }

    applyTheme();


    /* Texto central del gráfico circular */

    const centerTextPlugin = {

        id: "centerText",

        afterDraw(chart) {

            if (chart.config.type !== "doughnut") {
                return;
            }

            const { ctx, chartArea } = chart;

            if (!chartArea) return;

            const x =
                (chartArea.left + chartArea.right) / 2;

            const y =
                (chartArea.top + chartArea.bottom) / 2;

            const total = chart.data.datasets[0].data

                .reduce(
                    (sum, value) => sum + value,
                    0
                );

            ctx.save();

            ctx.textAlign = "center";

            ctx.textBaseline = "middle";

            ctx.fillStyle = THEME.ink;

            ctx.font = "800 30px Manrope, sans-serif";

            ctx.fillText(
                String(total),
                x,
                y - 8
            );

            ctx.fillStyle = THEME.muted;

            ctx.font = "11px DM Sans, sans-serif";

            ctx.fillText(
                "Contenedores",
                x,
                y + 18
            );

            ctx.restore();

        }

    };


    /* Gráfico de distribución de llenado */

    function renderFill(data) {

        if (typeof Chart === "undefined") {

            throw new Error(
                "No se ha cargado Chart.js."
            );
        }

        const canvas =
            document.getElementById("fill-chart");

        if (!canvas) return;

        const distribution = data.distribution.filter(

            level =>

                level.clase !== "unknown" ||

                level.cantidad > 0

        );

        const chartData = {

            labels: distribution.map(
                level => level.nombre
            ),

            datasets: [

                {

                    data: distribution.map(
                        level => level.cantidad
                    ),

                    backgroundColor: distribution.map(
                        level => level.color
                    ),

                    borderColor: THEME.surface,

                    borderWidth: 3,

                    hoverOffset: 7,

                    borderRadius: 3

                }

            ]

        };

        if (fillChart) {

            fillChart.data = chartData;

            fillChart.update();

            return;
        }

        fillChart = new Chart(canvas, {

            type: "doughnut",

            data: chartData,

            plugins: [centerTextPlugin],

            options: {

                responsive: true,

                maintainAspectRatio: false,

                cutout: "74%",

                animation: {
                    duration: 350
                },

                layout: {
                    padding: 8
                },

                plugins: {

                    legend: {
                        display: false
                    },

                    tooltip: {

                        backgroundColor: THEME.tooltip,

                        padding: 12,

                        cornerRadius: 8,

                        callbacks: {

                            label(context) {

                                const total =

                                    context.dataset.data

                                        .reduce(
                                            (a, b) => a + b,
                                            0
                                        );

                                const value = context.raw;

                                const percentage = total

                                    ? value / total * 100

                                    : 0;

                                return `${context.label}: ` +

                                    `${value} contenedores ` +

                                    `(${DataService.formatNumber(
                                        percentage, 1
                                    )} %)`;

                            }

                        }

                    }

                }

            }

        });

    }


    function resize() {

        if (fillChart) {
            fillChart.resize();
        }
    }


    function clear() {

        if (fillChart) {

            fillChart.destroy();

            fillChart = null;

        }
    }


    return Object.freeze({

        theme: THEME,

        renderFill,

        resize,

        clear

    });

})();
