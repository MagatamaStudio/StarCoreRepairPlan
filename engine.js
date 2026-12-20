// Core game engine + headless Monte Carlo simulator for 《星核修复计划》
(function (root) {
  "use strict";

  const STAGE_CONFIG = {
    1: {
      name: "残骸拾荒",
      buttonLabel: "聚尘脉冲",
      buttonSub: "点击采集游离星尘 · 每20击扫描爆发",
      goalText: "建立自动拾荒艇与货舱扩容，购入【聚尘核心重启】进入第 2 阶段",
      baseDecayPerMin: 0.35,
      baseCoolPerSec: 1.5,
      mechMult: 1.15
    },
    2: {
      name: "轨道矩阵",
      buttonLabel: "过载校准",
      buttonLabelCool: "主动泄压",
      buttonSub: "维持 45%–80% 过载甜蜜区以放大自动产出 · 警惕 90% 锁死",
      goalText: "利用甜蜜区放大产能，购入【热能旁路总阀】进入第 3 阶段",
      baseDecayPerMin: 0.60,
      baseCoolPerSec: 1.8,
      mechMult: 1.0
    },
    3: {
      name: "裂隙共鸣",
      buttonLabel: "相位锁定",
      buttonSub: "看准 3 秒轮转相位环：金·高产 / 蓝·修复 / 紫·蓄能",
      goalText: "卡准三色相位累积共鸣，购入【三相谐振合闸】进入第 4 阶段",
      baseDecayPerMin: 0.85,
      baseCoolPerSec: 2.2,
      mechMult: 1.55
    },
    4: {
      name: "奇点镇压",
      buttonLabel: "磁约束镇压",
      buttonSub: "点击镇压热异常节点，消耗 8% 过载换取爆发星尘与护盾",
      goalText: "压制狂暴吸积盘异常，购入【磁约束闭环】进入第 5 阶段",
      baseDecayPerMin: 1.20,
      baseCoolPerSec: 2.8,
      mechMult: 1.60
    },
    5: {
      name: "星核点火",
      buttonLabel: "终局注能",
      buttonSub: "消耗星尘推进星核同步率 · 75% 须购入【终极点火锁】",
      goalText: "将同步率推进至 100%（或启动冰封协议）以触发最终结局",
      baseDecayPerMin: 1.50,
      baseCoolPerSec: 3.5,
      mechMult: 1.50
    }
  };

  function parseCSV(text) {
    const rows = [];
    let row = [];
    let field = "";
    let inQuotes = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (inQuotes) {
        if (ch === "\"") {
          if (i + 1 < text.length && text[i + 1] === "\"") {
            field += "\"";
            i++;
          } else {
            inQuotes = false;
          }
        } else {
          field += ch;
        }
      } else {
        if (ch === "\"") {
          inQuotes = true;
        } else if (ch === ",") {
          row.push(field);
          field = "";
        } else if (ch === "\n") {
          row.push(field);
          field = "";
          if (row.length > 1 || (row.length === 1 && row[0].trim() !== "")) {
            rows.push(row);
          }
          row = [];
        } else if (ch !== "\r") {
          field += ch;
        }
      }
    }
    if (field.length > 0 || row.length > 0) {
      row.push(field);
      if (row.length > 1 || (row.length === 1 && row[0].trim() !== "")) {
        rows.push(row);
      }
    }
    if (rows.length < 2) return [];
    const headers = rows[0];
    const result = [];
    for (let r = 1; r < rows.length; r++) {
      const cols = rows[r];
      const obj = {};
      for (let c = 0; c < headers.length; c++) {
        obj[headers[c]] = cols[c] !== undefined ? cols[c] : "";
      }
      result.push(obj);
    }
    return result;
  }

  function loadGameData(rawBundle) {
    const bundle = rawBundle || (typeof root !== "undefined" && root.STAR_CORE_RAW_DATA) || null;
    if (!bundle) {
      throw new Error("Missing STAR_CORE_RAW_DATA bundle");
    }
    const upgrades = JSON.parse(bundle.RAW_UPGRADES_JSON);
    const upgradeMap = Object.create(null);
    for (let i = 0; i < upgrades.length; i++) {
      const u = upgrades[i];
      u._parsedRequires = [];
      if (u.requires && Array.isArray(u.requires.upgrades)) {
        for (let j = 0; j < u.requires.upgrades.length; j++) {
          const parts = u.requires.upgrades[j].split(":");
          u._parsedRequires.push({ id: parts[0], minLevel: Number(parts[1]) });
        }
      }
      upgradeMap[u.id] = u;
    }

    const csvRows = parseCSV(bundle.RAW_EVENTS_CSV);
    const events = csvRows.map((row) => ({
      id: row.id,
      stage: Number(row.stage),
      title: row.title,
      text: row.text,
      rarity: row.rarity,
      weight: Number(row.weight),
      cooldown_sec: Number(row.cooldown_sec),
      once: row.once === "true",
      required_flag: row.required_flag || "",
      option_a_text: row.option_a_text,
      option_a_effects: JSON.parse(row.option_a_effects),
      option_a_flags: row.option_a_flags || "",
      option_b_text: row.option_b_text,
      option_b_effects: JSON.parse(row.option_b_effects),
      option_b_flags: row.option_b_flags || "",
      ending_hint: row.ending_hint || "",
      tags: row.tags || ""
    }));
    const eventMap = Object.create(null);
    for (let i = 0; i < events.length; i++) {
      eventMap[events[i].id] = events[i];
    }

    const endingsConfig = JSON.parse(bundle.RAW_ENDINGS_JSON);
    const achievements = JSON.parse(bundle.RAW_ACHIEVEMENTS_JSON);

    return {
      upgrades,
      upgradeMap,
      events,
      eventMap,
      endingsConfig,
      achievements
    };
  }

  function createInitialState(data) {
    const levels = Object.create(null);
    for (let i = 0; i < data.upgrades.length; i++) {
      levels[data.upgrades[i].id] = 0;
    }
    return {
      version: 1,
      stage: 1,
      stardust: 0,
      lifetimeStardust: 0,
      stability: 75,
      overheat: 0,
      syncRate: 0,
      coolMode: false,
      overheatLockedUntil: 0,
      overheatLockouts: 0,
      shutdownUntil: 0,
      emergencyShutdowns: 0,
      elapsedSec: 0,
      totalClicks: 0,
      stage1ClickCounter: 0,
      comboCount: 0,
      comboExpiresAt: 0,
      resonanceStacks: 0,
      phasePerfectStreak: 0,
      maxResonanceBurstHit: false,
      sweetspotSec: 0,
      anomalies: [],
      nextAnomalyAt: 18,
      nextAnomalyUid: 1,
      anomaliesSuppressed: 0,
      levels,
      flags: [],
      unlocks: [],
      eventAutoMult: 1.0,
      eventClickMult: 1.0,
      triggeredOnceEvents: [],
      eventCooldowns: Object.create(null),
      lastEventId: null,
      nextEventAt: 105,
      idleDecisionSec: 0,
      maxDecisionGapSec: 0,
      firstUnlockSec: null,
      pendingEvent: null,
      lastEventResult: null,
      eventHistory: [],
      riskyChoices: 0,
      safeChoices: 0,
      rareEventsResolved: 0,
      unlockedAchievements: [],
      stageTimestamps: { 1: 0 },
      ignitionMilestonesHit: { 25: false, 50: false, 75: false },
      ending: null,
      totalUpgradeLevels: 0,
      _rev: 0
    };
  }

  function getUpgradeCost(u, level) {
    if (level >= u.max_level) return Infinity;
    return Math.round(u.base_cost * Math.pow(u.cost_mult, level));
  }

  function canBuyUpgrade(state, u) {
    if (state.ending) return false;
    if (u.stage > state.stage) return false;
    const lv = state.levels[u.id] || 0;
    if (lv >= u.max_level) return false;
    const reqs = u._parsedRequires;
    for (let i = 0; i < reqs.length; i++) {
      if ((state.levels[reqs[i].id] || 0) < reqs[i].minLevel) return false;
    }
    if (u.requires && Array.isArray(u.requires.flags)) {
      for (let i = 0; i < u.requires.flags.length; i++) {
        if (state.flags.indexOf(u.requires.flags[i]) === -1) return false;
      }
    }
    return true;
  }

  function computeDerived(state, data) {
    let clickFlat = 0;
    let clickMult = 0;
    let autoFlat = 0;
    let autoMult = 0;
    let storageCap = 1500;
    let stabilityMax = 100;
    let stabilityFloor = 0;
    let stabilityDecayMult = 1.0;
    let stabilityRegen = 0;
    let scanBurstMult = 0;
    let overheatPerClick = state.stage >= 2 ? 3.0 : 0;
    let sweetspotMultAdd = 0;
    let sweetspotWidth = 0;
    let overheatCoolRate = 0;
    let overheatDamageMult = 1.0;
    let coolToStardustRatio = 0;
    let overheatCapSafe = 80;
    let repairPhaseHeal = 0;
    let resonanceStackCap = 3;
    let resonanceBonus = 0;
    let suppressEfficiency = 0;
    let shieldPerSuppress = 0;
    let overheatGenAdd = 0;
    let suppressBurstMult = 0;
    let anomalyPenaltyMult = 1.0;
    let ignitionPerClickMult = 0;
    let ignitionCostMult = 1.0;

    const ups = data.upgrades;
    for (let i = 0; i < ups.length; i++) {
      const u = ups[i];
      const lv = state.levels[u.id] || 0;
      if (lv <= 0) continue;
      const ef = u.effect;
      if (ef.click_flat) clickFlat += ef.click_flat * lv;
      if (ef.click_mult) clickMult += ef.click_mult * lv;
      if (ef.auto_flat) autoFlat += ef.auto_flat * lv;
      if (ef.auto_mult) autoMult += ef.auto_mult * lv;
      if (ef.storage_cap_add) storageCap += ef.storage_cap_add * lv;
      if (ef.stability_max_add) stabilityMax += ef.stability_max_add * lv;
      if (ef.stability_floor) stabilityFloor = Math.max(stabilityFloor, ef.stability_floor);
      if (ef.stability_decay_mult) stabilityDecayMult *= Math.pow(ef.stability_decay_mult, lv);
      if (ef.stability_regen) stabilityRegen += ef.stability_regen * lv;
      if (ef.scan_burst_mult) scanBurstMult += ef.scan_burst_mult * lv;
      if (ef.overheat_per_click) overheatPerClick = ef.overheat_per_click;
      if (ef.sweetspot_mult_add) sweetspotMultAdd += ef.sweetspot_mult_add * lv;
      if (ef.sweetspot_width) sweetspotWidth += ef.sweetspot_width * lv;
      if (ef.overheat_cool_rate) overheatCoolRate += ef.overheat_cool_rate * lv;
      if (ef.overheat_damage_mult) overheatDamageMult *= Math.pow(ef.overheat_damage_mult, lv);
      if (ef.cool_to_stardust_ratio) coolToStardustRatio += ef.cool_to_stardust_ratio * lv;
      if (ef.overheat_cap_safe) overheatCapSafe = Math.max(overheatCapSafe, ef.overheat_cap_safe);
      if (ef.repair_phase_heal) repairPhaseHeal += ef.repair_phase_heal * lv;
      if (ef.resonance_stack_cap) resonanceStackCap += ef.resonance_stack_cap * lv;
      if (ef.resonance_bonus) resonanceBonus += ef.resonance_bonus * lv;
      if (ef.suppress_efficiency) suppressEfficiency += ef.suppress_efficiency * lv;
      if (ef.shield_per_suppress) shieldPerSuppress += ef.shield_per_suppress * lv;
      if (ef.overheat_gen_add) overheatGenAdd += ef.overheat_gen_add * lv;
      if (ef.suppress_burst_mult) suppressBurstMult += ef.suppress_burst_mult * lv;
      if (ef.anomaly_penalty_mult) anomalyPenaltyMult *= Math.pow(ef.anomaly_penalty_mult, lv);
      if (ef.ignition_per_click_mult) ignitionPerClickMult += ef.ignition_per_click_mult * lv;
      if (ef.ignition_cost_mult) ignitionCostMult *= Math.pow(ef.ignition_cost_mult, lv);
    }

    const cfg = STAGE_CONFIG[state.stage];
    const sweetspotMin = 45;
    const sweetspotMax = Math.min(89, 80 + sweetspotWidth + (overheatCapSafe > 80 ? 3 : 0));
    const inSweetspot = state.stage === 2 && state.overheat >= sweetspotMin && state.overheat <= sweetspotMax;
    let stageMechMult = cfg.mechMult;
    if (state.stage === 2) {
      stageMechMult = inSweetspot ? (1.65 + sweetspotMultAdd) : 1.0;
      if (state.unlocks.indexOf("high_heat_bonus") !== -1 && state.overheat >= 75) {
        stageMechMult += 0.25;
      }
    }
    if (state.stage >= 3 && state.unlocks.indexOf("triple_phase_synergy") !== -1) {
      stageMechMult += 0.12;
    }
    if (state.stage >= 4 && state.unlocks.indexOf("order_resonance_boost") !== -1) {
      stageMechMult += 0.15;
    }

    const comboActiveMult = state.comboCount >= 20 ? 1.10 : 1.0;
    const baseClickGain = (1 + clickFlat) * (1 + clickMult) * state.eventClickMult * stageMechMult * comboActiveMult;
    const autoGainPerSec = autoFlat * (1 + autoMult) * state.eventAutoMult * stageMechMult;
    const ignitionCost = Math.round(450000 * ignitionCostMult);
    const ignitionSyncPerClick = 0.030 * (1 + ignitionPerClickMult);

    const phaseIdx = Math.floor((state.elapsedSec % 9) / 3);
    const phaseName = phaseIdx === 0 ? "yield" : (phaseIdx === 1 ? "repair" : "charge");

    return {
      clickGain: baseClickGain,
      autoGainPerSec,
      storageCap,
      stabilityMax,
      stabilityFloor,
      stabilityDecayMult,
      stabilityRegen,
      scanBurstMult,
      overheatPerClick,
      sweetspotMin,
      sweetspotMax,
      inSweetspot,
      sweetspotMultAdd,
      overheatCoolRate,
      overheatDamageMult,
      coolToStardustRatio,
      repairPhaseHeal,
      resonanceStackCap,
      resonanceBonus,
      suppressEfficiency,
      shieldPerSuppress,
      overheatGenAdd,
      suppressBurstMult,
      anomalyPenaltyMult,
      ignitionCost,
      ignitionSyncPerClick,
      phaseName,
      totalUpgradeLevels: state.totalUpgradeLevels || 0,
      stageMechMult
    };
  }

  // Cached wrapper: raw stat recomputation only when an upgrade, flag, unlock, stage or heat-combo bucket changes
  function getDerived(state, data) {
    const comboActive = state.comboCount >= 20 && state.elapsedSec <= state.comboExpiresAt;
    const heatKey = state.stage === 2 ? "|" + Math.floor(state.overheat) : "";
    const sig = (state._rev || 0) + "|" + state.stage + "|" + (comboActive ? "c" : "n") + heatKey;
    if (!state._derivedCache || state._derivedSig !== sig) {
      state._derivedCache = computeDerived(state, data);
      state._derivedSig = sig;
    }
    const d = state._derivedCache;
    const phaseIdx = Math.floor((state.elapsedSec % 9) / 3);
    d.phaseName = phaseIdx === 0 ? "yield" : (phaseIdx === 1 ? "repair" : "charge");
    return d;
  }

  function addStardust(state, amount, storageCap) {
    if (amount >= 0) {
      const before = state.stardust;
      state.stardust = Math.min(storageCap, state.stardust + amount);
      state.lifetimeStardust += (state.stardust - before);
      return state.stardust - before;
    } else {
      const loss = -amount;
      if (state.stardust >= loss) {
        state.stardust -= loss;
        return -loss;
      } else {
        const shortfallRatio = (loss - state.stardust) / Math.max(1, loss);
        state.stardust = 0;
        // Shortfall penalty prevents zero-cost exploitation
        const extraPenalty = Math.max(1, Math.round(shortfallRatio * 5));
        state.stability = Math.max(0, state.stability - extraPenalty);
        return -loss;
      }
    }
  }

  function clampStability(state, derived) {
    if (state.stability > derived.stabilityMax) state.stability = derived.stabilityMax;
    if (state.stability < derived.stabilityFloor) state.stability = derived.stabilityFloor;
  }

  function triggerOverheatLockout(state, derived) {
    state.overheat = 100;
    state.overheatLockedUntil = state.elapsedSec + 8;
    state.overheatLockouts += 1;
    state.stability = Math.max(derived.stabilityFloor, state.stability - 5 * derived.overheatDamageMult);
  }

  function handleCoreClick(state, data, rng, targetAnomalyId) {
    if (state.ending) return { blocked: true, reason: "ended" };
    if (state.elapsedSec < state.shutdownUntil) return { blocked: true, reason: "shutdown" };
    if (state.elapsedSec < state.overheatLockedUntil) return { blocked: true, reason: "overheat" };

    const rand = rng || Math.random;
    const derived = getDerived(state, data);

    state.totalClicks += 1;
    if (state.elapsedSec <= state.comboExpiresAt) {
      state.comboCount += 1;
    } else {
      state.comboCount = 1;
    }
    state.comboExpiresAt = state.elapsedSec + 1.8;

    const critChance = 0.08 + (state.comboCount >= 20 ? 0.07 : 0);
    const isCrit = rand() < critChance;
    const critMult = isCrit ? 2.0 : 1.0;

    let gained = 0;
    let specialTag = null;
    let syncGain = 0;
    let stabilityDelta = 0;

    if (state.stage === 1) {
      gained = derived.clickGain * critMult;
      state.stage1ClickCounter += 1;
      if (state.stage1ClickCounter >= 20) {
        state.stage1ClickCounter = 0;
        const extraUnlock = state.unlocks.indexOf("bonus_scan_burst") !== -1 ? 1.35 : 1.0;
        const burst = (10 + derived.clickGain * 5) * (1 + derived.scanBurstMult) * extraUnlock;
        gained += burst;
        specialTag = "扫描爆发!";
      }
      addStardust(state, gained, derived.storageCap);
    } else if (state.stage === 2) {
      if (state.coolMode) {
        const cooled = Math.min(state.overheat, 6.5);
        state.overheat = Math.max(0, state.overheat - 6.5);
        const recycled = cooled * 0.01 * derived.autoGainPerSec * 12 * derived.coolToStardustRatio;
        gained = derived.clickGain * 0.45 * critMult + recycled;
        addStardust(state, gained, derived.storageCap);
        specialTag = recycled > 0 ? "废热回收" : "主动泄压";
      } else {
        gained = derived.clickGain * critMult * (derived.inSweetspot ? 1.25 : 1.0);
        addStardust(state, gained, derived.storageCap);
        state.overheat = Math.min(100, state.overheat + derived.overheatPerClick);
        if (state.overheat >= 90) {
          triggerOverheatLockout(state, derived);
          specialTag = "过热锁死!";
        }
      }
    } else if (state.stage === 3) {
      const phase = derived.phaseName;
      if (phase === "yield") {
        const stacks = state.resonanceStacks;
        if (stacks > 0 && stacks >= derived.resonanceStackCap) {
          state.maxResonanceBurstHit = true;
        }
        const stackMult = 1 + stacks * (0.25 + derived.resonanceBonus);
        gained = derived.clickGain * 2.2 * stackMult * critMult;
        state.resonanceStacks = 0;
        state.phasePerfectStreak += 1;
        addStardust(state, gained, derived.storageCap);
        specialTag = stacks > 0 ? `高产引爆×${stacks}` : "高产锁定";
      } else if (phase === "repair") {
        stabilityDelta = 1.5 + derived.repairPhaseHeal;
        state.stability += stabilityDelta;
        clampStability(state, derived);
        state.overheat = Math.max(0, state.overheat - 2.5);
        gained = derived.clickGain * 0.5 * critMult;
        addStardust(state, gained, derived.storageCap);
        state.phasePerfectStreak = 0;
        specialTag = `修复 +${stabilityDelta.toFixed(1)}`;
      } else {
        if (state.resonanceStacks < derived.resonanceStackCap) {
          state.resonanceStacks += 1;
        }
        gained = derived.clickGain * 0.65 * critMult;
        addStardust(state, gained, derived.storageCap);
        state.phasePerfectStreak += 1;
        specialTag = `蓄能 ${state.resonanceStacks}/${derived.resonanceStackCap}`;
      }
    } else if (state.stage === 4) {
      if (state.anomalies.length > 0) {
        let idx = 0;
        if (targetAnomalyId !== undefined && targetAnomalyId !== null) {
          for (let k = 0; k < state.anomalies.length; k++) {
            if (state.anomalies[k].id === targetAnomalyId) { idx = k; break; }
          }
        }
        const anom = state.anomalies[idx];
        const dmg = (1 + derived.suppressEfficiency) * (isCrit ? 1.5 : 1.0);
        anom.hp -= dmg;
        state.overheat = Math.max(0, state.overheat - 8);
        gained = derived.clickGain * critMult;
        if (anom.hp <= 0) {
          state.anomalies.splice(idx, 1);
          state.anomaliesSuppressed += 1;
          stabilityDelta = derived.shieldPerSuppress;
          state.stability += stabilityDelta;
          clampStability(state, derived);
          const burst = derived.autoGainPerSec * (0.6 + derived.suppressBurstMult);
          gained += burst;
          specialTag = "异常已镇压!";
        } else {
          specialTag = "镇压脉冲";
        }
        addStardust(state, gained, derived.storageCap);
      } else {
        gained = derived.clickGain * critMult;
        addStardust(state, gained, derived.storageCap);
        state.overheat = Math.min(100, state.overheat + 2.5);
        if (state.overheat >= 92) {
          triggerOverheatLockout(state, derived);
          specialTag = "过热锁死!";
        }
      }
    } else if (state.stage === 5) {
      const canAdvanceSync = (state.syncRate < 75 || (state.levels.u5_10 || 0) >= 1) && state.syncRate < 100;
      if (canAdvanceSync && state.stardust >= derived.ignitionCost) {
        state.stardust -= derived.ignitionCost;
        syncGain = derived.ignitionSyncPerClick * (isCrit ? 1.5 : 1.0);
        const cap = (state.levels.u5_10 || 0) >= 1 ? 100 : 75;
        state.syncRate = Math.min(cap, state.syncRate + syncGain);
        state.overheat = Math.min(100, state.overheat + 1.1);
        gained = 0;
        specialTag = `同步 +${syncGain.toFixed(3)}%`;
        if (state.overheat >= 95) {
          triggerOverheatLockout(state, derived);
          specialTag = "过热锁死!";
        }
      } else {
        gained = derived.clickGain * critMult;
        addStardust(state, gained, derived.storageCap);
        if (state.syncRate >= 75 && (state.levels.u5_10 || 0) === 0) {
          specialTag = "需解锁终极点火锁";
        }
      }
    }

    maybeEvaluateAchievements(state, data);
    if (state.stage === 5 && state.syncRate >= 100) {
      evaluateEndings(state, data, false);
    }

    return {
      blocked: false,
      gained,
      syncGain,
      stabilityDelta,
      isCrit,
      combo: state.comboCount,
      specialTag
    };
  }

  function buyUpgrade(state, data, upgradeId) {
    const u = data.upgradeMap[upgradeId];
    if (!u || !canBuyUpgrade(state, u)) return false;
    const lv = state.levels[u.id] || 0;
    const cost = getUpgradeCost(u, lv);
    if (state.stardust < cost) return false;

    state.stardust -= cost;
    state.levels[u.id] = lv + 1;
    state.totalUpgradeLevels = (state.totalUpgradeLevels || 0) + 1;
    state._rev = (state._rev || 0) + 1;

    if (state.firstUnlockSec === null) {
      state.firstUnlockSec = state.elapsedSec;
    }
    state.idleDecisionSec = 0;

    if (u.effect && u.effect.unlock_stage && u.effect.unlock_stage > state.stage) {
      state.stage = u.effect.unlock_stage;
      state.stageTimestamps[state.stage] = state.elapsedSec;
      state.coolMode = false;
      state.resonanceStacks = 0;
      state.anomalies = [];
      // Schedule an event smoothly after stage transition
      if (state.nextEventAt < state.elapsedSec + 45) {
        state.nextEventAt = state.elapsedSec + 60;
      }
    }

    evaluateAchievements(state, data);
    return true;
  }

  function pickNextEvent(state, data, rng, forceNow) {
    const rand = rng || Math.random;
    const pool = [];
    for (let i = 0; i < data.events.length; i++) {
      const ev = data.events[i];
      if (ev.stage !== state.stage) continue;
      if (ev.once && state.triggeredOnceEvents.indexOf(ev.id) !== -1) continue;
      if (ev.required_flag && state.flags.indexOf(ev.required_flag) === -1) continue;
      if (ev.id === state.lastEventId) continue;
      const cd = state.eventCooldowns[ev.id] || 0;
      if (cd <= state.elapsedSec) {
        pool.push(ev);
      }
    }

    if (pool.length === 0 && forceNow) {
      // Fallback: ignore cooldowns for current stage (except lastEventId & required_flag/once)
      for (let i = 0; i < data.events.length; i++) {
        const ev = data.events[i];
        if (ev.stage !== state.stage) continue;
        if (ev.once && state.triggeredOnceEvents.indexOf(ev.id) !== -1) continue;
        if (ev.required_flag && state.flags.indexOf(ev.required_flag) === -1) continue;
        if (ev.id === state.lastEventId) continue;
        pool.push(ev);
      }
    }

    if (pool.length === 0 && forceNow) {
      // Deep fallback: pick any repeatable event across current or prior stages, never equal to lastEventId
      for (let i = 0; i < data.events.length; i++) {
        const ev = data.events[i];
        if (ev.stage > state.stage) continue;
        if (ev.once) continue;
        if (ev.id === state.lastEventId) continue;
        pool.push(ev);
      }
    }

    if (pool.length === 0) return null;

    let totalWeight = 0;
    for (let i = 0; i < pool.length; i++) totalWeight += pool[i].weight;
    let roll = rand() * totalWeight;
    for (let i = 0; i < pool.length; i++) {
      roll -= pool[i].weight;
      if (roll <= 0) return pool[i];
    }
    return pool[pool.length - 1];
  }

  function resolveEventChoice(state, data, choice, rng) {
    if (!state.pendingEvent) return null;
    const ev = state.pendingEvent;
    const isA = choice === "A" || choice === "a";
    const ef = isA ? ev.option_a_effects : ev.option_b_effects;
    const optText = isA ? ev.option_a_text : ev.option_b_text;
    const derived = getDerived(state, data);

    const sdDelta = Number(ef.stardust || 0);
    if (sdDelta !== 0) {
      addStardust(state, sdDelta, derived.storageCap);
    }
    const stabDelta = Number(ef.stability || 0);
    if (stabDelta !== 0) {
      state.stability += stabDelta;
      clampStability(state, derived);
    }
    const ohDelta = Number(ef.overheat || 0);
    if (ohDelta !== 0) {
      state.overheat = Math.max(0, Math.min(100, state.overheat + ohDelta));
    }
    if (ef.auto_mult && ef.auto_mult !== 1.0) {
      state.eventAutoMult *= ef.auto_mult;
    }
    if (ef.click_mult && ef.click_mult !== 1.0) {
      state.eventClickMult *= ef.click_mult;
    }
    if (ef.flag && state.flags.indexOf(ef.flag) === -1) {
      state.flags.push(ef.flag);
    }
    if (ef.unlock && state.unlocks.indexOf(ef.unlock) === -1) {
      state.unlocks.push(ef.unlock);
    }
    state._rev = (state._rev || 0) + 1;

    if (ev.once && state.triggeredOnceEvents.indexOf(ev.id) === -1) {
      state.triggeredOnceEvents.push(ev.id);
    }
    state.eventCooldowns[ev.id] = state.elapsedSec + ev.cooldown_sec;
    state.lastEventId = ev.id;

    if (ohDelta >= 10 || stabDelta <= -6) {
      state.riskyChoices += 1;
    }
    if (stabDelta >= 4 || ohDelta <= -10) {
      state.safeChoices += 1;
    }
    if (ev.rarity === "rare") {
      state.rareEventsResolved += 1;
    }

    if (state.firstUnlockSec === null) {
      state.firstUnlockSec = state.elapsedSec;
    }
    state.idleDecisionSec = 0;

    const rand = rng || Math.random;
    state.nextEventAt = state.elapsedSec + 90 + Math.floor(rand() * 45);

    const result = {
      id: ev.id,
      title: ev.title,
      rarity: ev.rarity,
      choice: isA ? "A" : "B",
      choiceText: optText,
      atSec: state.elapsedSec,
      effects: ef
    };
    state.lastEventResult = result;
    state.eventHistory.push(result);
    state.pendingEvent = null;

    if (ef.ending) {
      forceEndingById(state, data, ef.ending);
    } else {
      maybeEvaluateAchievements(state, data);
      evaluateEndings(state, data, false);
    }
    return result;
  }

  function countFlagsInGroup(flags, group) {
    let count = 0;
    for (let i = 0; i < group.length; i++) {
      if (flags.indexOf(group[i]) !== -1) count++;
    }
    return count;
  }

  function matchesCondition(state, fg, cond) {
    if (!cond) return true;
    if (cond.stage !== undefined && state.stage !== cond.stage) return false;
    if (cond.min_sync_rate !== undefined && state.syncRate < cond.min_sync_rate) return false;
    if (cond.min_stability !== undefined && state.stability < cond.min_stability) return false;
    if (cond.max_stability !== undefined && state.stability > cond.max_stability) return false;
    if (cond.max_overheat !== undefined && state.overheat > cond.max_overheat) return false;
    if (cond.min_overheat !== undefined && state.overheat < cond.min_overheat) return false;
    if (cond.has_flag !== undefined && state.flags.indexOf(cond.has_flag) === -1) return false;
    if (cond.missing_upgrade !== undefined && (state.levels[cond.missing_upgrade] || 0) > 0) return false;

    if (cond.min_order_flags !== undefined && countFlagsInGroup(state.flags, fg.order_flags) < cond.min_order_flags) return false;
    if (cond.max_order_flags !== undefined && countFlagsInGroup(state.flags, fg.order_flags) > cond.max_order_flags) return false;
    if (cond.min_supernova_flags !== undefined && countFlagsInGroup(state.flags, fg.supernova_flags) < cond.min_supernova_flags) return false;

    if (Array.isArray(cond.forbidden_flags)) {
      for (let i = 0; i < cond.forbidden_flags.length; i++) {
        if (state.flags.indexOf(cond.forbidden_flags[i]) !== -1) return false;
      }
    }
    if (Array.isArray(cond.required_upgrades)) {
      for (let i = 0; i < cond.required_upgrades.length; i++) {
        if ((state.levels[cond.required_upgrades[i]] || 0) <= 0) return false;
      }
    }
    if (Array.isArray(cond.any_of)) {
      let ok = false;
      for (let i = 0; i < cond.any_of.length; i++) {
        if (matchesCondition(state, fg, cond.any_of[i])) {
          ok = true;
          break;
        }
      }
      if (!ok) return false;
    }
    if (Array.isArray(cond.all_of)) {
      for (let i = 0; i < cond.all_of.length; i++) {
        if (!matchesCondition(state, fg, cond.all_of[i])) return false;
      }
    }
    return true;
  }

  function forceEndingById(state, data, endingId) {
    const found = data.endingsConfig.endings.find((e) => e.id === endingId);
    if (!found) return null;
    state.ending = {
      id: found.id,
      title: found.title,
      subtitle: found.subtitle,
      summary: found.summary,
      narrative: found.narrative,
      epilogue_tags: found.epilogue_tags,
      atSec: state.elapsedSec
    };
    maybeEvaluateAchievements(state, data);
    return state.ending;
  }

  function evaluateEndings(state, data) {
    if (state.ending) return state.ending;
    if (state.stage !== 5) return null;
    const cfg = data.endingsConfig;
    const fg = cfg.flag_groups;
    const map = Object.create(null);
    for (let i = 0; i < cfg.endings.length; i++) {
      map[cfg.endings[i].id] = cfg.endings[i];
    }
    for (let i = 0; i < cfg.evaluation_order.length; i++) {
      const eid = cfg.evaluation_order[i];
      const ed = map[eid];
      if (ed && matchesCondition(state, fg, ed.conditions)) {
        return forceEndingById(state, data, eid);
      }
    }
    return null;
  }

  function maybeEvaluateAchievements(state, data) {
    if (state._skipAchievements) return [];
    return evaluateAchievements(state, data);
  }

  function evaluateAchievements(state, data) {
    const newlyUnlocked = [];
    const achs = data.achievements;
    const totalLevels = state.totalUpgradeLevels || 0;

    for (let i = 0; i < achs.length; i++) {
      const a = achs[i];
      if (state.unlockedAchievements.some((u) => u.id === a.id)) continue;
      const c = a.condition;
      let ok = true;
      if (c.total_clicks !== undefined && state.totalClicks < c.total_clicks) ok = false;
      if (c.upgrade_level !== undefined && (state.levels[c.upgrade_level.id] || 0) < c.upgrade_level.min) ok = false;
      if (c.stage !== undefined && state.stage < c.stage) ok = false;
      if (c.sweetspot_seconds !== undefined && state.sweetspotSec < c.sweetspot_seconds) ok = false;
      if (c.stage_completed !== undefined) {
        if (state.stage <= c.stage_completed) ok = false;
        if (c.overheat_lockouts !== undefined && state.overheatLockouts > c.overheat_lockouts) ok = false;
      }
      if (c.phase_perfect_streak !== undefined && state.phasePerfectStreak < c.phase_perfect_streak) ok = false;
      if (c.max_resonance_burst !== undefined && !state.maxResonanceBurstHit) ok = false;
      if (c.anomalies_suppressed !== undefined && state.anomaliesSuppressed < c.anomalies_suppressed) ok = false;
      if (c.emergency_shutdowns !== undefined && state.emergencyShutdowns > c.emergency_shutdowns) ok = false;
      if (c.game_finished && !state.ending) ok = false;
      if (c.risky_choices !== undefined && state.riskyChoices < c.risky_choices) ok = false;
      if (c.safe_choices !== undefined && state.safeChoices < c.safe_choices) ok = false;
      if (c.rare_events_resolved !== undefined && state.rareEventsResolved < c.rare_events_resolved) ok = false;
      if (c.total_upgrade_levels !== undefined && totalLevels < c.total_upgrade_levels) ok = false;
      if (c.lifetime_stardust !== undefined && state.lifetimeStardust < c.lifetime_stardust) ok = false;
      if (c.completion_time_sec_max !== undefined && (!state.ending || state.elapsedSec > c.completion_time_sec_max)) ok = false;
      if (c.ending !== undefined && (!state.ending || state.ending.id !== c.ending)) ok = false;

      if (ok) {
        const record = { id: a.id, name: a.name, desc: a.desc, atSec: state.elapsedSec };
        state.unlockedAchievements.push(record);
        newlyUnlocked.push(record);
      }
    }
    return newlyUnlocked;
  }

  function stepSecond(state, data, rng) {
    if (state.ending) return { ended: true, eventTriggered: null, newAchievements: [] };
    const rand = rng || Math.random;
    state.elapsedSec += 1;

    // Decision gap only ticks when no event modal is blocking interaction
    if (!state.pendingEvent) {
      state.idleDecisionSec += 1;
      if (state.idleDecisionSec > state.maxDecisionGapSec) {
        state.maxDecisionGapSec = state.idleDecisionSec;
      }
    }

    const derived = getDerived(state, data);
    const cfg = STAGE_CONFIG[state.stage];

    // Production (paused during emergency shutdown)
    if (state.elapsedSec >= state.shutdownUntil) {
      addStardust(state, derived.autoGainPerSec, derived.storageCap);
    }

    // Sweetspot tracking
    if (derived.inSweetspot) {
      state.sweetspotSec += 1;
    }

    // Overheat passive cooling + generation
    if (state.stage >= 2) {
      const netHeat = derived.overheatGenAdd - (cfg.baseCoolPerSec + derived.overheatCoolRate);
      state.overheat = Math.max(0, Math.min(100, state.overheat + netHeat));
      if (state.overheat >= 92 && state.stage === 4 && state.elapsedSec >= state.overheatLockedUntil) {
        triggerOverheatLockout(state, derived);
      }
    }

    // Stability decay + regen + Stage 4 anomaly penalty
    const decayPerSec = (cfg.baseDecayPerMin / 60) * derived.stabilityDecayMult;
    const anomalyDrain = state.stage === 4 ? state.anomalies.length * 0.2 * derived.anomalyPenaltyMult : 0;
    state.stability += derived.stabilityRegen - decayPerSec - anomalyDrain;

    // Emergency shutdown protection in Stage 1-4
    if (state.stage < 5 && state.stability <= 0) {
      state.stability = 25;
      state.stardust = Math.floor(state.stardust * 0.7);
      state.shutdownUntil = state.elapsedSec + 15;
      state.emergencyShutdowns += 1;
    } else {
      clampStability(state, derived);
    }

    // Stage 4 anomaly spawning
    if (state.stage === 4 && state.elapsedSec >= state.nextAnomalyAt) {
      if (state.anomalies.length < 2) {
        state.anomalies.push({
          id: state.nextAnomalyUid++,
          spawnSec: state.elapsedSec,
          hp: 3,
          maxHp: 3
        });
      }
      state.nextAnomalyAt = state.elapsedSec + 18 + Math.floor(rand() * 8);
    }

    // Stage 5 sync milestone checks
    let milestoneTriggered = false;
    if (state.stage === 5) {
      if (state.syncRate >= 25 && !state.ignitionMilestonesHit[25]) {
        state.ignitionMilestonesHit[25] = true;
        milestoneTriggered = true;
      } else if (state.syncRate >= 50 && !state.ignitionMilestonesHit[50]) {
        state.ignitionMilestonesHit[50] = true;
        milestoneTriggered = true;
      } else if (state.syncRate >= 75 && !state.ignitionMilestonesHit[75]) {
        state.ignitionMilestonesHit[75] = true;
        milestoneTriggered = true;
      }
    }

    // Event scheduler + 150s watchdog (strictly < 180s max gap)
    let eventTriggered = null;
    if (!state.pendingEvent && state.elapsedSec >= state.shutdownUntil) {
      const watchdog = state.idleDecisionSec >= 150;
      const scheduled = state.elapsedSec >= state.nextEventAt;
      if (watchdog || scheduled || milestoneTriggered) {
        const picked = pickNextEvent(state, data, rand, watchdog);
        if (picked) {
          state.pendingEvent = picked;
          eventTriggered = picked;
        } else {
          state.nextEventAt = state.elapsedSec + 30;
        }
      }
    }

    evaluateEndings(state, data);
    const newAchievements = maybeEvaluateAchievements(state, data);

    return {
      ended: Boolean(state.ending),
      eventTriggered,
      newAchievements
    };
  }

  const api = {
    STAGE_CONFIG,
    parseCSV,
    loadGameData,
    createInitialState,
    getUpgradeCost,
    canBuyUpgrade,
    computeDerived,
    getDerived,
    handleCoreClick,
    buyUpgrade,
    resolveEventChoice,
    stepSecond,
    evaluateEndings,
    evaluateAchievements
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  root.StarCoreEngine = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
