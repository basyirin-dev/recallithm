/* RECALLITHM — In-Memory 3-Week Relative-Date Synthetic Demo Dataset
 * Strictly references bundled starter_bank.json question IDs.
 * Zero network writes, zero IndexedDB persistence, zero personal sprint data.
 */
(function initRecallithmDemo() {
  "use strict";

  const ALL_DOMAINS = [
    "Standard English Conventions",
    "Information and Ideas",
    "Craft and Structure",
    "Expression of Ideas",
    "Algebra",
    "Advanced Math",
    "Problem-Solving and Data Analysis",
    "Geometry and Trigonometry",
  ];

  const RW_DOMAINS = new Set(ALL_DOMAINS.slice(0, 4));

  function pad2(n) {
    return String(n).padStart(2, "0");
  }

  function toYmd(dateObj) {
    return `${dateObj.getFullYear()}-${pad2(dateObj.getMonth() + 1)}-${pad2(dateObj.getDate())}`;
  }

  function daysOffsetIso(daysDelta, hour = 16, minute = 20) {
    const d = new Date();
    d.setDate(d.getDate() + daysDelta);
    d.setHours(hour, minute, 0, 0);
    return d.toISOString();
  }

  function daysOffsetYmd(daysDelta) {
    const d = new Date();
    d.setDate(d.getDate() + daysDelta);
    return toYmd(d);
  }

  function wrongChoiceFor(q) {
    if (!q) return "A";
    if (q.type === "spr") return "0";
    const ans = String(q.answer || "A").trim().toUpperCase();
    const opts = ["A", "B", "C", "D"].filter((c) => c !== ans);
    return opts[0] || "A";
  }

  function computeDerivedDemoState(questions, userProgress, missJournal, mockHistory, settings) {
    const attempts = Array.isArray(userProgress?.attempts) ? userProgress.attempts : [];
    const qMap = new Map((questions || []).map((q) => [q.id, q]));
    const todayYmd = toYmd(new Date());

    const domainAgg = {};
    for (const dom of ALL_DOMAINS) {
      domainAgg[dom] = {
        section: RW_DOMAINS.has(dom) ? "RW" : "Math",
        attempts: 0,
        correct: 0,
        totalSec: 0,
        byDiff: {
          easy: { n: 0, ok: 0 },
          medium: { n: 0, ok: 0 },
          hard: { n: 0, ok: 0 },
        },
      };
    }

    const skillAgg = new Map();
    const quadBuckets = {
      fast_accurate: { count: 0, questionIds: [] },
      deliberate_accurate: { count: 0, questionIds: [] },
      rush_error: { count: 0, questionIds: [] },
      slow_sink_error: { count: 0, questionIds: [] },
    };

    let rwSecSum = 0;
    let rwCount = 0;
    let mathSecSum = 0;
    let mathCount = 0;

    for (const att of attempts) {
      const q = qMap.get(att.questionId);
      const dom = att.domain || q?.domain || "Algebra";
      const sec = att.section || q?.section || (RW_DOMAINS.has(dom) ? "RW" : "Math");
      const skill = att.skill || q?.skill || dom;
      const diff = q?.difficulty || "medium";
      const timeSec = Math.max(5, Number(att.timeSec || 60));
      const ok = Boolean(att.correct);
      const targetSec = sec === "RW" ? 71 : 95;

      if (sec === "RW") {
        rwSecSum += timeSec;
        rwCount += 1;
      } else {
        mathSecSum += timeSec;
        mathCount += 1;
      }

      if (domainAgg[dom]) {
        domainAgg[dom].attempts += 1;
        if (ok) domainAgg[dom].correct += 1;
        domainAgg[dom].totalSec += timeSec;
        if (domainAgg[dom].byDiff[diff]) {
          domainAgg[dom].byDiff[diff].n += 1;
          if (ok) domainAgg[dom].byDiff[diff].ok += 1;
        }
      }

      if (!skillAgg.has(skill)) {
        skillAgg.set(skill, {
          skill,
          domain: dom,
          section: sec,
          attempts: 0,
          correct: 0,
          totalSec: 0,
          byDiff: {
            easy: { n: 0, ok: 0 },
            medium: { n: 0, ok: 0 },
            hard: { n: 0, ok: 0 },
          },
        });
      }
      const sk = skillAgg.get(skill);
      sk.attempts += 1;
      if (ok) sk.correct += 1;
      sk.totalSec += timeSec;
      if (sk.byDiff[diff]) {
        sk.byDiff[diff].n += 1;
        if (ok) sk.byDiff[diff].ok += 1;
      }

      const fastCut = Math.round(targetSec * 0.65);
      let qKey = "deliberate_accurate";
      if (ok && timeSec <= fastCut) qKey = "fast_accurate";
      else if (ok) qKey = "deliberate_accurate";
      else if (timeSec <= fastCut) qKey = "rush_error";
      else qKey = "slow_sink_error";

      quadBuckets[qKey].count += 1;
      if (quadBuckets[qKey].questionIds.length < 15 && !quadBuckets[qKey].questionIds.includes(att.questionId)) {
        quadBuckets[qKey].questionIds.push(att.questionId);
      }
    }

    const latestMock = mockHistory && mockHistory.length > 0 ? mockHistory[mockHistory.length - 1] : null;
    const totalAttempts = attempts.length;
    const totalCorrect = attempts.filter((a) => a.correct).length;
    const overallAcc = totalAttempts > 0 ? totalCorrect / totalAttempts : 0.78;
    const rwScore = latestMock ? latestMock.rw : Math.min(800, Math.max(400, Math.round((560 + overallAcc * 200) / 10) * 10));
    const mathScore = latestMock ? latestMock.math : Math.min(800, Math.max(400, Math.round((580 + overallAcc * 200) / 10) * 10));
    const totalScore = rwScore + mathScore;
    const bufferedTotal = Math.max(400, totalScore - 50);

    const domainStats = {};
    for (const dom of ALL_DOMAINS) {
      const agg = domainAgg[dom];
      const acc = agg.attempts > 0 ? Math.round((agg.correct / agg.attempts) * 100) : 0;
      const avgSec = agg.attempts > 0 ? Math.round(agg.totalSec / agg.attempts) : 0;
      const bars = agg.attempts > 0 ? Math.max(1, Math.min(7, Math.round((agg.correct / agg.attempts) * 7))) : 4;
      domainStats[dom] = {
        section: agg.section,
        attempts: agg.attempts,
        correct: agg.correct,
        accuracy_pct: acc,
        avg_sec: avgSec,
        bars,
        max_bars: 7,
        target_sec: agg.section === "RW" ? 71 : 95,
        by_difficulty: agg.byDiff,
      };
    }

    const mjList = Array.isArray(missJournal) ? missJournal : [];
    const unresolved = mjList.filter((m) => !m.coldResolved);
    const resolved = mjList.filter((m) => Boolean(m.coldResolved));
    const dueToday = unresolved.filter((m) => !m.fsrs?.dueDate || m.fsrs.dueDate <= todayYmd);
    const transferRate = mjList.length > 0 ? Math.round((resolved.length / mjList.length) * 100) : 0;

    const totalQ = Math.max(1, totalAttempts);
    const quadrants = {
      total_attempts: totalAttempts,
      fast_accurate: {
        count: quadBuckets.fast_accurate.count,
        pct: Math.round((quadBuckets.fast_accurate.count / totalQ) * 100),
        questionIds: quadBuckets.fast_accurate.questionIds,
      },
      deliberate_accurate: {
        count: quadBuckets.deliberate_accurate.count,
        pct: Math.round((quadBuckets.deliberate_accurate.count / totalQ) * 100),
        questionIds: quadBuckets.deliberate_accurate.questionIds,
      },
      rush_error: {
        count: quadBuckets.rush_error.count,
        pct: Math.round((quadBuckets.rush_error.count / totalQ) * 100),
        questionIds: quadBuckets.rush_error.questionIds,
      },
      slow_sink_error: {
        count: quadBuckets.slow_sink_error.count,
        pct: Math.round((quadBuckets.slow_sink_error.count / totalQ) * 100),
        questionIds: quadBuckets.slow_sink_error.questionIds,
      },
    };

    const skillsArray = Array.from(skillAgg.values()).map((sk) => ({
      skill: sk.skill,
      domain: sk.domain,
      section: sk.section,
      attempts: sk.attempts,
      correct: sk.correct,
      accuracy_pct: sk.attempts > 0 ? Math.round((sk.correct / sk.attempts) * 100) : 0,
      avg_sec: sk.attempts > 0 ? Math.round(sk.totalSec / sk.attempts) : 0,
      by_difficulty: sk.byDiff,
    }));

    const examDate = settings?.studentProfile?.examDate || daysOffsetYmd(28);
    const targetScore = Number(settings?.studentProfile?.targetScore || 1500);

    const analytics = {
      rw: rwScore,
      math: mathScore,
      total: totalScore,
      bluebook_buffered_total: bufferedTotal,
      bluebook_target_for_goal: `${Math.min(1600, targetScore + 50)}`,
      confidence_band: { low: Math.max(400, totalScore - 40), high: Math.min(1600, totalScore + 40) },
      anchor_label: "Synthetic Demo",
      anchor_rw: mockHistory?.[0]?.rw || 620,
      anchor_math: mockHistory?.[0]?.math || 640,
      post_anchor_attempts: totalAttempts,
      pacing_summary: {
        rwAvgSec: rwCount > 0 ? Math.round(rwSecSum / rwCount) : 0,
        mathAvgSec: mathCount > 0 ? Math.round(mathSecSum / mathCount) : 0,
        rwTargetSec: 71,
        mathTargetSec: 95,
      },
      domain_stats: domainStats,
    };

    const coachSnapshot = {
      generated_at: new Date().toISOString(),
      exam_date: examDate,
      target_score: targetScore,
      fsrs_miss_due_count: dueToday.length,
      fsrs_w20: 0.1542,
      fsrs_calibrated: true,
      fsrs_log_count: 24,
      fsrs_horizon_forecast: {
        examDate,
        meanRetrievabilityPct: 89,
        atRiskCount: dueToday.length,
        activeCards: unresolved.length,
      },
      cold_resolve_transfer: {
        total_logged: mjList.length,
        cold_resolved: resolved.length,
        unresolved: unresolved.length,
        transfer_rate_pct: transferRate,
      },
      time_accuracy_quadrants: quadrants,
      pacing_summary: analytics.pacing_summary,
      domain_stats: domainStats,
      skill_mastery: skillsArray,
    };

    return {
      analytics,
      coachSnapshot,
      coldResolveQueue: dueToday.length > 0 ? dueToday : unresolved,
    };
  }

  function buildDemoPayload(starterQuestions, vocabBank) {
    const pool = Array.isArray(starterQuestions) ? starterQuestions.filter((q) => q && q.id) : [];
    const byDomain = new Map();
    for (const q of pool) {
      if (!byDomain.has(q.domain)) byDomain.set(q.domain, []);
      byDomain.get(q.domain).push(q);
    }

    // Select 4 items per domain (32 total) spanning Easy/Med/Hard across 21 relative days
    const planSpecs = [
      { dom: "Standard English Conventions", idx: 0, day: -20, ok: true, sec: 42 },
      { dom: "Standard English Conventions", idx: 1, day: -17, ok: false, sec: 36, root: "misread_trap", rule: "Two independent clauses require a period, semicolon, or comma + FANBOYS." },
      { dom: "Standard English Conventions", idx: 4, day: -11, ok: true, sec: 58 },
      { dom: "Standard English Conventions", idx: 5, day: -2, ok: false, sec: 92, root: "conceptual", rule: "Check subject-verb agreement across nonessential appositive phrases." },

      { dom: "Information and Ideas", idx: 0, day: -19, ok: true, sec: 55 },
      { dom: "Information and Ideas", idx: 1, day: -14, ok: true, sec: 64 },
      { dom: "Information and Ideas", idx: 2, day: -8, ok: false, sec: 104, root: "misread_trap", rule: "Reject choices that extrapolate beyond the stated experimental scope." },
      { dom: "Information and Ideas", idx: 3, day: -1, ok: true, sec: 67 },

      { dom: "Craft and Structure", idx: 0, day: -18, ok: true, sec: 38 },
      { dom: "Craft and Structure", idx: 1, day: -13, ok: true, sec: 52 },
      { dom: "Craft and Structure", idx: 2, day: -6, ok: true, sec: 61 },
      { dom: "Craft and Structure", idx: 3, day: -2, ok: true, sec: 49 },

      { dom: "Expression of Ideas", idx: 0, day: -16, ok: true, sec: 44 },
      { dom: "Expression of Ideas", idx: 1, day: -12, ok: true, sec: 51 },
      { dom: "Expression of Ideas", idx: 2, day: -5, ok: true, sec: 59 },
      { dom: "Expression of Ideas", idx: 3, day: -1, ok: true, sec: 43 },

      { dom: "Algebra", idx: 0, day: -20, ok: true, sec: 54 },
      { dom: "Algebra", idx: 1, day: -15, ok: true, sec: 72 },
      { dom: "Algebra", idx: 2, day: -9, ok: true, sec: 81 },
      { dom: "Algebra", idx: 3, day: -3, ok: false, sec: 48, root: "pacing_panic", rule: "Check the target expression (e.g., 6x vs. x) before submitting." },

      { dom: "Advanced Math", idx: 0, day: -18, ok: true, sec: 62 },
      { dom: "Advanced Math", idx: 1, day: -12, ok: true, sec: 84 },
      { dom: "Advanced Math", idx: 2, day: -7, ok: false, sec: 126, root: "desmos_missed", rule: "Graph y = LHS and y = RHS in Desmos to verify nonlinear intersections." },
      { dom: "Advanced Math", idx: 3, day: -1, ok: true, sec: 79 },

      { dom: "Problem-Solving and Data Analysis", idx: 0, day: -16, ok: true, sec: 59 },
      { dom: "Problem-Solving and Data Analysis", idx: 1, day: -10, ok: true, sec: 68 },
      { dom: "Problem-Solving and Data Analysis", idx: 2, day: -4, ok: false, sec: 118, root: "conceptual", rule: "Separate percent-of-total from percent-change denominators." },
      { dom: "Problem-Solving and Data Analysis", idx: 3, day: 0, ok: true, sec: 64 },

      { dom: "Geometry and Trigonometry", idx: 0, day: -14, ok: true, sec: 61 },
      { dom: "Geometry and Trigonometry", idx: 1, day: -9, ok: true, sec: 77 },
      { dom: "Geometry and Trigonometry", idx: 2, day: -5, ok: true, sec: 88 },
      { dom: "Geometry and Trigonometry", idx: 3, day: 0, ok: true, sec: 74 },
    ];

    const attempts = [];
    const missJournal = [];
    let missCounter = 0;

    for (let i = 0; i < planSpecs.length; i += 1) {
      const spec = planSpecs[i];
      const list = byDomain.get(spec.dom) || pool;
      if (!list.length) continue;
      const q = list[spec.idx % list.length];
      const ts = daysOffsetIso(spec.day, 15 + (i % 5), (i * 7) % 60);
      const userAns = spec.ok ? String(q.answer || "A") : wrongChoiceFor(q);

      attempts.push({
        questionId: q.id,
        section: q.section,
        domain: q.domain,
        skill: q.skill,
        correct: spec.ok,
        userAnswer: userAns,
        firstAnswer: userAns,
        timeSec: spec.sec,
        changedAnswerCount: 0,
        mode: "drill",
        timestamp: ts,
      });

      if (!spec.ok) {
        missCounter += 1;
        const isResolved = missCounter <= 2;
        const dueOffset = isResolved ? 6 : missCounter === 3 ? -2 : missCounter === 4 ? -1 : 0;
        missJournal.push({
          id: `demo-mj-${missCounter}`,
          questionId: q.id,
          section: q.section,
          domain: q.domain,
          skill: q.skill,
          rootCause: spec.root || "conceptual",
          whyMissed: "Selected distractor under timed practice.",
          trapTemptation: q.trap_note || "Plausible partial match on first skim.",
          fixingRule: spec.rule || "Verify all constraints before locking final choice.",
          tags: ["demo", q.section.toLowerCase()],
          coldResolved: isResolved,
          createdAt: ts,
          updatedAt: ts,
          fsrs: {
            stability: isResolved ? 8.4 : 1.8,
            difficulty: 5.4,
            reps: isResolved ? 3 : 1,
            lapses: isResolved ? 0 : 1,
            state: isResolved ? "review" : "relearning",
            lastReviewDate: daysOffsetYmd(spec.day),
            dueDate: daysOffsetYmd(dueOffset),
            schedulerVersion: "fsrs-6",
          },
        });
      }
    }

    const mockHistory = [
      {
        id: "demo-mock-1",
        timestamp: daysOffsetIso(-18, 10, 0),
        mode: "adaptive_mock",
        total: 1260,
        rw: 620,
        math: 640,
        rwM1Correct: 21,
        rwM1Total: 27,
        rwM2Correct: 15,
        rwM2Total: 27,
        rwTrack: "hard",
        mathM1Correct: 17,
        mathM1Total: 22,
        mathM2Correct: 13,
        mathM2Total: 22,
        mathTrack: "hard",
        durationSec: 6900,
      },
      {
        id: "demo-mock-2",
        timestamp: daysOffsetIso(-3, 10, 0),
        mode: "adaptive_mock",
        total: 1420,
        rw: 700,
        math: 720,
        rwM1Correct: 25,
        rwM1Total: 27,
        rwM2Correct: 21,
        rwM2Total: 27,
        rwTrack: "hard",
        mathM1Correct: 21,
        mathM1Total: 22,
        mathM2Correct: 16,
        mathM2Total: 22,
        mathTrack: "hard",
        durationSec: 6620,
      },
    ];

    const settings = {
      fsrsRetention: 0.9,
      autoFsrsOnNext: true,
      analyticsConsent: false,
      studentProfile: {
        displayName: "Demo Student",
        examDate: daysOffsetYmd(28),
        targetScore: 1500,
        baselineScore: 1260,
      },
    };

    const userProgress = {
      attempts,
      markedIds: pool[2] ? [pool[2].id] : [],
      vocabProgress: {},
      mockHistory,
      dailyLog: {},
      streak: { current: 6, longest: 9, lastDate: toYmd(new Date()) },
      importedQuestions: [],
      missJournal,
      reviewLogs: [],
      processedEventIds: [],
      questionToolsState: {},
      settings,
    };

    const derived = computeDerivedDemoState(pool, userProgress, missJournal, mockHistory, settings);
    return {
      userProgress,
      missJournal,
      settings,
      vocabCount: Array.isArray(vocabBank) ? vocabBank.length : 0,
      ...derived,
    };
  }

  window.RecallithmDemo = {
    buildDemoPayload,
    computeDerivedDemoState,
  };
})();
