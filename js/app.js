(function () {
  "use strict";

  const Topology = window.ALTopology;
  const Engine = window.ALPowerEngine;
  const Scenarios = window.ALScenarios.SCENARIOS;
  const Renderer = window.ALDiagramRenderer;

  function getRoomLogic() {
    return window.ALRoomLogic || null;
  }

  function getPlantStore() {
    return window.ALPlantStore || null;
  }

  function getGameEngine() {
    return window.ALGameEngine || null;
  }

  const app = {
    mode: "guided", // "guided" | "sandbox" | "game"
    viewMode: "2d", // "2d" | "3d" | "live"
    scenarioIdx: 0,
    stepCursor: 0,
    confirmedChecks: {},
    manualTicketTicks: {},
    selectedCabId: "G11",
    selectedMotorId: null,
    zoom: 1.0,
    state: null,
    timers: [],
    logs: [],
    initialized: false,
    feedbackSeq: 0,
    lastFeedback: {
      text: "",
      level: "info",
      seq: 0
    },
    pointAlarms: {},
    alarmAudioPlaying: false,
    popover: {
      open: false,
      kind: "cabinet",
      cabId: null,
      motorId: null,
      feedback: null
    },
    savedPlantRecord: null,
    liveStorageSource: "default",
    liveSyncBusy: false,
    liveEditMode: false,
    liveDraftState: null,
    game: {
      round: null,
      tickerId: null,
      modalOpen: false,
      sessionScore: 0,
      streak: 0,
      recentEventIds: [],
      stats: null
    },
    mainSldRenderCount: 0,
    handSldRenderCount: 0,
    handSldCacheHits: 0,
    mainSldSkippedIn3d: 0,
    deferredFullscreenFlushes: 0,
    offscreenPanelsDirty: false,
    offscreenFlushRafId: null,
    offscreenFlushTimerId: null
  };

  const syncListeners = [];
  const feedbackListeners = [];

  // ==================== Web Audio 双音调工业声光报警合成器 (880Hz / 660Hz 间歇脉冲) ====================

  const alarmAudio = {
    ctx: null,
    pulseTimer: null,
    step: 0,
    activeOsc: null,
    unlockBound: false
  };

  function ensureAlarmAudioContext() {
    if (alarmAudio.ctx) {
      if (alarmAudio.ctx.state === "suspended" && typeof alarmAudio.ctx.resume === "function") {
        try {
          const p = alarmAudio.ctx.resume();
          if (p && typeof p.catch === "function") p.catch(function () {});
        } catch (e) {
          // ignore headless/gesture restrictions
        }
      }
      return alarmAudio.ctx;
    }
    const Ctor = window.AudioContext || window.webkitAudioContext;
    if (typeof Ctor !== "function") return null;
    try {
      alarmAudio.ctx = new Ctor();
      if (alarmAudio.ctx.state === "suspended" && typeof alarmAudio.ctx.resume === "function") {
        const p = alarmAudio.ctx.resume();
        if (p && typeof p.catch === "function") p.catch(function () {});
      }
    } catch (e) {
      alarmAudio.ctx = null;
    }
    return alarmAudio.ctx;
  }

  const MOTOR_TO_CAB = {
    C01_1: "G03",
    C01_2: "G11",
    C01_3: "G17"
  };
  const CAB_TO_MOTOR = {
    G03: "C01_1",
    G11: "C01_2",
    G17: "C01_3"
  };
  const CAB_TO_SRC = {
    G01: "SRC1",
    G08: "SRC2",
    G22: "SRC3"
  };

  function hasAnyPointAlarm() {
    return Object.keys(app.pointAlarms).length > 0;
  }

  function getPointLabel(pointId) {
    if (!pointId) return "";
    if (Topology.MOTOR_CATALOG && Topology.MOTOR_CATALOG[pointId]) {
      return Topology.MOTOR_CATALOG[pointId].code || pointId;
    }
    if (Topology.CABINET_CATALOG && Topology.CABINET_CATALOG[pointId]) {
      return Topology.CABINET_CATALOG[pointId].code || pointId;
    }
    return String(pointId);
  }

  function resolveActionPointId(action) {
    if (!action) {
      return app.selectedMotorId || app.selectedCabId || "G01";
    }
    if (action.type === "dcsMotor" && action.motorId) {
      return action.motorId;
    }
    if (action.type === "vsiKey") {
      return String(action.op || "").indexOf("G12") >= 0 ? "G12" : "G04";
    }
    if (action.type === "bztLink") {
      return "G10";
    }
    if (action.pointId) {
      return action.pointId;
    }
    if (action.cabId) {
      return action.cabId;
    }
    return app.selectedMotorId || app.selectedCabId || "G01";
  }

  function resolveAlarmTargetKey(pointId) {
    if (!pointId) return null;
    if (app.pointAlarms[pointId]) return pointId;
    const pairedMotor = CAB_TO_MOTOR[pointId];
    if (pairedMotor && app.pointAlarms[pairedMotor]) return pairedMotor;
    const pairedCab = MOTOR_TO_CAB[pointId];
    if (pairedCab && app.pointAlarms[pairedCab]) return pairedCab;
    const pairedSrc = CAB_TO_SRC[pointId];
    if (pairedSrc && app.pointAlarms[pairedSrc]) return pairedSrc;
    return null;
  }

  function getInspectorAlarmForCabinet(cabId) {
    if (!cabId) return null;
    if (app.pointAlarms[cabId]) return app.pointAlarms[cabId];
    const pairedMotor = CAB_TO_MOTOR[cabId];
    if (pairedMotor && app.pointAlarms[pairedMotor]) return app.pointAlarms[pairedMotor];
    return null;
  }

  function buildAlarmSnapshot() {
    const ids = Object.keys(app.pointAlarms);
    const pointsCopy = {};
    let latest = null;
    for (let i = 0; i < ids.length; i++) {
      const k = ids[i];
      const entry = app.pointAlarms[k];
      if (!entry) continue;
      pointsCopy[k] = Object.assign({}, entry);
      if (!latest || entry.timestamp >= latest.timestamp) {
        latest = entry;
      }
    }
    return {
      active: ids.length > 0,
      count: ids.length,
      points: pointsCopy,
      activePointIds: ids,
      latestPointId: latest ? latest.pointId : null,
      message: latest ? latest.message : "",
      audioPlaying: Boolean(app.alarmAudioPlaying),
      timestamp: latest ? latest.timestamp : 0
    };
  }

  function playSingleAlarmPulse() {
    if (!hasAnyPointAlarm()) return;
    const ctx = ensureAlarmAudioContext();
    if (!ctx || ctx.state === "closed") return;
    try {
      const now = ctx.currentTime;
      const freq = alarmAudio.step % 2 === 0 ? 880 : 660;
      alarmAudio.step += 1;

      const osc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();

      osc.type = "triangle";
      osc.frequency.setValueAtTime(freq, now);

      filter.type = "lowpass";
      filter.frequency.setValueAtTime(1650, now);

      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.055, now + 0.014);
      gain.gain.setValueAtTime(0.055, now + 0.145);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.195);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);

      alarmAudio.activeOsc = osc;
      osc.onended = function () {
        if (alarmAudio.activeOsc === osc) alarmAudio.activeOsc = null;
        try {
          osc.disconnect();
          filter.disconnect();
          gain.disconnect();
        } catch (e) {
          // ignore
        }
      };

      osc.start(now);
      osc.stop(now + 0.205);
    } catch (e) {
      // 无头或受限音频环境静默降级
    }
  }

  function bindAudioGestureUnlock() {
    if (alarmAudio.unlockBound) return;
    alarmAudio.unlockBound = true;
    function tryResume() {
      if (!hasAnyPointAlarm() || !alarmAudio.ctx) return;
      if (alarmAudio.ctx.state === "suspended" && typeof alarmAudio.ctx.resume === "function") {
        try {
          const p = alarmAudio.ctx.resume();
          if (p && typeof p.catch === "function") p.catch(function () {});
        } catch (e) {
          // ignore
        }
      }
    }
    window.addEventListener("pointerdown", tryResume, { passive: true });
    window.addEventListener("keydown", tryResume, { passive: true });
  }

  function startAlarmAudio() {
    bindAudioGestureUnlock();
    app.alarmAudioPlaying = true;
    if (alarmAudio.pulseTimer === null) {
      alarmAudio.step = 0;
      playSingleAlarmPulse();
      alarmAudio.pulseTimer = setInterval(function () {
        if (!hasAnyPointAlarm()) {
          stopAlarmAudio();
          return;
        }
        playSingleAlarmPulse();
      }, 310);
    } else {
      playSingleAlarmPulse();
    }
  }

  function stopAlarmAudio() {
    if (alarmAudio.pulseTimer !== null) {
      clearInterval(alarmAudio.pulseTimer);
      alarmAudio.pulseTimer = null;
    }
    if (alarmAudio.activeOsc) {
      try {
        alarmAudio.activeOsc.stop();
      } catch (e) {
        // ignore
      }
      alarmAudio.activeOsc = null;
    }
    app.alarmAudioPlaying = false;
  }

  /**
   * 18ms 极轻纸笔落墨打勾确认短音（受限或无头环境下静默跳过）
   */
  function playTicketTickSound() {
    const ctx = ensureAlarmAudioContext();
    if (!ctx || ctx.state !== "running") return;
    try {
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();

      osc.type = "triangle";
      osc.frequency.setValueAtTime(1360, now);
      osc.frequency.exponentialRampToValueAtTime(880, now + 0.018);

      filter.type = "lowpass";
      filter.frequency.setValueAtTime(2400, now);

      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.026, now + 0.003);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.018);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);

      osc.onended = function () {
        try {
          osc.disconnect();
          filter.disconnect();
          gain.disconnect();
        } catch (e) {
          // ignore
        }
      };

      osc.start(now);
      osc.stop(now + 0.021);
    } catch (e) {
      // ignore
    }
  }

  function triggerPointAlarm(pointId, msg) {
    const pid = String(pointId || app.selectedMotorId || app.selectedCabId || "G01");
    const prev = app.pointAlarms[pid];
    const entry = {
      pointId: pid,
      label: getPointLabel(pid),
      message: String(msg || "五防联锁闭锁或操作条件未满足"),
      count: (prev ? prev.count : 0) + 1,
      timestamp: Date.now()
    };
    app.pointAlarms[pid] = entry;
    startAlarmAudio();
    return entry;
  }

  function clearAllAlarmsSilent() {
    stopAlarmAudio();
    app.pointAlarms = {};
  }

  function resetPointAlarm(pointId, opts) {
    const silent = Boolean(opts && opts.silent);
    const targetKey = resolveAlarmTargetKey(pointId);
    if (!targetKey) {
      const lbl = pointId ? getPointLabel(pointId) : "当前点位";
      return {
        ok: false,
        pointId: pointId || null,
        msg: lbl + " 当前无待复归的声光报警。",
        level: "info",
        snapshot: buildSnapshot()
      };
    }

    const entry = app.pointAlarms[targetKey];
    delete app.pointAlarms[targetKey];
    if (!hasAnyPointAlarm()) {
      stopAlarmAudio();
    }

    const okMsg = entry.label + " 声光报警已就地复归。";
    if (!silent) {
      addLog("[就地复位] " + okMsg, false);
      setFeedback(okMsg, "info");
      emitFeedbackEvent(true, okMsg, "info", {
        type: "resetPointAlarm",
        pointId: targetKey
      });
      renderAll("alarm_reset");
    }

    return {
      ok: true,
      pointId: targetKey,
      label: entry.label,
      msg: okMsg,
      level: "info",
      snapshot: buildSnapshot()
    };
  }

  function resetAlarm(pointId) {
    if (typeof pointId === "string" && pointId) {
      return resetPointAlarm(pointId);
    }
    // 禁止全局一键全清：无参数调用时仅复位当前打开的一次图浮窗点位或当前选中的单个报警点位
    let candidate = null;
    if (app.viewMode === "2d" && app.popover.open) {
      candidate = app.popover.kind === "motor" ? app.popover.motorId : app.popover.cabId;
    } else if (app.selectedMotorId && resolveAlarmTargetKey(app.selectedMotorId)) {
      candidate = app.selectedMotorId;
    } else if (app.selectedCabId && resolveAlarmTargetKey(app.selectedCabId)) {
      candidate = app.selectedCabId;
    }
    const resolved = candidate ? resolveAlarmTargetKey(candidate) : null;
    if (resolved) {
      return resetPointAlarm(resolved);
    }
    return {
      ok: false,
      pointId: null,
      msg: "请前往对应报警点位就地复位声光报警。",
      level: "warn",
      snapshot: buildSnapshot()
    };
  }

  function syncGuidedTargetSelection(stepCabId) {
    if (!stepCabId) return;
    if (Topology.MOTOR_CATALOG && Topology.MOTOR_CATALOG[stepCabId]) {
      app.selectedMotorId = stepCabId;
      app.selectedCabId = Topology.MOTOR_CATALOG[stepCabId].dolCab;
    } else if (Topology.CABINET_CATALOG[stepCabId]) {
      app.selectedCabId = stepCabId;
    }
  }

  /**
   * 在 3D 第一视角模式下，侧栏下拉框/按钮操作后立即归还键盘焦点至 3D 画布，防止 select/radio/button 截留 WASD 与方向键
   */
  function returnFocusTo3dCanvasIfActive(sourceEl) {
    if (app.viewMode !== "3d") return;
    if (sourceEl && typeof sourceEl.blur === "function") {
      try {
        sourceEl.blur();
      } catch (e) {
        // ignore
      }
    } else if (
      document.activeElement &&
      document.activeElement.id !== "room-3d-canvas-host" &&
      typeof document.activeElement.blur === "function"
    ) {
      try {
        document.activeElement.blur();
      } catch (e) {
        // ignore
      }
    }
    const host = document.getElementById("room-3d-canvas-host");
    if (host && typeof host.focus === "function") {
      try {
        host.focus({ preventScroll: true });
      } catch (e) {
        host.focus();
      }
    }
  }

  function clearAllTimers() {
    app.timers.forEach(function (id) {
      clearTimeout(id);
      clearInterval(id);
    });
    app.timers = [];
  }

  function nowTimeStr() {
    const d = new Date();
    const hh = String(d.getHours()).padStart(2, "0");
    const mm = String(d.getMinutes()).padStart(2, "0");
    const ss = String(d.getSeconds()).padStart(2, "0");
    return hh + ":" + mm + ":" + ss;
  }

  function addLog(text, isBlocked) {
    app.logs.unshift({
      time: nowTimeStr(),
      text: text,
      blocked: Boolean(isBlocked)
    });
    if (app.logs.length > 40) {
      app.logs.length = 40;
    }
  }

  function emitFeedbackEvent(ok, text, level, action) {
    const payload = {
      ok: Boolean(ok),
      text: text,
      level: level || (ok ? "success" : "error"),
      action: action || null,
      timestamp: Date.now()
    };
    feedbackListeners.slice().forEach(function (fn) {
      try {
        fn(payload);
      } catch (err) {
        console.error("[ALAppBridge] onFeedback listener error:", err);
      }
    });
  }

  function setFeedback(text, level) {
    app.feedbackSeq += 1;
    app.lastFeedback = {
      text: text,
      level: level || "info",
      seq: app.feedbackSeq
    };

    if (app.popover.open) {
      app.popover.feedback = {
        text: text,
        level: level || "info"
      };
    }

    const box = document.getElementById("feedback-box");
    if (!box) return;
    box.textContent = text;
    box.className = "feedback-banner";
    if (level === "error") box.classList.add("is-error");
    else if (level === "success") box.classList.add("is-success");
    else if (level === "warn") box.classList.add("is-warn");
  }

  function getActiveScenario() {
    return Scenarios[app.scenarioIdx] || Scenarios[0];
  }

  /**
   * 单向推进当前操作票步骤游标（避免后续合闸恢复动作将早期分闸步骤重新判为未完成）
   */
  function advanceGuidedCursor(derived) {
    if (app.mode !== "guided") return -1;
    const sc = getActiveScenario();
    while (app.stepCursor < sc.steps.length) {
      const st = sc.steps[app.stepCursor];
      if (st.kind === "check") {
        if (app.confirmedChecks[app.stepCursor]) {
          app.stepCursor++;
        } else {
          break;
        }
      } else {
        if (st.check(app.state, derived)) {
          app.stepCursor++;
        } else {
          break;
        }
      }
    }
    return app.stepCursor;
  }

  function getCurrentStepIndex(derived) {
    if (app.mode !== "guided") return -1;
    return advanceGuidedCursor(derived);
  }

  function formatTicketNo(idx) {
    return "OP-" + String((typeof idx === "number" ? idx : 0) + 1).padStart(2, "0");
  }

  function formatDurationMMSS(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    const mm = String(Math.floor(s / 60)).padStart(2, "0");
    const ss = String(s % 60).padStart(2, "0");
    return mm + ":" + ss;
  }

  function formatIsoTimestamp(isoStr) {
    if (!isoStr) return "未登记时间";
    const d = new Date(isoStr);
    if (isNaN(d.getTime())) return String(isoStr);
    const yyyy = d.getFullYear();
    const mo = String(d.getMonth() + 1).padStart(2, "0");
    const da = String(d.getDate()).padStart(2, "0");
    const hh = String(d.getHours()).padStart(2, "0");
    const mi = String(d.getMinutes()).padStart(2, "0");
    const ss = String(d.getSeconds()).padStart(2, "0");
    return yyyy + "-" + mo + "-" + da + " " + hh + ":" + mi + ":" + ss;
  }

  function ensureSavedPlantRecordInit() {
    if (app.savedPlantRecord && app.savedPlantRecord.state) {
      return app.savedPlantRecord;
    }
    const store = getPlantStore();
    if (store && typeof store.getInitialRecordSync === "function") {
      const initInfo = store.getInitialRecordSync();
      app.savedPlantRecord = initInfo.record;
      app.liveStorageSource = initInfo.source || "default";
    } else {
      app.savedPlantRecord = {
        version: 0,
        updatedAt: "",
        updatedBy: "系统默认实况",
        note: "三路独立同供 · C01.1与C01.3工频运行 / C01.2热备",
        isDefault: true,
        state: Engine.createPresetState("normal")
      };
      app.liveStorageSource = "default";
    }
    return app.savedPlantRecord;
  }

  function getLiveDisplayState() {
    ensureSavedPlantRecordInit();
    if (app.liveEditMode && app.liveDraftState) {
      return app.liveDraftState;
    }
    return app.savedPlantRecord.state;
  }

  function getDisplayState() {
    if (app.viewMode === "live") {
      return getLiveDisplayState();
    }
    return app.state;
  }

  function buildLiveStatusSnapshot() {
    const rec = ensureSavedPlantRecordInit();
    return {
      active: app.viewMode === "live",
      editMode: Boolean(app.liveEditMode),
      syncBusy: Boolean(app.liveSyncBusy),
      storageSource: app.liveStorageSource,
      version: rec.version,
      updatedAt: rec.updatedAt,
      updatedBy: rec.updatedBy,
      note: rec.note,
      isDefault: Boolean(rec.isDefault)
    };
  }

  function getGameElapsedSec(round) {
    if (!round) return 0;
    const endMs = round.completed && round.finishedAtMs ? round.finishedAtMs : Date.now();
    return Math.max(0, Math.floor((endMs - round.startedAtMs) / 1000));
  }

  function buildGameSnapshot(precomputedDerived) {
    const ge = getGameEngine();
    const store = getPlantStore();
    if (!app.game.stats && store && typeof store.loadGameStats === "function") {
      app.game.stats = store.loadGameStats();
    }
    const stats = app.game.stats || {
      bestScore: 0,
      totalScore: 0,
      streak: 0,
      bestStreak: 0,
      completedCount: 0,
      history: []
    };
    const round = app.game.round;
    if (app.mode !== "game" || !round || !ge) {
      return {
        active: false,
        roundNo: 0,
        eventId: null,
        code: "",
        severity: "",
        title: "",
        brief: "",
        parSeconds: 0,
        elapsedSec: 0,
        timerText: "00:00",
        errorCount: 0,
        validActions: 0,
        hintUsed: false,
        hintVisible: false,
        hintText: "",
        objectives: [],
        doneObjectives: 0,
        totalObjectives: 0,
        progressText: "0/0",
        completed: false,
        modalOpen: false,
        result: null,
        sessionScore: app.game.sessionScore,
        streak: app.game.streak,
        stats: stats
      };
    }

    const evalRes = ge.evaluateRound(round, app.state, precomputedDerived);
    const elapsedSec = getGameElapsedSec(round);
    return {
      active: true,
      roundNo: round.roundNo,
      eventId: round.event.id,
      code: round.event.code,
      severity: round.event.severity,
      title: round.event.title,
      brief: round.event.brief,
      parSeconds: round.event.parSeconds,
      elapsedSec: elapsedSec,
      timerText: formatDurationMMSS(elapsedSec),
      errorCount: round.errorCount,
      validActions: round.validActions,
      hintUsed: Boolean(round.hintUsed),
      hintVisible: Boolean(round.hintVisible),
      hintText: round.event.hint,
      objectives: evalRes.objectives,
      doneObjectives: evalRes.doneCount,
      totalObjectives: evalRes.totalCount,
      progressText: evalRes.doneCount + "/" + evalRes.totalCount + " 目标",
      completed: Boolean(round.completed),
      modalOpen: Boolean(app.game.modalOpen),
      result: round.result ? Object.assign({}, round.result) : null,
      sessionScore: app.game.sessionScore,
      streak: app.game.streak,
      stats: stats
    };
  }

  /**
   * 构造手持倒闸操作票完整实时状态对象 (snapshot.ticket)
   */
  function buildTicketSnapshot(sc, derived, curIdx) {
    const totalSteps = sc && Array.isArray(sc.steps) ? sc.steps.length : 0;
    const isGuided = app.mode === "guided";
    let executedCount = 0;
    let tickedCount = 0;
    let firstUntickedIdx = totalSteps;

    const rawSteps = [];
    for (let i = 0; i < totalSteps; i++) {
      const st = sc.steps[i];
      const conditionMet = Boolean(st.check(app.state, derived));
      const tickEntry = app.manualTicketTicks[i] || null;
      const ticked = Boolean(tickEntry);
      const executed = isGuided
        ? i < curIdx
        : Boolean(conditionMet || ticked);

      if (executed) executedCount += 1;
      if (ticked) {
        tickedCount += 1;
      } else if (firstUntickedIdx === totalSteps) {
        firstUntickedIdx = i;
      }

      rawSteps.push({
        index: i,
        cabId: st.cabId,
        kind: st.kind,
        text: st.text,
        isActive: false,
        conditionMet: conditionMet,
        executed: executed,
        ticked: ticked,
        tickedTime: tickEntry ? tickEntry.time : null
      });
    }

    const activeStepIdx = isGuided
      ? curIdx >= 0 && curIdx <= totalSteps
        ? curIdx
        : totalSteps
      : firstUntickedIdx;

    for (let j = 0; j < rawSteps.length; j++) {
      rawSteps[j].isActive = j === activeStepIdx;
    }

    return {
      scenarioIdx: app.scenarioIdx,
      scenarioId: sc ? sc.id : "",
      ticketNo: formatTicketNo(app.scenarioIdx),
      title: sc ? sc.title : "",
      desc: sc ? sc.desc : "",
      mode: app.mode,
      totalSteps: totalSteps,
      executedCount: executedCount,
      tickedCount: tickedCount,
      allExecuted: totalSteps > 0 && executedCount === totalSteps,
      allTicked: totalSteps > 0 && tickedCount === totalSteps,
      activeStepIdx: activeStepIdx,
      steps: rawSteps
    };
  }

  /**
   * 构造跨视图共享的完整实时状态快照
   */
  function buildSnapshot(precomputedDerived) {
    if (!app.state) return null;
    const rl = getRoomLogic();
    const derived = precomputedDerived || Engine.evaluateDerived(app.state);
    const sc = getActiveScenario();
    const curIdx = getCurrentStepIndex(derived);
    const hasActiveStep =
      app.mode === "guided" && curIdx >= 0 && curIdx < sc.steps.length;
    const rawTarget = hasActiveStep ? sc.steps[curIdx].cabId : null;
    const physTarget = rawTarget && rl ? rl.resolvePhysicalCabId(rawTarget) : rawTarget;
    const ticket = buildTicketSnapshot(sc, derived, curIdx);

    return {
      mode: app.mode,
      viewMode: app.viewMode,
      scenarioIdx: app.scenarioIdx,
      scenario: {
        id: sc.id,
        group: sc.group,
        title: sc.title,
        desc: sc.desc,
        totalSteps: sc.steps.length
      },
      ticket: ticket,
      stepCursor: curIdx,
      targetCabId: physTarget,
      rawTargetCabId: rawTarget,
      activeStep: hasActiveStep
        ? {
            index: curIdx,
            total: sc.steps.length,
            kind: sc.steps[curIdx].kind,
            cabId: sc.steps[curIdx].cabId,
            text: sc.steps[curIdx].text
          }
        : null,
      selectedCabId: app.selectedCabId,
      selectedMotorId: app.selectedMotorId,
      alarm: buildAlarmSnapshot(),
      game: buildGameSnapshot(derived),
      liveStatus: buildLiveStatusSnapshot(),
      state: app.state,
      derived: derived,
      roomState: rl ? rl.getRoomState(app.state) : { doors: {}, ppeChecked: true, lastTakenFrom: "G04" },
      inventory: rl
        ? rl.getPlayerInventory(app.state)
        : { holdingKey: app.state.vsi1KeyHolder === "FREE", item: null, ppeChecked: true },
      lastFeedback: Object.assign({}, app.lastFeedback),
      logs: app.logs.slice()
    };
  }

  function notifySync(reason, precomputedDerived) {
    if (!app.state) return;
    const snap = buildSnapshot(precomputedDerived);
    syncListeners.slice().forEach(function (fn) {
      try {
        fn(snap, reason || "render");
      } catch (err) {
        console.error("[ALAppBridge] onSync listener error:", err);
      }
    });
  }

  function stopGameStopwatch() {
    if (app.game.tickerId !== null) {
      clearInterval(app.game.tickerId);
      app.game.tickerId = null;
    }
  }

  function startGameStopwatch() {
    stopGameStopwatch();
    app.game.tickerId = setInterval(function () {
      if (app.mode !== "game" || !app.game.round || app.game.round.completed) {
        stopGameStopwatch();
        return;
      }
      const txt = formatDurationMMSS(getGameElapsedSec(app.game.round));
      const timerEl = document.getElementById("game-timer");
      if (timerEl) timerEl.textContent = txt;
      const roomTimerEl = document.getElementById("room-game-timer");
      if (roomTimerEl) roomTimerEl.textContent = txt;
      notifySync("game_tick");
    }, 1000);
  }

  /**
   * 加载指定操作票并初始化对应工况
   */
  function loadScenario(idx) {
    clearAllTimers();
    stopGameStopwatch();
    app.game.modalOpen = false;
    if (typeof idx === "number" && idx >= 0 && idx < Scenarios.length) {
      app.scenarioIdx = idx;
    }
    const scSelect = document.getElementById("scenario-select");
    if (scSelect && scSelect.value !== String(app.scenarioIdx)) {
      scSelect.value = String(app.scenarioIdx);
    }

    app.stepCursor = 0;
    app.confirmedChecks = {};
    app.manualTicketTicks = {};
    app.selectedMotorId = null;
    app.popover.open = false;
    app.popover.kind = "cabinet";
    app.popover.cabId = null;
    app.popover.motorId = null;
    app.popover.feedback = null;
    clearAllAlarmsSilent();
    const sc = getActiveScenario();
    const keepTransferMode = app.state ? app.state.vsiTransferMode : "transfer";
    app.state = sc.initState(Engine);
    app.state.vsiTransferMode = keepTransferMode;

    const rl = getRoomLogic();
    if (rl) rl.resetRoomState(app.state);

    if (sc.steps.length > 0 && sc.steps[0].cabId) {
      syncGuidedTargetSelection(sc.steps[0].cabId);
    }
    addLog("已载入操作票: " + sc.title, false);
    setFeedback("已按本票初始工况就绪。可点击右侧「执行当前步骤」，或在一次图与 3D 配电间中点击高亮目标柜操作。", "info");
    renderAll("scenario");
  }

  /**
   * 加载自由沙盒预设工况
   */
  function loadSandboxPreset(presetKey) {
    clearAllTimers();
    stopGameStopwatch();
    app.game.modalOpen = false;
    app.manualTicketTicks = {};
    app.selectedMotorId = null;
    app.popover.open = false;
    app.popover.kind = "cabinet";
    app.popover.cabId = null;
    app.popover.motorId = null;
    app.popover.feedback = null;
    clearAllAlarmsSilent();
    const keepTransferMode = app.state ? app.state.vsiTransferMode : "transfer";
    app.state = Engine.createPresetState(presetKey);
    app.state.vsiTransferMode = keepTransferMode;

    const presetSelect = document.getElementById("preset-select");
    if (presetSelect && presetKey && presetSelect.value !== presetKey) {
      presetSelect.value = presetKey;
    }

    const rl = getRoomLogic();
    if (rl) rl.resetRoomState(app.state);

    addLog("沙盒已切换至预设工况: " + presetKey, false);
    setFeedback("自由倒闸沙盒已就绪。所有高压五防、防合环、单路带两段母线及 2选1 措施锁实时生效。", "info");
    renderAll("preset");
  }

  function applyViewModeDom(next) {
    app.viewMode = next;
    document.querySelectorAll('input[name="view-mode"]').forEach(function (r) {
      r.checked = r.value === next;
    });
    const vpWrap = document.getElementById("diagram-viewport-wrap");
    if (vpWrap) vpWrap.hidden = next === "3d";
    const stage3d = document.getElementById("room-3d-stage");
    if (stage3d) stage3d.hidden = next !== "3d";
    const tb2d = document.getElementById("toolbar-2d");
    if (tb2d) tb2d.hidden = next === "3d";
    const tb3d = document.getElementById("toolbar-3d");
    if (tb3d) tb3d.hidden = next !== "3d";
    const liveTb = document.getElementById("live-status-toolbar");
    if (liveTb) liveTb.hidden = next !== "live";
  }

  /**
   * 突发事件游戏模式生命周期管理 (startGame / replayGameRound / nextGameRound / useGameHint / exitGameMode)
   */
  function startGame(opts) {
    const ge = getGameEngine();
    if (!ge) {
      setFeedback("突发事件游戏引擎尚未加载。", "error");
      return buildSnapshot();
    }
    const options = opts || {};
    clearAllTimers();
    stopGameStopwatch();
    clearAllAlarmsSilent();
    closeSldPopover();
    ensureSavedPlantRecordInit();

    const store = getPlantStore();
    if (store && typeof store.loadGameStats === "function") {
      app.game.stats = store.loadGameStats();
    }

    if (options.resetSession !== false) {
      app.game.sessionScore = 0;
      app.game.streak = 0;
      app.game.recentEventIds = [];
    }

    app.mode = "game";
    document.querySelectorAll('input[name="sim-mode"]').forEach(function (r) {
      r.checked = r.value === "game";
    });
    if (app.viewMode === "live") {
      applyViewModeDom("2d");
    }

    const baseState = Engine.cloneState(
      options.baseState || app.savedPlantRecord.state || Engine.createPresetState("normal")
    );
    const keepTransferMode = app.state ? app.state.vsiTransferMode : "transfer";
    baseState.vsiTransferMode = keepTransferMode;

    const round = ge.createRound({
      baseState: baseState,
      roundNo: 1,
      eventId: options.eventId || null,
      excludeEventIds: app.game.recentEventIds
    });
    round.awardedScore = 0;
    app.game.round = round;
    app.game.modalOpen = false;
    app.game.recentEventIds.unshift(round.event.id);
    if (app.game.recentEventIds.length > 4) app.game.recentEventIds.length = 4;

    app.state = Engine.cloneState(round.initialFaultState);
    app.selectedMotorId = null;

    const rl = getRoomLogic();
    if (rl) rl.resetRoomState(app.state);

    addLog(
      "[突发事件 第1关] " + round.event.code + " " + round.event.title + " · " + round.event.brief,
      false
    );
    setFeedback("突发事件已派发: " + round.event.title + "。请按五防规程快速处置！", "warn");
    startGameStopwatch();
    renderAll("game_start");
    return buildSnapshot();
  }

  function replayGameRound() {
    if (!app.game.round) {
      return startGame({ resetSession: false });
    }
    const round = app.game.round;
    clearAllTimers();
    stopGameStopwatch();
    clearAllAlarmsSilent();
    closeSldPopover();

    if (round.completed && round.awardedScore) {
      app.game.sessionScore = Math.max(0, app.game.sessionScore - round.awardedScore);
      app.game.streak = Math.max(0, app.game.streak - 1);
      round.awardedScore = 0;
    }

    round.startedAtMs = Date.now();
    round.finishedAtMs = 0;
    round.validActions = 0;
    round.errorCount = 0;
    round.errors = [];
    round.hintUsed = false;
    round.hintVisible = false;
    round.completed = false;
    round.result = null;
    app.game.modalOpen = false;

    const keepTransferMode = app.state ? app.state.vsiTransferMode : "transfer";
    app.state = Engine.cloneState(round.initialFaultState);
    app.state.vsiTransferMode = keepTransferMode;
    app.selectedMotorId = null;

    const rl = getRoomLogic();
    if (rl) rl.resetRoomState(app.state);

    addLog("[重来本关] 已重置第 " + round.roundNo + " 关初始故障态: " + round.event.title, false);
    setFeedback("已回到本关初始故障工况并重新计时，请开始处置。", "info");
    startGameStopwatch();
    renderAll("game_replay");
    return buildSnapshot();
  }

  function nextGameRound(opts) {
    const ge = getGameEngine();
    if (!ge) return buildSnapshot();
    const options = opts || {};
    const prevRound = app.game.round;
    if (!prevRound) {
      return startGame(options);
    }

    clearAllTimers();
    stopGameStopwatch();
    clearAllAlarmsSilent();
    closeSldPopover();

    const skipCurrent = Boolean(options.skipCurrent && !prevRound.completed);
    if (skipCurrent) {
      app.game.streak = 0;
    }

    const baseSourceState = prevRound.completed
      ? app.state
      : prevRound.preFaultState || app.savedPlantRecord.state;
    const nextBase = Engine.cloneState(baseSourceState);
    nextBase.vsiTransferMode = app.state ? app.state.vsiTransferMode : "transfer";

    const nextRoundNo = skipCurrent ? prevRound.roundNo : prevRound.roundNo + 1;
    const nextRound = ge.createRound({
      baseState: nextBase,
      roundNo: nextRoundNo,
      eventId: options.eventId || null,
      excludeEventIds: app.game.recentEventIds
    });
    nextRound.awardedScore = 0;
    app.game.round = nextRound;
    app.game.modalOpen = false;
    app.game.recentEventIds.unshift(nextRound.event.id);
    if (app.game.recentEventIds.length > 4) app.game.recentEventIds.length = 4;

    app.state = Engine.cloneState(nextRound.initialFaultState);
    app.selectedMotorId = null;

    const rl = getRoomLogic();
    if (rl) rl.resetRoomState(app.state);

    addLog(
      "[突发事件 第" +
        nextRound.roundNo +
        "关] " +
        nextRound.event.code +
        " " +
        nextRound.event.title,
      false
    );
    setFeedback("新突发事件: " + nextRound.event.title + "。计时开始！", "warn");
    startGameStopwatch();
    renderAll("game_next");
    return buildSnapshot();
  }

  function useGameHint() {
    if (app.mode !== "game" || !app.game.round) {
      return { ok: false, msg: "当前不在突发事件游戏模式。", snapshot: buildSnapshot() };
    }
    const round = app.game.round;
    if (!round.hintUsed) {
      round.hintUsed = true;
      round.hintVisible = true;
      addLog("[应急提示] 已展开第 " + round.roundNo + " 关处置提示 (准确率分 -5)。", false);
      setFeedback("提示: " + round.event.hint, "warn");
    } else {
      round.hintVisible = !round.hintVisible;
    }
    renderAll("game_hint");
    return {
      ok: true,
      hintUsed: true,
      hintVisible: round.hintVisible,
      hint: round.event.hint,
      snapshot: buildSnapshot()
    };
  }

  function exitGameMode() {
    stopGameStopwatch();
    app.game.modalOpen = false;
    return window.ALAppBridge.setSimMode("guided");
  }

  function recordGameActionOutcome(action, ok, msg) {
    if (
      app.mode !== "game" ||
      app.viewMode === "live" ||
      !app.game.round ||
      app.game.round.completed ||
      !action
    ) {
      return;
    }
    if (action.type === "navigateCab" || action.type === "resetPointAlarm") {
      return;
    }
    const round = app.game.round;
    if (!ok) {
      round.errorCount += 1;
      const pid = resolveActionPointId(action);
      round.errors.push({
        time: nowTimeStr(),
        pointId: pid,
        label: getPointLabel(pid),
        msg: String(msg || "五防闭锁拦截")
      });
      return;
    }
    const primaryTypes = [
      "breaker",
      "truck",
      "earth",
      "groundWire",
      "vsiKey",
      "bztLink",
      "source",
      "dcsMotor"
    ];
    if (primaryTypes.indexOf(action.type) >= 0) {
      round.validActions += 1;
    }
  }

  function checkAndSettleGameRound(derived) {
    if (
      app.mode !== "game" ||
      app.viewMode === "live" ||
      !app.game.round ||
      app.game.round.completed
    ) {
      return false;
    }
    const ge = getGameEngine();
    if (!ge) return false;

    const evalRes = ge.evaluateRound(app.game.round, app.state, derived);
    if (!evalRes.isComplete) return false;

    const round = app.game.round;
    round.completed = true;
    round.finishedAtMs = Date.now();
    stopGameStopwatch();
    clearAllAlarmsSilent();

    const scoreRes = ge.computeRoundScore(round, round.finishedAtMs);
    round.result = scoreRes;
    round.awardedScore = scoreRes.totalScore;
    app.game.sessionScore += scoreRes.totalScore;
    app.game.streak += 1;

    const store = getPlantStore();
    if (store && typeof store.recordGameRoundResult === "function") {
      app.game.stats = store.recordGameRoundResult({
        roundNo: round.roundNo,
        code: round.event.code,
        title: round.event.title,
        score: scoreRes.totalScore,
        grade: scoreRes.grade,
        elapsedSec: scoreRes.elapsedSec,
        errorCount: scoreRes.errorCount
      });
    }

    app.game.modalOpen = true;
    closeSldPopover();

    const doneText =
      "第 " +
      round.roundNo +
      " 关处置完成 [" +
      scoreRes.grade +
      "级 · " +
      scoreRes.totalScore +
      "分]: " +
      round.event.title;
    addLog("[应急通关] " + doneText, false);
    setFeedback(doneText, "success");
    emitFeedbackEvent(true, doneText, "success", {
      type: "gameRoundComplete",
      roundNo: round.roundNo,
      score: scoreRes.totalScore,
      grade: scoreRes.grade
    });
    return true;
  }

  /**
   * 实际运行状态 (2D) 视图读取、直接校准与云端 KV 保存逻辑
   */
  function refreshLiveStatusFromStore(silent) {
    const store = getPlantStore();
    if (!store || typeof store.loadSavedState !== "function") {
      ensureSavedPlantRecordInit();
      return Promise.resolve(getLiveStatusObject());
    }
    app.liveSyncBusy = true;
    if (!silent) renderLiveStatusToolbar();
    return store
      .loadSavedState()
      .then(function (res) {
        app.liveSyncBusy = false;
        if (res && res.record) {
          app.savedPlantRecord = res.record;
          app.liveStorageSource = res.source || "local-storage";
        }
        if (!silent) {
          const badgeTxt =
            app.liveStorageSource === "cloudflare-kv"
              ? "已从 Cloudflare KV 同步最新实况。"
              : "已读取本地保存实况状态。";
          setFeedback(badgeTxt, "info");
        }
        if (app.initialized && app.state) {
          renderAll("live_sync");
        }
        return getLiveStatusObject();
      })
      .catch(function () {
        app.liveSyncBusy = false;
        if (app.initialized && app.state) {
          renderAll("live_sync_err");
        }
        return getLiveStatusObject();
      });
  }

  function setLiveEditMode(enabled) {
    ensureSavedPlantRecordInit();
    const next = Boolean(enabled);
    if (next) {
      app.liveEditMode = true;
      app.liveDraftState = Engine.cloneState(app.savedPlantRecord.state);
      app.liveDraftState.vsiRamp = { vsi1: null, vsi2: null };
      const opInput = document.getElementById("live-operator-input");
      if (opInput && !opInput.value) {
        opInput.value =
          app.savedPlantRecord.isDefault || !app.savedPlantRecord.updatedBy
            ? "值班电工"
            : app.savedPlantRecord.updatedBy;
      }
      const noteInput = document.getElementById("live-note-input");
      if (noteInput) {
        noteInput.value = app.savedPlantRecord.isDefault ? "" : app.savedPlantRecord.note || "";
      }
      setFeedback(
        "已进入实况修改模式：点击一次图中任意开关柜或空压机即可直接校准状态，完成后点击「保存状态」。",
        "info"
      );
    } else {
      app.liveEditMode = false;
      app.liveDraftState = null;
      setFeedback("已退出实况修改模式，当前展示已保存的实际运行状态。", "info");
    }
    renderAll("live_edit_toggle");
    return getLiveStatusObject();
  }

  function resetLiveDraftToDefault() {
    ensureSavedPlantRecordInit();
    app.liveEditMode = true;
    app.liveDraftState = Engine.createPresetState("normal");
    const noteInput = document.getElementById("live-note-input");
    if (noteInput) {
      noteInput.value = "三路独立同供 · C01.1与C01.3运行 / C01.2热备";
    }
    setFeedback(
      "已恢复为标准默认实况草稿（C01.1+C01.3运行 / C01.2备用），点击「保存状态」即可持久化保存。",
      "info"
    );
    renderAll("live_reset_default");
    return getLiveStatusObject();
  }

  function saveLiveStatus(meta) {
    ensureSavedPlantRecordInit();
    const store = getPlantStore();
    const opts = meta || {};
    const opInput = document.getElementById("live-operator-input");
    const noteInput = document.getElementById("live-note-input");
    const updatedBy =
      opts.updatedBy !== undefined
        ? opts.updatedBy
        : opInput && opInput.value
        ? opInput.value
        : "值班电工";
    const note =
      opts.note !== undefined ? opts.note : noteInput ? noteInput.value : "";
    const stateToSave = Engine.cloneState(
      app.liveEditMode && app.liveDraftState ? app.liveDraftState : app.savedPlantRecord.state
    );
    stateToSave.vsiRamp = { vsi1: null, vsi2: null };

    if (!store || typeof store.saveSavedState !== "function") {
      app.savedPlantRecord = {
        version: (app.savedPlantRecord.version || 0) + 1,
        updatedAt: new Date().toISOString(),
        updatedBy: String(updatedBy || "值班电工"),
        note: String(note || ""),
        isDefault: false,
        state: stateToSave
      };
      app.liveStorageSource = "local-storage";
      app.liveEditMode = false;
      app.liveDraftState = null;
      renderAll("live_save");
      return Promise.resolve(getLiveStatusObject());
    }

    app.liveSyncBusy = true;
    renderLiveStatusToolbar();

    return store
      .saveSavedState({
        state: stateToSave,
        updatedBy: updatedBy,
        note: note
      })
      .then(function (res) {
        app.liveSyncBusy = false;
        app.savedPlantRecord = res.record;
        app.liveStorageSource = res.source || "local-storage";
        app.liveEditMode = false;
        app.liveDraftState = null;
        const okTxt =
          res.source === "cloudflare-kv"
            ? "实际运行状态已保存并同步至 Cloudflare KV 云端 (v" + res.record.version + ")。"
            : "实际运行状态已保存至本地浏览器存储 (v" + res.record.version + ")。";
        addLog("[实况保存] " + okTxt, false);
        setFeedback(okTxt, "success");
        emitFeedbackEvent(true, okTxt, "success", { type: "liveSave", source: res.source });
        renderAll("live_save");
        return getLiveStatusObject();
      });
  }

  function launchGameFromLiveStatus() {
    const baseState = Engine.cloneState(getLiveDisplayState());
    app.liveEditMode = false;
    app.liveDraftState = null;
    applyViewModeDom("2d");
    return startGame({ baseState: baseState, resetSession: true });
  }

  function getLiveStatusObject() {
    const rec = ensureSavedPlantRecordInit();
    const activeState = getLiveDisplayState();
    return {
      viewMode: app.viewMode,
      editMode: Boolean(app.liveEditMode),
      syncBusy: Boolean(app.liveSyncBusy),
      storageSource: app.liveStorageSource,
      record: rec,
      activeState: activeState,
      derived: Engine.evaluateDerived(activeState)
    };
  }

  /**
   * 实际运行状态校准器：允许直接登记稳态断路器/手车/地刀/临时地线/2选1钥匙/BZTLINK/市电状态，不触发声光蜂鸣
   */
  function applyLiveCalibrationAction(action) {
    if (!app.liveDraftState) {
      app.liveDraftState = Engine.cloneState(getLiveDisplayState());
    }
    const s = app.liveDraftState;
    const c = s.cabinets;

    if (action.type === "source") {
      const sid = action.cabId;
      if (s.sources[sid] === undefined) {
        return { ok: false, noAlarm: true, level: "warn", msg: "未知市电节点: " + sid };
      }
      s.sources[sid] = Boolean(action.target);
      const msg = sid + (s.sources[sid] ? " 已设为正常带电。" : " 已设为市电失压。");
      setFeedback("[实况校准] " + msg, "info");
      renderAll("live_calibrate");
      return { ok: true, level: "info", msg: msg, snapshot: buildSnapshot() };
    }

    if (action.type === "bztLink") {
      s.bztLink = Boolean(action.target);
      const msg = "BZTLINK 压板已设为" + (s.bztLink ? "投用。" : "退出。");
      setFeedback("[实况校准] " + msg, "info");
      renderAll("live_calibrate");
      return { ok: true, level: "info", msg: msg, snapshot: buildSnapshot() };
    }

    if (action.type === "vsiKey") {
      if (action.op === "set_G04" || action.op === "unlock_G04") {
        if (c.G12.truck === "work") {
          c.G12.breaker = "open";
          c.G12.truck = "test";
        }
        s.vsi1KeyHolder = "G04";
      } else if (action.op === "set_G12" || action.op === "unlock_G12") {
        if (c.G04.truck === "work") {
          c.G04.breaker = "open";
          c.G04.truck = "test";
        }
        s.vsi1KeyHolder = "G12";
      } else if (action.op === "take_G04" || action.op === "take_G12" || action.op === "set_FREE") {
        c.G04.breaker = "open";
        c.G04.truck = "test";
        c.G12.breaker = "open";
        c.G12.truck = "test";
        s.vsi1KeyHolder = "FREE";
      }
      const msg =
        "2选1 措施锁钥匙位置已设为: " +
        (s.vsi1KeyHolder === "FREE" ? "已取出 (两柜均试验位锁闭)" : s.vsi1KeyHolder);
      setFeedback("[实况校准] " + msg, "info");
      renderAll("live_calibrate");
      return { ok: true, level: "info", msg: msg, snapshot: buildSnapshot() };
    }

    if (action.type === "dcsMotor" && action.motorId) {
      const mMeta = Topology.MOTOR_CATALOG && Topology.MOTOR_CATALOG[action.motorId];
      if (!mMeta) {
        return { ok: false, noAlarm: true, level: "warn", msg: "未知空压机: " + action.motorId };
      }
      const dolCab = c[mMeta.dolCab];
      if (action.op === "start") {
        if (dolCab.earth === "closed") dolCab.earth = "open";
        dolCab.truck = "work";
        dolCab.breaker = "closed";
        const msg = mMeta.code + " 已设为工频运行 (" + mMeta.dolCab + " 工作位合闸)。";
        setFeedback("[实况校准] " + msg, "info");
        renderAll("live_calibrate");
        return { ok: true, level: "info", msg: msg, snapshot: buildSnapshot() };
      }
      dolCab.breaker = "open";
      const stopMsg = mMeta.code + " 已设为停机备用 (" + mMeta.dolCab + " 分闸)。";
      setFeedback("[实况校准] " + stopMsg, "info");
      renderAll("live_calibrate");
      return { ok: true, level: "info", msg: stopMsg, snapshot: buildSnapshot() };
    }

    const cabId = action.cabId;
    const meta = Topology.CABINET_CATALOG[cabId];
    const cab = c[cabId];
    if (!meta || !cab) {
      return { ok: false, noAlarm: true, level: "warn", msg: "未找到开关柜: " + cabId };
    }
    if (meta.decommissioned) {
      const decMsg = "G20 (AH20) 已拆除退运，固定锁定在试验位分闸状态。";
      setFeedback(decMsg, "warn");
      renderAll("live_calibrate");
      return { ok: false, noAlarm: true, level: "warn", msg: decMsg, snapshot: buildSnapshot() };
    }

    if (action.type === "breaker") {
      const wantClosed = action.target === "closed";
      if (!wantClosed) {
        cab.breaker = "open";
      } else {
        if (cab.earth === "closed" || cab.groundWire) {
          const gMsg =
            "校准提示: " + meta.code + " 当前处于接地状态，请先分开接地刀/拆除接地线后再设为合闸。";
          setFeedback(gMsg, "warn");
          renderAll("live_calibrate");
          return { ok: false, noAlarm: true, level: "warn", msg: gMsg, snapshot: buildSnapshot() };
        }
        if ((cabId === "G04" || cabId === "G12") && (c.G04.earth === "closed" || c.G12.earth === "closed")) {
          const ceMsg = "校准提示: G04/G12 共回路存在合位接地刀，请先将双侧接地刀设为分位。";
          setFeedback(ceMsg, "warn");
          renderAll("live_calibrate");
          return { ok: false, noAlarm: true, level: "warn", msg: ceMsg, snapshot: buildSnapshot() };
        }
        const testNext = Engine.cloneState(s);
        testNext.cabinets[cabId].truck = "work";
        testNext.cabinets[cabId].breaker = "closed";
        if (cabId === "G04") {
          testNext.cabinets.G12.breaker = "open";
          testNext.cabinets.G12.truck = "test";
          testNext.vsi1KeyHolder = "G04";
        } else if (cabId === "G12") {
          testNext.cabinets.G04.breaker = "open";
          testNext.cabinets.G04.truck = "test";
          testNext.vsi1KeyHolder = "G12";
        }
        const net = Engine.solveNetworkGraph(testNext);
        if (net.has10kVLoop || net.hasThreeBusOverload || net.hasLvLoop) {
          const loopMsg = net.hasThreeBusOverload
            ? "校准提示: 单路 10kV 进线不可同时带全厂三段母线，请先分断另一侧进线或母联。"
            : "校准提示: 将 " + meta.code + " 设为合闸会造成双电源并列合环，请先将待退出进线或母联设为分闸。";
          setFeedback(loopMsg, "warn");
          renderAll("live_calibrate");
          return { ok: false, noAlarm: true, level: "warn", msg: loopMsg, snapshot: buildSnapshot() };
        }
        if (cabId === "G04" || cabId === "G12") {
          const other = cabId === "G04" ? "G12" : "G04";
          c[other].breaker = "open";
          c[other].truck = "test";
          s.vsi1KeyHolder = cabId;
        }
        cab.truck = "work";
        cab.breaker = "closed";
      }
      const bMsg = meta.code + " 断路器已设为" + (cab.breaker === "closed" ? "合闸位 (工作位)。" : "分闸位。");
      setFeedback("[实况校准] " + bMsg, "info");
      renderAll("live_calibrate");
      return { ok: true, level: "info", msg: bMsg, snapshot: buildSnapshot() };
    }

    if (action.type === "truck") {
      const wantWork = action.target === "work";
      if (!wantWork) {
        cab.breaker = "open";
        cab.truck = "test";
      } else {
        if (cab.earth === "closed" || cab.groundWire) {
          const tMsg =
            "校准提示: " + meta.code + " 当前处于接地状态，请先分开接地刀/拆除接地线后再设为工作位。";
          setFeedback(tMsg, "warn");
          renderAll("live_calibrate");
          return { ok: false, noAlarm: true, level: "warn", msg: tMsg, snapshot: buildSnapshot() };
        }
        if (cabId === "G04" || cabId === "G12") {
          const other = cabId === "G04" ? "G12" : "G04";
          if (c.G04.earth === "closed" || c.G12.earth === "closed") {
            const eMsg = "校准提示: G04/G12 存在合位接地刀，请先将双侧接地刀设为分位。";
            setFeedback(eMsg, "warn");
            renderAll("live_calibrate");
            return { ok: false, noAlarm: true, level: "warn", msg: eMsg, snapshot: buildSnapshot() };
          }
          c[other].breaker = "open";
          c[other].truck = "test";
          s.vsi1KeyHolder = cabId;
        }
        cab.truck = "work";
      }
      const trkMsg = meta.code + " 手车已设为" + (cab.truck === "work" ? "工作位。" : "试验位 (分闸)。");
      setFeedback("[实况校准] " + trkMsg, "info");
      renderAll("live_calibrate");
      return { ok: true, level: "info", msg: trkMsg, snapshot: buildSnapshot() };
    }

    if (action.type === "earth") {
      const wantClosed = action.target === "closed";
      if (wantClosed) {
        cab.breaker = "open";
        cab.truck = "test";
        if (cabId === "G04" || cabId === "G12") {
          const other = cabId === "G04" ? "G12" : "G04";
          c[other].breaker = "open";
          c[other].truck = "test";
        }
      }
      cab.earth = wantClosed ? "closed" : "open";
      const eTxt = meta.code + " 接地刀已设为" + (wantClosed ? "合位 (试验位已接地)。" : "分位。");
      setFeedback("[实况校准] " + eTxt, "info");
      renderAll("live_calibrate");
      return { ok: true, level: "info", msg: eTxt, snapshot: buildSnapshot() };
    }

    if (action.type === "groundWire") {
      const wantAttach = Boolean(action.target);
      if (wantAttach) {
        cab.breaker = "open";
        cab.truck = "test";
      }
      cab.groundWire = wantAttach;
      const gwTxt = meta.code + (wantAttach ? " 已设为挂设临时接地线。" : " 已设为未挂临时接地线。");
      setFeedback("[实况校准] " + gwTxt, "info");
      renderAll("live_calibrate");
      return { ok: true, level: "info", msg: gwTxt, snapshot: buildSnapshot() };
    }

    return { ok: false, noAlarm: true, level: "warn", msg: "实况视图不支持该动作: " + action.type };
  }

  /**
   * 启动 VSI 变频软起升速至 50Hz 并同期切换工频动画
   */
  function startVsiRampSequence(task) {
    const freqSteps = [22, 36, 46, 50];
    let idx = 0;

    const timerId = setInterval(function () {
      const ramp = app.state.vsiRamp[task.unit];
      if (!ramp) {
        clearInterval(timerId);
        return;
      }
      ramp.freq = freqSteps[idx];
      idx++;

      if (idx >= freqSteps.length) {
        clearInterval(timerId);
        const motorLabel = task.targetMotor.replace("_", ".");
        const dolCabObj = app.state.cabinets[task.dolCab];

        if (
          app.state.vsiTransferMode === "transfer" &&
          dolCabObj.truck === "work" &&
          dolCabObj.earth === "open"
        ) {
          const finishTimer = setTimeout(function () {
            dolCabObj.breaker = "closed";
            app.state.cabinets[task.outCab].breaker = "open";
            app.state.cabinets[task.inCab].breaker = "open";
            app.state.vsiRamp[task.unit] = null;

            if (app.mode === "guided") {
              const derivedAfter = Engine.evaluateDerived(app.state);
              const nextStepIdx = getCurrentStepIndex(derivedAfter);
              const sc = getActiveScenario();
              if (nextStepIdx >= 0 && nextStepIdx < sc.steps.length && sc.steps[nextStepIdx].cabId) {
                syncGuidedTargetSelection(sc.steps[nextStepIdx].cabId);
              }
            }

            const msg =
              "50Hz 同期并网完成: " +
              motorLabel +
              " 已平顺切入工频柜 " +
              task.dolCab +
              " 运行，变频进线 " +
              task.inCab +
              " 与出线 " +
              task.outCab +
              " 自动分闸退回热备。";
            addLog(msg, false);
            setFeedback(msg, "success");
            emitFeedbackEvent(true, msg, "success", { type: "vsiTransferDone", cabId: task.dolCab });
            renderAll("vsi_ramp");
          }, 360);
          app.timers.push(finishTimer);
        } else {
          app.state.vsiRamp[task.unit] = null;
          const msg =
            motorLabel +
            " 已升速至 50.0Hz，当前保持由变频器经 " +
            task.inCab +
            " → " +
            task.outCab +
            " 持续带载运行。";
          addLog(msg, false);
          setFeedback(msg, "success");
          emitFeedbackEvent(true, msg, "success", { type: "vsiContinuousDone", cabId: task.inCab });
        }
      }
      renderAll("vsi_ramp");
    }, 340);

    app.timers.push(timerId);
  }

  /**
   * 启动 BZT 备自投串联快切动作序列 (先分失压进线 -> 后合母联)
   */
  function startBztAutoSequence(plan) {
    const t1 = setTimeout(function () {
      app.state.cabinets[plan.tripCab].breaker = "open";
      addLog("备自投动作 (1/2): 自动跳开失压进线柜 " + plan.tripCab + "。", false);
      const midMsg = "备自投串联快切中: 已分断失压进线 " + plan.tripCab + "，准备合上母联 " + plan.closeTie + "...";
      setFeedback(midMsg, "warn");
      emitFeedbackEvent(true, midMsg, "warn", { type: "bztTrip", cabId: plan.tripCab });
      renderAll("bzt");

      const t2 = setTimeout(function () {
        const res = Engine.executeAction(app.state, {
          type: "breaker",
          cabId: plan.closeTie,
          target: "closed"
        });
        if (res.ok) {
          if (app.mode === "guided") {
            const derivedAfter = Engine.evaluateDerived(app.state);
            const nextStepIdx = getCurrentStepIndex(derivedAfter);
            const sc = getActiveScenario();
            if (nextStepIdx >= 0 && nextStepIdx < sc.steps.length && sc.steps[nextStepIdx].cabId) {
              app.selectedCabId = sc.steps[nextStepIdx].cabId;
            }
          }
          const doneMsg =
            "备自投动作完成 (2/2): 母联 " +
            plan.closeTie +
            " 自动合闸！失压母线段及下游 0.4kV 变压器已由相邻母线恢复供电。";
          addLog(doneMsg, false);
          setFeedback(doneMsg, "success");
          emitFeedbackEvent(true, doneMsg, "success", { type: "bztClose", cabId: plan.closeTie });
        } else {
          addLog("备自投闭锁终止: " + res.msg, true);
          setFeedback(res.msg, "error");
          emitFeedbackEvent(false, res.msg, "error", { type: "bztBlocked", cabId: plan.closeTie });
        }
        renderAll("bzt");
      }, 520);
      app.timers.push(t2);
    }, 480);
    app.timers.push(t1);
  }

  /**
   * 统一分发执行操作指令（覆盖 2D 一次图、右侧面板与 3D 第一视角所有电气及柜门操作）
   */
  function dispatchActionWithResult(action) {
    if (!action || !app.state) {
      return { ok: false, msg: "无效操作指令。", level: "error", snapshot: buildSnapshot() };
    }

    if (action.type === "resetPointAlarm") {
      return resetPointAlarm(action.pointId);
    }

    const rl = getRoomLogic();

    // 跨柜取匙导航跳转辅助动作
    if (action.type === "navigateCab" && action.cabId) {
      app.selectedCabId = action.cabId;
      if (app.popover.open) {
        app.popover.cabId = action.cabId;
      }
      const navMsg =
        "已定位至 " +
        action.cabId +
        " 柜：请先确认开关在分位、手车摇至试验位后施锁取出 2选1 钥匙。";
      setFeedback(navMsg, "warn");
      emitFeedbackEvent(true, navMsg, "warn", action);
      renderAll("select");
      return { ok: true, msg: navMsg, level: "warn", snapshot: buildSnapshot() };
    }

    // 实际运行状态 (2D) 视图：完全隔离仿真态，只读保护或直接稳态校准
    if (app.viewMode === "live") {
      if (!app.liveEditMode) {
        const roMsg =
          "当前为「实际运行状态」只读视图，点击上方「修改状态」即可直接校准并保存现场真实工况。";
        setFeedback(roMsg, "warn");
        renderAll("live_readonly");
        return { ok: false, noAlarm: true, msg: roMsg, level: "warn", snapshot: buildSnapshot() };
      }
      return applyLiveCalibrationAction(action);
    }

    // 物理空间操作（前柜门开闭五防校验、PPE 个人防护核验、高压室观察照明灯、机械紧急分闸空按）
    if (
      action.type === "door" ||
      action.type === "toggleDoor" ||
      action.type === "ppe" ||
      action.type === "mvLight" ||
      action.type === "mechTripNoop"
    ) {
      if (!rl) {
        const noRlMsg = "3D 空间逻辑模块未加载。";
        triggerPointAlarm(resolveActionPointId(action), noRlMsg);
        renderAll("door");
        return { ok: false, msg: noRlMsg, level: "error", snapshot: buildSnapshot() };
      }
      const derivedNow = Engine.evaluateDerived(app.state);
      const physRes = rl.executePhysicalAction(app.state, derivedNow, action);
      if (!physRes.ok) {
        recordGameActionOutcome(action, false, physRes.msg);
        addLog("[闭锁拦截] " + physRes.msg, true);
        triggerPointAlarm(resolveActionPointId(action), physRes.msg);
        setFeedback(physRes.msg, "error");
        emitFeedbackEvent(false, physRes.msg, "error", action);
        renderAll("door");
        return { ok: false, msg: physRes.msg, level: "error", snapshot: buildSnapshot() };
      }
      addLog(physRes.msg, false);
      setFeedback(physRes.msg, physRes.level || "success");
      emitFeedbackEvent(true, physRes.msg, physRes.level || "success", action);
      const syncReason =
        action.type === "ppe"
          ? "ppe"
          : action.type === "mvLight"
          ? "mv_light"
          : "door";
      renderAll(syncReason);
      return {
        ok: true,
        msg: physRes.msg,
        level: physRes.level || "success",
        snapshot: buildSnapshot()
      };
    }

    // 核心一次电气、五防联锁与中控室 DCS 远程动作
    const res = Engine.executeAction(app.state, action);
    if (!res.ok) {
      recordGameActionOutcome(action, false, res.msg);
      addLog("[闭锁拦截] " + res.msg, true);
      triggerPointAlarm(resolveActionPointId(action), res.msg);
      setFeedback(res.msg, "error");
      emitFeedbackEvent(false, res.msg, "error", action);
      renderAll("action");
      return { ok: false, msg: res.msg, level: "error", snapshot: buildSnapshot() };
    }

    recordGameActionOutcome(action, true, res.msg);

    if (action.type === "dcsMotor" && action.motorId) {
      app.selectedMotorId = action.motorId;
      if (Topology.MOTOR_CATALOG && Topology.MOTOR_CATALOG[action.motorId]) {
        app.selectedCabId = Topology.MOTOR_CATALOG[action.motorId].dolCab;
      }
    }

    if (rl) {
      rl.syncAfterElectricalAction(action, app.state, res);
    }

    addLog(res.msg, false);
    setFeedback(res.msg, "success");
    emitFeedbackEvent(true, res.msg, "success", action);

    if (res.vsiStartTask) {
      startVsiRampSequence(res.vsiStartTask);
    }

    if (res.triggerBztCheck) {
      const plan = Engine.evaluateBztPlan(app.state, res.triggerBztCheck);
      if (plan) {
        startBztAutoSequence(plan);
      }
    }

    // 若处于引导模式，自动选中下一步的目标柜体或目标压缩机（若当前正在一次图浮窗内连续操作，则保持浮窗锚点）
    if (app.mode === "guided" && !app.popover.open) {
      const derivedAfter = Engine.evaluateDerived(app.state);
      const nextStepIdx = getCurrentStepIndex(derivedAfter);
      const sc = getActiveScenario();
      if (nextStepIdx >= 0 && nextStepIdx < sc.steps.length && sc.steps[nextStepIdx].cabId) {
        syncGuidedTargetSelection(sc.steps[nextStepIdx].cabId);
      }
    }

    renderAll("action");
    return { ok: true, msg: res.msg, level: "success", snapshot: buildSnapshot() };
  }

  function dispatchUserAction(action) {
    return dispatchActionWithResult(action).ok;
  }

  /**
   * 执行或核对确认当前引导操作票步骤（2D 侧栏与 3D 导航条共用）
   */
  function executeActiveGuidedStep() {
    const derived = Engine.evaluateDerived(app.state);
    const curIdx = getCurrentStepIndex(derived);
    const sc = getActiveScenario();
    if (curIdx < 0 || curIdx >= sc.steps.length) {
      return {
        ok: false,
        msg: "本张操作票已全部演练完成。",
        level: "info",
        snapshot: buildSnapshot(derived)
      };
    }

    const step = sc.steps[curIdx];
    if (step.kind === "check") {
      if (!step.check(app.state, derived)) {
        const failMsg =
          "第 " +
          (curIdx + 1) +
          " 步 [" +
          step.cabId +
          "] 现场条件暂未满足，请先核对对应设备状态。";
        setFeedback(failMsg, "warn");
        emitFeedbackEvent(false, failMsg, "warn", {
          type: "guidedCheckHint",
          cabId: step.cabId,
          noAlarm: true
        });
        renderAll("guided_check_hint");
        return {
          ok: false,
          noAlarm: true,
          msg: failMsg,
          level: "warn",
          snapshot: buildSnapshot(derived)
        };
      }
      app.confirmedChecks[curIdx] = true;
      const okMsg = "核对确认完成: " + step.text;
      addLog("已核对确认: " + step.text, false);
      setFeedback(okMsg, "success");
      emitFeedbackEvent(true, okMsg, "success", { type: "guidedCheck", cabId: step.cabId });

      const nextIdx = getCurrentStepIndex(Engine.evaluateDerived(app.state));
      if (nextIdx < sc.steps.length && sc.steps[nextIdx].cabId) {
        syncGuidedTargetSelection(sc.steps[nextIdx].cabId);
      }
      renderAll("guided_check");
      return { ok: true, msg: okMsg, level: "success", snapshot: buildSnapshot() };
    } else if (step.action) {
      return dispatchActionWithResult(step.action);
    }

    return { ok: false, msg: "当前步骤无可执行指令。", level: "warn", snapshot: buildSnapshot(derived) };
  }

  /**
   * 手持倒闸操作票逐项现场核对与人工打勾接口 (ALAppBridge.toggleTicketStep)
   * - 已打勾步骤防误双击抹除
   * - 未完成对应操作、跳项顺序未到或现场核对条件暂未满足时，仅给出琥珀色轻提示并拒绝打勾（不触发声光报警）
   * - check 步骤条件满足时置 confirmedChecks + 打勾 + 推进游标
   * - action 步骤确认现场设备动作已执行到位后打勾复核
   */
  function toggleTicketStep(stepIdx) {
    if (!app.state) {
      return {
        ok: false,
        ticked: false,
        alreadyTicked: false,
        msg: "系统状态尚未初始化。",
        level: "error",
        snapshot: null
      };
    }

    const sc = getActiveScenario();
    const idx = Number(stepIdx);
    if (!sc || !Number.isInteger(idx) || idx < 0 || idx >= sc.steps.length) {
      const badMsg = "无效的操作票步骤序号: " + stepIdx;
      return {
        ok: false,
        ticked: false,
        alreadyTicked: false,
        msg: badMsg,
        level: "error",
        snapshot: buildSnapshot()
      };
    }

    const existingTick = app.manualTicketTicks[idx];
    if (existingTick) {
      const alreadyMsg =
        "第 " + (idx + 1) + " 步已完成打勾复核（" + existingTick.time + "）。";
      return {
        ok: true,
        ticked: true,
        alreadyTicked: true,
        msg: alreadyMsg,
        level: "info",
        snapshot: buildSnapshot()
      };
    }

    const st = sc.steps[idx];
    const derived = Engine.evaluateDerived(app.state);

    // 自由沙盒模式：按当前设备真实状态核对打勾，未满足仅作轻提示不打勾（不触发声光报警）
    if (app.mode !== "guided") {
      const sbOk = Boolean(st.check(app.state, derived));
      if (!sbOk) {
        if (st.cabId) syncGuidedTargetSelection(st.cabId);
        const sbFailMsg =
          st.kind === "check"
            ? "第 " +
              (idx + 1) +
              " 步 [" +
              st.cabId +
              "] 现场条件暂未满足，无法打勾。请核对设备状态后再打勾。"
            : "第 " +
              (idx + 1) +
              " 步 [" +
              st.cabId +
              "] 尚未完成，无法打勾。请先完成对应操作后再打勾。";
        setFeedback(sbFailMsg, "warn");
        emitFeedbackEvent(false, sbFailMsg, "warn", {
          type: "ticketTickHint",
          stepIdx: idx,
          cabId: st.cabId,
          noAlarm: true
        });
        renderAll("ticket_hint");
        return {
          ok: false,
          noAlarm: true,
          ticked: false,
          alreadyTicked: false,
          msg: sbFailMsg,
          level: "warn",
          snapshot: buildSnapshot()
        };
      }

      const sbTime = nowTimeStr();
      app.manualTicketTicks[idx] = { time: sbTime };
      playTicketTickSound();
      const sbOkMsg =
        "第 " +
        (idx + 1) +
        "/" +
        sc.steps.length +
        " 步 [" +
        st.cabId +
        "] 核对无误，已完成操作票打勾复核。";
      addLog("[操作票打勾] " + sbOkMsg, false);
      setFeedback(sbOkMsg, "success");
      emitFeedbackEvent(true, sbOkMsg, "success", {
        type: "ticketTick",
        stepIdx: idx,
        cabId: st.cabId
      });
      renderAll("ticket_tick");
      return {
        ok: true,
        ticked: true,
        alreadyTicked: false,
        msg: sbOkMsg,
        level: "success",
        snapshot: buildSnapshot()
      };
    }

    // 引导操作票模式：顺序核对与动作到位复核（未满足仅轻提示不打勾，不触发声光报警）
    const curIdx = getCurrentStepIndex(derived);

    if (idx > curIdx) {
      const curStep = sc.steps[curIdx];
      if (curStep && curStep.cabId) {
        syncGuidedTargetSelection(curStep.cabId);
      }
      const skipMsg =
        "请按操作票顺序执行：请先完成第 " +
        (curIdx + 1) +
        " 步" +
        (curStep && curStep.cabId ? " [" + curStep.cabId + "]" : "") +
        " 后再对第 " +
        (idx + 1) +
        " 步打勾。";
      setFeedback(skipMsg, "warn");
      emitFeedbackEvent(false, skipMsg, "warn", {
        type: "ticketTickHint",
        stepIdx: idx,
        cabId: st.cabId,
        noAlarm: true
      });
      renderAll("ticket_hint");
      return {
        ok: false,
        noAlarm: true,
        ticked: false,
        alreadyTicked: false,
        msg: skipMsg,
        level: "warn",
        snapshot: buildSnapshot()
      };
    }

    if (st.kind === "check") {
      const alreadyVerified = idx < curIdx || Boolean(app.confirmedChecks[idx]);
      const checkPassed = alreadyVerified || Boolean(st.check(app.state, derived));
      if (!checkPassed) {
        if (st.cabId) syncGuidedTargetSelection(st.cabId);
        const chkFailMsg =
          "第 " +
          (idx + 1) +
          " 步 [" +
          st.cabId +
          "] 现场条件暂未满足，无法打勾。请先核对对应设备状态。";
        setFeedback(chkFailMsg, "warn");
        emitFeedbackEvent(false, chkFailMsg, "warn", {
          type: "ticketTickHint",
          stepIdx: idx,
          cabId: st.cabId,
          noAlarm: true
        });
        renderAll("ticket_hint");
        return {
          ok: false,
          noAlarm: true,
          ticked: false,
          alreadyTicked: false,
          msg: chkFailMsg,
          level: "warn",
          snapshot: buildSnapshot()
        };
      }

      app.confirmedChecks[idx] = true;
      const chkTime = nowTimeStr();
      app.manualTicketTicks[idx] = { time: chkTime };
      playTicketTickSound();

      const nextDerived = Engine.evaluateDerived(app.state);
      const nextIdx = getCurrentStepIndex(nextDerived);
      if (!app.popover.open && nextIdx >= 0 && nextIdx < sc.steps.length && sc.steps[nextIdx].cabId) {
        syncGuidedTargetSelection(sc.steps[nextIdx].cabId);
      }

      const chkOkMsg =
        "第 " +
        (idx + 1) +
        "/" +
        sc.steps.length +
        " 步 [" +
        st.cabId +
        "] 现场核对无误，已在操作票打勾确认。";
      addLog("[操作票打勾] " + chkOkMsg, false);
      setFeedback(chkOkMsg, "success");
      emitFeedbackEvent(true, chkOkMsg, "success", {
        type: "ticketTick",
        stepIdx: idx,
        cabId: st.cabId
      });
      renderAll("ticket_tick");
      return {
        ok: true,
        ticked: true,
        alreadyTicked: false,
        msg: chkOkMsg,
        level: "success",
        snapshot: buildSnapshot()
      };
    }

    // kind === "action"：必须先在配电间或中控完成实际操作到位，后打勾复核
    const actionCompleted = idx < curIdx || Boolean(st.check(app.state, derived));
    if (!actionCompleted) {
      if (st.cabId) syncGuidedTargetSelection(st.cabId);
      const actFailMsg =
        "第 " +
        (idx + 1) +
        " 步 [" +
        st.cabId +
        "] 尚未完成，无法打勾。请先完成对应操作后再打勾。";
      setFeedback(actFailMsg, "warn");
      emitFeedbackEvent(false, actFailMsg, "warn", {
        type: "ticketTickHint",
        stepIdx: idx,
        cabId: st.cabId,
        noAlarm: true
      });
      renderAll("ticket_hint");
      return {
        ok: false,
        noAlarm: true,
        ticked: false,
        alreadyTicked: false,
        msg: actFailMsg,
        level: "warn",
        snapshot: buildSnapshot()
      };
    }

    const actTime = nowTimeStr();
    app.manualTicketTicks[idx] = { time: actTime };
    playTicketTickSound();

    const afterActDerived = Engine.evaluateDerived(app.state);
    const nextAfterActIdx = getCurrentStepIndex(afterActDerived);
    if (
      !app.popover.open &&
      nextAfterActIdx >= 0 &&
      nextAfterActIdx < sc.steps.length &&
      sc.steps[nextAfterActIdx].cabId
    ) {
      syncGuidedTargetSelection(sc.steps[nextAfterActIdx].cabId);
    }

    const actOkMsg =
      "第 " +
      (idx + 1) +
      "/" +
      sc.steps.length +
      " 步 [" +
      st.cabId +
      "] 动作到位复核通过，已在操作票打勾确认。";
    addLog("[操作票打勾] " + actOkMsg, false);
    setFeedback(actOkMsg, "success");
    emitFeedbackEvent(true, actOkMsg, "success", {
      type: "ticketTick",
      stepIdx: idx,
      cabId: st.cabId
    });
    renderAll("ticket_tick");
    return {
      ok: true,
      ticked: true,
      alreadyTicked: false,
      msg: actOkMsg,
      level: "success",
      snapshot: buildSnapshot()
    };
  }

  function getScenarioSummaryList() {
    return Scenarios.map(function (sc, idx) {
      return {
        index: idx,
        id: sc.id,
        ticketNo: formatTicketNo(idx),
        group: sc.group,
        title: sc.title
      };
    });
  }

  /**
   * 渲染底部状态摘要条
   */
  function renderStatusStrip(derived, stateOverride) {
    const el10kV = document.getElementById("stat-10kv-mode");
    const elBzt = document.getElementById("stat-bzt");
    const elVsi1 = document.getElementById("stat-vsi1");
    const elComp = document.getElementById("stat-compressors");
    const elTcn = document.getElementById("stat-tcn");
    const s = stateOverride || getDisplayState();
    if (!el10kV || !elBzt || !elVsi1 || !elComp || !elTcn || !s) return;

    el10kV.textContent = derived.mode10kV;
    el10kV.className = "status-value " + (derived.bus1.live && derived.bus2.live && derived.bus3.live ? "is-live" : "is-warn");

    const tieHotStandby =
      s.bztLink &&
      s.cabinets.G07.truck === "work" &&
      s.cabinets.G10.truck === "work";
    if (derived.tie12Conducting || derived.tie23Conducting) {
      elBzt.textContent = derived.tie12Conducting ? "G10 母联合闸供电中" : "G16 母联合闸供电中";
      elBzt.className = "status-value is-live";
    } else if (tieHotStandby) {
      elBzt.textContent = "热备 · BZT已投用";
      elBzt.className = "status-value is-safe";
    } else {
      elBzt.textContent = s.bztLink ? "母联未就绪" : "BZTLINK压板已退出";
      elBzt.className = "status-value is-warn";
    }

    elVsi1.textContent = derived.vsi1StatusText;
    elVsi1.className = "status-value " + (derived.vsi1InputLive ? "is-vsi" : "");

    elComp.textContent = derived.compressorSummary;
    elComp.className =
      "status-value " +
      (derived.airRunningCount === 2
        ? "is-safe"
        : derived.airRunningCount === 3
        ? "is-vsi"
        : "is-warn");

    elTcn.textContent = derived.tcnStatus.shortText;
    elTcn.className =
      "status-value " +
      (derived.tcnStatus.level === "normal"
        ? "is-safe"
        : derived.tcnStatus.level === "reduced"
        ? "is-vsi"
        : "is-warn");
  }

  /**
   * 渲染引导操作票面板
   */
  function renderGuidedPanel(derived) {
    const panel = document.getElementById("guided-panel");
    const sandboxWrap = document.getElementById("sandbox-preset-wrap");
    if (sandboxWrap) {
      sandboxWrap.hidden = app.mode !== "sandbox" || app.viewMode === "live";
    }
    if (!panel) return;

    if (app.mode !== "guided" || app.viewMode === "live") {
      panel.hidden = true;
      return;
    }
    panel.hidden = false;

    const sc = getActiveScenario();
    const descEl = document.getElementById("scenario-desc");
    if (descEl) descEl.textContent = sc.desc;

    const listEl = document.getElementById("step-checklist");
    if (!listEl) return;
    listEl.innerHTML = "";
    const curIdx = getCurrentStepIndex(derived);

    sc.steps.forEach(function (st, i) {
      const li = document.createElement("li");
      const isDone = i < curIdx;
      const isActive = i === curIdx;
      const tickInfo = app.manualTicketTicks[i] || null;
      li.className =
        "step-item" +
        (isDone ? " is-done" : "") +
        (isActive ? " is-active" : "") +
        (tickInfo ? " is-ticked" : "");

      const numSpan = document.createElement("span");
      numSpan.className = "step-num";
      numSpan.textContent = isDone ? "✓" : i + 1 + ".";

      const txtSpan = document.createElement("span");
      txtSpan.textContent =
        "[" +
        st.cabId +
        "] " +
        st.text +
        (tickInfo ? " [已打勾 " + tickInfo.time + "]" : "");

      li.appendChild(numSpan);
      li.appendChild(txtSpan);
      li.addEventListener("click", function () {
        if (st.cabId) {
          selectCabinet(st.cabId, { source: "checklist" });
        }
        returnFocusTo3dCanvasIfActive(li);
      });
      listEl.appendChild(li);
    });

    const execBtn = document.getElementById("exec-step-btn");
    if (!execBtn) return;
    if (curIdx >= sc.steps.length) {
      execBtn.disabled = true;
      execBtn.textContent = "本张操作票已全部演练完成";
    } else {
      execBtn.disabled = false;
      const activeStep = sc.steps[curIdx];
      execBtn.textContent =
        activeStep.kind === "check"
          ? "核对无误，确认第 " + (curIdx + 1) + " 步"
          : "执行第 " + (curIdx + 1) + " 步: 操作 " + activeStep.cabId;
    }
  }

  /**
   * 渲染选中柜体就地控制面板
   */
  function renderCabinetInspector() {
    const id = app.selectedCabId;
    const meta = Topology.CABINET_CATALOG[id];
    const dispState = getDisplayState();
    if (!meta || !dispState) return;
    const isLiveView = app.viewMode === "live";
    const isLiveReadonly = isLiveView && !app.liveEditMode;
    const isLiveEdit = isLiveView && app.liveEditMode;

    const titleEl = document.getElementById("cab-title");
    const metaEl = document.getElementById("cab-meta");
    const controlsEl = document.getElementById("cab-controls");
    const descEl = document.getElementById("cab-desc");
    if (!titleEl || !metaEl || !controlsEl || !descEl) return;

    titleEl.textContent = meta.code + " · " + meta.name;
    if (meta.kind === "source") {
      metaEl.textContent = "位置: " + meta.section + " | 规格: " + meta.spec;
    } else {
      metaEl.textContent =
        "图纸号: " + meta.drawingCode + " | 开关: " + meta.switchModel;
    }
    descEl.textContent = meta.desc;

    const pointAlarmEl = document.getElementById("cab-point-alarm");
    const pointAlarmMsgEl = document.getElementById("cab-point-alarm-msg");
    const pointAlarmBtn = document.getElementById("cab-point-alarm-reset-btn");
    const cabAlarm = isLiveView ? null : getInspectorAlarmForCabinet(id);
    if (pointAlarmEl) {
      if (cabAlarm) {
        pointAlarmEl.hidden = false;
        if (pointAlarmMsgEl) {
          pointAlarmMsgEl.textContent =
            "[" + cabAlarm.label + " 报警] " + cabAlarm.message;
        }
        if (pointAlarmBtn) {
          pointAlarmBtn.textContent = "复位 " + cabAlarm.label + " 报警";
          pointAlarmBtn.onclick = function (e) {
            e.preventDefault();
            resetPointAlarm(cabAlarm.pointId);
            returnFocusTo3dCanvasIfActive(pointAlarmBtn);
          };
        }
      } else {
        pointAlarmEl.hidden = true;
        if (pointAlarmMsgEl) pointAlarmMsgEl.textContent = "";
      }
    }

    controlsEl.innerHTML = "";

    function addControlRow(label, valText, valClass, btnText, onClick, disabled) {
      const row = document.createElement("div");
      row.className = "state-control-row";

      const left = document.createElement("div");
      const lbl = document.createElement("span");
      lbl.className = "state-row-label";
      lbl.textContent = label + ":";
      const val = document.createElement("span");
      val.className = "state-row-val " + (valClass || "");
      val.textContent = valText;
      left.appendChild(lbl);
      left.appendChild(val);

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "action-toggle-btn";
      btn.textContent = btnText;
      btn.disabled = Boolean(disabled || isLiveReadonly);
      btn.addEventListener("click", function (e) {
        onClick(e);
        returnFocusTo3dCanvasIfActive(btn);
      });

      row.appendChild(left);
      row.appendChild(btn);
      controlsEl.appendChild(row);
    }

    // 外部市电电源控制
    if (meta.kind === "source") {
      const isLive = dispState.sources[id];
      addControlRow(
        "外部进线电压",
        isLive ? "正常 10.2kV" : "失压 (<25%)",
        isLive ? "val-closed" : "val-warn",
        isLive ? (isLiveEdit ? "设为失压" : "模拟市电失压") : "恢复正常市电",
        function () {
          dispatchUserAction({ type: "source", cabId: id, target: !isLive });
        }
      );
      return;
    }

    const cab = dispState.cabinets[id];
    if (!cab) return;

    // 1. 断路器分合闸
    if (meta.hasBreaker) {
      const isClosed = cab.breaker === "closed";
      const isRemoteClose = !isLiveEdit && Boolean(meta.remoteCloseOnly || meta.kind === "motor_dol");
      addControlRow(
        "断路器开关",
        isClosed ? "合闸位" : isRemoteClose ? "分闸位 (中控合闸)" : "分闸位",
        isClosed ? "val-closed" : isRemoteClose ? "val-warn" : "val-open",
        isClosed
          ? isLiveEdit
            ? "设为分闸"
            : "执行分闸"
          : isRemoteClose
          ? "就地合闸(中控闭锁)"
          : isLiveEdit
          ? "设为合闸"
          : "执行合闸",
        function () {
          dispatchUserAction({
            type: "breaker",
            cabId: id,
            target: isClosed ? "open" : "closed"
          });
        },
        Boolean(meta.decommissioned)
      );
    }

    // 2. 手车位置摇进/摇出
    if (meta.hasTruck) {
      const isWork = cab.truck === "work";
      addControlRow(
        "手车/抽屉位置",
        isWork ? "工作位" : "试验位",
        isWork ? "" : "val-warn",
        isWork ? "摇至试验位" : "摇至工作位",
        function () {
          dispatchUserAction({
            type: "truck",
            cabId: id,
            target: isWork ? "test" : "work"
          });
        },
        Boolean(meta.decommissioned)
      );
    }

    // 3. 1#变频 2选1措施锁钥匙 (G04 与 G12 专属)
    if (meta.hasTwoOfOneLock) {
      const holder = dispState.vsi1KeyHolder;
      if (isLiveEdit) {
        addControlRow(
          "2选1措施锁",
          holder === id ? "钥匙在本柜" : "钥匙在 " + (holder === "FREE" ? "手" : holder),
          holder === id ? "val-open" : "val-warn",
          holder === id ? "设为取出钥匙" : "设为钥匙在本柜",
          function () {
            dispatchUserAction({
              type: "vsiKey",
              op: holder === id ? "set_FREE" : "set_" + id
            });
          }
        );
      } else if (holder === id) {
        addControlRow(
          "2选1措施锁",
          "钥匙在本柜 (已解锁)",
          "val-open",
          "施锁并取出钥匙",
          function () {
            dispatchUserAction({ type: "vsiKey", op: "take_" + id });
          }
        );
      } else if (holder === "FREE") {
        addControlRow(
          "2选1措施锁",
          "本柜已闭锁 (钥匙在手)",
          "val-warn",
          "插入钥匙解锁手车",
          function () {
            dispatchUserAction({ type: "vsiKey", op: "unlock_" + id });
          }
        );
      } else {
        addControlRow(
          "2选1措施锁",
          "闭锁中 (钥匙在 " + holder + ")",
          "val-warn",
          "需先去 " + holder + " 取匙",
          function () {
            dispatchUserAction({ type: "navigateCab", cabId: holder });
          }
        );
      }
    }

    // 4. 接地刀操作
    if (meta.hasEarth) {
      const eClosed = cab.earth === "closed";
      addControlRow(
        "接地刀 (ESW)",
        eClosed ? "合位 (已接地)" : "分位",
        eClosed ? "val-warn" : "val-open",
        eClosed ? "分开接地刀" : "合上接地刀",
        function () {
          dispatchUserAction({
            type: "earth",
            cabId: id,
            target: eClosed ? "open" : "closed"
          });
        },
        Boolean(meta.decommissioned)
      );
    }

    // 5. 进线临时高压接地线
    if (meta.hasGroundWire) {
      const gw = Boolean(cab.groundWire);
      addControlRow(
        "临时高压接地线",
        gw ? "已挂接地线" : "未挂设",
        gw ? "val-warn" : "",
        gw ? "拆除接地线" : "验电挂接地线",
        function () {
          dispatchUserAction({
            type: "groundWire",
            cabId: id,
            target: !gw
          });
        }
      );
    }

    // 6. G10 母联柜门 BZTLINK 备自投压板
    if (meta.hasBztPlate) {
      const bztOn = dispState.bztLink;
      addControlRow(
        "BZTLINK 压板",
        bztOn ? "已投用" : "已退出",
        bztOn ? "val-open" : "val-warn",
        bztOn ? "退出压板" : "投用压板",
        function () {
          dispatchUserAction({
            type: "bztLink",
            target: !bztOn
          });
        }
      );
    }

    // 7. 前柜门物理状态同步行（与 3D 柜门动画实时双向同步）
    const rl = getRoomLogic();
    if (!isLiveView && rl && !meta.decommissioned) {
      const rs = rl.getRoomState();
      const doorOpen = Boolean(rs.doors[id]);
      if (meta.hasTwoOfOneLock || app.viewMode === "3d" || doorOpen) {
        addControlRow(
          "高压室前柜门",
          doorOpen ? "已打开" : "已锁紧关闭",
          doorOpen ? "val-warn" : "",
          doorOpen ? "关闭前柜门" : "打开前柜门",
          function () {
            dispatchUserAction({
              type: "door",
              cabId: id,
              target: !doorOpen
            });
          }
        );
      }
    }
  }

  /**
   * 渲染操作日志列表
   */
  function renderLogs() {
    const ul = document.getElementById("op-log-list");
    if (!ul) return;
    ul.innerHTML = "";
    app.logs.forEach(function (entry) {
      const li = document.createElement("li");
      if (entry.blocked) li.className = "log-blocked";
      const t = document.createElement("span");
      t.className = "op-log-time";
      t.textContent = entry.time;
      li.appendChild(t);
      li.appendChild(document.createTextNode(entry.text));
      ul.appendChild(li);
    });
  }

  /**
   * 渲染主舞台下方中控室 DCS 压缩机远程启停条 (#dcs-motor-bar)
   */
  function renderDcsMotorBar(derived, stateOverride) {
    const cardsEl = document.getElementById("dcs-motor-cards");
    const actionEl = document.getElementById("dcs-motor-action");
    const dispState = stateOverride || getDisplayState();
    if (!cardsEl || !actionEl || !dispState) return;
    const isLiveView = app.viewMode === "live";
    const isLiveReadonly = isLiveView && !app.liveEditMode;
    const isLiveEdit = isLiveView && app.liveEditMode;

    const motorIds =
      Topology.ORDERED_MOTOR_IDS || ["C01_1", "C01_2", "C01_3"];
    cardsEl.innerHTML = "";
    let anyMotorAlarming = false;

    motorIds.forEach(function (mid, idx) {
      const readiness = Engine.evaluateMotorDcsReadiness(dispState, mid, derived);
      if (!readiness) return;
      const mState = readiness.motorState;
      const isSelected = app.selectedMotorId === mid;
      const motorAlarm = isLiveView ? null : app.pointAlarms[mid] || null;
      if (motorAlarm) anyMotorAlarming = true;

      const card = document.createElement("button");
      card.type = "button";
      card.className =
        "dcs-motor-card" +
        (isSelected ? " is-selected" : "") +
        (mState.running ? " is-running" : "") +
        (motorAlarm ? " is-alarming" : "");
      card.setAttribute("data-dcs-motor-card", mid);
      card.setAttribute("aria-pressed", isSelected ? "true" : "false");

      const nameSpan = document.createElement("span");
      nameSpan.className = "dcs-motor-card-name";
      nameSpan.textContent = idx + 1 + "# " + readiness.spec.code;

      const stateSpan = document.createElement("span");
      stateSpan.className = "dcs-motor-card-state";
      if (mState.mode === "dol") {
        stateSpan.textContent = "工频运行 50.0Hz";
      } else if (mState.mode === "vsi_ramp") {
        stateSpan.textContent = "变频软起 " + mState.freq.toFixed(0) + "Hz";
      } else if (mState.mode === "vsi_run") {
        stateSpan.textContent = "变频运行 " + mState.freq.toFixed(0) + "Hz";
      } else if (readiness.canStart) {
        stateSpan.textContent = "变频待命 · 可启动";
      } else {
        stateSpan.textContent = "停机备用";
      }

      card.appendChild(nameSpan);
      card.appendChild(stateSpan);
      if (motorAlarm) {
        const alarmTag = document.createElement("span");
        alarmTag.className = "dcs-motor-alarm-tag";
        alarmTag.textContent = "! 报警";
        card.appendChild(alarmTag);
      }
      card.addEventListener("click", function () {
        selectMotor(mid, { source: "dcs_bar" });
        returnFocusTo3dCanvasIfActive(card);
      });
      cardsEl.appendChild(card);
    });

    actionEl.innerHTML = "";
    if (!app.selectedMotorId) {
      const hint = document.createElement("span");
      hint.className = "dcs-action-summary";
      hint.textContent = anyMotorAlarming
        ? "空压机点位报警中：点击闪烁的空压机卡片可查看闭锁原因并就地复位"
        : "点击空压机卡片或一次图电机图标打开远程 Start / Stop 控制";
      actionEl.appendChild(hint);
      return;
    }

    const selReadiness = Engine.evaluateMotorDcsReadiness(
      dispState,
      app.selectedMotorId,
      derived
    );
    if (!selReadiness) return;
    const selAlarm = isLiveView ? null : app.pointAlarms[app.selectedMotorId] || null;

    const summary = document.createElement("span");
    summary.className = "dcs-action-summary";
    summary.textContent = selAlarm
      ? "[" + selAlarm.label + " 报警] " + selAlarm.message
      : selReadiness.spec.label + " · " + selReadiness.statusText;
    actionEl.appendChild(summary);

    if (selAlarm) {
      const resetBtn = document.createElement("button");
      resetBtn.type = "button";
      resetBtn.className = "dcs-btn is-reset";
      resetBtn.id = "dcs-reset-alarm-btn";
      resetBtn.setAttribute("data-dcs-action", "reset-alarm");
      resetBtn.textContent = "复位 " + selAlarm.label + " 报警";
      resetBtn.addEventListener("click", function () {
        resetPointAlarm(app.selectedMotorId);
        returnFocusTo3dCanvasIfActive(resetBtn);
      });
      actionEl.appendChild(resetBtn);
    }

    const startBtn = document.createElement("button");
    startBtn.type = "button";
    startBtn.className = "dcs-btn is-start";
    startBtn.id = "dcs-start-btn";
    startBtn.setAttribute("data-dcs-action", "start");
    startBtn.textContent = isLiveEdit ? "设为工频运行" : "Start (中控启动)";
    startBtn.disabled = Boolean(isLiveReadonly || selReadiness.motorState.running);
    startBtn.addEventListener("click", function () {
      dispatchUserAction({
        type: "dcsMotor",
        motorId: app.selectedMotorId,
        op: "start"
      });
      returnFocusTo3dCanvasIfActive(startBtn);
    });
    actionEl.appendChild(startBtn);

    const stopBtn = document.createElement("button");
    stopBtn.type = "button";
    stopBtn.className = "dcs-btn is-stop";
    stopBtn.id = "dcs-stop-btn";
    stopBtn.setAttribute("data-dcs-action", "stop");
    stopBtn.textContent = isLiveEdit ? "设为停机备用" : "Stop (中控停机)";
    stopBtn.disabled = Boolean(isLiveReadonly || !selReadiness.canStop);
    stopBtn.addEventListener("click", function () {
      dispatchUserAction({
        type: "dcsMotor",
        motorId: app.selectedMotorId,
        op: "stop"
      });
      returnFocusTo3dCanvasIfActive(stopBtn);
    });
    actionEl.appendChild(stopBtn);
  }

  /**
   * 统一选中目标开关柜或压缩机并广播同步
   */
  function selectCabinet(cabId, opts) {
    if (!cabId) return false;
    if (Topology.MOTOR_CATALOG && Topology.MOTOR_CATALOG[cabId]) {
      return selectMotor(cabId, opts);
    }
    if (!Topology.CABINET_CATALOG[cabId]) return false;
    const prev = app.selectedCabId;
    app.selectedCabId = cabId;
    if (opts && opts.silent && prev === cabId) {
      return true;
    }
    const reason = opts && opts.source === "3d" ? "select_3d" : "select";
    renderAll(reason);
    return true;
  }

  function selectMotor(motorId, opts) {
    if (motorId !== null && motorId !== undefined && motorId !== "") {
      if (!Topology.MOTOR_CATALOG || !Topology.MOTOR_CATALOG[motorId]) return false;
      const prev = app.selectedMotorId;
      app.selectedMotorId = motorId;
      if (!(opts && opts.keepCabinet)) {
        app.selectedCabId = Topology.MOTOR_CATALOG[motorId].dolCab;
      }
      if (opts && opts.silent && prev === motorId) {
        return true;
      }
    } else {
      app.selectedMotorId = null;
    }
    const reason = opts && opts.source === "blueprint" ? "select_motor_3d" : "select_motor";
    renderAll(reason);
    return true;
  }

  /**
   * 2D 一次系统图柜旁就地操作浮窗 (#sld-popover)
   */
  function ensureSldPopoverEl() {
    let pop = document.getElementById("sld-popover");
    if (!pop) {
      const host =
        document.getElementById("diagram-viewport-wrap") ||
        document.getElementById("diagram-viewport");
      if (!host) return null;
      pop = document.createElement("div");
      pop.id = "sld-popover";
      pop.className = "sld-popover";
      pop.hidden = true;
      pop.setAttribute("role", "dialog");
      pop.setAttribute("aria-modal", "false");
      pop.setAttribute("aria-label", "开关柜就地操作");
      host.appendChild(pop);
    }

    // 确保内部静态骨架节点齐全（兼容 index.html 预置骨架与动态兜底创建）
    if (!document.getElementById("sld-popover-rows")) {
      pop.innerHTML = "";
      const head = document.createElement("div");
      head.className = "sld-popover-head";
      const tg = document.createElement("div");
      tg.className = "sld-popover-title-group";
      const tEl = document.createElement("div");
      tEl.className = "sld-popover-title";
      tEl.id = "sld-popover-title";
      const sEl = document.createElement("div");
      sEl.className = "sld-popover-sub";
      sEl.id = "sld-popover-sub";
      tg.appendChild(tEl);
      tg.appendChild(sEl);

      const cBtn = document.createElement("button");
      cBtn.type = "button";
      cBtn.className = "sld-popover-close";
      cBtn.id = "sld-popover-close";
      cBtn.setAttribute("aria-label", "关闭操作弹窗");
      cBtn.textContent = "×";
      head.appendChild(tg);
      head.appendChild(cBtn);

      const alWrap = document.createElement("div");
      alWrap.className = "sld-popover-alarm";
      alWrap.id = "sld-popover-alarm";
      alWrap.hidden = true;
      alWrap.setAttribute("role", "alert");
      alWrap.setAttribute("aria-live", "assertive");
      const alBody = document.createElement("div");
      alBody.className = "point-alarm-body";
      const alDot = document.createElement("span");
      alDot.className = "point-alarm-dot";
      alDot.setAttribute("aria-hidden", "true");
      const alMsg = document.createElement("span");
      alMsg.className = "point-alarm-msg";
      alMsg.id = "sld-popover-alarm-msg";
      alBody.appendChild(alDot);
      alBody.appendChild(alMsg);
      const alBtn = document.createElement("button");
      alBtn.type = "button";
      alBtn.className = "point-alarm-reset-btn";
      alBtn.id = "sld-popover-reset-btn";
      alBtn.textContent = "复位本点报警";
      alWrap.appendChild(alBody);
      alWrap.appendChild(alBtn);

      const fb = document.createElement("div");
      fb.className = "sld-popover-feedback";
      fb.id = "sld-popover-feedback";
      fb.hidden = true;

      const rows = document.createElement("div");
      rows.className = "sld-popover-rows";
      rows.id = "sld-popover-rows";

      pop.appendChild(head);
      pop.appendChild(alWrap);
      pop.appendChild(fb);
      pop.appendChild(rows);
    }

    if (!pop._boundPopoverEvents) {
      pop._boundPopoverEvents = true;
      pop.addEventListener("click", function (e) {
        e.stopPropagation();
      });
      pop.addEventListener("mousedown", function (e) {
        e.stopPropagation();
      });
      const closeBtn = document.getElementById("sld-popover-close");
      if (closeBtn) {
        closeBtn.addEventListener("click", function (e) {
          e.stopPropagation();
          closeSldPopover();
        });
      }
    }
    return pop;
  }

  function closeSldPopover() {
    const wasOpen = app.popover.open;
    app.popover.open = false;
    app.popover.kind = "cabinet";
    app.popover.cabId = null;
    app.popover.motorId = null;
    app.popover.feedback = null;
    const pop = document.getElementById("sld-popover");
    if (pop) pop.hidden = true;
    return wasOpen;
  }

  function openSldPopover(cabId) {
    if (!cabId || !Topology.CABINET_CATALOG[cabId] || app.viewMode === "3d") return;
    if (app.popover.kind !== "cabinet" || app.popover.cabId !== cabId) {
      app.popover.feedback = null;
    }
    app.popover.open = true;
    app.popover.kind = "cabinet";
    app.popover.cabId = cabId;
    app.popover.motorId = null;
    app.selectedCabId = cabId;
    renderAll("select_2d_popover");
  }

  function openMotorSldPopover(motorId) {
    if (
      !motorId ||
      !Topology.MOTOR_CATALOG ||
      !Topology.MOTOR_CATALOG[motorId] ||
      app.viewMode === "3d"
    ) {
      return;
    }
    if (app.popover.kind !== "motor" || app.popover.motorId !== motorId) {
      app.popover.feedback = null;
    }
    app.popover.open = true;
    app.popover.kind = "motor";
    app.popover.motorId = motorId;
    app.popover.cabId = null;
    app.selectedMotorId = motorId;
    app.selectedCabId = Topology.MOTOR_CATALOG[motorId].dolCab;
    renderAll("select_motor_popover");
  }

  function positionSldPopover() {
    const pop = document.getElementById("sld-popover");
    if (!pop || pop.hidden || !app.popover.open) return;
    if (app.popover.kind === "motor" && !app.popover.motorId) return;
    if (app.popover.kind !== "motor" && !app.popover.cabId) return;

    const svg = document.getElementById("sld-canvas");
    const host =
      document.getElementById("diagram-viewport-wrap") ||
      pop.offsetParent ||
      document.getElementById("diagram-viewport");
    if (!svg || !host) return;

    const selector =
      app.popover.kind === "motor"
        ? '.sld-motor-node[data-motor-id="' + app.popover.motorId + '"]'
        : '.sld-node[data-cab-id="' + app.popover.cabId + '"]';
    const node = svg.querySelector(selector);
    if (!node) return;

    const hostRect = host.getBoundingClientRect();
    const nodeRect = node.getBoundingClientRect();
    if (hostRect.width <= 0 || nodeRect.width <= 0) return;

    const popRect = pop.getBoundingClientRect ? pop.getBoundingClientRect() : { width: 0, height: 0 };
    const popW = Math.max(pop.offsetWidth || 0, Math.ceil(popRect.width || 0)) || 316;
    const popH = Math.max(pop.offsetHeight || 0, Math.ceil(popRect.height || 0)) || 220;
    const scrollX = host.scrollLeft || 0;
    const scrollY = host.scrollTop || 0;
    const visW = host.clientWidth || hostRect.width;
    const visH = host.clientHeight || hostRect.height;

    const minLeft = scrollX + 10;
    const maxLeft = Math.max(minLeft, scrollX + visW - popW - 10);
    let minTop = scrollY + 10;
    let maxTop = Math.max(minTop, scrollY + visH - popH - 10);

    // 结合浏览器当前可视窗口上下边界钳制，确保首屏点击底部压缩机时整个 DCS 浮窗及 Start/Stop 按钮完整落在可视区内
    const winH = typeof window.innerHeight === "number" && window.innerHeight > 0 ? window.innerHeight : 0;
    if (winH > 0) {
      if (hostRect.top < 10) {
        const vpMinTop = scrollY + (10 - hostRect.top);
        if (vpMinTop < maxTop) {
          minTop = Math.max(minTop, vpMinTop);
        }
      }
      const vpMaxTop = scrollY + (winH - hostRect.top) - popH - 14;
      if (vpMaxTop >= minTop) {
        maxTop = Math.min(maxTop, vpMaxTop);
      } else if (vpMaxTop >= scrollY + 4) {
        minTop = scrollY + 4;
        maxTop = Math.min(maxTop, vpMaxTop);
      }
    }

    const nodeLeft = nodeRect.left - hostRect.left + scrollX;
    const nodeRight = nodeRect.right - hostRect.left + scrollX;
    const nodeTop = nodeRect.top - hostRect.top + scrollY;

    // 优先紧贴节点右侧 12px，若靠近右侧边界则自动翻至左侧 12px，并严格钳制在容器与浏览器可视窗口内
    let left = nodeRight + 12;
    if (left > maxLeft) {
      left = nodeLeft - popW - 12;
    }
    let top = nodeTop + nodeRect.height * 0.5 - popH * 0.36;

    left = Math.max(minLeft, Math.min(maxLeft, Math.round(left)));
    top = Math.max(minTop, Math.min(maxTop, Math.round(top)));

    pop.style.left = left + "px";
    pop.style.top = top + "px";
  }

  function renderSldPopover() {
    const pop = ensureSldPopoverEl();
    if (!pop) return;

    if (!app.popover.open || app.viewMode === "3d") {
      pop.hidden = true;
      return;
    }

    const dispState = getDisplayState();
    if (!dispState) {
      pop.hidden = true;
      return;
    }
    const isLiveView = app.viewMode === "live";
    const isLiveReadonly = isLiveView && !app.liveEditMode;
    const isLiveEdit = isLiveView && app.liveEditMode;

    const titleEl = document.getElementById("sld-popover-title");
    const subEl = document.getElementById("sld-popover-sub");
    const alarmWrapEl = document.getElementById("sld-popover-alarm");
    const alarmMsgEl = document.getElementById("sld-popover-alarm-msg");
    const alarmResetBtn = document.getElementById("sld-popover-reset-btn");
    const fbEl = document.getElementById("sld-popover-feedback");
    const rowsEl = document.getElementById("sld-popover-rows");
    if (!titleEl || !subEl || !fbEl || !rowsEl) return;

    function syncPopoverPointAlarm(pointId) {
      const alarmEntry = !isLiveView && pointId ? app.pointAlarms[pointId] || null : null;
      if (alarmWrapEl) {
        if (alarmEntry) {
          alarmWrapEl.hidden = false;
          if (alarmMsgEl) {
            alarmMsgEl.textContent =
              "[" + alarmEntry.label + " 报警] " + alarmEntry.message;
          }
          if (alarmResetBtn) {
            alarmResetBtn.textContent = "复位 " + alarmEntry.label + " 报警";
            alarmResetBtn.onclick = function (e) {
              e.stopPropagation();
              resetPointAlarm(alarmEntry.pointId);
            };
          }
        } else {
          alarmWrapEl.hidden = true;
          if (alarmMsgEl) alarmMsgEl.textContent = "";
        }
      }
      return alarmEntry;
    }

    function addPopRow(label, valText, valClass, btnText, actionKey, onClick, disabled) {
      const row = document.createElement("div");
      row.className = "sld-popover-row";

      const info = document.createElement("div");
      info.className = "sld-popover-row-info";
      const lbl = document.createElement("span");
      lbl.className = "sld-popover-row-label";
      lbl.textContent = label + ":";
      const val = document.createElement("span");
      val.className = "sld-popover-row-val" + (valClass ? " " + valClass : "");
      val.textContent = valText;
      info.appendChild(lbl);
      info.appendChild(val);

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "action-toggle-btn sld-popover-btn";
      btn.setAttribute("data-pop-action", actionKey);
      btn.textContent = btnText;
      btn.disabled = Boolean(disabled || isLiveReadonly);
      btn.addEventListener("click", function (e) {
        e.stopPropagation();
        onClick();
      });

      row.appendChild(info);
      row.appendChild(btn);
      rowsEl.appendChild(row);
    }

    // 分支 A：中控室压缩机远程启停浮窗 (.sld-motor-node)
    if (app.popover.kind === "motor") {
      const mid = app.popover.motorId;
      const readiness = Engine.evaluateMotorDcsReadiness(dispState, mid);
      if (!readiness) {
        pop.hidden = true;
        return;
      }

      titleEl.textContent = (isLiveView ? "实际运行状态 · " : "中控室 DCS · ") + readiness.spec.label;
      subEl.textContent = "3900kW 高压空压机 · " + readiness.statusText;

      const motorPopAlarm = syncPopoverPointAlarm(mid);
      const motorFb =
        app.popover.feedback ||
        (isLiveReadonly
          ? { text: "当前为只读实况视图，点击上方「修改状态」可直接调整运行/备用状态。", level: "info" }
          : null);

      fbEl.className = "sld-popover-feedback";
      if (
        motorFb &&
        motorFb.text &&
        !(
          motorPopAlarm &&
          motorFb.level === "error" &&
          motorFb.text === motorPopAlarm.message
        )
      ) {
        fbEl.hidden = false;
        fbEl.textContent = motorFb.text;
        if (motorFb.level === "error") fbEl.classList.add("is-error");
        else if (motorFb.level === "success") fbEl.classList.add("is-success");
        else if (motorFb.level === "warn") fbEl.classList.add("is-warn");
      } else {
        fbEl.hidden = true;
        fbEl.textContent = "";
      }

      rowsEl.innerHTML = "";

      if (!isLiveEdit) {
        const ul = document.createElement("ul");
        ul.className = "sld-popover-check-list";
        readiness.checks.forEach(function (chk) {
          const li = document.createElement("li");
          li.className = "sld-popover-check-item " + (chk.ok ? "is-ok" : "is-fail");
          li.textContent =
            (chk.ok ? "✓ " : "✕ ") + chk.label + " (" + chk.detail + ")";
          ul.appendChild(li);
        });
        rowsEl.appendChild(ul);
      }

      addPopRow(
        isLiveEdit ? "实况运行登记" : "中控远程启动",
        readiness.motorState.running
          ? "当前已在运行"
          : isLiveEdit
          ? "点击直接设为工频运行"
          : readiness.canStart
          ? "前提就绪 · 可启动"
          : "前提未齐 · 点击校验",
        readiness.canStart || isLiveEdit ? "val-open" : "val-warn",
        isLiveEdit ? "设为工频运行" : "Start (中控启动)",
        "dcs-start",
        function () {
          dispatchUserAction({ type: "dcsMotor", motorId: mid, op: "start" });
        },
        Boolean(readiness.motorState.running)
      );

      addPopRow(
        isLiveEdit ? "实况备用登记" : "中控远程停机",
        readiness.canStop ? "运行中 · 可停机" : "当前已停机",
        readiness.canStop ? "val-closed" : "",
        isLiveEdit ? "设为停机备用" : "Stop (中控停机)",
        "dcs-stop",
        function () {
          dispatchUserAction({ type: "dcsMotor", motorId: mid, op: "stop" });
        },
        !readiness.canStop
      );

      pop.hidden = false;
      positionSldPopover();
      return;
    }

    // 分支 B：开关柜与外部市电就地操作浮窗
    if (!app.popover.cabId) {
      pop.hidden = true;
      return;
    }

    const id = app.popover.cabId;
    const meta = Topology.CABINET_CATALOG[id];
    if (!meta) {
      pop.hidden = true;
      return;
    }

    titleEl.textContent = meta.code + " · " + meta.name;

    const cab = dispState.cabinets[id];
    if (meta.kind === "source") {
      subEl.textContent =
        meta.section + " · " + (dispState.sources[id] ? "市电正常 10.2kV" : "市电失压 (<25%)");
    } else if (cab) {
      let subText = meta.drawingCode + " · " + (cab.truck === "work" ? "工作位" : "试验位");
      if (meta.hasBreaker) {
        subText += cab.breaker === "closed" ? " · 合闸" : " · 分闸";
      }
      if (cab.earth === "closed" || cab.groundWire) {
        subText += " · 已接地";
      }
      if (meta.decommissioned) {
        subText += " · 已拆退运";
      }
      subEl.textContent = subText;
    }

    const cabPopAlarm = syncPopoverPointAlarm(id);

    // 内联五防闭锁与操作结果反馈条（当本点报警条已显示同一错误文本时不重复堆叠红框）
    fbEl.className = "sld-popover-feedback";
    const fbData =
      app.popover.feedback ||
      (meta.decommissioned
        ? { text: "原下游 APSA 设备已拆走退运，本柜锁定在试验位分闸状态。", level: "warn" }
        : isLiveReadonly
        ? { text: "当前为只读实况视图，点击上方「修改状态」即可校准本柜并保存至云端。", level: "info" }
        : null);
    if (
      fbData &&
      fbData.text &&
      !(cabPopAlarm && fbData.level === "error" && fbData.text === cabPopAlarm.message)
    ) {
      fbEl.hidden = false;
      fbEl.textContent = fbData.text;
      if (fbData.level === "error") fbEl.classList.add("is-error");
      else if (fbData.level === "success") fbEl.classList.add("is-success");
      else if (fbData.level === "warn") fbEl.classList.add("is-warn");
    } else {
      fbEl.hidden = true;
      fbEl.textContent = "";
    }

    // 就地倒闸操作按钮列表
    rowsEl.innerHTML = "";

    if (meta.kind === "source") {
      const isLive = Boolean(dispState.sources[id]);
      addPopRow(
        "外部进线电源",
        isLive ? "正常 10.2kV" : "失压 (<25%)",
        isLive ? "val-closed" : "val-warn",
        isLive ? (isLiveEdit ? "设为失压" : "模拟市电失压") : "恢复正常市电",
        "source",
        function () {
          dispatchUserAction({ type: "source", cabId: id, target: !isLive });
        },
        false
      );
    } else if (cab) {
      if (meta.hasBreaker) {
        const isClosed = cab.breaker === "closed";
        const isRemoteClose = !isLiveEdit && Boolean(meta.remoteCloseOnly || meta.kind === "motor_dol");
        addPopRow(
          "断路器开关",
          isClosed ? "合闸位" : isRemoteClose ? "分闸位 (中控合闸)" : "分闸位",
          isClosed ? "val-closed" : isRemoteClose ? "val-warn" : "val-open",
          isClosed
            ? isLiveEdit
              ? "设为分闸"
              : "执行分闸"
            : isRemoteClose
            ? "就地合闸(闭锁)"
            : isLiveEdit
            ? "设为合闸"
            : "执行合闸",
          "breaker",
          function () {
            dispatchUserAction({
              type: "breaker",
              cabId: id,
              target: isClosed ? "open" : "closed"
            });
          },
          Boolean(meta.decommissioned)
        );
      }

      if (meta.hasTruck) {
        const isWork = cab.truck === "work";
        addPopRow(
          "手车/抽屉位置",
          isWork ? "工作位" : "试验位",
          isWork ? "" : "val-warn",
          isWork ? "摇至试验位" : "摇至工作位",
          "truck",
          function () {
            dispatchUserAction({
              type: "truck",
              cabId: id,
              target: isWork ? "test" : "work"
            });
          },
          Boolean(meta.decommissioned)
        );
      }

      if (meta.hasEarth) {
        const eClosed = cab.earth === "closed";
        addPopRow(
          "接地刀 (ESW)",
          eClosed ? "合位 (已接地)" : "分位",
          eClosed ? "val-warn" : "val-open",
          eClosed ? "分开接地刀" : "合上接地刀",
          "earth",
          function () {
            dispatchUserAction({
              type: "earth",
              cabId: id,
              target: eClosed ? "open" : "closed"
            });
          },
          Boolean(meta.decommissioned)
        );
      }

      if (meta.hasTwoOfOneLock) {
        const holder = dispState.vsi1KeyHolder;
        if (isLiveEdit) {
          addPopRow(
            "2选1措施锁",
            holder === id ? "钥匙在本柜" : "钥匙在 " + (holder === "FREE" ? "手" : holder),
            holder === id ? "val-open" : "val-warn",
            holder === id ? "设为取出钥匙" : "设为钥匙在本柜",
            "vsiKey",
            function () {
              dispatchUserAction({
                type: "vsiKey",
                op: holder === id ? "set_FREE" : "set_" + id
              });
            },
            false
          );
        } else if (holder === id) {
          addPopRow(
            "2选1措施锁",
            "钥匙在本柜",
            "val-open",
            "施锁并取出钥匙",
            "vsiKey",
            function () {
              dispatchUserAction({ type: "vsiKey", op: "take_" + id });
            },
            false
          );
        } else if (holder === "FREE") {
          addPopRow(
            "2选1措施锁",
            "闭锁 (钥匙在手)",
            "val-warn",
            "插入钥匙解锁",
            "vsiKey",
            function () {
              dispatchUserAction({ type: "vsiKey", op: "unlock_" + id });
            },
            false
          );
        } else {
          addPopRow(
            "2选1措施锁",
            "闭锁 (钥匙在" + holder + ")",
            "val-warn",
            "前往 " + holder + " 取匙",
            "navigateCab",
            function () {
              dispatchUserAction({ type: "navigateCab", cabId: holder });
            },
            false
          );
        }
      }

      if (meta.hasGroundWire) {
        const gw = Boolean(cab.groundWire);
        addPopRow(
          "临时高压接地线",
          gw ? "已挂接地线" : "未挂设",
          gw ? "val-warn" : "",
          gw ? "拆除接地线" : "验电挂接地线",
          "groundWire",
          function () {
            dispatchUserAction({
              type: "groundWire",
              cabId: id,
              target: !gw
            });
          },
          false
        );
      }

      if (meta.hasBztPlate) {
        const bztOn = Boolean(dispState.bztLink);
        addPopRow(
          "BZTLINK 压板",
          bztOn ? "已投用" : "已退出",
          bztOn ? "val-open" : "val-warn",
          bztOn ? "退出压板" : "投用压板",
          "bztLink",
          function () {
            dispatchUserAction({
              type: "bztLink",
              target: !bztOn
            });
          },
          false
        );
      }
    }

    pop.hidden = false;
    positionSldPopover();
  }

  /**
   * 绑定 SVG 内各开关柜节点的点击与键盘选择事件（点击直接弹出柜旁就地操作浮窗）
   */
  function bindSvgNodeEvents(svg) {
    const nodes = svg.querySelectorAll(".sld-node");
    nodes.forEach(function (node) {
      function activateNode(e) {
        if (e) e.stopPropagation();
        const mid = node.getAttribute("data-motor-id");
        if (mid) {
          openMotorSldPopover(mid);
          return;
        }
        const cid = node.getAttribute("data-cab-id");
        if (cid) {
          openSldPopover(cid);
        }
      }
      node.addEventListener("click", activateNode);
      node.addEventListener("keydown", function (e) {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          activateNode(e);
        }
      });
    });
  }

  /**
   * 渲染「实际运行状态 (2D)」专属工具栏 (#live-status-toolbar)
   */
  function renderLiveStatusToolbar(liveDerived) {
    const tb = document.getElementById("live-status-toolbar");
    if (!tb) return;
    const isLive = app.viewMode === "live";
    tb.hidden = !isLive;
    if (!isLive) return;

    const rec = ensureSavedPlantRecordInit();
    const badgeEl = document.getElementById("live-sync-badge");
    const metaEl = document.getElementById("live-meta-text");
    const editBtn = document.getElementById("live-edit-toggle-btn");
    const editBar = document.getElementById("live-edit-bar");
    const saveBtn = document.getElementById("live-save-btn");

    if (badgeEl) {
      badgeEl.classList.remove("is-cloud", "is-local", "is-editing");
      if (app.liveSyncBusy) {
        badgeEl.textContent = "同步中...";
      } else if (app.liveEditMode) {
        badgeEl.textContent = "编辑校准中 · 待保存";
        badgeEl.classList.add("is-editing");
      } else if (app.liveStorageSource === "cloudflare-kv") {
        badgeEl.textContent = rec.isDefault
          ? "云端已连接 · 默认实况"
          : "云端已同步 · Cloudflare KV";
        badgeEl.classList.add("is-cloud");
      } else if (app.liveStorageSource === "local-storage") {
        badgeEl.textContent = "本地已保存 · localStorage";
        badgeEl.classList.add("is-local");
      } else {
        badgeEl.textContent = "标准默认实况";
      }
    }

    if (metaEl) {
      const d = liveDerived || Engine.evaluateDerived(getLiveDisplayState());
      const verPart = rec.isDefault ? "默认基准" : "v" + rec.version;
      const timePart = rec.updatedAt ? formatIsoTimestamp(rec.updatedAt) : "初始稳态";
      const whoPart = rec.updatedBy || "系统";
      const notePart = rec.note ? " · 备注: " + rec.note : "";
      metaEl.textContent =
        verPart +
        " · 更新: " +
        timePart +
        " · 值班: " +
        whoPart +
        " · " +
        d.mode10kV +
        " / " +
        d.compressorSummary +
        notePart;
    }

    if (editBtn) {
      editBtn.textContent = app.liveEditMode ? "退出修改" : "修改状态";
      editBtn.setAttribute("aria-pressed", app.liveEditMode ? "true" : "false");
    }
    if (editBar) {
      editBar.hidden = !app.liveEditMode;
    }
    if (saveBtn) {
      saveBtn.disabled = Boolean(app.liveSyncBusy);
    }
  }

  /**
   * 渲染「突发事件游戏模式」顶部任务条、3D 迷你 HUD、侧栏战绩面板与结算评分弹窗
   */
  function renderGamePanels(simDerived) {
    const isGameActive = app.mode === "game" && app.viewMode !== "live";
    const hudBar = document.getElementById("game-hud-bar");
    const roomGameHud = document.getElementById("room-game-hud");
    const sidePanel = document.getElementById("game-sidebar-panel");

    if (hudBar) hudBar.hidden = !isGameActive;
    if (roomGameHud) roomGameHud.hidden = !(isGameActive && app.viewMode === "3d");
    if (sidePanel) sidePanel.hidden = !isGameActive;

    const gSnap = buildGameSnapshot(simDerived);

    if (isGameActive && gSnap.active) {
      const roundBadge = document.getElementById("game-round-badge");
      if (roundBadge) roundBadge.textContent = "第 " + gSnap.roundNo + " 关";

      const sevBadge = document.getElementById("game-severity-badge");
      if (sevBadge) {
        sevBadge.textContent = gSnap.severity;
        sevBadge.classList.toggle("is-urgent", gSnap.severity === "紧急故障");
        sevBadge.classList.toggle("is-dispatch", gSnap.severity !== "紧急故障");
      }

      const titleEl = document.getElementById("game-title");
      if (titleEl) titleEl.textContent = gSnap.code + " · " + gSnap.title;

      const briefEl = document.getElementById("game-brief");
      if (briefEl) briefEl.textContent = gSnap.brief;

      const timerEl = document.getElementById("game-timer");
      if (timerEl) timerEl.textContent = gSnap.timerText;

      const errEl = document.getElementById("game-errors");
      if (errEl) errEl.textContent = "误操作 " + gSnap.errorCount;

      const scoreEl = document.getElementById("game-total-score");
      if (scoreEl) scoreEl.textContent = "累计 " + gSnap.sessionScore + " 分";

      const hintBtn = document.getElementById("game-hint-btn");
      if (hintBtn) {
        hintBtn.textContent = gSnap.hintUsed
          ? gSnap.hintVisible
            ? "收起提示 (已-5分)"
            : "查看提示 (已-5分)"
          : "应急提示 (-5分)";
      }

      const hintBox = document.getElementById("game-hint-box");
      if (hintBox) {
        hintBox.hidden = !gSnap.hintVisible;
        hintBox.textContent = gSnap.hintVisible ? "应急处置提示: " + gSnap.hintText : "";
      }

      const objWrap = document.getElementById("game-objectives");
      if (objWrap) {
        objWrap.innerHTML = "";
        gSnap.objectives.forEach(function (obj) {
          const chip = document.createElement("span");
          chip.className = "game-obj-chip" + (obj.done ? " is-done" : "");
          chip.textContent = (obj.done ? "✓ " : "○ ") + obj.text;
          objWrap.appendChild(chip);
        });
      }

      // 同步 3D 全屏迷你任务条
      const rRound = document.getElementById("room-game-round");
      if (rRound) rRound.textContent = "第 " + gSnap.roundNo + " 关";
      const rTitle = document.getElementById("room-game-title");
      if (rTitle) rTitle.textContent = gSnap.code + " · " + gSnap.title;
      const rTimer = document.getElementById("room-game-timer");
      if (rTimer) rTimer.textContent = gSnap.timerText;
      const rProg = document.getElementById("room-game-progress");
      if (rProg) rProg.textContent = gSnap.progressText;
    }

    // 侧栏历史战绩面板
    if (sidePanel && isGameActive) {
      const stats = gSnap.stats;
      const bestEl = document.getElementById("game-stat-best");
      if (bestEl) bestEl.textContent = stats.bestScore + " 分";
      const streakEl = document.getElementById("game-stat-streak");
      if (streakEl) streakEl.textContent = String(gSnap.streak);
      const compEl = document.getElementById("game-stat-completed");
      if (compEl) compEl.textContent = String(stats.completedCount);
      const histUl = document.getElementById("game-history-list");
      if (histUl) {
        histUl.innerHTML = "";
        if (!stats.history || stats.history.length === 0) {
          const emptyLi = document.createElement("li");
          emptyLi.className = "game-history-empty";
          emptyLi.textContent = "暂无通关记录，完成当前突发事件即可生成评分档案。";
          histUl.appendChild(emptyLi);
        } else {
          stats.history.forEach(function (h) {
            const li = document.createElement("li");
            li.className = "game-history-item";
            li.textContent =
              "[" +
              h.grade +
              " · " +
              h.score +
              "分] " +
              h.code +
              " " +
              h.title +
              " (" +
              formatDurationMMSS(h.elapsedSec) +
              (h.errorCount > 0 ? " / 误" + h.errorCount : " / 零失误") +
              ")";
            histUl.appendChild(li);
          });
        }
      }
    }

    // 任务结算评分弹窗 (自动挂载至 document.fullscreenElement || document.body 兼容 3D 全屏)
    const modal = document.getElementById("game-result-modal");
    if (!modal) return;

    const round = app.game.round;
    if (!isGameActive || !app.game.modalOpen || !round || !round.result) {
      modal.hidden = true;
      return;
    }

    const fsHost =
      document.fullscreenElement || document.webkitFullscreenElement || document.body;
    if (fsHost && modal.parentNode !== fsHost && typeof fsHost.appendChild === "function") {
      fsHost.appendChild(modal);
    }

    const res = round.result;
    const gEl = document.getElementById("game-res-grade");
    if (gEl) {
      gEl.textContent = res.grade;
      gEl.setAttribute("data-grade", res.grade);
      gEl.className = "game-res-grade grade-" + String(res.grade || "B").toLowerCase();
    }
    const gLbl = document.getElementById("game-res-grade-label");
    if (gLbl) gLbl.textContent = res.gradeLabel;
    const scEl = document.getElementById("game-res-score");
    if (scEl) scEl.textContent = String(res.totalScore);
    const evTitle = document.getElementById("game-res-event-title");
    if (evTitle) {
      evTitle.textContent =
        "第 " + round.roundNo + " 关 · " + round.event.code + " " + round.event.title;
    }
    const spdVal = document.getElementById("game-res-speed-val");
    if (spdVal) {
      spdVal.textContent =
        formatDurationMMSS(res.elapsedSec) +
        " (基准 " +
        formatDurationMMSS(res.parSeconds) +
        ")";
    }
    const spdPts = document.getElementById("game-res-speed-pts");
    if (spdPts) spdPts.textContent = res.speedPts + " / 40";
    const accVal = document.getElementById("game-res-acc-val");
    if (accVal) {
      accVal.textContent =
        res.accuracyPct +
        "% (有效 " +
        res.validActions +
        " 步 · 误操作 " +
        res.errorCount +
        " 次" +
        (res.hintUsed ? " · 用提示" : "") +
        ")";
    }
    const accPts = document.getElementById("game-res-acc-pts");
    if (accPts) accPts.textContent = res.accuracyPts + " / 60";
    const cumVal = document.getElementById("game-res-cum-val");
    if (cumVal) cumVal.textContent = app.game.sessionScore + " 分";
    const strkVal = document.getElementById("game-res-streak-val");
    if (strkVal) strkVal.textContent = app.game.streak + " 连胜";

    const errBox = document.getElementById("game-res-errors-box");
    if (errBox) {
      errBox.innerHTML = "";
      if (!round.errors || round.errors.length === 0) {
        const okP = document.createElement("div");
        okP.className = "game-res-zero-error";
        okP.textContent = "零五防违章、零联锁误操作，全流程规范处置。";
        errBox.appendChild(okP);
      } else {
        const ul = document.createElement("ul");
        ul.className = "game-res-error-list";
        round.errors.forEach(function (er) {
          const li = document.createElement("li");
          li.textContent = "[" + er.time + " · " + er.label + "] " + er.msg;
          ul.appendChild(li);
        });
        errBox.appendChild(ul);
      }
    }

    modal.hidden = false;
  }

  /**
   * 计算一次系统图渲染脏签名（电气状态 + 选中柜 + 选中压缩机 + 操作票目标 + 3D 玩家站位柜），未变化时 0ms 跳过重绘
   */
  function computeLiveSldSignature(
    selectedCabId,
    selectedMotorId,
    targetCabId,
    playerCabId,
    stateOverride,
    includeAlarms,
    scopeTag
  ) {
    const s = stateOverride || app.state;
    if (!s) return "";
    let alarmSig = "-";
    if (includeAlarms !== false) {
      const alarmKeys = Object.keys(app.pointAlarms);
      if (alarmKeys.length === 1) {
        const k0 = alarmKeys[0];
        alarmSig = k0 + ":" + app.pointAlarms[k0].count;
      } else if (alarmKeys.length > 1) {
        alarmKeys.sort();
        const ap = [];
        for (let ai = 0; ai < alarmKeys.length; ai++) {
          const ak = alarmKeys[ai];
          ap.push(ak + ":" + app.pointAlarms[ak].count);
        }
        alarmSig = ap.join(",");
      }
    }
    const parts = [
      scopeTag || app.viewMode,
      app.mode,
      app.scenarioIdx,
      selectedCabId || "-",
      selectedMotorId || "-",
      targetCabId || "-",
      playerCabId || "-",
      s.sources.SRC1 ? 1 : 0,
      s.sources.SRC2 ? 1 : 0,
      s.sources.SRC3 ? 1 : 0,
      s.bztLink ? 1 : 0,
      s.vsi1KeyHolder || "-",
      s.vsiTransferMode || "-",
      s.vsiRamp.vsi1 ? s.vsiRamp.vsi1.freq.toFixed(1) : "-",
      s.vsiRamp.vsi2 ? s.vsiRamp.vsi2.freq.toFixed(1) : "-"
    ];
    const ids = Topology.ORDERED_TABLE_IDS;
    for (let i = 0; i < ids.length; i++) {
      const c = s.cabinets[ids[i]];
      if (c) {
        parts.push(
          (c.truck || "-") +
            ":" +
            (c.breaker || "-") +
            ":" +
            (c.earth || "-") +
            ":" +
            (c.groundWire ? 1 : 0)
        );
      }
    }
    parts.push(alarmSig);
    return parts.join("|");
  }

  function ensureBlueprintSvgDelegation(svgEl) {
    if (!svgEl || svgEl.__alBlueprintBound) return;
    svgEl.__alBlueprintBound = true;

    function findSldNode(target) {
      let cur = target;
      while (cur && cur !== svgEl) {
        if (cur.getAttribute) {
          const mid = cur.getAttribute("data-motor-id");
          const cid = cur.getAttribute("data-cab-id");
          if (mid || cid) {
            const cls = cur.getAttribute("class") || "";
            if (cls.indexOf("sld-node") >= 0) return cur;
          }
        }
        cur = cur.parentNode;
      }
      return null;
    }

    function handleActivate(e) {
      if (svgEl.__alInteractive === false) return;
      const node = findSldNode(e && e.target);
      if (!node) return;

      const mid = node.getAttribute("data-motor-id");
      if (mid) {
        if (e && typeof e.stopPropagation === "function") {
          e.stopPropagation();
        }
        selectMotor(mid, { source: "blueprint" });
        const nextOpts = Object.assign({}, svgEl.__alLastOpts || {}, {
          selectedMotorId: mid
        });
        renderLiveSldInto(svgEl, nextOpts);
        if (svgEl.__alOnSelectMotor) {
          try {
            svgEl.__alOnSelectMotor(mid, e);
          } catch (err) {
            console.error("[ALAppBridge] handheld SLD onSelectMotor error:", err);
          }
        }
        return;
      }

      const cid = node.getAttribute("data-cab-id");
      if (!cid) return;
      if (e && typeof e.stopPropagation === "function") {
        e.stopPropagation();
      }
      selectCabinet(cid, { source: "blueprint" });
      renderLiveSldInto(svgEl, svgEl.__alLastOpts || {});
      if (svgEl.__alOnSelectCabinet) {
        try {
          svgEl.__alOnSelectCabinet(cid, e);
        } catch (err) {
          console.error("[ALAppBridge] handheld SLD onSelectCabinet error:", err);
        }
      }
    }

    svgEl.addEventListener("click", handleActivate);
    svgEl.addEventListener("keydown", function (e) {
      if (e.key === "Enter" || e.key === " ") {
        if (svgEl.__alInteractive === false) return;
        const node = findSldNode(e && e.target);
        if (!node) return;
        e.preventDefault();
        handleActivate(e);
      }
    });
  }

  /**
   * 将实时红/灰一次系统图渲染到任意外部 SVG 容器（供 3D 第一视角手持实时图纸调用）
   * - 状态签名未变且 opts.force !== true 时仅做 O(1) 交互引用同步，0 次 SVG DOM 重建直接返回 cached: true
   */
  function renderLiveSldInto(svgEl, opts) {
    if (!svgEl || !app.state || !Renderer || typeof Renderer.renderDiagram !== "function") {
      return { rendered: false, cached: false, signature: "" };
    }
    const options = opts || {};
    const rl = getRoomLogic();
    const rawPlayerCab = options.playerCabId || null;
    const playerCabId =
      rawPlayerCab && rl ? rl.resolvePhysicalCabId(rawPlayerCab) || rawPlayerCab : rawPlayerCab;
    const selectedCabId =
      options.selectedCabId !== undefined ? options.selectedCabId : app.selectedCabId;
    const selectedMotorId =
      options.selectedMotorId !== undefined ? options.selectedMotorId : app.selectedMotorId;

    let derived = options.derived || null;
    let targetCabId = null;
    if (app.mode === "guided") {
      derived = derived || Engine.evaluateDerived(app.state);
      const curStepIdx = getCurrentStepIndex(derived);
      const sc = getActiveScenario();
      targetCabId =
        curStepIdx >= 0 && curStepIdx < sc.steps.length ? sc.steps[curStepIdx].cabId : null;
    }

    svgEl.__alInteractive = options.interactive !== false;
    svgEl.__alOnSelectCabinet =
      typeof options.onSelectCabinet === "function" ? options.onSelectCabinet : null;
    svgEl.__alOnSelectMotor =
      typeof options.onSelectMotor === "function" ? options.onSelectMotor : null;
    if (!svgEl.__alLastOpts) {
      svgEl.__alLastOpts = {
        playerCabId: playerCabId,
        selectedMotorId: selectedMotorId,
        interactive: svgEl.__alInteractive,
        onSelectCabinet: svgEl.__alOnSelectCabinet,
        onSelectMotor: svgEl.__alOnSelectMotor
      };
    } else {
      svgEl.__alLastOpts.playerCabId = playerCabId;
      svgEl.__alLastOpts.selectedMotorId = selectedMotorId;
      svgEl.__alLastOpts.interactive = svgEl.__alInteractive;
      svgEl.__alLastOpts.onSelectCabinet = svgEl.__alOnSelectCabinet;
      svgEl.__alLastOpts.onSelectMotor = svgEl.__alOnSelectMotor;
    }
    ensureBlueprintSvgDelegation(svgEl);

    const sig = computeLiveSldSignature(
      selectedCabId,
      selectedMotorId,
      targetCabId,
      playerCabId,
      app.state,
      true,
      "hand"
    );
    const hasChildren = Boolean(
      (svgEl.childNodes && svgEl.childNodes.length > 0) ||
        (svgEl.children && svgEl.children.length > 0)
    );
    if (!options.force && hasChildren && svgEl.__alLiveSldSig === sig) {
      app.handSldCacheHits += 1;
      return {
        rendered: false,
        cached: true,
        signature: sig,
        playerCabId: playerCabId,
        selectedCabId: selectedCabId,
        selectedMotorId: selectedMotorId,
        targetCabId: targetCabId
      };
    }

    derived = derived || Engine.evaluateDerived(app.state);
    Renderer.renderDiagram(svgEl, app.state, derived, {
      selectedCabId: selectedCabId,
      selectedMotorId: selectedMotorId,
      targetCabId: targetCabId,
      playerCabId: playerCabId,
      alarmPoints: Object.assign({}, app.pointAlarms)
    });
    svgEl.__alLiveSldSig = sig;
    app.handSldRenderCount += 1;

    return {
      rendered: true,
      cached: false,
      signature: sig,
      playerCabId: playerCabId,
      selectedCabId: selectedCabId,
      selectedMotorId: selectedMotorId,
      targetCabId: targetCabId
    };
  }

  function is3dFullscreenActive() {
    if (app.viewMode !== "3d") return false;
    if (document.fullscreenElement || document.webkitFullscreenElement) return true;
    if (
      document.body &&
      document.body.classList &&
      document.body.classList.contains("room-3d-fs-lock")
    ) {
      return true;
    }
    const stage = document.getElementById("room-3d-stage");
    if (
      stage &&
      stage.classList &&
      (stage.classList.contains("is-expanded") ||
        stage.classList.contains("is-fullscreen-fallback"))
    ) {
      return true;
    }
    return false;
  }

  function cancelOffscreenWorkspaceFlush() {
    if (app.offscreenFlushRafId !== null) {
      if (typeof window.cancelAnimationFrame === "function") {
        window.cancelAnimationFrame(app.offscreenFlushRafId);
      }
      app.offscreenFlushRafId = null;
    }
    if (app.offscreenFlushTimerId !== null) {
      clearTimeout(app.offscreenFlushTimerId);
      app.offscreenFlushTimerId = null;
    }
  }

  function flushWorkspacePanels(preSimDerived) {
    cancelOffscreenWorkspaceFlush();
    if (!app.state) return;
    app.offscreenPanelsDirty = false;
    const simDerived = preSimDerived || Engine.evaluateDerived(app.state);
    const isLiveView = app.viewMode === "live";
    const dispState = getDisplayState();
    const dispDerived = isLiveView ? Engine.evaluateDerived(dispState) : simDerived;

    renderLiveStatusToolbar(isLiveView ? dispDerived : null);
    renderGamePanels(simDerived);
    renderStatusStrip(dispDerived, dispState);
    renderDcsMotorBar(dispDerived, dispState);
    renderGuidedPanel(simDerived);
    renderCabinetInspector();
    renderLogs();
    renderSldPopover();
  }

  function render3dFullscreenInStageOverlay(simDerived) {
    // 3D 全屏态下仅同步屏内可见的 #room-game-hud 与全屏挂载的 #game-result-modal，屏外工作区延迟至单次 rAF 合批
    const isGameActive = app.mode === "game" && app.viewMode === "3d";
    const roomGameHud = document.getElementById("room-game-hud");
    if (roomGameHud) roomGameHud.hidden = !isGameActive;

    if (isGameActive) {
      const gSnap = buildGameSnapshot(simDerived);
      if (gSnap.active) {
        const rRound = document.getElementById("room-game-round");
        if (rRound) rRound.textContent = "第 " + gSnap.roundNo + " 关";
        const rTitle = document.getElementById("room-game-title");
        if (rTitle) rTitle.textContent = gSnap.code + " · " + gSnap.title;
        const rTimer = document.getElementById("room-game-timer");
        if (rTimer) rTimer.textContent = gSnap.timerText;
        const rProg = document.getElementById("room-game-progress");
        if (rProg) rProg.textContent = gSnap.progressText;
      }
    }

    if (app.game.modalOpen) {
      renderGamePanels(simDerived);
    } else {
      const modal = document.getElementById("game-result-modal");
      if (modal && !modal.hidden) modal.hidden = true;
    }
  }

  function scheduleOffscreenWorkspaceFlush() {
    app.offscreenPanelsDirty = true;
    if (app.offscreenFlushRafId !== null || app.offscreenFlushTimerId !== null) {
      return;
    }
    function runFlush() {
      app.offscreenFlushRafId = null;
      app.offscreenFlushTimerId = null;
      if (!app.offscreenPanelsDirty || !app.state) return;
      app.deferredFullscreenFlushes += 1;
      flushWorkspacePanels(null);
    }
    if (typeof window.requestAnimationFrame === "function") {
      app.offscreenFlushRafId = window.requestAnimationFrame(runFlush);
    } else {
      app.offscreenFlushTimerId = setTimeout(runFlush, 16);
    }
  }

  /**
   * 全量重绘 2D 视图并向 3D 配电间实时广播状态快照
   * - 3D 视图下彻底跳过隐藏的 2D #sld-canvas 重建（消除 900+ SVG 节点阻塞），切回 2D/实况视图时立即补刷
   * - 3D 全屏态下将屏外底部工作区 DOM 更新合批至单次 requestAnimationFrame，不阻塞当前 3D 交互帧
   */
  function renderAll(reason) {
    const simDerived = Engine.evaluateDerived(app.state);
    checkAndSettleGameRound(simDerived);

    const is3dView = app.viewMode === "3d";
    const isLiveView = app.viewMode === "live";

    const svg = document.getElementById("sld-canvas");
    if (svg) {
      if (is3dView) {
        svg.__alDeferredDirty = true;
        app.mainSldSkippedIn3d += 1;
      } else {
        const dispState = getDisplayState();
        const dispDerived = isLiveView ? Engine.evaluateDerived(dispState) : simDerived;
        const curStepIdx = getCurrentStepIndex(simDerived);
        const sc = getActiveScenario();
        const targetCabId =
          !isLiveView && app.mode === "guided" && curStepIdx >= 0 && curStepIdx < sc.steps.length
            ? sc.steps[curStepIdx].cabId
            : null;

        const mainSig = computeLiveSldSignature(
          app.selectedCabId,
          app.selectedMotorId,
          targetCabId,
          null,
          dispState,
          !isLiveView,
          app.viewMode
        );
        const hasNodes = Boolean(
          (svg.childNodes && svg.childNodes.length > 0) ||
            (svg.children && svg.children.length > 0)
        );
        if (!hasNodes || svg.__alDeferredDirty || svg.__alLiveSldSig !== mainSig) {
          Renderer.renderDiagram(svg, dispState, dispDerived, {
            selectedCabId: app.selectedCabId,
            selectedMotorId: app.selectedMotorId,
            targetCabId: targetCabId,
            alarmPoints: isLiveView ? {} : Object.assign({}, app.pointAlarms)
          });
          bindSvgNodeEvents(svg);
          svg.__alLiveSldSig = mainSig;
          svg.__alDeferredDirty = false;
          app.mainSldRenderCount += 1;
        }
      }
    }

    if (is3dFullscreenActive()) {
      render3dFullscreenInStageOverlay(simDerived);
      scheduleOffscreenWorkspaceFlush();
    } else {
      flushWorkspacePanels(simDerived);
    }

    notifySync(reason || "render", simDerived);
  }

  /**
   * 暴露给 3D 第一视角配电间的统一桥接接口 window.ALAppBridge
   */
  window.ALAppBridge = {
    getSnapshot: function () {
      return buildSnapshot();
    },
    dispatchAction: function (action) {
      return dispatchActionWithResult(action);
    },
    executeGuidedStep: function () {
      return executeActiveGuidedStep();
    },
    toggleTicketStep: function (stepIdx) {
      return toggleTicketStep(stepIdx);
    },
    getScenarios: function () {
      return getScenarioSummaryList();
    },
    selectCabinet: function (cabId, opts) {
      return selectCabinet(cabId, opts);
    },
    selectMotor: function (motorId, opts) {
      return selectMotor(motorId, opts);
    },
    resetPointAlarm: function (pointId, opts) {
      return resetPointAlarm(pointId, opts);
    },
    resetAlarm: function (pointId) {
      return resetAlarm(pointId);
    },
    getAlarmPoints: function () {
      const copy = {};
      Object.keys(app.pointAlarms).forEach(function (k) {
        copy[k] = Object.assign({}, app.pointAlarms[k]);
      });
      return copy;
    },
    renderLiveSldInto: function (svgEl, opts) {
      return renderLiveSldInto(svgEl, opts);
    },
    getPerfCounters: function () {
      return {
        mainSldRenderCount: app.mainSldRenderCount,
        handSldRenderCount: app.handSldRenderCount,
        handSldCacheHits: app.handSldCacheHits,
        mainSldSkippedIn3d: app.mainSldSkippedIn3d,
        deferredFullscreenFlushes: app.deferredFullscreenFlushes
      };
    },
    resetPerfCounters: function () {
      app.mainSldRenderCount = 0;
      app.handSldRenderCount = 0;
      app.handSldCacheHits = 0;
      app.mainSldSkippedIn3d = 0;
      app.deferredFullscreenFlushes = 0;
      return {
        mainSldRenderCount: 0,
        handSldRenderCount: 0,
        handSldCacheHits: 0,
        mainSldSkippedIn3d: 0,
        deferredFullscreenFlushes: 0
      };
    },
    setViewMode: function (viewMode) {
      const next =
        viewMode === "3d" ? "3d" : viewMode === "live" ? "live" : "2d";
      if (app.viewMode === next) return app.viewMode;
      closeSldPopover();
      applyViewModeDom(next);
      if (next === "live") {
        setFeedback(
          app.liveEditMode
            ? "实际运行状态校准编辑中：点击柜体修改状态后点击「保存状态」。"
            : "当前展示保存的工厂实际运行状态（与仿真沙盒完全隔离）。点击「修改状态」可校准保存，或点击「以此实况开局游戏」。",
          "info"
        );
      }
      renderAll("view");
      return app.viewMode;
    },
    getViewMode: function () {
      return app.viewMode;
    },
    loadScenario: function (idx) {
      loadScenario(Number(idx));
      return buildSnapshot();
    },
    resetScenario: function () {
      loadScenario(app.scenarioIdx);
      return buildSnapshot();
    },
    setSimMode: function (mode) {
      const next =
        mode === "sandbox" ? "sandbox" : mode === "game" ? "game" : "guided";
      app.mode = next;
      document.querySelectorAll('input[name="sim-mode"]').forEach(function (r) {
        r.checked = r.value === next;
      });
      if (app.viewMode === "live") {
        applyViewModeDom("2d");
      }
      if (next === "guided") {
        loadScenario(app.scenarioIdx);
      } else if (next === "sandbox") {
        const presetEl = document.getElementById("preset-select");
        loadSandboxPreset(presetEl ? presetEl.value : "normal");
      } else {
        startGame({ resetSession: true });
      }
      return buildSnapshot();
    },
    loadSandboxPreset: function (presetKey) {
      loadSandboxPreset(presetKey);
      return buildSnapshot();
    },
    startGame: function (opts) {
      return startGame(opts);
    },
    replayGameRound: function () {
      return replayGameRound();
    },
    nextGameRound: function (opts) {
      return nextGameRound(opts);
    },
    useGameHint: function () {
      return useGameHint();
    },
    exitGameMode: function () {
      return exitGameMode();
    },
    getLiveStatus: function () {
      return getLiveStatusObject();
    },
    refreshLiveStatus: function () {
      return refreshLiveStatusFromStore(false);
    },
    setLiveEditMode: function (enabled) {
      return setLiveEditMode(enabled);
    },
    saveLiveStatus: function (meta) {
      return saveLiveStatus(meta);
    },
    resetLiveStatusToDefault: function () {
      return resetLiveDraftToDefault();
    },
    launchGameFromLive: function () {
      return launchGameFromLiveStatus();
    },
    onSync: function (listener) {
      if (typeof listener !== "function") return function () {};
      syncListeners.push(listener);
      if (app.initialized && app.state) {
        try {
          listener(buildSnapshot(), "init");
        } catch (err) {
          console.error("[ALAppBridge] onSync init callback error:", err);
        }
      }
      return function unsubscribe() {
        const idx = syncListeners.indexOf(listener);
        if (idx >= 0) syncListeners.splice(idx, 1);
      };
    },
    onFeedback: function (listener) {
      if (typeof listener !== "function") return function () {};
      feedbackListeners.push(listener);
      return function unsubscribe() {
        const idx = feedbackListeners.indexOf(listener);
        if (idx >= 0) feedbackListeners.splice(idx, 1);
      };
    }
  };

  /**
   * 初始化填充下拉菜单与事件绑定
   */
  function initUI() {
    const scSelect = document.getElementById("scenario-select");
    if (scSelect) {
      const groups = {};
      Scenarios.forEach(function (sc, idx) {
        if (!groups[sc.group]) {
          const optGroup = document.createElement("optgroup");
          optGroup.label = sc.group;
          groups[sc.group] = optGroup;
          scSelect.appendChild(optGroup);
        }
        const opt = document.createElement("option");
        opt.value = String(idx);
        opt.textContent = sc.title;
        groups[sc.group].appendChild(opt);
      });

      scSelect.addEventListener("change", function () {
        loadScenario(Number(scSelect.value));
        returnFocusTo3dCanvasIfActive(scSelect);
      });
    }

    // 视图切换：一次系统图仿真 (2D) / 配电间第一视角 (3D) / 实际运行状态 (2D)
    document.querySelectorAll('input[name="view-mode"]').forEach(function (radio) {
      radio.addEventListener("change", function () {
        if (!radio.checked) return;
        window.ALAppBridge.setViewMode(radio.value);
        if (radio.value === "3d") {
          returnFocusTo3dCanvasIfActive(radio);
        }
      });
    });

    // 模式切换：引导模式 / 自由沙盒 / 突发事件游戏模式
    document.querySelectorAll('input[name="sim-mode"]').forEach(function (radio) {
      radio.addEventListener("change", function () {
        if (!radio.checked) return;
        window.ALAppBridge.setSimMode(radio.value);
        returnFocusTo3dCanvasIfActive(radio);
      });
    });

    // 实际运行状态工具栏事件绑定
    const liveRefreshBtn = document.getElementById("live-refresh-btn");
    if (liveRefreshBtn) {
      liveRefreshBtn.addEventListener("click", function () {
        refreshLiveStatusFromStore(false);
      });
    }
    const liveEditToggleBtn = document.getElementById("live-edit-toggle-btn");
    if (liveEditToggleBtn) {
      liveEditToggleBtn.addEventListener("click", function () {
        setLiveEditMode(!app.liveEditMode);
      });
    }
    const liveLaunchGameBtn = document.getElementById("live-launch-game-btn");
    if (liveLaunchGameBtn) {
      liveLaunchGameBtn.addEventListener("click", function () {
        launchGameFromLiveStatus();
      });
    }
    const liveSaveBtn = document.getElementById("live-save-btn");
    if (liveSaveBtn) {
      liveSaveBtn.addEventListener("click", function () {
        saveLiveStatus();
      });
    }
    const liveCancelBtn = document.getElementById("live-cancel-btn");
    if (liveCancelBtn) {
      liveCancelBtn.addEventListener("click", function () {
        setLiveEditMode(false);
      });
    }
    const liveResetDefaultBtn = document.getElementById("live-reset-default-btn");
    if (liveResetDefaultBtn) {
      liveResetDefaultBtn.addEventListener("click", function () {
        resetLiveDraftToDefault();
      });
    }

    // 突发事件游戏模式任务栏与结算评分弹窗按钮绑定
    const gameHintBtn = document.getElementById("game-hint-btn");
    if (gameHintBtn) {
      gameHintBtn.addEventListener("click", function (e) {
        useGameHint();
        returnFocusTo3dCanvasIfActive(e.currentTarget);
      });
    }
    const gameReplayInlineBtn = document.getElementById("game-replay-inline-btn");
    if (gameReplayInlineBtn) {
      gameReplayInlineBtn.addEventListener("click", function (e) {
        replayGameRound();
        returnFocusTo3dCanvasIfActive(e.currentTarget);
      });
    }
    const gameSkipBtn = document.getElementById("game-skip-btn");
    if (gameSkipBtn) {
      gameSkipBtn.addEventListener("click", function (e) {
        nextGameRound({ skipCurrent: true });
        returnFocusTo3dCanvasIfActive(e.currentTarget);
      });
    }
    const gameReplayBtn = document.getElementById("game-replay-btn");
    if (gameReplayBtn) {
      gameReplayBtn.addEventListener("click", function (e) {
        replayGameRound();
        returnFocusTo3dCanvasIfActive(e.currentTarget);
      });
    }
    const gameNextBtn = document.getElementById("game-next-btn");
    if (gameNextBtn) {
      gameNextBtn.addEventListener("click", function (e) {
        nextGameRound();
        returnFocusTo3dCanvasIfActive(e.currentTarget);
      });
    }
    const gameExitBtn = document.getElementById("game-exit-btn");
    if (gameExitBtn) {
      gameExitBtn.addEventListener("click", function () {
        exitGameMode();
      });
    }

    if (typeof document.addEventListener === "function") {
      document.addEventListener("fullscreenchange", function () {
        if (app.game.modalOpen) {
          const modal = document.getElementById("game-result-modal");
          const fsHost =
            document.fullscreenElement || document.webkitFullscreenElement || document.body;
          if (modal && fsHost && modal.parentNode !== fsHost && typeof fsHost.appendChild === "function") {
            fsHost.appendChild(modal);
          }
        }
        if (!is3dFullscreenActive() && app.offscreenPanelsDirty) {
          flushWorkspacePanels(null);
        }
      });
    }

    // 自由沙盒预设工况切换
    const presetSelect = document.getElementById("preset-select");
    if (presetSelect) {
      presetSelect.addEventListener("change", function (e) {
        if (app.mode === "sandbox") {
          loadSandboxPreset(e.target.value);
        }
        returnFocusTo3dCanvasIfActive(e.target);
      });
    }

    // 变频起动策略切换
    const vsiModeSelect = document.getElementById("vsi-mode-select");
    if (vsiModeSelect) {
      vsiModeSelect.addEventListener("change", function (e) {
        app.state.vsiTransferMode = e.target.value;
        addLog(
          "变频起动策略已设为: " +
            (e.target.value === "transfer" ? "软起至 50Hz 自动同期切工频" : "保持变频器持续带载"),
          false
        );
        notifySync("vsi_mode");
        returnFocusTo3dCanvasIfActive(e.target);
      });
    }

    // 引导操作票「执行当前步骤」按钮
    const execStepBtn = document.getElementById("exec-step-btn");
    if (execStepBtn) {
      execStepBtn.addEventListener("click", function (e) {
        executeActiveGuidedStep();
        returnFocusTo3dCanvasIfActive(e.currentTarget);
      });
    }

    // 重置当前操作票按钮
    const resetScenarioBtn = document.getElementById("reset-scenario-btn");
    if (resetScenarioBtn) {
      resetScenarioBtn.addEventListener("click", function (e) {
        loadScenario(app.scenarioIdx);
        returnFocusTo3dCanvasIfActive(e.currentTarget);
      });
    }

    // 视图缩放按钮
    const zoomInBtn = document.getElementById("zoom-in-btn");
    const zoomOutBtn = document.getElementById("zoom-out-btn");
    const zoomResetBtn = document.getElementById("zoom-reset-btn");
    function applyZoom() {
      const svg = document.getElementById("sld-canvas");
      if (svg) svg.style.width = Math.round(app.zoom * 100) + "%";
      if (zoomResetBtn) zoomResetBtn.textContent = Math.round(app.zoom * 100) + "%";
      positionSldPopover();
    }
    if (zoomInBtn) {
      zoomInBtn.addEventListener("click", function () {
        app.zoom = Math.min(1.5, Number((app.zoom + 0.15).toFixed(2)));
        applyZoom();
      });
    }
    if (zoomOutBtn) {
      zoomOutBtn.addEventListener("click", function () {
        app.zoom = Math.max(0.85, Number((app.zoom - 0.15).toFixed(2)));
        applyZoom();
      });
    }
    if (zoomResetBtn) {
      zoomResetBtn.addEventListener("click", function () {
        app.zoom = 1.0;
        applyZoom();
      });
    }

    // 点击一次图空白背景、横向滚动、按 Esc 或窗口缩放时管理 2D 就地操作浮窗
    const diagramViewport = document.getElementById("diagram-viewport");
    if (diagramViewport) {
      diagramViewport.addEventListener("click", function (e) {
        if (!app.popover.open) return;
        const target = e.target;
        if (target && typeof target.closest === "function") {
          if (target.closest(".sld-node") || target.closest("#sld-popover")) return;
        }
        closeSldPopover();
      });
      diagramViewport.addEventListener(
        "scroll",
        function () {
          if (app.popover.open && app.viewMode !== "3d") {
            positionSldPopover();
          }
        },
        { passive: true }
      );
    }

    window.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && app.popover.open && app.viewMode !== "3d") {
        closeSldPopover();
        return;
      }
      if (
        app.viewMode === "2d" &&
        hasAnyPointAlarm() &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        (e.code === "KeyR" || e.key === "r" || e.key === "R")
      ) {
        const ae = document.activeElement;
        const tag = ae ? ae.tagName : "";
        const isText =
          tag === "TEXTAREA" ||
          (tag === "INPUT" &&
            ["radio", "checkbox", "button", "submit", "reset"].indexOf(
              String(ae.type || "text").toLowerCase()
            ) < 0);
        if (!isText) {
          e.preventDefault();
          resetAlarm();
        }
      }
    });

    window.addEventListener("resize", function () {
      if (app.popover.open && app.viewMode !== "3d") {
        positionSldPopover();
      }
    });

    window.addEventListener(
      "scroll",
      function () {
        if (app.popover.open && app.viewMode !== "3d") {
          positionSldPopover();
        }
      },
      { passive: true }
    );

    ensureSavedPlantRecordInit();
    const store = getPlantStore();
    if (store && typeof store.loadGameStats === "function") {
      app.game.stats = store.loadGameStats();
    }

    app.initialized = true;
    loadScenario(0);
    refreshLiveStatusFromStore(true);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initUI);
  } else {
    initUI();
  }
})();
