// Standalone Monte Carlo balance simulator for 《星核修复计划》
// This file is NOT loaded by index.html. Run with Node:
//   node simulate.js 1000
(function (root) {
  "use strict";

  let engine = null;
  let bundle = null;

  function resolveDeps() {
    if (typeof module !== "undefined" && module.exports) {
      const path = require("path");
      if (!engine) engine = require(path.join(__dirname, "..", "engine.js"));
      if (!bundle) bundle = require(path.join(__dirname, "..", "data.js"));
    } else {
      engine = root.StarCoreEngine;
      bundle = root.STAR_CORE_RAW_DATA;
    }
    return { engine, bundle };
  }

  // Fast deterministic PRNG (Mulberry32) for reproducible Monte Carlo runs
  function makeRng(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0;
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const STAGE_FLAG_GROUPS = {
    order: ["salvaged_blueprints", "thermal_discipline", "phase_harmonized", "shield_calibrated", "core_harmonized"],
    supernova: ["greedy_harvest", "overdrive_pact", "rift_siphon_overclock", "singularity_unleashed", "protocol_supernova"],
    cryo: ["cryo_archive_found", "coolant_stockpile", "beacon_encrypted", "cryo_seal_ready", "protocol_cryo_ark"]
  };

  function simOptValue(ef, state, data) {
    const d = engine.getDerived(state, data);
    const income = Math.max(10, d.autoGainPerSec);
    const sdVal = (ef.stardust || 0) / (income * 20);
    const stabVal = (ef.stability || 0) * 0.06;
    const multVal = (((ef.auto_mult || 1) - 1) + ((ef.click_mult || 1) - 1)) * 4;
    const heatVal = -(ef.overheat || 0) * 0.015;
    return sdVal + stabVal + multVal + heatVal;
  }

  function pickSimEventChoice(ev, profile, state, data, rng) {
    const orderSet = STAGE_FLAG_GROUPS.order;
    const superSet = STAGE_FLAG_GROUPS.supernova;
    const cryoSet = STAGE_FLAG_GROUPS.cryo;
    const aFlag = ev.option_a_flags || "";
    const bFlag = ev.option_b_flags || "";
    const aF = ev.option_a_effects || {};
    const bF = ev.option_b_effects || {};
    const pref = profile === "order" ? orderSet : (profile === "cryo" ? cryoSet : (profile === "supernova" ? superSet : null));
    const avoid = profile === "order" ? ["protocol_supernova", "protocol_cryo_ark"]
      : (profile === "cryo" ? ["protocol_supernova"]
        : (profile === "supernova" ? ["protocol_cryo_ark"] : []));
    const aAvoid = avoid.indexOf(aFlag) !== -1;
    const bAvoid = avoid.indexOf(bFlag) !== -1;
    if (aAvoid && !bAvoid) return "B";
    if (bAvoid && !aAvoid) return "A";
    if (pref) {
      const aPref = pref.indexOf(aFlag) !== -1 && !aAvoid;
      const bPref = pref.indexOf(bFlag) !== -1 && !bAvoid;
      if (aPref && !bPref) return "A";
      if (bPref && !aPref) return "B";
    }
    const aVal = simOptValue(aF, state, data);
    const bVal = simOptValue(bF, state, data);
    if (profile === "balanced") {
      const noise = (rng() - 0.5) * 2.0;
      return aVal + noise >= bVal ? "A" : "B";
    }
    return aVal >= bVal ? "A" : "B";
  }

  function findNextBuy(state, data) {
    let msId = null, msCost = Infinity;
    let cheapId = null, cheapCost = Infinity;
    const ups = data.upgrades;
    for (let i = 0; i < ups.length; i++) {
      const u = ups[i];
      if (!engine.canBuyUpgrade(state, u)) continue;
      const cost = engine.getUpgradeCost(u, state.levels[u.id]);
      if (u.stage === state.stage && u.type === "milestone") {
        if (cost < msCost) { msCost = cost; msId = u.id; }
      } else if (cost < cheapCost) {
        cheapCost = cost;
        cheapId = u.id;
      }
    }
    return {
      msId,
      msCost,
      cheapId,
      cheapCost,
      minCost: Math.min(msCost, cheapCost)
    };
  }

  function simulate(runs, rawBundle) {
    const deps = resolveDeps();
    const n = typeof runs === "number" && runs > 0 ? Math.floor(runs) : 1000;
    const data = engine.loadGameData(rawBundle || deps.bundle);

    const durationsMin = [];
    const firstUnlocks = [];
    const maxGaps = [];
    const eventCounts = [];
    const endingCounts = {
      E1_PERFECT_IGNITION: 0,
      E2_SUPERNOVA_GAMBIT: 0,
      E3_CRYO_PRESERVATION: 0
    };
    let deadlocks = 0;
    let consecutiveRepeatEvents = 0;

    const baseClickRates = { 1: 1.8, 2: 1.4, 3: 1.1, 4: 1.3, 5: 1.5 };
    const profiles = ["order", "supernova", "cryo", "balanced", "balanced"];

    for (let r = 0; r < n; r++) {
      const rng = makeRng(20261220 + r * 7919);
      const state = engine.createInitialState(data);
      state._skipAchievements = true;
      const clickScale = 0.90 + rng() * 0.20; // [0.90x, 1.10x] around ~1.00x
      const profile = profiles[r % profiles.length];
      let clickCarry = 0;
      let prevEvId = null;
      let buyCand = findNextBuy(state, data);

      for (let sec = 0; sec < 10800; sec++) {
        // Resolve pending event immediately (1s reaction time in sim)
        if (state.pendingEvent) {
          if (state.pendingEvent.id === prevEvId) {
            consecutiveRepeatEvents += 1;
          }
          prevEvId = state.pendingEvent.id;
          const choice = pickSimEventChoice(state.pendingEvent, profile, state, data, rng);
          engine.resolveEventChoice(state, data, choice, rng);
          if (state.ending) break;
        }

        // Player clicks according to stage mechanics
        const rate = baseClickRates[state.stage] * clickScale;
        clickCarry += rate;
        const clicksNow = Math.floor(clickCarry);
        clickCarry -= clicksNow;

        if (state.stage === 2) {
          // Toggle cool mode if overheating above 78%
          state.coolMode = state.overheat > 78;
        }

        for (let c = 0; c < clicksNow; c++) {
          if (state.stage === 3) {
            const ph = Math.floor((state.elapsedSec % 9) / 3);
            // Skip clicking during repair if stability is already healthy (> 78)
            if (ph === 1 && state.stability > 78) continue;
          }
          engine.handleCoreClick(state, data, rng);
          if (state.ending) break;
        }
        if (state.ending) break;

        // Greedy purchase: milestone first, else cheapest affordable upgrade
        while (buyCand && state.stardust >= buyCand.minCost) {
          let bought = false;
          if (buyCand.msId && state.stardust >= buyCand.msCost) {
            bought = engine.buyUpgrade(state, data, buyCand.msId);
          } else if (buyCand.cheapId && state.stardust >= buyCand.cheapCost) {
            bought = engine.buyUpgrade(state, data, buyCand.cheapId);
          }
          if (!bought) break;
          buyCand = findNextBuy(state, data);
        }

        engine.stepSecond(state, data, rng);
        if (state.ending) break;
      }

      if (!state.ending) {
        deadlocks += 1;
      } else {
        endingCounts[state.ending.id] = (endingCounts[state.ending.id] || 0) + 1;
      }
      durationsMin.push(state.elapsedSec / 60);
      firstUnlocks.push(state.firstUnlockSec !== null ? state.firstUnlockSec : 9999);
      maxGaps.push(state.maxDecisionGapSec);
      eventCounts.push(state.eventHistory.length);
    }

    durationsMin.sort((a, b) => a - b);
    firstUnlocks.sort((a, b) => a - b);
    maxGaps.sort((a, b) => a - b);

    const pct = (arr, p) => arr[Math.min(arr.length - 1, Math.floor(arr.length * p))];
    const avg = (arr) => arr.reduce((s, x) => s + x, 0) / arr.length;

    const medianMinutes = Number(pct(durationsMin, 0.5).toFixed(2));
    const p90Minutes = Number(pct(durationsMin, 0.9).toFixed(2));
    const minMinutes = Number(durationsMin[0].toFixed(2));
    const maxMinutes = Number(durationsMin[durationsMin.length - 1].toFixed(2));
    const firstUnlockMaxSec = firstUnlocks[firstUnlocks.length - 1];
    const firstUnlockMedianSec = pct(firstUnlocks, 0.5);
    const maxDecisionGapSec = maxGaps[maxGaps.length - 1];
    const avgEventsTriggered = Number(avg(eventCounts).toFixed(2));

    const summary = {
      runs: n,
      medianMinutes,
      p90Minutes,
      minMinutes,
      maxMinutes,
      firstUnlockMedianSec,
      firstUnlockMaxSec,
      maxDecisionGapSec,
      avgEventsTriggered,
      consecutiveRepeatEvents,
      deadlocks,
      endingCounts,
      acceptancePassed:
        medianMinutes >= 90 &&
        medianMinutes <= 120 &&
        p90Minutes <= 120 &&
        firstUnlockMaxSec <= 60 &&
        maxDecisionGapSec <= 180 &&
        consecutiveRepeatEvents === 0 &&
        deadlocks === 0 &&
        endingCounts.E1_PERFECT_IGNITION > 0 &&
        endingCounts.E2_SUPERNOVA_GAMBIT > 0 &&
        endingCounts.E3_CRYO_PRESERVATION > 0
    };
    return summary;
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { simulate, makeRng };
  }
  root.simulate = simulate;

  if (typeof require !== "undefined" && typeof module !== "undefined" && require.main === module) {
    const n = Number(process.argv[2] || 1000);
    const result = simulate(n);
    console.log(JSON.stringify(result, null, 2));
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
