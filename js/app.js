(function () {
  "use strict";

  const Topology = window.ALTopology;
  const Engine = window.ALPowerEngine;
  const Scenarios = window.ALScenarios.SCENARIOS;
  const Renderer = window.ALDiagramRenderer;

  const app = {
    mode: "guided", // "guided" | "sandbox"
    scenarioIdx: 0,
    stepCursor: 0,
    confirmedChecks: {},
    selectedCabId: "G11",
    zoom: 1.0,
    state: null,
    timers: [],
    logs: []
  };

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

  function setFeedback(text, level) {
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
   * 加载指定操作票并初始化对应工况
   */
  function loadScenario(idx) {
    clearAllTimers();
    app.scenarioIdx = idx;
    app.stepCursor = 0;
    app.confirmedChecks = {};
    const sc = getActiveScenario();
    const keepTransferMode = app.state ? app.state.vsiTransferMode : "transfer";
    app.state = sc.initState(Engine);
    app.state.vsiTransferMode = keepTransferMode;

    if (sc.steps.length > 0 && sc.steps[0].cabId) {
      app.selectedCabId = sc.steps[0].cabId;
    }
    addLog("已载入操作票: " + sc.title, false);
    setFeedback("已按本票初始工况就绪。可点击右侧「执行当前步骤」，或直接在一次图上点击高亮柜体操作。", "info");
    renderAll();
  }

  /**
   * 加载自由沙盒预设工况
   */
  function loadSandboxPreset(presetKey) {
    clearAllTimers();
    const keepTransferMode = app.state ? app.state.vsiTransferMode : "transfer";
    app.state = Engine.createPresetState(presetKey);
    app.state.vsiTransferMode = keepTransferMode;
    addLog("沙盒已切换至预设工况: " + presetKey, false);
    setFeedback("自由倒闸沙盒已就绪。所有高压五防、防合环、单路带两段母线及 2选1 措施锁实时生效。", "info");
    renderAll();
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
            renderAll();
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
        }
      }
      renderAll();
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
      setFeedback("备自投串联快切中: 已分断失压进线 " + plan.tripCab + "，准备合上母联 " + plan.closeTie + "...", "warn");
      renderAll();

      const t2 = setTimeout(function () {
        const res = Engine.executeAction(app.state, {
          type: "breaker",
          cabId: plan.closeTie,
          target: "closed"
        });
        if (res.ok) {
          const doneMsg =
            "备自投动作完成 (2/2): 母联 " +
            plan.closeTie +
            " 自动合闸！失压母线段及下游 0.4kV 变压器已由相邻母线恢复供电。";
          addLog(doneMsg, false);
          setFeedback(doneMsg, "success");
        } else {
          addLog("备自投闭锁终止: " + res.msg, true);
          setFeedback(res.msg, "error");
        }
        renderAll();
      }, 520);
      app.timers.push(t2);
    }, 480);
    app.timers.push(t1);
  }

  /**
   * 统一分发执行操作指令
   */
  function dispatchUserAction(action) {
    const res = Engine.executeAction(app.state, action);
    if (!res.ok) {
      addLog("[闭锁拦截] " + res.msg, true);
      setFeedback(res.msg, "error");
      renderAll();
      return false;
    }

    addLog(res.msg, false);
    setFeedback(res.msg, "success");

    if (res.vsiStartTask) {
      startVsiRampSequence(res.vsiStartTask);
    }

    if (res.triggerBztCheck) {
      const plan = Engine.evaluateBztPlan(app.state, res.triggerBztCheck);
      if (plan) {
        startBztAutoSequence(plan);
      }
    }

    // 若处于引导模式，自动选中下一步的目标柜体
    if (app.mode === "guided") {
      const derivedAfter = Engine.evaluateDerived(app.state);
      const nextStepIdx = getCurrentStepIndex(derivedAfter);
      const sc = getActiveScenario();
      if (nextStepIdx >= 0 && nextStepIdx < sc.steps.length && sc.steps[nextStepIdx].cabId) {
        app.selectedCabId = sc.steps[nextStepIdx].cabId;
      }
    }

    renderAll();
    return true;
  }

  /**
   * 渲染顶部状态摘要条
   */
  function renderStatusStrip(derived) {
    const el10kV = document.getElementById("stat-10kv-mode");
    const elBzt = document.getElementById("stat-bzt");
    const elVsi1 = document.getElementById("stat-vsi1");
    const elComp = document.getElementById("stat-compressors");
    const elTcn = document.getElementById("stat-tcn");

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
   * 渲染右侧引导操作票面板
   */
  function renderGuidedPanel(derived) {
    const panel = document.getElementById("guided-panel");
    const sandboxWrap = document.getElementById("sandbox-preset-wrap");

    if (app.mode !== "guided") {
      panel.hidden = true;
      sandboxWrap.hidden = false;
      return;
    }
    panel.hidden = false;
    sandboxWrap.hidden = true;

    const sc = getActiveScenario();
    document.getElementById("scenario-desc").textContent = sc.desc;

    const listEl = document.getElementById("step-checklist");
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
          app.selectedCabId = st.cabId;
          renderAll();
        }
      });
      listEl.appendChild(li);
    });

    const execBtn = document.getElementById("exec-step-btn");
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
      btn.addEventListener("click", onClick);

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
        }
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
        }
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
            app.selectedCabId = holder;
            setFeedback("已跳转至 " + holder + " 柜：请先确认开关分位、手车摇至试验位后施锁取匙。", "warn");
            renderAll();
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
        }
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
  }

  /**
   * 渲染操作日志列表
   */
  function renderLogs() {
    const ul = document.getElementById("op-log-list");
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
   * 渲染底部 31 面设备对照检索表及其实时状态
   */
  function renderSpecTable() {
    const filterVal = document.getElementById("table-filter").value;
    const tbody = document.getElementById("spec-table-body");
    tbody.innerHTML = "";

    Topology.ORDERED_TABLE_IDS.forEach(function (id) {
      const meta = Topology.CABINET_CATALOG[id];
      if (filterVal !== "ALL" && meta.section !== filterVal) return;

      const cab = app.state.cabinets[id];
      const tr = document.createElement("tr");
      tr.style.cursor = "pointer";
      tr.title = "点击在上方一次系统图中定位 " + meta.code;

      let stateText = cab.truck === "work" ? "工作位" : "试验位";
      let stateColor = cab.truck === "work" ? "#0f1d2e" : "#b45309";
      if (meta.hasBreaker) {
        stateText += cab.breaker === "closed" ? " · 合闸" : " · 分闸";
        stateColor = cab.breaker === "closed" ? "#c92a2a" : "#1b7a43";
      }
      if (cab.earth === "closed" || cab.groundWire) {
        stateText += " · 已接地";
        stateColor = "#b45309";
      }
      if (meta.hasTwoOfOneLock && app.state.vsi1KeyHolder !== id) {
        stateText += " · 2选1闭锁";
      }
      if (meta.decommissioned) {
        stateText += " · 已拆退运";
        stateColor = "#52637a";
      }

      const cells = [
        meta.code,
        meta.drawingCode,
        meta.section,
        meta.name,
        meta.switchModel,
        (meta.relay || "") + " / " + (meta.cable || "")
      ];

      cells.forEach(function (val, idx) {
        const td = document.createElement("td");
        if (idx === 0) td.style.fontWeight = "700";
        td.textContent = val;
        tr.appendChild(td);
      });

      const statusTd = document.createElement("td");
      statusTd.textContent = stateText;
      statusTd.style.fontWeight = "700";
      statusTd.style.color = stateColor;
      tr.appendChild(statusTd);

      tr.addEventListener("click", function () {
        app.selectedCabId = id;
        renderAll();
        document.getElementById("simulator").scrollIntoView({ behavior: "smooth" });
      });

      tbody.appendChild(tr);
    });
  }

  /**
   * 绑定 SVG 内各开关柜节点的点击与键盘选择事件
   */
  function bindSvgNodeEvents(svg) {
    const nodes = svg.querySelectorAll(".sld-node");
    nodes.forEach(function (node) {
      function selectNode() {
        const cid = node.getAttribute("data-cab-id");
        if (cid) {
          app.selectedCabId = cid;
          renderAll();
        }
      }
      node.addEventListener("click", selectNode);
      node.addEventListener("keydown", function (e) {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          selectNode();
        }
      });
    });
  }

  /**
   * 全量重绘视图
   */
  function renderAll() {
    const derived = Engine.evaluateDerived(app.state);
    const curStepIdx = getCurrentStepIndex(derived);
    const sc = getActiveScenario();
    const targetCabId =
      app.mode === "guided" && curStepIdx >= 0 && curStepIdx < sc.steps.length
        ? sc.steps[curStepIdx].cabId
        : null;

    const svg = document.getElementById("sld-canvas");
    Renderer.renderDiagram(svg, app.state, derived, {
      selectedCabId: app.selectedCabId,
      targetCabId: targetCabId
    });
    bindSvgNodeEvents(svg);

    renderStatusStrip(derived);
    renderGuidedPanel(derived);
    renderCabinetInspector();
    renderLogs();
    renderSpecTable();
  }

  // ==================== 变频器「一带二」交互式四阶段图解 ====================
  const VSI_STAGES = [
    {
      title: "阶段 1：由 I段 G04 供电，软起动 1#空压机 C01.1",
      body: "2选1 钥匙插在 I段 G04（II段 G12 被机械锁死在试验位，杜绝 I、II段合环）。操作员合上 G04 后，1#变频器得电并通过切换柜 BH01 → BH02 拖动 C01.1 从 0Hz 平滑升频至 50Hz，避免 3900kW 电机直起冲击电网。",
      bullets: [
        "G04 (I段变频进线): 工作位 · 合闸送电",
        "BH02 (1#VSI出线1): 合闸输出 0 → 50Hz 变频电源至 C01.1",
        "G03 (C01.1工频柜): 工作位 · 分闸待同期；G12 锁定在试验位"
      ],
      g03: false,
      g04: true,
      bh02: true,
      g12: false,
      bh03: false,
      g11: false,
      keyAt: "G04",
      c1Text: "变频软起 0→50Hz",
      c1Mode: "vsi",
      c2Text: "停机待命",
      c2Mode: "off"
    },
    {
      title: "阶段 2：50Hz 同频同相并网，C01.1 切入 G03 工频运行",
      body: "当 1#变频器将 C01.1 带至 50Hz 时，BH01 柜内同期 PT 与 I段母线 PT 核对相位一致，自动合上工频柜 G03 接管 C01.1，随后自动分断 BH02 与 G04。此时 C01.1 转由 I段母线长期工频供电，1#变频器空出退回热备用！",
      bullets: [
        "G03 (C01.1工频柜): 合闸接管 3900kW 长期运行",
        "G04 与 BH02: 自动分闸退出，G04 手车留在工作位（即应急表所称「变频在 C01.1 备用」）",
        "1#变频器现已完全空闲，随时可重起 C01.1 或倒钥匙去起 C01.2"
      ],
      g03: true,
      g04: false,
      bh02: false,
      g12: false,
      bh03: false,
      g11: false,
      keyAt: "G04",
      c1Text: "工频运行 50Hz",
      c1Mode: "dol",
      c2Text: "停机待起动",
      c2Mode: "off"
    },
    {
      title: "阶段 3：取出 2选1 钥匙解锁 II段 G12，软起 2#空压机 C01.2",
      body: "保持 C01.1 在 G03 工频运行不受影响！将分闸状态的 G04 手车摇至试验位，施锁取出全站唯一的「2选1措施锁钥匙」，插入 II段 G12 解锁并摇至工作位合闸。1#变频器改吃 II段电源（与 G11 同源同相），经 BH03 软起 C01.2。",
      bullets: [
        "为什么必须换吃 II段电源？因为 C01.2 最终要切入 II段工频柜 G11，变频器必须取 II段母线作为同频同相基准",
        "G04 锁死在试验位，G12 合闸 + BH03 合闸拖动 C01.2 升速",
        "C01.1 全程在 I段 G03 正常供气，毫无中断"
      ],
      g03: true,
      g04: false,
      bh02: false,
      g12: true,
      bh03: true,
      g11: false,
      keyAt: "G12",
      c1Text: "工频运行 50Hz",
      c1Mode: "dol",
      c2Text: "变频软起 0→50Hz",
      c2Mode: "vsi"
    },
    {
      title: "阶段 4：双机同时工频运行，1#变频器在 C01.2 热备用",
      body: "C01.2 升至 50Hz 同期后合上 G11 切入 II段工频运行，BH03 与 G12 自动分闸退回热备用（G12 手车留在工作位、开关分位）。这就是一套变频器能够让两台 3900kW 空压机同时满载运行的完整闭环。",
      bullets: [
        "C01.1 经 I段 G03 工频运行，C01.2 经 II段 G11 工频运行（两机同时供气）",
        "G12 手车在工作位、开关分位（即应急表所称「变频在 C01.2 备用」）",
        "若此时 C01.2 跳闸可直接合 G12 重起；若 C01.1 跳闸则需按阶段 3 反方向把 2选1 钥匙倒回 G04 重起"
      ],
      g03: true,
      g04: false,
      bh02: false,
      g12: false,
      bh03: false,
      g11: true,
      keyAt: "G12",
      c1Text: "工频运行 50Hz",
      c1Mode: "dol",
      c2Text: "工频运行 50Hz",
      c2Mode: "dol"
    }
  ];

  function renderVsiMiniStage(stepIdx) {
    const st = VSI_STAGES[stepIdx];
    document.getElementById("vsi-step-title").textContent = st.title;
    document.getElementById("vsi-step-body").textContent = st.body;
    const ul = document.getElementById("vsi-step-bullets");
    ul.innerHTML = "";
    st.bullets.forEach(function (b) {
      const li = document.createElement("li");
      li.textContent = b;
      ul.appendChild(li);
    });

    const svg = document.getElementById("vsi-mini-diagram");
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    const NS = "http://www.w3.org/2000/svg";
    function sEl(tag, attrs, txt) {
      const n = document.createElementNS(NS, tag);
      Object.keys(attrs).forEach(function (k) {
        n.setAttribute(k, String(attrs[k]));
      });
      if (txt) n.textContent = txt;
      return n;
    }

    const cLive = "#c92a2a";
    const cVsi = "#0066b3";
    const cOpen = "#1b7a43";
    const cDead = "#94a3b8";
    const cWarn = "#b45309";

    // I段与II段10kV母线
    svg.appendChild(sEl("line", { x1: 40, y1: 36, x2: 295, y2: 36, stroke: cLive, "stroke-width": 5 }));
    svg.appendChild(sEl("text", { x: 45, y: 24, "font-size": 12, "font-weight": 700, fill: cLive }, "10kV I段母线 (带电)"));
    svg.appendChild(sEl("line", { x1: 385, y1: 36, x2: 640, y2: 36, stroke: cLive, "stroke-width": 5 }));
    svg.appendChild(sEl("text", { x: 390, y: 24, "font-size": 12, "font-weight": 700, fill: cLive }, "10kV II段母线 (带电)"));

    // 连线
    svg.appendChild(sEl("line", { x1: 110, y1: 36, x2: 110, y2: 246, stroke: st.g03 ? cLive : cDead, "stroke-width": 2.6 }));
    svg.appendChild(sEl("polyline", { points: "240,36 240,145 290,145", fill: "none", stroke: st.g04 ? cVsi : cDead, "stroke-width": 2.6 }));
    svg.appendChild(sEl("polyline", { points: "440,36 440,145 390,145", fill: "none", stroke: st.g12 ? cVsi : cDead, "stroke-width": 2.6 }));
    svg.appendChild(sEl("line", { x1: 570, y1: 36, x2: 570, y2: 246, stroke: st.g11 ? cLive : cDead, "stroke-width": 2.6 }));

    // 1#变频器 -> BH02/BH03 -> 电机
    const vsiActive = st.g04 || st.g12;
    svg.appendChild(sEl("line", { x1: 340, y1: 166, x2: 340, y2: 186, stroke: vsiActive ? cVsi : cDead, "stroke-width": 2.6 }));
    svg.appendChild(sEl("polyline", { points: "340,186 265,186 265,264 175,264", fill: "none", stroke: st.bh02 ? cVsi : cDead, "stroke-width": 2.6 }));
    svg.appendChild(sEl("polyline", { points: "340,186 415,186 415,264 505,264", fill: "none", stroke: st.bh03 ? cVsi : cDead, "stroke-width": 2.6 }));

    // 2选1钥匙联锁横线
    svg.appendChild(sEl("line", { x1: 240, y1: 86, x2: 440, y2: 86, stroke: cWarn, "stroke-width": 1.4, "stroke-dasharray": "4 3" }));
    svg.appendChild(sEl("rect", { x: 288, y: 74, width: 104, height: 22, rx: 4, fill: "#fffbeb", stroke: cWarn }));
    svg.appendChild(sEl("text", { x: 340, y: 89, "text-anchor": "middle", "font-size": 10.5, "font-weight": 700, fill: cWarn }, "钥匙在 " + st.keyAt));

    function miniBox(cx, cy, label, closed, isVsi, subTxt) {
      const col = closed ? (isVsi ? cVsi : cLive) : cOpen;
      svg.appendChild(sEl("rect", { x: cx - 44, y: cy - 20, width: 88, height: 40, rx: 4, fill: "#ffffff", stroke: closed ? col : "#94a3b8", "stroke-width": 1.6 }));
      svg.appendChild(sEl("text", { x: cx, y: cy - 4, "text-anchor": "middle", "font-size": 11, "font-weight": 700, fill: "#0f1d2e" }, label));
      svg.appendChild(sEl("text", { x: cx, y: cy + 12, "text-anchor": "middle", "font-size": 10, "font-weight": 700, fill: subTxt.indexOf("闭锁") >= 0 ? cWarn : col }, subTxt));
    }

    miniBox(110, 86, "G03 工频柜", st.g03, false, st.g03 ? "合闸运行" : "分闸");
    miniBox(240, 86, "G04 变频I段", st.g04, true, st.keyAt !== "G04" ? "试验位闭锁" : st.g04 ? "工作位·合闸" : "工作位·热备");
    miniBox(440, 86, "G12 变频II段", st.g12, true, st.keyAt !== "G12" ? "试验位闭锁" : st.g12 ? "工作位·合闸" : "工作位·热备");
    miniBox(570, 86, "G11 工频柜", st.g11, false, st.g11 ? "合闸运行" : "分闸");

    // 1#变频器本体
    svg.appendChild(sEl("rect", { x: 282, y: 126, width: 116, height: 40, rx: 5, fill: vsiActive ? "#edf6fd" : "#ffffff", stroke: vsiActive ? cVsi : "#94a3b8", "stroke-width": 1.8 }));
    svg.appendChild(sEl("text", { x: 340, y: 144, "text-anchor": "middle", "font-size": 11.5, "font-weight": 700, fill: "#0f1d2e" }, "1# 中压变频器"));
    svg.appendChild(sEl("text", { x: 340, y: 159, "text-anchor": "middle", "font-size": 10, "font-weight": 600, fill: vsiActive ? cVsi : "#52637a" }, vsiActive ? "拖动输出中" : "分闸热备"));

    miniBox(265, 218, "BH02 切换1", st.bh02, true, st.bh02 ? "合闸" : "分闸");
    miniBox(415, 218, "BH03 切换2", st.bh03, true, st.bh03 ? "合闸" : "分闸");

    function miniMotor(cx, cy, name, txt, mode) {
      const col = mode === "dol" ? cLive : mode === "vsi" ? cVsi : "#94a3b8";
      const bg = mode === "dol" ? "#fff5f5" : mode === "vsi" ? "#edf6fd" : "#ffffff";
      svg.appendChild(sEl("rect", { x: cx - 64, y: cy - 24, width: 128, height: 48, rx: 24, fill: bg, stroke: col, "stroke-width": 2 }));
      svg.appendChild(sEl("text", { x: cx, y: cy - 4, "text-anchor": "middle", "font-size": 12, "font-weight": 700, fill: "#0f1d2e" }, name));
      svg.appendChild(sEl("text", { x: cx, y: cy + 13, "text-anchor": "middle", "font-size": 10.5, "font-weight": 700, fill: mode === "off" ? "#52637a" : col }, txt));
    }

    miniMotor(115, 270, "C01.1 (3900kW)", st.c1Text, st.c1Mode);
    miniMotor(565, 270, "C01.2 (3900kW)", st.c2Text, st.c2Mode);
  }

  /**
   * 初始化填充下拉菜单与事件绑定
   */
  function initUI() {
    // 填充 12 套操作票分组下拉菜单
    const scSelect = document.getElementById("scenario-select");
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
    });

    // 模式切换：引导模式 vs 自由沙盒
    document.querySelectorAll('input[name="sim-mode"]').forEach(function (radio) {
      radio.addEventListener("change", function () {
        if (!radio.checked) return;
        app.mode = radio.value;
        if (app.mode === "guided") {
          loadScenario(app.scenarioIdx);
        } else {
          const presetKey = document.getElementById("preset-select").value;
          loadSandboxPreset(presetKey);
        }
      });
    });

    // 自由沙盒预设工况切换
    document.getElementById("preset-select").addEventListener("change", function (e) {
      if (app.mode === "sandbox") {
        loadSandboxPreset(e.target.value);
      }
    });

    // 变频起动策略切换
    document.getElementById("vsi-mode-select").addEventListener("change", function (e) {
      app.state.vsiTransferMode = e.target.value;
      addLog(
        "变频起动策略已设为: " +
          (e.target.value === "transfer" ? "软起至 50Hz 自动同期切工频" : "保持变频器持续带载"),
        false
      );
    });

    // 引导操作票「执行当前步骤」按钮
    document.getElementById("exec-step-btn").addEventListener("click", function () {
      const derived = Engine.evaluateDerived(app.state);
      const curIdx = getCurrentStepIndex(derived);
      const sc = getActiveScenario();
      if (curIdx < 0 || curIdx >= sc.steps.length) return;

      const step = sc.steps[curIdx];
      if (step.kind === "check") {
        if (!step.check(app.state, derived)) {
          setFeedback("核对未通过：当前设备状态与步骤要求不一致，请先检查对应开关柜状态。", "error");
          return;
        }
        app.confirmedChecks[curIdx] = true;
        addLog("已核对确认: " + step.text, false);
        setFeedback("核对确认完成: " + step.text, "success");

        const nextIdx = getCurrentStepIndex(Engine.evaluateDerived(app.state));
        if (nextIdx < sc.steps.length && sc.steps[nextIdx].cabId) {
          app.selectedCabId = sc.steps[nextIdx].cabId;
        }
        renderAll();
      } else if (step.action) {
        dispatchUserAction(step.action);
      }
    });

    // 重置当前操作票按钮
    document.getElementById("reset-scenario-btn").addEventListener("click", function () {
      loadScenario(app.scenarioIdx);
    });

    // 视图缩放按钮
    function applyZoom() {
      const svg = document.getElementById("sld-canvas");
      svg.style.width = Math.round(app.zoom * 100) + "%";
      document.getElementById("zoom-reset-btn").textContent = Math.round(app.zoom * 100) + "%";
    }
    document.getElementById("zoom-in-btn").addEventListener("click", function () {
      app.zoom = Math.min(1.5, Number((app.zoom + 0.15).toFixed(2)));
      applyZoom();
    });
    document.getElementById("zoom-out-btn").addEventListener("click", function () {
      app.zoom = Math.max(0.85, Number((app.zoom - 0.15).toFixed(2)));
      applyZoom();
    });
    document.getElementById("zoom-reset-btn").addEventListener("click", function () {
      app.zoom = 1.0;
      applyZoom();
    });

    // 台账表格按母线段筛选
    document.getElementById("table-filter").addEventListener("change", renderSpecTable);

    // 变频器一带二 4步标签页切换
    const vsiTabs = document.querySelectorAll(".vsi-tab");
    vsiTabs.forEach(function (tab) {
      tab.addEventListener("click", function () {
        vsiTabs.forEach(function (t) {
          t.classList.remove("is-active");
          t.setAttribute("aria-selected", "false");
        });
        tab.classList.add("is-active");
        tab.setAttribute("aria-selected", "true");
        renderVsiMiniStage(Number(tab.getAttribute("data-vsi-step")));
      });
    });

    // 默认初始化：先展示最常令非电气人员困惑的「1#变频器跨段倒2选1钥匙重起 C01.2」操作票，同时绘制阶段0图解
    renderVsiMiniStage(0);
    loadScenario(0);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initUI);
  } else {
    initUI();
  }
})();
