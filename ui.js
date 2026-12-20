// UI layer for 《星核修复计划》
(function () {
  "use strict";

  const SAVE_KEY = "starcore_save_v1";
  const engine = window.StarCoreEngine;
  const data = engine.loadGameData(window.STAR_CORE_RAW_DATA);
  const STAGE = engine.STAGE_CONFIG;
  const $ = (id) => document.getElementById(id);

  const SAVE_KEYS = [
    "version", "stage", "stardust", "lifetimeStardust", "stability", "overheat", "syncRate",
    "coolMode", "overheatLockedUntil", "overheatLockouts", "shutdownUntil", "emergencyShutdowns",
    "elapsedSec", "totalClicks", "stage1ClickCounter", "comboCount", "comboExpiresAt",
    "resonanceStacks", "phasePerfectStreak", "maxResonanceBurstHit", "sweetspotSec", "anomalies",
    "nextAnomalyAt", "nextAnomalyUid", "anomaliesSuppressed", "levels", "flags", "unlocks",
    "eventAutoMult", "eventClickMult", "triggeredOnceEvents", "eventCooldowns", "lastEventId",
    "nextEventAt", "idleDecisionSec", "maxDecisionGapSec", "firstUnlockSec", "lastEventResult",
    "eventHistory", "riskyChoices", "safeChoices", "rareEventsResolved", "unlockedAchievements",
    "stageTimestamps", "ignitionMilestonesHit", "ending", "totalUpgradeLevels"
  ];

  const TYPE_LABEL = {
    click: "点击",
    auto: "自动",
    mechanic: "机制",
    storage: "仓储",
    stability: "稳定",
    milestone: "阶段目标",
    thermal: "温控"
  };
  const TYPE_CLASS = {
    click: "t-click",
    auto: "t-auto",
    mechanic: "t-mechanic",
    storage: "t-storage",
    stability: "t-stability",
    milestone: "t-mile",
    thermal: "t-thermal"
  };

  let state = engine.createInitialState(data);
  let started = false;
  let endedShown = false;
  let evOpen = false;
  let tickMs = 0;
  let lastTs = 0;
  let saveAccum = 0;
  let ackShownCount = 0;
  let filterCurrent = false;
  let soundOn = false;
  let audioCtx = null;
  let resetConfirmAt = 0;
  let listSig = "";
  let upgRefs = Object.create(null);
  let lastAffTick = 0;
  let ackModalOpen = false;
  let evSelected = null;

  // ---------- Formatting helpers ----------
  function fmtNum(n) {
    if (typeof n !== "number" || !isFinite(n)) return "∞";
    const abs = Math.abs(n);
    if (abs < 10000) return String(Math.round(n));
    if (abs < 1e8) return (n / 1e4).toFixed(1) + "万";
    if (abs < 1e12) return (n / 1e8).toFixed(2) + "亿";
    return (n / 1e12).toFixed(2) + "万亿";
  }

  function fmtTime(sec) {
    const s = Math.max(0, Math.floor(sec));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const ss = s % 60;
    const mm = (m < 10 ? "0" : "") + m;
    const sss = (ss < 10 ? "0" : "") + ss;
    if (h > 0) return h + ":" + mm + ":" + sss;
    return mm + ":" + sss;
  }

  function fmtDuration(sec) {
    const s = Math.max(0, Math.floor(sec));
    const m = Math.floor(s / 60);
    const ss = s % 60;
    return m + " 分 " + ss + " 秒（" + (s / 60).toFixed(1) + " 分钟）";
  }

  function signed(n, digits) {
    const v = Number(n || 0);
    const st = v > 0 ? "+" : "";
    return st + v.toFixed(digits === undefined ? 0 : digits);
  }

  function fmtPct(n, total) {
    if (!total) return 0;
    return Math.max(0, Math.min(100, (n / total) * 100));
  }

  function phaseOfFrac() {
    const frac = state.elapsedSec + tickMs / 1000;
    const idx = Math.floor((frac % 9) / 3);
    return idx === 0 ? "yield" : (idx === 1 ? "repair" : "charge");
  }

  function phaseLabelOf(phase) {
    if (phase === "yield") return "金色高产相";
    if (phase === "repair") return "蓝色修复相";
    return "紫色蓄能相";
  }

  function phaseTimeLeft() {
    const frac = state.elapsedSec + tickMs / 1000;
    const rest = 3 - (frac % 3);
    return rest.toFixed(1);
  }

  // ---------- Sound (optional, default off) ----------
  function playSound(kind) {
    if (!soundOn) return;
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      if (!audioCtx) audioCtx = new Ctx();
      if (audioCtx.state === "suspended") audioCtx.resume();
      const freqs = {
        click: [540, 620, 700, 760],
        crit: [880, 1180],
        special: [740, 990, 1320],
        buy: [620, 930],
        event: [440, 660],
        ach: [880, 1320, 1760],
        stage: [392, 523, 659, 784],
        ending: [523, 659, 784, 1046],
        bad: [180, 150]
      };
      const seq = freqs[kind] || [540];
      const now = audioCtx.currentTime;
      for (let i = 0; i < seq.length; i++) {
        const t0 = now + i * 0.055;
        const osc = audioCtx.createOscillator();
        osc.type = "triangle";
        osc.frequency.setValueAtTime(seq[i], t0);
        const gain = audioCtx.createGain();
        gain.gain.setValueAtTime(0.0001, t0);
        gain.gain.exponentialRampToValueAtTime(0.11, t0 + 0.012);
        gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.14);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start(t0);
        osc.stop(t0 + 0.16);
      }
    } catch (e) {}
  }

  // ---------- Toasts & achievement toasts ----------
  function showToast(title, desc, isAch) {
    const stack = $("toast-stack");
    const el = document.createElement("div");
    el.className = "toast" + (isAch ? " ach" : "");
    el.innerHTML = "<div class=\"t-title\">" + title + "</div>" + (desc ? "<div class=\"t-desc\">" + desc + "</div>" : "");
    stack.append(el);
    setTimeout(() => { if (el.parentNode) el.remove(); }, isAch ? 5200 : 4200);
  }

  function flushNewAchievements() {
    const list = state.unlockedAchievements || [];
    if (list.length > ackShownCount) {
      for (let i = ackShownCount; i < list.length; i++) {
        const a = list[i];
        showToast("★ 成就达成 · " + a.name, a.desc, true);
        playSound("ach");
      }
      ackShownCount = list.length;
      updateAchCounters();
      if (ackModalOpen) renderAchModal();
    }
  }

  function updateAchCounters() {
    const got = (state.unlockedAchievements || []).length;
    const total = data.achievements.length;
    $("ach-count").textContent = got + "/" + total;
    $("ach-modal-count").textContent = got + "/" + total;
  }

  function renderAchModal() {
    const gotIds = Object.create(null);
    for (const a of (state.unlockedAchievements || [])) gotIds[a.id] = true;
    let html = "";
    for (const a of data.achievements) {
      const on = Boolean(gotIds[a.id]);
      html += "<div class=\"ach-item" + (on ? " on" : "") + "\"><div class=\"a-name\">" + (on ? "★ " : "☆ ") + a.name + "</div><div class=\"a-desc\">" + a.desc + "</div></div>";
    }
    $("ach-list").innerHTML = html;
  }

  // ---------- Effects displayting ----------
  function effectsChipsHTML(ef, flag) {
    const parts = [];
    if (ef.stardust) parts.push("<span class=\"ef-chip " + (ef.stardust > 0 ? "pos" : "neg") + "\">星尘 " + signed(ef.stardust) + "</span>");
    if (ef.stability) parts.push("<span class=\"ef-chip " + (ef.stability > 0 ? "pos" : "neg") + "\">稳定度 " + signed(ef.stability) + "</span>");
    if (ef.overheat) parts.push("<span class=\"ef-chip " + (ef.overheat < 0 ? "pos" : "neg") + "\">过载 " + signed(ef.overheat) + "%</span>");
    if (ef.auto_mult && ef.auto_mult !== 1) {
      const up = ef.auto_mult > 1;
      parts.push("<span class=\"ef-chip " + (up ? "pos" : "neg") + "\">自动产出 ×" + ef.auto_mult.toFixed(2) + "</span>");
    }
    if (ef.click_mult && ef.click_mult !== 1) {
      const up = ef.click_mult > 1;
      parts.push("<span class=\"ef-chip " + (up ? "pos" : "neg") + "\">点击产出 ×" + ef.click_mult.toFixed(2) + "</span>");
    }
    if (ef.flag) parts.push("<span class=\"ef-chip flag\">旗标 · " + ef.flag + "</span>");
    if (ef.unlock) parts.push("<span class=\"ef-chip flag\">解锁 · " + ef.unlock + "</span>");
    if (ef.ending) parts.push("<span class=\"ef-chip flag\">结局 · " + ef.ending + "</span>");
    if (parts.length === 0) parts.push("<span class=\"ef-chip\">无附加效果</span>");
    return parts.join("");
  }

  function effectsPlain(ef, flag) {
    const parts = [];
    if (ef.stardust) parts.push("星尘" + signed(ef.stardust));
    if (ef.stability) parts.push("稳定" + signed(ef.stability));
    if (ef.overheat) parts.push("过载" + signed(ef.overheat));
    if (ef.auto_mult && ef.auto_mult !== 1) parts.push("自动×" + ef.auto_mult.toFixed(2));
    if (ef.click_mult && ef.click_mult !== 1) parts.push("点击×" + ef.click_mult.toFixed(2));
    if (ef.flag) parts.push("旗标:" + ef.flag);
    if (ef.unlock) parts.push("解锁:" + ef.unlock);
    if (ef.ending) parts.push("结局:" + ef.ending);
    return parts.join("、") || "无附加效果";
  }

  // ---------- Events modal ----------
  function rarityLabel(r) {
    if (r === "rare") return "稀有事件";
    if (r === "uncommon") return "罕见事件";
    return "常见事件";
  }

  function openEventModal(ev) {
    if (!ev) return;
    evOpen = true;
    tickMs = 0;
    evSelected = null;
    const badge = $("ev-badge");
    badge.className = "ev-badge" + (ev.rarity === "rare" ? " rare" : (ev.rarity === "uncommon" ? " uncommon" : ""));
    badge.textContent = rarityLabel(ev.rarity);
    $("ev-title").textContent = ev.title;
    $("ev-text").textContent = ev.text;
    $("ev-hint").innerHTML = ev.ending_hint ? "结局倾向：<b>" + ev.ending_hint + "</b> · 标签：" + ev.tags : "";
    $("ev-opt-a-text").textContent = ev.option_a_text;
    $("ev-opt-b-text").textContent = ev.option_b_text;
    $("ev-opt-a-effects").innerHTML = effectsChipsHTML(ev.option_a_effects, ev.option_a_flags);
    $("ev-opt-b-effects").innerHTML = effectsChipsHTML(ev.option_b_effects, ev.option_b_flags);
    $("ev-opt-a").classList.remove("selected");
    $("ev-opt-b").classList.remove("selected");
    $("ev-choices").classList.remove("hidden");
    $("ev-confirm-row").classList.remove("hidden");
    $("ev-confirm").disabled = true;
    $("ev-confirm").textContent = "确认选择";
    $("ev-confirm-hint").textContent = "先点击一个选项高亮选中；确认前可随时改选另一个。";
    $("ev-result").classList.add("hidden");
    $("event-modal").classList.remove("hidden");
    playSound("event");
  }

  // Step 1 of the two-step decision: highlight the clicked option only; nothing is settled yet.
  function selectEventOption(choice) {
    if (!state.pendingEvent || !evOpen) return;
    evSelected = choice === "B" ? "B" : "A";
    $("ev-opt-a").classList.toggle("selected", evSelected === "A");
    $("ev-opt-b").classList.toggle("selected", evSelected === "B");
    const ev = state.pendingEvent;
    const label = evSelected === "A" ? "A · " + ev.option_a_text : "B · " + ev.option_b_text;
    $("ev-confirm-hint").textContent = "已选中【" + label + "】，点击确认后才会结算；现在仍可改选另一边。";
    $("ev-confirm").disabled = false;
    $("ev-confirm").textContent = "确认选择 " + evSelected;
    playSound("click");
  }

  function chooseEvent(choice) {
    if (!state.pendingEvent) return;
    const ev = state.pendingEvent;
    const res = engine.resolveEventChoice(state, data, choice, Math.random);
    if (!res) return;
    const isA = res.choice === "A";
    const ef = res.effects;
    const optTitle = isA ? ev.option_a_text : ev.option_b_text;
    $("ev-result-body").innerHTML =
      "<p>你选择了【" + optTitle + "】，以下效果已即时结算：</p>" +
      "<p>" + effectsChipsHTML(ef, isA ? ev.option_a_flags : ev.option_b_flags) + "</p>" +
      "<p>当前星尘：" + fmtNum(state.stardust) + " · 稳定度：" + state.stability.toFixed(0) +
      (state.stage >= 2 ? " · 过载：" + state.overheat.toFixed(0) + "%" : "") +
      (state.stage === 5 ? " · 核心完整度：" + state.syncRate.toFixed(1) + "%" : "") + "</p>" +
      (res.effects.flag ? "<p>路线旗标已记录，将在后续判定与联动事件中生效。</p>" : "");
    $("ev-choices").classList.add("hidden");
    $("ev-confirm-row").classList.add("hidden");
    $("ev-result").classList.remove("hidden");
    evSelected = null;
    saveGame();
    flushNewAchievements();
    playSound("event");
  }

  function closeEventModal() {
    $("event-modal").classList.add("hidden");
    evOpen = false;
    tickMs = 0;
    lastTs = 0;
    listSig = "";
    if (state.ending) {
      showEnding();
    } else {
      refreshAll();
    }
  }

  // ---------- Upgrades ----------
  function requireText(u) {
    const parts = [];
    const reqs = u._parsedRequires || [];
    for (const r of reqs) {
      const ru = data.upgradeMap[r.id];
      const nm = ru ? ru.name : r.id;
      parts.push(nm + " Lv" + r.minLevel);
    }
    if (u.requires && Array.isArray(u.requires.flags)) {
      for (const fl of u.requires.flags) parts.push("旗标 " + fl);
    }
    return parts.join(" · ");
  }

  function renderUpgrades(force) {
    const sig = state.stage + "|" + state.totalUpgradeLevels + "|" + (filterCurrent ? "1" : "0") + "|" + state.flags.length + "|" + state.unlocks.length;
    if (!force && sig === listSig) return;
    listSig = sig;

    const list = $("upgrade-list");
    list.innerHTML = "";
    upgRefs = Object.create(null);

    const visible = [];
    for (const u of data.upgrades) {
      if (u.stage > state.stage) continue;
      if (state.levels[u.id] >= u.max_level) continue;
      if (filterCurrent && u.stage !== state.stage) continue;
      visible.push(u);
    }
    visible.sort((a, b) => {
      const sa = a.stage === state.stage ? 0 : 1;
      const sb = b.stage === state.stage ? 0 : 1;
      if (sa !== sb) return sa - sb;
      const la = engine.canBuyUpgrade(state, a) ? 0 : 1;
      const lb = engine.canBuyUpgrade(state, b) ? 0 : 1;
      if (la !== lb) return la - lb;
      return engine.getUpgradeCost(a, state.levels[a.id]) - engine.getUpgradeCost(b, state.levels[b.id]);
    });

    if (visible.length === 0) {
      list.innerHTML = "<div class=\"upg-empty\">当前筛选下没有可购买的修复模块，可点击右上角切换“仅当前阶段”。</div>";
      return;
    }

    for (const u of visible) {
      const lv = state.levels[u.id];
      const cost = engine.getUpgradeCost(u, lv);
      const unlocked = engine.canBuyUpgrade(state, u);
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "upg-card" + (u.type === "milestone" ? " mile" : "") + (unlocked ? "" : " locked");
      btn.setAttribute("data-upg-id", u.id);
      if (!unlocked) btn.disabled = true;
      const typeLabel = TYPE_LABEL[u.type] || u.type;
      const typeCls = TYPE_CLASS[u.type] || "t-click";
      btn.innerHTML =
        "<div><div class=\"upg-name\">" + u.name +
        "<span class=\"upg-type " + typeCls + "\">" + typeLabel + "</span>" +
        "<span class=\"upg-lv\">Lv " + lv + "/" + u.max_level + "</span></div></div>" +
        "<div class=\"upg-cost\">" + fmtNum(cost) + " 星尘</div>" +
        "<div class=\"upg-desc\">" + u.desc + "</div>" +
        (unlocked ? "" : "<div class=\"upg-requires\">需要：" + requireText(u) + "</div>");
      list.append(btn);
      upgRefs[u.id] = { el: btn, u, cost };
    }
    updateAffordability();
  }

  function updateAffordability() {
    for (const id in upgRefs) {
      const ref = upgRefs[id];
      if (!ref.el || !ref.el.isConnected) continue;
      const ok = engine.canBuyUpgrade(state, ref.u) && state.stardust >= ref.cost;
      ref.el.classList.toggle("affordable", ok);
    }
  }

  function refreshUpgradeAffordableTick(ts) {
    if (ts - lastAffTick < 160) return;
    lastAffTick = ts;
    updateAffordability();
  }

  function buyUpgradeById(id) {
    if (!started || evOpen || endedShown) return;
    const prevStage = state.stage;
    const ok = engine.buyUpgrade(state, data, id);
    if (!ok) {
      playSound("bad");
      return;
    }
    playSound("buy");
    if (state.stage !== prevStage) {
      onStageAdvance(state.stage);
    }
    saveGame();
    saveAccum = 0;
    flushNewAchievements();
    refreshAll();
  }

  function onStageAdvance(newStage) {
    const cfg = STAGE[newStage];
    playSound("stage");
    showToast("阶段推进 · Stage " + newStage + " " + cfg.name, "点击大按钮的新含义：【" + cfg.buttonLabel + "】。" + cfg.goalText, false);
    $("fx-layer").innerHTML = "";
  }

  // ---------- FX ----------
  function spawnParticles(crit) {
    const layer = $("fx-layer");
    const count = crit ? 14 : 8;
    for (let i = 0; i < count; i++) {
      const p = document.createElement("span");
      p.className = "fx-particle" + (crit ? " crit" : "");
      const ang = Math.random() * Math.PI * 2;
      const dist = 70 + Math.random() * (crit ? 130 : 90);
      p.style.setProperty("--dx", (Math.cos(ang) * dist).toFixed(0) + "px");
      p.style.setProperty("--dy", (Math.sin(ang) * dist).toFixed(0) + "px");
      layer.append(p);
      setTimeout(() => { if (p.parentNode) p.remove(); }, 600);
    }
  }

  function spawnFloat(text, kind) {
    if (!text) return;
    const layer = $("fx-layer");
    const el = document.createElement("span");
    el.className = "fx-float" + (kind ? " " + kind : "");
    el.textContent = text;
    el.style.left = (42 + Math.random() * 16).toFixed(1) + "%";
    layer.append(el);
    setTimeout(() => { if (el.parentNode) el.remove(); }, 950);
  }

  // ---------- Core click ----------
  function handleCoreResult(res) {
    if (!res || res.blocked) {
      playSound("bad");
      let msg = "点击受限";
      if (res && res.reason === "overheat") msg = "过热锁死中 " + Math.ceil(state.overheatLockedUntil - state.elapsedSec) + "s";
      else if (res && res.reason === "shutdown") msg = "停机保护中 " + Math.ceil(state.shutdownUntil - state.elapsedSec) + "s";
      else if (res && res.reason === "ended") msg = "本局已结束";
      spawnFloat(msg, "bad");
      return;
    }
    if (res.syncGain > 0) {
      spawnFloat("核心完整度 +" + res.syncGain.toFixed(3) + "%", "sync");
    } else if (res.gained > 0) {
      spawnFloat("+" + fmtNum(res.gained), res.isCrit ? "crit" : "");
    }
    if (res.stabilityDelta > 0.05) spawnFloat("稳定度 +" + res.stabilityDelta.toFixed(1), "sync");
    if (res.specialTag) spawnFloat(res.specialTag, res.isCrit ? "crit" : "");
    spawnParticles(res.isCrit);
    playSound(res.isCrit ? "crit" : (res.specialTag ? "special" : "click"));
    flushNewAchievements();
    if (state.ending) {
      showEnding();
      return;
    }
    if (state.stage === 4) {
      // anomaly rack may need re-render
      rackSig = "";
    }
    renderFrame();
  }

  function onBigClick() {
    if (!started || evOpen || endedShown) return;
    const res = engine.handleCoreClick(state, data, Math.random);
    handleCoreResult(res);
  }

  function onAnomalyClick(id) {
    if (!started || evOpen || endedShown) return;
    const res = engine.handleCoreClick(state, data, Math.random, id);
    handleCoreResult(res);
  }

  // ---------- Anomaly rack / mode toggle ----------
  let rackSig = "";
  function renderAnomalyRack() {
    let sig = state.stage + "|";
    if (state.stage === 2) sig += state.coolMode ? "cool" : "hot";
    else if (state.stage === 4) {
      for (const a of state.anomalies) sig += a.id + ":" + a.hp + "|";
    }
    if (sig === rackSig) return;
    rackSig = sig;
    const rack = $("anomaly-rack");
    if (state.stage === 2) {
      rack.innerHTML = "<button type=\"button\" class=\"mode-chip" + (state.coolMode ? " on" : "") + "\" data-action=\"toggle-cool\">" +
        (state.coolMode ? "当前：主动泄压（点击大按钮散热回收）· 点此切回过载校准" : "当前：过载校准（推升过热）· 点此切换为主动泄压模式") + "</button>";
    } else if (state.stage === 4) {
      if (state.anomalies.length === 0) {
        rack.innerHTML = "<div class=\"stat-chip\">磁约束稳定，暂未出现热异常（普通点击会累积 2.5% 过载）</div>";
      } else {
        let html = "";
        for (const a of state.anomalies) {
          html += "<button type=\"button\" class=\"anomaly-chip\" data-anomaly-id=\"" + a.id + "\">热异常 #" + a.id + " · 压制值 <b>" + a.hp.toFixed(1) + "/3</b></button>";
        }
        rack.innerHTML = html;
      }
    } else {
      rack.innerHTML = "";
    }
  }

  // ---------- Rendering HUD ----------
  function setText(id, text) {
    const el = $(id);
    if (el && el.textContent !== text) el.textContent = text;
  }

  function setStyle(id, prop, val) {
    const el = $(id);
    if (el) el.style.setProperty(prop, val);
  }

  function applyStageClasses() {
    let cls = "stage-" + state.stage;
    if (state.stage === 3) cls += " phase-" + phaseOfFrac();
    if (document.body.className !== cls) document.body.className = cls;
  }

  function renderHud() {
    const d = engine.getDerived(state, data);
    const cfg = STAGE[state.stage];
    applyStageClasses();

    // stardust
    setText("val-stardust", fmtNum(state.stardust));
    setText("val-cap", "货舱上限 " + fmtNum(d.storageCap));
    setStyle("bar-cap", "width", fmtPct(state.stardust, d.storageCap).toFixed(1) + "%");

    // stability
    setText("val-stability", state.stability.toFixed(0) + " / " + d.stabilityMax.toFixed(0));
    const decayPerSec = (cfg.baseDecayPerMin / 60) * d.stabilityDecayMult;
    const anomalyDrain = state.stage === 4 ? state.anomalies.length * 0.2 * d.anomalyPenaltyMult : 0;
    setText("val-stability-rate", "每秒 " + signed(d.stabilityRegen - decayPerSec - anomalyDrain, 2));
    setStyle("bar-stability", "width", fmtPct(state.stability - d.stabilityFloor, d.stabilityMax - d.stabilityFloor).toFixed(1) + "%");

    // overheat
    const overheatActive = state.stage >= 2;
    $("card-overheat").classList.remove("dim");
    if (!overheatActive) {
      setText("val-overheat", "0%");
      setText("val-overheat-note", "第 2 阶段起启用过载与甜蜜区机制");
      setStyle("bar-overheat", "width", "0%");
      setText("val-coolmode", "");
    } else {
      setText("val-overheat", state.overheat.toFixed(0) + "%");
      let note = "冷却 -" + (cfg.baseCoolPerSec + d.overheatCoolRate).toFixed(1) + "%/s";
      if (state.elapsedSec < state.overheatLockedUntil) {
        note = "⚠ 过热锁死！剩余 " + Math.ceil(state.overheatLockedUntil - state.elapsedSec) + "s";
      } else if (state.stage === 2) {
        if (d.inSweetspot) note = "甜蜜区加成生效：自动产出 ×" + d.stageMechMult.toFixed(2);
        else note = "甜蜜区 " + d.sweetspotMin + "%–" + d.sweetspotMax + "% · ≥90% 过热锁死";
      } else if (state.stage === 4 && state.overheat >= 80) {
        note = "过热偏高，镇压异常可主动降压 -8%";
      } else if (state.stage === 5) {
        note = "注能会推升过热 · 冷却 -" + (cfg.baseCoolPerSec + d.overheatCoolRate).toFixed(1) + "%/s";
      }
      setText("val-overheat-note", note);
      setStyle("bar-overheat", "width", Math.max(0, Math.min(100, state.overheat)).toFixed(1) + "%");
      setText("val-coolmode", state.stage === 2 && state.coolMode ? "泄压模式" : "");
      // sweet zone on bar (stage 2 dynamic)
      const zone = $("sweet-zone");
      if (state.stage === 2) {
        zone.style.display = "block";
        zone.style.setProperty("left", d.sweetspotMin + "%");
        zone.style.setProperty("width", Math.max(0, d.sweetspotMax - d.sweetspotMin) + "%");
      } else {
        zone.style.display = "none";
      }
    }

    // sync / core integrity
    const syncCard = $("card-sync");
    if (state.stage === 5) {
      syncCard.classList.remove("dim");
      setText("val-sync", state.syncRate.toFixed(1) + "%");
      let sNote = "点击大按钮注能推进核心完整度（上限 75%）";
      if (state.syncRate >= 75 && (state.levels.u5_10 || 0) === 0) sNote = "已达 75% 上限，须购买【终极点火锁】解锁冲刺";
      else if ((state.levels.u5_10 || 0) >= 1 && state.syncRate < 100) sNote = "终极点火锁已解除，冲刺 100% 触发结局";
      else if (state.syncRate >= 100) sNote = "核心完整度 100% · 判定结局";
      setText("val-sync-note", sNote);
      setStyle("bar-sync", "width", fmtPct(state.syncRate, 100).toFixed(1) + "%");
    } else {
      syncCard.classList.add("dim");
      setText("val-sync", "—");
      setText("val-sync-note", "第 5 阶段启用点火注能");
      setStyle("bar-sync", "width", "0%");
    }

    // time + stage name
    setText("val-time", fmtTime(state.elapsedSec));
    setText("val-stage-name", "阶段 " + state.stage + " · " + cfg.name);

    // stage tracker
    const nodes = document.querySelectorAll(".stage-node");
    for (const n of nodes) {
      const s = Number(n.getAttribute("data-stage"));
      n.classList.toggle("done", s < state.stage);
      n.classList.toggle("active", s === state.stage);
    }

    // alerts
    renderAlerts(d);
  }

  function renderAlerts(d) {
    const slot = $("alert-slot");
    let sig = "";
    let html = "";
    if (state.elapsedSec < state.shutdownUntil) {
      sig += "sd" + Math.ceil(state.shutdownUntil - state.elapsedSec);
      html += "<div class=\"alert-pill\">紧急自保停机：剩余 " + Math.ceil(state.shutdownUntil - state.elapsedSec) + "s，产出与点击暂停</div>";
    }
    if (state.elapsedSec < state.overheatLockedUntil) {
      sig += "ol" + Math.ceil(state.overheatLockedUntil - state.elapsedSec);
      html += "<div class=\"alert-pill\">过热锁死：剩余 " + Math.ceil(state.overheatLockedUntil - state.elapsedSec) + "s 无法点击（稳定度已受损）</div>";
    }
    if (state.stage === 5 && state.syncRate >= 75 && state.syncRate < 100 && (state.levels.u5_10 || 0) === 0) {
      sig += "cap75";
      html += "<div class=\"alert-pill warn\">核心完整度已达 75% 上限：购买【终极点火锁】后可冲刺 100%</div>";
    }
    if (state.stage === 4 && state.anomalies.length >= 2) {
      sig += "an2";
      html += "<div class=\"alert-pill warn\">两处热异常同时存在，正在持续侵蚀稳定度，请尽快点击镇压！</div>";
    }
    if (slot.getAttribute("data-sig") !== sig) {
      slot.setAttribute("data-sig", sig);
      slot.innerHTML = html;
    }
  }

  function renderGoal() {
    const cfg = STAGE[state.stage];
    const ms = data.upgrades.find((u) => u.stage === state.stage && u.type === "milestone");
    let html = "";
    if (state.stage === 5) {
      html = "<b>阶段目标：</b>" + cfg.goalText;
      if (ms) {
        const lv = state.levels[ms.id] || 0;
        const cost = engine.getUpgradeCost(ms, lv);
        if (lv >= 1) html += " · <b>终极点火锁已解锁</b>";
        else if (engine.canBuyUpgrade(state, ms)) html += " · 需购买【" + ms.name + "】（" + fmtNum(cost) + " 星尘）";
        else html += " · 购买【" + ms.name + "】前置未满足：" + requireText(ms);
      }
    } else if (ms) {
      const lv = state.levels[ms.id] || 0;
      const cost = engine.getUpgradeCost(ms, lv);
      const buyable = engine.canBuyUpgrade(state, ms);
      html = "<b>阶段目标：</b>" + cfg.goalText + " · 当前里程碑【" + ms.name + "】";
      if (buyable) html += "（" + fmtNum(cost) + " 星尘，已可购买）";
      else html += "（前置：" + requireText(ms) + "）";
    } else {
      html = "<b>阶段目标：</b>" + cfg.goalText;
    }
    const el = $("stage-goal");
    if (el.innerHTML !== html) el.innerHTML = html;
  }

  function renderCore() {
    const d = engine.getDerived(state, data);
    const cfg = STAGE[state.stage];
    const blocked = state.ending || state.elapsedSec < state.overheatLockedUntil || state.elapsedSec < state.shutdownUntil;
    const btn = $("big-button");
    btn.classList.toggle("blocked", blocked);

    let kicker = "", label = "", sub = "";
    if (state.stage === 1) {
      kicker = "点击聚尘";
      label = cfg.buttonLabel;
      sub = "每次点击 +" + fmtNum(d.clickGain) + " 星尘 · 再 " + (20 - state.stage1ClickCounter) + " 击触发扫描爆发";
    } else if (state.stage === 2) {
      if (state.coolMode) {
        kicker = "泄压模式";
        label = cfg.buttonLabelCool || "主动泄压";
        sub = "点击散热 6.5% 过载" + (d.coolToStardustRatio > 0 ? " · 废热回收星尘" : " · 降低锁死风险");
      } else {
        kicker = "过载校准";
        label = cfg.buttonLabel;
        sub = "每击过载 +" + d.overheatPerClick.toFixed(1) + "% · 45%–" + d.sweetspotMax + "% 甜蜜区放大产出";
      }
    } else if (state.stage === 3) {
      const ph = phaseOfFrac();
      const timeLeft = phaseTimeLeft();
      kicker = phaseLabelOf(ph) + " · 剩余 " + timeLeft + "s";
      label = cfg.buttonLabel;
      if (ph === "yield") sub = "引爆当前 " + state.resonanceStacks + " 层蓄能并爆发点击星尘";
      else if (ph === "repair") sub = "回复稳定度" + (d.repairPhaseHeal > 0 ? " (+" + d.repairPhaseHeal.toFixed(1) + " 额外)" : "") + "并小幅降温";
      else sub = "叠加蓄能层数（" + state.resonanceStacks + "/" + d.resonanceStackCap + "），强化下次高产与自动产出";
    } else if (state.stage === 4) {
      kicker = state.anomalies.length > 0 ? "异常节点 " + state.anomalies.length + "/2 待镇压" : "磁约束待命";
      label = cfg.buttonLabel;
      sub = state.anomalies.length > 0
        ? "点击消耗 8% 过载进行镇压，压制值归零触发爆发与护盾"
        : "无异常时点击常规采集，但会累积 2.5% 过载";
    } else {
      kicker = "核心完整度 " + state.syncRate.toFixed(1) + "%";
      label = cfg.buttonLabel;
      if (state.syncRate >= 75 && (state.levels.u5_10 || 0) === 0) sub = "已达 75% 上限 · 购买【终极点火锁】后可继续冲至 100%";
      else if (state.stardust >= d.ignitionCost) sub = "每击消耗 " + fmtNum(d.ignitionCost) + " 星尘 · 同步率 +" + d.ignitionSyncPerClick.toFixed(3) + "%";
      else sub = "星尘不足（需 " + fmtNum(d.ignitionCost) + "）· 点击将常规采集星尘";
    }

    setText("big-btn-kicker", kicker);
    setText("big-btn-label", label);
    setText("big-btn-sub", sub);

    // combos
    const activeCombo = state.comboCount >= 10 && state.elapsedSec <= state.comboExpiresAt;
    const badge = $("combo-badge");
    if (activeCombo) {
      badge.className = "combo-badge on" + (state.comboCount >= 20 ? " hot" : "");
      badge.textContent = "连击 ×" + state.comboCount + (state.comboCount >= 20 ? " · 暴击 +7% · 点击 +10%" : " · 20 触发增益");
    } else {
      badge.className = "combo-badge";
      badge.textContent = "";
    }

    // stat chips
    const combosShow = state.elapsedSec <= state.comboExpiresAt ? state.comboCount : 0;
    setText("stat-click", "单次点击：+" + fmtNum(d.clickGain) + (state.stage === 5 ? "（注能时另计）" : ""));
    setText("stat-auto", "自动秒产：+" + fmtNum(d.autoGainPerSec) + "/s");
    setText("stat-combo", "连击：" + combosShow);
    setText("stat-flags", "旗标：" + state.flags.length + " · 模块 Lv " + state.totalUpgradeLevels);

    // stage hint
    let hint = "";
    if (state.stage === 1) {
      hint = "<b>阶段 1 · 残骸拾荒：</b>点击大按钮采集星尘。每 20 击触发一次<b>扫描爆发</b>；购买【无人拾荒艇】与【货舱压缩格】扩大自动产出与仓储，最后购买【聚尘核心重启】进入第 2 阶段。";
    } else if (state.stage === 2) {
      hint = "<b>阶段 2 · 轨道矩阵：</b>点击会推升<b>过热值</b>；把过热维持在 <b>45%–" + d.sweetspotMax + "% 甜蜜区</b>可放大自动产出；达到 90% 会触发 8 秒<b>过热锁死</b>并扣稳定度。用下方【泄压模式】按钮切换冷却。";
    } else if (state.stage === 3) {
      hint = "<b>阶段 3 · 裂隙共鸣：</b>大按钮外圈三色相位每 3 秒轮转：<b>金色高产</b>引爆蓄能层爆发星尘；<b>蓝色修复</b>回复稳定度；<b>紫色蓄能</b>叠层强化下次高产与自动产出。";
    } else if (state.stage === 4) {
      hint = "<b>阶段 4 · 奇点镇压：</b>外壳会周期性生成<b>热异常节点</b>并持续侵蚀稳定度。点击红色节点或大按钮镇压（消耗 8% 过载）；压制归零触发爆发星尘并按【奇点护盾壁】回复稳定度。";
    } else {
      hint = "<b>阶段 5 · 星核点火：</b>点击大按钮消耗星尘推进<b>核心完整度/同步率</b>。达到 75% 后需购买【终极点火锁】才能继续冲至 100% 并判定结局；也可通过事件旗标走向冰封结局。";
    }
    const hintEl = $("stage-hint");
    if (hintEl.getAttribute("data-s") !== String(state.stage)) {
      hintEl.setAttribute("data-s", String(state.stage));
      hintEl.innerHTML = hint;
    }
  }

  function renderFrame(ts) {
    if (started) {
      renderHud();
      renderCore();
      renderAnomalyRack();
      renderGoal();
      if (ts !== undefined) refreshUpgradeAffordableTick(ts);
    } else {
      // even before start, draw initial stage look
      applyStageClasses();
    }
  }

  function refreshAll() {
    listSig = "";
    rackSig = "";
    renderUpgrades(true);
    renderFrame();
    updateAchCounters();
  }

  // ---------- Ending ----------
  function showEnding() {
    if (endedShown) return;
    const ed = state.ending;
    if (!ed) return;
    endedShown = true;
    evOpen = false;
    $("event-modal").classList.add("hidden");
    $("end-title").textContent = ed.title;
    $("end-subtitle").textContent = ed.subtitle || "";
    $("end-summary").textContent = ed.summary || "";
    let nar = "";
    for (const p of (ed.narrative || [])) nar += "<p>" + p + "</p>";
    $("end-narrative").innerHTML = nar;

    const evs = state.eventHistory || [];
    const flagsList = (state.flags || []).join("、") || "无";
    const stats = [
      ["通关时长", fmtDuration(ed.atSec)],
      ["最终结局", ed.id],
      ["事件选择", evs.length + " 次"],
      ["升级等级", "Lv " + state.totalUpgradeLevels],
      ["最终稳定度", state.stability.toFixed(0) + " / " + engine.getDerived(state, data).stabilityMax.toFixed(0)],
      ["最终过载", state.overheat.toFixed(0) + "%"],
      ["累计采集星尘", fmtNum(state.lifetimeStardust)],
      ["连击 / 点击", state.totalClicks + " 击"],
      ["路线旗标", flagsList]
    ];
    let statsHtml = "";
    for (const row of stats) {
      statsHtml += "<div class=\"end-stat\"><div class=\"k\">" + row[0] + "</div><div class=\"v\">" + row[1] + "</div></div>";
    }
    $("end-stats").innerHTML = statsHtml;

    let evHtml = "";
    if (evs.length === 0) evHtml = "<div class=\"end-ev-row\">本局未触发事件。</div>";
    for (const h of evs) {
      const ev = data.eventMap[h.id];
      const fx = h.effects || {};
      evHtml += "<div class=\"end-ev-row\"><span class=\"end-ev-time\">" + fmtTime(h.atSec) + "</span>" +
        "<span>" + (h.rarity === "rare" ? "【稀有】" : "") + h.title + " → <span class=\"end-ev-choise\">" + h.choiceText + "</span>" +
        " <span class=\"end-ev-time\">(" + effectsPlain(fx, "") + ")</span></span></div>";
    }
    $("end-events").innerHTML = evHtml;

    const gotIds = Object.create(null);
    for (const a of (state.unlockedAchievements || [])) gotIds[a.id] = true;
    let achHtml = "";
    for (const a of data.achievements) {
      achHtml += "<span class=\"ach-pill" + (gotIds[a.id] ? "" : " locked") + "\">" + (gotIds[a.id] ? "★ " : "☆ ") + a.name + "</span>";
    }
    $("end-ach").innerHTML = achHtml;

    $("ending-modal").classList.remove("hidden");
    playSound("ending");
    saveGame();
  }

  function newGame() {
    state = engine.createInitialState(data);
    started = true;
    endedShown = false;
    evOpen = false;
    ackShownCount = 0;
    tickMs = 0;
    lastTs = 0;
    saveAccum = 0;
    rackSig = "";
    listSig = "";
    upgRefs = Object.create(null);
    $("ending-modal").classList.add("hidden");
    $("event-modal").classList.add("hidden");
    $("intro-modal").classList.add("hidden");
    $("fx-layer").innerHTML = "";
    saveGame();
    playSound("stage");
    refreshAll();
  }

  // ---------- Save / load ----------
  function saveGame() {
    if (!state) return;
    const obj = {};
    for (const k of SAVE_KEYS) obj[k] = state[k];
    obj.pendingEventId = state.pendingEvent ? state.pendingEvent.id : null;
    try {
      window.localStorage.setItem(SAVE_KEY, JSON.stringify(obj));
    } catch (e) {}
  }

  function loadGameFromSave() {
    let raw = null;
    try { raw = window.localStorage.getItem(SAVE_KEY); } catch (e) {}
    if (!raw) return false;
    let obj = null;
    try { obj = JSON.parse(raw); } catch (e) { return false; }
    if (!obj || typeof obj !== "object") return false;
    const fresh = engine.createInitialState(data);
    state = fresh;
    for (const k of SAVE_KEYS) {
      if (k in obj) state[k] = obj[k];
    }
    if (!state.levels || typeof state.levels !== "object") state.levels = fresh.levels;
    for (const u of data.upgrades) {
      if (typeof state.levels[u.id] !== "number") state.levels[u.id] = 0;
    }
    if (!Array.isArray(state.flags)) state.flags = [];
    if (!Array.isArray(state.unlocks)) state.unlocks = [];
    if (!Array.isArray(state.anomalies)) state.anomalies = [];
    if (!Array.isArray(state.eventHistory)) state.eventHistory = [];
    if (!Array.isArray(state.unlockedAchievements)) state.unlockedAchievements = [];
    if (!state.eventCooldowns || typeof state.eventCooldowns !== "object") state.eventCooldowns = Object.create(null);
    if (!state.stageTimestamps || typeof state.stageTimestamps !== "object") state.stageTimestamps = { 1: 0 };
    if (!state.ignitionMilestonesHit) state.ignitionMilestonesHit = { 25: false, 50: false, 75: false };
    // recompute totalUpgradeLevels defensively
    let tot = 0;
    for (const u of data.upgrades) tot += state.levels[u.id] || 0;
    state.totalUpgradeLevels = tot;
    state._rev = (state._rev || 0) + 1;
    state._skipAchievements = false;
    const peId = obj.pendingEventId;
    state.pendingEvent = peId && data.eventMap[peId] ? data.eventMap[peId] : null;
    if (typeof state.stardust !== "number" || !isFinite(state.stardust)) state.stardust = 0;
    return true;
  }

  function clearSave() {
    try { window.localStorage.removeItem(SAVE_KEY); } catch (e) {}
  }

  // ---------- Input binding ----------
  function bindEvents() {
    $("big-button").addEventListener("click", onBigClick);

    $("upgrade-list").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-upg-id]");
      if (!btn) return;
      buyUpgradeById(btn.getAttribute("data-upg-id"));
    });

    $("anomaly-rack").addEventListener("click", (e) => {
      const t = e.target.closest("[data-action], [data-anomaly-id]");
      if (!t) return;
      if (t.getAttribute("data-action") === "toggle-cool") {
        if (state.stage === 2) {
          state.coolMode = !state.coolMode;
          rackSig = "";
          playSound("click");
          renderFrame();
          saveGame();
        }
        return;
      }
      const idStr = t.getAttribute("data-anomaly-id");
      if (idStr !== null) onAnomalyClick(Number(idStr));
    });

    $("btn-ach").addEventListener("click", () => {
      ackModalOpen = true;
      renderAchModal();
      $("ach-modal").classList.remove("hidden");
    });
    $("btn-ach-close").addEventListener("click", () => {
      ackModalOpen = false;
      $("ach-modal").classList.add("hidden");
    });

    $("btn-sound").addEventListener("click", () => {
      soundOn = !soundOn;
      $("btn-sound").textContent = "音效：" + (soundOn ? "开" : "关");
      if (soundOn) playSound("click");
    });

    $("btn-reset").addEventListener("click", () => {
      const now = Date.now();
      const btn = $("btn-reset");
      if (now <= resetConfirmAt) {
        resetConfirmAt = 0;
        btn.className = "mini-btn danger";
        btn.textContent = "重置存档";
        clearSave();
        state = engine.createInitialState(data);
        started = false;
        endedShown = false;
        evOpen = false;
        ackShownCount = 0;
        tickMs = 0;
        lastTs = 0;
        saveAccum = 0;
        $("ending-modal").classList.add("hidden");
        $("event-modal").classList.add("hidden");
        $("intro-modal").classList.remove("hidden");
        refreshAll();
      } else {
        resetConfirmAt = now + 4000;
        btn.className = "mini-btn danger conferm";
        btn.textContent = "再点一次确认重置";
        setTimeout(() => {
          if (resetConfirmAt !== 0 && Date.now() >= resetConfirmAt) {
            resetConfirmAt = 0;
            btn.className = "mini-btn danger";
            btn.textContent = "重置存档";
          }
        }, 4100);
      }
    });

    $("btn-filter").addEventListener("click", () => {
      filterCurrent = !filterCurrent;
      $("btn-filter").textContent = "仅当前阶段：" + (filterCurrent ? "开" : "关");
      renderUpgrades(true);
    });

    $("btn-start").addEventListener("click", () => {
      started = true;
      $("intro-modal").classList.add("hidden");
      lastTs = 0;
      tickMs = 0;
      playSound("stage");
      saveGame();
      refreshAll();
    });

    $("btn-restart").addEventListener("click", () => {
      clearSave();
      newGame();
    });

    $("ev-opt-a").addEventListener("click", () => { selectEventOption("A"); });
    $("ev-opt-b").addEventListener("click", () => { selectEventOption("B"); });
    $("ev-confirm").addEventListener("click", () => {
      if (!evSelected || !state.pendingEvent) return;
      chooseEvent(evSelected);
    });
    $("ev-continue").addEventListener("click", () => { closeEventModal(); });

    document.addEventListener("visibilitychange", () => { lastTs = 0; });
  }

  // ---------- Main loop ----------
  function doOneSecond() {
    const res = engine.stepSecond(state, data, Math.random);
    if (res.eventTriggered) openEventModal(res.eventTriggered);
    if (state.ending) {
      showEnding();
      return;
    }
    flushNewAchievements();
    saveAccum++;
    if (saveAccum >= 2) {
      saveGame();
      saveAccum = 0;
    }
    // If stage changed? only via buyUpgrade, handled there.
    listSig = listSig; // keep
  }

  function frame(ts) {
    window.requestAnimationFrame(frame);
    if (lastTs === 0) lastTs = ts;
    const dt = Math.min(250, ts - lastTs);
    lastTs = ts;

    if (started && !evOpen && !endedShown) {
      tickMs += dt;
      let guard = 0;
      while (tickMs >= 1000 && guard < 4 && !evOpen && !endedShown) {
        tickMs -= 1000;
        guard++;
        doOneSecond();
      }
    } else if (!started || evOpen || endedShown) {
      // paused: don't let time pile up in the background
      tickMs = 0;
    }

    renderFrame(ts);
  }

  function init() {
    bindEvents();
    const loaded = loadGameFromSave();
    if (loaded) {
      started = true;
      $("intro-modal").classList.add("hidden");
      ackShownCount = (state.unlockedAchievements || []).length;
      if (state.ending) {
        showEnding();
      } else if (state.pendingEvent) {
        openEventModal(state.pendingEvent);
      }
      refreshAll();
    } else {
      state = engine.createInitialState(data);
      started = false;
      refreshAll();
    }
    window.requestAnimationFrame(frame);
  }

  // Scripts are loaded at the end of <body>, so the full UI DOM already exists here.
  init();
})();
