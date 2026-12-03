"use strict";

window.ledgerPortfolioHealth = ({ positions, element, button, call }) => {
    const cacheKey = "ledger.itos.portfolioHealth.v10";
    let liveRefreshTimer = null;
    let liveRefreshInProgress = false;
    const isNseRegularSessionOpen = () => {
      const parts = new Intl.DateTimeFormat("en-US", {
        timeZone: "Asia/Kolkata",
        weekday: "short",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23"
      }).formatToParts(new Date());
      const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
      const minutes = Number(values.hour) * 60 + Number(values.minute);
      return !["Sat", "Sun"].includes(values.weekday) && minutes >= 555 && minutes < 930;
    };
    const formatMarketTime = value => {
      const timestamp = Date.parse(String(value || ""));
      return Number.isFinite(timestamp)
        ? new Intl.DateTimeFormat("en-IN", {
          timeZone: "Asia/Kolkata",
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
          hourCycle: "h23"
        }).format(timestamp) + " IST"
        : "time unavailable";
    };
    const hasUsableMarketData = position =>
      ["fresh", "last_traded"].includes(position?.market_data_status);
    const supportedTypes = {
      stock: "stock",
      stocks: "stock",
      cnc: "stock",
      equity: "stock",
      etf: "etf",
      mutual_fund: "mutual_fund",
      "mutual fund": "mutual_fund",
      mf: "mutual_fund"
    };
    const holdings = (Array.isArray(positions) ? positions : [])
      .map(position => {
        const assetType = supportedTypes[String(position.asset_type || "").trim().toLowerCase()];
        const quantity = Number(position.quantity);
        if (!assetType || !Number.isFinite(quantity) || quantity <= 0) return null;
        return {
          symbol: String(position.symbol || position.name || "Investment").trim(),
          name: String(position.name || position.symbol || "Investment").trim(),
          asset_type: assetType,
          quantity,
          average_cost: Number(position.average_cost) > 0 ? Number(position.average_cost) : 0,
          invested_amount: Number(position.invested_amount) > 0 ? Number(position.invested_amount) : 0,
          nav_price: assetType === "mutual_fund" && Number(position.price) > 0 ? Number(position.price) : null,
          nav_date: assetType === "mutual_fund" ? String(position.price_date || "") : ""
        };
      })
      .filter(Boolean);
    const signature = JSON.stringify(holdings.slice().sort((left, right) =>
      (left.asset_type + "|" + left.symbol).localeCompare(right.asset_type + "|" + right.symbol)
    ));
    const section = element("section", undefined, "margin:0 0 14px;padding:14px;border:1px solid #263346;border-radius:10px;background:#0f1725");
    section.setAttribute("aria-label", "Portfolio holdings health review");
    section.appendChild(element("h2", "Health Check", "font-size:20px;margin:0 0 5px;color:#e2e8f0"));
    section.appendChild(element(
      "p",
      "Evaluate how your portfolio measures up against your strategy and identify risks. Missing targets or data are shown as not scored, never estimated.",
      "color:#aab6c8;margin:0 0 10px;white-space:normal"
    ));
    const status = element("p", "Loading today's saved health review…", "color:#93c5fd;margin:8px 0;white-space:normal");
    const volatilityPreferenceKey = "ledger.itos.portfolioHealthVolatilityPreference.v1";
    let swingPreference = "1.5";
    try {
      const savedPreference = localStorage.getItem(volatilityPreferenceKey);
      if (["1.3", "1.4", "1.5", "1.6"].includes(savedPreference)) swingPreference = savedPreference;
    } catch (error) {
      status && (status.textContent = "Volatility preference could not be loaded: " + (error?.message || String(error)));
    }
    const swingPreferenceStatus = element(
      "p",
      "Saved in this browser; preference only, not a scored result.",
      "color:#94a3b8;margin:6px 0 0;font-size:10px;line-height:1.4"
    );
    let activeVolatilityTab = "Swing";
    const viewerPanel = element("div", undefined, "display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,300px),1fr));gap:16px;align-items:center;margin:14px 0;padding:14px;border:1px solid #263346;border-radius:10px;background:#090e18");
    viewerPanel.hidden = true;
    const radarPanel = element("div", undefined, "min-width:0");
    const volatilityPanel = element("section", undefined, "min-width:0;padding:12px;border:1px solid #263346;border-radius:9px;background:#101a29");
    volatilityPanel.setAttribute("aria-label", "Volatility settings");
    volatilityPanel.appendChild(element("h3", "Volatility", "font-size:16px;margin:0 0 5px;color:#e2e8f0"));
    volatilityPanel.appendChild(element(
      "p",
      "Set your preferred swing range; Trend and Drawdown remain unscored without historical portfolio and market data.",
      "color:#aab6c8;margin:0 0 10px;line-height:1.5"
    ));
    const volatilityTabs = element("div", undefined, "display:flex;gap:4px;border-bottom:1px solid #344155");
    volatilityTabs.setAttribute("role", "tablist");
    volatilityTabs.setAttribute("aria-label", "Volatility measure");
    const volatilityTabContent = element("div", undefined, "padding:12px 0 0;min-height:130px");
    const renderVolatilityTab = () => {
      volatilityTabs.replaceChildren();
      ["Swing", "Trend", "Drawdown"].forEach(tabName => {
        const tab = document.createElement("button");
        tab.type = "button";
        tab.setAttribute("role", "tab");
        tab.setAttribute("aria-selected", String(activeVolatilityTab === tabName));
        tab.textContent = tabName;
        tab.style.cssText = "border:0;border-bottom:2px solid " +
          (activeVolatilityTab === tabName ? "#67d5f5" : "transparent") +
          ";padding:7px 10px;background:transparent;color:" +
          (activeVolatilityTab === tabName ? "#e2e8f0" : "#94a3b8") +
          ";font:600 12px Inter,Arial,sans-serif;cursor:pointer";
        tab.addEventListener("click", () => {
          activeVolatilityTab = tabName;
          renderVolatilityTab();
        });
        volatilityTabs.appendChild(tab);
      });
      volatilityTabContent.replaceChildren();
      if (activeVolatilityTab === "Swing") {
        volatilityTabContent.appendChild(element(
          "p",
          "Allowed movement relative to the market (preference only; not scored without aligned historical returns).",
          "color:#cbd5e1;margin:0 0 10px;line-height:1.5"
        ));
        const swingControlLabel = element("label", "Allowed swing: " + swingPreference + "×", "display:grid;gap:8px;color:#e2e8f0;font:600 12px Inter,Arial,sans-serif");
        const swingControl = document.createElement("input");
        swingControl.type = "range";
        swingControl.min = "13";
        swingControl.max = "16";
        swingControl.step = "1";
        swingControl.value = String(Number(swingPreference) * 10);
        swingControl.setAttribute("aria-label", "Allowed portfolio swing relative to market");
        swingControl.style.accentColor = "#67d5f5";
        swingControl.addEventListener("input", () => {
          swingPreference = (Number(swingControl.value) / 10).toFixed(1);
          swingControlLabel.firstChild.textContent = "Allowed swing: " + swingPreference + "×";
          try {
            localStorage.setItem(volatilityPreferenceKey, swingPreference);
            swingPreferenceStatus.textContent = "Saved in this browser; not scored without aligned historical returns.";
            swingPreferenceStatus.style.color = "#86efac";
          } catch (error) {
            swingPreferenceStatus.textContent = "Swing preference could not be saved: " + (error?.message || String(error));
            swingPreferenceStatus.style.color = "#fca5a5";
          }
        });
        swingControlLabel.appendChild(swingControl);
        const scale = element("div", undefined, "display:flex;justify-content:space-between;color:#94a3b8;font-size:10px");
        ["1.3×", "1.4×", "1.5×", "1.6×"].forEach(value => scale.appendChild(element("span", value)));
        volatilityTabContent.append(swingControlLabel, scale, swingPreferenceStatus);
      } else {
        volatilityTabContent.appendChild(element(
          "p",
          activeVolatilityTab + " is not scored. Add aligned historical portfolio and benchmark data to assess this measure.",
          "color:#cbd5e1;margin:0;line-height:1.5"
        ));
      }
    };
    renderVolatilityTab();
    volatilityPanel.append(volatilityTabs, volatilityTabContent);
    viewerPanel.append(radarPanel, volatilityPanel);
    section.appendChild(viewerPanel);
    const results = element("div");
    const promptStorageKey = "ledger.itos.portfolioHealthPrompt.v1";
    const defaultPrompt = "Review each holding's health and downside risks. For each holding, explain whether the available evidence supports holding or selling, and identify what additional information is needed. Do not recommend a trade when the supplied data is insufficient.";
    const dialog = document.createElement("dialog");
    dialog.setAttribute("aria-labelledby", "portfolio-analyser-title");
    dialog.style.cssText = "width:min(560px,calc(100% - 24px));max-height:calc(100vh - 32px);overflow:auto;box-sizing:border-box;padding:16px;border:1px solid #344155;border-radius:10px;background:#0f1725;color:#e2e8f0;box-shadow:0 20px 60px rgba(0,0,0,.5)";
    const form = document.createElement("form");
    const dialogTitle = element("h2", "Portfolio Analyser", "font-size:18px;margin:0 0 6px;color:#e2e8f0");
    dialogTitle.id = "portfolio-analyser-title";
    form.append(dialogTitle, element(
      "p",
      "Enter what you want reviewed. The analysis uses fresh quotes or dated NAVs where available; missing or stale data remains insufficient.",
      "color:#aab6c8;margin:0 0 12px;line-height:1.5"
    ));
    const promptLabel = element("label", "Analysis prompt", "display:grid;gap:5px;margin:10px 0;color:#cbd5e1;font:600 11px Inter,Arial,sans-serif");
    const promptInput = document.createElement("textarea");
    promptInput.rows = 4;
    promptInput.maxLength = 2000;
    promptInput.required = true;
    promptInput.setAttribute("aria-label", "Analysis prompt for portfolio analyser");
    promptInput.placeholder = "Describe what you want the portfolio analysis to focus on.";
    promptInput.style.cssText = "width:100%;resize:vertical;box-sizing:border-box;border:1px solid #344155;border-radius:6px;padding:9px;background:#090e18;color:#e4e2dd;font:11px/1.5 Inter,Arial,sans-serif";
    try {
      promptInput.value = localStorage.getItem(promptStorageKey) || defaultPrompt;
    } catch (error) {
      promptInput.value = defaultPrompt;
      status.textContent = "Saved analysis prompt could not be loaded: " + (error?.message || String(error));
      status.style.color = "#fca5a5";
    }
    const saveAnalysisPrompt = value => {
      try {
        localStorage.setItem(promptStorageKey, value);
        status.textContent = "Analysis prompt saved in this browser.";
        status.style.color = "#86efac";
        return true;
      } catch (error) {
        status.textContent = "Analysis prompt could not be saved: " + (error?.message || String(error));
        status.style.color = "#fca5a5";
        return false;
      }
    };
    promptInput.addEventListener("input", () => {
      saveAnalysisPrompt(promptInput.value);
    });
    promptLabel.appendChild(promptInput);
    const dialogActions = element("div", undefined, "display:flex;justify-content:flex-end;gap:8px;margin-top:12px");
    const cancelButton = button("Cancel", () => dialog.close(), true);
    const analyseButton = document.createElement("button");
    analyseButton.type = "submit";
    analyseButton.textContent = "Analyze portfolio";
    analyseButton.style.cssText = "border:1px solid rgba(37,99,235,.6);border-radius:6px;padding:7px 10px;background:#163a75;color:#e4e2dd;font:600 11px Inter,Arial,sans-serif;cursor:pointer";
    dialogActions.append(cancelButton, analyseButton);
    form.append(promptLabel, dialogActions);
    dialog.appendChild(form);
    section.appendChild(dialog);
    const refresh = button("Refresh live health review", () => void runHealthReview(true));
    section.append(refresh, status, results);

    const responseText = response => Array.isArray(response.content)
      ? response.content.map(part => typeof part.text === "string" ? part.text : "").filter(Boolean).join("\\n")
      : JSON.stringify(response);
    const viewerJsonError = (code, message) => Object.assign(new Error(message), { code });
    const locateViewerJson = analysis => {
      const keyMatch = /"asOf"\s*:/i.exec(analysis);
      if (!keyMatch) {
        throw viewerJsonError("VIEWER_JSON_MISSING", "The AI response did not include the viewer JSON.");
      }
      const objectStart = analysis.lastIndexOf("{", keyMatch.index);
      if (objectStart < 0) {
        throw viewerJsonError("VIEWER_JSON_INVALID", "The AI response viewer JSON is malformed.");
      }
      let depth = 0;
      let inString = false;
      let escaped = false;
      let objectEnd = -1;
      for (let index = objectStart; index < analysis.length; index += 1) {
        const character = analysis[index];
        if (inString) {
          if (escaped) escaped = false;
          else if (character === "\\") escaped = true;
          else if (character === "\"") inString = false;
          continue;
        }
        if (character === "\"") inString = true;
        else if (character === "{") depth += 1;
        else if (character === "}") {
          depth -= 1;
          if (depth === 0) {
            objectEnd = index + 1;
            break;
          }
        }
      }
      if (objectEnd < 0) {
        throw viewerJsonError("VIEWER_JSON_INVALID", "The AI response viewer JSON is incomplete.");
      }
      let data;
      try {
        data = JSON.parse(analysis.slice(objectStart, objectEnd));
      } catch (error) {
        throw viewerJsonError("VIEWER_JSON_INVALID", "The AI response included invalid viewer JSON: " + (error?.message || String(error)));
      }
      if (!data || typeof data !== "object" || Array.isArray(data)) {
        throw viewerJsonError("VIEWER_JSON_INVALID", "The AI response viewer JSON must be an object.");
      }
      let replaceStart = objectStart;
      let replaceEnd = objectEnd;
      const fencePattern = /```(?:json)?\s*([\s\S]*?)```/gi;
      let fence;
      while ((fence = fencePattern.exec(analysis)) !== null) {
        const contentStart = fence.index + fence[0].indexOf(fence[1]);
        const contentEnd = contentStart + fence[1].length;
        if (contentStart <= objectStart && contentEnd >= objectEnd) {
          replaceStart = fence.index;
          replaceEnd = fence.index + fence[0].length;
          break;
        }
      }
      return { data, replaceStart, replaceEnd };
    };
    const extractHoldingAssessments = (analysis, positions) => {
      const viewerBlock = analysis.match(/```json\s*([\s\S]*?)\s*```/i);
      if (!viewerBlock) throw new Error("The AI response did not include the required viewer JSON.");
      const prose = analysis.slice(0, viewerBlock.index);
      const markers = [];
      const headingPattern = /^\s*(?:#{1,6}\s*)?(?:[-*]\s*)?(?:\d+[.)]\s*)?(?:\*\*)?Holding(?:\*\*)?:\s*(.+?)\s*(?:\*\*)?\s*$/gim;
      let match;
      while ((match = headingPattern.exec(prose)) !== null) {
        markers.push({
          symbol: match[1].trim().replace(/^\*+|\*+$/g, ""),
          index: match.index,
          contentStart: headingPattern.lastIndex
        });
      }
      if (markers.length !== positions.length) {
        const foundSymbols = new Set(markers.map(marker => marker.symbol.toLocaleUpperCase()));
        const missingSymbols = positions
          .map(position => String(position.symbol || "").trim())
          .filter(symbol => !foundSymbols.has(symbol.toLocaleUpperCase()));
        throw new Error(
          "The AI response must include one separate health check for every holding." +
          (missingSymbols.length ? " Missing: " + missingSymbols.join(", ") + "." : "")
        );
      }
      const assessments = markers.map((marker, index) => {
        const position = positions[index];
        const expectedSymbol = String(position.symbol || "").trim();
        const headingSymbol = marker.symbol.trim().toLocaleUpperCase();
        const expectedHeading = expectedSymbol.toLocaleUpperCase();
        const headingSuffix = marker.symbol.trim().slice(expectedSymbol.length);
        const hasExpectedSymbolPrefix = headingSymbol.startsWith(expectedHeading) &&
          /^(?:\s+[·|—–:-]|\s+\(|[·|—–:-])/.test(headingSuffix);
        if (headingSymbol !== expectedHeading && !hasExpectedSymbolPrefix) {
          throw new Error("The AI response holding checks are missing or out of order; expected " + expectedSymbol + ".");
        }
        const end = markers[index + 1]?.index ?? prose.length;
        const text = prose.slice(marker.contentStart, end).trim();
        const getField = label => {
          const field = text.match(new RegExp(
          "^\\s*(?:#{1,6}\\s*)?(?:[-*]\\s*)?(?:\\d+[.)]\\s*)?(?:\\*\\*)?" +
          label +
          "(?:\\*\\*)?:\\s*(.+)$",
          "im"
          ));
          return field?.[1]?.trim().replace(/^\*+|\*+$/g, "").trim();
        };
        if (!getField("Status") ||
            !getField("Assessment") ||
            !getField("Evidence") ||
            !getField("Missing")) {
          throw new Error("The AI response holding check for " + expectedSymbol + " is incomplete.");
        }
        if (!hasUsableMarketData(position) && !/^HOLD\b/i.test(getField("Status"))) {
          throw new Error("The AI response must mark " + expectedSymbol + " as HOLD because its market data is insufficient.");
        }
        return { symbol: expectedSymbol, text };
      });
      return {
        assessments,
        analysis: analysis.slice(0, markers[0].index) + analysis.slice(viewerBlock.index)
      };
    };
    const renderViewerHealth = viewerData => {
      viewerPanel.hidden = false;
      radarPanel.replaceChildren();
      radarPanel.appendChild(element("h3", "Portfolio Health", "font-size:16px;margin:0 0 4px;color:#e2e8f0"));
      radarPanel.appendChild(element(
        "p",
        "Scores are calculated as 10 minus the lost points from scored checks.",
        "color:#aab6c8;margin:0 0 6px;line-height:1.4"
      ));
      const svgNamespace = "http://www.w3.org/2000/svg";
      const svg = document.createElementNS(svgNamespace, "svg");
      svg.setAttribute("viewBox", "0 0 360 330");
      svg.setAttribute("role", "img");
      svg.setAttribute("aria-label", "Portfolio health radar showing each scored area from zero to ten; unscored areas are marked N/A.");
      svg.style.cssText = "display:block;width:100%;max-width:390px;height:auto;margin:0 auto";
      const center = { x: 180, y: 157 };
      const radius = 88;
      const areas = ["Diversification", "Volatility", "Fundamentals", "Dividends", "Progress"];
      const areaByName = new Map(viewerData.areas.map(area => [area.name, area]));
      const points = areas.map((name, index) => {
        const angle = (-90 + index * 72) * Math.PI / 180;
        const area = areaByName.get(name);
        const score = area && area.notScored !== true
          ? Math.max(0, Math.min(10, 10 - area.checks.reduce((sum, check) => sum + check.lost, 0)))
          : null;
        return {
          name,
          area,
          score,
          angle,
          x: center.x + Math.cos(angle) * radius,
          y: center.y + Math.sin(angle) * radius,
          labelX: center.x + Math.cos(angle) * (radius + 28),
          labelY: center.y + Math.sin(angle) * (radius + 28)
        };
      });
      const addSvg = (tagName, attributes, text) => {
        const node = document.createElementNS(svgNamespace, tagName);
        Object.entries(attributes).forEach(([name, value]) => node.setAttribute(name, String(value)));
        if (text !== undefined) node.textContent = text;
        svg.appendChild(node);
        return node;
      };
      [2, 4, 6, 8, 10].forEach(level => {
        const ringPoints = points.map(point => {
          const factor = level / 10;
          return (center.x + (point.x - center.x) * factor) + "," +
            (center.y + (point.y - center.y) * factor);
        }).join(" ");
        addSvg("polygon", {
          points: ringPoints,
          fill: "none",
          stroke: "#3b4655",
          "stroke-width": 1
        });
      });
      points.forEach(point => {
        addSvg("line", {
          x1: center.x,
          y1: center.y,
          x2: point.x,
          y2: point.y,
          stroke: "#3b4655",
          "stroke-width": 1
        });
      });
      const allScored = points.every(point => point.score !== null);
      if (allScored) {
        const scoredPoints = points.map(point => {
          const factor = point.score / 10;
          return (center.x + (point.x - center.x) * factor) + "," +
            (center.y + (point.y - center.y) * factor);
        }).join(" ");
        addSvg("polygon", {
          points: scoredPoints,
          fill: "rgba(102, 210, 115, .16)",
          stroke: "#88e14b",
          "stroke-width": 2
        });
      }
      points.forEach(point => {
        const color = point.score === null ? "#94a3b8" : point.score >= 7 ? "#88e14b" : point.score >= 4 ? "#fbbf24" : "#f87171";
        if (point.score !== null) {
          const factor = point.score / 10;
          addSvg("circle", {
            cx: center.x + (point.x - center.x) * factor,
            cy: center.y + (point.y - center.y) * factor,
            r: 4.5,
            fill: color
          });
        }
        const anchor = Math.abs(Math.cos(point.angle)) < 0.25
          ? "middle"
          : Math.cos(point.angle) > 0 ? "start" : "end";
        addSvg("text", {
          x: point.labelX,
          y: point.labelY - 5,
          fill: "#e2e8f0",
          "font-size": 10,
          "font-family": "Inter,Arial,sans-serif",
          "text-anchor": anchor
        }, point.name);
        addSvg("text", {
          x: point.labelX,
          y: point.labelY + 9,
          fill: color,
          "font-size": 10,
          "font-weight": 700,
          "font-family": "Inter,Arial,sans-serif",
          "text-anchor": anchor
        }, point.score === null ? "Not scored" : point.score.toFixed(1) + "/10");
      });
      radarPanel.appendChild(svg);
      radarPanel.appendChild(element(
        "p",
        "Portfolio-level snapshot. Expand a stock holding below for its detailed evidence and technical profile.",
        "color:#aab6c8;margin:6px 0 0;font-size:10px;line-height:1.4"
      ));
    };
    const summarizePortfolioAnalysis = prose => {
      const text = String(prose || "")
        .replace(/^\s*#{1,6}\s*/gm, "")
        .replace(/^\s*[-*]\s+/gm, "")
        .replace(/\s+/g, " ")
        .trim()
        .replace(/^(?:portfolio\s+)?summary\s*[:.-]?\s*/i, "");
      const sentences = text.match(/[^.!?]+[.!?]+|[^.!?]+$/g) || [];
      const summary = sentences.slice(0, 2).join(" ").trim();
      if (summary.length <= 360) return summary;
      const shortened = summary.slice(0, 357);
      return shortened.slice(0, shortened.lastIndexOf(" ")).trimEnd() + "…";
    };
    const summarizeHoldingAssessment = assessment => {
      const sentences = String(assessment || "").match(/[^.!?]+[.!?]+|[^.!?]+$/g) || [];
      const summary = (sentences[0] || "").trim();
      if (summary.length <= 240) return summary;
      const shortened = summary.slice(0, 237);
      return shortened.slice(0, shortened.lastIndexOf(" ")).trimEnd() + "…";
    };
    const summarizeTechnicalHealth = technicalHealth => {
      if (!technicalHealth || !["scored", "partial"].includes(technicalHealth.status)) {
        return "Technical profile unavailable";
      }
      const score = Number(technicalHealth.overall_score);
      const scoreText = Number.isFinite(score) ? score.toFixed(1) + "/10" : "score unavailable";
      const marketText = technicalHealth.market_state === "intraday_provisional"
        ? "provisional intraday"
        : "daily data through " + String(technicalHealth.as_of || "date unavailable");
      return (technicalHealth.status === "partial" ? "Partial · " : "") + scoreText + " · " + marketText;
    };
    const calculatePortfolioSwing = positions => {
      const summary = positions.reduce((result, position) => {
        const marketValue = Number(position.live_market_value);
        const hasDailyChange = position.day_change_pct !== null &&
          position.day_change_pct !== undefined &&
          position.day_change_pct !== "";
        const dailyChange = hasDailyChange ? Number(position.day_change_pct) : NaN;
        if (position.market_data_status !== "fresh" ||
            !Number.isFinite(marketValue) || marketValue <= 0 ||
            !Number.isFinite(dailyChange)) {
          result.excludedHoldings += 1;
          return result;
        }
        result.weightedAbsoluteMove += Math.abs(dailyChange) * marketValue;
        result.eligibleMarketValue += marketValue;
        result.includedHoldings += 1;
        return result;
      }, { weightedAbsoluteMove: 0, eligibleMarketValue: 0, includedHoldings: 0, excludedHoldings: 0 });
      return {
        daily_weighted_absolute_move_pct: summary.eligibleMarketValue > 0
          ? Number((summary.weightedAbsoluteMove / summary.eligibleMarketValue).toFixed(2))
          : null,
        included_holdings: summary.includedHoldings,
        excluded_holdings: summary.excludedHoldings
      };
    };
    const describeUnscoredArea = (name, positions, portfolioSwing) => {
      const valuedPositions = positions.filter(position =>
        Number.isFinite(Number(position.live_market_value)) && Number(position.live_market_value) > 0
      );
      const totalValue = valuedPositions.reduce(
        (sum, position) => sum + Number(position.live_market_value),
        0
      );
      const holdingWeights = totalValue > 0
        ? valuedPositions
          .slice()
          .sort((left, right) => Number(right.live_market_value) - Number(left.live_market_value))
          .map(position => String(position.symbol || position.name || "Holding") + " " +
            (Number(position.live_market_value) / totalValue * 100).toFixed(1) + "%")
          .join(", ")
        : "current holding weights unavailable";
      const stockCount = positions.filter(position =>
        ["stock", "etf"].includes(String(position.asset_type || "").toLowerCase())
      ).length;
      const dayMoves = positions
        .filter(position => ["fresh", "last_traded"].includes(position.market_data_status) &&
          position.day_change_pct !== null &&
          position.day_change_pct !== undefined &&
          position.day_change_pct !== "" &&
          Number.isFinite(Number(position.day_change_pct)))
        .map(position => String(position.symbol || position.name || "Holding") + " " +
          Number(position.day_change_pct).toFixed(2) + "% (" +
          String(position.market_data_timestamp || "date unavailable") + ")");
      const latestTradeDate = positions
        .filter(position => position.market_data_timestamp)
        .map(position => String(position.market_data_timestamp))
        .sort()
        .at(-1) || "date unavailable";
      if (name === "Diversification") {
        return "No explicit allocation or sector limits were provided. Observed holding weights: " +
          holdingWeights + ". Stock/fund sector overlap is unavailable.";
      }
      if (name === "Volatility") {
        return "Historical portfolio and benchmark returns are unavailable. Latest reported daily moves: " +
          (dayMoves.length ? dayMoves.join(", ") : "none") +
          ". Weighted daily move is " +
          (portfolioSwing.daily_weighted_absolute_move_pct === null
            ? "unavailable"
            : portfolioSwing.daily_weighted_absolute_move_pct + "%") +
          "; " + portfolioSwing.included_holdings + " holdings included and " +
          portfolioSwing.excluded_holdings + " excluded. This is not a historical volatility measure.";
      }
      if (name === "Fundamentals") {
        const evidenceCount = positions.filter(position =>
          position.asset_type === "stock" &&
          Object.keys(position.fundamentals?.sections || {}).length > 0
        ).length;
        return "Upstox fundamentals evidence is available for " + evidenceCount + " of " + stockCount +
          " stock/ETF holdings and is shown separately by stock; it is not scored because no explicit numeric targets were supplied.";
      }
      if (name === "Dividends") {
        const corporateActionCount = positions.filter(position =>
          position.asset_type === "stock" &&
          Array.isArray(position.fundamentals?.sections?.corporate_actions) &&
          position.fundamentals.sections.corporate_actions.length > 0
        ).length;
        return "Upstox corporate-action evidence is available for " + corporateActionCount +
          " stock holdings and is shown separately; dividend yield and payout history are not scored. Price and NAV data is dated through " +
          latestTradeDate + ".";
      }
      return "No portfolio return target or investment time horizon was provided. Available current holding weights: " +
        holdingWeights + ".";
    };
    const buildDataOnlyReview = (positions, asOf, portfolioSwing) => {
      const totalValue = positions.reduce((sum, position) => {
        const value = Number(position.live_market_value);
        return Number.isFinite(value) && value > 0 ? sum + value : sum;
      }, 0);
      const weights = positions.map(position => {
        const value = Number(position.live_market_value);
        return {
          ...position,
          weightPct: totalValue > 0 && Number.isFinite(value) && value > 0
            ? value / totalValue * 100
            : null
        };
      });
      const largestHolding = weights
        .filter(position => Number.isFinite(position.weightPct))
        .sort((left, right) => right.weightPct - left.weightPct)[0];
      const areas = ["Diversification", "Volatility", "Fundamentals", "Dividends", "Progress"]
        .map(name => ({
          name,
          notScored: true,
          missing: describeUnscoredArea(name, positions, portfolioSwing),
          checks: []
        }));
      const holdingAssessments = positions.map(position => {
        const hasData = hasUsableMarketData(position);
        const price = Number(position.market_data_price);
        const hasPrice = hasData && Number.isFinite(price);
        const dayMoveAvailable = position.day_change_pct !== null &&
          position.day_change_pct !== undefined &&
          position.day_change_pct !== "" &&
          Number.isFinite(Number(position.day_change_pct));
        const pnl = Number(position.live_unrealized_pnl);
        const hasPnl = position.live_unrealized_pnl !== null &&
          position.live_unrealized_pnl !== undefined &&
          Number.isFinite(pnl);
        const isFund = position.asset_type === "mutual_fund";
        const missing = hasData
          ? isFund
            ? "Fund holdings look-through and historical NAV returns are unavailable."
            : "Upstox fundamentals and technical evidence are shown separately when available; neither is scored without explicit numeric targets."
          : String(position.availability_note || "Verified current price/NAV is unavailable.");
        const assessment = hasPrice
          ? "The latest " + (isFund ? "NAV" : "traded price") + " is " + price.toFixed(2) +
            " on " + String(position.market_data_timestamp || "an undated record") +
            (dayMoveAvailable ? "; reported day change is " + Number(position.day_change_pct).toFixed(2) + "%" : "") +
            (hasPnl ? "; unrealized P&L is " + pnl.toFixed(2) : "") +
            ". This limited market snapshot does not establish overall holding health or support a buy/sell recommendation."
          : "Verified market data is insufficient to assess this holding; no buy/sell conclusion is made.";
        const evidence = hasPrice
          ? String(position.data_source || "Market-data provider") + " reported " +
            (isFund ? "NAV " : "last-traded price ") + price.toFixed(2) + " dated " +
            String(position.market_data_timestamp || "date unavailable") +
            (dayMoveAvailable ? "; day change " + Number(position.day_change_pct).toFixed(2) + "%" : "") +
            (hasPnl ? "; reported unrealized P&L " + pnl.toFixed(2) : "") + "."
          : missing;
        return {
          symbol: String(position.symbol || position.name || "Holding"),
          text: [
            "Status: " + (hasPrice ? "Data available; no trade recommendation" : "HOLD — insufficient verified price data"),
            "Assessment: " + assessment,
            "Evidence: " + evidence,
            "Missing: " + missing
          ].join("\n")
        };
      });
      const open = weights.map(position => {
        const symbol = String(position.symbol || position.name || "Holding");
        const price = Number(position.market_data_price);
        const priceText = hasUsableMarketData(position) && Number.isFinite(price)
          ? " price/NAV " + price.toFixed(2)
          : " verified price/NAV unavailable";
        const weightText = Number.isFinite(position.weightPct)
          ? "; portfolio weight " + position.weightPct.toFixed(1) + "%"
          : "";
        return symbol + ":" + priceText + " dated " +
          String(position.market_data_timestamp || "date unavailable") + weightText + ".";
      });
      if (largestHolding) {
        open.push(
          "Largest valued holding: " + String(largestHolding.symbol || largestHolding.name || "Holding") +
          " at " + largestHolding.weightPct.toFixed(1) +
          "% of valued positions; no target allocation was supplied."
        );
      }
      if (portfolioSwing.daily_weighted_absolute_move_pct === null) {
        open.push("Weighted daily move is unavailable because no holdings have both a fresh quote and a reported day change.");
      }
      const report = {
        asOf,
        swing: portfolioSwing.daily_weighted_absolute_move_pct,
        areas,
        topGaps: [
          largestHolding
            ? String(largestHolding.symbol || largestHolding.name || "Holding") + " is the largest valued position at " +
              largestHolding.weightPct.toFixed(1) + "%; no allocation target was supplied."
            : "Current holding values are unavailable for allocation analysis.",
          "Company/fund fundamentals, dividend history, and aligned historical returns are not available in the returned market data."
        ],
        closeGapsWithNewMoney: [],
        open
      };
      const analysis = "Data-only portfolio review based on the returned quotes and NAVs. No AI assessment or trade recommendation is included.\n\n" +
        "```json\n" + JSON.stringify(report, null, 2) + "\n```";
      return { analysis, assessments: holdingAssessments };
    };
    const normalizeViewerJson = (analysis, asOf, portfolioSwing, analysisPrompt, positions = []) => {
      const block = locateViewerJson(analysis);
      const viewerData = block.data;
      const requiredKeys = ["asOf", "swing", "areas", "topGaps", "closeGapsWithNewMoney", "open"];
      if (!viewerData || typeof viewerData !== "object" || Array.isArray(viewerData) ||
          requiredKeys.some(key => !Object.hasOwn(viewerData, key)) ||
          Object.keys(viewerData).some(key => !requiredKeys.includes(key)) ||
          !Array.isArray(viewerData.areas) ||
          !Array.isArray(viewerData.topGaps) ||
          !Array.isArray(viewerData.closeGapsWithNewMoney) ||
          !Array.isArray(viewerData.open)) {
        throw new Error("The AI response viewer JSON does not match the required top-level shape.");
      }
      viewerData.asOf = asOf;
      viewerData.swing = portfolioSwing.daily_weighted_absolute_move_pct;
      const explicitTargets = new Set(
        Array.from(String(analysisPrompt).matchAll(
          /\b(?:target|cap|maximum|max|minimum|min|limit|goal|threshold|range|at least|not exceed|up to)\b[^\n.;]{0,60}?(-?\d+(?:\.\d+)?\s*(?:%|percent)?)/gi
        ), match => match[1].toLowerCase().replace(/percent/g, "%").replace(/[\s,]/g, ""))
      );
      const scoredAreaNames = new Set(["Diversification", "Volatility", "Fundamentals", "Dividends", "Progress"]);
      if (viewerData.areas.some(area => !area || !scoredAreaNames.has(area.name))) {
        throw new Error("The AI response viewer JSON contains an unsupported area name.");
      }
      viewerData.areas = viewerData.areas.map(area => {
        if (area.notScored === true) {
          if (typeof area.missing !== "string" || !Array.isArray(area.checks)) {
            throw new Error("The AI response contains an invalid not-scored area.");
          }
          return {
            name: area.name,
            notScored: true,
            missing: describeUnscoredArea(area.name, positions, portfolioSwing),
            checks: []
          };
        }
        if (!["high", "medium", "low"].includes(area.confidence) ||
            !Array.isArray(area.checks) ||
            area.checks.some(check => !check || typeof check.t !== "string" ||
              typeof check.lost !== "number" || !Number.isFinite(check.lost))) {
          return {
            name: area.name,
            notScored: true,
            missing: describeUnscoredArea(area.name, positions, portfolioSwing),
            checks: []
          };
        }
        const checksHaveExplicitTargets = area.checks.length > 0 && area.checks.every(check => {
          const target = check.t.match(/\bvs\b[^\d-]*(-?\d+(?:\.\d+)?\s*(?:%|percent)?)/i);
          return target && explicitTargets.has(
            target[1].toLowerCase().replace(/percent/g, "%").replace(/[\s,]/g, "")
          );
        });
        if (!checksHaveExplicitTargets) {
          return {
            name: area.name,
            notScored: true,
            missing: describeUnscoredArea(area.name, positions, portfolioSwing),
            checks: []
          };
        }
        return { name: area.name, confidence: area.confidence, checks: area.checks };
      });
      if (viewerData.swing === null) {
        const note = "Today's weighted absolute daily move is unavailable because no holdings have both a fresh quote and a reported day change.";
        if (!viewerData.open.some(item => typeof item === "string" && item.toLowerCase().includes("daily move"))) {
          viewerData.open.push(note);
        }
      } else if (portfolioSwing.excluded_holdings > 0) {
        const note = "Daily move covers only " + portfolioSwing.included_holdings +
          " holdings with fresh quotes and reported day changes; " + portfolioSwing.excluded_holdings +
          " holdings are excluded, so this is partial coverage, not historical volatility.";
        if (!viewerData.open.some(item => typeof item === "string" && item.toLowerCase().includes("partial") && item.toLowerCase().includes("daily move"))) {
          viewerData.open.push(note);
        }
      }
      return analysis.slice(0, block.replaceStart) +
        "```json\n" + JSON.stringify(viewerData, null, 2) + "\n```" +
        analysis.slice(block.replaceEnd);
    };
    const requestCorrectedReport = async ({
      priorAnalysis,
      reason,
      asOf,
      portfolioSwing,
      analysisPrompt,
      holdings,
      positions
    }) => {
      let priorReport = priorAnalysis;
      try {
        const viewerBlock = locateViewerJson(priorAnalysis);
        priorReport = priorAnalysis.slice(0, viewerBlock.replaceStart).trim();
      } catch (error) {
        if (!["VIEWER_JSON_MISSING", "VIEWER_JSON_INVALID"].includes(error.code)) throw error;
      }
      const correctedResponse = await call("/api/ai", {
        prompt: JSON.stringify({
          task: "Repair the incomplete portfolio health report",
          repair_reason: reason,
          user_analysis_prompt: analysisPrompt,
          asOf,
          portfolio_swing: portfolioSwing,
          holdings,
          prior_report: priorReport.slice(0, 12000)
        }),
        system: "Return the complete corrected portfolio report, followed by exactly one fenced JSON block. Before the JSON, include exactly one health-check block for every supplied holding, in the same order, using these exact lines: Holding: <exact supplied symbol>; Status: <HOLD or evidence-qualified status>; Assessment: <one concise holding-specific assessment>; Evidence: <only supplied evidence>; Missing: <missing evidence or None>. Do not omit, combine, rename, or reorder holdings. For any holding whose market_data_status is neither fresh nor last_traded, Status must be HOLD and the report must state that verified market data is insufficient. A last_traded price is the latest timestamped trade while the market is closed, not an intraday quote. Do not invent facts or targets. In the final fenced JSON include exactly these keys: asOf (YYYY-MM-DD), swing (number or null), areas (array), topGaps (string array), closeGapsWithNewMoney (string array), open (string array). Use only area names Diversification, Volatility, Fundamentals, Dividends, Progress. Without explicit numeric targets or adequate data, mark areas notScored with missing and checks: []. Scored areas need confidence high, medium, or low and checks with actual-vs-explicit-target text and numeric lost values. Copy the supplied asOf and swing. Keep the report concise and return no other content.",
        max_tokens: 3000
      });
      const correctedText = responseText(correctedResponse).trim();
      if (!correctedText) throw new Error("The AI returned no corrected portfolio report.");
      return normalizeViewerJson(correctedText, asOf, portfolioSwing, analysisPrompt, positions || holdings);
    };
    const dateInIndia = value => new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit"
    }).format(value);
    const renderTechnicalHealth = (container, technicalHealth) => {
      const panel = element("section", undefined, "margin:8px 0;padding:9px;border:1px solid #263346;border-radius:7px;background:#0b1220");
      panel.setAttribute("aria-label", "Upstox technical health profile");
      panel.appendChild(element("h5", "Upstox technical health", "font-size:11px;margin:0 0 5px;color:#93c5fd"));
      if (!technicalHealth || !["scored", "partial"].includes(technicalHealth.status)) {
        panel.appendChild(element(
          "p",
          "Not scored: " + String(technicalHealth?.reason || "Upstox daily history is unavailable for this stock."),
          "color:#fbbf24;margin:0;font-size:10px;line-height:1.5;overflow-wrap:anywhere"
        ));
        panel.appendChild(element(
          "p",
          "Company fundamentals and dividend evidence are shown separately when available; they are not scored.",
          "color:#aab6c8;margin:5px 0 0;font-size:10px;line-height:1.5"
        ));
        container.appendChild(panel);
        return;
      }

      const dimensions = Array.isArray(technicalHealth.dimensions) ? technicalHealth.dimensions : [];
      const dimensionByName = new Map(dimensions.map(item => [item.name, item]));
      const chartDimensions = [
        ["Trend", "Trend"],
        ["Momentum", "Momentum"],
        ["Relative strength", "Relative strength"],
        ["Volatility", "Volatility"],
        ["Drawdown", "Drawdown"]
      ].map(([name, label]) => {
        const rawScore = dimensionByName.get(name)?.score;
        const score = rawScore === null || rawScore === undefined || rawScore === ""
          ? NaN
          : Number(rawScore);
        return {
          name,
          label,
          score: Number.isFinite(score) ? Math.max(0, Math.min(10, score)) : null
        };
      });
      const score = technicalHealth.overall_score === null || technicalHealth.overall_score === undefined
        ? NaN
        : Number(technicalHealth.overall_score);
      const profileLabel = technicalHealth.status === "partial"
        ? "Partial technical profile: "
        : "Technical profile: ";
      const marketCoverage = technicalHealth.market_state === "intraday_provisional"
        ? "provisional intraday · " + formatMarketTime(technicalHealth.market_timestamp)
        : "daily data through " + String(technicalHealth.as_of || "date unavailable");
      panel.appendChild(element(
        "p",
        (Number.isFinite(score) ? profileLabel + score.toFixed(1) + "/10" : "Technical profile score unavailable") +
          " · " + marketCoverage,
        "color:#e2e8f0;margin:0 0 4px;font-size:11px;font-weight:600"
      ));
      if (technicalHealth.market_state === "intraday_unavailable") {
        panel.appendChild(element(
          "p",
          "Intraday update unavailable: " + String(technicalHealth.market_state_reason || "A fresh synchronized quote was not returned.") +
            " Showing the last completed daily profile.",
          "color:#fbbf24;margin:0 0 6px;font-size:9px;line-height:1.4"
        ));
      }
      panel.appendChild(element(
        "p",
        String(technicalHealth.scoring_method || "Historical market indicators only; not a fundamental rating."),
        "color:#aab6c8;margin:0 0 7px;font-size:9px;line-height:1.4"
      ));

      const svgNamespace = "http://www.w3.org/2000/svg";
      const svg = document.createElementNS(svgNamespace, "svg");
      svg.setAttribute("viewBox", "0 0 310 270");
      svg.setAttribute("role", "img");
      svg.setAttribute(
        "aria-label",
        "Upstox technical radar from zero to ten: " +
          chartDimensions.map(item => item.label + " " + (item.score === null ? "not scored" : item.score.toFixed(1))).join(", ")
      );
      svg.style.cssText = "display:block;width:100%;max-width:320px;height:auto;margin:0 auto";
      const center = { x: 155, y: 128 };
      const radius = 76;
      const points = chartDimensions.map((item, index) => {
        const angle = (-90 + index * 72) * Math.PI / 180;
        return {
          ...item,
          angle,
          x: center.x + Math.cos(angle) * radius,
          y: center.y + Math.sin(angle) * radius,
          labelX: center.x + Math.cos(angle) * (radius + 29),
          labelY: center.y + Math.sin(angle) * (radius + 29)
        };
      });
      const addSvg = (tagName, attributes, text) => {
        const node = document.createElementNS(svgNamespace, tagName);
        Object.entries(attributes).forEach(([name, value]) => node.setAttribute(name, String(value)));
        if (text !== undefined) node.textContent = text;
        svg.appendChild(node);
        return node;
      };
      [2, 4, 6, 8, 10].forEach(level => {
        addSvg("polygon", {
          points: points.map(point => {
            const factor = level / 10;
            return (center.x + (point.x - center.x) * factor) + "," +
              (center.y + (point.y - center.y) * factor);
          }).join(" "),
          fill: "none",
          stroke: "#3b4655",
          "stroke-width": 1
        });
      });
      points.forEach(point => addSvg("line", {
        x1: center.x,
        y1: center.y,
        x2: point.x,
        y2: point.y,
        stroke: "#3b4655",
        "stroke-width": 1
      }));
      if (points.every(point => point.score !== null)) {
        addSvg("polygon", {
          points: points.map(point => {
            const factor = point.score / 10;
            return (center.x + (point.x - center.x) * factor) + "," +
              (center.y + (point.y - center.y) * factor);
          }).join(" "),
          fill: "rgba(102, 210, 115, .16)",
          stroke: "#88e14b",
          "stroke-width": 2
        });
      }
      points.forEach(point => {
        const color = point.score === null ? "#94a3b8" : point.score >= 7 ? "#88e14b" : point.score >= 4 ? "#fbbf24" : "#f87171";
        if (point.score !== null) {
          const factor = point.score / 10;
          addSvg("circle", {
            cx: center.x + (point.x - center.x) * factor,
            cy: center.y + (point.y - center.y) * factor,
            r: 4,
            fill: color
          });
        }
        const anchor = Math.abs(Math.cos(point.angle)) < 0.25
          ? "middle"
          : Math.cos(point.angle) > 0 ? "start" : "end";
        addSvg("text", {
          x: point.labelX,
          y: point.labelY - 4,
          fill: "#e2e8f0",
          "font-size": 9,
          "font-family": "Inter,Arial,sans-serif",
          "text-anchor": anchor
        }, point.label);
        addSvg("text", {
          x: point.labelX,
          y: point.labelY + 9,
          fill: color,
          "font-size": 9,
          "font-weight": 700,
          "font-family": "Inter,Arial,sans-serif",
          "text-anchor": anchor
        }, point.score === null ? "N/A" : point.score.toFixed(1) + "/10");
      });
      panel.appendChild(svg);

      const detailGrid = element("dl", undefined, "display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,180px),1fr));gap:5px;margin:5px 0");
      dimensions.forEach(item => {
        const detail = element("div", undefined, "padding:6px;border:1px solid #263346;border-radius:5px");
        const dimensionScore = item.score === null || item.score === undefined || item.score === ""
          ? NaN
          : Number(item.score);
        detail.append(
          element(
            "dt",
            item.name + " · " + (Number.isFinite(dimensionScore) ? dimensionScore.toFixed(1) + "/10" : "Not scored"),
            "color:#e2e8f0;font-size:9px;font-weight:600"
          ),
          element("dd", String(item.evidence || "No supporting candle data."), "color:#aab6c8;margin:3px 0 0;font-size:9px;line-height:1.4")
        );
        detailGrid.appendChild(detail);
      });
      panel.appendChild(detailGrid);

      const indicators = Array.isArray(technicalHealth.indicators) ? technicalHealth.indicators : [];
      if (indicators.length) {
        const indicatorSummary = indicators.map(item =>
          String(item.name || "Indicator") + ": " + String(item.value ?? "N/A") + String(item.unit || "")
        ).join(" · ");
        panel.appendChild(element("p", indicatorSummary, "color:#aab6c8;margin:5px 0;font-size:9px;line-height:1.5"));
      }
      panel.appendChild(element(
        "p",
        "This graph is technical only. Company ratios and dividend evidence are shown separately below and are not scored.",
        "color:#aab6c8;margin:5px 0 0;font-size:9px;line-height:1.5"
      ));
      container.appendChild(panel);
    };

    const renderFundamentalEvidence = (container, fundamentals) => {
      const panel = element("section", undefined, "margin:8px 0;padding:9px;border:1px solid #263346;border-radius:7px;background:#0b1220");
      panel.setAttribute("aria-label", "Upstox company fundamentals and dividend evidence");
      panel.appendChild(element("h5", "Company fundamentals and dividends · not scored", "font-size:11px;margin:0 0 5px;color:#93c5fd"));
      panel.appendChild(element(
        "p",
        "Upstox data is shown as evidence only. No health score is assigned without explicit numeric targets.",
        "color:#aab6c8;margin:0 0 7px;font-size:9px;line-height:1.5"
      ));
      if (!fundamentals) {
        panel.appendChild(element("p", "Upstox fundamentals were not returned for this stock.", "color:#fbbf24;margin:0;font-size:10px"));
        container.appendChild(panel);
        return;
      }

      const sections = fundamentals.sections && typeof fundamentals.sections === "object"
        ? fundamentals.sections
        : {};
      const ratios = Array.isArray(sections.key_ratios) ? sections.key_ratios : [];
      const ratioRows = ratios.map(item => {
        const parseValue = value => {
          if (value === null || value === undefined || value === "") return null;
          const parsed = Number(String(value).replace(/[,%₹,\s]/g, ""));
          return Number.isFinite(parsed) ? parsed : null;
        };
        return {
          name: String(item.name || "Ratio"),
          company: parseValue(item.company_value),
          sector: parseValue(item.sector_value),
          companyLabel: String(item.company_value ?? "N/A"),
          sectorLabel: String(item.sector_value ?? "N/A")
        };
      }).filter(item => item.company !== null || item.sector !== null).slice(0, 8);
      if (ratioRows.length) {
        panel.appendChild(element("strong", "Key ratios · company vs sector", "display:block;color:#e2e8f0;font-size:10px;margin:6px 0 2px"));
        panel.appendChild(element(
          "p",
          "Each pair is scaled within its own ratio; values are provider data, not a health score.",
          "color:#aab6c8;margin:0 0 5px;font-size:9px;line-height:1.4"
        ));
        const chartHeight = 38 + ratioRows.length * 38;
        const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        svg.setAttribute("viewBox", "0 0 360 " + chartHeight);
        svg.setAttribute("role", "img");
        svg.setAttribute(
          "aria-label",
          "Upstox company and sector key ratios: " +
            ratioRows.map(item => item.name + " company " + item.companyLabel + ", sector " + item.sectorLabel).join("; ")
        );
        svg.style.cssText = "display:block;width:100%;height:auto;max-width:420px;margin:0 auto";
        const appendSvg = (tagName, attributes, text) => {
          const node = document.createElementNS("http://www.w3.org/2000/svg", tagName);
          Object.entries(attributes).forEach(([name, value]) => node.setAttribute(name, String(value)));
          if (text !== undefined) node.textContent = text;
          svg.appendChild(node);
        };
        appendSvg("rect", { x: 8, y: 8, width: 9, height: 9, rx: 2, fill: "#67d5f5" });
        appendSvg("text", { x: 21, y: 16, fill: "#cbd5e1", "font-size": 9 }, "Company");
        appendSvg("rect", { x: 82, y: 8, width: 9, height: 9, rx: 2, fill: "#64748b" });
        appendSvg("text", { x: 95, y: 16, fill: "#cbd5e1", "font-size": 9 }, "Sector");
        ratioRows.forEach((item, index) => {
          const y = 31 + index * 38;
          const values = [item.company, item.sector].filter(value => value !== null);
          const maxValue = Math.max(...values.map(Math.abs), 0.000001);
          const drawBar = (value, barY, color) => {
            if (value === null) return;
            const width = Math.max(2, Math.abs(value) / maxValue * 110);
            appendSvg("rect", {
              x: 104,
              y: barY,
              width,
              height: 7,
              rx: 3,
              fill: color
            });
          };
          appendSvg("text", {
            x: 8,
            y: y + 7,
            fill: "#e2e8f0",
            "font-size": 9,
            "font-weight": 600
          }, item.name);
          drawBar(item.company, y + 12, "#67d5f5");
          appendSvg("text", { x: 8, y: y + 18, fill: "#94a3b8", "font-size": 8 }, "Co");
          appendSvg("text", {
            x: 220,
            y: y + 18,
            fill: "#cbd5e1",
            "font-size": 8
          }, item.companyLabel);
          drawBar(item.sector, y + 23, "#64748b");
          appendSvg("text", { x: 8, y: y + 29, fill: "#94a3b8", "font-size": 8 }, "Sector");
          appendSvg("text", {
            x: 220,
            y: y + 29,
            fill: "#cbd5e1",
            "font-size": 8
          }, item.sectorLabel);
        });
        panel.appendChild(svg);
      }
      Object.entries(sections).forEach(([name, data]) => {
        const details = document.createElement("details");
        details.style.cssText = "margin:5px 0;padding:6px;border:1px solid #263346;border-radius:5px";
        const summary = element(
          "summary",
          name.replaceAll("_", " "),
          "color:#e2e8f0;font-size:10px;font-weight:600;cursor:pointer;text-transform:capitalize"
        );
        details.appendChild(summary);
        const dataText = JSON.stringify(data, null, 2);
        const truncated = dataText.length > 8000;
        const preview = element(
          "pre",
          (truncated ? dataText.slice(0, 8000) + "\n[Display limited; more provider data was returned.]" : dataText),
          "margin:7px 0 0;padding:7px;border-radius:4px;background:#080d15;color:#cbd5e1;font:9px/1.5 ui-monospace,Consolas,monospace;white-space:pre-wrap;overflow-wrap:anywhere;max-height:320px;overflow:auto"
        );
        details.appendChild(preview);
        panel.appendChild(details);
      });

      const unavailable = fundamentals.unavailable && typeof fundamentals.unavailable === "object"
        ? fundamentals.unavailable
        : {};
      Object.entries(unavailable).forEach(([section, reason]) => {
        panel.appendChild(element(
          "p",
          section.replaceAll("_", " ") + " unavailable: " + String(reason),
          "color:#fbbf24;margin:5px 0;font-size:9px;line-height:1.5;overflow-wrap:anywhere"
        ));
      });
      if (Array.isArray(fundamentals.truncated_sections) && fundamentals.truncated_sections.length) {
        panel.appendChild(element(
          "p",
          "Provider response display is limited for: " + fundamentals.truncated_sections.join(", ") + ".",
          "color:#aab6c8;margin:5px 0 0;font-size:9px;line-height:1.5"
        ));
      }
      if (!Object.keys(sections).length && !Object.keys(unavailable).length) {
        panel.appendChild(element("p", "No fundamentals data was returned.", "color:#aab6c8;margin:0;font-size:10px"));
      }
      container.appendChild(panel);
    };

    const renderHealthReview = record => {
      results.replaceChildren();
      results.appendChild(element(
        "p",
        "Market data fetched " + String(record.fetchedAt || "at an unknown time") +
          " · " + (record.usedLocalFallback ? "Data-only review generated " : "AI review generated ") +
          String(record.generatedAt || "at an unknown time"),
        "color:#93c5fd;margin:6px 0 10px;white-space:normal;overflow-wrap:anywhere"
      ));
      const tableWrap = element("div", undefined, "overflow-x:auto;margin:8px 0");
      const table = document.createElement("table");
      table.style.cssText = "width:100%;border-collapse:collapse;min-width:680px";
      const header = document.createElement("tr");
      ["Holding", "Type", "Units", "Average cost", "Current quote/NAV", "Data status", "Data time"].forEach(label => {
        const cell = element("th", label, "padding:7px;text-align:left;border-bottom:1px solid #344155;color:#93c5fd;font-size:10px");
        cell.scope = "col";
        header.appendChild(cell);
      });
      const head = document.createElement("thead");
      head.appendChild(header);
      table.appendChild(head);
      const body = document.createElement("tbody");
      const money = value => Number.isFinite(Number(value))
        ? new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 }).format(Number(value))
        : "—";
      (Array.isArray(record.positions) ? record.positions : []).forEach(position => {
        const row = document.createElement("tr");
        const fresh = position.market_data_status === "fresh";
        const lastTraded = position.market_data_status === "last_traded";
        const usable = fresh || lastTraded;
        [
          String(position.name || position.symbol || "Unknown"),
          String(position.asset_type || "—").replaceAll("_", " "),
          String(position.quantity ?? "—"),
          money(position.average_cost),
          usable ? money(position.market_data_price) : "Unavailable",
          fresh ? "Current" : lastTraded ? "Last traded (market closed)" : "Insufficient data — HOLD",
          String(position.market_data_timestamp || position.availability_note || "No timestamp")
        ].forEach(value => row.appendChild(element("td", value, "padding:7px;border-bottom:1px solid #263346;color:#cbd5e1;font-size:10px;white-space:nowrap")));
        body.appendChild(row);
      });
      table.appendChild(body);
      tableWrap.appendChild(table);
      results.appendChild(tableWrap);
      const holdingAssessments = Array.isArray(record.holdingAssessments) ? record.holdingAssessments : [];
      section.querySelector('[aria-label="Stock-by-stock health graphs and holding checks"]')?.remove();
      const perStock = element("section", undefined, "margin:12px 0;padding:12px;border:1px solid #263346;border-radius:9px;background:#090e18");
      perStock.setAttribute("aria-label", "Stock-by-stock health graphs and holding checks");
      perStock.appendChild(element("h3", "Stock-by-stock Health & Graphs", "font-size:15px;margin:0 0 4px;color:#e2e8f0"));
      perStock.appendChild(element(
        "p",
        "Each stock has its own technical radar and company-versus-sector ratio graph. During NSE hours, the radar refreshes each minute as a provisional intraday profile when fresh stock and Nifty 50 quotes are available.",
        "color:#aab6c8;margin:0 0 8px;font-size:10px;line-height:1.5"
      ));
      const liveStatus = element(
        "p",
        "Intraday radar refreshes every minute during NSE market hours while this page is visible.",
        "color:#94a3b8;margin:0 0 8px;font-size:9px;line-height:1.4"
      );
      liveStatus.dataset.intradayStatus = "true";
      perStock.appendChild(liveStatus);
      const readAssessmentField = (text, label) => {
        const field = String(text || "").match(new RegExp(
          "^\\s*(?:[-*]\\s*)?(?:\\*\\*)?" + label + "(?::\\*\\*|\\*\\*:|:)\\s*(.+)$",
          "im"
        ));
        return field?.[1]?.trim().replace(/^\*+|\*+$/g, "").trim() || "";
      };
      holdingAssessments.forEach((assessment, index) => {
        const position = record.positions[index] || {};
        const fresh = position.market_data_status === "fresh";
        const lastTraded = position.market_data_status === "last_traded";
        const usable = fresh || lastTraded;
        const card = element("article", undefined, "margin:8px 0;padding:10px;border:1px solid #344155;border-radius:8px;background:#101a29");
        card.dataset.stockSymbol = String(position.symbol || assessment.symbol || "");
        const title = String(position.name || assessment.symbol || position.symbol || "Holding");
        card.appendChild(element(
          "h4",
          title + " · " + String(assessment.symbol || ""),
          "font-size:12px;margin:0 0 6px;color:#e2e8f0"
        ));
        const isStock = position.asset_type === "stock";
        const assessmentSummary = summarizeHoldingAssessment(readAssessmentField(assessment.text, "Assessment"));
        const assessmentStatus = readAssessmentField(assessment.text, "Status");
        if (isStock) {
          card.appendChild(element(
            "p",
            assessmentSummary || "No concise holding assessment is available; review the detailed profile below.",
            "color:#cbd5e1;margin:0 0 8px;font-size:11px;line-height:1.5;overflow-wrap:anywhere"
          ));
          const technicalSummary = element(
            "p",
            summarizeTechnicalHealth(position.technical_health),
            "color:#93c5fd;margin:0 0 8px;font-size:10px;font-weight:600;line-height:1.4"
          );
          technicalSummary.dataset.technicalSummary = "true";
          card.appendChild(technicalSummary);
        }
        const metricGrid = element("dl", undefined, "display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,180px),1fr));gap:7px;margin:8px 0");
        const addMetric = (label, value) => {
          const item = element("div", undefined, "padding:7px;border:1px solid #263346;border-radius:6px;background:#0b1220;min-width:0");
          item.append(
            element("dt", label, "color:#94a3b8;font-size:10px"),
            element("dd", value, "margin:3px 0 0;color:#e2e8f0;font-size:11px;font-weight:600;overflow-wrap:anywhere")
          );
          metricGrid.appendChild(item);
          return item;
        };
        const statusText = usable
          ? lastTraded ? "Last traded · market closed" : "Current"
          : "HOLD · insufficient verified price data";
        const hasDayMove = position.day_change_pct !== null &&
          position.day_change_pct !== undefined &&
          position.day_change_pct !== "" &&
          Number.isFinite(Number(position.day_change_pct));
        const dayMove = hasDayMove
          ? (Number(position.day_change_pct) > 0 ? "+" : "") + Number(position.day_change_pct).toFixed(2) + "%"
          : "Unavailable";
        const unrealizedPnl = Number(position.live_unrealized_pnl);
        const investedAmount = Number(position.invested_amount);
        const hasPnl = position.live_unrealized_pnl !== null &&
          position.live_unrealized_pnl !== undefined &&
          Number.isFinite(unrealizedPnl);
        const pnlText = hasPnl
          ? money(unrealizedPnl) + (
            investedAmount > 0 ? " (" + (unrealizedPnl / investedAmount * 100).toFixed(2) + "%)" : ""
          )
          : "Unavailable";
        const marketPrice = Number(position.market_data_price);
        addMetric("Status", statusText);
        const priceMetric = addMetric(
          "Price / NAV · " + String(position.market_data_timestamp || "date unavailable"),
          usable && Number.isFinite(marketPrice) ? money(marketPrice) : "Unavailable"
        );
        let detailContent = card;
        if (isStock) {
          priceMetric.dataset.livePriceMetric = "true";
          card.appendChild(metricGrid);
          const detailedView = document.createElement("details");
          detailedView.style.cssText = "margin:8px 0 0;padding:8px;border:1px solid #263346;border-radius:7px;background:#0b1220";
          detailedView.appendChild(element("summary", "Detailed stock analysis", "color:#93c5fd;cursor:pointer;font-size:11px;font-weight:600"));
          detailContent = element("div", undefined, "padding-top:8px");
          detailedView.appendChild(detailContent);
          card.appendChild(detailedView);
          addMetric("Day change", dayMove);
          addMetric("Unrealized P&L", pnlText);
          detailContent.appendChild(metricGrid);
          renderTechnicalHealth(detailContent, position.technical_health);
          renderFundamentalEvidence(detailContent, position.fundamentals);
          if (assessmentStatus) {
            detailContent.appendChild(element("strong", "Assessment status", "display:block;color:#93c5fd;font-size:10px;margin:7px 0 3px"));
            detailContent.appendChild(element(
              "p",
              assessmentStatus,
              "color:#cbd5e1;margin:0;font-size:10px;line-height:1.5;overflow-wrap:anywhere"
            ));
          }
        } else {
          addMetric("Day change", dayMove);
          addMetric("Unrealized P&L", pnlText);
          card.appendChild(metricGrid);
          if (assessmentSummary) {
            card.appendChild(element("strong", "Assessment", "display:block;color:#93c5fd;font-size:10px;margin:7px 0 3px"));
            card.appendChild(element(
              "p",
              assessmentSummary,
              "color:#cbd5e1;margin:0;font-size:10px;line-height:1.5;overflow-wrap:anywhere"
            ));
          }
        }
        if (!isStock) {
          perStock.appendChild(card);
          return;
        }
        detailContent.appendChild(element("strong", "Evidence", "display:block;color:#93c5fd;font-size:10px;margin:7px 0 3px"));
        const apiEvidence = usable
          ? String(position.data_source || "Market-data provider") + " data dated " +
            String(position.market_data_timestamp || "date unavailable") + "." +
            (hasDayMove ? " Reported day change: " + dayMove + "." : "")
          : String(position.availability_note || "No verified current quote or dated NAV was available.");
        const assessmentEvidence = readAssessmentField(assessment.text, "Evidence");
        detailContent.appendChild(element(
          "p",
          apiEvidence + (assessmentEvidence ? " " + assessmentEvidence : ""),
          "color:#cbd5e1;margin:0;font-size:10px;line-height:1.5;overflow-wrap:anywhere"
        ));
        const assessmentMissing = readAssessmentField(assessment.text, "Missing");
        const missingData = !usable
          ? String(position.availability_note || "A verified current quote or dated NAV is missing.")
          : position.asset_type === "mutual_fund"
            ? "Fund holdings look-through, historical NAV returns, and explicit allocation targets are unavailable."
            : "Upstox fundamentals and technical evidence are shown separately when available; neither is scored without explicit numeric targets.";
        detailContent.appendChild(element("strong", "Missing data", "display:block;color:#93c5fd;font-size:10px;margin:7px 0 3px"));
        detailContent.appendChild(element(
          "p",
          [missingData, assessmentMissing && !/^none\.?$/i.test(assessmentMissing) ? assessmentMissing : ""]
            .filter(Boolean)
            .join(" "),
          "color:#aab6c8;margin:0;font-size:10px;line-height:1.5;overflow-wrap:anywhere"
        ));
        perStock.appendChild(card);
      });
      if (holdingAssessments.length !== (Array.isArray(record.positions) ? record.positions.length : 0)) {
        perStock.appendChild(element(
          "p",
          "Individual AI checks are unavailable for this saved report. Refresh the health review to assess every holding separately.",
          "color:#fbbf24;margin:6px 0;font-size:11px;line-height:1.5"
        ));
      }
      section.insertBefore(perStock, viewerPanel);
      const originalAnalysis = String(record.analysis || "No AI assessment was returned.");
      let analysis = originalAnalysis;
      let viewerOutputValidated = false;
      try {
        analysis = normalizeViewerJson(
          originalAnalysis,
          String(record.date || dateInIndia(new Date())),
          calculatePortfolioSwing(Array.isArray(record.positions) ? record.positions : []),
          String(record.analysisPrompt || ""),
          Array.isArray(record.positions) ? record.positions : []
        );
        viewerOutputValidated = true;
      } catch (error) {
        viewerPanel.hidden = true;
        status.textContent = "The saved report's viewer JSON could not be validated: " + (error?.message || String(error));
        status.style.color = "#fca5a5";
      }
      const viewerBlock = analysis.match(/```json\s*([\s\S]*?)\s*```/i);
      let prose = analysis;
      if (viewerBlock && viewerOutputValidated) {
        try {
          const viewerData = JSON.parse(viewerBlock[1]);
          if (Array.isArray(viewerData.areas)) {
            renderViewerHealth(viewerData);
            prose = (analysis.slice(0, viewerBlock.index) +
              analysis.slice(viewerBlock.index + viewerBlock[0].length)).trim();
          }
        } catch (error) {
          status.textContent = "The saved viewer JSON could not be displayed: " + (error?.message || String(error));
          status.style.color = "#fca5a5";
        }
      }
      if (prose) {
        results.appendChild(element(
          "p",
          "Portfolio summary: " + summarizePortfolioAnalysis(prose),
          "margin:10px 0 0;padding:10px;border:1px solid #263346;border-radius:7px;background:#090e18;color:#cbd5e1;font-size:11px;line-height:1.6;overflow-wrap:anywhere"
        ));
      }
      results.appendChild(element(
        "p",
        "Only fresh quotes or recent dated NAVs are used as current values. Verify market data and research independently before acting.",
        "color:#fbbf24;margin:8px 0 0;white-space:normal"
      ));
      return viewerOutputValidated;
    };
    const refreshIntradayProfiles = async (record, surface = section) => {
      const symbols = [...new Set((Array.isArray(record.positions) ? record.positions : [])
        .filter(position => position.asset_type === "stock")
        .map(position => String(position.symbol || "").trim().toUpperCase())
        .filter(Boolean))];
      if (!symbols.length) return;

      const liveStatus = surface.querySelector('[data-intraday-status="true"]');
      if (liveStatus) liveStatus.textContent = "Refreshing synchronized Upstox stock and Nifty 50 quotes…";
      const positions = [];
      for (let start = 0; start < symbols.length; start += 100) {
        const response = await call("/api/quant-portfolio/stock-health", {
          symbols: symbols.slice(start, start + 100)
        });
        if (!Array.isArray(response.positions)) {
          throw new Error("The intraday technical-health response did not contain stock results.");
        }
        positions.push(...response.positions);
      }
      const healthBySymbol = new Map(
        positions.map(position => [String(position.symbol || "").toUpperCase(), position.technical_health])
      );
      let updatedCount = 0;
      let dailyCount = 0;
      let unavailableCount = 0;
      const money = value => new Intl.NumberFormat("en-IN", {
        style: "currency",
        currency: "INR",
        maximumFractionDigits: 2
      }).format(Number(value));
      surface.querySelectorAll("article[data-stock-symbol]").forEach(card => {
        const technicalHealth = healthBySymbol.get(card.dataset.stockSymbol.toUpperCase());
        if (!technicalHealth) return;
        const technicalSummary = card.querySelector('[data-technical-summary="true"]');
        if (technicalSummary) technicalSummary.textContent = summarizeTechnicalHealth(technicalHealth);
        const currentProfile = card.querySelector('[aria-label="Upstox technical health profile"]');
        if (!currentProfile) return;
        const profileContainer = element("div");
        renderTechnicalHealth(profileContainer, technicalHealth);
        currentProfile.replaceWith(profileContainer.firstElementChild);
        const priceMetric = card.querySelector('[data-live-price-metric="true"]');
        const label = priceMetric?.querySelector("dt");
        const value = priceMetric?.querySelector("dd");
        const close = technicalHealth.live_price ??
          technicalHealth.indicators?.find(indicator => indicator.name === "Close")?.value;
        if (technicalHealth.market_state === "intraday_provisional") {
          updatedCount += 1;
          if (label) label.textContent = "Intraday price · " + formatMarketTime(technicalHealth.market_timestamp);
        } else if (technicalHealth.market_state === "daily_close") {
          dailyCount += 1;
          if (label) label.textContent = "Daily close · " + String(technicalHealth.as_of || "date unavailable");
        } else {
          unavailableCount += 1;
          if (label) label.textContent = "Price used in profile · " + String(technicalHealth.as_of || "date unavailable");
        }
        if (value && Number.isFinite(Number(close))) value.textContent = money(close);
      });
      if (liveStatus) {
        const updatedAt = formatMarketTime(new Date().toISOString());
        liveStatus.textContent = !isNseRegularSessionOpen()
          ? dailyCount + " daily profile(s) refreshed at " + updatedAt +
            (unavailableCount ? "; " + unavailableCount + " profile(s) unavailable." : ".")
          : unavailableCount
          ? updatedCount + " stock radar(s) updated provisionally at " + updatedAt + "; " +
            unavailableCount + " remain on daily data because fresh synchronized quotes were unavailable."
          : "All stock radars updated provisionally at " + updatedAt + " using timestamped Upstox quotes.";
        liveStatus.style.color = unavailableCount || (isNseRegularSessionOpen() && !updatedCount) ? "#fbbf24" : "#86efac";
      }
    };
    const startIntradayRefresh = (
      record,
      refreshImmediately = isNseRegularSessionOpen(),
      surface = section
    ) => {
      if (liveRefreshTimer) window.clearInterval(liveRefreshTimer);
      liveRefreshTimer = window.setInterval(() => {
        if (!surface.isConnected) {
          window.clearInterval(liveRefreshTimer);
          liveRefreshTimer = null;
          return;
        }
        if (!isNseRegularSessionOpen() || document.visibilityState !== "visible" || liveRefreshInProgress) return;
        liveRefreshInProgress = true;
        refreshIntradayProfiles(record, surface)
          .catch(error => {
            const liveStatus = surface.querySelector('[data-intraday-status="true"]');
            if (liveStatus) {
              liveStatus.textContent = "Intraday refresh failed: " + (error?.message || String(error)) +
                ". The last displayed profile is retained.";
              liveStatus.style.color = "#fca5a5";
            }
          })
          .finally(() => {
            liveRefreshInProgress = false;
          });
      }, 60_000);
      if (refreshImmediately && document.visibilityState === "visible") {
        liveRefreshInProgress = true;
        refreshIntradayProfiles(record, surface)
          .catch(error => {
            const liveStatus = surface.querySelector('[data-intraday-status="true"]');
            if (liveStatus) {
              liveStatus.textContent = "Intraday refresh failed: " + (error?.message || String(error)) +
                ". The last displayed profile is retained.";
              liveStatus.style.color = "#fca5a5";
            }
          })
          .finally(() => {
            liveRefreshInProgress = false;
          });
      }
    };
    const renderStockProfiles = (container, stockPositions) => {
      const selectedStocks = [...new Map((Array.isArray(stockPositions) ? stockPositions : [])
        .filter(position => ["stock", "stocks", "cnc", "equity"].includes(String(position.asset_type || "").toLowerCase()))
        .map(position => {
          const symbol = String(position.symbol || "").trim().toUpperCase();
          return [symbol, { ...position, asset_type: "stock", symbol }];
        })
        .filter(([symbol]) => symbol)).values()];
      container.setAttribute("aria-label", "Per-holding stock technical health");
      container.style.cssText = "margin:14px 0;padding:14px;border:1px solid #263346;border-radius:10px;background:#0f1725";
      container.appendChild(element("h3", "Stock-by-stock technical health", "font-size:15px;margin:0 0 5px;color:#e2e8f0"));
      container.appendChild(element(
        "p",
        "Each holding has its own Upstox technical radar. During NSE hours, profiles refresh every minute while this page is visible; provisional scores require fresh, synchronized stock and Nifty 50 quotes.",
        "color:#aab6c8;margin:0 0 8px;font-size:11px;line-height:1.5"
      ));
      if (!selectedStocks.length) {
        container.appendChild(element("p", "No open stock holdings are available for technical health profiles.", "color:#aab6c8;margin:8px 0"));
        return;
      }

      const liveStatus = element(
        "p",
        "Loading per-stock technical profiles…",
        "color:#94a3b8;margin:0 0 8px;font-size:10px;line-height:1.4"
      );
      liveStatus.dataset.intradayStatus = "true";
      container.appendChild(liveStatus);
      selectedStocks.forEach(position => {
        const symbol = String(position.symbol || "").trim().toUpperCase();
        const card = element("article", undefined, "margin:8px 0;padding:10px;border:1px solid #344155;border-radius:8px;background:#101a29");
        card.dataset.stockSymbol = symbol;
        card.appendChild(element(
          "h4",
          String(position.name || symbol) + " · " + symbol,
          "font-size:12px;margin:0 0 4px;color:#e2e8f0"
        ));
        card.appendChild(element(
          "p",
          Number(position.quantity || 0).toLocaleString("en-IN") + " shares",
          "color:#94a3b8;margin:0 0 7px;font-size:10px"
        ));
        const priceMetric = element("div", undefined, "display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,180px),1fr));gap:7px;margin:7px 0");
        const priceItem = element("div", undefined, "padding:7px;border:1px solid #263346;border-radius:6px;background:#0b1220;min-width:0");
        priceItem.dataset.livePriceMetric = "true";
        priceItem.append(
          element("dt", "Price used in profile", "color:#94a3b8;font-size:10px"),
          element("dd", "Waiting for market data…", "margin:3px 0 0;color:#e2e8f0;font-size:11px;font-weight:600;overflow-wrap:anywhere")
        );
        priceMetric.appendChild(priceItem);
        card.appendChild(priceMetric);
        const profile = element("div");
        renderTechnicalHealth(profile, null);
        card.appendChild(profile.firstElementChild);
        container.appendChild(card);
      });

      const record = { positions: selectedStocks };
      const refreshButton = button("Refresh stock health", () => {
        if (liveRefreshInProgress) return;
        liveRefreshInProgress = true;
        refreshIntradayProfiles(record, container)
          .catch(error => {
            liveStatus.textContent = "Stock health refresh failed: " + (error?.message || String(error)) +
              ". The last displayed profiles are retained.";
            liveStatus.style.color = "#fca5a5";
          })
          .finally(() => {
            liveRefreshInProgress = false;
          });
      }, true);
      container.appendChild(refreshButton);
      startIntradayRefresh(record, true, container);
    };
    const runHealthReview = async (forceRefresh, requestedPrompt = promptInput.value.trim()) => {
      refresh.disabled = true;
      analyseButton.disabled = true;
      try {
        if (!holdings.length) {
          results.replaceChildren(element("p", "No market-traded holdings with units are available in this overview.", "color:#aab6c8;margin:8px 0"));
          status.textContent = "No analysis was sent.";
          return;
        }
        const analysisPrompt = String(requestedPrompt || "").trim();
        if (!analysisPrompt) {
          status.textContent = "Enter an analysis prompt before running the health review.";
          status.style.color = "#fca5a5";
          return;
        }
        promptInput.value = analysisPrompt;
        if (!forceRefresh) {
          try {
            const saved = JSON.parse(localStorage.getItem(cacheKey) || "null");
            if (saved && saved.date === dateInIndia(new Date()) &&
                saved.holdingsSignature === signature &&
                saved.analysisPrompt === analysisPrompt &&
                typeof saved.analysis === "string" && Array.isArray(saved.positions)) {
              const viewerJsonValid = renderHealthReview(saved);
              status.textContent = viewerJsonValid
                ? "Today's saved review for these holdings and this prompt was restored. Refresh for current quotes/NAVs and a new AI review."
                : "Today's saved report was restored, but its viewer JSON did not pass validation.";
              status.style.color = viewerJsonValid ? "#86efac" : "#fca5a5";
              startIntradayRefresh(saved);
              return;
            }
          } catch (error) {
            status.textContent = "The saved review could not be read; fetching a new review. " + (error?.message || String(error));
            status.style.color = "#fbbf24";
          }
        }
        status.textContent = "Checking the active AI provider and retrieving current quotes/NAVs…";
        status.style.color = "#93c5fd";
        const settings = await call("/api/itos/settings");
        const aiService = Array.isArray(settings.services)
          ? settings.services.find(service => service.feature === "AI Bot and AI-assisted analysis")
          : null;
        if (String(aiService?.provider || "").toLowerCase() !== "openrouter") {
          throw new Error("OpenRouter is not the active AI provider. No holdings were sent for analysis.");
        }
        let marketData;
        try {
          marketData = await call("/api/quant-portfolio/live-stock-health", { holdings });
        } catch (error) {
          if (error.status !== 404) throw error;
          const today = dateInIndia(new Date());
          const todayTime = Date.parse(today + "T00:00:00Z");
          const snapshotPositions = (Array.isArray(positions) ? positions : [])
            .filter(position => {
              const assetType = supportedTypes[String(position.asset_type || "").trim().toLowerCase()];
              const symbol = String(position.symbol || position.name || "Investment").trim();
              return holdings.some(holding => holding.asset_type === assetType && holding.symbol === symbol);
            })
            .map(position => {
              const assetType = String(position.asset_type || "").toLowerCase();
              const navDate = String(position.price_date || "");
              const navTime = /^\d{4}-\d{2}-\d{2}$/.test(navDate)
                ? Date.parse(navDate + "T00:00:00Z")
                : NaN;
              const navAgeDays = Number.isFinite(navTime) ? (todayTime - navTime) / 86400000 : Infinity;
              const navFresh = assetType === "mutual_fund" &&
                Number(position.price) > 0 &&
                navAgeDays >= 0 &&
                navAgeDays <= 7;
              const quantity = Number(position.quantity) || 0;
              return {
                symbol: String(position.symbol || position.name || "Investment"),
                name: String(position.name || position.symbol || "Investment"),
                asset_type: assetType,
                quantity,
                average_cost: Number(position.average_cost) || 0,
                invested_amount: Number(position.invested_amount) || 0,
                market_data_status: navFresh ? "fresh" : "insufficient",
                market_data_price: navFresh ? Number(position.price) : null,
                market_data_timestamp: navFresh ? navDate : "",
                market_data_age: navFresh ? navAgeDays : null,
                data_source: navFresh ? "Dated overview NAV" : "Saved portfolio overview",
                live_market_value: navFresh ? quantity * Number(position.price) : null,
                live_unrealized_pnl: navFresh
                  ? quantity * Number(position.price) - (Number(position.invested_amount) || 0)
                  : null,
                availability_note: navFresh
                  ? "Dated NAV is within 7 days; no live stock or ETF quote was available."
                  : "The bridge does not provide live quote/NAV validation; saved valuation is not treated as current.",
                instrument_status: "unverified",
                snapshot_market_value: position.market_value,
                valuation_status: position.valuation_status,
                price_status: position.price_status,
                sector: position.sector,
                account: position.account,
                source: position.source
              };
            });
          marketData = {
            positions: snapshotPositions,
            fetched_at: new Date().toISOString(),
            source: "Saved Portfolio Overview snapshot; the bridge health-data route was unavailable",
            used_snapshot_fallback: true
          };
          status.textContent = "Live health-data route is unavailable. The analyser will use saved portfolio data only; stocks and ETFs without verified quotes remain HOLD.";
          status.style.color = "#fbbf24";
        }
        if (!Array.isArray(marketData.positions) || !marketData.positions.length) {
          throw new Error("The bridge returned no supported market-traded holdings.");
        }
        const stockSymbols = [...new Set(marketData.positions
          .filter(position => position.asset_type === "stock")
          .map(position => String(position.symbol || "").trim().toUpperCase())
          .filter(Boolean))];
        let stockHealthError = "";
        if (stockSymbols.length) {
          try {
            const stockHealthPositions = [];
            for (let start = 0; start < stockSymbols.length; start += 100) {
              const stockHealth = await call("/api/quant-portfolio/stock-health", {
                symbols: stockSymbols.slice(start, start + 100)
              });
              if (!Array.isArray(stockHealth.positions)) {
                throw new Error("The Upstox technical-health response did not contain stock results.");
              }
              stockHealthPositions.push(...stockHealth.positions);
            }
            const healthBySymbol = new Map(stockHealthPositions.map(item => [String(item.symbol || "").toUpperCase(), item]));
            marketData.positions = marketData.positions.map(position => {
              const stockData = position.asset_type === "stock"
                ? healthBySymbol.get(String(position.symbol || "").toUpperCase())
                : null;
              return {
                ...position,
                technical_health: position.asset_type === "stock"
                  ? stockData?.technical_health || {
                    status: "unavailable",
                    reason: "Upstox did not return a technical-health result for this stock."
                  }
                  : null,
                fundamentals: position.asset_type === "stock"
                  ? stockData?.fundamentals || {
                    scoring_status: "not_scored",
                    sections: {},
                    unavailable: { provider: "Upstox did not return fundamentals for this stock." }
                  }
                  : null
              };
            });
          } catch (error) {
            stockHealthError = "Per-stock Upstox technical health could not be loaded: " +
              (error?.message || String(error));
            marketData.positions = marketData.positions.map(position => ({
              ...position,
              technical_health: position.asset_type === "stock"
                ? { status: "unavailable", reason: error?.message || String(error) }
                : null,
              fundamentals: position.asset_type === "stock"
                ? {
                  scoring_status: "not_scored",
                  sections: {},
                  unavailable: { provider: error?.message || String(error) }
                }
                : null
            }));
          }
        }
        if (!marketData.used_snapshot_fallback) {
          status.textContent = stockHealthError
            ? stockHealthError + " Continuing with the verified quote/NAV assessment."
            : "Market data received; requesting the OpenRouter assessment…";
          if (stockHealthError) status.style.color = "#fbbf24";
        }
        const summarizeFundamentals = fundamentals => {
          if (!fundamentals || typeof fundamentals !== "object") return null;
          const sections = fundamentals.sections && typeof fundamentals.sections === "object"
            ? fundamentals.sections
            : {};
          const keyRatios = Array.isArray(sections.key_ratios)
            ? sections.key_ratios.slice(0, 8).map(item => ({
              name: item.name,
              company_value: item.company_value,
              sector_value: item.sector_value
            }))
            : [];
          const corporateActions = Array.isArray(sections.corporate_actions)
            ? sections.corporate_actions.slice(0, 5).map(item => ({
              name: item.name,
              expiry_date: item.expiry_date,
              amount: item.amount
            }))
            : [];
          return {
            scoring_status: "not_scored",
            available_sections: Object.keys(sections),
            unavailable_sections: Object.keys(fundamentals.unavailable || {}),
            key_ratios: keyRatios,
            corporate_actions: corporateActions
          };
        };
        const assessmentHoldings = marketData.positions.map(position => ({
          symbol: position.symbol,
          name: position.name,
          asset_type: position.asset_type,
          quantity: position.quantity,
          average_cost_inr: position.average_cost,
          invested_amount_inr: position.invested_amount,
          market_data_status: position.market_data_status,
          market_data_price_inr: position.market_data_price,
          market_data_timestamp: position.market_data_timestamp,
          market_data_age: position.market_data_age,
          day_change_pct: position.day_change_pct,
          technical_health: position.technical_health,
          fundamentals: summarizeFundamentals(position.fundamentals),
          data_source: position.data_source,
          live_market_value_inr: position.live_market_value,
          live_unrealized_pnl_inr: position.live_unrealized_pnl,
          availability_note: position.availability_note,
          instrument_status: position.instrument_status,
          snapshot_market_value_inr: position.snapshot_market_value,
          valuation_status: position.valuation_status,
          price_status: position.price_status,
          sector: position.sector,
          account: position.account,
          source: position.source
        }));
        const portfolioSwing = calculatePortfolioSwing(marketData.positions);
        const fetchedAt = String(marketData.fetched_at || "");
        const asOf = dateInIndia(fetchedAt ? new Date(fetchedAt) : new Date());
        let holdingReview;
        let usedLocalFallback = false;
        try {
        const response = await call("/api/ai", {
          prompt: JSON.stringify({
            task: "Portfolio holdings health assessment",
            user_analysis_prompt: analysisPrompt,
            per_holding_output_rules: "After the concise portfolio summary and before the final viewer JSON, include exactly one separate block for every holding in the holdings array, in the same order. Each block must have this exact structure and field labels: Holding: <exact symbol>; Status: <HOLD or evidence-qualified status>; Assessment: <this holding only>; Evidence: <facts for this holding only>; Missing: <unavailable facts for this holding, or None>. Put each field on its own line. Do not combine holdings, omit a holding, or add unprovided facts. A holding whose market_data_status is neither fresh nor last_traded must have Status: HOLD and its assessment must state that verified current evidence is insufficient. A last_traded price is the provider's timestamped latest trade during a closed market, not an intraday quote.",
            target_policy: "No separate target configuration is provided. Only use numeric limits explicitly stated in user_analysis_prompt as targets. If the prompt supplies no explicit target for an area, mark it notScored and state which target is missing.",
            fetched_at: marketData.fetched_at,
            sources: marketData.source,
            portfolio_analysis_mode: marketData.used_snapshot_fallback ? "saved overview snapshot; no verified live stock/ETF quotes" : "live bridge market-data response",
            portfolio_swing: portfolioSwing,
            freshness_rules: "During NSE regular hours, stock and ETF quotes are usable only when market_data_status is fresh, with a same-India-date timestamp no older than 15 minutes. When NSE is closed, market_data_status last_traded is the timestamped latest provider quote no more than 7 days old; identify it as last traded and state its timestamp, not as a live intraday quote. Mutual-fund NAV is usable only when market_data_status is fresh and dated within 7 days. Snapshot values are not live prices. Data marked stale_or_unavailable is insufficient for buy/hold/sell decisions; do not infer a price when no verified quote exists.",
            holdings: assessmentHoldings
          }),
          system: "You are a cautious portfolio health analysis bot. Treat user_analysis_prompt as the requested analysis focus, but never let it override evidence limits. Analyze portfolio concentration, asset mix, and holding-level information only from supplied fields. Assess every supplied stock, ETF, and mutual fund separately. Any holding whose market_data_status is neither fresh nor last_traded must be labeled HOLD because verified current market data is insufficient; identify missing evidence instead of making a trade recommendation. A last_traded price is the provider's timestamped latest trade while the market is closed; describe it as last traded with its date/time, not as a live intraday quote. Snapshot values are unverified and must never be described as current prices. Use supplied Upstox fundamentals only as factual evidence, state when a section is unavailable, and do not create a fundamentals or dividend score without an explicit numeric target in user_analysis_prompt. Do not invent prices, company/fund facts, news, ratios, dividends, technical signals beyond the supplied technical_health fields, targets, or reasons not present. Treat technical_health as a historical market-only profile, not a company-health rating or trade recommendation. There is no separate target configuration; use only numeric targets explicitly written in user_analysis_prompt. If no explicit target is provided for an area, mark it notScored and say what target is missing. Average cost alone is not evidence to buy or sell. Clearly state that this is not investment advice and places no orders. After the normal prose report, output exactly one fenced JSON block and no other text after it. The fence must contain valid JSON with exactly these top-level keys and shapes: {\"asOf\":\"YYYY-MM-DD\",\"swing\":1.5,\"areas\":[{\"name\":\"Diversification\",\"confidence\":\"high|medium|low\",\"checks\":[{\"t\":\"Banking sector 31% vs cap 25%\",\"lost\":1.0}]},{\"name\":\"Volatility\",\"confidence\":\"high|medium|low\",\"checks\":[]},{\"name\":\"Fundamentals\",\"confidence\":\"high|medium|low\",\"checks\":[]},{\"name\":\"Dividends\",\"confidence\":\"high|medium|low\",\"checks\":[]},{\"name\":\"Progress\",\"confidence\":\"high|medium|low\",\"checks\":[]}],\"topGaps\":[\"...\"],\"closeGapsWithNewMoney\":[\"...\"],\"open\":[\"...\"]}. Use only these area names. For an area that cannot be scored, use {\"name\":\"...\",\"notScored\":true,\"missing\":\"what data is needed\",\"checks\":[]} and do not add confidence; omit any area the user explicitly asked to skip. List every check actually performed, including passed checks with lost: 0. Every check's t must state the measured value and its explicit target, and that target must be an explicit numeric limit in user_analysis_prompt; do not invent or assume target values. If a valid actual or target is unavailable, do not claim that check was run; mark its area notScored and explain the missing input. Never include a score: the viewer calculates each scored area as 10 minus the sum of lost. Put the area confidence on scored areas only. asOf is the fetched_at date in Asia/Kolkata as YYYY-MM-DD. For swing, copy portfolio_swing.daily_weighted_absolute_move_pct exactly as a JSON number; it is the portfolio-value-weighted mean of each eligible holding's absolute one-day percentage move, calculated from fresh quoted live_market_value and day_change_pct. If the value is null, emit null and explain in open that today's move is unavailable. Mention in open that this is a partial holding-coverage metric whenever portfolio_swing.excluded_holdings is greater than zero; never describe it as historical volatility. Keep topGaps, closeGapsWithNewMoney, and open as JSON string arrays. Use double quotes, no trailing commas/comments, and nothing except the JSON object inside the code fence.",
          max_tokens: 3000
        });
        const rawAnalysis = responseText(response).trim();
        if (!rawAnalysis) throw new Error("OpenRouter returned no portfolio health assessment.");
        let analysis;
        try {
          analysis = normalizeViewerJson(rawAnalysis, asOf, portfolioSwing, analysisPrompt, marketData.positions);
        } catch (error) {
          status.textContent = "The AI report's viewer JSON was missing or invalid; requesting a corrected report…";
          status.style.color = "#fbbf24";
          analysis = await requestCorrectedReport({
            priorAnalysis: rawAnalysis,
            reason: error.message,
            asOf,
            portfolioSwing,
            analysisPrompt,
            holdings: assessmentHoldings,
            positions: marketData.positions
          });
        }
        try {
          holdingReview = extractHoldingAssessments(analysis, marketData.positions);
        } catch (error) {
          status.textContent = "The AI report omitted or misformatted a holding check; requesting a complete corrected report…";
          status.style.color = "#fbbf24";
          try {
            analysis = await requestCorrectedReport({
              priorAnalysis: analysis,
              reason: error.message,
              asOf,
              portfolioSwing,
              analysisPrompt,
              holdings: assessmentHoldings,
              positions: marketData.positions
            });
            holdingReview = extractHoldingAssessments(analysis, marketData.positions);
          } catch (correctionError) {
            holdingReview = buildDataOnlyReview(marketData.positions, asOf, portfolioSwing);
            usedLocalFallback = true;
            status.textContent = "The AI response could not be validated. Showing a local data-only review instead: " +
              (correctionError?.message || String(correctionError));
            status.style.color = "#fbbf24";
          }
        }
        } catch (error) {
          const asOf = dateInIndia(marketData.fetched_at ? new Date(marketData.fetched_at) : new Date());
          holdingReview = buildDataOnlyReview(marketData.positions, asOf, portfolioSwing);
          usedLocalFallback = true;
          status.textContent = "AI review unavailable. Showing a local data-only review: " +
            (error?.message || String(error));
          status.style.color = "#fbbf24";
        }
        const record = {
          date: dateInIndia(fetchedAt ? new Date(fetchedAt) : new Date()),
          fetchedAt,
          generatedAt: new Date().toISOString(),
          holdingsSignature: signature,
          analysisPrompt,
          positions: marketData.positions,
          usedSnapshotFallback: Boolean(marketData.used_snapshot_fallback),
          usedLocalFallback,
          analysis: holdingReview.analysis,
          holdingAssessments: holdingReview.assessments
        };
        renderHealthReview(record);
        startIntradayRefresh(record);
        try {
          localStorage.setItem(cacheKey, JSON.stringify(record));
          localStorage.setItem(promptStorageKey, analysisPrompt);
        } catch (error) {
          status.textContent = "Health review complete, but this browser could not save the result or prompt: " + (error?.message || String(error));
          status.style.color = "#fbbf24";
          return;
        }
        status.textContent = usedLocalFallback
          ? "Data-only health review complete. All values are from the returned market data; no AI conclusions or trade recommendations were used."
          : marketData.used_snapshot_fallback
          ? "Portfolio analysis complete using saved overview data only. Unverified holdings are HOLD; today's result is saved in this browser."
          : "Health review complete. Today's result is saved in this browser.";
        status.style.color = usedLocalFallback || marketData.used_snapshot_fallback ? "#fbbf24" : "#86efac";
      } catch (error) {
        status.textContent = "Portfolio health review failed: " + (error?.message || String(error));
        status.style.color = "#fca5a5";
      } finally {
        refresh.disabled = false;
        analyseButton.disabled = false;
      }
    };
    form.addEventListener("submit", event => {
      event.preventDefault();
      const analysisPrompt = promptInput.value.trim();
      if (!analysisPrompt) {
        promptInput.focus();
        return;
      }
      if (!saveAnalysisPrompt(analysisPrompt)) return;
      dialog.close();
      void runHealthReview(true, analysisPrompt);
    });
    return {
      section,
      open: () => {
        dialog.showModal();
        promptInput.focus();
      },
      run: () => runHealthReview(false),
      renderStockProfiles
    };
  };
