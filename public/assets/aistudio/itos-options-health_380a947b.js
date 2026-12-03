(() => {
  const page = document.getElementById("p5");
  if (!page || page.querySelector("[data-ledger-options-health]")) return;

  const apiEndpoint = String(window.LEDGER_BROKER_SYNC_ENDPOINT || "").replace(/\/+$/, "");
  const formatNumber = (value, digits = 2) => {
    const number = Number(value);
    return Number.isFinite(number)
      ? number.toLocaleString("en-IN", { maximumFractionDigits: digits })
      : "N/A";
  };
  const formatPercent = value => Number.isFinite(Number(value))
    ? (Number(value) * 100).toFixed(1) + "%"
    : "N/A";
  const make = (tag, text, className) => {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = String(text);
    if (className) node.className = className;
    return node;
  };
  const card = (title, value, note) => {
    const node = make("article", undefined, "ledger-oh-card");
    node.append(make("h4", title), make("strong", value), make("p", note));
    return node;
  };

  const style = make("style");
  style.textContent = `
    .ledger-options-health{margin:18px 0;padding:16px;border:1px solid #263346;border-radius:10px;background:#0f1725;color:#e2e8f0;font:12px Inter,Arial,sans-serif}
    .ledger-options-health *{box-sizing:border-box}
    .ledger-options-health h2{margin:0 0 5px;font-size:16px}
    .ledger-options-health h3{margin:16px 0 8px;font-size:13px}
    .ledger-options-health p{margin:5px 0;color:#aab6c8}
    .ledger-oh-controls{display:flex;flex-wrap:wrap;align-items:end;gap:8px;margin:12px 0}
    .ledger-oh-controls label{display:grid;gap:4px;color:#aab6c8}
    .ledger-oh-controls select,.ledger-oh-controls button{min-height:34px;border:1px solid #344155;border-radius:6px;padding:7px 10px;background:#111827;color:#e2e8f0;font:inherit}
    .ledger-oh-controls button{background:#163a75;border-color:#2563eb;cursor:pointer;font-weight:600}
    .ledger-oh-controls button:focus-visible,.ledger-oh-controls select:focus-visible{outline:2px solid #93c5fd;outline-offset:2px}
    .ledger-oh-status{min-height:20px;margin:7px 0;color:#93c5fd}
    .ledger-oh-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,180px),1fr));gap:8px}
    .ledger-options-health .ledger-oh-card{min-width:0;padding:11px;border:1px solid #263346;border-radius:8px;background:#111827}
    .ledger-options-health .ledger-oh-card h4{margin:0 0 6px;color:#aab6c8;font-size:10px;font-weight:600;text-transform:uppercase;letter-spacing:.04em}
    .ledger-options-health .ledger-oh-card strong{display:block;font-size:16px}
    .ledger-options-health .ledger-oh-card p{font-size:11px}
    .ledger-oh-factors{display:grid;gap:8px}
    .ledger-oh-factor{padding:9px;border:1px solid #263346;border-radius:8px;background:#111827}
    .ledger-oh-factor-head{display:flex;justify-content:space-between;gap:10px}
    .ledger-oh-factor-head strong{font-size:11px}
    .ledger-oh-track{height:6px;margin:7px 0;background:#263346;border-radius:5px;position:relative}
    .ledger-oh-track i{position:absolute;top:0;bottom:0;border-radius:5px;background:#60a5fa}
    .ledger-oh-track b{position:absolute;top:-2px;bottom:-2px;left:50%;width:2px;background:#94a3b8}
    .ledger-oh-details{margin-top:12px}
    .ledger-oh-details summary{cursor:pointer;color:#bfdbfe;font-weight:600}
    .ledger-oh-chart-controls{display:flex;flex-wrap:wrap;align-items:end;gap:8px;margin:10px 0}
    .ledger-oh-chart-controls label{display:grid;gap:4px;color:#aab6c8}
    .ledger-oh-chart-controls select{max-width:100%;min-height:34px;border:1px solid #344155;border-radius:6px;padding:7px 10px;background:#111827;color:#e2e8f0;font:inherit}
    .ledger-oh-chart-controls select:focus-visible{outline:2px solid #93c5fd;outline-offset:2px}
    .ledger-oh-chart-wrap{overflow:hidden;border:1px solid #263346;border-radius:8px;background:#111827}
    .ledger-oh-chart{display:block;width:100%;min-width:560px;height:auto;touch-action:pan-x}
    .ledger-oh-chart-help{font-size:10px!important}
    .ledger-oh-chart-status{min-height:18px;font-variant-numeric:tabular-nums}
    .ledger-oh-table{width:100%;border-collapse:collapse;margin-top:8px}
    .ledger-oh-table th,.ledger-oh-table td{padding:7px 6px;border-bottom:1px solid #263346;text-align:left;vertical-align:top}
    .ledger-oh-table th{color:#aab6c8;font-size:10px}
    .ledger-oh-list{margin:6px 0;padding-left:18px;color:#fbbf24}
    .ledger-oh-disclaimer{margin-top:12px!important;font-size:10px}
    @media(max-width:600px){.ledger-options-health{padding:12px}.ledger-oh-table{display:block;overflow-x:auto;white-space:nowrap}}
  `;
  document.head.appendChild(style);

  const section = make("section", undefined, "ledger-options-health");
  section.dataset.ledgerOptionsHealth = "true";
  section.setAttribute("aria-labelledby", "ledger-options-health-title");
  const heading = make("h2", "Nifty 50 options market health review");
  heading.id = "ledger-options-health-title";
  section.append(heading, make(
    "p",
    "Market-wide regime, technicals and option-chain review. This is separate from the open-position Greeks above."
  ));

  const controls = make("div", undefined, "ledger-oh-controls");
  const regimeLabel = make("label", "Scenario regime");
  const regimeSelect = document.createElement("select");
  regimeSelect.setAttribute("aria-label", "Scenario regime");
  [
    ["AUTO", "Automatic"],
    ["BULL", "Bullish"],
    ["BEAR", "Bearish"],
    ["NEUTRAL", "Neutral"]
  ].forEach(([value, label]) => {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = label;
    regimeSelect.appendChild(option);
  });
  regimeLabel.appendChild(regimeSelect);
  const refreshButton = make("button", "Refresh review");
  refreshButton.type = "button";
  controls.append(regimeLabel, refreshButton);
  section.appendChild(controls);
  const status = make("p", "Open Options & Greeks to load the market review.", "ledger-oh-status");
  status.setAttribute("role", "status");
  status.setAttribute("aria-live", "polite");
  section.appendChild(status);

  const summary = make("div", undefined, "ledger-oh-grid");
  const factorsHeading = make("h3", "Regime factors");
  const factors = make("div", undefined, "ledger-oh-factors");
  const levelsHeading = make("h3", "Option levels and expiry odds");
  const levels = make("div", undefined, "ledger-oh-grid");
  const technicalHeading = make("h3", "Market technicals and open interest");
  const technical = make("div", undefined, "ledger-oh-grid");
  const candidatesHeading = make("h3", "Butterfly scenario candidates");
  const candidateFilterNote = make("p", "Scenario filters are provided by the local market review.");
  const chartControls = make("div", undefined, "ledger-oh-chart-controls");
  const chartStrategyLabel = make("label", "Strategy payoff chart");
  const chartStrategySelect = document.createElement("select");
  chartStrategySelect.setAttribute("aria-label", "Strategy for payoff chart");
  chartStrategyLabel.appendChild(chartStrategySelect);
  chartControls.appendChild(chartStrategyLabel);
  const chartStatus = make("p", "Select a strategy to explore its expiry payoff.", "ledger-oh-chart-status");
  chartStatus.setAttribute("role", "status");
  chartStatus.setAttribute("aria-live", "polite");
  const chartWrap = make("div", undefined, "ledger-oh-chart-wrap");
  chartWrap.setAttribute("aria-label", "Interactive expiry payoff and open-interest chart");
  const chartHelp = make("p", "Hover over the chart or focus it and use the arrow keys to inspect a strike. Payoff is on expiry; call and put open interest use the right scale.", "ledger-oh-chart-help");
  const candidates = make("div", undefined, "ledger-oh-grid");
  const unavailable = make("ul", undefined, "ledger-oh-list");
  unavailable.hidden = true;
  unavailable.setAttribute("aria-label", "Options health data gaps");
  const disclaimer = make(
    "p",
    "Research only, not financial advice. Modeled spread estimates exclude brokerage, taxes, slippage and margin requirements.",
    "ledger-oh-disclaimer"
  );
  section.append(
    summary,
    factorsHeading,
    factors,
    levelsHeading,
    levels,
    technicalHeading,
    technical,
    candidatesHeading,
    candidateFilterNote,
    chartControls,
    chartStatus,
    chartWrap,
    chartHelp,
    candidates,
    unavailable,
    disclaimer
  );
  page.appendChild(section);

  let requestController = null;
  let requestRevision = 0;
  let lastSuccessfulLoad = 0;
  let currentReviewData = null;
  let chartInstanceSequence = 0;
  const reviewIsVisible = () => page.classList.contains("on") && document.visibilityState === "visible";

  const addFactor = factor => {
    const item = make("article", undefined, "ledger-oh-factor");
    const head = make("div", undefined, "ledger-oh-factor-head");
    head.append(
      make("strong", factor.name),
      make("strong", factor.score == null ? "Not scored" : `${factor.score} / ${factor.max}`)
    );
    item.appendChild(head);
    if (factor.max > 0 && factor.score != null) {
      const track = make("div", undefined, "ledger-oh-track");
      const width = Math.min(50, Math.abs(Number(factor.score) / Number(factor.max)) * 50);
      const fill = document.createElement("i");
      fill.style.left = (factor.score < 0 ? 50 - width : 50) + "%";
      fill.style.width = width + "%";
      fill.style.background = factor.score < 0 ? "#fb7185" : "#34d399";
      track.append(fill, document.createElement("b"));
      item.appendChild(track);
    }
    item.appendChild(make("p", factor.note || ""));
    factors.appendChild(item);
  };

  const drawStrategyChart = (strategy, data, targets = {}) => {
    const targetWrap = targets.chartWrap || chartWrap;
    const targetStatus = targets.chartStatus || chartStatus;
    targetWrap.replaceChildren();
    const curve = Array.isArray(strategy?.payoff_curve)
      ? strategy.payoff_curve.filter(point => Number.isFinite(Number(point.price)) && Number.isFinite(Number(point.profit)))
      : [];
    const oiRows = Array.isArray(data.chart?.strikes)
      ? data.chart.strikes.filter(row => Number.isFinite(Number(row.strike)))
      : [];
    if (curve.length < 2 || !oiRows.length) {
      targetStatus.textContent = "Payoff chart unavailable: the option-chain chart data was not returned.";
      return;
    }

    const width = 900;
    const height = 370;
    const margin = { top: 28, right: 68, bottom: 42, left: 76 };
    const plotWidth = width - margin.left - margin.right;
    const plotHeight = height - margin.top - margin.bottom;
    const minPrice = Number(curve[0].price);
    const maxPrice = Number(curve[curve.length - 1].price);
    const profits = curve.map(point => Number(point.profit));
    const minProfit = Math.min(0, ...profits);
    const maxProfit = Math.max(0, ...profits);
    const profitRange = maxProfit - minProfit || 1;
    const profitPadding = profitRange * 0.1;
    const lowProfit = minProfit - profitPadding;
    const highProfit = maxProfit + profitPadding;
    const maxOi = Math.max(1, ...oiRows.map(row => Math.max(Number(row.call_oi) || 0, Number(row.put_oi) || 0)));
    const maxBarHeight = plotHeight * 0.72;
    const x = price => margin.left + ((price - minPrice) / (maxPrice - minPrice || 1)) * plotWidth;
    const y = profit => margin.top + ((highProfit - profit) / (highProfit - lowProfit)) * plotHeight;
    const svgElement = (tag, attributes = {}) => {
      const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
      Object.entries(attributes).forEach(([name, value]) => node.setAttribute(name, String(value)));
      return node;
    };
    const svg = svgElement("svg", {
      class: "ledger-oh-chart",
      viewBox: `0 0 ${width} ${height}`,
      role: "img",
      tabindex: "0",
      "aria-label": `Expiry payoff for ${strategy.legs}. Call and put open interest by strike. Use arrow keys to inspect chart points.`
    });
    const defs = svgElement("defs");
    const clipId = `ledger-oh-plot-clip-${++chartInstanceSequence}`;
    const clip = svgElement("clipPath", { id: clipId });
    clip.appendChild(svgElement("rect", {
      x: margin.left,
      y: margin.top,
      width: plotWidth,
      height: plotHeight
    }));
    defs.appendChild(clip);
    svg.appendChild(defs);

    const grid = svgElement("g", { "aria-hidden": "true" });
    for (let index = 0; index <= 4; index += 1) {
      const value = highProfit - (highProfit - lowProfit) * index / 4;
      const lineY = y(value);
      grid.appendChild(svgElement("line", {
        x1: margin.left,
        x2: width - margin.right,
        y1: lineY,
        y2: lineY,
        stroke: "#263346",
        "stroke-width": 1
      }));
      const label = svgElement("text", {
        x: margin.left - 10,
        y: lineY + 4,
        fill: "#aab6c8",
        "font-size": 11,
        "text-anchor": "end"
      });
      label.textContent = formatNumber(value, 0);
      grid.appendChild(label);
    }
    const xTickCount = 5;
    for (let index = 0; index <= xTickCount; index += 1) {
      const price = minPrice + (maxPrice - minPrice) * index / xTickCount;
      const tickX = x(price);
      grid.appendChild(svgElement("line", {
        x1: tickX,
        x2: tickX,
        y1: margin.top,
        y2: height - margin.bottom,
        stroke: "#202b3b",
        "stroke-width": 1
      }));
      const label = svgElement("text", {
        x: tickX,
        y: height - 14,
        fill: "#aab6c8",
        "font-size": 10,
        "text-anchor": "middle"
      });
      label.textContent = formatNumber(price, 0);
      grid.appendChild(label);
    }
    svg.appendChild(grid);

    const plot = svgElement("g", { "clip-path": `url(#${clipId})` });
    const zeroY = y(0);
    plot.appendChild(svgElement("line", {
      x1: margin.left,
      x2: width - margin.right,
      y1: zeroY,
      y2: zeroY,
      stroke: "#94a3b8",
      "stroke-width": 1.5
    }));
    const barWidth = Math.max(2, Math.min(12, plotWidth / Math.max(oiRows.length, 1) * 0.65));
    oiRows.forEach(row => {
      const strike = Number(row.strike);
      if (strike < minPrice || strike > maxPrice) return;
      const tickX = x(strike);
      const callHeight = Math.min(maxBarHeight, (Number(row.call_oi) || 0) / maxOi * maxBarHeight);
      const putHeight = Math.min(maxBarHeight, (Number(row.put_oi) || 0) / maxOi * maxBarHeight);
      plot.append(
        svgElement("rect", {
          x: tickX - barWidth,
          y: zeroY - callHeight,
          width: barWidth - 1,
          height: callHeight,
          fill: "#f87171",
          opacity: 0.62
        }),
        svgElement("rect", {
          x: tickX + 1,
          y: zeroY - putHeight,
          width: barWidth - 1,
          height: putHeight,
          fill: "#4ade80",
          opacity: 0.62
        })
      );
    });
    const payoffPath = curve.map((point, index) => (
      `${index ? "L" : "M"}${x(Number(point.price)).toFixed(2)} ${y(Number(point.profit)).toFixed(2)}`
    )).join(" ");
    plot.appendChild(svgElement("path", {
      d: payoffPath,
      fill: "none",
      stroke: "#60a5fa",
      "stroke-width": 3,
      "stroke-linejoin": "round",
      "stroke-linecap": "round"
    }));
    const spot = Number(data.chart?.spot);
    if (Number.isFinite(spot) && spot >= minPrice && spot <= maxPrice) {
      plot.appendChild(svgElement("line", {
        x1: x(spot),
        x2: x(spot),
        y1: margin.top,
        y2: height - margin.bottom,
        stroke: "#fbbf24",
        "stroke-dasharray": "4 4",
        "stroke-width": 1.5
      }));
    }
    svg.appendChild(plot);

    const legend = svgElement("g", { "aria-hidden": "true" });
    [
      ["#60a5fa", "Expiry payoff"],
      ["#f87171", "Call OI"],
      ["#4ade80", "Put OI"]
    ].forEach(([color, label], index) => {
      const startX = margin.left + index * 150;
      legend.append(
        svgElement("line", { x1: startX, x2: startX + 18, y1: 14, y2: 14, stroke: color, "stroke-width": 3 }),
        (() => {
          const text = svgElement("text", { x: startX + 24, y: 18, fill: "#aab6c8", "font-size": 11 });
          text.textContent = label;
          return text;
        })()
      );
    });
    const oiScaleLabel = svgElement("text", {
      x: width - 8,
      y: margin.top + 10,
      fill: "#aab6c8",
      "font-size": 10,
      "text-anchor": "end"
    });
    oiScaleLabel.textContent = `OI ${formatNumber(maxOi, 0)}`;
    legend.appendChild(oiScaleLabel);
    svg.appendChild(legend);

    const crosshair = svgElement("line", {
      y1: margin.top,
      y2: height - margin.bottom,
      stroke: "#e2e8f0",
      "stroke-dasharray": "3 3",
      "stroke-width": 1,
      visibility: "hidden",
      "pointer-events": "none"
    });
    svg.appendChild(crosshair);
    const interaction = svgElement("rect", {
      x: margin.left,
      y: margin.top,
      width: plotWidth,
      height: plotHeight,
      fill: "transparent",
      "pointer-events": "all"
    });
    svg.appendChild(interaction);
    const inspect = index => {
      const point = curve[index];
      if (!point) return;
      const price = Number(point.price);
      const matchingOi = oiRows.reduce((closest, row) => (
        Math.abs(Number(row.strike) - price) < Math.abs(Number(closest.strike) - price) ? row : closest
      ), oiRows[0]);
      crosshair.setAttribute("x1", x(price));
      crosshair.setAttribute("x2", x(price));
      crosshair.setAttribute("visibility", "visible");
      targetStatus.textContent = `Underlying ₹${formatNumber(price, 2)} · expiry payoff ₹${formatNumber(point.profit, 0)} per strategy · nearest OI strike ₹${formatNumber(matchingOi.strike, 0)} (calls ${formatNumber(matchingOi.call_oi, 0)} · puts ${formatNumber(matchingOi.put_oi, 0)})`;
    };
    interaction.addEventListener("pointermove", event => {
      const bounds = svg.getBoundingClientRect();
      const localX = (event.clientX - bounds.left) / bounds.width * width;
      const price = minPrice + ((localX - margin.left) / plotWidth) * (maxPrice - minPrice);
      const nearest = curve.reduce((bestIndex, point, index) => (
        Math.abs(Number(point.price) - price) < Math.abs(Number(curve[bestIndex].price) - price) ? index : bestIndex
      ), 0);
      inspect(nearest);
    });
    interaction.addEventListener("pointerleave", () => {
      crosshair.setAttribute("visibility", "hidden");
      targetStatus.textContent = "Hover or use arrow keys to inspect the expiry payoff and nearest open interest.";
    });
    svg.addEventListener("keydown", event => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const activeIndex = Number(svg.dataset.activeIndex || 0);
      const nextIndex = event.key === "Home"
        ? 0
        : event.key === "End"
          ? curve.length - 1
          : Math.max(0, Math.min(curve.length - 1, activeIndex + (event.key === "ArrowRight" ? 1 : -1)));
      svg.dataset.activeIndex = String(nextIndex);
      inspect(nextIndex);
    });
    targetWrap.appendChild(svg);
    targetStatus.textContent = `Selected: ${strategy.legs} · payoff at expiry · spot ₹${formatNumber(spot, 2)}`;
  };

  window.ledgerOptionsHealthChart = {
    create(data) {
      const wrapper = make("section", undefined, "ledger-options-health");
      wrapper.setAttribute("aria-label", "Butterfly strategy payoff and open-interest review");
      wrapper.append(
        make("h3", "Expiry payoff and open interest"),
        make("p", "Interactive modeled payoff for the selected Upstox expiry. Hover or use arrow keys to inspect values.")
      );
      const controls = make("div", undefined, "ledger-oh-chart-controls");
      const label = make("label", "Strategy payoff chart");
      const select = document.createElement("select");
      select.setAttribute("aria-label", "Butterfly strategy for payoff chart");
      label.appendChild(select);
      controls.appendChild(label);
      const status = make("p", "Select a strategy to explore its expiry payoff.", "ledger-oh-chart-status");
      status.setAttribute("role", "status");
      status.setAttribute("aria-live", "polite");
      const chart = make("div", undefined, "ledger-oh-chart-wrap");
      chart.setAttribute("aria-label", "Interactive expiry payoff and open-interest chart");
      const results = Array.isArray(data?.results) ? data.results : [];
      results.forEach((result, index) => {
        const option = document.createElement("option");
        option.value = String(index);
        option.textContent = `${({ call_fly: "Call butterfly", put_fly: "Put butterfly", iron_fly: "Iron butterfly" })[result.structure] || result.structure} · body ${formatNumber(result.body, 0)} · width ${formatNumber(result.width, 0)}`;
        select.appendChild(option);
      });
      select.disabled = !results.length;
      select.addEventListener("change", () => {
        const selected = results[Number(select.value)];
        if (selected) drawStrategyChart(selected, data, { chartWrap: chart, chartStatus: status });
      });
      wrapper.append(controls, status, chart);
      if (results.length) {
        select.value = "0";
        drawStrategyChart(results[0], data, { chartWrap: chart, chartStatus: status });
      } else {
        status.textContent = "No butterfly scenario passed the saved risk filters for this expiry.";
      }
      return wrapper;
    }
  };

  const render = data => {
    summary.replaceChildren();
    factors.replaceChildren();
    levels.replaceChildren();
    technical.replaceChildren();
    candidates.replaceChildren();
    unavailable.replaceChildren();
    const meta = data.meta || {};
    const health = data.health || {};
    const score = health.score == null ? "N/A" : `${health.score} / 100`;
    summary.append(
      card("Market regime", health.label || "Unavailable", `Score ${score} · ${health.coverage ?? 0}% data coverage · factor agreement ${health.confidence ?? 0}%`),
      card("Spot and expiry", "₹" + formatNumber(meta.spot, 2), `${meta.expiry || "Expiry unavailable"} · ${meta.dte ?? "N/A"} DTE · lot ${meta.lot_size ?? "N/A"}`),
      card("Put/call ratio", formatNumber(meta.pcr, 2), `Fetched ${meta.updated || "time unavailable"} · ${meta.source || "provider unavailable"}`),
      card("India VIX", data.volatility ? formatNumber(data.volatility.level) : "N/A", data.volatility ? `${data.volatility.chg5}% over 5 sessions · ${data.volatility.percentile}th percentile` : "Not scored")
    );
    (health.factors || []).forEach(addFactor);

    const expiryLevels = data.levels;
    if (expiryLevels) {
      levels.append(
        card("Expected move", "±₹" + formatNumber(expiryLevels.expected_move, 0), `1 SD range ₹${formatNumber(expiryLevels.range_1sd?.[0], 0)}–₹${formatNumber(expiryLevels.range_1sd?.[1], 0)}`),
        card("OI support / resistance", `₹${formatNumber(expiryLevels.support, 0)} / ₹${formatNumber(expiryLevels.resistance, 0)}`, `Max pain ₹${formatNumber(data.oi?.max_pain, 0)} · ATM straddle ₹${formatNumber(data.oi?.atm_straddle, 1)}`),
        card("Expiry below support", formatPercent(expiryLevels.prob_below_support), "Model-based probability"),
        card("Expiry inside OI range", formatPercent(expiryLevels.prob_in_range), "Model-based probability"),
        card("Expiry above resistance", formatPercent(expiryLevels.prob_above_resistance), "Model-based probability")
      );
    } else {
      levels.appendChild(card("Expiry odds", "Not scored", "Implied volatility or OI levels are unavailable."));
    }

    const indicators = data.technicals || {};
    const technicalDetails = document.createElement("details");
    technicalDetails.className = "ledger-oh-details";
    const technicalSummary = make("summary", "Show technical indicator detail");
    const table = make("table", undefined, "ledger-oh-table");
    const tableHead = document.createElement("thead");
    const headerRow = document.createElement("tr");
    ["Indicator", "Value"].forEach(label => headerRow.appendChild(make("th", label)));
    tableHead.appendChild(headerRow);
    const tableBody = document.createElement("tbody");
    [
      ["Nifty close", "last"],
      ["20-day average", "dma20"],
      ["50-day average", "dma50"],
      ["200-day average", "dma200"],
      ["RSI (14)", "rsi"],
      ["MACD histogram", "macd_hist"],
      ["5-session return", "ret5"],
      ["20-session return", "ret20"],
      ["20-session high / low", "high20", "low20"],
      ["52-week high / low", "high52", "low52"]
    ].forEach(([label, key, pairedKey]) => {
      const row = document.createElement("tr");
      const value = indicators[key] == null
        ? "N/A"
        : pairedKey
          ? `${formatNumber(indicators[key])} / ${formatNumber(indicators[pairedKey])}`
          : `${formatNumber(indicators[key])}${key.startsWith("ret") ? "%" : ""}`;
      row.append(make("td", label), make("td", value));
      tableBody.appendChild(row);
    });
    table.append(tableHead, tableBody);
    technicalDetails.append(technicalSummary, table);
    technical.appendChild(technicalDetails);
    const oiDetails = document.createElement("details");
    oiDetails.className = "ledger-oh-details";
    oiDetails.appendChild(make("summary", "Show open-interest walls"));
    const oi = data.oi || {};
    const walls = document.createElement("table");
    walls.className = "ledger-oh-table";
    const wallBody = document.createElement("tbody");
    [["Call OI walls", oi.call_walls], ["Put OI walls", oi.put_walls]].forEach(([label, entries]) => {
      (entries || []).forEach((entry, index) => {
        const row = document.createElement("tr");
        row.append(make("td", index === 0 ? label : ""), make("td", `₹${formatNumber(entry.strike, 0)} · OI ${formatNumber(entry.oi, 0)}`));
        wallBody.appendChild(row);
      });
    });
    walls.appendChild(wallBody);
    oiDetails.appendChild(walls);
    technical.appendChild(oiDetails);

    const candidateList = Array.isArray(data.results) ? data.results : [];
    const filters = data.filters || {};
    chartStrategySelect.replaceChildren();
    candidateFilterNote.textContent = `Scenario filters: minimum open interest ${formatNumber(filters.minimum_open_interest, 0)} · maximum modeled loss ₹${formatNumber(filters.maximum_loss, 0)} · minimum reward:risk ${formatNumber(filters.minimum_reward_risk_debit, 1)} for debit / ${formatNumber(filters.minimum_reward_risk_credit, 1)} for credit.`;
    chartStrategySelect.disabled = !candidateList.length;
    candidateList.forEach((result, index) => {
      const option = document.createElement("option");
      option.value = String(index);
      option.textContent = `${({ call_fly: "Call butterfly", put_fly: "Put butterfly", iron_fly: "Iron butterfly" })[result.structure] || result.structure} · body ${formatNumber(result.body, 0)} · width ${formatNumber(result.width, 0)} · score ${formatNumber(result.score)}`;
      chartStrategySelect.appendChild(option);
    });
    if (candidateList.length) {
      chartStrategySelect.value = "0";
      drawStrategyChart(candidateList[0], data);
    } else {
      chartWrap.replaceChildren();
      chartStatus.textContent = "No screened strategy is available to chart.";
    }
    if (!candidateList.length) {
      candidates.appendChild(card("No candidate passed the filters", "No result", "This is not a trade recommendation. Check the data coverage and risk filters."));
    }
    candidateList.forEach(result => {
      const candidate = make("article", undefined, "ledger-oh-card");
      candidate.append(
        make("h4", ({ call_fly: "Call butterfly", put_fly: "Put butterfly", iron_fly: "Iron butterfly" })[result.structure] || result.structure),
        make("strong", result.legs),
        make("p", `Max profit ₹${formatNumber(result.max_profit, 0)} · Max loss ₹${formatNumber(result.max_loss, 0)}`),
        make("p", `Reward:risk ${formatNumber(result.rr)} · Modeled win probability ${formatPercent(result.pop)}`),
        make("p", `Net ${Number(result.net_per_lot) < 0 ? "credit" : "debit"} ₹${formatNumber(Math.abs(Number(result.net_per_lot)), 0)} · Breakevens ${result.breakevens || "N/A"}`),
        make("p", result.exit_rule || "")
      );
      candidates.appendChild(candidate);
    });

    (data.unavailable || []).forEach(message => unavailable.appendChild(make("li", message)));
    unavailable.hidden = !unavailable.childNodes.length;
    status.textContent = `Updated ${meta.updated || "time unavailable"} · ${data.selected_regime || "AUTO"} scenario`;
  };

  chartStrategySelect.addEventListener("change", () => {
    const selected = currentReviewData?.results?.[Number(chartStrategySelect.value)];
    if (selected) drawStrategyChart(selected, currentReviewData);
  });

  const load = async (forceRefresh = false) => {
    if (!apiEndpoint) {
      status.textContent = "Local broker bridge is not configured; Upstox options health is unavailable.";
      return;
    }
    requestController?.abort();
    requestController = new AbortController();
    const revision = ++requestRevision;
    const query = new URLSearchParams({
      regime: regimeSelect.value,
      refresh: forceRefresh ? "true" : "false"
    });
    status.textContent = "Loading Nifty 50 option chain and market health…";
    refreshButton.disabled = true;
    try {
      const response = await fetch(`${apiEndpoint}/api/upstox/options-health?${query}`, {
        headers: { Accept: "application/json" },
        signal: requestController.signal
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.detail || `Market health service returned HTTP ${response.status}`);
      if (revision !== requestRevision) return;
      currentReviewData = payload;
      render(payload);
      lastSuccessfulLoad = Date.now();
    } catch (error) {
      if (error.name === "AbortError" || revision !== requestRevision) return;
      status.textContent = `Options health review unavailable: ${error.message || String(error)}`;
      summary.replaceChildren();
      factors.replaceChildren();
      levels.replaceChildren();
      technical.replaceChildren();
      candidates.replaceChildren();
    } finally {
      if (revision === requestRevision) refreshButton.disabled = false;
    }
  };

  refreshButton.addEventListener("click", () => load(true));
  regimeSelect.addEventListener("change", () => load(false));
  const observer = new MutationObserver(() => {
    if (reviewIsVisible() && !lastSuccessfulLoad) load(false);
  });
  observer.observe(page, { attributes: true, attributeFilter: ["class"] });
  document.addEventListener("visibilitychange", () => {
    if (reviewIsVisible() && Date.now() - lastSuccessfulLoad >= 5 * 60 * 1000) load(false);
  });
  window.setInterval(() => {
    if (reviewIsVisible() && Date.now() - lastSuccessfulLoad >= 5 * 60 * 1000) load(false);
  }, 30 * 1000);
  if (reviewIsVisible()) load(false);
})();
