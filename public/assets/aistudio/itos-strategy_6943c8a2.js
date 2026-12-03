window.ledgerStrategyPrompts = {
  renderExplanation(strategy) {
    const section = document.createElement("section");
    section.setAttribute("aria-label", "Complete saved strategy details");
    section.style.cssText = "display:grid;gap:10px";
    const explanation = [];
    const humanize = value => String(value ?? "not specified")
      .replace(/[_-]+/g, " ")
      .replace(/\b\w/g, character => character.toUpperCase());
    const objectValue = value => value && typeof value === "object" && !Array.isArray(value) ? value : {};
    const appendParagraph = text => {
      if (text) explanation.push(text);
    };
    const definition = objectValue(strategy);
    const universe = objectValue(definition.universe).screen;
    const setups = Array.isArray(definition.setups)
      ? definition.setups.map(setup => typeof setup === "string" ? setup : setup?.name).filter(Boolean)
      : [];
    const regimes = objectValue(definition.regime_rules);
    const entry = objectValue(definition.entry_rules);
    const stop = objectValue(definition.stop_rules);
    const target = objectValue(definition.target_rules);
    const sizing = objectValue(definition.position_sizing);
    const limits = objectValue(definition.risk_limits);
    const time = objectValue(definition.time_stop);
    if (definition.screen_mode === "criteria_only" && definition.criteria_description) {
      appendParagraph(
        "Screens " + humanize(universe || "available") + " daily candles. " +
          String(definition.criteria_description) +
          " Results are ranked by how far the close is above the EMA. " +
          "Only constituent membership and enough valid daily candles are required. " +
          "Other entry, stop, sizing, and risk fields are not applied by this criteria-only screen."
      );
      if (Array.isArray(definition.assumptions) && definition.assumptions.length) {
        appendParagraph("Assumptions: " + definition.assumptions.join(" "));
      }
      appendParagraph("Research only; no orders placed.");
    } else {
    appendParagraph(
      "Scans " + humanize(universe || "available") +
        (setups.length ? " for " + setups.map(humanize).join(", ") + "." : " for the saved setups.")
    );
    const regimeDescriptions = {
      "full-risk": "full risk",
      "half-risk": "half risk",
      "no-new-longs": "no new long trades"
    };
    const regimeParts = [
      regimes.bull && "bull markets: " + (regimeDescriptions[regimes.bull] || humanize(regimes.bull)),
      regimes.neutral && "neutral markets: " + (regimeDescriptions[regimes.neutral] || humanize(regimes.neutral)),
      regimes.bear && "bear markets: " + (regimeDescriptions[regimes.bear] || humanize(regimes.bear))
    ].filter(Boolean);
    if (regimeParts.length) appendParagraph("Market rules: " + regimeParts.join("; ") + ".");
    if (entry.method || stop.method || target.method) {
      const entryText = entry.method === "buy-stop" ? "enter when price reaches its buy-stop trigger" : "use " + humanize(entry.method);
      const stopText = stop.method === "structure" ? "exit if the setup's structure stop is hit" : "use " + humanize(stop.method) + " stop";
      const targetText = target.method === "scale-trail"
        ? "take profits in stages, then trail the remainder"
        : target.method ? "use " + humanize(target.method) + " targets" : "";
      appendParagraph("Entry/exit: " + [entry.method && entryText, stop.method && stopText, targetText].filter(Boolean).join("; ") + ".");
    }
    if (sizing.method || sizing.risk_per_trade_pct != null || sizing.max_position_pct != null) {
      const sizeParts = [];
      if (sizing.risk_per_trade_pct != null) sizeParts.push("up to " + sizing.risk_per_trade_pct + "% equity risk per trade");
      if (sizing.max_position_pct != null) sizeParts.push("position size capped at " + sizing.max_position_pct + "%");
      if (sizeParts.length) appendParagraph("Risk: " + sizeParts.join("; ") + ".");
    }
    const limitParts = [
      limits.max_open_positions != null && "no more than " + limits.max_open_positions + " open positions",
      limits.max_total_open_risk_pct != null && "total open risk capped at " + limits.max_total_open_risk_pct + "%",
      limits.max_positions_per_sector != null && "no more than " + limits.max_positions_per_sector + " positions in one sector",
      limits.max_drawdown_pct != null && "a drawdown limit of " + limits.max_drawdown_pct + "%"
    ].filter(Boolean);
    if (limitParts.length) appendParagraph("Limits: " + limitParts.join("; ") + ".");
    if (time.sessions != null) {
      appendParagraph("Time exit after " + time.sessions + " sessions" +
        (time.no_progress_sessions != null ? ", or " + time.no_progress_sessions + " sessions without progress." : "."));
    }
    if (Array.isArray(definition.assumptions) && definition.assumptions.length) {
      appendParagraph("Assumptions: " + definition.assumptions.map(humanize).join("; ") + ".");
    }
    appendParagraph("Research only; no orders placed.");
    }
    const heading = document.createElement("h3");
    heading.textContent = "How this strategy works";
    heading.style.cssText = "font-size:14px;margin:12px 0 0;color:#e2e8f0";
    section.appendChild(heading);
    const paragraph = document.createElement("p");
    paragraph.textContent = explanation.join(" ");
    paragraph.style.cssText = "margin:0;padding:10px 12px;border:1px solid #263346;border-radius:8px;background:#0f1725;color:#cbd5e1;line-height:1.6;white-space:normal;overflow-wrap:anywhere";
    section.appendChild(paragraph);
    return section;
  },
  attachButterflyBuilder({ editor, inputField, selectField, button, showError }) {
    const section = document.createElement("section");
    section.style.cssText = "margin:10px 0;padding:14px;border:1px solid #263346;border-radius:10px;background:#0f1725";
    const heading = document.createElement("h3");
    heading.textContent = "Nifty 50 butterfly options settings";
    heading.style.cssText = "font-size:14px;margin:0 0 6px";
    const note = document.createElement("p");
    note.textContent = "Choose scenario and risk filters, then select an actual Upstox contract expiry in the saved strategy view. The expiry picker is limited to available expiries within one month.";
    note.style.cssText = "color:#aab6c8;margin:0 0 10px";
    section.append(heading, note);
    const name = inputField("Strategy name", "text", "Nifty Butterfly");
    const regime = selectField("Scenario regime", [
      ["AUTO", "Automatic market regime"],
      ["BULL", "Bullish"],
      ["BEAR", "Bearish"],
      ["NEUTRAL", "Neutral"]
    ]);
    const horizon = inputField("Maximum expiry horizon (days, up to 31)", "number", "31");
    horizon.input.min = "1";
    horizon.input.max = "31";
    horizon.input.step = "1";
    const loss = inputField("Maximum modeled loss per strategy (₹)", "number", "100000");
    loss.input.min = "1";
    loss.input.max = "100000000";
    loss.input.step = "1000";
    const openInterest = inputField("Minimum open interest per leg", "number", "5000");
    openInterest.input.min = "1";
    openInterest.input.step = "100";
    const debitRatio = inputField("Minimum reward:risk for debit structures", "number", "2");
    debitRatio.input.min = "0.01";
    debitRatio.input.max = "20";
    debitRatio.input.step = "0.1";
    const creditRatio = inputField("Minimum reward:risk for credit structures", "number", "0.4");
    creditRatio.input.min = "0.01";
    creditRatio.input.max = "20";
    creditRatio.input.step = "0.1";
    const fields = document.createElement("div");
    fields.style.cssText = "display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,220px),1fr));gap:8px";
    [name, regime, horizon, loss, openInterest, debitRatio, creditRatio]
      .forEach(item => fields.appendChild(item.wrap));
    section.appendChild(fields);
    section.appendChild(button("Generate butterfly definition", () => {
      try {
        const maxDays = Number(horizon.input.value);
        const maximumLoss = Number(loss.input.value);
        const minimumOpenInterest = Number(openInterest.input.value);
        const minDebitRatio = Number(debitRatio.input.value);
        const minCreditRatio = Number(creditRatio.input.value);
        if (!name.input.value.trim()) throw new Error("Enter a strategy name.");
        if (!Number.isInteger(maxDays) || maxDays < 1 || maxDays > 31) throw new Error("Expiry horizon must be from 1 to 31 days.");
        if (!Number.isFinite(maximumLoss) || maximumLoss <= 0 || maximumLoss > 100000000) throw new Error("Maximum loss must be between 1 and 100000000.");
        if (!Number.isInteger(minimumOpenInterest) || minimumOpenInterest < 1) throw new Error("Minimum open interest must be a positive whole number.");
        if (![minDebitRatio, minCreditRatio].every(value => Number.isFinite(value) && value > 0 && value <= 20)) {
          throw new Error("Reward:risk filters must be greater than zero and at most 20.");
        }
        editor.input.value = JSON.stringify({
          name: name.input.value.trim(),
          version: 1,
          strategy_type: "options_butterfly",
          options: {
            underlying: "NSE_INDEX|Nifty 50",
            regime: regime.input.value,
            max_expiry_days: maxDays,
            minimum_open_interest: minimumOpenInterest,
            maximum_loss: maximumLoss,
            minimum_reward_risk_debit: minDebitRatio,
            minimum_reward_risk_credit: minCreditRatio
          }
        }, null, 2);
      } catch (error) {
        showError(error);
      }
    }, true));
    return section;
  },
  async renderButterflyStrategy({
    strategy, content, field, button, call, showError, refreshStrategyNav, money, metricCard, element, reload
  }) {
    const options = strategy.options || {};
    const title = element("h2", strategy.name + " v" + strategy.version, "font-size:18px;margin:0");
    const header = element("div", undefined, "display:flex;justify-content:space-between;align-items:center;gap:12px;margin:0 0 8px");
    const editor = field("Options strategy definition (JSON)", JSON.stringify(strategy, null, 2), 16);
    editor.input.setAttribute("aria-label", "Editable options strategy definition JSON");
    editor.input.readOnly = true;
    const edit = button("Edit strategy", () => {
      const editing = edit.getAttribute("aria-pressed") !== "true";
      edit.textContent = editing ? "Finish editing" : "Edit strategy";
      edit.setAttribute("aria-pressed", String(editing));
      editor.input.readOnly = !editing;
      editor.wrap.style.display = editing ? "grid" : "none";
      editActions.style.display = editing ? "flex" : "none";
      if (editing) editor.input.focus();
    }, true);
    edit.setAttribute("aria-pressed", "false");
    edit.setAttribute("aria-controls", "saved-options-strategy-definition-json");
    header.append(title, edit);
    content.append(
      header,
      element("p", "Nifty 50 options butterfly strategy. This dedicated view uses actual Upstox expiries and never enters stock screening.", "color:#aab6c8;margin:0 0 12px"),
      element("p", `Regime: ${options.regime} · Maximum loss: ${money(options.maximum_loss)} · Minimum open interest: ${Number(options.minimum_open_interest).toLocaleString("en-IN")} · Expiry horizon: up to ${options.max_expiry_days} days`, "margin:0 0 12px;color:#cbd5e1")
    );
    const expiryLabel = element("label", "Available Upstox expiry (within saved horizon)", "display:grid;gap:5px;max-width:440px;color:#aab6c8");
    const expirySelect = document.createElement("select");
    expirySelect.setAttribute("aria-label", "Available Upstox expiry within one month");
    expirySelect.style.cssText = "padding:8px;background:#090e18;color:#e4e2dd;border:1px solid #344155;border-radius:6px";
    expirySelect.disabled = true;
    expiryLabel.appendChild(expirySelect);
    const status = element("p", "Loading actual Upstox expiry dates…", "margin:6px 0;color:#93c5fd");
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");
    const reviewOutput = element("div", undefined, "margin:12px 0");
    reviewOutput.setAttribute("aria-label", "Selected expiry butterfly review");
    const fourWeekSection = element("section", undefined, "margin:14px 0;padding:12px;border:1px solid #263346;border-radius:8px;background:#111827");
    fourWeekSection.setAttribute("aria-label", "Four-week butterfly analysis and AI debate");
    fourWeekSection.append(
      element("h3", "Four-week expiry analysis · Bull, Bear & Judge", "font-size:14px;margin:0 0 6px"),
      element("p", "Compare actual Upstox expiries within the next 28 days, then have three AI roles debate the expiry-by-expiry evidence. Research only; no orders are placed.", "color:#aab6c8;margin:0 0 10px")
    );
    const fourWeekStatus = element("p", "Load actual expiries before running the four-week analysis.", "color:#93c5fd;margin:6px 0");
    fourWeekStatus.setAttribute("role", "status");
    fourWeekStatus.setAttribute("aria-live", "polite");
    const fourWeekOutput = element("div", undefined, "display:grid;gap:10px;margin-top:10px");
    const fourWeekButton = button("Analyze next four weeks with 3 AI roles", async () => {
      fourWeekButton.disabled = true;
      fourWeekStatus.textContent = "Loading actual expiries and reviewing each option chain…";
      fourWeekOutput.replaceChildren();
      const failures = [];
      const reviews = [];
      try {
        const expiryResult = await call("/api/upstox/options-expiries?max_expiry_days=28");
        const expiries = Array.isArray(expiryResult.expiries) ? expiryResult.expiries : [];
        if (!expiries.length) throw new Error("Upstox returned no actual Nifty 50 expiries within the next 28 days.");
        const analysisWindow = expiryResult.as_of && expiryResult.through
          ? `Window: ${expiryResult.as_of} through ${expiryResult.through} (Asia/Kolkata). `
          : "";
        fourWeekStatus.textContent = analysisWindow + "Reviewing every actual Upstox expiry in this window separately…";
        const filters = {
          regime: options.regime,
          max_expiry_days: "28",
          maximum_loss: String(options.maximum_loss),
          minimum_open_interest: String(options.minimum_open_interest),
          minimum_reward_risk_debit: String(options.minimum_reward_risk_debit),
          minimum_reward_risk_credit: String(options.minimum_reward_risk_credit),
          refresh: "true"
        };
        for (const [index, expiry] of expiries.entries()) {
          fourWeekStatus.textContent = `Reviewing actual expiry ${index + 1} of ${expiries.length}: ${expiry.expiry}…`;
          try {
            const query = new URLSearchParams({ ...filters, expiry_date: expiry.expiry });
            reviews.push(await call("/api/upstox/options-health?" + query.toString()));
          } catch (error) {
            failures.push(`${expiry.expiry}: ${error?.message || String(error)}`);
          }
        }
        if (!reviews.length) throw new Error("No expiry review could be loaded. " + failures.join(" "));

        const roles = [
          {
            label: "Bull case",
            system: "You are the bullish options-research advocate for one specific Nifty 50 expiry. Make the strongest evidence-based case for or against the supplied butterfly candidates for this expiry only. Cite supplied fields, explain conditions and risks, and say when no candidate qualifies. Never invent evidence, predict certainty, or recommend placing an order."
          },
          {
            label: "Bear case",
            system: "You are the bearish options-research advocate for one specific Nifty 50 expiry. Make the strongest evidence-based case against the supplied butterfly candidates or explain why risk dominates for this expiry only. Cite supplied fields, identify missing evidence and risk, and say when a candidate remains viable despite the concerns. Never invent evidence or recommend placing an order."
          },
          {
            label: "Neutral judgement",
            system: "You are the neutral judge of a three-role Nifty 50 butterfly research debate for one specific expiry. Weigh both sides against only the supplied evidence for this expiry. Return exactly these labeled sections in this order: VERDICT: FAVORABLE, UNFAVORABLE, or INSUFFICIENT DATA; BEST CANDIDATE: exact structure and legs from the supplied data, or NONE; RESEARCH CONCLUSION: one plain-language sentence; REASONS: 2 or 3 numbered points citing supplied facts; KEY RISK: the main reason the analysis could be wrong; CONFIDENCE: LOW, MEDIUM, or HIGH, justified by the data coverage; WHAT WOULD CHANGE THIS VIEW: observable evidence needed. Define FAVORABLE as evidence supporting further research into that candidate, not an instruction to trade. Use UNFAVORABLE when supplied evidence weighs against all candidates. Use INSUFFICIENT DATA when evidence is missing, weak, or balanced; BEST CANDIDATE must then be NONE. Never use vague language in place of a verdict, invent evidence, or recommend placing an order."
          }
        ];
        const parseJudgeSections = text => {
          const labels = [
            "VERDICT",
            "BEST CANDIDATE",
            "RESEARCH CONCLUSION",
            "REASONS",
            "KEY RISK",
            "CONFIDENCE",
            "WHAT WOULD CHANGE THIS VIEW"
          ];
          const nextLabel = labels.join("|");
          const sections = {};
          labels.forEach(label => {
            const match = text.match(new RegExp(
              "(?:^|\\n)\\s*" + label + "\\s*:\\s*([\\s\\S]*?)(?=\\n\\s*(?:" + nextLabel + ")\\s*:|$)",
              "i"
            ));
            sections[label] = match?.[1]?.trim() || "";
          });
          const verdict = sections.VERDICT.match(/^(FAVORABLE|UNFAVORABLE|INSUFFICIENT DATA)\b/i)?.[1]?.toUpperCase() || "";
          const complete = Boolean(
            verdict &&
            sections["BEST CANDIDATE"] &&
            sections["RESEARCH CONCLUSION"] &&
            sections.REASONS &&
            sections["KEY RISK"] &&
            sections.CONFIDENCE &&
            sections["WHAT WOULD CHANGE THIS VIEW"]
          );
          return { ...sections, verdict, complete };
        };
        const renderJudgeSections = (target, sections) => {
          target.replaceChildren();
          const verdict = sections.verdict;
          const verdictBanner = element(
            "strong",
            verdict,
            "display:block;padding:10px 12px;border:1px solid " +
              (verdict === "FAVORABLE" ? "#15803d" : verdict === "UNFAVORABLE" ? "#be123c" : "#b45309") +
              ";border-radius:7px;background:" +
              (verdict === "FAVORABLE" ? "#052e16" : verdict === "UNFAVORABLE" ? "#4c0519" : "#451a03") +
              ";color:" + (verdict === "FAVORABLE" ? "#bbf7d0" : verdict === "UNFAVORABLE" ? "#fecdd3" : "#fde68a") +
              ";font-size:14px"
          );
          verdictBanner.setAttribute("role", "status");
          target.appendChild(verdictBanner);
          target.appendChild(element("p", verdict === "FAVORABLE"
            ? "Further research may be justified; this is not a trade instruction."
            : verdict === "UNFAVORABLE"
              ? "The supplied evidence weighs against these candidates."
              : "The evidence does not support a reliable conclusion.", "margin:8px 0;color:#cbd5e1"));
          [
            ["BEST CANDIDATE", sections["BEST CANDIDATE"]],
            ["RESEARCH CONCLUSION", sections["RESEARCH CONCLUSION"]],
            ["REASONS", sections.REASONS],
            ["KEY RISK", sections["KEY RISK"]],
            ["CONFIDENCE", sections.CONFIDENCE],
            ["WHAT WOULD CHANGE THIS VIEW", sections["WHAT WOULD CHANGE THIS VIEW"]]
          ].forEach(([label, value]) => {
            const item = element("p", undefined, "margin:7px 0;color:#cbd5e1;white-space:pre-wrap;overflow-wrap:anywhere");
            const heading = element("strong", label + ": ");
            heading.style.color = "#e2e8f0";
            item.append(heading, document.createTextNode(value));
            target.appendChild(item);
          });
        };
        let failedRoles = 0;
        let unclearVerdicts = 0;
        for (const [index, review] of reviews.entries()) {
          const expirySummary = {
            expiry: review.meta?.expiry,
            dte: review.meta?.dte,
            spot: review.meta?.spot,
            regime: review.health?.label,
            regime_score: review.health?.score,
            regime_coverage_pct: review.health?.coverage,
            expected_move: review.levels?.expected_move,
            support: review.oi?.support,
            resistance: review.oi?.resistance,
            max_pain: review.oi?.max_pain,
            candidates: (Array.isArray(review.results) ? review.results : []).map(candidate => ({
              structure: candidate.structure,
              legs: candidate.legs,
              maximum_profit: candidate.max_profit,
              maximum_loss: candidate.max_loss,
              reward_risk: candidate.rr,
              modeled_probability: candidate.pop,
              breakevens: candidate.breakevens
            }))
          };
          const weekSection = element("section", undefined, "display:grid;gap:8px;padding:12px;border:1px solid #344155;border-radius:8px;background:#0f1725");
          weekSection.setAttribute("aria-label", `Arguments for expiry ${expirySummary.expiry || index + 1}`);
          weekSection.append(
            element("h4", `${expirySummary.expiry || "Expiry unavailable"} · ${expirySummary.dte ?? "N/A"} DTE`, "font-size:13px;margin:0;color:#e2e8f0"),
            element("p", `Regime ${expirySummary.regime || "unavailable"} · score ${expirySummary.regime_score ?? "N/A"} · coverage ${expirySummary.regime_coverage_pct ?? "N/A"}% · spot ${money(expirySummary.spot)} · expected move ±${money(expirySummary.expected_move)}`, "color:#aab6c8;margin:0"),
            element("p", `Support / resistance ${money(expirySummary.support)} / ${money(expirySummary.resistance)} · max pain ${money(expirySummary.max_pain)} · ${expirySummary.candidates.length} candidate(s) passed saved filters`, "color:#aab6c8;margin:0")
          );
          fourWeekOutput.appendChild(weekSection);
          const prompt = "Assess only this actual Nifty 50 butterfly expiry. Treat the supplied expiry fields as the only evidence. Do not invent prices, events, Greeks, news, or probabilities; distinguish modeled estimates from observed Upstox data. If no candidates passed filters, say so clearly.\n\nExpiry review:\n" +
            JSON.stringify(expirySummary);
          const validateJudgeCandidate = sections => {
            const selected = sections["BEST CANDIDATE"];
            return expirySummary.candidates.length
              ? expirySummary.candidates.some(candidate =>
                  typeof candidate.legs === "string" &&
                  candidate.legs.trim() &&
                  selected.includes(candidate.legs.trim())
                )
              : /^NONE\b/i.test(selected);
          };
          const debateResults = [];
          for (const [roleIndex, role] of roles.entries()) {
            fourWeekStatus.textContent = `Expiry ${index + 1} of ${reviews.length} · ${role.label} (${roleIndex + 1} of ${roles.length})…`;
            const article = element("article", undefined, "padding:10px;border:1px solid #263346;border-radius:8px;background:#111827");
            article.appendChild(element("h5", role.label, "font-size:12px;margin:0 0 6px;color:#93c5fd"));
            const responseNode = element("div", "Analysis pending…", "margin:0;color:#cbd5e1;white-space:pre-wrap;overflow-wrap:anywhere");
            article.appendChild(responseNode);
            weekSection.appendChild(article);
            const judgePrompt = role.label === "Neutral judgement"
              ? prompt + "\n\nBull-side AI argument:\n" +
                (debateResults.find(result => result.label === "Bull case")?.text || "Unavailable; the Bull role failed.") +
                "\n\nBear-side AI argument:\n" +
                (debateResults.find(result => result.label === "Bear case")?.text || "Unavailable; the Bear role failed.") +
                "\nTreat these as claims to check, not as evidence."
              : prompt;
            try {
              let response = await call("/api/ai", { prompt: judgePrompt, system: role.system, max_tokens: 1600 });
              let text = Array.isArray(response.content)
                ? response.content.map(part => typeof part.text === "string" ? part.text : "").filter(Boolean).join("\n")
                : "";
              if (!text.trim()) throw new Error("AI returned no analysis text.");
              if (role.label === "Neutral judgement") {
                let sections = parseJudgeSections(text);
                sections.complete = sections.complete && validateJudgeCandidate(sections);
                if (!sections.complete) {
                  fourWeekStatus.textContent = `Expiry ${index + 1} of ${reviews.length} · asking Judge to clarify its verdict…`;
                  response = await call("/api/ai", {
                    prompt: judgePrompt + "\n\nYour previous answer did not meet the required format. Return all seven labeled sections exactly as requested. Start VERDICT with exactly FAVORABLE, UNFAVORABLE, or INSUFFICIENT DATA. Keep the conclusion direct and concise.",
                    system: role.system,
                    max_tokens: 1600
                  });
                  text = Array.isArray(response.content)
                    ? response.content.map(part => typeof part.text === "string" ? part.text : "").filter(Boolean).join("\n")
                    : "";
                  sections = parseJudgeSections(text);
                  sections.complete = sections.complete && validateJudgeCandidate(sections);
                }
                if (sections.complete) {
                  renderJudgeSections(responseNode, sections);
                  debateResults.push({ label: role.label, ok: true, text });
                } else {
                  renderJudgeSections(responseNode, {
                    verdict: "INSUFFICIENT DATA",
                    "BEST CANDIDATE": "NONE",
                    "RESEARCH CONCLUSION": "A reliable judgement could not be produced because the AI did not return all required evidence fields after a clarification retry.",
                    REASONS: "No candidate is selected. Rerun the four-week analysis after checking that the AI provider is available.",
                    "KEY RISK": "Treating an incomplete AI response as a recommendation.",
                    CONFIDENCE: "LOW — required reasoning was incomplete.",
                    "WHAT WOULD CHANGE THIS VIEW": "A complete Judge response with a verdict, candidate assessment, evidence, and risk."
                  });
                  const retry = button("Retry four-week analysis", () => fourWeekButton.click(), true);
                  retry.style.cssText += ";justify-self:start";
                  responseNode.appendChild(retry);
                  unclearVerdicts += 1;
                  debateResults.push({ label: role.label, ok: false, text });
                }
              } else {
                responseNode.textContent = text;
                debateResults.push({ label: role.label, ok: true, text });
              }
            } catch (error) {
              const message = error?.message || String(error);
              if (role.label === "Neutral judgement") {
                renderJudgeSections(responseNode, {
                  verdict: "INSUFFICIENT DATA",
                  "BEST CANDIDATE": "NONE",
                  "RESEARCH CONCLUSION": "The Judge request failed, so no reliable conclusion is available.",
                  REASONS: "No candidate is selected. Judge response error: " + message,
                  "KEY RISK": "Treating an unavailable analysis as a recommendation.",
                  CONFIDENCE: "LOW — the Judge response is unavailable.",
                  "WHAT WOULD CHANGE THIS VIEW": "A successful Judge response with complete evidence fields."
                });
                const retry = button("Retry four-week analysis", () => fourWeekButton.click(), true);
                retry.style.cssText += ";justify-self:start";
                responseNode.appendChild(retry);
                unclearVerdicts += 1;
              } else {
                responseNode.textContent = "Analysis unavailable: " + message;
                responseNode.style.color = "#fca5a5";
              }
              debateResults.push({ label: role.label, ok: false, error: message });
              failedRoles += 1;
            }
          }
        }
        fourWeekStatus.textContent = `${analysisWindow}${reviews.length} of ${expiries.length} actual expiries reviewed, with separate Bull, Bear, and Judge arguments for each expiry. ${failedRoles ? failedRoles + " AI request(s) failed. " : ""}${unclearVerdicts ? unclearVerdicts + " Judge response(s) had no clear verdict; rerun those analyses. " : ""}${!failedRoles && !unclearVerdicts ? "All per-expiry debates completed." : "Review affected expiry sections."}${failures.length ? " Partial expiry data: " + failures.join(" ") : ""}`;
      } catch (error) {
        fourWeekStatus.textContent = "Four-week analysis unavailable: " + (error?.message || String(error));
        showError(error);
      } finally {
        fourWeekButton.disabled = false;
      }
    }, true);
    fourWeekSection.append(fourWeekButton, fourWeekStatus, fourWeekOutput);
    const reviewButton = button("Load selected expiry review", async () => {
      if (!expirySelect.value) {
        status.textContent = "Select an available Upstox expiry first.";
        return;
      }
      reviewButton.disabled = true;
      status.textContent = "Loading selected option chain and payoff review…";
      try {
        const query = new URLSearchParams({
          regime: options.regime,
          expiry_date: expirySelect.value,
          max_expiry_days: String(options.max_expiry_days),
          maximum_loss: String(options.maximum_loss),
          minimum_open_interest: String(options.minimum_open_interest),
          minimum_reward_risk_debit: String(options.minimum_reward_risk_debit),
          minimum_reward_risk_credit: String(options.minimum_reward_risk_credit),
          refresh: "true"
        });
        const review = await call("/api/upstox/options-health?" + query.toString());
        reviewOutput.replaceChildren();
        const metrics = element("div", undefined, "display:flex;flex-wrap:wrap;gap:8px;margin:10px 0");
        metrics.append(
          metricCard("Market regime", review.health?.label || "Unavailable", `Score ${review.health?.score ?? "N/A"} · ${review.health?.coverage ?? 0}% coverage`),
          metricCard("Nifty 50 spot", money(review.meta?.spot), `${review.meta?.expiry || "Expiry unavailable"} · ${review.meta?.dte ?? "N/A"} DTE · lot ${review.meta?.lot_size ?? "N/A"}`),
          metricCard("Expected move", review.levels ? "±" + money(review.levels.expected_move) : "N/A", "Modeled one-standard-deviation expiry move"),
          metricCard("Support / resistance", review.oi ? `${money(review.oi.support)} / ${money(review.oi.resistance)}` : "N/A", `Max pain ${money(review.oi?.max_pain)}`)
        );
        reviewOutput.appendChild(metrics);
        const filters = review.filters || {};
        reviewOutput.appendChild(element("p", `Saved filters applied: minimum OI ${Number(filters.minimum_open_interest || 0).toLocaleString("en-IN")} · maximum loss ${money(filters.maximum_loss)} · minimum reward:risk ${filters.minimum_reward_risk_debit} debit / ${filters.minimum_reward_risk_credit} credit.`, "color:#aab6c8;margin:8px 0"));
        if (!window.ledgerOptionsHealthChart?.create) throw new Error("The shared options payoff chart is not available.");
        reviewOutput.appendChild(window.ledgerOptionsHealthChart.create(review));
        const candidates = Array.isArray(review.results) ? review.results : [];
        const list = element("div", undefined, "display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,220px),1fr));gap:8px;margin:10px 0");
        candidates.forEach(candidate => {
          const card = element("article", undefined, "padding:11px;border:1px solid #263346;border-radius:8px;background:#0f1725");
          card.append(
            element("h3", ({ call_fly: "Call butterfly", put_fly: "Put butterfly", iron_fly: "Iron butterfly" })[candidate.structure] || candidate.structure, "font-size:12px;margin:0 0 6px"),
            element("strong", candidate.legs),
            element("p", `Maximum profit ${money(candidate.max_profit)} · maximum loss ${money(candidate.max_loss)}`, "color:#aab6c8;margin:5px 0"),
            element("p", `Reward:risk ${candidate.rr} · modeled probability ${Number(candidate.pop * 100).toFixed(1)}% · breakevens ${candidate.breakevens}`, "color:#aab6c8;margin:5px 0")
          );
          list.appendChild(card);
        });
        if (!candidates.length) list.appendChild(element("p", "No butterfly scenario passed the saved risk filters for this expiry.", "color:#aab6c8"));
        reviewOutput.appendChild(list);
        (review.unavailable || []).forEach(message => reviewOutput.appendChild(element("p", message, "color:#fbbf24;margin:6px 0")));
        reviewOutput.appendChild(element("p", review.disclaimer || "Research only, not financial advice. Modeled results exclude trading costs and margin requirements.", "color:#aab6c8;margin:10px 0"));
        status.textContent = `Review loaded for ${review.meta?.expiry || expirySelect.value}.`;
      } catch (error) {
        status.textContent = "Options review unavailable: " + (error?.message || String(error));
        showError(error);
      } finally {
        reviewButton.disabled = false;
      }
    });
    reviewButton.disabled = true;
    const refresh = button("Refresh expiry list", async () => loadExpiries(), true);
    const expiryActions = element("div", undefined, "display:flex;flex-wrap:wrap;gap:7px;margin:8px 0");
    expiryActions.append(refresh, reviewButton);
    content.append(expiryLabel, expiryActions, status, reviewOutput, fourWeekSection);
    const editorActions = element("div", undefined, "display:flex;flex-wrap:wrap;gap:7px;margin:10px 0");
    editorActions.style.display = "none";
    editor.input.id = "saved-options-strategy-definition-json";
    editor.wrap.style.display = "none";
    content.appendChild(editor.wrap);
    const editActions = editorActions;
    const validate = button("Validate changes", async () => {
      try {
        const result = await call("/api/strategies/validate", { definition: JSON.parse(editor.input.value) });
        if (result.valid !== true || !result.strategy) throw new Error("The strategy validator did not confirm the definition.");
        editor.input.value = JSON.stringify(result.strategy, null, 2);
        status.textContent = "Options strategy definition is valid.";
      } catch (error) {
        showError(error);
      }
    });
    const save = button("Save next version", async () => {
      try {
        await call("/api/strategies/version", { name: strategy.name, definition: JSON.parse(editor.input.value) });
        await refreshStrategyNav();
        await reload(strategy.name);
      } catch (error) {
        showError(error);
      }
    });
    const remove = button("Delete strategy", async () => {
      if (!window.confirm("Delete all saved versions of " + strategy.name + "?")) return;
      try {
        await call("/api/strategies/" + encodeURIComponent(strategy.name), { confirm: true }, "DELETE");
        await refreshStrategyNav();
        content.replaceChildren(element("p", "Strategy deleted.", "color:#93c5fd"));
      } catch (error) {
        showError(error);
      }
    }, true);
    editorActions.append(validate, save, remove);
    content.appendChild(editorActions);

    async function loadExpiries() {
      expirySelect.disabled = true;
      reviewButton.disabled = true;
      status.textContent = "Loading actual Upstox expiry dates…";
      try {
        const result = await call("/api/upstox/options-expiries?max_expiry_days=" + encodeURIComponent(String(options.max_expiry_days)));
        const expiries = Array.isArray(result.expiries) ? result.expiries : [];
        expirySelect.replaceChildren();
        expiries.forEach(item => {
          const option = document.createElement("option");
          option.value = item.expiry;
          option.textContent = `${item.expiry} · ${item.dte} DTE${item.lot_size ? ` · lot ${item.lot_size}` : ""}`;
          expirySelect.appendChild(option);
        });
        expirySelect.disabled = !expiries.length;
        reviewButton.disabled = !expiries.length;
        status.textContent = expiries.length
          ? `${expiries.length} actual Upstox expiry date(s) available within ${options.max_expiry_days} days.`
          : "No Upstox expiry dates are available within the saved horizon.";
      } catch (error) {
        status.textContent = "Expiry dates unavailable: " + (error?.message || String(error));
        showError(error);
      }
    }

    await loadExpiries();
  },
  attachScreening({ content, strategies, field, button, call, showError, element, parse, resultsContainer, liveOnly = false }) {
    const strategy = strategies[0] || {};
    const section = element("section", undefined, "margin:12px 0;padding:14px;border:1px solid #263346;border-radius:10px;background:#0f1725");
    section.appendChild(element("h3", "Strategy-specific research", "font-size:15px;margin:0 0 5px;color:#e2e8f0"));
    section.appendChild(element(
      "p",
      strategy.screen_mode === "criteria_only"
      ? "Checks the saved daily-candle condition for Nifty 500 constituents using Upstox history. All qualifying matches are shown, ranked by distance above the 50-day EMA. Portfolio data, scoring, market-regime, liquidity, and circuit filters do not affect this criteria-only result. The screen runs once after 9:15 AM India time on weekdays while Ledger is open; BUY/SELL/Judge AI analysis runs automatically for the first five matches, with individual analysis available for the others. Research only; no orders are placed."
      : "Run the saved strategy against live Upstox quotes and daily candles for Nifty 500 constituents loaded from the Nifty Indices CSV, with the NSE CSV archive as fallback. All qualifying matches are shown, ranked by strategy score. The screen runs once after 9:15 AM India time on weekdays while Ledger is open; BUY/SELL/Judge AI analysis runs automatically for the first five matches, with individual analysis available for the others. Portfolio holdings, equity, and position-risk limits are not used. ASM/GSM restrictions, F&O ban, and corporate events are not checked. The first run may take several minutes while daily history is fetched and is cached for eight hours while the bridge stays running. Research only; no orders are placed.",
      "color:#aab6c8;margin:0 0 10px;white-space:normal"
    ));
    const snapshot = field("End-of-day screening snapshot (JSON)", JSON.stringify({
      session_date: "YYYY-MM-DD",
      session_index: 0,
      equity: null,
      screen_name: "",
      open_positions: [],
      market: {
        nifty_close: [],
        india_vix: [],
        breadth_above_50dma_pct: null,
        advance_decline_ratio: null
      },
      stocks: {}
    }, null, 2), 14);
    snapshot.input.setAttribute("aria-label", "End-of-day screening snapshot JSON");
    const snapshotFile = document.createElement("input");
    snapshotFile.type = "file";
    snapshotFile.accept = ".json,application/json";
    snapshotFile.setAttribute("aria-label", "Load end-of-day screening snapshot JSON");
    snapshotFile.style.cssText = "margin:8px 0;color:#aab6c8";
    snapshotFile.addEventListener("change", async () => {
      try {
        if (snapshotFile.files?.[0]) snapshot.input.value = await snapshotFile.files[0].text();
      } catch (error) {
        showError(error, section);
      }
    });
    if (!liveOnly) {
      section.append(snapshot.wrap, snapshotFile);
    }
    const cards = element("div", undefined, "display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:10px;margin-top:12px");
    if (!strategies.length) {
      cards.appendChild(element("p", "No saved strategies yet. Create and save a strategy below to make it available for screening.", "color:#aab6c8;white-space:normal"));
    }
    strategies.forEach(strategy => {
      const card = element("article", undefined, "min-width:0;padding:12px;border:1px solid #344155;border-radius:8px;background:#090e18");
      const setupNames = Array.isArray(strategy.setups)
        ? strategy.setups.map(setup => typeof setup === "string" ? setup : setup?.name).filter(Boolean)
        : [];
      card.appendChild(element("p", "Universe: " + (strategy.universe?.screen || "Not specified") + " · Setups: " + (setupNames.join(", ") || "Not specified"), "color:#aab6c8;margin:0 0 9px;white-space:normal;overflow-wrap:anywhere"));
      const results = resultsContainer || element("div");
      let stockDataScanStarted = false;
      let strategyScreenStarted = false;
      let resultsRevision = 0;
      const renderTable = (headers, rows) => {
        const table = element("table", undefined, "width:100%;border-collapse:collapse;font-size:12px");
        const head = element("thead");
        const headerRow = element("tr");
        headers.forEach(label => headerRow.appendChild(element("th", label, "padding:8px;text-align:left;border-bottom:1px solid #344155;color:#aab6c8")));
        head.appendChild(headerRow);
        const body = element("tbody");
        rows.forEach(values => {
          const row = element("tr");
          values.forEach(value => row.appendChild(element("td", String(value ?? "—"), "padding:8px;border-bottom:1px solid #263346;color:#cbd5e1")));
          body.appendChild(row);
        });
        table.append(head, body);
        results.appendChild(table);
      };
      const showHoldings = () => {
        const holdings = Array.isArray(window.LEDGER_PORTFOLIO) ? window.LEDGER_PORTFOLIO : [];
        const stocks = holdings.filter(item =>
          ["stock", "stocks", "cnc", "equity"].includes(String(item.assetType || item.asset_type || "").toLowerCase()) &&
          String(item.symbol || "").trim()
        );
        if (stocks.length) {
          results.appendChild(element("p", "No StockData analysis rows are available. These are portfolio holdings only, not screened candidates.", "color:#fcd34d;margin:8px 0"));
          renderTable(
            ["Holding", "Quantity", "Price"],
            stocks.slice(0, 25).map(item => [item.symbol, item.quantity ?? "—", item.livePrice ?? item.price ?? "—"])
          );
          return;
        }
        results.appendChild(element("p", "No StockData rows or stock holdings are currently loaded.", "color:#aab6c8;margin:8px 0"));
      };
      const loadStockDataScan = async () => {
        if (!resultsContainer || strategyScreenStarted) return;
        if (!resultsContainer.isConnected) {
          window.removeEventListener("ledger-stock-data-updated", loadStockDataScan);
          return;
        }
        if (stockDataScanStarted) return;
        const stockData = Array.isArray(window.LEDGER_STOCK_DATA) ? window.LEDGER_STOCK_DATA : [];
        if (!stockData.length) {
          results.replaceChildren(element("h3", "Available stock matches", "font-size:14px;margin:0 0 6px;color:#e2e8f0"));
          if (!window.LEDGER_STOCK_DATA_READY) {
            results.appendChild(element("p", "Loading available StockData and portfolio holdings…", "color:#93c5fd;margin:8px 0"));
            return;
          }
          showHoldings();
          return;
        }
        stockDataScanStarted = true;
        const requestRevision = ++resultsRevision;
        results.replaceChildren(
          element("h3", "Best-effort StockData scan", "font-size:14px;margin:0 0 6px;color:#e2e8f0"),
          element("p", "Sorted by the existing StockData checks. This is not a strategy signal: the sheet does not include historical bars needed to validate entries, exits, or regime rules.", "color:#aab6c8;margin:0 0 8px;white-space:normal"),
          element("p", "Checking available stocks…", "color:#93c5fd;margin:8px 0")
        );
        try {
          const scan = await call("/api/screener/evaluate", { stockData, limit: 25 });
          const rows = Array.isArray(scan.results) ? scan.results : [];
          rows.sort((left, right) =>
            Number(right.passed || 0) - Number(left.passed || 0) ||
            Number(right.rs || 0) - Number(left.rs || 0) ||
            String(left.symbol || "").localeCompare(String(right.symbol || ""))
          );
          if (requestRevision !== resultsRevision || strategyScreenStarted || !results.isConnected) return;
          results.replaceChildren(
            element("h3", "Best-effort StockData scan", "font-size:14px;margin:0 0 6px;color:#e2e8f0"),
            element("p", "Sorted by the existing StockData checks. This is not a strategy signal: the sheet does not include historical bars needed to validate entries, exits, or regime rules.", "color:#aab6c8;margin:0 0 8px;white-space:normal"),
            element("p", rows.length + " stocks checked · " + (Number(scan.candidateCount) || 0) + " passed all " + (Number(scan.appliedChecks) || 16) + " checks", "color:#93c5fd;margin:8px 0")
          );
          if (rows.length) {
            renderTable(
              ["Stock", "Sector", "Checks passed"],
              rows.slice(0, 25).map(item => [
                item.name ? item.name + " (" + item.symbol + ")" : item.symbol,
                item.sector || "—",
                (Number(item.passed) || 0) + "/" + (Number(item.totalChecks) || 16)
              ])
            );
          } else {
            results.appendChild(element("p", "No stock rows with symbols were returned for screening.", "color:#aab6c8;margin:8px 0"));
          }
        } catch (error) {
          if (requestRevision !== resultsRevision || strategyScreenStarted || !results.isConnected) return;
          stockDataScanStarted = false;
          results.replaceChildren(element("h3", "Available stock matches", "font-size:14px;margin:0 0 6px;color:#e2e8f0"));
          showError(error, results);
        }
      };
      if (resultsContainer && liveOnly) {
        results.replaceChildren(
          element("h3", "Live Nifty 500 strategy results", "font-size:14px;margin:0 0 6px;color:#e2e8f0"),
          element("p", "Run the live screen above to see qualifying stocks here. Portfolio holdings are not shown as screened results.", "color:#aab6c8;margin:8px 0;white-space:normal")
        );
      } else if (resultsContainer) {
        window.addEventListener("ledger-stock-data-updated", loadStockDataScan);
        loadStockDataScan();
      };
      const prompts = [
        "You are the BUY-side advocate in a market-research debate. Present 3 to 5 concise numbered points making the strongest evidence-based case for buying the requested symbol, using only the supplied data. For each point, state the evidence and any important limitation. Include assumptions, risks, and missing information where relevant. Never invent facts or prices, promise returns, or imply an order can be placed.",
        "You are the SELL-side advocate in a market-research debate. Present 3 to 5 concise numbered points making the strongest evidence-based case for selling or avoiding the requested symbol, using only the supplied data. For each point, state the evidence and any important limitation. Include assumptions, risks, and missing information where relevant. Never invent facts or prices, promise returns, or imply an order can be placed.",
        "You are the neutral judge. Evaluate the BUY and SELL advocates fairly against the supplied research data; do not assume either argument is correct. Begin with exactly one line: VERDICT: BUY, VERDICT: SELL, or VERDICT: HOLD. Then respond point by point to every numbered argument from both advocates, labeling each Supported, Partly supported, Unsupported, or Unverifiable and briefly citing the supplied evidence or limitation. Conclude with which side's points are stronger, the key uncertainty, and what evidence could change the verdict. Use HOLD when evidence is insufficient or balanced. This is informational only and must not direct an automatic trade."
      ];
      const cacheKey = "ledger.itos.aiDebateCache.v1";
      const strategyKey = encodeURIComponent(String(strategy.name || "strategy")) + "." + String(strategy.version || 1);
      const screenStorageKey = "ledger.itos.strategyScreen.v1." + strategyKey;
      const screenRunKey = "ledger.itos.strategyScreenRun.v1." + strategyKey;
      let aiAnalysisRunning = false;
      let screenNeedsExpansion = false;
      const readCache = () => {
        const cached = JSON.parse(localStorage.getItem(cacheKey) || "[]");
        if (!Array.isArray(cached)) throw new Error("Saved AI analysis cache is invalid.");
        return cached;
      };
      const buildResearch = (signal, screen) => {
        const selectedSymbol = String(signal?.symbol || "").trim().toUpperCase();
        const stockRow = (Array.isArray(window.LEDGER_STOCK_DATA) ? window.LEDGER_STOCK_DATA : [])
          .find(item => String(item?.symbol || "").trim().toUpperCase() === selectedSymbol) || null;
        return {
          symbol: selectedSymbol,
          strategy_screen: {
            strategy_name: screen.strategy_name,
            strategy_version: screen.strategy_version,
            session_date: screen.session_date,
            setup: signal.setup,
            reason: signal.reason,
            score: signal.score,
            daily_close: signal.latest_close,
            ema50: signal.ema50,
            above_ema50_pct: signal.above_ema50_pct
          },
          stock_data_row: stockRow
        };
      };
      const findCachedDebate = (signal, screen) => {
        const signature = JSON.stringify({ version: 1, research: buildResearch(signal, screen), prompts });
        const record = readCache().find(item => item?.signature === signature);
        if (record && ![record.buyArgument, record.sellArgument, record.judgement].every(value => typeof value === "string")) {
          throw new Error("Saved AI analysis cache entry is invalid.");
        }
        return record || null;
      };
      const renderAnalysisText = (target, text, isJudge = false) => {
        target.replaceChildren();
        const lines = String(text || "").replace(/\*\*(.*?)\*\*/g, "$1").split(/\r?\n/);
        let list = null;
        if (isJudge) {
          const verdictLine = lines.find(line => /^\s*VERDICT:\s*(BUY|SELL|HOLD)\b/i.test(line));
          if (verdictLine) {
            const verdict = verdictLine.match(/^\s*VERDICT:\s*(BUY|SELL|HOLD)\b(.*)$/i);
            const banner = element("strong", "VERDICT: " + verdict[1].toUpperCase() + verdict[2], "display:block;margin:0 0 10px;padding:10px;border-radius:6px;background:#172b3b;font-size:15px");
            banner.style.color = verdict[1].toUpperCase() === "BUY" ? "#86efac" : verdict[1].toUpperCase() === "SELL" ? "#fca5a5" : "#fbbf24";
            target.appendChild(banner);
          }
        }
        lines.forEach(rawLine => {
          const line = rawLine.trim();
          if (!line || (isJudge && /^\s*VERDICT:\s*(BUY|SELL|HOLD)\b/i.test(line))) {
            list = null;
            return;
          }
          const heading = line.match(/^[#\s]*(BUY|SELL)(?:[- ]SIDE)?(?:\s+(?:POINTS?|ARGUMENTS?|REVIEW))?:?$/i);
          if (heading) {
            list = null;
            target.appendChild(element("h5", heading[1].toUpperCase() + " points", "margin:10px 0 5px;color:#93c5fd;font-size:12px"));
            return;
          }
          const point = line.match(/^(?:(\d+)[.)]|[-*•])\s+(.+)$/);
          if (point) {
            if (!list) {
              list = document.createElement("ol");
              list.style.cssText = "margin:0 0 8px;padding-left:22px;display:grid;gap:6px";
              target.appendChild(list);
            }
            const item = element("li", point[2], "padding-left:2px;color:#cbd5e1;white-space:pre-wrap;overflow-wrap:anywhere");
            list.appendChild(item);
            return;
          }
          list = null;
          target.appendChild(element("p", line, "margin:0 0 7px;color:#cbd5e1;white-space:pre-wrap;overflow-wrap:anywhere"));
        });
      };
      const runQualifiedStockAnalysis = async (signal, screen, output, forceRefresh = false) => {
        if (aiAnalysisRunning) throw new Error("Another AI analysis is still running. Please wait.");
        aiAnalysisRunning = true;
        try {
          const research = buildResearch(signal, screen);
          const signature = JSON.stringify({ version: 1, research, prompts });
          const records = readCache();
          const cached = forceRefresh ? null : records.find(record => record?.signature === signature);
          let buyArgument;
          let sellArgument;
          let judgement;
          if (cached) {
            if (![cached.buyArgument, cached.sellArgument, cached.judgement].every(value => typeof value === "string")) {
              throw new Error("Saved AI analysis cache entry is invalid.");
            }
            ({ buyArgument, sellArgument, judgement } = cached);
            output.status.textContent = "Restored saved analysis; inputs are unchanged.";
          } else {
            output.status.textContent = "Running BUY, SELL, and Judge analysis…";
            const ask = async (system, previousArguments) => {
              const response = await call("/api/ai", {
                prompt: JSON.stringify({ research, previous_arguments: previousArguments || null }),
                system,
                max_tokens: 1200
              });
              const text = Array.isArray(response.content)
                ? response.content.map(part => typeof part.text === "string" ? part.text : "").filter(Boolean).join("\n")
                : JSON.stringify(response);
              return text || "The AI service returned no text.";
            };
            buyArgument = await ask(prompts[0], null);
            sellArgument = await ask(prompts[1], buyArgument);
            judgement = await ask(prompts[2], { buy: buyArgument, sell: sellArgument });
            localStorage.setItem(cacheKey, JSON.stringify([
              { signature, buyArgument, sellArgument, judgement },
              ...records.filter(record => record?.signature !== signature)
            ].slice(0, 10)));
            output.status.textContent = "Analysis complete and saved in this browser.";
          }
          renderAnalysisText(output.results.buy, buyArgument);
          renderAnalysisText(output.results.sell, sellArgument);
          renderAnalysisText(output.results.judge, judgement, true);
          output.runButton.textContent = "Run analysis again";
        } finally {
          aiAnalysisRunning = false;
        }
      };
      const renderAnalysisCard = (signal, screen) => {
        const selectedSymbol = String(signal.symbol || "").trim().toUpperCase();
        const section = element("section", undefined, "margin:10px 0;padding:12px;border:1px solid #263346;border-radius:8px;background:#090e18");
        section.appendChild(element("h4", "AI analysis · " + selectedSymbol, "font-size:13px;margin:0 0 6px;color:#e2e8f0"));
        const status = element("p", "Analysis runs only when requested.", "color:#93c5fd;margin:0 0 8px;white-space:normal");
        section.appendChild(status);
        const resultGrid = element("div", undefined, "display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:8px");
        const resultOutputs = {};
        [["Judge · final verdict", "judge"], ["BUY advocate", "buy"], ["SELL advocate", "sell"]].forEach(([label, key]) => {
          const article = element("article", undefined, "padding:9px;border:1px solid #263346;border-radius:6px;background:#0f1725");
          article.appendChild(element("strong", label, "display:block;margin-bottom:6px;color:#cbd5e1"));
          const text = element("div", undefined, "color:#cbd5e1;font:11px Inter,Arial,sans-serif;line-height:1.55");
          text.appendChild(element("p", "No analysis yet.", "margin:0;color:#aab6c8"));
          article.appendChild(text);
          if (key === "judge") article.style.gridColumn = "1 / -1";
          resultGrid.appendChild(article);
          resultOutputs[key] = text;
        });
        section.appendChild(resultGrid);
        const output = { status, results: resultOutputs, runButton: null };
        const analyze = async forceRefresh => {
          output.runButton.disabled = true;
          try {
            await runQualifiedStockAnalysis(signal, screen, output, forceRefresh);
          } catch (error) {
            status.textContent = "Analysis failed: " + (error?.message || String(error)) + ". Use Run AI analysis to retry.";
            status.style.color = "#fca5a5";
          } finally {
            output.runButton.disabled = false;
          }
        };
        const runButton = button("Run AI analysis", async event => {
          const control = event.currentTarget;
          const previousLabel = control.textContent;
          control.textContent = "Analysis running…";
          await analyze(previousLabel === "Run analysis again");
        });
        output.runButton = runButton;
        output.analyze = analyze;
        section.append(runButton);
        try {
          const cached = findCachedDebate(signal, screen);
          if (cached) {
            renderAnalysisText(resultOutputs.buy, cached.buyArgument);
            renderAnalysisText(resultOutputs.sell, cached.sellArgument);
            renderAnalysisText(resultOutputs.judge, cached.judgement, true);
            status.textContent = "Saved analysis restored; inputs are unchanged.";
            runButton.textContent = "Run analysis again";
          }
        } catch (error) {
          status.textContent = "Saved analysis could not be restored: " + (error?.message || String(error));
          status.style.color = "#fca5a5";
        }
        output.section = section;
        return output;
      };
      const marketClock = () => {
        const parts = new Intl.DateTimeFormat("en-GB", {
          timeZone: "Asia/Kolkata",
          weekday: "short",
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
          hourCycle: "h23"
        }).formatToParts(new Date()).reduce((values, part) => {
          values[part.type] = part.value;
          return values;
        }, {});
        return {
          date: parts.year + "-" + parts.month + "-" + parts.day,
          weekday: parts.weekday,
          minutes: Number(parts.hour) * 60 + Number(parts.minute),
          seconds: Number(parts.second)
        };
      };
      const renderLiveScreen = record => {
        const screen = record.screen;
        const displayedSignals = screen.signals;
        const qualifiedCount = Number.isInteger(Number(record.qualifiedCount)) && Number(record.qualifiedCount) >= 0
          ? Number(record.qualifiedCount)
          : displayedSignals.length;
        const aiStatus = element("p", "Running automatic BUY/SELL/Judge analysis for the first five matches…", "color:#93c5fd;margin:6px 0;white-space:normal");
        window.LEDGER_LIVE_STRATEGY_SCREEN = screen;
        strategyScreenStarted = true;
        document.querySelectorAll("[data-ledger-strategy-link]").forEach(link => {
          if (link.dataset.ledgerStrategyName !== strategy.name ||
              link.dataset.ledgerStrategyVersion !== String(strategy.version)) return;
          const badge = link.querySelector("[data-ledger-strategy-count]");
          if (!badge) return;
          badge.textContent = String(qualifiedCount);
          badge.title = qualifiedCount + " qualifying stocks";
          link.setAttribute("aria-label", strategy.name + " · " + qualifiedCount + " qualifying stocks · v" + strategy.version);
          link.title = strategy.name + " · " + qualifiedCount + " qualifying stocks · v" + strategy.version;
        });
        results.replaceChildren(
          element(
            "p",
            (screen.criteria_only ? "EMA screen complete · " : "Live screen complete · ") + displayedSignals.length + " shown from " +
              qualifiedCount + " qualifying matches · " + Object.keys(record.skipped || {}).length +
              " excluded · " + (screen.criteria_only
                ? (Number(record.metadata?.daily_histories) || 0) + "/" + (Number(record.metadata?.constituents) || 0) + " daily histories"
                : (Number(record.metadata?.live_quotes) || 0) + "/" + (Number(record.metadata?.constituents) || 0) + " live quotes · " +
                  (Number(record.metadata?.daily_histories) || 0) + " daily histories"),
            "color:#93c5fd;margin:10px 0 6px;white-space:normal"
          ),
          element(
            "p",
            screen.criteria_only
              ? "Daily candles fetched " + String(record.metadata?.fetched_at || "at an unknown time") + ". Results match the close-above-50-EMA condition; no additional strategy filters are applied."
              : "Market data fetched " + String(record.metadata?.fetched_at || "at an unknown time") + ". ASM/GSM restrictions, F&O ban, and corporate events are not checked. Research only; no orders are placed.",
            "color:#aab6c8;margin:6px 0;white-space:normal"
          ),
          element("p", "Saved screen · " + String(record.savedAt || "date unavailable") + ".", "color:#93c5fd;margin:6px 0;white-space:normal"),
          aiStatus
        );
        if (record.blockedReason) results.appendChild(element("p", "Entries blocked: " + record.blockedReason, "color:#fca5a5;margin:6px 0;white-space:normal"));
        if (!displayedSignals.length) {
          results.appendChild(element(
            "p",
            screen.criteria_only
              ? "No stocks in the available Nifty 500 daily history closed above their 50-day EMA."
              : "No stocks qualified all configured strategy, market, and data-quality checks.",
            "color:#aab6c8;margin:6px 0;white-space:normal"
          ));
        }
        if (displayedSignals.length) {
          results.appendChild(element("h3", screen.criteria_only ? "Stocks closing above the 50-day EMA" : "Stocks that passed " + strategy.name, "font-size:14px;margin:12px 0 6px;color:#e2e8f0"));
          renderTable(
            screen.criteria_only
              ? ["Stock", "Daily close", "50-day EMA", "Above EMA"]
              : ["Stock", "Setup", "Score", "Trigger", "Stop", "Target 1", "Target 2"],
            displayedSignals.map(signal => screen.criteria_only
              ? [signal.symbol, Number(signal.latest_close).toFixed(2), Number(signal.ema50).toFixed(2), Number(signal.above_ema50_pct).toFixed(2) + "%"]
              : [signal.symbol, signal.setup, signal.score, signal.trigger, signal.stop, signal.target1, signal.target2])
          );
          const analysisCards = displayedSignals.map(signal => renderAnalysisCard(signal, screen));
          analysisCards.forEach(card => results.appendChild(card.section));
          const automaticAnalysisCards = analysisCards.slice(0, 5);
          void (async () => {
            for (const card of automaticAnalysisCards) await card.analyze(false);
            const failed = automaticAnalysisCards.some(card => card.status.textContent.startsWith("Analysis failed:"));
            aiStatus.textContent = failed
              ? "Automatic AI analysis finished with errors for the first five matches; review failed stocks and retry individually."
              : "Automatic AI analysis completed for " + automaticAnalysisCards.length + " of " + displayedSignals.length +
                " qualifying stocks. Use the individual buttons to analyze other matches.";
            aiStatus.style.color = failed ? "#fca5a5" : "#86efac";
          })();
        } else {
          aiStatus.textContent = "No qualifying stocks to analyze.";
        }
        if (Object.keys(record.skipped || {}).length) {
          const excluded = element("details", undefined, "margin:8px 0;color:#aab6c8");
          excluded.appendChild(element("summary", "Show excluded symbols and reasons"));
          excluded.appendChild(element("pre", JSON.stringify(record.skipped, null, 2), "white-space:pre-wrap;overflow-wrap:anywhere;padding:8px;background:#070b12;border-radius:6px"));
          results.appendChild(excluded);
        }
      };
      const runLiveScreen = async ({ automatic = false } = {}) => {
        strategyScreenStarted = true;
        const requestRevision = ++resultsRevision;
        const clock = marketClock();
        if (!automatic && !["Sat", "Sun"].includes(clock.weekday) && clock.minutes >= 9 * 60 + 15) {
          localStorage.setItem(screenRunKey, clock.date);
        }
        liveScreen.disabled = true;
        liveScreen.textContent = automatic ? "Market-open screen running…" : "Screening live market…";
        results.hidden = false;
        if (results.isConnected) {
          results.replaceChildren(element("p", "Fetching Nifty 500 constituents and Upstox market data…", "color:#93c5fd;white-space:normal"));
        }
        try {
          const result = await call("/api/swing/live-screen", {
            strategy_name: strategy.name,
            strategy_version: strategy.version
          });
          if (requestRevision !== resultsRevision) return;
          const signals = Array.isArray(result.signals) ? result.signals : [];
          const record = {
            savedAt: new Date().toISOString(),
            qualifiedCount: Number(result.metrics?.qualified_count) || signals.length,
            blockedReason: result.metrics?.blocked_reason || null,
            skipped: result.skipped && typeof result.skipped === "object" ? result.skipped : {},
            metadata: result.screen_metadata || {},
            screen: {
              strategy_name: strategy.name,
              strategy_version: strategy.version,
              session_date: result.session_date || result.screen_metadata?.fetched_at || null,
              criteria_only: strategy.screen_mode === "criteria_only",
              signals
            }
          };
          localStorage.setItem(screenStorageKey, JSON.stringify(record));
          screenNeedsExpansion = false;
          renderLiveScreen(record);
        } catch (error) {
          if (requestRevision !== resultsRevision) return;
          if (results.isConnected) {
            results.replaceChildren(
              element("h3", "Live screen not completed", "font-size:14px;margin:0 0 6px;color:#fecaca"),
              element("p", "No new screen was saved. The previous saved result remains available; check the bridge and rerun when ready.", "color:#aab6c8;margin:8px 0;white-space:normal")
            );
          }
          throw error;
        } finally {
          liveScreen.disabled = false;
          liveScreen.textContent = "Run live Nifty 500 screen";
        }
      };
      const liveScreen = button("Run live Nifty 500 screen", () => runLiveScreen().catch(error => showError(error, results)), true);
      card.appendChild(liveScreen);
      let marketScreenTimer = null;
      const scheduleMarketScreen = () => {
        if (marketScreenTimer !== null) window.clearTimeout(marketScreenTimer);
        marketScreenTimer = null;
        const clock = marketClock();
        if (["Sat", "Sun"].includes(clock.weekday)) {
          marketScreenTimer = window.setTimeout(scheduleMarketScreen, 60000);
          return;
        }
        let lastRunDate;
        try { lastRunDate = localStorage.getItem(screenRunKey); }
        catch (error) {
          showError(new Error("Automatic screen schedule could not be checked: " + (error?.message || String(error))), results);
          return;
        }
        if (clock.minutes >= 9 * 60 + 15 && (lastRunDate !== clock.date || screenNeedsExpansion)) {
          try { localStorage.setItem(screenRunKey, clock.date); }
          catch (error) {
            showError(new Error("Automatic screen could not record today's run state: " + (error?.message || String(error))), results);
            return;
          }
          runLiveScreen({ automatic: true }).catch(error => {
            if (results.isConnected) showError(new Error("Automatic market-open screen failed. Use Run live Nifty 500 screen to retry. " + (error?.message || String(error))), results);
          });
          return;
        }
        marketScreenTimer = window.setTimeout(scheduleMarketScreen, 60000);
      };
      try {
        const savedScreen = JSON.parse(localStorage.getItem(screenStorageKey) || "null");
        if (savedScreen?.screen?.strategy_name === strategy.name &&
            savedScreen.screen.strategy_version === strategy.version &&
            Array.isArray(savedScreen.screen.signals)) {
          screenNeedsExpansion = Number(savedScreen.qualifiedCount) > savedScreen.screen.signals.length;
          renderLiveScreen(savedScreen);
        }
      } catch (error) {
        showError(new Error("Saved strategy screen could not be restored: " + (error?.message || String(error))), results);
      }
      if (liveOnly) {
        scheduleMarketScreen();
        window.addEventListener("focus", scheduleMarketScreen);
        document.addEventListener("visibilitychange", () => {
          if (!document.hidden) scheduleMarketScreen();
        });
      }
      const screen = button("Screen with this strategy", async () => {
        strategyScreenStarted = true;
        const requestRevision = ++resultsRevision;
        screen.disabled = true;
        screen.textContent = "Screening…";
        results.hidden = false;
        results.replaceChildren(element("p", "Applying " + strategy.name + " v" + strategy.version + " to the supplied historical snapshot…", "color:#93c5fd;white-space:normal"));
        try {
          const payload = parse(snapshot.input, "End-of-day screening snapshot");
          if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
            throw new Error("The screening snapshot must be a JSON object.");
          }
          if (!payload.stocks || typeof payload.stocks !== "object" || Array.isArray(payload.stocks) || !Object.keys(payload.stocks).length) {
            throw new Error("Add at least one symbol with historical bars and feature scores to the snapshot's stocks object.");
          }
          payload.screen_name = strategy.universe.screen;
          const result = await call("/api/swing/daily", {
            payload,
            strategy_name: strategy.name,
            strategy_version: strategy.version
          });
          if (requestRevision !== resultsRevision || !results.isConnected) return;
          const signals = Array.isArray(result.signals) ? result.signals : [];
          const skipped = result.skipped && typeof result.skipped === "object" ? result.skipped : {};
          const metrics = result.metrics && typeof result.metrics === "object" ? result.metrics : {};
          results.replaceChildren();
          results.appendChild(element("p", "Screen complete · " + signals.length + " candidates · " + Object.keys(skipped).length + " excluded", "color:#93c5fd;margin:10px 0 6px;white-space:normal"));
          if (metrics.blocked_reason) {
            results.appendChild(element("p", "Entries blocked: " + metrics.blocked_reason, "color:#fca5a5;margin:6px 0;white-space:normal"));
          }
          if (!signals.length) {
            results.appendChild(element("p", "No candidates passed this strategy's supplied-data, setup, regime, score, and risk checks.", "color:#aab6c8;margin:6px 0;white-space:normal"));
          }
          signals.forEach(signal => {
            const values = value => value == null ? "N/A" : String(value);
            results.appendChild(element(
              "p",
              signal.symbol + " · " + signal.setup + " · Score " + values(signal.score) +
                " · Trigger " + values(signal.trigger) + " · Stop " + values(signal.stop) +
                " · Targets " + values(signal.target1) + " / " + values(signal.target2),
              "margin:7px 0;padding:8px;border:1px solid #263346;border-radius:6px;color:#cbd5e1;white-space:normal;overflow-wrap:anywhere"
            ));
          });
          if (Object.keys(skipped).length) {
            const excluded = element("details", undefined, "margin:8px 0;color:#aab6c8");
            excluded.appendChild(element("summary", "Show excluded symbols and reasons"));
            excluded.appendChild(element("pre", JSON.stringify(skipped, null, 2), "white-space:pre-wrap;overflow-wrap:anywhere;padding:8px;background:#070b12;border-radius:6px"));
            results.appendChild(excluded);
          }
        } catch (error) {
          if (requestRevision !== resultsRevision || !results.isConnected) return;
          results.replaceChildren();
          showError(error, results);
        } finally {
          screen.disabled = false;
          screen.textContent = "Screen with this strategy";
        }
      }, true);
      if (!liveOnly) card.appendChild(screen);
      if (!resultsContainer) card.appendChild(results);
      cards.appendChild(card);
    });
    section.appendChild(cards);
    content.appendChild(section);
    return section;
  },
  attach({ content, editor, field, button, call, showError }) {
    const section = document.createElement("section");
    section.style.cssText = "margin:12px 0;padding:14px;border:1px solid #263346;border-radius:10px;background:#0f1725";
    section.appendChild(document.createElement("h3"));
    section.lastChild.textContent = "Create from a prompt";
    section.lastChild.style.cssText = "font-size:14px;margin:0 0 5px;color:#e2e8f0";
    const note = document.createElement("p");
    note.textContent = "Describe a new strategy in plain language. Ledger creates and validates an editable draft locally; no AI provider is used, and nothing is saved until you review and choose Save new v1.";
    note.style.cssText = "color:#aab6c8;margin:0 0 10px;white-space:normal";
    section.appendChild(note);

    const newName = field("New strategy name", "", 1);
    newName.input.maxLength = 100;
    newName.input.placeholder = "For example: Long-term trend pullback";
    section.appendChild(newName.wrap);
    const request = field("Describe the new strategy", "", 5);
    request.input.maxLength = 12000;
    request.input.placeholder = "Describe the market, setup, entry, exit, risk limits, and any constraints.";
    request.input.setAttribute("aria-label", "Describe the new strategy");
    section.appendChild(request.wrap);

    const examplesLabel = document.createElement("label");
    examplesLabel.textContent = "Prompt starting point";
    examplesLabel.style.cssText = "display:grid;gap:5px;max-width:620px;margin:8px 0;color:#aab6c8;font:600 11px Inter,Arial,sans-serif";
    const examples = document.createElement("select");
    examples.setAttribute("aria-label", "Prompt starting point");
    examples.style.cssText = "padding:8px;background:#090e18;color:#e4e2dd;border:1px solid #344155;border-radius:6px";
    [
      ["", "Choose an example…"],
      ["Create a trend-following strategy with pullback entries, a structural stop, staged exits, and explicit position and portfolio risk limits.", "Trend-following pullback"],
      ["Create a breakout strategy for my chosen universe. Include entry confirmation, an invalidation stop, profit-taking rules, and a time stop.", "Breakout with defined exits"],
    ].forEach(([value, label]) => {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = label;
      examples.appendChild(option);
    });
    examplesLabel.appendChild(examples);
    section.appendChild(examplesLabel);
    const exampleActions = document.createElement("div");
    exampleActions.style.cssText = "display:flex;gap:7px;margin:8px 0";
    const useExample = button("Use example", () => {
      if (examples.value) request.input.value = examples.value;
    }, true);
    exampleActions.appendChild(useExample);
    section.appendChild(exampleActions);

    const status = document.createElement("p");
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");
    status.style.cssText = "color:#93c5fd;margin:8px 0;white-space:pre-wrap";
    section.appendChild(status);

    const generate = button("Generate strategy draft", async () => {
      const description = request.input.value.trim();
      if (!description) {
        showError(new Error("Describe the new strategy first."));
        return;
      }
      if (!newName.input.value.trim()) {
        showError(new Error("Enter a name for the new strategy."));
        return;
      }

      generate.disabled = true;
      status.textContent = "Generating and validating a local draft…";
      try {
        const draft = await call("/api/strategies/draft", {
          request: description,
          strategy_name: newName.input.value.trim()
        });
        if (draft.valid !== true || !draft.strategy || typeof draft.strategy !== "object") {
          throw new Error("The local generator did not return a validated strategy definition.");
        }
        editor.input.value = JSON.stringify(draft.strategy, null, 2);
        const assumptions = Array.isArray(draft.strategy.assumptions) && draft.strategy.assumptions.length
          ? " Assumptions: " + draft.strategy.assumptions.join(" ")
          : "";
        status.textContent = "Local draft validated. Review the generated definition below, then choose Save new v1 when ready." + assumptions;
      } catch (error) {
        status.textContent = "";
        showError(error);
      } finally {
        generate.disabled = false;
      }
    });
    const generateActions = document.createElement("div");
    generateActions.style.cssText = "display:flex;flex-wrap:wrap;gap:7px;margin:10px 0";
    generateActions.appendChild(generate);
    section.appendChild(generateActions);
    content.appendChild(section);
  }
};
