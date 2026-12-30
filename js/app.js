(function () {
  "use strict";

  const Topology = window.ALTopology;
  const Engine = window.ALPowerEngine;
  const Scenarios = window.ALScenarios.SCENARIOS;
  const Renderer = window.ALDiagramRenderer;

  function getRoomLogic() {
    return window.ALRoomLogic || null;
  }

  const app = {
    mode: "guided", // "guided" | "sandbox"
    viewMode: "2d", // "2d" | "3d"
    scenarioIdx: 0,
    stepCursor: 0,
    confirmedChecks: {},
    selectedCabId: "G11",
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
    popover: {
      open: false,
      cabId: null,
      feedback: null
    }
  };

  const syncListeners = [];
  const feedbackListeners = [];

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

  /**
   * 加载指定操作票并初始化对应工况
   */
  function loadScenario(idx) {
    clearAllTimers();
    if (typeof idx === "number" && idx >= 0 && idx < Scenarios.length) {
      app.scenarioIdx = idx;
    }
    const scSelect = document.getElementById("scenario-select");
    if (scSelect && scSelect.value !== String(app.scenarioIdx)) {
      scSelect.value = String(app.scenarioIdx);
    }

    app.stepCursor = 0;
    app.confirmedChecks = {};
    app.popover.open = false;
    app.popover.cabId = null;
    app.popover.feedback = null;
    const sc = getActiveScenario();
    const keepTransferMode = app.state ? app.state.vsiTransferMode : "transfer";
    app.state = sc.initState(Engine);
    app.state.vsiTransferMode = keepTransferMode;

    const rl = getRoomLogic();
    if (rl) rl.resetRoomState(app.state);

    if (sc.steps.length > 0 && sc.steps[0].cabId) {
      app.selectedCabId = sc.steps[0].cabId;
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
    app.popover.open = false;
    app.popover.cabId = null;
    app.popover.feedback = null;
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
                app.selectedCabId = sc.steps[nextStepIdx].cabId;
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

    // 物理空间操作（前柜门开闭五防校验、PPE 个人防护核验、高压室观察照明灯、机械紧急分闸空按）
    if (
      action.type === "door" ||
      action.type === "toggleDoor" ||
      action.type === "ppe" ||
      action.type === "mvLight" ||
      action.type === "mechTripNoop"
    ) {
      if (!rl) {
        return { ok: false, msg: "3D 空间逻辑模块未加载。", level: "error", snapshot: buildSnapshot() };
      }
      const derivedNow = Engine.evaluateDerived(app.state);
      const physRes = rl.executePhysicalAction(app.state, derivedNow, action);
      if (!physRes.ok) {
        addLog("[闭锁拦截] " + physRes.msg, true);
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

    // 核心一次电气与五防联锁动作
    const res = Engine.executeAction(app.state, action);
    if (!res.ok) {
      addLog("[闭锁拦截] " + res.msg, true);
      setFeedback(res.msg, "error");
      emitFeedbackEvent(false, res.msg, "error", action);
      renderAll("action");
      return { ok: false, msg: res.msg, level: "error", snapshot: buildSnapshot() };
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

    // 若处于引导模式，自动选中下一步的目标柜体（若当前正在一次图浮窗内连续操作某柜，则保持当前选中柜不变以免打断操作）
    if (app.mode === "guided" && !app.popover.open) {
      const derivedAfter = Engine.evaluateDerived(app.state);
      const nextStepIdx = getCurrentStepIndex(derivedAfter);
      const sc = getActiveScenario();
      if (nextStepIdx >= 0 && nextStepIdx < sc.steps.length && sc.steps[nextStepIdx].cabId) {
        app.selectedCabId = sc.steps[nextStepIdx].cabId;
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
        const failMsg = "核对未通过：当前设备状态与步骤要求不一致，请先检查对应开关柜状态。";
        setFeedback(failMsg, "error");
        emitFeedbackEvent(false, failMsg, "error", { type: "guidedCheck", cabId: step.cabId });
        return { ok: false, msg: failMsg, level: "error", snapshot: buildSnapshot(derived) };
      }
      app.confirmedChecks[curIdx] = true;
      const okMsg = "核对确认完成: " + step.text;
      addLog("已核对确认: " + step.text, false);
      setFeedback(okMsg, "success");
      emitFeedbackEvent(true, okMsg, "success", { type: "guidedCheck", cabId: step.cabId });

      const nextIdx = getCurrentStepIndex(Engine.evaluateDerived(app.state));
      if (nextIdx < sc.steps.length && sc.steps[nextIdx].cabId) {
        app.selectedCabId = sc.steps[nextIdx].cabId;
      }
      renderAll("guided_check");
      return { ok: true, msg: okMsg, level: "success", snapshot: buildSnapshot() };
    } else if (step.action) {
      return dispatchActionWithResult(step.action);
    }

    return { ok: false, msg: "当前步骤无可执行指令。", level: "warn", snapshot: buildSnapshot(derived) };
  }

  /**
   * 渲染底部状态摘要条
   */
  function renderStatusStrip(derived) {
    const el10kV = document.getElementById("stat-10kv-mode");
    const elBzt = document.getElementById("stat-bzt");
    const elVsi1 = document.getElementById("stat-vsi1");
    const elComp = document.getElementById("stat-compressors");
    const elTcn = document.getElementById("stat-tcn");
    if (!el10kV || !elBzt || !elVsi1 || !elComp || !elTcn) return;

    el10kV.textContent = derived.mode10kV;
    el10kV.className = "status-value " + (derived.bus1.live && derived.bus2.live && derived.bus3.live ? "is-live" : "is-warn");

    const tieHotStandby =
      app.state.bztLink &&
      app.state.cabinets.G07.truck === "work" &&
      app.state.cabinets.G10.truck === "work";
    if (derived.tie12Conducting || derived.tie23Conducting) {
      elBzt.textContent = derived.tie12Conducting ? "G10 母联合闸供电中" : "G16 母联合闸供电中";
      elBzt.className = "status-value is-live";
    } else if (tieHotStandby) {
      elBzt.textContent = "热备 · BZT已投用";
      elBzt.className = "status-value is-safe";
    } else {
      elBzt.textContent = app.state.bztLink ? "母联未就绪" : "BZTLINK压板已退出";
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
    if (!panel) return;

    if (app.mode !== "guided") {
      panel.hidden = true;
      if (sandboxWrap) sandboxWrap.hidden = false;
      return;
    }
    panel.hidden = false;
    if (sandboxWrap) sandboxWrap.hidden = true;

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
      li.className = "step-item" + (isDone ? " is-done" : "") + (isActive ? " is-active" : "");

      const numSpan = document.createElement("span");
      numSpan.className = "step-num";
      numSpan.textContent = isDone ? "✓" : i + 1 + ".";

      const txtSpan = document.createElement("span");
      txtSpan.textContent = "[" + st.cabId + "] " + st.text;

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
    if (!meta) return;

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
      btn.disabled = Boolean(disabled);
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
      const isLive = app.state.sources[id];
      addControlRow(
        "外部进线电压",
        isLive ? "正常 10.2kV" : "失压 (<25%)",
        isLive ? "val-closed" : "val-warn",
        isLive ? "模拟市电失压" : "恢复正常市电",
        function () {
          dispatchUserAction({ type: "source", cabId: id, target: !isLive });
        }
      );
      return;
    }

    const cab = app.state.cabinets[id];
    if (!cab) return;

    // 1. 断路器分合闸
    if (meta.hasBreaker) {
      const isClosed = cab.breaker === "closed";
      addControlRow(
        "断路器开关",
        isClosed ? "合闸位" : "分闸位",
        isClosed ? "val-closed" : "val-open",
        isClosed ? "执行分闸" : "执行合闸",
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
      const holder = app.state.vsi1KeyHolder;
      if (holder === id) {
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
      const bztOn = app.state.bztLink;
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
    if (rl && !meta.decommissioned) {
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
   * 统一选中目标开关柜并广播同步
   */
  function selectCabinet(cabId, opts) {
    if (!cabId || !Topology.CABINET_CATALOG[cabId]) return false;
    const prev = app.selectedCabId;
    app.selectedCabId = cabId;
    if (opts && opts.silent && prev === cabId) {
      return true;
    }
    const reason = opts && opts.source === "3d" ? "select_3d" : "select";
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

      const fb = document.createElement("div");
      fb.className = "sld-popover-feedback";
      fb.id = "sld-popover-feedback";
      fb.hidden = true;

      const rows = document.createElement("div");
      rows.className = "sld-popover-rows";
      rows.id = "sld-popover-rows";

      pop.appendChild(head);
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
    app.popover.cabId = null;
    app.popover.feedback = null;
    const pop = document.getElementById("sld-popover");
    if (pop) pop.hidden = true;
    return wasOpen;
  }

  function openSldPopover(cabId) {
    if (!cabId || !Topology.CABINET_CATALOG[cabId] || app.viewMode === "3d") return;
    if (app.popover.cabId !== cabId) {
      app.popover.feedback = null;
    }
    app.popover.open = true;
    app.popover.cabId = cabId;
    app.selectedCabId = cabId;
    renderAll("select_2d_popover");
  }

  function positionSldPopover() {
    const pop = document.getElementById("sld-popover");
    if (!pop || pop.hidden || !app.popover.open || !app.popover.cabId) return;

    const svg = document.getElementById("sld-canvas");
    const host =
      document.getElementById("diagram-viewport-wrap") ||
      pop.offsetParent ||
      document.getElementById("diagram-viewport");
    if (!svg || !host) return;

    const node = svg.querySelector('.sld-node[data-cab-id="' + app.popover.cabId + '"]');
    if (!node) return;

    const hostRect = host.getBoundingClientRect();
    const nodeRect = node.getBoundingClientRect();
    if (hostRect.width <= 0 || nodeRect.width <= 0) return;

    const popW = pop.offsetWidth || 316;
    const popH = pop.offsetHeight || 220;
    const scrollX = host.scrollLeft || 0;
    const scrollY = host.scrollTop || 0;
    const visW = host.clientWidth || hostRect.width;
    const visH = host.clientHeight || hostRect.height;

    const minLeft = scrollX + 10;
    const maxLeft = Math.max(minLeft, scrollX + visW - popW - 10);
    const minTop = scrollY + 10;
    const maxTop = Math.max(minTop, scrollY + visH - popH - 10);

    const nodeLeft = nodeRect.left - hostRect.left + scrollX;
    const nodeRight = nodeRect.right - hostRect.left + scrollX;
    const nodeTop = nodeRect.top - hostRect.top + scrollY;

    // 优先紧贴柜体右侧 12px，若靠近右侧边界则自动翻至柜体左侧 12px，并严格钳制在可视区域内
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

    if (!app.popover.open || !app.popover.cabId || app.viewMode === "3d") {
      pop.hidden = true;
      return;
    }

    const id = app.popover.cabId;
    const meta = Topology.CABINET_CATALOG[id];
    if (!meta) {
      pop.hidden = true;
      return;
    }

    const titleEl = document.getElementById("sld-popover-title");
    const subEl = document.getElementById("sld-popover-sub");
    const fbEl = document.getElementById("sld-popover-feedback");
    const rowsEl = document.getElementById("sld-popover-rows");
    if (!titleEl || !subEl || !fbEl || !rowsEl) return;

    titleEl.textContent = meta.code + " · " + meta.name;

    const cab = app.state.cabinets[id];
    if (meta.kind === "source") {
      subEl.textContent =
        meta.section + " · " + (app.state.sources[id] ? "市电正常 10.2kV" : "市电失压 (<25%)");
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

    // 内联五防闭锁与操作结果反馈条
    fbEl.className = "sld-popover-feedback";
    const fbData =
      app.popover.feedback ||
      (meta.decommissioned
        ? { text: "原下游 APSA 设备已拆走退运，本柜锁定在试验位分闸状态。", level: "warn" }
        : null);
    if (fbData && fbData.text) {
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
      btn.disabled = Boolean(disabled);
      btn.addEventListener("click", function (e) {
        e.stopPropagation();
        onClick();
      });

      row.appendChild(info);
      row.appendChild(btn);
      rowsEl.appendChild(row);
    }

    if (meta.kind === "source") {
      const isLive = Boolean(app.state.sources[id]);
      addPopRow(
        "外部进线电源",
        isLive ? "正常 10.2kV" : "失压 (<25%)",
        isLive ? "val-closed" : "val-warn",
        isLive ? "模拟市电失压" : "恢复正常市电",
        "source",
        function () {
          dispatchUserAction({ type: "source", cabId: id, target: !isLive });
        },
        false
      );
    } else if (cab) {
      if (meta.hasBreaker) {
        const isClosed = cab.breaker === "closed";
        addPopRow(
          "断路器开关",
          isClosed ? "合闸位" : "分闸位",
          isClosed ? "val-closed" : "val-open",
          isClosed ? "执行分闸" : "执行合闸",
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
        const holder = app.state.vsi1KeyHolder;
        if (holder === id) {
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
        const bztOn = Boolean(app.state.bztLink);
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
   * 计算一次系统图渲染脏签名（电气状态 + 选中柜 + 操作票目标柜 + 3D 玩家站位柜），未变化时 0ms 跳过重绘
   */
  function computeLiveSldSignature(selectedCabId, targetCabId, playerCabId) {
    const s = app.state;
    if (!s) return "";
    const parts = [
      app.mode,
      app.scenarioIdx,
      selectedCabId || "-",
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
    return parts.join("|");
  }

  function ensureBlueprintSvgDelegation(svgEl) {
    if (!svgEl || svgEl.__alBlueprintBound) return;
    svgEl.__alBlueprintBound = true;

    function findCabNode(target) {
      let cur = target;
      while (cur && cur !== svgEl) {
        if (cur.getAttribute && cur.getAttribute("data-cab-id")) {
          const cls = cur.getAttribute("class") || "";
          if (cls.indexOf("sld-node") >= 0) return cur;
        }
        cur = cur.parentNode;
      }
      return null;
    }

    function handleActivate(e) {
      if (svgEl.__alInteractive === false) return;
      const node = findCabNode(e && e.target);
      if (!node) return;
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
        const node = findCabNode(e && e.target);
        if (!node) return;
        e.preventDefault();
        handleActivate(e);
      }
    });
  }

  /**
   * 将实时红/灰一次系统图渲染到任意外部 SVG 容器（供 3D 第一视角手持实时图纸调用）
   * - 内置脏签名缓存：仅当一次电气状态、选中柜、操作票目标柜或 playerCabId 变化时才更新 SVG DOM
   * - 支持点击/键盘激活手持图纸上的任意开关柜节点直接同步选中（可通过 opts.interactive 控制半举/放大态行为）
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
    svgEl.__alLastOpts = {
      playerCabId: playerCabId,
      interactive: svgEl.__alInteractive,
      onSelectCabinet: svgEl.__alOnSelectCabinet
    };
    ensureBlueprintSvgDelegation(svgEl);

    const sig = computeLiveSldSignature(selectedCabId, targetCabId, playerCabId);
    const hasChildren = Boolean(
      (svgEl.childNodes && svgEl.childNodes.length > 0) ||
        (svgEl.children && svgEl.children.length > 0)
    );
    if (!options.force && hasChildren && svgEl.__alLiveSldSig === sig) {
      return {
        rendered: false,
        cached: true,
        signature: sig,
        playerCabId: playerCabId,
        selectedCabId: selectedCabId,
        targetCabId: targetCabId
      };
    }

    derived = derived || Engine.evaluateDerived(app.state);
    Renderer.renderDiagram(svgEl, app.state, derived, {
      selectedCabId: selectedCabId,
      targetCabId: targetCabId,
      playerCabId: playerCabId
    });
    svgEl.__alLiveSldSig = sig;

    return {
      rendered: true,
      cached: false,
      signature: sig,
      playerCabId: playerCabId,
      selectedCabId: selectedCabId,
      targetCabId: targetCabId
    };
  }

  /**
   * 全量重绘 2D 视图并向 3D 配电间实时广播状态快照
   */
  function renderAll(reason) {
    const derived = Engine.evaluateDerived(app.state);
    const curStepIdx = getCurrentStepIndex(derived);
    const sc = getActiveScenario();
    const targetCabId =
      app.mode === "guided" && curStepIdx >= 0 && curStepIdx < sc.steps.length
        ? sc.steps[curStepIdx].cabId
        : null;

    const svg = document.getElementById("sld-canvas");
    if (svg) {
      const mainSig = computeLiveSldSignature(app.selectedCabId, targetCabId, null);
      const hasNodes = Boolean(
        (svg.childNodes && svg.childNodes.length > 0) ||
          (svg.children && svg.children.length > 0)
      );
      if (!hasNodes || svg.__alLiveSldSig !== mainSig) {
        Renderer.renderDiagram(svg, app.state, derived, {
          selectedCabId: app.selectedCabId,
          targetCabId: targetCabId
        });
        bindSvgNodeEvents(svg);
        svg.__alLiveSldSig = mainSig;
      }
    }

    renderStatusStrip(derived);
    renderGuidedPanel(derived);
    renderCabinetInspector();
    renderLogs();
    renderSldPopover();

    notifySync(reason || "render", derived);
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
    selectCabinet: function (cabId, opts) {
      return selectCabinet(cabId, opts);
    },
    renderLiveSldInto: function (svgEl, opts) {
      return renderLiveSldInto(svgEl, opts);
    },
    setViewMode: function (viewMode) {
      const next = viewMode === "3d" ? "3d" : "2d";
      if (app.viewMode === next) return app.viewMode;
      app.viewMode = next;
      const vpWrap = document.getElementById("diagram-viewport-wrap");
      if (vpWrap) vpWrap.hidden = next === "3d";
      if (next === "3d") {
        closeSldPopover();
      }
      renderCabinetInspector();
      notifySync("view");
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
      const next = mode === "sandbox" ? "sandbox" : "guided";
      app.mode = next;
      document.querySelectorAll('input[name="sim-mode"]').forEach(function (r) {
        r.checked = r.value === next;
      });
      if (next === "guided") {
        loadScenario(app.scenarioIdx);
      } else {
        const presetEl = document.getElementById("preset-select");
        loadSandboxPreset(presetEl ? presetEl.value : "normal");
      }
      return buildSnapshot();
    },
    loadSandboxPreset: function (presetKey) {
      loadSandboxPreset(presetKey);
      return buildSnapshot();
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

    // 模式切换：引导模式 vs 自由沙盒
    document.querySelectorAll('input[name="sim-mode"]').forEach(function (radio) {
      radio.addEventListener("change", function () {
        if (!radio.checked) return;
        app.mode = radio.value;
        if (app.mode === "guided") {
          loadScenario(app.scenarioIdx);
        } else {
          const presetEl = document.getElementById("preset-select");
          loadSandboxPreset(presetEl ? presetEl.value : "normal");
        }
        returnFocusTo3dCanvasIfActive(radio);
      });
    });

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
          if (app.popover.open && app.viewMode === "2d") {
            positionSldPopover();
          }
        },
        { passive: true }
      );
    }

    window.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && app.popover.open && app.viewMode === "2d") {
        closeSldPopover();
      }
    });

    window.addEventListener("resize", function () {
      if (app.popover.open && app.viewMode === "2d") {
        positionSldPopover();
      }
    });

    app.initialized = true;
    loadScenario(0);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initUI);
  } else {
    initUI();
  }
})();
