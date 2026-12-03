window.ledgerPortfolioOverview = {
  build({ portfolio = [], mutualFunds = [], etfs = [], localPortfolio = [] }) {
    const list = value => Array.isArray(value) ? value : [];
    const positions = [
      ...list(portfolio).map(item => {
        const quantity = Number(item.quantity) || 0;
        const price = Number(item.livePrice) || 0;
        const averageCost = Number(item.avgCost) || 0;
        const storedValue = Number(item.marketValue) || 0;
        const marketValue = storedValue > 0 ? storedValue : price > 0 && quantity > 0 ? price * quantity : null;
        const invested = Number(item.invested) || quantity * averageCost;
        return {
          account: item.exchange || "Google Sheets",
          symbol: String(item.symbol || item.name || "Investment"),
          name: String(item.name || item.symbol || "Investment"),
          asset_type: String(item.assetType || "stock"),
          quantity,
          average_cost: averageCost,
          invested_amount: invested,
          price: price > 0 ? price : null,
          market_value: marketValue,
          unrealized_pnl: marketValue == null ? null : Number(item.pnl) || marketValue - invested,
          realized_pnl: 0,
          dividends: 0,
          day_change: null,
          sector: String(item.category || item.sector || item.assetType || "Unclassified"),
          price_date: "",
          price_status: marketValue == null ? "cost_basis_estimate" : "snapshot_undated",
          valuation_status: marketValue == null ? "unavailable" : "sheet_snapshot",
          valuation_error: "",
          source: "Google Sheets"
        };
      }),
      ...list(mutualFunds).map(item => {
        const quantity = Number(item.units) || 0;
        const averageCost = Number(item.avgCost) || 0;
        const invested = Number(item.invested) || quantity * averageCost;
        const unavailable = item.valuationStatus === "unavailable";
        const marketValue = unavailable ? null : Number(item.marketValue) || 0;
        return {
          account: item.folio ? "Zerodha folio " + String(item.folio) : "Google Sheets",
          symbol: String(item.name || item.symbol || item.schemeCode || "Mutual fund"),
          name: String(item.name || "Mutual fund"),
          asset_type: "mutual_fund",
          quantity,
          average_cost: averageCost,
          invested_amount: invested,
          price: unavailable ? null : Number(item.livePrice) || null,
          market_value: marketValue,
          unrealized_pnl: unavailable ? null : Number(item.pnl) || marketValue - invested,
          realized_pnl: 0,
          dividends: 0,
          day_change: null,
          sector: String(item.category || "Mutual funds"),
          price_date: String(item.valuationDate || ""),
          price_status: unavailable ? "unavailable" : item.valuationDate ? "cached_close" : "snapshot_undated",
          valuation_status: String(item.valuationStatus || "unverified"),
          valuation_error: String(item.valuationError || ""),
          source: "Google Sheets MFPortfolio"
        };
      }),
      ...list(etfs).map(item => {
        const quantity = Number(item.quantity) || 0;
        const price = Number(item.livePrice) || 0;
        const averageCost = Number(item.avgCost) || 0;
        const storedValue = Number(item.marketValue) || 0;
        const marketValue = storedValue > 0 ? storedValue : price > 0 && quantity > 0 ? price * quantity : null;
        const invested = Number(item.invested) || quantity * averageCost;
        return {
          account: item.exchange || "Google Sheets",
          symbol: String(item.symbol || item.name || "ETF"),
          name: String(item.name || item.symbol || "ETF"),
          asset_type: "etf",
          quantity,
          average_cost: averageCost,
          invested_amount: invested,
          price: price > 0 ? price : null,
          market_value: marketValue,
          unrealized_pnl: marketValue == null ? null : Number(item.pnl) || marketValue - invested,
          realized_pnl: 0,
          dividends: 0,
          day_change: null,
          sector: String(item.category || "ETFs"),
          price_date: "",
          price_status: marketValue == null ? "cost_basis_estimate" : "snapshot_undated",
          valuation_status: marketValue == null ? "unavailable" : "sheet_snapshot",
          valuation_error: "",
          source: "Google Sheets ETFPortfolio"
        };
      })
    ];
    const normalizeType = value => {
      const type = String(value || "").toLowerCase();
      if (["stock", "stocks", "equity", "cnc"].includes(type)) return "stocks";
      if (["mutual_fund", "mutual fund", "mf"].includes(type)) return "mutual_fund";
      if (type === "etf") return "etf";
      return type || "other";
    };
    const keyedPositions = new Map();
    [...positions, ...list(localPortfolio).map(item => ({
      ...item,
      asset_type: String(item.asset_type || "other"),
      name: String(item.name || item.symbol || "Investment"),
      symbol: String(item.symbol || item.name || "Investment"),
      source: "Local portfolio"
    }))].forEach(item => {
      const type = normalizeType(item.asset_type);
      const identity = type === "mutual_fund" ? item.name || item.symbol : item.symbol || item.name;
      const key = type + "|" + String(identity || "investment").trim().toUpperCase();
      const existing = keyedPositions.get(key);
      const priority = item.source === "Local portfolio" && type === "stocks"
        ? 4
        : item.source?.startsWith("Google Sheets MF") && type === "mutual_fund"
          ? 4
          : item.source?.startsWith("Google Sheets ETF") && type === "etf"
            ? 4
            : item.source === "Google Sheets" && type === "stocks"
              ? 3
              : item.source === "Local portfolio"
                ? 2
                : 1;
      if (!existing || priority > existing.priority) keyedPositions.set(key, { item, priority });
    });
    const combinedPositions = Array.from(keyedPositions.values(), entry => entry.item);
    const total = field => combinedPositions.reduce((sum, item) => sum + Number(item[field] || 0), 0);
    const group = field => {
      const grouped = new Map();
      combinedPositions.forEach(item => {
        let label = String(item[field] || "Unclassified");
        if (field === "asset_type") {
          const type = label.toLowerCase();
          if (["stock", "stocks", "equity", "cnc"].includes(type)) label = "Stocks";
          else if (["mutual_fund", "mutual fund", "mf"].includes(type)) label = "Mutual funds";
          else if (type === "etf") label = "ETFs";
        }
        grouped.set(label, (grouped.get(label) || 0) + Number(item.market_value || 0));
      });
      return Array.from(grouped, ([label, value]) => ({ label, value }))
        .sort((left, right) => right.value - left.value);
    };
    const valued = combinedPositions.filter(item => item.market_value != null);
    const ranked = valued.slice().sort((left, right) => Number(right.market_value || 0) - Number(left.market_value || 0));
    const currentValue = total("market_value");
    return {
      positions: combinedPositions,
      position_count: combinedPositions.length,
      current_value: currentValue,
      unvalued_count: combinedPositions.length - valued.length,
      invested_amount: total("invested_amount"),
      unrealized_pnl: total("unrealized_pnl"),
      realized_pnl: 0,
      dividends: 0,
      day_change: null,
      xirr: null,
      cagr: null,
      top_10_concentration_pct: currentValue > 0
        ? ranked.slice(0, 10).reduce((sum, item) => sum + Number(item.market_value || 0), 0) / currentValue * 100
        : 0,
      allocation: { asset_type: group("asset_type"), sector: group("sector"), top_10: ranked.slice(0, 10) },
      data_quality: {}
    };
  },
  table(result, element, money) {
    const section = element("section", undefined, "margin:14px 0;padding:14px;border:1px solid #263346;border-radius:10px;background:#0f1725");
    section.appendChild(element("h2", "All portfolio investments", "font-size:15px;margin:0 0 5px;color:#e2e8f0"));
    section.appendChild(element("p", "Stocks and other local portfolio assets, plus Sheet-backed mutual funds and ETFs. Missing or unavailable prices are not treated as current values.", "color:#aab6c8;margin:0 0 10px;font-size:12px"));
    const wrap = element("div", undefined, "overflow:auto;max-height:620px");
    const table = document.createElement("table");
    table.style.cssText = "border-collapse:collapse;width:100%;min-width:1220px";
    const headers = ["Type", "Investment", "Category", "Units", "Average cost", "Price / NAV", "Valuation date", "Invested", "Current value", "Unrealized P&L", "Return", "Valuation status", "Source"];
    const head = document.createElement("thead");
    const headerRow = document.createElement("tr");
    headers.forEach(label => headerRow.appendChild(element("th", label, "position:sticky;top:0;z-index:1;padding:9px 8px;border-bottom:1px solid #344155;background:#111c2c;text-align:left;color:#aab6c8;font-size:10px;white-space:nowrap")));
    head.appendChild(headerRow);
    const body = document.createElement("tbody");
    const assetTypeLabels = { mutual_fund: "Mutual fund", etf: "ETF", stock: "Stock", stocks: "Stock", equity: "Stock", cnc: "Stock" };
    const valuationLabels = {
      zerodha: "Zerodha NAV", live: "NAV available", estimated: "NAV estimate",
      "manual-units": "Manual units + NAV", unavailable: "Value unavailable",
      sheet_snapshot: "Sheet snapshot", unverified: "Unverified"
    };
    (result.positions || []).forEach(position => {
      const invested = Number(position.invested_amount) || 0;
      const pnl = position.unrealized_pnl == null ? null : Number(position.unrealized_pnl) || 0;
      const returnPct = invested > 0 && pnl != null ? pnl / invested * 100 : null;
      const row = document.createElement("tr");
      const values = [
        assetTypeLabels[String(position.asset_type || "").toLowerCase()] || String(position.asset_type || "Other"),
        position.name || position.symbol || "Investment",
        position.sector || "Unclassified",
        Number(position.quantity || 0).toLocaleString("en-IN", { maximumFractionDigits: 4 }),
        money(position.average_cost),
        money(position.price),
        position.price_date || "Date unavailable",
        money(invested),
        money(position.market_value),
        money(pnl),
        returnPct == null ? "N/A" : (returnPct >= 0 ? "+" : "") + returnPct.toFixed(2) + "%",
        (valuationLabels[position.valuation_status] || String(position.valuation_status || "Unverified")) +
          (position.valuation_error ? " · " + String(position.valuation_error).slice(0, 120) : ""),
        position.source || "Local portfolio"
      ];
      values.forEach((value, index) => {
        const cell = element("td", String(value == null ? "—" : value), "padding:9px 8px;border-bottom:1px solid #1e293b;color:#cbd5e1;font-size:11px;white-space:nowrap");
        if ((index === 9 || index === 10) && pnl != null) cell.style.color = pnl < 0 ? "#fda4af" : pnl > 0 ? "#6ee7b7" : "#cbd5e1";
        row.appendChild(cell);
      });
      body.appendChild(row);
    });
    if (!result.positions?.length) {
      const row = document.createElement("tr");
      const cell = element("td", "No portfolio holdings, mutual funds, or ETFs were returned from Google Sheets.", "padding:14px;color:#aab6c8");
      cell.colSpan = headers.length;
      row.appendChild(cell);
      body.appendChild(row);
    }
    table.append(head, body);
    wrap.appendChild(table);
    section.appendChild(wrap);
    return section;
  }
};
