"use strict";

window.ledgerITOSAI = ({ content, element, button, inputField, addActions, call, showError, getLatestDailyResult }) => {
    content.appendChild(element("h2", "Three-AI Buy/Sell Debate", "font-size:18px;margin:0 0 6px"));
    content.appendChild(element("p", "Enter a stock symbol. A BUY advocate and a SELL advocate assess the available research data; a judge weighs both sides and returns BUY, SELL, or HOLD. Informational only—no orders are placed.", "color:#fbbf24;white-space:normal;margin:0 0 12px"));
    const lastDebateSymbolKey = "ledger.itos.aiDebateLastSymbol.v1";
    let rememberedSymbol = "";
    try { rememberedSymbol = localStorage.getItem(lastDebateSymbolKey) || ""; }
    catch (error) { showError(new Error("Saved AI Bot symbol could not be loaded: " + (error?.message || String(error)))); }
    const symbol = inputField("Stock symbol", "text", rememberedSymbol);
    symbol.input.maxLength = 30;
    symbol.input.placeholder = "For example: INFY";
    symbol.input.setAttribute("aria-label", "Stock symbol for AI debate");
    content.appendChild(symbol.wrap);
    const debateStyles = document.createElement("style");
    debateStyles.textContent = "@media (max-width: 760px) { .ai-debate-grid { grid-template-columns: 1fr !important; grid-template-areas: 'buy' 'sell' 'judge' !important; } .ai-debate-grid > section { grid-area: auto !important; } }";
    content.appendChild(debateStyles);
    const debate = element("div", undefined, "display:grid;grid-template-columns:repeat(2,minmax(0,1fr));grid-template-areas:'buy judge' 'sell judge';gap:10px;margin-top:12px");
    debate.className = "ai-debate-grid";
    content.appendChild(debate);
    const responseText = response => Array.isArray(response.content)
      ? response.content.map(part => typeof part.text === "string" ? part.text : "").filter(Boolean).join("\\n")
      : JSON.stringify(response);
    const renderDebateResponse = (target, text) => {
      target.replaceChildren();
      let list = null;
      String(text || "").split(String.fromCharCode(10)).forEach(rawLine => {
        const line = rawLine.trim();
        if (!line) {
          list = null;
          return;
        }
        const verdict = line.match(/^VERDICT:\\s*(BUY|SELL|HOLD)\\b(.*)$/i);
        if (verdict) {
          list = null;
          const result = document.createElement("strong");
          result.textContent = "VERDICT: " + verdict[1].toUpperCase() + verdict[2];
          result.style.cssText = "display:block;margin:0 0 12px;padding:10px;border-radius:6px;background:#172b3b;color:#fbbf24;font-size:16px";
          target.appendChild(result);
          return;
        }
        const heading = line.match(/^(?:BUY|SELL)[ -]SIDE(?: POINT)? REVIEW:?$|^ARGUMENTS:?$/i);
        if (heading) {
          list = null;
          const sectionHeading = document.createElement("h4");
          sectionHeading.textContent = line.replace(/:$/, "");
          sectionHeading.style.cssText = "margin:12px 0 6px;color:#93c5fd;font-size:12px";
          target.appendChild(sectionHeading);
          return;
        }
        const point = line.match(/^(?:(\\d+)[.)]|(?:BUY|SELL)\\s*#?\\d+\\s*(?:[-:—]|$)|[-*•])\\s*(.*)$/i);
        if (point) {
          if (!list) {
            list = document.createElement("ol");
            list.style.cssText = "margin:0 0 10px;padding-left:22px;display:grid;gap:8px";
            target.appendChild(list);
          }
          const item = document.createElement("li");
          const judgement = point[2].match(/^\\[?(Supported|Partly supported|Unsupported|Unverifiable)\\]?:?\\s*/i);
          if (judgement) {
            const status = document.createElement("strong");
            status.textContent = judgement[1] + " — ";
            status.style.color = /unsupported|unverifiable/i.test(judgement[1]) ? "#fca5a5" : "#86efac";
            item.appendChild(status);
            item.appendChild(document.createTextNode(point[2].slice(judgement[0].length)));
          } else {
            item.textContent = point[2];
          }
          item.style.cssText = "padding-left:3px;color:#cbd5e1;white-space:pre-wrap;overflow-wrap:anywhere";
          list.appendChild(item);
          return;
        }
        list = null;
        const paragraph = document.createElement("p");
        paragraph.textContent = line;
        paragraph.style.cssText = "margin:0 0 8px;color:#cbd5e1;white-space:pre-wrap;overflow-wrap:anywhere";
        target.appendChild(paragraph);
      });
    };
    const debateCacheKey = "ledger.itos.aiDebateCache.v1";
    const debateCacheLimit = 10;
    const buySystem = "You are the BUY-side advocate in a market-research debate. Present 3 to 5 concise numbered points making the strongest evidence-based case for buying the requested symbol, using only the supplied data. For each point, state the evidence and any important limitation. Include assumptions, risks, and missing information where relevant. Never invent facts or prices, promise returns, or imply an order can be placed.";
    const sellSystem = "You are the SELL-side advocate in a market-research debate. Present 3 to 5 concise numbered points making the strongest evidence-based case for selling or avoiding the requested symbol, using only the supplied data. For each point, state the evidence and any important limitation. Include assumptions, risks, and missing information where relevant. Never invent facts or prices, promise returns, or imply an order can be placed.";
    const judgeSystem = "You are the neutral judge. Evaluate the BUY and SELL advocates fairly against the supplied research data; do not assume either argument is correct. Begin with exactly one line: VERDICT: BUY, VERDICT: SELL, or VERDICT: HOLD. Then respond point by point to every numbered argument from both advocates, labeling each Supported, Partly supported, Unsupported, or Unverifiable and briefly citing the supplied evidence or limitation. Conclude with which side's points are stronger, the key uncertainty, and what evidence could change the verdict. Use HOLD when evidence is insufficient or balanced. This is informational only and must not direct an automatic trade.";
    const getDebateCache = signature => {
      const records = JSON.parse(localStorage.getItem(debateCacheKey) || "[]");
      if (!Array.isArray(records)) throw new Error("Saved AI analysis cache is invalid.");
      const cached = records.find(record => record?.signature === signature);
      if (cached && ![cached.buyArgument, cached.sellArgument, cached.judgement].every(value => typeof value === "string")) {
        throw new Error("Saved AI analysis cache entry is invalid.");
      }
      return cached || null;
    };
    const saveDebateCache = record => {
      const records = JSON.parse(localStorage.getItem(debateCacheKey) || "[]");
      if (!Array.isArray(records)) throw new Error("Saved AI analysis cache is invalid.");
      const updated = [record, ...records.filter(item => item?.signature !== record.signature)].slice(0, debateCacheLimit);
      localStorage.setItem(debateCacheKey, JSON.stringify(updated));
    };
    const runThreeAIAnalysis = async (selectedSymbol, debateTarget, strategySignal = null, { forceRefresh = false, cacheOnly = false } = {}) => {
      const matchesSymbol = item => String(item?.symbol || "").trim().toUpperCase() === selectedSymbol;
      const stockRow = (Array.isArray(window.LEDGER_STOCK_DATA) ? window.LEDGER_STOCK_DATA : [])
        .find(matchesSymbol) || null;
      let research;
      if (strategySignal) {
        const strategyScreen = window.LEDGER_LIVE_STRATEGY_SCREEN || {};
        research = {
          symbol: selectedSymbol,
          strategy_screen: {
            strategy_name: strategyScreen.strategy_name,
            strategy_version: strategyScreen.strategy_version,
            session_date: strategyScreen.session_date,
            setup: strategySignal.setup,
            reason: strategySignal.reason,
            score: strategySignal.score,
            daily_close: strategySignal.latest_close,
            ema50: strategySignal.ema50,
            above_ema50_pct: strategySignal.above_ema50_pct
          },
          stock_data_row: stockRow
        };
      } else {
        const daily = getLatestDailyResult() ? {
          session_date: getLatestDailyResult().session_date,
          metrics: getLatestDailyResult().metrics || null,
          signals: (getLatestDailyResult().signals || []).filter(matchesSymbol),
          skipped: getLatestDailyResult().skipped?.[selectedSymbol] || null
        } : null;
        const screener = window.LEDGER_SCREENER_RESULT;
        const matchingScreenerRows = [
          ...(Array.isArray(screener?.candidates) ? screener.candidates : []),
          ...(Array.isArray(screener?.results) ? screener.results : [])
        ].filter(matchesSymbol);
        const holding = (Array.isArray(window.LEDGER_PORTFOLIO) ? window.LEDGER_PORTFOLIO : [])
          .find(matchesSymbol) || null;
        research = {
          symbol: selectedSymbol,
          latest_daily_analysis: daily,
          screener_summary: screener ? {
            sourceCount: screener.sourceCount,
            candidateCount: screener.candidateCount,
            appliedChecks: screener.appliedChecks,
            matching_rows: matchingScreenerRows
          } : null,
          stock_data_row: stockRow,
          portfolio_holding: holding
        };
      }
      const signature = JSON.stringify({ version: 1, research, prompts: [buySystem, sellSystem, judgeSystem] });
      const cached = forceRefresh ? null : getDebateCache(signature);
      const makeCard = label => {
        const card = element("section", undefined, "padding:12px;border:1px solid #263346;border-radius:8px;background:#0f1725");
        card.appendChild(element("h3", label, "font-size:14px;margin:0 0 8px;color:#e2e8f0"));
        const output = element("div", "Analyzing…", "color:#aab6c8;overflow-wrap:anywhere");
        card.appendChild(output);
        return { card, output };
      };
      const sellCard = makeCard("SELL-side advocate");
      const buyCard = makeCard("BUY-side advocate");
      const judgeCard = makeCard("Judgment · final verdict");
      buyCard.card.style.gridArea = "buy";
      sellCard.card.style.gridArea = "sell";
      judgeCard.card.style.cssText += ";grid-area:judge;align-self:center";
      debateTarget.replaceChildren();
      debateTarget.append(buyCard.card, sellCard.card, judgeCard.card);
      const showSavedStatus = text => judgeCard.output.appendChild(element("p", text, "margin:10px 0 0;color:#93c5fd;font-size:11px"));
      if (cached) {
        renderDebateResponse(buyCard.output, cached.buyArgument);
        renderDebateResponse(sellCard.output, cached.sellArgument);
        renderDebateResponse(judgeCard.output, cached.judgement);
        showSavedStatus("Saved analysis reused; research inputs are unchanged.");
        return true;
      }
      if (cacheOnly) {
        debateTarget.replaceChildren(element("p", "No saved analysis for these inputs yet. Run AI judgment to generate it.", "color:#aab6c8;margin:0;white-space:normal"));
        return false;
      }
      const ask = async (target, system, prompt) => {
        const response = await call("/api/ai", {
          prompt: JSON.stringify({ research, previous_arguments: prompt || null }),
          system,
          max_tokens: 1200
        });
        const text = responseText(response) || "The AI service returned no text.";
        renderDebateResponse(target.output, text);
        return text;
      };
      const buyArgument = await ask(buyCard, buySystem, null);
      const sellArgument = await ask(sellCard, sellSystem, buyArgument);
      const judgement = await ask(judgeCard, judgeSystem, { buy: buyArgument, sell: sellArgument });
      saveDebateCache({ signature, buyArgument, sellArgument, judgement });
      showSavedStatus("Analysis saved in this browser for unchanged inputs.");
      return false;
    };
    const latestStrategyScreen = window.LEDGER_LIVE_STRATEGY_SCREEN;
    const strategySignals = Array.isArray(latestStrategyScreen?.signals)
      ? latestStrategyScreen.signals.slice(0, 5)
      : [];
    const strategyAnalysis = element("section", undefined, "margin:14px 0;padding:14px;border:1px solid #263346;border-radius:10px;background:#0f1725");
    const strategyName = latestStrategyScreen?.strategy_name
      ? String(latestStrategyScreen.strategy_name) + " v" + String(latestStrategyScreen.strategy_version || "")
      : "No strategy screen yet";
    strategyAnalysis.appendChild(element("h3", "Strategy stock analysis · " + strategyName, "font-size:15px;margin:0 0 6px;color:#e2e8f0"));
    strategyAnalysis.appendChild(element(
      "p",
      strategySignals.length
        ? "Run the BUY/SELL debate and judge separately for each of the five stocks shown by the latest strategy screen. Analysis uses the displayed strategy metrics only; informational, not investment advice."
        : "Run a saved strategy screen first. Its five displayed matches will appear here for individual AI analysis.",
      "color:#aab6c8;margin:0 0 10px;white-space:normal"
    ));
    strategySignals.forEach(signal => {
      const selectedSymbol = String(signal?.symbol || "").trim().toUpperCase();
      if (!selectedSymbol) return;
      const card = element("article", undefined, "margin:8px 0;padding:12px;border:1px solid #344155;border-radius:8px;background:#090e18");
      card.appendChild(element("h4", selectedSymbol, "font-size:14px;margin:0 0 6px;color:#e2e8f0"));
      const displayedClose = Number(signal.latest_close);
      const displayedEma50 = Number(signal.ema50);
      const displayedAbovePct = Number(signal.above_ema50_pct);
      card.appendChild(element(
        "p",
        "Setup: " + String(signal.setup || "N/A") +
          " · Daily close: " + (Number.isFinite(displayedClose) ? displayedClose.toFixed(2) : "N/A") +
          (Number.isFinite(displayedEma50) ? " · EMA50: " + displayedEma50.toFixed(2) : "") +
          (Number.isFinite(displayedAbovePct) ? " · Above EMA: " + displayedAbovePct.toFixed(2) + "%" : ""),
        "color:#aab6c8;margin:0 0 8px;white-space:normal"
      ));
      const runButton = button("Run AI judgment", async event => {
        const analysisButton = event.currentTarget;
        const previousLabel = analysisButton.textContent;
        const forceRefresh = previousLabel === "Run again";
        analysisButton.disabled = true;
        analysisButton.textContent = "Analysis running…";
        try {
          await runThreeAIAnalysis(selectedSymbol, output, signal, { forceRefresh });
          analysisButton.textContent = "Run again";
        } catch (error) {
          showError(error, output);
        } finally {
          analysisButton.disabled = false;
          if (analysisButton.textContent === "Analysis running…") analysisButton.textContent = previousLabel;
        }
      });
      card.appendChild(runButton);
      const output = element("div", undefined, "margin-top:10px");
      card.appendChild(output);
      strategyAnalysis.appendChild(card);
      runThreeAIAnalysis(selectedSymbol, output, signal, { cacheOnly: true })
        .then(reused => { if (reused) runButton.textContent = "Run again"; })
        .catch(error => showError(error, output));
    });
    content.appendChild(strategyAnalysis);
    const debateButton = button("Run three-AI debate", async event => {
      const runButton = event.currentTarget;
      const previousLabel = runButton.textContent;
      const forceRefresh = previousLabel === "Run debate again";
      runButton.disabled = true;
      runButton.textContent = "Debate running…";
      try {
        const selectedSymbol = symbol.input.value.trim().toUpperCase();
        if (!selectedSymbol) throw new Error("Enter a stock symbol.");
        await runThreeAIAnalysis(selectedSymbol, debate, null, { forceRefresh });
        localStorage.setItem(lastDebateSymbolKey, selectedSymbol);
        runButton.textContent = "Run debate again";
      } catch (error) {
        showError(error, debate);
      } finally {
        runButton.disabled = false;
        if (runButton.textContent === "Debate running…") runButton.textContent = previousLabel;
      }
    });
    symbol.input.addEventListener("input", () => {
      const selectedSymbol = symbol.input.value.trim().toUpperCase();
      debateButton.textContent = "Run three-AI debate";
      if (!selectedSymbol) {
        debate.replaceChildren();
        return;
      }
      runThreeAIAnalysis(selectedSymbol, debate, null, { cacheOnly: true })
        .then(reused => { if (reused) debateButton.textContent = "Run debate again"; })
        .catch(error => showError(error, debate));
    });
    addActions([debateButton]);
    const restoreRememberedDebate = () => {
      if (!rememberedSymbol) return;
      runThreeAIAnalysis(rememberedSymbol.trim().toUpperCase(), debate, null, { cacheOnly: true })
        .then(reused => { if (reused) debateButton.textContent = "Run debate again"; })
        .catch(error => showError(error, debate));
    };
    if (rememberedSymbol) {
      restoreRememberedDebate();
      window.addEventListener("ledger-stock-data-updated", restoreRememberedDebate, { once: true });
    }
  };
