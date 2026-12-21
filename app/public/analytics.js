(() => {
  "use strict";

  const SPRINT_TIMELINE_DATES = [
    { date: "2026-11-26", label: "Nov 26", tag: "Baseline", milestone: "PT4 1190" },
    { date: "2026-11-27", label: "Nov 27", tag: "D1" },
    { date: "2026-11-28", label: "Nov 28", tag: "D2" },
    { date: "2026-11-29", label: "Nov 29", tag: "D3" },
    { date: "2026-11-30", label: "Nov 30", tag: "D4 · BB5", milestone: "PT5 Target" },
    { date: "2026-12-01", label: "Dec 1", tag: "D5" },
    { date: "2026-12-02", label: "Dec 2", tag: "D6 · Cold" },
    { date: "2026-12-03", label: "Dec 3", tag: "D7 · BB6", milestone: "PT6 Target" },
    { date: "2026-12-04", label: "Dec 4", tag: "D8 · Taper" },
    { date: "2026-12-05", label: "Dec 5", tag: "EXAM DAY", milestone: "EXAM 08:00" },
  ];

  const matrixFilterState = new WeakMap();
  const facetExplorerState = new WeakMap();

  function esc(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function pct(num) {
    const n = Number(num);
    if (!Number.isFinite(n)) return 0;
    return Math.max(0, Math.min(100, Math.round(n)));
  }

  function accToPct(acc) {
    const n = Number(acc);
    if (!Number.isFinite(n)) return 0;
    return pct(n <= 1 ? n * 100 : n);
  }

  function hasNum(val) {
    return val !== null && val !== undefined && val !== "" && Number.isFinite(Number(val));
  }

  function shortDateLabel(isoDate) {
    const map = {
      "2026-11-26": "Nov 26",
      "2026-11-27": "Nov 27",
      "2026-11-28": "Nov 28",
      "2026-11-29": "Nov 29",
      "2026-11-30": "Nov 30",
      "2026-12-01": "Dec 1",
      "2026-12-02": "Dec 2",
      "2026-12-03": "Dec 3",
      "2026-12-04": "Dec 4",
      "2026-12-05": "Dec 5",
    };
    return map[isoDate] || String(isoDate || "");
  }

  function computeFallbackReadiness(snapshot) {
    const totals = snapshot?.totals || {};
    const diff = snapshot?.by_difficulty || {};
    const skillCoverage = totals.skills_total
      ? Math.round(((totals.skills_tested || 0) / totals.skills_total) * 100)
      : 0;
    const medMastery = accToPct(diff.medium?.accuracy || 0);
    const hardConv = accToPct(diff.hard?.accuracy || 0);
    const missRes = totals.miss_total
      ? Math.round(((totals.miss_resolved || 0) / totals.miss_total) * 100)
      : 100;
    const overPaceRate = totals.attempts ? (totals.over_pace_count || 0) / totals.attempts : 0;
    const pacingRes = Math.round(0.5 * missRes + 0.5 * Math.max(0, (1 - overPaceRate) * 100));
    const overall = Math.round(
      0.25 * skillCoverage + 0.35 * medMastery + 0.2 * hardConv + 0.2 * pacingRes
    );
    const label =
      overall >= 80 ? "Exam-Ready" : overall >= 60 ? "Building Momentum" : "Foundation Repair";
    return {
      overall_pct: overall,
      label,
      skill_coverage_pct: skillCoverage,
      medium_mastery_pct: medMastery,
      hard_conversion_pct: hardConv,
      pacing_and_resolution_pct: pacingRes,
    };
  }

  function statusBadgeClass(status) {
    if (status === "mastered") return "badge-ok";
    if (status === "weak") return "badge-danger";
    if (status === "building") return "badge-warn";
    return "";
  }

  function statusLabel(status) {
    if (status === "mastered") return "Mastered";
    if (status === "weak") return "Weak";
    if (status === "building") return "Building";
    return "Untested";
  }

  function buildFallbackSkillsList(snapshot) {
    const list = [];
    const seen = new Set();
    for (const w of snapshot?.weak_skills || []) {
      const key = `${w.domain}::${w.skill}`;
      seen.add(key);
      list.push({
        section: w.section || "RW",
        domain: w.domain,
        skill: w.skill,
        status: "weak",
        total_ok: w.total_ok || 0,
        total_n: w.total_n || 0,
        accuracy: w.accuracy || 0,
        avg_sec: w.avg_sec || 0,
        target_sec: w.section === "Math" ? 95 : 71,
        open_misses: w.open_misses || 0,
      });
    }
    for (const u of snapshot?.untested_skills || []) {
      const key = `${u.domain}::${u.skill}`;
      if (seen.has(key)) continue;
      seen.add(key);
      list.push({
        section: u.section || "RW",
        domain: u.domain,
        skill: u.skill,
        status: "untested",
        total_ok: 0,
        total_n: 0,
        accuracy: 0,
        avg_sec: 0,
        target_sec: u.section === "Math" ? 95 : 71,
        open_misses: u.open_misses || 0,
      });
    }
    return list;
  }

  // ---------------- 0. FATIGUE GUARDRAIL BANNER ----------------
  function renderFatigueGuardrail(containerEl, snapshot) {
    if (!containerEl) return;
    const fg = snapshot?.fatigue_guardrail;
    if (!fg) {
      containerEl.innerHTML = `<div class="card an-fatigue-card"><p class="muted" style="margin:0;">No fatigue guardrail telemetry available yet.</p></div>`;
      return;
    }

    const level = String(fg.level || "ok").toLowerCase();
    const theme =
      level === "stop"
        ? {
            bg: "var(--coral-soft, #fef2f2)",
            border: "var(--coral, #ef4444)",
            ink: "var(--coral-ink, #991b1b)",
            badgeClass: "badge-danger",
            badgeLabel: "STOP GUARDRAIL",
          }
        : level === "caution"
          ? {
              bg: "var(--amber-soft, #fffbeb)",
              border: "var(--amber, #f59e0b)",
              ink: "var(--amber-ink, #92400e)",
              badgeClass: "badge-warn",
              badgeLabel: "CAUTION",
            }
          : {
              bg: "var(--emerald-soft, #ecfdf5)",
              border: "var(--emerald, #10b981)",
              ink: "var(--emerald-ink, #065f46)",
              badgeClass: "badge-ok",
              badgeLabel: "CLEAR",
            };

    const todayText = hasNum(fg.today_attempts) ? `${Number(fg.today_attempts)} Qs` : "—";
    const fatigueText = hasNum(fg.fatigue) ? `${Number(fg.fatigue)}/5` : "—";
    const focusText = hasNum(fg.focus_score) ? `${Number(fg.focus_score)}/5` : "—";
    const sleepText = hasNum(fg.sleep_hours) ? `${Number(fg.sleep_hours)}h` : "—";

    const pills = [
      `Today: ${todayText}`,
      `Fatigue: ${fatigueText}`,
      `Focus: ${focusText}`,
      `Sleep: ${sleepText}`,
    ];

    containerEl.innerHTML = `
      <div class="card an-fatigue-card" style="background:${theme.bg};border:1px solid ${theme.border};border-left:5px solid ${theme.border};padding:14px 16px;">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;">
          <div style="flex:1 1 320px;min-width:0;">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:5px;">
              <span class="badge ${theme.badgeClass}">${esc(theme.badgeLabel)}</span>
              <strong style="font-size:0.98rem;color:${theme.ink};">${esc(fg.headline || "Fatigue & Volume Guardrail")}</strong>
            </div>
            ${
              fg.guidance
                ? `<p style="margin:0;font-size:0.86rem;line-height:1.45;color:var(--ink, #0f172a);">${esc(fg.guidance)}</p>`
                : ""
            }
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
            ${pills
              .map(
                (label) =>
                  `<span class="pill tabular" style="background:var(--surface,#ffffff);border-color:${theme.border};font-size:0.78rem;font-weight:600;">${esc(label)}</span>`
              )
              .join("")}
          </div>
        </div>
      </div>
    `;
  }

  // ---------------- 1. READINESS & DIFFICULTY MASTERY LADDER ----------------
  function renderReadinessAndLadder(containerEl, snapshot) {
    if (!containerEl) return;
    if (!snapshot) {
      containerEl.innerHTML = `<div class="card"><p class="muted">No analytics snapshot loaded yet.</p></div>`;
      return;
    }

    const r = snapshot.readiness || computeFallbackReadiness(snapshot);
    const dm = r.decay_model && typeof r.decay_model === "object" ? r.decay_model : null;
    const overallPct = pct(dm?.overall_pct ?? dm?.readiness_pct ?? r.overall_pct);
    const overallBadgeClass =
      overallPct >= 80 ? "badge-ok" : overallPct >= 60 ? "badge-warn" : "badge-danger";

    const masteryVal = pct(dm?.mastery_pct ?? dm?.masteryPct ?? r.medium_mastery_pct);
    const coverageVal = pct(dm?.coverage_pct ?? dm?.coveragePct ?? r.skill_coverage_pct);
    const reviewCurrencyVal = pct(
      dm?.review_currency_pct ?? dm?.reviewCurrencyPct ?? r.pacing_and_resolution_pct
    );
    const daysToExamVal = pct(
      dm?.exam_preparedness_pct ?? dm?.days_to_exam_pct ?? dm?.daysToExamPct ?? r.hard_conversion_pct
    );
    const daysRemaining = hasNum(dm?.days_to_exam ?? dm?.daysToExam ?? dm?.days_remaining)
      ? Number(dm?.days_to_exam ?? dm?.daysToExam ?? dm?.days_remaining)
      : null;
    const dueCardsCount = hasNum(dm?.due_cards ?? dm?.dueCards ?? snapshot?.fsrs_miss_due_count)
      ? Number(dm?.due_cards ?? dm?.dueCards ?? snapshot?.fsrs_miss_due_count)
      : 0;

    const streakObj = snapshot.streak && typeof snapshot.streak === "object" ? snapshot.streak : {};
    const reviewStreakDays = Number(
      streakObj.meaningful_current ?? streakObj.review_only_current ?? streakObj.current ?? 0
    );
    const longestStreakDays = Number(streakObj.longest ?? reviewStreakDays);

    const pt5Score = Number(
      snapshot?.benchmarks?.pt5 ?? snapshot?.totals?.pt5_score ?? 1280
    );
    const pt6Score = Number(
      snapshot?.benchmarks?.pt6 ?? snapshot?.totals?.pt6_score ?? 1360
    );

    const pillars = [
      {
        label: "Mastery",
        weight: dm ? "35%" : "",
        val: masteryVal,
        color: "var(--ok, var(--emerald, #10b981))",
      },
      {
        label: "Coverage",
        weight: dm ? "20%" : "",
        val: coverageVal,
        color: "var(--accent, var(--indigo, #3730a3))",
      },
      {
        label: "Review Currency / Decay",
        weight: dm ? "30%" : "",
        val: reviewCurrencyVal,
        color: "var(--cobalt, #2563eb)",
      },
      {
        label: daysRemaining !== null ? `Days to Exam (${daysRemaining}d left)` : "Days to Exam",
        weight: dm ? "15%" : "",
        val: daysToExamVal,
        color: "var(--warn, var(--amber, #f59e0b))",
      },
    ];

    const byDiff = snapshot.by_difficulty || {};
    const easy = byDiff.easy || { ok: 0, n: 0, accuracy: 0, avg_sec: 0 };
    const med = byDiff.medium || { ok: 0, n: 0, accuracy: 0, avg_sec: 0 };
    const hard = byDiff.hard || { ok: 0, n: 0, accuracy: 0, avg_sec: 0 };
    const medPct = accToPct(med.accuracy);
    const medGatePassed = Number(med.n || 0) > 0 && medPct >= 80;

    const ladderRows = [
      { key: "easy", label: "Easy", stat: easy, barColor: "var(--ok, var(--emerald, #10b981))" },
      { key: "medium", label: "Medium", stat: med, barColor: "var(--cobalt, #2563eb)" },
      { key: "hard", label: "Hard", stat: hard, barColor: "var(--warn, var(--amber, #f59e0b))" },
    ];

    containerEl.innerHTML = `
      <div class="an-readiness-ladder-grid" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:16px;">
        <div class="card an-readiness-card" style="margin-bottom:0;">
          <div class="card-header">
            <div>
              <h2>Decay-Aware Readiness</h2>
              <p class="muted">4-factor readiness (Mastery, Coverage, Review Currency / Decay, Days to Exam)</p>
            </div>
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;justify-content:flex-end;">
              <span class="badge badge-indigo tabular" title="Official Bluebook Practice 5 score">PT5: ${pt5Score}</span>
              <span class="badge badge-indigo tabular" title="Official Bluebook Practice 6 score">PT6: ${pt6Score}</span>
              <span class="badge ${reviewStreakDays > 0 ? "badge-ok" : "badge-warn"} tabular" title="Meaningful review-only streak (attempts or FSRS reviews)">
                Streak: ${reviewStreakDays}d${longestStreakDays > reviewStreakDays ? ` (best ${longestStreakDays}d)` : ""}
              </span>
              <span class="badge ${overallBadgeClass} tabular" style="font-size:0.86rem;padding:5px 11px;">
                ${overallPct}% · ${esc(r.label || "In Progress")}
              </span>
            </div>
          </div>
          <div class="an-pillars-list" style="display:flex;flex-direction:column;gap:11px;">
            ${pillars
              .map(
                (p) => `
                  <div class="an-pillar-row">
                    <div style="display:flex;justify-content:space-between;font-size:0.84rem;margin-bottom:4px;">
                      <strong>${esc(p.label)}${p.weight ? ` <span class="muted" style="font-weight:500;">(${esc(p.weight)})</span>` : ""}</strong>
                      <span class="tabular muted"><strong>${p.val}%</strong></span>
                    </div>
                    <div style="height:8px;border-radius:999px;background:var(--surface-alt,#f5f3ee);border:1px solid var(--border,#e2e8f0);overflow:hidden;">
                      <div style="height:100%;width:${p.val}%;background:${p.color};border-radius:999px;transition:width 0.3s ease;"></div>
                    </div>
                  </div>
                `
              )
              .join("")}
          </div>
          <div class="muted" style="margin-top:10px;font-size:0.76rem;display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;">
            <span>Review-only streak: counts days with &ge;1 attempt or FSRS review</span>
            <span class="tabular">Due FSRS reviews: <strong>${dueCardsCount}</strong></span>
          </div>
        </div>

        <div class="card an-ladder-card" style="margin-bottom:0;">
          <div class="card-header">
            <div>
              <h2>Difficulty Mastery Ladder</h2>
              <p class="muted">Hold Medium until &ge; 80% before pushing Hard sets</p>
            </div>
            <span class="badge ${medGatePassed ? "badge-ok" : "badge-warn"} tabular">
              &ge; 80% Medium Gate: ${medGatePassed ? `PASS (${medPct}%)` : `HOLD (${medPct}%)`}
            </span>
          </div>
          <div class="an-ladder-rows" style="display:flex;flex-direction:column;gap:12px;">
            ${ladderRows
              .map((row) => {
                const aPct = accToPct(row.stat.accuracy);
                const n = Number(row.stat.n || 0);
                const ok = Number(row.stat.ok || 0);
                const avgSec = Math.round(Number(row.stat.avg_sec || 0));
                return `
                  <div class="an-ladder-row">
                    <div style="display:flex;justify-content:space-between;align-items:center;font-size:0.84rem;margin-bottom:4px;">
                      <strong>${esc(row.label)}</strong>
                      <span class="tabular muted">
                        <strong>${n > 0 ? `${aPct}%` : "—"}</strong>
                        (${ok}/${n}) · ${avgSec}s avg
                      </span>
                    </div>
                    <div style="height:9px;border-radius:999px;background:var(--surface-alt,#f5f3ee);border:1px solid var(--border,#e2e8f0);overflow:hidden;">
                      <div style="height:100%;width:${n > 0 ? aPct : 0}%;background:${row.barColor};border-radius:999px;"></div>
                    </div>
                  </div>
                `;
              })
              .join("")}
          </div>
        </div>
      </div>
    `;
  }

  // ---------------- 1B. DOMAIN x DIFFICULTY HEATMAP ----------------
  function renderDomainDifficultyHeatmap(containerEl, snapshot, onDrillCell) {
    if (!containerEl) return;
    const rows = Array.isArray(snapshot?.domain_difficulty_matrix)
      ? snapshot.domain_difficulty_matrix
      : [];

    if (rows.length === 0) {
      containerEl.innerHTML = `<div class="card an-heatmap-card"><p class="muted" style="margin:0;">No domain-by-difficulty matrix data available yet.</p></div>`;
      return;
    }

    const difficulties = [
      { key: "easy", label: "Easy" },
      { key: "medium", label: "Medium" },
      { key: "hard", label: "Hard" },
    ];

    function cellStyleFor(n, accPct) {
      if (n <= 0) {
        return {
          bg: "var(--surface-alt, #f5f3ee)",
          ink: "var(--ink-muted, #475569)",
          border: "var(--border, #e2e8f0)",
        };
      }
      if (accPct >= 80) {
        return {
          bg: "var(--emerald-soft, #ecfdf5)",
          ink: "var(--emerald-ink, #065f46)",
          border: "var(--emerald, #10b981)",
        };
      }
      if (accPct >= 60) {
        return {
          bg: "var(--amber-soft, #fffbeb)",
          ink: "var(--amber-ink, #92400e)",
          border: "var(--amber, #f59e0b)",
        };
      }
      return {
        bg: "var(--coral-soft, #fef2f2)",
        ink: "var(--coral-ink, #991b1b)",
        border: "var(--coral, #ef4444)",
      };
    }

    containerEl.innerHTML = `
      <div class="card an-heatmap-card">
        <div class="card-header">
          <div>
            <h2>Domain &times; Difficulty Heatmap</h2>
            <p class="muted">8 College Board domains across Easy, Medium &amp; Hard — click any cell to launch a targeted drill</p>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
            <span class="badge badge-ok">&ge;80%</span>
            <span class="badge badge-warn">60–79%</span>
            <span class="badge badge-danger">&lt;60%</span>
          </div>
        </div>

        <div style="overflow-x:auto;">
          <table class="an-heatmap-table" style="width:100%;border-collapse:separate;border-spacing:0 6px;font-size:0.85rem;">
            <thead>
              <tr style="text-align:left;color:var(--ink-muted,#475569);font-size:0.75rem;text-transform:uppercase;letter-spacing:0.04em;">
                <th style="padding:4px 10px;">Domain</th>
                ${difficulties
                  .map((d) => `<th style="padding:4px 8px;text-align:center;">${esc(d.label)}</th>`)
                  .join("")}
              </tr>
            </thead>
            <tbody>
              ${rows
                .map((row) => {
                  const section = String(row.section || "RW");
                  const domain = String(row.domain || "");
                  return `
                    <tr>
                      <td style="padding:6px 10px;border-bottom:1px solid var(--border,#e2e8f0);vertical-align:middle;">
                        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                          <span class="badge ${section === "RW" ? "badge-blue" : "badge-navy"}">${esc(section)}</span>
                          <strong style="font-size:0.86rem;">${esc(domain)}</strong>
                        </div>
                      </td>
                      ${difficulties
                        .map((d) => {
                          const cell = row[d.key] || {};
                          const n = Number(cell.n || 0);
                          const ok = Number(cell.ok || 0);
                          const rawAcc = cell.acc !== undefined ? cell.acc : cell.accuracy;
                          const accPct = n > 0 ? accToPct(rawAcc !== undefined ? rawAcc : ok / n) : 0;
                          const avgSec = Math.round(Number(cell.avg_sec || 0));
                          const st = cellStyleFor(n, accPct);
                          const label = n > 0 ? `${ok}/${n} (${accPct}%)` : "—";
                          const sub = n > 0 ? `${avgSec}s` : "Drill";
                          return `
                            <td style="padding:4px 6px;border-bottom:1px solid var(--border,#e2e8f0);text-align:center;">
                              <button type="button"
                                      class="an-heatmap-cell-btn tabular"
                                      data-section="${esc(section)}"
                                      data-domain="${esc(domain)}"
                                      data-difficulty="${esc(d.key)}"
                                      title="Drill ${esc(section)} · ${esc(domain)} (${esc(d.label)})"
                                      style="width:100%;min-width:118px;padding:7px 10px;border-radius:9px;border:1px solid ${st.border};background:${st.bg};color:${st.ink};cursor:pointer;display:flex;flex-direction:column;align-items:center;gap:2px;font-family:inherit;font-size:0.82rem;transition:transform 0.12s ease;">
                                <strong style="line-height:1.2;">${esc(label)}</strong>
                                <span style="font-size:0.72rem;opacity:0.85;">${esc(sub)}</span>
                              </button>
                            </td>
                          `;
                        })
                        .join("")}
                    </tr>
                  `;
                })
                .join("")}
            </tbody>
          </table>
        </div>
      </div>
    `;

    containerEl.querySelectorAll(".an-heatmap-cell-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (typeof onDrillCell !== "function") return;
        onDrillCell({
          section: btn.getAttribute("data-section") || "RW",
          domain: btn.getAttribute("data-domain") || "",
          difficulty: btn.getAttribute("data-difficulty") || "medium",
        });
      });
    });
  }

  // ---------------- 1C. COLD RE-SOLVE TRANSFER & TRAJECTORY ----------------
  function renderColdTransferAndTrajectory(containerEl, snapshot) {
    if (!containerEl) return;
    if (!snapshot) {
      containerEl.innerHTML = `<div class="card"><p class="muted" style="margin:0;">No transfer or trajectory snapshot loaded yet.</p></div>`;
      return;
    }

    const transfer = snapshot.cold_resolve_transfer || {};
    const totals = snapshot.totals || {};
    const firstN = Number(transfer.first_pass_n || 0);
    const firstAccPct = firstN > 0 ? accToPct(transfer.first_pass_acc) : null;
    const coldN = Number(transfer.cold_n || 0);
    const coldOk = Number(transfer.cold_ok || 0);
    const coldAccPct = coldN > 0 ? accToPct(transfer.cold_acc) : null;

    const resolvedCount = Number(
      transfer.resolved_count !== undefined ? transfer.resolved_count : totals.miss_resolved || 0
    );
    const openCount = Number(
      transfer.open_count !== undefined ? transfer.open_count : totals.miss_open || 0
    );
    const totalMisses = resolvedCount + openCount;
    const resolvedPct = totalMisses > 0 ? Math.round((resolvedCount / totalMisses) * 100) : 100;

    const transferDelta =
      firstAccPct !== null && coldAccPct !== null ? coldAccPct - firstAccPct : null;
    const deltaText =
      transferDelta === null
        ? "—"
        : `${transferDelta > 0 ? "+" : ""}${transferDelta} pp vs 1st pass`;
    const deltaClass =
      transferDelta === null
        ? ""
        : transferDelta >= 0
          ? "badge-ok"
          : "badge-warn";

    const activeDays = (Array.isArray(snapshot.by_day) ? snapshot.by_day : []).filter(
      (d) => Number(d?.total_attempts || 0) > 0
    );

    containerEl.innerHTML = `
      <div class="card an-transfer-trajectory-card">
        <div class="card-header">
          <div>
            <h2>Cold Re-Solve Transfer &amp; Sprint Trajectory</h2>
            <p class="muted">Proof that missed questions convert into cold mastery, paired with daily sprint trend</p>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
            ${
              hasNum(totals.predicted_total)
                ? `<span class="badge badge-indigo tabular">Predicted: ${Number(totals.predicted_total)}</span>`
                : ""
            }
            ${
              hasNum(totals.bluebook_buffered_total)
                ? `<span class="badge tabular">BB Buffered: ${Number(totals.bluebook_buffered_total)}</span>`
                : ""
            }
          </div>
        </div>

        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:16px;">
          <div style="border:1px solid var(--border,#e2e8f0);border-radius:10px;padding:13px;background:var(--surface-alt,#f5f3ee);display:flex;flex-direction:column;gap:12px;">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
              <strong style="font-size:0.9rem;">Cold Re-Solve Transfer Proof</strong>
              <span class="badge ${deltaClass} tabular">${esc(deltaText)}</span>
            </div>

            <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
              <div style="border:1px solid var(--border,#e2e8f0);border-radius:9px;padding:10px;background:var(--surface,#ffffff);">
                <div class="muted" style="font-size:0.74rem;text-transform:uppercase;font-weight:700;">First-Pass Accuracy</div>
                <div class="tabular" style="font-size:1.25rem;font-weight:800;">${firstAccPct !== null ? `${firstAccPct}%` : "—"}</div>
                <div class="muted tabular" style="font-size:0.76rem;">${firstN} first-pass Qs</div>
              </div>
              <div style="border:1px solid var(--border,#e2e8f0);border-radius:9px;padding:10px;background:var(--surface,#ffffff);">
                <div class="muted" style="font-size:0.74rem;text-transform:uppercase;font-weight:700;">Cold Re-Solve Recovery</div>
                <div class="tabular" style="font-size:1.25rem;font-weight:800;color:var(--emerald-ink,#065f46);">${coldAccPct !== null ? `${coldAccPct}%` : "—"}</div>
                <div class="muted tabular" style="font-size:0.76rem;">${coldOk}/${coldN} cold re-solves</div>
              </div>
            </div>

            <div>
              <div style="display:flex;justify-content:space-between;align-items:center;font-size:0.82rem;margin-bottom:5px;">
                <strong>Resolved / Total Misses</strong>
                <span class="tabular muted"><strong>${resolvedCount} / ${totalMisses}</strong> (${resolvedPct}%) · ${openCount} open</span>
              </div>
              <div style="height:9px;border-radius:999px;background:var(--surface,#ffffff);border:1px solid var(--border,#e2e8f0);overflow:hidden;">
                <div style="height:100%;width:${resolvedPct}%;background:var(--ok,var(--emerald,#10b981));border-radius:999px;transition:width 0.3s ease;"></div>
              </div>
            </div>
          </div>

          <div style="border:1px solid var(--border,#e2e8f0);border-radius:10px;padding:13px;background:var(--surface-alt,#f5f3ee);display:flex;flex-direction:column;gap:10px;">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
              <strong style="font-size:0.9rem;">Day-by-Day Accuracy &amp; Volume Mini-Trend</strong>
              <span class="badge tabular">${activeDays.length} active day${activeDays.length === 1 ? "" : "s"}</span>
            </div>

            ${
              activeDays.length === 0
                ? `<p class="muted" style="margin:0;font-size:0.84rem;">No active sprint day attempts recorded yet.</p>`
                : `
                  <div style="display:flex;flex-direction:column;gap:9px;">
                    ${activeDays
                      .map((d) => {
                        const n = Number(d.total_attempts || 0);
                        const ok = Number(d.total_correct || 0);
                        const accP = accToPct(d.accuracy);
                        const barColor =
                          accP >= 80
                            ? "var(--ok, var(--emerald, #10b981))"
                            : accP >= 60
                              ? "var(--warn, var(--amber, #f59e0b))"
                              : "var(--err, var(--coral, #ef4444))";
                        const dayPrefix = hasNum(d.study_day) && Number(d.study_day) > 0 ? `D${Number(d.study_day)} · ` : "";
                        const rwSec = Math.round(Number(d.rw_avg_sec || 0));
                        const mathSec = Math.round(Number(d.math_avg_sec || 0));
                        return `
                          <div style="border:1px solid var(--border,#e2e8f0);border-radius:8px;padding:8px 10px;background:var(--surface,#ffffff);">
                            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:0.82rem;margin-bottom:4px;">
                              <span><strong>${esc(dayPrefix + shortDateLabel(d.local_date))}</strong></span>
                              <span class="tabular muted">
                                <strong>${accP}%</strong> (${ok}/${n}) · ${n} Qs${rwSec > 0 || mathSec > 0 ? ` · RW ${rwSec}s / M ${mathSec}s` : ""}
                              </span>
                            </div>
                            <div style="height:7px;border-radius:999px;background:var(--surface-alt,#f5f3ee);overflow:hidden;">
                              <div style="height:100%;width:${accP}%;background:${barColor};border-radius:999px;"></div>
                            </div>
                          </div>
                        `;
                      })
                      .join("")}
                  </div>
                `
            }
          </div>
        </div>
      </div>
    `;
  }

  // ---------------- 2. 29-SKILL MASTERY MATRIX ----------------
  function renderSkillMatrix(containerEl, snapshot, onDrillSkill) {
    if (!containerEl) return;
    const rawSkills =
      Array.isArray(snapshot?.all_skills) && snapshot.all_skills.length > 0
        ? snapshot.all_skills
        : buildFallbackSkillsList(snapshot);

    if (!matrixFilterState.has(containerEl)) {
      matrixFilterState.set(containerEl, { section: "all", status: "all" });
    }
    const filters = matrixFilterState.get(containerEl);

    const filtered = rawSkills.filter((s) => {
      if (filters.section !== "all" && s.section !== filters.section) return false;
      if (filters.status !== "all" && s.status !== filters.status) return false;
      return true;
    });

    const secButtons = [
      { id: "all", label: "All" },
      { id: "RW", label: "RW" },
      { id: "Math", label: "Math" },
    ];
    const statusButtons = [
      { id: "all", label: "All" },
      { id: "weak", label: "Weak" },
      { id: "untested", label: "Untested" },
      { id: "building", label: "Building" },
      { id: "mastered", label: "Mastered" },
    ];

    containerEl.innerHTML = `
      <div class="card an-skill-matrix-card">
        <div class="card-header">
          <div>
            <h2>29-Skill Mastery Matrix</h2>
            <p class="muted">Filter by section or mastery status and launch targeted 10-question Medium sets</p>
          </div>
          <span class="badge tabular">${filtered.length} / ${rawSkills.length} skills</span>
        </div>

        <div class="an-matrix-filters" style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:14px;">
          <div class="pill-filter-group" role="group" aria-label="Section filter">
            ${secButtons
              .map(
                (b) => `
                  <button type="button" class="filter-pill ${filters.section === b.id ? "active" : ""}" data-matrix-sec="${esc(b.id)}">
                    ${esc(b.label)}
                  </button>
                `
              )
              .join("")}
          </div>
          <div class="pill-filter-group" role="group" aria-label="Status filter">
            ${statusButtons
              .map(
                (b) => `
                  <button type="button" class="filter-pill ${filters.status === b.id ? "active" : ""}" data-matrix-status="${esc(b.id)}">
                    ${esc(b.label)}
                  </button>
                `
              )
              .join("")}
          </div>
        </div>

        <div class="an-matrix-table-wrap" style="overflow-x:auto;">
          <table class="an-matrix-table" style="width:100%;border-collapse:collapse;font-size:0.86rem;">
            <thead>
              <tr style="text-align:left;border-bottom:1px solid var(--border,#e2e8f0);color:var(--ink-muted,#475569);font-size:0.77rem;text-transform:uppercase;letter-spacing:0.04em;">
                <th style="padding:8px 10px;">Skill</th>
                <th style="padding:8px 10px;">Domain</th>
                <th style="padding:8px 10px;">Status</th>
                <th style="padding:8px 10px;">Accuracy</th>
                <th style="padding:8px 10px;">Avg / Target</th>
                <th style="padding:8px 10px;">Open Misses</th>
                <th style="padding:8px 10px;text-align:right;">Action</th>
              </tr>
            </thead>
            <tbody>
              ${
                filtered.length === 0
                  ? `<tr><td colspan="7" class="muted" style="padding:14px 10px;">No skills match the active filters.</td></tr>`
                  : filtered
                      .map((s) => {
                        const targetSec = Number(s.target_sec) > 0 ? Number(s.target_sec) : s.section === "Math" ? 95 : 71;
                        const avgSec = Math.round(Number(s.avg_sec || 0));
                        const totalN = Number(s.total_n || 0);
                        const totalOk = Number(s.total_ok || 0);
                        const accPct = accToPct(s.accuracy);
                        const overPace = totalN > 0 && avgSec > targetSec;
                        const openMisses = Number(s.open_misses || 0);
                        return `
                          <tr style="border-bottom:1px solid var(--border,#e2e8f0);">
                            <td style="padding:9px 10px;font-weight:600;">${esc(s.skill)}</td>
                            <td style="padding:9px 10px;">
                              <span class="badge ${s.section === "RW" ? "badge-blue" : "badge-navy"}" style="margin-right:4px;">${esc(s.section)}</span>
                              <span class="muted" style="font-size:0.82rem;">${esc(s.domain)}</span>
                            </td>
                            <td style="padding:9px 10px;">
                              <span class="badge ${statusBadgeClass(s.status)}">${esc(statusLabel(s.status))}</span>
                            </td>
                            <td class="tabular" style="padding:9px 10px;">
                              ${totalN > 0 ? `<strong>${accPct}%</strong> <span class="muted">(${totalOk}/${totalN})</span>` : `<span class="muted">0/0</span>`}
                            </td>
                            <td class="tabular" style="padding:9px 10px;${overPace ? "color:var(--err,var(--coral-ink,#991b1b));font-weight:700;" : ""}">
                              ${totalN > 0 ? `${avgSec}s / ${targetSec}s` : `— / ${targetSec}s`}
                            </td>
                            <td class="tabular" style="padding:9px 10px;">
                              ${openMisses > 0 ? `<span class="badge badge-warn">${openMisses}</span>` : `<span class="muted">0</span>`}
                            </td>
                            <td style="padding:9px 10px;text-align:right;">
                              <button type="button"
                                      class="btn btn-outline btn-xs an-drill-skill-btn"
                                      data-skill="${esc(s.skill)}"
                                      data-domain="${esc(s.domain)}"
                                      data-section="${esc(s.section)}">
                                Drill 10 Med
                              </button>
                            </td>
                          </tr>
                        `;
                      })
                      .join("")
              }
            </tbody>
          </table>
        </div>
      </div>
    `;

    containerEl.querySelectorAll("[data-matrix-sec]").forEach((btn) => {
      btn.addEventListener("click", () => {
        filters.section = btn.getAttribute("data-matrix-sec") || "all";
        renderSkillMatrix(containerEl, snapshot, onDrillSkill);
      });
    });

    containerEl.querySelectorAll("[data-matrix-status]").forEach((btn) => {
      btn.addEventListener("click", () => {
        filters.status = btn.getAttribute("data-matrix-status") || "all";
        renderSkillMatrix(containerEl, snapshot, onDrillSkill);
      });
    });

    containerEl.querySelectorAll(".an-drill-skill-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (typeof onDrillSkill !== "function") return;
        onDrillSkill({
          section: btn.getAttribute("data-section") || "RW",
          domain: btn.getAttribute("data-domain") || "",
          skill: btn.getAttribute("data-skill") || "",
          difficulty: "medium",
          count: 10,
        });
      });
    });
  }

  // ---------------- 3. 5-ARCHETYPE PACING, STAMINA & DISTRIBUTION ----------------
  function renderPacingDiagnostics(containerEl, snapshot) {
    if (!containerEl) return;
    const pacing = snapshot?.pacing_archetypes || {};
    const fastCorrect = Number(pacing.fast_correct || 0);
    const slowCorrect = Number(pacing.slow_correct || 0);
    const rushedMiss = Number(pacing.rushed_miss || 0);
    const timeTrap = Number(pacing.time_trap || 0);
    const normalMiss = Number(pacing.normal_miss || 0);
    const avgChanged = Number(pacing.avg_changed_answers || 0);
    const slowestSkills = Array.isArray(pacing.slowest_skills) ? pacing.slowest_skills : [];

    const quadrants = [
      {
        title: "Fast & Accurate",
        count: fastCorrect,
        desc: "Correct at or under target pace (71s RW / 95s Math)",
        badgeClass: "badge-ok",
      },
      {
        title: "Slow & Accurate",
        count: slowCorrect,
        desc: "Correct, but over target pace — tighten Desmos / skim speed",
        badgeClass: "badge-warn",
      },
      {
        title: "Rushed Miss",
        count: rushedMiss,
        desc: "Missed quickly (< 50% target) — impulse / skipped stem check",
        badgeClass: "badge-blue",
      },
      {
        title: "Fatal Time Trap",
        count: timeTrap,
        desc: "Over target pace AND missed — apply 45s bailout / Desmos rule",
        badgeClass: "badge-danger",
      },
      {
        title: "Normal-Pace Miss",
        count: normalMiss,
        desc: "Missed within normal pace window — conceptual or trap-choice error",
        badgeClass: "badge-indigo",
      },
    ];

    const ac = snapshot?.answer_change_stats || {};
    const wrongToRight = Number(ac.wrong_to_right || 0);
    const rightToWrong = Number(ac.right_to_wrong || 0);
    const wrongToWrong = Number(ac.wrong_to_wrong || 0);
    const trackedSwitches = Number(ac.tracked_switches || 0);

    const stamina = snapshot?.stamina_split || {};
    const firstN = Number(stamina.first_half_n || 0);
    const secondN = Number(stamina.second_half_n || 0);
    const firstAccPct = firstN > 0 ? accToPct(stamina.first_half_acc) : null;
    const secondAccPct = secondN > 0 ? accToPct(stamina.second_half_acc) : null;
    const firstAvgSec = Math.round(Number(stamina.first_half_avg_sec || 0));
    const secondAvgSec = Math.round(Number(stamina.second_half_avg_sec || 0));
    const accDeltaPp = hasNum(stamina.acc_delta_pp) ? Number(stamina.acc_delta_pp) : null;
    const hasFatigueDrop = accDeltaPp !== null && accDeltaPp <= -5;

    const dist = snapshot?.pacing_distribution || {};
    const distSections = [
      { key: "rw", label: "Reading & Writing", target: "71s", data: dist.rw || {} },
      { key: "math", label: "Math", target: "95s", data: dist.math || {} },
    ];
    const buckets = [
      { key: "under30", label: "<30s", color: "var(--emerald, #10b981)" },
      { key: "s30_60", label: "30–60s", color: "var(--cobalt, #2563eb)" },
      { key: "s60_95", label: "60–95s", color: "var(--amber, #f59e0b)" },
      { key: "over95", label: ">95s", color: "var(--coral, #ef4444)" },
    ];

    containerEl.innerHTML = `
      <div class="card an-pacing-card">
        <div class="card-header">
          <div>
            <h2>Pacing Diagnostics &amp; Time Traps</h2>
            <p class="muted">5-archetype speed-vs-accuracy breakdown, answer switches, stamina &amp; pacing buckets</p>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
            <span class="badge tabular">Avg Changed Answers: ${avgChanged.toFixed(2)} / Q</span>
            ${normalMiss > 0 ? `<span class="badge tabular">Normal-Pace Misses: ${normalMiss}</span>` : ""}
          </div>
        </div>

        <div class="an-quadrant-grid" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:10px;margin-bottom:16px;">
          ${quadrants
            .map(
              (q) => `
                <div class="an-quadrant-tile" style="border:1px solid var(--border,#e2e8f0);border-radius:10px;padding:11px;background:var(--surface-alt,#f5f3ee);display:flex;flex-direction:column;gap:6px;">
                  <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
                    <strong style="font-size:0.84rem;">${esc(q.title)}</strong>
                    <span class="badge ${q.badgeClass} tabular">${q.count}</span>
                  </div>
                  <span class="muted" style="font-size:0.77rem;line-height:1.4;">${esc(q.desc)}</span>
                </div>
              `
            )
            .join("")}
        </div>

        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:12px;margin-bottom:16px;">
          <div style="border:1px solid var(--border,#e2e8f0);border-radius:10px;padding:12px;background:var(--surface-alt,#f5f3ee);">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:10px;">
              <strong style="font-size:0.88rem;">Answer-Change Direction Breakdown</strong>
              <span class="badge tabular">Tracked Switches: ${trackedSwitches}</span>
            </div>
            <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;">
              <div style="border:1px solid var(--emerald,#10b981);border-radius:8px;padding:8px;background:var(--emerald-soft,#ecfdf5);text-align:center;">
                <div style="font-size:0.72rem;font-weight:700;color:var(--emerald-ink,#065f46);">Wrong &rarr; Right</div>
                <div class="tabular" style="font-size:1.1rem;font-weight:800;color:var(--emerald-ink,#065f46);">${wrongToRight}</div>
              </div>
              <div style="border:1px solid var(--coral,#ef4444);border-radius:8px;padding:8px;background:var(--coral-soft,#fef2f2);text-align:center;">
                <div style="font-size:0.72rem;font-weight:700;color:var(--coral-ink,#991b1b);">Right &rarr; Wrong</div>
                <div class="tabular" style="font-size:1.1rem;font-weight:800;color:var(--coral-ink,#991b1b);">${rightToWrong}</div>
              </div>
              <div style="border:1px solid var(--amber,#f59e0b);border-radius:8px;padding:8px;background:var(--amber-soft,#fffbeb);text-align:center;">
                <div style="font-size:0.72rem;font-weight:700;color:var(--amber-ink,#92400e);">Wrong &rarr; Wrong</div>
                <div class="tabular" style="font-size:1.1rem;font-weight:800;color:var(--amber-ink,#92400e);">${wrongToWrong}</div>
              </div>
            </div>
          </div>

          <div style="border:1px solid ${hasFatigueDrop ? "var(--coral,#ef4444)" : "var(--border,#e2e8f0)"};border-radius:10px;padding:12px;background:${hasFatigueDrop ? "var(--coral-soft,#fef2f2)" : "var(--surface-alt,#f5f3ee)"};">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
              <strong style="font-size:0.88rem;">Session Stamina Split (1st vs 2nd Half)</strong>
              <span class="badge ${hasFatigueDrop ? "badge-danger" : accDeltaPp !== null && accDeltaPp >= 0 ? "badge-ok" : "badge-warn"} tabular">
                Delta: ${accDeltaPp !== null ? `${accDeltaPp > 0 ? "+" : ""}${accDeltaPp.toFixed(1)} pp` : "—"}
              </span>
            </div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
              <div style="border:1px solid var(--border,#e2e8f0);border-radius:8px;padding:8px;background:var(--surface,#ffffff);">
                <div class="muted" style="font-size:0.73rem;font-weight:700;">1st Half (${firstN} Qs)</div>
                <div class="tabular" style="font-size:1.05rem;font-weight:800;">${firstAccPct !== null ? `${firstAccPct}%` : "—"} <span class="muted" style="font-size:0.78rem;font-weight:500;">· ${firstAvgSec}s avg</span></div>
              </div>
              <div style="border:1px solid var(--border,#e2e8f0);border-radius:8px;padding:8px;background:var(--surface,#ffffff);">
                <div class="muted" style="font-size:0.73rem;font-weight:700;">2nd Half (${secondN} Qs)</div>
                <div class="tabular" style="font-size:1.05rem;font-weight:800;">${secondAccPct !== null ? `${secondAccPct}%` : "—"} <span class="muted" style="font-size:0.78rem;font-weight:500;">· ${secondAvgSec}s avg</span></div>
              </div>
            </div>
            ${
              hasFatigueDrop
                ? `<div style="margin-top:8px;font-size:0.78rem;font-weight:700;color:var(--coral-ink,#991b1b);">Fatigue Drop Alert: Second-half accuracy dropped ${Math.abs(accDeltaPp).toFixed(1)} pp (&le; -5 pp threshold).</div>`
                : ""
            }
          </div>
        </div>

        <div style="border:1px solid var(--border,#e2e8f0);border-radius:10px;padding:12px;background:var(--surface-alt,#f5f3ee);margin-bottom:16px;">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:10px;">
            <strong style="font-size:0.88rem;">Pacing Distribution Buckets &amp; Time-Sink Counts</strong>
            <div style="display:flex;gap:8px;flex-wrap:wrap;font-size:0.74rem;">
              ${buckets
                .map(
                  (b) =>
                    `<span style="display:inline-flex;align-items:center;gap:4px;"><span style="width:8px;height:8px;border-radius:999px;background:${b.color};display:inline-block;"></span>${esc(b.label)}</span>`
                )
                .join("")}
            </div>
          </div>
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:10px;">
            ${distSections
              .map((sec) => {
                const d = sec.data;
                const counts = buckets.map((b) => Number(d[b.key] || 0));
                const total = counts.reduce((acc, v) => acc + v, 0);
                const sinkN = Number(d.time_sink_n || 0);
                return `
                  <div style="border:1px solid var(--border,#e2e8f0);border-radius:8px;padding:10px;background:var(--surface,#ffffff);">
                    <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;margin-bottom:7px;">
                      <strong style="font-size:0.83rem;">${esc(sec.label)} <span class="muted" style="font-weight:500;">(${esc(sec.target)} target)</span></strong>
                      <span class="badge ${sinkN > 0 ? "badge-danger" : "badge-ok"} tabular">Time Sinks (&gt;1.5x): ${sinkN}</span>
                    </div>
                    <div style="height:10px;border-radius:999px;background:var(--surface-alt,#f5f3ee);overflow:hidden;display:flex;margin-bottom:8px;">
                      ${buckets
                        .map((b, idx) => {
                          const w = total > 0 ? (counts[idx] / total) * 100 : 0;
                          return w > 0
                            ? `<div style="width:${w.toFixed(1)}%;background:${b.color};" title="${esc(b.label)}: ${counts[idx]}"></div>`
                            : "";
                        })
                        .join("")}
                    </div>
                    <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:4px;text-align:center;font-size:0.75rem;">
                      ${buckets
                        .map(
                          (b, idx) => `
                            <div style="padding:4px 2px;border-radius:6px;background:var(--surface-alt,#f5f3ee);">
                              <div class="muted">${esc(b.label)}</div>
                              <strong class="tabular">${counts[idx]}</strong>
                            </div>
                          `
                        )
                        .join("")}
                    </div>
                  </div>
                `;
              })
              .join("")}
          </div>
        </div>

        <div>
          <h3 style="margin:0 0 8px;font-size:0.9rem;">Slowest Skills vs Target</h3>
          ${
            slowestSkills.length === 0
              ? `<p class="muted" style="margin:0;">No tested skills pacing data recorded yet.</p>`
              : `
                <div style="display:flex;flex-direction:column;gap:8px;">
                  ${slowestSkills
                    .map((s) => {
                      const targetSec = Number(s.target_sec) > 0 ? Number(s.target_sec) : s.section === "Math" ? 95 : 71;
                      const avgSec = Math.round(Number(s.avg_sec || 0));
                      const ratioPct = Math.min(100, Math.round((avgSec / Math.max(1, targetSec * 1.5)) * 100));
                      const isOver = avgSec > targetSec;
                      return `
                        <div class="an-slow-skill-row" style="border:1px solid var(--border,#e2e8f0);border-radius:9px;padding:8px 11px;background:var(--card-bg,var(--surface,#ffffff));">
                          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:0.84rem;margin-bottom:4px;">
                            <span><strong>${esc(s.skill)}</strong> <span class="muted">(${esc(s.domain)})</span></span>
                            <span class="tabular ${isOver ? "badge badge-danger" : "muted"}">
                              ${avgSec}s vs ${targetSec}s target
                            </span>
                          </div>
                          <div style="height:6px;border-radius:999px;background:var(--surface-alt,#f5f3ee);overflow:hidden;">
                            <div style="height:100%;width:${ratioPct}%;background:${isOver ? "var(--err,var(--coral,#ef4444))" : "var(--accent,var(--indigo,#3730a3))"};border-radius:999px;"></div>
                          </div>
                        </div>
                      `;
                    })
                    .join("")}
                </div>
              `
          }
        </div>
      </div>
    `;
  }

  // ---------------- 4. 10-DAY SPRINT CALENDAR STRIP ----------------
  function renderSprintCalendarStrip(containerEl, snapshot) {
    if (!containerEl) return;
    const byDayMap = new Map();
    for (const row of snapshot?.by_day || []) {
      if (row && row.local_date) byDayMap.set(row.local_date, row);
    }

    const pt4Score = Number(snapshot?.benchmarks?.pt4 ?? 1190);
    const pt5Score = Number(snapshot?.benchmarks?.pt5 ?? snapshot?.totals?.pt5_score ?? 0);
    const pt6Score = Number(snapshot?.benchmarks?.pt6 ?? snapshot?.totals?.pt6_score ?? 0);
    const mockByDate = new Map();
    for (const run of snapshot?.mock_progression || []) {
      if (run && run.date && Number(run.total) > 0) {
        mockByDate.set(run.date, run);
      }
    }

    containerEl.innerHTML = `
      <div class="card an-sprint-card">
        <div class="card-header">
          <div>
            <h2>10-Day Sprint Timeline (Nov 26 – Dec 5)</h2>
            <p class="muted">Daily question volume, accuracy, sleep hours &amp; fatigue leading into Dec 5 Exam Day</p>
          </div>
          <span class="badge badge-indigo">Target Exam: Sat Dec 5, 08:00 AM</span>
        </div>
        <div class="an-sprint-strip" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(132px,1fr));gap:8px;">
          ${SPRINT_TIMELINE_DATES.map((slot) => {
            const row = byDayMap.get(slot.date);
            const isExam = slot.date === "2026-12-05";
            const totalQ = Number(row?.total_attempts || 0);
            const acc = totalQ > 0 ? `${accToPct(row.accuracy)}%` : "—";
            const sleep = row?.sleep_hours !== null && row?.sleep_hours !== undefined ? `${row.sleep_hours}h` : "—";
            const fatigueNum = row?.fatigue !== null && row?.fatigue !== undefined ? Number(row.fatigue) : null;
            const fatigueText = fatigueNum !== null && Number.isFinite(fatigueNum) ? `F${fatigueNum}/5` : "—";
            const fatigueClass =
              fatigueNum === null ? "" : fatigueNum <= 2 ? "badge-ok" : fatigueNum === 3 ? "badge-warn" : "badge-danger";

            const mockOnDay = mockByDate.get(slot.date);
            let milestoneText = slot.milestone || "";
            let milestoneDone = false;
            if (slot.date === "2026-11-26") {
              milestoneText = `PT4 ${pt4Score}`;
            } else if (slot.date === "2026-11-30" && (pt5Score > 0 || mockOnDay)) {
              milestoneText = `PT5 ${pt5Score || Number(mockOnDay?.total || 1280)} ✓`;
              milestoneDone = true;
            } else if (slot.date === "2026-12-03" && (pt6Score > 0 || mockOnDay)) {
              milestoneText = `PT6 ${pt6Score || Number(mockOnDay?.total || 1360)} ✓`;
              milestoneDone = true;
            }

            return `
              <div class="an-sprint-day ${isExam ? "an-sprint-exam-day" : ""}" style="border:1px solid ${isExam ? "var(--accent,var(--indigo,#3730a3))" : milestoneText ? "var(--cobalt,#2563eb)" : "var(--border,#e2e8f0)"};border-radius:10px;padding:10px;background:${isExam ? "var(--cobalt-soft,#eef2ff)" : "var(--surface-alt,#f5f3ee)"};display:flex;flex-direction:column;gap:5px;">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:4px;">
                  <strong style="font-size:0.8rem;">${esc(slot.label)}</strong>
                  <span class="badge ${isExam ? "badge-indigo" : ""}" style="font-size:0.68rem;padding:2px 6px;">${esc(slot.tag)}</span>
                </div>
                ${
                  milestoneText
                    ? `<div><span class="badge ${isExam ? "badge-indigo" : milestoneDone ? "badge-ok" : "badge-blue"}" style="font-size:0.68rem;padding:2px 6px;">${esc(milestoneText)}</span></div>`
                    : ""
                }
                ${
                  isExam
                    ? `<div style="font-size:0.78rem;font-weight:700;color:var(--indigo,#3730a3);">Official SAT</div>
                       <div class="muted" style="font-size:0.74rem;">${totalQ > 0 ? `${totalQ} Qs · ${acc}` : "08:00 AM Anchor"}</div>`
                    : `<div class="tabular" style="font-size:0.86rem;"><strong>${totalQ} Qs</strong> · ${acc}</div>
                       <div style="display:flex;justify-content:space-between;align-items:center;font-size:0.75rem;gap:4px;">
                         <span class="muted tabular">Sleep: ${esc(sleep)}</span>
                         <span class="badge ${fatigueClass} tabular" style="font-size:0.68rem;padding:1px 6px;">${esc(fatigueText)}</span>
                       </div>`
                }
              </div>
            `;
          }).join("")}
        </div>
      </div>
    `;
  }

  // ---------------- 5. SQLITE DB HEALTH & BACKUP CARD ----------------
  function renderDbHealthCard(containerEl, dbStats, callbacks) {
    if (!containerEl) return;
    const stats = dbStats || {};
    const cb =
      typeof callbacks === "function"
        ? { onExportBackup: callbacks }
        : callbacks && typeof callbacks === "object"
          ? callbacks
          : {};

    const journalMode = String(stats.journalMode || "unknown").toUpperCase();
    const isWal = journalMode === "WAL";
    const quickCheckOk = Boolean(stats.quick_check_ok);
    const parityOk = Boolean(stats.parity_ok);
    const sizeKb = (Number(stats.dbSizeBytes || 0) / 1024).toFixed(1);
    const tables = stats.tables && typeof stats.tables === "object" ? stats.tables : {};
    const tableEntries = Object.entries(tables);
    const backupsList = Array.isArray(stats.backups) ? stats.backups : [];
    const backupCount = Number(stats.backupCount ?? backupsList.length ?? 0);
    const lastSynced = stats.lastSyncedAt ? String(stats.lastSyncedAt) : "Not synced yet";

    const normalizedBackups = backupsList
      .map((b) => {
        if (typeof b === "string") {
          return { filename: b, label: b };
        }
        if (b && typeof b === "object" && b.filename) {
          const kb = hasNum(b.sizeBytes) ? ` (${(Number(b.sizeBytes) / 1024).toFixed(1)} KB)` : "";
          return { filename: String(b.filename), label: `${b.filename}${kb}` };
        }
        return null;
      })
      .filter(Boolean);

    containerEl.innerHTML = `
      <div class="card an-db-health-card">
        <div class="card-header">
          <div>
            <h2>Study Coach DB Health &amp; Backups</h2>
            <p class="muted">SQLite telemetry store, rolling daily snapshots &amp; full JSON export/restore</p>
          </div>
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
            <span class="badge ${isWal ? "badge-ok" : "badge-warn"}">SQLite ${esc(journalMode)}</span>
            <span class="badge ${quickCheckOk ? "badge-ok" : "badge-danger"}">SQLite PRAGMA quick_check ${quickCheckOk ? "✓" : "✕"}</span>
            <span class="badge ${parityOk ? "badge-ok" : "badge-danger"}">JSON↔DB Parity ${parityOk ? "✓" : "Mismatch"}</span>
            <button type="button" class="btn btn-outline btn-sm an-sync-now-btn">Re-Sync SQLite</button>
            <button type="button" class="btn btn-primary btn-sm an-export-backup-btn">Export JSON Backup</button>
          </div>
        </div>

        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:10px;margin-bottom:12px;">
          <div style="border:1px solid var(--border,#e2e8f0);border-radius:9px;padding:9px 11px;background:var(--surface-alt,#f5f3ee);">
            <div class="muted" style="font-size:0.74rem;text-transform:uppercase;font-weight:700;">DB Size</div>
            <div class="tabular" style="font-size:1rem;font-weight:800;">${esc(sizeKb)} KB</div>
          </div>
          <div style="border:1px solid var(--border,#e2e8f0);border-radius:9px;padding:9px 11px;background:var(--surface-alt,#f5f3ee);">
            <div class="muted" style="font-size:0.74rem;text-transform:uppercase;font-weight:700;">Rolling Backups</div>
            <div class="tabular" style="font-size:1rem;font-weight:800;">${backupCount}</div>
            ${stats.latestBackup ? `<div class="muted" style="font-size:0.72rem;overflow:hidden;text-overflow:ellipsis;">${esc(stats.latestBackup)}</div>` : ""}
          </div>
          <div style="border:1px solid var(--border,#e2e8f0);border-radius:9px;padding:9px 11px;background:var(--surface-alt,#f5f3ee);">
            <div class="muted" style="font-size:0.74rem;text-transform:uppercase;font-weight:700;">Last Sync</div>
            <div class="tabular" style="font-size:0.84rem;font-weight:700;word-break:break-word;">${esc(lastSynced)}</div>
          </div>
        </div>

        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:12px;padding:10px;border:1px solid var(--border,#e2e8f0);border-radius:9px;background:var(--surface-alt,#f5f3ee);">
          <label for="an-restore-backup-select" style="font-size:0.82rem;font-weight:700;">Restore Backup:</label>
          <select id="an-restore-backup-select" class="an-restore-backup-select" style="flex:1 1 240px;min-width:180px;padding:6px 9px;border-radius:8px;border:1px solid var(--border-strong,#cbd5e1);background:var(--surface,#ffffff);color:var(--ink,#0f172a);font-size:0.82rem;" ${normalizedBackups.length === 0 ? "disabled" : ""}>
            ${
              normalizedBackups.length === 0
                ? `<option value="">No backups available</option>`
                : normalizedBackups
                    .map((b) => `<option value="${esc(b.filename)}">${esc(b.label)}</option>`)
                    .join("")
            }
          </select>
          <button type="button" class="btn btn-outline btn-sm an-restore-backup-btn" ${normalizedBackups.length === 0 ? "disabled" : ""}>Restore Selected</button>
        </div>

        ${
          tableEntries.length > 0
            ? `<div style="display:flex;gap:8px;flex-wrap:wrap;">
                ${tableEntries
                  .map(
                    ([tbl, count]) =>
                      `<span class="pill tabular"><strong>${esc(tbl)}</strong>: ${Number(count || 0)}</span>`
                  )
                  .join("")}
              </div>`
            : `<p class="muted" style="margin:0;">No table row stats available.</p>`
        }
      </div>
    `;

    const syncBtn = containerEl.querySelector(".an-sync-now-btn");
    if (syncBtn) {
      syncBtn.addEventListener("click", () => {
        if (typeof cb.onSyncNow === "function") cb.onSyncNow();
      });
    }

    const exportBtn = containerEl.querySelector(".an-export-backup-btn");
    if (exportBtn) {
      exportBtn.addEventListener("click", () => {
        if (typeof cb.onExportBackup === "function") cb.onExportBackup();
      });
    }

    const restoreBtn = containerEl.querySelector(".an-restore-backup-btn");
    const restoreSelect = containerEl.querySelector(".an-restore-backup-select");
    if (restoreBtn && restoreSelect) {
      restoreBtn.addEventListener("click", () => {
        const filename = restoreSelect.value;
        if (filename && typeof cb.onRestoreBackup === "function") {
          cb.onRestoreBackup(filename);
        }
      });
    }
  }

  // ---------------- 6. FACETED ACCURACY EXPLORER (PILLAR 7) ----------------
  function normalizeFacetOptions(facetsMeta) {
    const meta = facetsMeta && typeof facetsMeta === "object" ? facetsMeta : {};
    const subjects = Array.isArray(meta.subjects) && meta.subjects.length > 0 ? meta.subjects : ["RW", "Math"];
    const topics =
      Array.isArray(meta.topics) && meta.topics.length > 0
        ? meta.topics
        : Array.isArray(meta.domains) && meta.domains.length > 0
          ? meta.domains
          : [];
    const cognitiveLevels =
      Array.isArray(meta.cognitiveLevels || meta.cognitive_levels) &&
      (meta.cognitiveLevels || meta.cognitive_levels).length > 0
        ? meta.cognitiveLevels || meta.cognitive_levels
        : ["Recall", "Application", "Analysis", "Synthesis"];
    const questionTypes =
      Array.isArray(meta.questionTypes || meta.question_types) &&
      (meta.questionTypes || meta.question_types).length > 0
        ? meta.questionTypes || meta.question_types
        : ["mcq", "spr"];
    const timeBuckets =
      Array.isArray(meta.timeBuckets || meta.time_buckets) &&
      (meta.timeBuckets || meta.time_buckets).length > 0
        ? meta.timeBuckets || meta.time_buckets
        : ["fast_<30s", "normal_30_60s", "slow_60_95s", "sink_>95s"];
    return { subjects, topics, cognitiveLevels, questionTypes, timeBuckets };
  }

  function formatTimeBucketLabel(bucket) {
    const labels = {
      "fast_<30s": "Fast (<30s)",
      normal_30_60s: "Normal (30–60s)",
      slow_60_95s: "Slow (60–95s)",
      "sink_>95s": "Time Sink (>95s)",
    };
    return labels[bucket] || String(bucket || "");
  }

  function renderFacetResultHtml(result) {
    if (!result) {
      return `<p class="muted" style="margin:0;font-size:0.84rem;">Select filters or click Run Query to inspect faceted accuracy.</p>`;
    }
    const attempts = Number(result.total ?? result.total_attempts ?? result.totalAttempts ?? result.n ?? 0);
    const correct = Number(result.correct ?? result.ok ?? 0);
    const accVal = result.accuracy !== undefined ? accToPct(result.accuracy) : attempts > 0 ? Math.round((correct / attempts) * 100) : 0;
    const avgSec = Math.round(Number(result.avg_sec ?? result.avgSec ?? 0));
    const topicRows = Array.isArray(result.topics || result.by_topic || result.rows)
      ? result.topics || result.by_topic || result.rows
      : [];

    return `
      <div class="an-facet-summary" style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-bottom:12px;">
        <span class="badge badge-indigo tabular"><strong>${attempts}</strong> attempts</span>
        <span class="badge ${accVal >= 80 ? "badge-ok" : accVal >= 60 ? "badge-warn" : "badge-danger"} tabular"><strong>${accVal}%</strong> accuracy</span>
        <span class="badge tabular">Avg <strong>${avgSec}s</strong></span>
      </div>
      ${
        topicRows.length === 0
          ? `<p class="muted" style="margin:0;font-size:0.83rem;">${attempts === 0 ? "No attempts match the selected facet filters." : "No per-topic breakdown rows returned."}</p>`
          : `
            <div style="overflow-x:auto;">
              <table class="an-facet-table" style="width:100%;border-collapse:collapse;font-size:0.84rem;">
                <thead>
                  <tr style="text-align:left;border-bottom:1px solid var(--border,#e2e8f0);color:var(--ink-muted,#475569);font-size:0.75rem;text-transform:uppercase;">
                    <th style="padding:7px 8px;">Topic</th>
                    <th style="padding:7px 8px;">Attempts</th>
                    <th style="padding:7px 8px;">Accuracy</th>
                    <th style="padding:7px 8px;">Avg Sec</th>
                  </tr>
                </thead>
                <tbody>
                  ${topicRows
                    .map((row) => {
                      const tName = row.topic || row.skill || row.domain || "General";
                      const tN = Number(row.total ?? row.n ?? row.attempts ?? row.total_n ?? 0);
                      const tOk = Number(row.ok ?? row.correct ?? row.total_ok ?? 0);
                      const tAcc = row.accuracy !== undefined ? accToPct(row.accuracy) : tN > 0 ? Math.round((tOk / tN) * 100) : 0;
                      const tAvg = Math.round(Number(row.avg_sec ?? row.avgSec ?? 0));
                      return `
                        <tr style="border-bottom:1px solid var(--border,#e2e8f0);">
                          <td style="padding:7px 8px;font-weight:600;">${esc(tName)}</td>
                          <td class="tabular" style="padding:7px 8px;">${tOk}/${tN}</td>
                          <td class="tabular" style="padding:7px 8px;">
                            <span class="badge ${tAcc >= 80 ? "badge-ok" : tAcc >= 60 ? "badge-warn" : "badge-danger"}">${tAcc}%</span>
                          </td>
                          <td class="tabular" style="padding:7px 8px;">${tAvg}s</td>
                        </tr>
                      `;
                    })
                    .join("")}
                </tbody>
              </table>
            </div>
          `
      }
    `;
  }

  function renderFacetedAccuracyExplorer(containerEl, facetsMeta, initialFilters, onQuery) {
    if (!containerEl) return;
    const opts = normalizeFacetOptions(facetsMeta);
    const seed = initialFilters && typeof initialFilters === "object" ? initialFilters : {};

    if (!facetExplorerState.has(containerEl)) {
      facetExplorerState.set(containerEl, {
        filters: {
          subject: seed.subject || "",
          topic: seed.topic || "",
          minDifficulty: seed.minDifficulty !== undefined ? String(seed.minDifficulty) : "",
          cognitiveLevel: seed.cognitiveLevel || "",
          questionType: seed.questionType || "",
          timeBucket: seed.timeBucket || "",
          exposure: seed.exposure || "all",
        },
        result: facetsMeta?.initialResult || seed.result || null,
        loading: false,
      });
    }
    const st = facetExplorerState.get(containerEl);
    const f = st.filters;

    const selectStyle =
      "width:100%;padding:6px 8px;border-radius:8px;border:1px solid var(--border-strong,#cbd5e1);background:var(--surface,#ffffff);color:var(--ink,#0f172a);font-size:0.81rem;";

    containerEl.innerHTML = `
      <div class="card an-facet-explorer-card">
        <div class="card-header">
          <div>
            <h2>Faceted Accuracy Explorer</h2>
            <p class="muted">Slice accuracy and speed across subject, topic, difficulty, cognitive level, question type, time bucket &amp; exposure</p>
          </div>
          <div class="btn-row">
            <button type="button" class="btn btn-outline btn-xs an-facet-reset-btn">Reset</button>
            <button type="button" class="btn btn-primary btn-xs an-facet-run-btn">${st.loading ? "Querying..." : "Run Query"}</button>
          </div>
        </div>

        <div class="an-facet-controls" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(145px,1fr));gap:10px;margin-bottom:14px;padding:12px;border:1px solid var(--border,#e2e8f0);border-radius:10px;background:var(--surface-alt,#f5f3ee);">
          <label style="display:flex;flex-direction:column;gap:4px;font-size:0.74rem;font-weight:700;">
            <span>Subject</span>
            <select data-facet-key="subject" style="${selectStyle}">
              <option value="">All Subjects</option>
              ${opts.subjects.map((s) => `<option value="${esc(s)}" ${f.subject === s ? "selected" : ""}>${esc(s)}</option>`).join("")}
            </select>
          </label>
          <label style="display:flex;flex-direction:column;gap:4px;font-size:0.74rem;font-weight:700;">
            <span>Topic</span>
            <select data-facet-key="topic" style="${selectStyle}">
              <option value="">All Topics</option>
              ${opts.topics.map((t) => `<option value="${esc(t)}" ${f.topic === t ? "selected" : ""}>${esc(t)}</option>`).join("")}
            </select>
          </label>
          <label style="display:flex;flex-direction:column;gap:4px;font-size:0.74rem;font-weight:700;">
            <span>Min Difficulty (1–5)</span>
            <select data-facet-key="minDifficulty" style="${selectStyle}">
              <option value="">Any (1–5)</option>
              ${[1, 2, 3, 4, 5].map((d) => `<option value="${d}" ${String(f.minDifficulty) === String(d) ? "selected" : ""}>${d}+</option>`).join("")}
            </select>
          </label>
          <label style="display:flex;flex-direction:column;gap:4px;font-size:0.74rem;font-weight:700;">
            <span>Cognitive Level</span>
            <select data-facet-key="cognitiveLevel" style="${selectStyle}">
              <option value="">All Levels</option>
              ${opts.cognitiveLevels.map((c) => `<option value="${esc(c)}" ${f.cognitiveLevel === c ? "selected" : ""}>${esc(c)}</option>`).join("")}
            </select>
          </label>
          <label style="display:flex;flex-direction:column;gap:4px;font-size:0.74rem;font-weight:700;">
            <span>Question Type</span>
            <select data-facet-key="questionType" style="${selectStyle}">
              <option value="">All Types</option>
              ${opts.questionTypes.map((qt) => `<option value="${esc(qt)}" ${f.questionType === qt ? "selected" : ""}>${esc(String(qt).toUpperCase())}</option>`).join("")}
            </select>
          </label>
          <label style="display:flex;flex-direction:column;gap:4px;font-size:0.74rem;font-weight:700;">
            <span>Time Bucket</span>
            <select data-facet-key="timeBucket" style="${selectStyle}">
              <option value="">All Buckets</option>
              ${opts.timeBuckets.map((tb) => `<option value="${esc(tb)}" ${f.timeBucket === tb ? "selected" : ""}>${esc(formatTimeBucketLabel(tb))}</option>`).join("")}
            </select>
          </label>
          <label style="display:flex;flex-direction:column;gap:4px;font-size:0.74rem;font-weight:700;">
            <span>Exposure</span>
            <select data-facet-key="exposure" style="${selectStyle}">
              <option value="all" ${f.exposure === "all" || !f.exposure ? "selected" : ""}>All</option>
              <option value="first" ${f.exposure === "first" ? "selected" : ""}>First-Exposure</option>
              <option value="review" ${f.exposure === "review" ? "selected" : ""}>Review</option>
            </select>
          </label>
        </div>

        <div class="an-facet-results">
          ${renderFacetResultHtml(st.result)}
        </div>
      </div>
    `;

    const executeQuery = async () => {
      if (typeof onQuery !== "function") return;
      st.loading = true;
      const runBtn = containerEl.querySelector(".an-facet-run-btn");
      if (runBtn) {
        runBtn.disabled = true;
        runBtn.textContent = "Querying...";
      }
      try {
        const res = await Promise.resolve(onQuery({ ...st.filters }));
        st.result = res || null;
      } finally {
        st.loading = false;
        renderFacetedAccuracyExplorer(containerEl, facetsMeta, initialFilters, onQuery);
      }
    };

    containerEl.querySelectorAll("[data-facet-key]").forEach((sel) => {
      sel.addEventListener("change", () => {
        const key = sel.getAttribute("data-facet-key");
        if (key) {
          st.filters[key] = sel.value;
          executeQuery();
        }
      });
    });

    const runBtn = containerEl.querySelector(".an-facet-run-btn");
    if (runBtn) {
      runBtn.addEventListener("click", executeQuery);
    }

    const resetBtn = containerEl.querySelector(".an-facet-reset-btn");
    if (resetBtn) {
      resetBtn.addEventListener("click", () => {
        st.filters = {
          subject: "",
          topic: "",
          minDifficulty: "",
          cognitiveLevel: "",
          questionType: "",
          timeBucket: "",
          exposure: "all",
        };
        executeQuery();
      });
    }
  }

  // ---------------- 7. POST-ATTEMPT TIME REPORT (PILLAR 8) ----------------
  function renderPostAttemptTimeReport(containerEl, reportData) {
    if (!containerEl) return;
    const data = reportData && typeof reportData === "object" ? reportData : {};
    const topSinks = Array.isArray(data.top_time_sinks || data.topTimeSinks)
      ? (data.top_time_sinks || data.topTimeSinks).slice(0, 3)
      : [];

    const rawRush = data.rush_correlated_errors ?? data.rushCorrelatedErrors;
    const rushItems = Array.isArray(rawRush)
      ? rawRush
      : Array.isArray(rawRush?.items)
        ? rawRush.items
        : [];
    const rushCount = Number.isFinite(Number(rawRush))
      ? Number(rawRush)
      : Number(rawRush?.count ?? rushItems.length ?? 0);

    const totalSec = Math.round(Number(data.total_time_sec ?? data.totalTimeSec ?? 0));
    const avgSec = Math.round(Number(data.avg_sec ?? data.avgSec ?? 0));
    const overPaceCount = Number(data.over_pace_count ?? data.overPaceCount ?? 0);

    containerEl.innerHTML = `
      <div class="card an-time-report-card">
        <div class="card-header">
          <div>
            <h2>Post-Attempt Time &amp; Rush Report</h2>
            <p class="muted">Top 3 time sinks and rush-correlated errors to target pacing leaks</p>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
            <span class="badge tabular">Avg: ${avgSec}s</span>
            <span class="badge tabular">Total: ${totalSec}s</span>
            <span class="badge ${overPaceCount > 0 ? "badge-warn" : "badge-ok"} tabular">Over-Pace: ${overPaceCount}</span>
          </div>
        </div>

        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:14px;">
          <div style="border:1px solid var(--border,#e2e8f0);border-radius:10px;padding:12px;background:var(--surface-alt,#f5f3ee);">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
              <strong style="font-size:0.88rem;">Top 3 Time Sinks</strong>
              <span class="badge badge-danger tabular">${topSinks.length}</span>
            </div>
            ${
              topSinks.length === 0
                ? `<p class="muted" style="margin:0;font-size:0.82rem;">No time sinks recorded in this sample.</p>`
                : `
                  <div style="display:flex;flex-direction:column;gap:8px;">
                    ${topSinks
                      .map((item) => {
                        const qid = item.questionId || item.question_id || item.id || "Unknown";
                        const topic = item.topic || item.skill || item.domain || "General";
                        const tSec = Math.round(Number(item.timeSec ?? item.time_sec ?? 0));
                        const tgtSec = Math.round(Number(item.targetSec ?? item.target_sec ?? 71));
                        const isPass = Boolean(item.correct ?? item.is_correct);
                        return `
                          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:8px 10px;border-radius:8px;border:1px solid var(--border,#e2e8f0);background:var(--surface,#ffffff);">
                            <div style="min-width:0;">
                              <div style="font-size:0.83rem;font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(qid)}</div>
                              <div class="muted" style="font-size:0.75rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(topic)}</div>
                            </div>
                            <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
                              <span class="pill tabular" style="font-size:0.74rem;">${tSec}s / ${tgtSec}s</span>
                              <span class="badge ${isPass ? "badge-ok" : "badge-danger"}">${isPass ? "Pass" : "Miss"}</span>
                            </div>
                          </div>
                        `;
                      })
                      .join("")}
                  </div>
                `
            }
          </div>

          <div style="border:1px solid var(--border,#e2e8f0);border-radius:10px;padding:12px;background:var(--surface-alt,#f5f3ee);">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
              <strong style="font-size:0.88rem;">Rush-Correlated Errors</strong>
              <span class="badge ${rushCount > 0 ? "badge-warn" : "badge-ok"} tabular">${rushCount}</span>
            </div>
            ${
              rushCount === 0
                ? `<p class="muted" style="margin:0;font-size:0.82rem;">Zero rush-correlated errors (&lt; 50% target pace) detected.</p>`
                : rushItems.length === 0
                  ? `<p style="margin:0;font-size:0.83rem;"><strong>${rushCount}</strong> missed item${rushCount === 1 ? "" : "s"} answered in under half the target pace — slow down on stem &amp; trap checks.</p>`
                  : `
                    <div style="display:flex;flex-direction:column;gap:8px;">
                      ${rushItems
                        .slice(0, 5)
                        .map((item) => {
                          const qid = item.questionId || item.question_id || item.id || "Unknown";
                          const topic = item.topic || item.skill || item.domain || "General";
                          const tSec = Math.round(Number(item.timeSec ?? item.time_sec ?? 0));
                          const tgtSec = Math.round(Number(item.targetSec ?? item.target_sec ?? 71));
                          return `
                            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:8px 10px;border-radius:8px;border:1px solid var(--border,#e2e8f0);background:var(--surface,#ffffff);">
                              <div style="min-width:0;">
                                <div style="font-size:0.83rem;font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(qid)}</div>
                                <div class="muted" style="font-size:0.75rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(topic)}</div>
                              </div>
                              <span class="badge badge-warn tabular">${tSec}s vs ${tgtSec}s</span>
                            </div>
                          `;
                        })
                        .join("")}
                    </div>
                  `
            }
          </div>
        </div>
      </div>
    `;
  }

  // ---------------- 8. MOCK PROGRESSION MATRIX (PT4 -> PT5 -> PT6) ----------------
  const SAT_DOMAIN_ORDER = [
    { name: "Information and Ideas", section: "RW" },
    { name: "Expression of Ideas", section: "RW" },
    { name: "Craft and Structure", section: "RW" },
    { name: "Standard English Conventions", section: "RW" },
    { name: "Algebra", section: "Math" },
    { name: "Advanced Math", section: "Math" },
    { name: "Problem-Solving and Data Analysis", section: "Math" },
    { name: "Geometry and Trigonometry", section: "Math" },
  ];

  function extractMockRuns(snapshot, userProgress, baseline) {
    if (Array.isArray(snapshot?.mock_progression) && snapshot.mock_progression.length > 0) {
      return snapshot.mock_progression.map((run, idx) => ({
        id: String(run.id || `PT-${idx + 1}`),
        label: String(run.label || run.id || `PT${idx + 4}`),
        total: Number(run.total || 0),
        rw: Number(run.rw || 0),
        math: Number(run.math || 0),
        domainBars: run.domainBars || run.domains || {},
      }));
    }

    const runs = [];
    const cand = baseline?.candidate_baseline || baseline;
    const history = Array.isArray(userProgress?.mockHistory) ? userProgress.mockHistory : [];

    const hasPt4 = history.some((m) => String(m?.id || m?.label || "").toUpperCase().startsWith("PT4"));
    if (!hasPt4 && cand && (hasNum(cand.total) || cand.domains)) {
      runs.push({
        id: "PT4-2026-11-26",
        label: "PT4",
        total: Number(cand.total || 1190),
        rw: Number(cand.rw || 620),
        math: Number(cand.math || 570),
        domainBars: cand.domains || {},
      });
    }

    for (const m of history) {
      if (!m || typeof m !== "object") continue;
      const rawId = String(m.id || m.label || "");
      const shortMatch = rawId.match(/^(PT\d+)/i);
      runs.push({
        id: rawId || `MOCK-${runs.length + 1}`,
        label: m.label || (shortMatch ? shortMatch[1].toUpperCase() : rawId || `Mock ${runs.length + 1}`),
        total: Number(m.total || 0),
        rw: Number(m.rw || 0),
        math: Number(m.math || 0),
        domainBars: m.domainBars || m.domains || {},
      });
    }

    if (runs.length === 0 && snapshot?.benchmarks) {
      const bm = snapshot.benchmarks;
      if (hasNum(bm.pt4)) runs.push({ id: "PT4", label: "PT4", total: Number(bm.pt4), rw: 620, math: 570, domainBars: {} });
      if (hasNum(bm.pt5)) runs.push({ id: "PT5", label: "PT5", total: Number(bm.pt5), rw: 650, math: 630, domainBars: {} });
      if (hasNum(bm.pt6)) runs.push({ id: "PT6", label: "PT6", total: Number(bm.pt6), rw: 620, math: 740, domainBars: {} });
    }

    return runs;
  }

  function renderMockProgressionMatrix(containerEl, snapshot, userProgress, baseline) {
    if (!containerEl) return;
    const runs = extractMockRuns(snapshot, userProgress, baseline);

    if (runs.length === 0) {
      containerEl.innerHTML = `<div class="card an-mock-progression-card"><p class="muted" style="margin:0;">No mock test progression data available yet.</p></div>`;
      return;
    }

    const latestRun = runs[runs.length - 1];
    const firstRun = runs[0];
    const netDelta = runs.length >= 2 ? Number(latestRun.total || 0) - Number(firstRun.total || 0) : null;

    const extraDomains = [];
    const seenDomains = new Set(SAT_DOMAIN_ORDER.map((d) => d.name));
    for (const r of runs) {
      for (const key of Object.keys(r.domainBars || {})) {
        if (!seenDomains.has(key)) {
          seenDomains.add(key);
          extraDomains.push({ name: key, section: r.domainBars[key]?.section || "SAT" });
        }
      }
    }
    const allDomains = [...SAT_DOMAIN_ORDER, ...extraDomains];

    containerEl.innerHTML = `
      <div class="card an-mock-progression-card">
        <div class="card-header">
          <div>
            <h2>Mock Score Progression &amp; 8-Domain Matrix</h2>
            <p class="muted">Official Bluebook trajectory highlighting 7/7 breakthroughs vs primary Dec 5 targets</p>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
            ${
              netDelta !== null
                ? `<span class="badge ${netDelta >= 0 ? "badge-ok" : "badge-warn"} tabular">${netDelta >= 0 ? "+" : ""}${netDelta} pts since ${esc(firstRun.label)}</span>`
                : ""
            }
          </div>
        </div>

        <div class="an-mock-chips" style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:14px;">
          ${runs
            .map((run, idx) => {
              const prev = idx > 0 ? runs[idx - 1] : null;
              const delta = prev ? Number(run.total || 0) - Number(prev.total || 0) : null;
              const isLatest = idx === runs.length - 1;
              return `
                ${idx > 0 ? `<span class="muted" style="font-weight:700;" aria-hidden="true">&rarr;</span>` : ""}
                <div class="an-mock-chip" style="border:1px solid ${isLatest ? "var(--indigo,#3730a3)" : "var(--border,#e2e8f0)"};border-radius:10px;padding:8px 12px;background:${isLatest ? "var(--cobalt-soft,#eef2ff)" : "var(--surface-alt,#f5f3ee)"};display:flex;align-items:center;gap:10px;">
                  <div>
                    <div style="font-size:0.74rem;font-weight:700;text-transform:uppercase;color:var(--ink-muted,#475569);">${esc(run.label)}</div>
                    <div class="tabular" style="font-size:1.12rem;font-weight:800;">${Number(run.total || 0)}</div>
                  </div>
                  <div class="tabular muted" style="font-size:0.75rem;line-height:1.35;">
                    <div>RW ${Number(run.rw || 0)}</div>
                    <div>M ${Number(run.math || 0)}</div>
                  </div>
                  ${
                    delta !== null
                      ? `<span class="badge ${delta >= 0 ? "badge-ok" : "badge-warn"} tabular">${delta >= 0 ? "+" : ""}${delta}</span>`
                      : ""
                  }
                </div>
              `;
            })
            .join("")}
        </div>

        <div style="overflow-x:auto;">
          <table class="an-domain-matrix-table" style="width:100%;border-collapse:collapse;font-size:0.84rem;">
            <thead>
              <tr style="text-align:left;border-bottom:1px solid var(--border,#e2e8f0);color:var(--ink-muted,#475569);font-size:0.74rem;text-transform:uppercase;letter-spacing:0.04em;">
                <th style="padding:7px 8px;">Domain</th>
                ${runs.map((r) => `<th style="padding:7px 8px;text-align:center;">${esc(r.label)}</th>`).join("")}
                <th style="padding:7px 8px;">Latest 7-Bar Profile</th>
                <th style="padding:7px 8px;text-align:right;">Dec 5 Signal</th>
              </tr>
            </thead>
            <tbody>
              ${allDomains
                .map((dom) => {
                  const latestEntry = latestRun.domainBars?.[dom.name];
                  const latestBars = hasNum(latestEntry?.bars) ? Number(latestEntry.bars) : null;
                  const maxBars = Number(latestEntry?.maxBars ?? latestEntry?.max_bars ?? 7) || 7;
                  const isBreakthrough = latestBars !== null && latestBars >= maxBars;
                  const isPrimaryTarget = latestBars !== null && latestBars <= 5;
                  const isSecLow = dom.name === "Standard English Conventions" && isPrimaryTarget;

                  const rowBg = isBreakthrough
                    ? "var(--emerald-soft,#ecfdf5)"
                    : isSecLow
                      ? "var(--amber-soft,#fffbeb)"
                      : isPrimaryTarget
                        ? "var(--cobalt-soft,#eef2ff)"
                        : "transparent";

                  const signalBadge =
                    latestBars === null
                      ? `<span class="badge">—</span>`
                      : isBreakthrough
                        ? `<span class="badge badge-ok tabular">${latestBars}/${maxBars} Breakthrough</span>`
                        : isSecLow
                          ? `<span class="badge badge-warn tabular">Primary Target · ${latestBars}/${maxBars}</span>`
                          : isPrimaryTarget
                            ? `<span class="badge badge-indigo tabular">Dec 5 Target · ${latestBars}/${maxBars}</span>`
                            : `<span class="badge badge-blue tabular">${latestBars}/${maxBars} Solid</span>`;

                  const segColor = isBreakthrough
                    ? "var(--emerald,#10b981)"
                    : isSecLow
                      ? "var(--amber,#f59e0b)"
                      : isPrimaryTarget
                        ? "var(--indigo,#3730a3)"
                        : "var(--cobalt,#2563eb)";

                  const segHtml = Array.from({ length: maxBars }, (_, i) => {
                    const filled = latestBars !== null && i < latestBars;
                    return `<span style="display:inline-block;width:14px;height:8px;border-radius:3px;background:${filled ? segColor : "var(--border,#cbd5e1)"};opacity:${filled ? "1" : "0.45"};"></span>`;
                  }).join("");

                  return `
                    <tr style="border-bottom:1px solid var(--border,#e2e8f0);background:${rowBg};">
                      <td style="padding:8px;">
                        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                          <span class="badge ${dom.section === "RW" ? "badge-blue" : "badge-navy"}">${esc(dom.section)}</span>
                          <strong>${esc(dom.name)}</strong>
                        </div>
                      </td>
                      ${runs
                        .map((r) => {
                          const e = r.domainBars?.[dom.name];
                          const b = hasNum(e?.bars) ? Number(e.bars) : null;
                          const mb = Number(e?.maxBars ?? e?.max_bars ?? 7) || 7;
                          return `<td class="tabular" style="padding:8px;text-align:center;font-weight:700;">${b !== null ? `${b}/${mb}` : "—"}</td>`;
                        })
                        .join("")}
                      <td style="padding:8px;">
                        <div style="display:flex;align-items:center;gap:3px;">${segHtml}</div>
                      </td>
                      <td style="padding:8px;text-align:right;">${signalBadge}</td>
                    </tr>
                  `;
                })
                .join("")}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  // ---------------- 9. 4-QUADRANT TIME-VS-ACCURACY MATRIX ----------------
  function readQuadrantMetric(quads, pa, key, fallbackCount) {
    const raw = quads?.[key];
    if (raw && typeof raw === "object") {
      const count = Number(raw.count ?? raw.n ?? 0);
      const qPct = hasNum(raw.pct) ? Number(raw.pct) : null;
      const questionIds = Array.isArray(raw.questionIds || raw.question_ids) ? raw.questionIds || raw.question_ids : [];
      return { count, pct: qPct, questionIds };
    }
    if (hasNum(raw)) {
      const pctKey = `${key}_pct`;
      const idsKey = `${key}_ids`;
      const nestedPct = quads?.pct && hasNum(quads.pct[key]) ? Number(quads.pct[key]) : null;
      const nestedIds = quads?.samples && Array.isArray(quads.samples[key]) ? quads.samples[key] : null;
      return {
        count: Number(raw),
        pct: nestedPct !== null ? nestedPct : hasNum(quads?.[pctKey]) ? Number(quads[pctKey]) : null,
        questionIds: nestedIds || (Array.isArray(quads?.[idsKey]) ? quads[idsKey] : []),
      };
    }
    return { count: Number(fallbackCount || 0), pct: null, questionIds: [] };
  }

  function renderTimeAccuracyQuadrants(containerEl, snapshot, onPracticeQuadrant) {
    if (!containerEl) return;
    const quads = snapshot?.time_accuracy_quadrants || null;
    const pa = snapshot?.pacing_archetypes || {};

    if (!quads && !snapshot?.pacing_archetypes) {
      containerEl.innerHTML = `<div class="card an-quadrants-card"><p class="muted" style="margin:0;">No time-vs-accuracy quadrant data recorded yet.</p></div>`;
      return;
    }

    const fastAcc = readQuadrantMetric(quads, pa, "fast_accurate", pa.fast_correct);
    const delibAcc = readQuadrantMetric(quads, pa, "deliberate_accurate", pa.slow_correct);
    const rushErr = readQuadrantMetric(quads, pa, "rush_error", pa.rushed_miss);
    const sinkErr = readQuadrantMetric(
      quads,
      pa,
      "sink_error",
      Number(pa.time_trap || 0) + Number(pa.normal_miss || 0)
    );

    const total =
      Number(quads?.total || 0) ||
      fastAcc.count + delibAcc.count + rushErr.count + sinkErr.count;

    const formatPct = (m) => {
      if (m.pct !== null && Number.isFinite(m.pct)) return Math.round(m.pct);
      return total > 0 ? Math.round((m.count / total) * 100) : 0;
    };

    const slowSinkCount = Number(
      quads?.slow_sink_error ?? quads?.slow_sink_error_count ?? pa.time_trap ?? 0
    );

    const tiles = [
      {
        key: "fast_accurate",
        title: "Fast & Accurate",
        metric: fastAcc,
        desc: "Correct at or under target pace (≤71s RW / ≤95s Math)",
        bg: "var(--emerald-soft,#ecfdf5)",
        border: "var(--emerald,#10b981)",
        ink: "var(--emerald-ink,#065f46)",
        badgeClass: "badge-ok",
        drillLabel: null,
      },
      {
        key: "deliberate_accurate",
        title: "Deliberate & Accurate",
        metric: delibAcc,
        desc: "Correct above target pace — tighten Desmos & clause skim",
        bg: "var(--cobalt-soft,#eef2ff)",
        border: "var(--cobalt,#2563eb)",
        ink: "var(--indigo,#3730a3)",
        badgeClass: "badge-blue",
        drillLabel: null,
      },
      {
        key: "rush_error",
        title: "Rush Errors (<25s)",
        metric: rushErr,
        desc: "Incorrect in <25s — impulse click or skipped stem constraint",
        bg: "var(--amber-soft,#fffbeb)",
        border: "var(--amber,#f59e0b)",
        ink: "var(--amber-ink,#92400e)",
        badgeClass: "badge-warn",
        drillLabel: "Drill Rush Errors →",
      },
      {
        key: "sink_error",
        title: "Time-Sink Misses",
        metric: sinkErr,
        desc: `Incorrect in ≥25s${slowSinkCount > 0 ? ` (${slowSinkCount} over target pace)` : ""} — apply 45s bailout & rule review`,
        bg: "var(--coral-soft,#fef2f2)",
        border: "var(--coral,#ef4444)",
        ink: "var(--coral-ink,#991b1b)",
        badgeClass: "badge-danger",
        drillLabel: "Drill Time-Sink Misses →",
      },
    ];

    containerEl.innerHTML = `
      <div class="card an-quadrants-card">
        <div class="card-header">
          <div>
            <h2>4-Quadrant Time &amp; Accuracy Matrix</h2>
            <p class="muted">Separates true fluency from slow wins, <25s rush mistakes, and time-sink misses</p>
          </div>
          <span class="badge tabular">${total} scored attempts</span>
        </div>

        <div class="an-quadrants-2x2" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:12px;">
          ${tiles
            .map((t) => {
              const qPct = formatPct(t.metric);
              return `
                <div class="an-quadrant-tile" style="border:1px solid ${t.border};border-radius:11px;padding:13px;background:${t.bg};display:flex;flex-direction:column;justify-content:space-between;gap:10px;">
                  <div>
                    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px;">
                      <strong style="font-size:0.88rem;color:${t.ink};">${esc(t.title)}</strong>
                      <span class="badge ${t.badgeClass} tabular">${t.metric.count} (${qPct}%)</span>
                    </div>
                    <p class="muted" style="margin:0;font-size:0.78rem;line-height:1.4;">${esc(t.desc)}</p>
                  </div>
                  ${
                    t.drillLabel
                      ? `<div style="display:flex;justify-content:flex-end;">
                           <button type="button"
                                   class="btn btn-outline btn-xs an-quadrant-drill-btn"
                                   data-quadrant-drill="${esc(t.key)}"
                                   ${t.metric.count === 0 ? "disabled" : ""}>
                             ${esc(t.drillLabel)}
                           </button>
                         </div>`
                      : ""
                  }
                </div>
              `;
            })
            .join("")}
        </div>
      </div>
    `;

    const tileMap = {
      rush_error: rushErr,
      sink_error: sinkErr,
    };

    containerEl.querySelectorAll("[data-quadrant-drill]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (typeof onPracticeQuadrant !== "function") return;
        const key = btn.getAttribute("data-quadrant-drill") || "rush_error";
        onPracticeQuadrant(key, tileMap[key] || { count: 0, pct: 0, questionIds: [] });
      });
    });
  }

  // ---------------- 10. FSRS-6 FORGETTING CURVE & DEC 5 RETENTION FORECAST ----------------
  function renderFsrs6ForgettingCurve(containerEl, snapshot) {
    if (!containerEl) return;
    const cal = snapshot?.fsrs6_calibration || {};
    const forecast = snapshot?.dec5_forecast || {};

    const w20Raw = Number(cal.w20 ?? forecast.w20 ?? 0.1542);
    const w20 = Number.isFinite(w20Raw) ? Math.min(0.85, Math.max(0.05, w20Raw)) : 0.1542;
    const calibrated = Boolean(cal.calibrated);
    const sampleCount = Number(cal.sampleCount ?? cal.sample_count ?? 0);
    const eligibleCount = Number(cal.eligibleCount ?? cal.eligible_count ?? 0);
    const logLoss = hasNum(cal.logLoss ?? cal.log_loss) ? Number(cal.logLoss ?? cal.log_loss) : null;

    const meanR = hasNum(forecast.meanRetrievabilityPct ?? forecast.mean_retrievability_pct)
      ? Number(forecast.meanRetrievabilityPct ?? forecast.mean_retrievability_pct)
      : null;
    const atRiskCount = Number(forecast.atRiskCount ?? forecast.at_risk_count ?? 0);
    const minDueToday = Number(
      forecast.minimumDueToday ?? forecast.minimum_due_today ?? snapshot?.fsrs_miss_due_count ?? 0
    );
    const examDate = String(forecast.examDate || forecast.exam_date || "2026-12-05");

    const factor = Math.pow(0.9, -1 / w20) - 1;
    const defaultW20 = 0.1542;
    const defaultFactor = Math.pow(0.9, -1 / defaultW20) - 1;

    // SVG plot coordinates over t/S in [0, 3.0], R in [0.50, 1.00]
    const W = 420;
    const H = 175;
    const padL = 42;
    const padR = 16;
    const padT = 14;
    const padB = 28;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;
    const maxRatio = 3.0;
    const minR = 0.5;

    const toX = (ratio) => padL + (Math.min(maxRatio, Math.max(0, ratio)) / maxRatio) * plotW;
    const toY = (r) => padT + ((1 - Math.min(1, Math.max(minR, r))) / (1 - minR)) * plotH;

    const buildPath = (wVal, fVal) => {
      const pts = [];
      const steps = 36;
      for (let i = 0; i <= steps; i += 1) {
        const ratio = (i / steps) * maxRatio;
        const r = Math.pow(1 + fVal * ratio, -wVal);
        pts.push(`${i === 0 ? "M" : "L"}${toX(ratio).toFixed(1)},${toY(r).toFixed(1)}`);
      }
      return pts.join(" ");
    };

    const curvePath = buildPath(w20, factor);
    const areaPath = `${curvePath} L${toX(maxRatio).toFixed(1)},${toY(minR).toFixed(1)} L${toX(0).toFixed(1)},${toY(minR).toFixed(1)} Z`;
    const defaultCurvePath = Math.abs(w20 - defaultW20) > 0.005 ? buildPath(defaultW20, defaultFactor) : "";
    const y90 = toY(0.9).toFixed(1);
    const x1 = toX(1.0).toFixed(1);

    containerEl.innerHTML = `
      <div class="card an-fsrs6-card">
        <div class="card-header">
          <div>
            <h2>FSRS-6 Forgetting Curve &amp; Exam Forecast</h2>
            <p class="muted">Calibrated power-law decay <code>R(t,S) = (1 + factor·t/S)<sup>-w₂₀</sup></code> anchored at R(S)=90%</p>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
            <span class="badge ${calibrated ? "badge-ok" : "badge-indigo"} tabular">w₂₀ = ${w20.toFixed(4)} (${calibrated ? "Calibrated" : "Default Prior"})</span>
            <span class="badge tabular">Log-Loss: ${logLoss !== null ? logLoss.toFixed(3) : "—"}</span>
          </div>
        </div>

        <div style="display:grid;grid-template-columns:minmax(260px,1.5fr) minmax(210px,1fr);gap:14px;align-items:stretch;">
          <div style="border:1px solid var(--border,#e2e8f0);border-radius:10px;padding:10px 12px;background:var(--surface-alt,#f5f3ee);">
            <svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="FSRS-6 forgetting curve chart" style="display:block;max-height:190px;">
              <line x1="${padL}" y1="${padT}" x2="${padL}" y2="${H - padB}" stroke="var(--border-strong,#cbd5e1)" stroke-width="1.2" />
              <line x1="${padL}" y1="${H - padB}" x2="${W - padR}" y2="${H - padB}" stroke="var(--border-strong,#cbd5e1)" stroke-width="1.2" />

              <line x1="${padL}" y1="${y90}" x2="${W - padR}" y2="${y90}" stroke="var(--emerald,#10b981)" stroke-width="1.2" stroke-dasharray="4 3" />
              <line x1="${x1}" y1="${padT}" x2="${x1}" y2="${H - padB}" stroke="var(--border-strong,#cbd5e1)" stroke-width="1" stroke-dasharray="3 3" />

              <path d="${areaPath}" fill="var(--indigo,#3730a3)" opacity="0.10" />
              ${defaultCurvePath ? `<path d="${defaultCurvePath}" fill="none" stroke="var(--ink-muted,#64748b)" stroke-width="1.4" stroke-dasharray="4 4" opacity="0.7" />` : ""}
              <path d="${curvePath}" fill="none" stroke="var(--indigo,#3730a3)" stroke-width="2.6" stroke-linecap="round" />

              <circle cx="${x1}" cy="${y90}" r="4.2" fill="var(--emerald,#10b981)" stroke="var(--surface,#ffffff)" stroke-width="1.5" />

              <text x="${padL - 6}" y="${padT + 8}" font-size="10" fill="currentColor" text-anchor="end" opacity="0.75">100%</text>
              <text x="${padL - 6}" y="${Number(y90) + 3}" font-size="10" font-weight="700" fill="var(--emerald-ink,#065f46)" text-anchor="end">90%</text>
              <text x="${padL - 6}" y="${H - padB}" font-size="10" fill="currentColor" text-anchor="end" opacity="0.75">50%</text>

              <text x="${toX(0)}" y="${H - 10}" font-size="10" fill="currentColor" text-anchor="middle" opacity="0.75">0</text>
              <text x="${x1}" y="${H - 10}" font-size="10" font-weight="700" fill="currentColor" text-anchor="middle">1·S</text>
              <text x="${toX(2)}" y="${H - 10}" font-size="10" fill="currentColor" text-anchor="middle" opacity="0.75">2·S</text>
              <text x="${toX(3)}" y="${H - 10}" font-size="10" fill="currentColor" text-anchor="middle" opacity="0.75">3·S</text>
            </svg>
            <div class="muted tabular" style="display:flex;justify-content:space-between;font-size:0.74rem;margin-top:4px;">
              <span>Eligible non-same-day logs: <strong>${eligibleCount}</strong> / ${sampleCount}</span>
              <span>${calibrated ? "Personal fit active" : "Need ≥20 logs to fit w₂₀"}</span>
            </div>
          </div>

          <div style="display:flex;flex-direction:column;gap:8px;justify-content:space-between;">
            <div style="border:1px solid var(--border,#e2e8f0);border-radius:10px;padding:10px 12px;background:var(--surface-alt,#f5f3ee);">
              <div class="muted" style="font-size:0.73rem;text-transform:uppercase;font-weight:700;">Dec 5 Forecast (${esc(examDate)})</div>
              <div class="tabular" style="font-size:1.35rem;font-weight:800;color:${meanR !== null && meanR >= 90 ? "var(--emerald-ink,#065f46)" : "var(--indigo,#3730a3)"};">
                ${meanR !== null ? `${Number(meanR.toFixed(1))}%` : "—"}
              </div>
              <div class="muted" style="font-size:0.75rem;">Projected mean retrievability</div>
            </div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
              <div style="border:1px solid var(--border,#e2e8f0);border-radius:10px;padding:10px;background:var(--surface-alt,#f5f3ee);">
                <div class="muted" style="font-size:0.72rem;text-transform:uppercase;font-weight:700;">At-Risk (&lt;90%)</div>
                <div class="tabular" style="font-size:1.1rem;font-weight:800;color:${atRiskCount > 0 ? "var(--amber-ink,#92400e)" : "var(--emerald-ink,#065f46)"};">${atRiskCount}</div>
              </div>
              <div style="border:1px solid var(--border,#e2e8f0);border-radius:10px;padding:10px;background:var(--surface-alt,#f5f3ee);">
                <div class="muted" style="font-size:0.72rem;text-transform:uppercase;font-weight:700;">Min Due Today</div>
                <div class="tabular" style="font-size:1.1rem;font-weight:800;">${minDueToday}</div>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  // ---------------- 11. MACHINE PERFORMANCE TELEMETRY CARD ----------------
  function formatBytesKb(bytes) {
    const n = Number(bytes);
    if (!Number.isFinite(n) || n <= 0) return "—";
    return `${(n / 1024).toFixed(1)} KB`;
  }

  function renderPerfTelemetryCard(containerEl, perfData, clientPerf) {
    if (!containerEl) return;
    const p = perfData && typeof perfData === "object" ? perfData : {};
    const c = clientPerf && typeof clientPerf === "object" ? clientPerf : {};
    const katexStats =
      c.katexStats ||
      c.katex ||
      (typeof window !== "undefined" &&
      window.RecallithmRichMedia &&
      typeof window.RecallithmRichMedia.getPerfStats === "function"
        ? window.RecallithmRichMedia.getPerfStats()
        : null);

    const rawBytes = Number(p.rawBootstrapBytes ?? p.raw_bootstrap_bytes ?? 0);
    const gzipBytes = Number(p.gzipBootstrapBytes ?? p.gzip_bootstrap_bytes ?? 0);
    const savingsPct = hasNum(p.gzipSavingsPct ?? p.gzip_savings_pct)
      ? Math.round(Number(p.gzipSavingsPct ?? p.gzip_savings_pct))
      : rawBytes > 0 && gzipBytes > 0
        ? Math.round((1 - gzipBytes / rawBytes) * 100)
        : null;

    const api304 = Number(p.apiEtag304Hits ?? p.api_etag_304_hits ?? 0);
    const static304 = Number(p.staticEtag304Hits ?? p.static_etag_304_hits ?? 0);
    const total304 = hasNum(p.etag304Hits) ? Number(p.etag304Hits) : api304 + static304;

    const dbBytes = Number(p.dbSizeBytes ?? p.db_size_bytes ?? 0);
    const lastSyncMs = p.lastSyncMs ?? p.last_sync_ms ?? c.lastSyncMs ?? p.lastBootstrapBuildMs;
    const bootMs = c.clientBootMs ?? c.bootMs ?? null;
    const idbMs = c.idbHydrationMs ?? c.hydrationMs ?? null;

    const katexHits = Number(katexStats?.hits || 0);
    const katexMisses = Number(katexStats?.misses || 0);
    const katexSize = Number(katexStats?.size || 0);
    const katexHitRate = hasNum(katexStats?.hitRatePct) ? `${Number(katexStats.hitRatePct).toFixed(1)}%` : "—";

    const tiles = [
      {
        label: "Bootstrap Gzip",
        value: rawBytes > 0 && gzipBytes > 0 ? `${formatBytesKb(gzipBytes)} (${savingsPct ?? 0}% saved)` : "—",
        sub: rawBytes > 0 ? `Raw ${formatBytesKb(rawBytes)}` : "Awaiting /api/perf",
      },
      {
        label: "ETag 304 Hits",
        value: String(total304),
        sub: `API ${api304} · Static ${static304}`,
      },
      {
        label: "SQLite DB & Sync",
        value: formatBytesKb(dbBytes),
        sub: `Last Sync: ${hasNum(lastSyncMs) ? `${Math.round(Number(lastSyncMs))} ms` : "—"}`,
      },
      {
        label: "Client Boot & IDB",
        value: hasNum(bootMs) ? `${Math.round(Number(bootMs))} ms` : "—",
        sub: `IDB Hydration: ${hasNum(idbMs) ? `${Number(idbMs).toFixed(1)} ms` : "—"}`,
      },
      {
        label: "KaTeX LRU Cache",
        value: katexHitRate,
        sub: `${katexSize} cached (${katexHits} hit / ${katexMisses} miss)`,
      },
    ];

    containerEl.innerHTML = `
      <div class="card an-perf-telemetry-card">
        <div class="card-header">
          <div>
            <h2>Machine Performance &amp; Cache Telemetry</h2>
            <p class="muted">Server gzip + ETag 304 memoization, SQLite WAL sync, IndexedDB hydration &amp; KaTeX LRU</p>
          </div>
          ${
            hasNum(p.bootstrapCacheHits)
              ? `<span class="badge badge-ok tabular">Bootstrap Memo: ${Number(p.bootstrapCacheHits)} hits / ${Number(p.bootstrapCacheMisses || 0)} misses</span>`
              : `<span class="badge tabular">Local Telemetry</span>`
          }
        </div>
        <div class="an-perf-grid" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(175px,1fr));gap:10px;">
          ${tiles
            .map(
              (t) => `
                <div style="border:1px solid var(--border,#e2e8f0);border-radius:10px;padding:10px 12px;background:var(--surface-alt,#f5f3ee);">
                  <div class="muted" style="font-size:0.72rem;text-transform:uppercase;font-weight:700;letter-spacing:0.03em;">${esc(t.label)}</div>
                  <div class="tabular" style="font-size:0.98rem;font-weight:800;margin:3px 0;">${esc(t.value)}</div>
                  <div class="muted tabular" style="font-size:0.74rem;">${esc(t.sub)}</div>
                </div>
              `
            )
            .join("")}
        </div>
      </div>
    `;
  }

  const analyticsApi = {
    renderFatigueGuardrail,
    renderReadinessAndLadder,
    renderDomainDifficultyHeatmap,
    renderColdTransferAndTrajectory,
    renderSkillMatrix,
    renderPacingDiagnostics,
    renderSprintCalendarStrip,
    renderDbHealthCard,
    renderFacetedAccuracyExplorer,
    renderPostAttemptTimeReport,
    renderMockProgressionMatrix,
    renderTimeAccuracyQuadrants,
    renderFsrs6ForgettingCurve,
    renderPerfTelemetryCard,
  };

  if (typeof window !== "undefined") {
    window.RecallithmAnalytics = analyticsApi;
  } else if (typeof globalThis !== "undefined") {
    globalThis.RecallithmAnalytics = analyticsApi;
  }
})();
