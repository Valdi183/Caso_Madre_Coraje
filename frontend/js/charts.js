
/* ==========================================================
   MADRE CORAJE | GESTIÓN LOGÍSTICA INTELIGENTE
   charts.js - Visualización de indicadores
========================================================== */

"use strict";

const ChartService = (() => {

    let fillChart = null;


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

            ctx.fillStyle = "#192c26";

            ctx.font = "800 30px Manrope, sans-serif";

            ctx.fillText(
                String(total),
                x,
                y - 8
            );

            ctx.fillStyle = "#65756e";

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

                    borderColor: "#ffffff",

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

                        backgroundColor: "#12372d",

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

        renderFill,

        resize,

        clear

    });

})();
