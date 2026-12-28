(function () {
  "use strict";

  /**
   * 构造标准初始工况状态（当前实际稳态：C01.1 与 C01.3 运行，C01.2 备用）
   */
  function createPresetState(presetName) {
    // 默认当前实况 (normal)：三路同供、母联热备、BZT投用；空压机 C01.1 + C01.3 两用，C01.2 一备；1#变频在 G04 热备
    const s = {
      sources: { SRC1: true, SRC2: true, SRC3: true },
      bztLink: true,
      vsi1KeyHolder: "G04", // "G04" | "G12" | "FREE"
      vsiTransferMode: "transfer", // "transfer" | "continuous"
      vsiRamp: { vsi1: null, vsi2: null },
      cabinets: {
        // 10kV I段 (C01.1 运行中)
        G01: { truck: "work", breaker: "closed", groundWire: false },
        G02: { truck: "work" },
        G03: { truck: "work", breaker: "closed", earth: "open" },
        G04: { truck: "work", breaker: "open", earth: "open" },
        G05: { truck: "work", breaker: "closed", earth: "open" },
        G06: { truck: "work", breaker: "closed", earth: "open" },
        G07: { truck: "work" },

        // 10kV II段 (C01.2 当前作为备用机：G11 手车在工作位分闸备用)
        G08: { truck: "work", breaker: "closed", groundWire: false },
        G09: { truck: "work" },
        G10: { truck: "work", breaker: "open" },
        G11: { truck: "work", breaker: "open", earth: "open" },
        G12: { truck: "test", breaker: "open", earth: "open" },
        G13: { truck: "work", breaker: "closed", earth: "open" },
        G14: { truck: "work", breaker: "closed", earth: "open" },
        G15: { truck: "work" },

        // 10kV III段 (C01.3 运行中，G19 在工作位分闸热备，G20 原APSA已拆退运)
        G16: { truck: "work", breaker: "open" },
        G17: { truck: "work", breaker: "closed", earth: "open" },
        G18: { truck: "work", breaker: "closed", earth: "open" },
        G19: { truck: "work", breaker: "open", earth: "open" },
        G20: { truck: "test", breaker: "open", earth: "open" },
        G21: { truck: "work" },
        G22: { truck: "work", breaker: "closed", groundWire: false },

        // 1# & 2# VSI 切换柜
        BH01: { truck: "work" },
        BH02: { truck: "work", breaker: "open" },
        BH03: { truck: "work", breaker: "open" },
        BH04: { truck: "work" },
        BH05: { truck: "work", breaker: "open" },
        BH06: { truck: "test", breaker: "open" },

        // 0.4kV 低压总柜与母联 (双路同供，母联冷备互锁在试验位)
        A01: { truck: "work", breaker: "closed" },
        B01: { truck: "work", breaker: "closed" },
        LV_TIE: { truck: "test", breaker: "open" }
      }
    };

    if (presetName === "normal_12") {
      // C01.1 + C01.2 两用，C01.3 备用
      s.cabinets.G03.breaker = "closed";
      s.cabinets.G11.breaker = "closed";
      s.cabinets.G17.breaker = "open";
      s.vsi1KeyHolder = "G04";
      s.cabinets.G04.truck = "work";
      s.cabinets.G12.truck = "test";
    } else if (presetName === "normal_13") {
      // 兼容别名：C01.1 + C01.3 两用，C01.2 备用
      s.cabinets.G03.breaker = "closed";
      s.cabinets.G11.breaker = "open";
      s.cabinets.G17.breaker = "closed";
    } else if (presetName === "normal_23") {
      // C01.2 + C01.3 两用，C01.1 热备（1#变频钥匙停在 G04 随时可起备机 C01.1）
      s.cabinets.G03.breaker = "open";
      s.cabinets.G11.breaker = "closed";
      s.cabinets.G17.breaker = "closed";
      s.vsi1KeyHolder = "G04";
      s.cabinets.G04.truck = "work";
      s.cabinets.G12.truck = "test";
    } else if (presetName === "cold") {
      s.bztLink = false;
      s.vsi1KeyHolder = "G04";
      Object.keys(s.cabinets).forEach(function (id) {
        if (id.indexOf("BH") === 0) {
          if (s.cabinets[id].breaker) s.cabinets[id].breaker = "open";
          return;
        }
        const c = s.cabinets[id];
        if (c.truck) c.truck = "test";
        if (c.breaker) c.breaker = "open";
        if (c.earth) c.earth = "open";
        if (c.groundWire !== undefined) c.groundWire = false;
      });
    } else if (presetName === "bus1_maint") {
      // 10kV I段停电检修态：II段 C01.2 与 III段 C01.3 两用维持满产，I段 C01.1 停机检修
      s.bztLink = false;
      s.vsi1KeyHolder = "G12";
      s.cabinets.G12.truck = "work";
      s.cabinets.G11.breaker = "closed";
      s.cabinets.G17.breaker = "closed";
      ["G01", "G02", "G03", "G04", "G05", "G06", "G07", "G10", "A01"].forEach(function (id) {
        if (s.cabinets[id].breaker) s.cabinets[id].breaker = "open";
        if (s.cabinets[id].truck) s.cabinets[id].truck = "test";
      });
      s.cabinets.G01.groundWire = true;
      s.cabinets.G03.earth = "closed";
      s.cabinets.G06.earth = "closed";
    } else if (presetName === "tie_2_to_1") {
      // I段进线停电，由 II段经 G10+G07 带 I、II段母线运行；空压机由 II段 C01.2 + III段 C01.3 两用，减轻母联负荷
      s.cabinets.G01.breaker = "open";
      s.cabinets.G01.truck = "test";
      s.cabinets.G10.truck = "work";
      s.cabinets.G10.breaker = "closed";
      s.cabinets.G03.breaker = "open";
      s.cabinets.G11.breaker = "closed";
      s.cabinets.G17.breaker = "closed";
    }

    return s;
  }

  function cloneState(state) {
    return JSON.parse(JSON.stringify(state));
  }

  /**
   * 求解 10kV 与 0.4kV 拓扑连通图，返回各段带电情况及是否存在合环/超带段数违规
   */
  function solveNetworkGraph(state) {
    const c = state.cabinets;

    const inc1Closed = c.G01.truck === "work" && c.G01.breaker === "closed";
    const inc2Closed = c.G08.truck === "work" && c.G08.breaker === "closed";
    const inc3Closed = c.G22.truck === "work" && c.G22.breaker === "closed";

    const tie12Conducting = c.G07.truck === "work" && c.G10.truck === "work" && c.G10.breaker === "closed";
    const tie23Conducting = c.G15.truck === "work" && c.G16.truck === "work" && c.G16.breaker === "closed";

    // 构建 3 节点连通分量 (1, 2, 3)
    const adj = { 1: [], 2: [], 3: [] };
    if (tie12Conducting) {
      adj[1].push(2);
      adj[2].push(1);
    }
    if (tie23Conducting) {
      adj[2].push(3);
      adj[3].push(2);
    }

    const visited = {};
    const busInfo = {
      1: { live: false, sources: [], closedIncomers: [], compSize: 1 },
      2: { live: false, sources: [], closedIncomers: [], compSize: 1 },
      3: { live: false, sources: [], closedIncomers: [], compSize: 1 }
    };

    let has10kVLoop = false;
    let has10kVBackfeed = false;
    let hasThreeBusOverload = false;

    [1, 2, 3].forEach(function (startNode) {
      if (visited[startNode]) return;
      const queue = [startNode];
      const comp = [];
      visited[startNode] = true;
      while (queue.length > 0) {
        const u = queue.shift();
        comp.push(u);
        adj[u].forEach(function (v) {
          if (!visited[v]) {
            visited[v] = true;
            queue.push(v);
          }
        });
      }

      const closedIncs = [];
      const liveSrcs = [];
      comp.forEach(function (b) {
        if (b === 1 && inc1Closed) {
          closedIncs.push("G01");
          if (state.sources.SRC1) liveSrcs.push("SRC1");
        }
        if (b === 2 && inc2Closed) {
          closedIncs.push("G08");
          if (state.sources.SRC2) liveSrcs.push("SRC2");
        }
        if (b === 3 && inc3Closed) {
          closedIncs.push("G22");
          if (state.sources.SRC3) liveSrcs.push("SRC3");
        }
      });

      if (closedIncs.length >= 2) {
        if (liveSrcs.length >= 2) {
          has10kVLoop = true;
        } else {
          has10kVBackfeed = true;
        }
      }

      if (comp.length >= 3 && closedIncs.length >= 1) {
        hasThreeBusOverload = true;
      }

      comp.forEach(function (b) {
        busInfo[b] = {
          live: liveSrcs.length > 0,
          sources: liveSrcs,
          closedIncomers: closedIncs,
          compSize: comp.length
        };
      });
    });

    // 1#变频进线跨段合环检测（理论上2选1锁已物理阻断，此处再做拓扑双重兜底）
    const vsi1DualIn =
      c.G04.truck === "work" &&
      c.G04.breaker === "closed" &&
      c.G12.truck === "work" &&
      c.G12.breaker === "closed";

    // 下游变压器与 0.4kV 低压拓扑
    const tr1Live = busInfo[1].live && c.G06.truck === "work" && c.G06.breaker === "closed";
    const tr2Live = busInfo[2].live && c.G14.truck === "work" && c.G14.breaker === "closed";

    const a01Conducting = c.A01.truck === "work" && c.A01.breaker === "closed";
    const b01Conducting = c.B01.truck === "work" && c.B01.breaker === "closed";
    const lvTieConducting = c.LV_TIE.truck === "work" && c.LV_TIE.breaker === "closed";

    const hasLvLoop = lvTieConducting && a01Conducting && b01Conducting;

    let lvBus1Live = tr1Live && a01Conducting;
    let lvBus2Live = tr2Live && b01Conducting;
    if (lvTieConducting) {
      lvBus1Live = lvBus1Live || lvBus2Live;
      lvBus2Live = lvBus1Live || lvBus2Live;
    }

    return {
      bus1: busInfo[1],
      bus2: busInfo[2],
      bus3: busInfo[3],
      tie12Conducting: tie12Conducting,
      tie23Conducting: tie23Conducting,
      has10kVLoop: has10kVLoop || vsi1DualIn,
      has10kVBackfeed: has10kVBackfeed,
      hasThreeBusOverload: hasThreeBusOverload,
      tr1Live: tr1Live,
      tr2Live: tr2Live,
      lvBus1Live: lvBus1Live,
      lvBus2Live: lvBus2Live,
      lvTieConducting: lvTieConducting,
      hasLvLoop: hasLvLoop
    };
  }

  /**
   * 完整派生全站状态（电压、电机转速、VSI状态、TCN制氮机状态）
   */
  function evaluateDerived(state) {
    const net = solveNetworkGraph(state);
    const c = state.cabinets;

    const pt1Voltage = net.bus1.live && c.G02.truck === "work" ? "10.2 kV" : "0.0 kV";
    const pt2Voltage = net.bus2.live && c.G09.truck === "work" ? "10.2 kV" : "0.0 kV";
    const pt3Voltage = net.bus3.live && c.G21.truck === "work" ? "10.2 kV" : "0.0 kV";

    const cap1Live = net.bus1.live && c.G05.truck === "work" && c.G05.breaker === "closed";
    const cap2Live = net.bus2.live && c.G13.truck === "work" && c.G13.breaker === "closed";
    const cap3Live = net.bus3.live && c.G18.truck === "work" && c.G18.breaker === "closed";

    const g04Live = net.bus1.live && c.G04.truck === "work" && c.G04.breaker === "closed";
    const g12Live = net.bus2.live && c.G12.truck === "work" && c.G12.breaker === "closed";
    const vsi1InputLive = g04Live || g12Live;
    const vsi1BusLive = vsi1InputLive && c.BH01.truck === "work";

    const g19Live = net.bus3.live && c.G19.truck === "work" && c.G19.breaker === "closed";
    const vsi2InputLive = g19Live;
    const vsi2BusLive = vsi2InputLive && c.BH04.truck === "work";

    // 四台高压电机运行态
    function evalCompressor(motorId, busLive, dolCab, vsiBus, bhCab, rampObj) {
      if (busLive && dolCab.truck === "work" && dolCab.breaker === "closed") {
        return { running: true, mode: "dol", freq: 50 };
      }
      if (vsiBus && bhCab.truck === "work" && bhCab.breaker === "closed") {
        if (rampObj && rampObj.targetMotor === motorId) {
          return { running: true, mode: "vsi_ramp", freq: rampObj.freq };
        }
        return { running: true, mode: "vsi_run", freq: 50 };
      }
      return { running: false, mode: "stop", freq: 0 };
    }

    const m1 = evalCompressor("C01_1", net.bus1.live, c.G03, vsi1BusLive, c.BH02, state.vsiRamp.vsi1);
    const m2 = evalCompressor("C01_2", net.bus2.live, c.G11, vsi1BusLive, c.BH03, state.vsiRamp.vsi1);
    const m3 = evalCompressor("C01_3", net.bus3.live, c.G17, vsi2BusLive, c.BH05, state.vsiRamp.vsi2);

    let vsi1StatusText = "分闸热备 (" + (state.vsi1KeyHolder === "FREE" ? "钥匙取出" : state.vsi1KeyHolder + "待命") + ")";
    if (state.vsiRamp.vsi1) {
      vsi1StatusText = "软起升频 " + state.vsiRamp.vsi1.freq.toFixed(0) + "Hz → 50Hz";
    } else if (m1.mode === "vsi_run") {
      vsi1StatusText = "变频拖动 C01.1 (50Hz)";
    } else if (m2.mode === "vsi_run") {
      vsi1StatusText = "变频拖动 C01.2 (50Hz)";
    } else if (vsi1InputLive) {
      vsi1StatusText = "输入带电待命 (50Hz就绪)";
    }

    let vsi2StatusText = c.G19.truck === "work" ? "G19 工作位热备" : "G19 试验位退备";
    if (state.vsiRamp.vsi2) {
      vsi2StatusText = "软起升频 " + state.vsiRamp.vsi2.freq.toFixed(0) + "Hz → 50Hz";
    } else if (m3.mode === "vsi_run") {
      vsi2StatusText = "变频拖动 C01.3 (50Hz)";
    } else if (vsi2InputLive) {
      vsi2StatusText = "输入带电待命 (50Hz就绪)";
    }

    const airRunningCount = (m1.running ? 1 : 0) + (m2.running ? 1 : 0) + (m3.running ? 1 : 0);
    const lvRunningCount = (net.lvBus1Live ? 1 : 0) + (net.lvBus2Live ? 1 : 0);

    const runningNames = [];
    const stoppedNames = [];
    if (m1.running) runningNames.push("C01.1");
    else stoppedNames.push("C01.1");
    if (m2.running) runningNames.push("C01.2");
    else stoppedNames.push("C01.2");
    if (m3.running) runningNames.push("C01.3");
    else stoppedNames.push("C01.3");

    let compressorSummary;
    if (airRunningCount === 2) {
      compressorSummary = runningNames.join("+") + "用·" + stoppedNames[0] + "备";
    } else if (airRunningCount === 1) {
      compressorSummary = "仅 " + runningNames[0] + " 运行(缺1台)";
    } else if (airRunningCount === 3) {
      compressorSummary = "3 台并列 (倒机过渡)";
    } else {
      compressorSummary = "0 / 2 台 (全部停机)";
    }

    let tcnStatus;
    if (lvRunningCount === 0) {
      tcnStatus = {
        level: "stopped",
        shortText: "低压失电停机",
        headline: "停机保护: 0.4kV I/II段低压辅机均无电",
        detail: "仪控、冷却水泵与纯化电加热失电，请先恢复至少一段 10kV 主变及 0.4kV 总开关"
      };
    } else if (airRunningCount === 0) {
      tcnStatus = {
        level: "standby",
        shortText: "缺原料气待机",
        headline: "热态待机: 0.4kV 辅机正常，无原料空压机运行",
        detail: "三台 3900kW 空压机均未运行，请通过 1# 或 2# 变频器软起两台空压机恢复供气"
      };
    } else if (airRunningCount === 2 && lvRunningCount === 2) {
      tcnStatus = {
        level: "normal",
        shortText: "满负荷稳态产气",
        headline: "正常满负荷产气 (" + runningNames.join(" + ") + " 运行，" + stoppedNames[0] + " 备用)",
        detail: "两台 3900kW 空压机满足额定原料气量，双段 0.4kV 低压辅机供电正常"
      };
    } else if (airRunningCount === 2 && lvRunningCount === 1) {
      tcnStatus = {
        level: "reduced",
        shortText: "满气量 / 单路低压",
        headline: "满气量供气 / 单段低压运行 (2台空压机 + 1段0.4kV供电)",
        detail: "空压机满足两用一备气量，0.4kV 处于单段供电工况，注意监控低压总柜负荷"
      };
    } else if (airRunningCount === 3) {
      tcnStatus = {
        level: "reduced",
        shortText: "三机并列过渡中",
        headline: "倒机短时并列供气 (3台空压机同运，额定为两用一备)",
        detail: "备用空压机已并网，管网压力稳定后可将待停机空压机分闸转为热备"
      };
    } else {
      tcnStatus = {
        level: "stopped",
        shortText: "欠气量降负荷 (1/2台)",
        headline: "气量不足预警: 仅 1 台空压机运行 (额定需两用一备)",
        detail: "原料空气低于两台额定需求，请尽快重起跳闸空压机或合闸起动备用空压机"
      };
    }

    // 10kV 供电拓扑摘要文本
    let mode10kV = "全部停电";
    const liveBusCount = (net.bus1.live ? 1 : 0) + (net.bus2.live ? 1 : 0) + (net.bus3.live ? 1 : 0);
    if (liveBusCount === 3) {
      if (net.tie12Conducting) {
        const srcName = net.bus1.closedIncomers[0] === "G08" ? "II段进线带I+II段" : "I段进线带I+II段";
        mode10kV = "母联供电 (" + srcName + ")";
      } else if (net.tie23Conducting) {
        mode10kV = "母联供电 (II段进线带II+III段)";
      } else {
        mode10kV = "三路独立同供";
      }
    } else if (liveBusCount > 0) {
      mode10kV = "部分送电 (" + liveBusCount + " / 3 段母线带电)";
    }

    return Object.assign({}, net, {
      pt1Voltage: pt1Voltage,
      pt2Voltage: pt2Voltage,
      pt3Voltage: pt3Voltage,
      cap1Live: cap1Live,
      cap2Live: cap2Live,
      cap3Live: cap3Live,
      vsi1InputLive: vsi1InputLive,
      vsi1BusLive: vsi1BusLive,
      vsi2InputLive: vsi2InputLive,
      vsi2BusLive: vsi2BusLive,
      vsi1StatusText: vsi1StatusText,
      vsi2StatusText: vsi2StatusText,
      motors: {
        C01_1: m1,
        C01_2: m2,
        C01_3: m3
      },
      airRunningCount: airRunningCount,
      compressorSummary: compressorSummary,
      lvRunningCount: lvRunningCount,
      tcnStatus: tcnStatus,
      mode10kV: mode10kV
    });
  }

  /**
   * 当某段母线失电时，自动跳开该段正在运行的 3900kW 空压机与变频回路（模拟 P343 低电压保护跳闸，防止来电零速硬起）
   */
  function applyUndervoltageProtection(state) {
    const net = solveNetworkGraph(state);
    const tripped = [];
    if (!net.bus1.live) {
      if (state.cabinets.G03.breaker === "closed") {
        state.cabinets.G03.breaker = "open";
        tripped.push("G03 (C01.1 低压跳闸)");
      }
      if (state.cabinets.G04.breaker === "closed") {
        state.cabinets.G04.breaker = "open";
        state.cabinets.BH02.breaker = "open";
        state.vsiRamp.vsi1 = null;
      }
    }
    if (!net.bus2.live) {
      if (state.cabinets.G11.breaker === "closed") {
        state.cabinets.G11.breaker = "open";
        tripped.push("G11 (C01.2 低压跳闸)");
      }
      if (state.cabinets.G12.breaker === "closed") {
        state.cabinets.G12.breaker = "open";
        state.cabinets.BH03.breaker = "open";
        state.vsiRamp.vsi1 = null;
      }
    }
    if (!net.bus3.live) {
      if (state.cabinets.G17.breaker === "closed") {
        state.cabinets.G17.breaker = "open";
        tripped.push("G17 (C01.3 低压跳闸)");
      }
      if (state.cabinets.G19.breaker === "closed") {
        state.cabinets.G19.breaker = "open";
        state.cabinets.BH05.breaker = "open";
        state.vsiRamp.vsi2 = null;
      }
    }
    return tripped;
  }

  /**
   * 校验并执行单步设备操作（含全套五防联锁、SOP防合环、单路最多带两段、2选1机械程序锁）
   * action:
   *   { type: "breaker", cabId, target: "closed"|"open" }
   *   { type: "truck", cabId, target: "work"|"test" }
   *   { type: "earth", cabId, target: "closed"|"open" }
   *   { type: "groundWire", cabId, target: true|false }
   *   { type: "bztLink", target: true|false }
   *   { type: "vsiKey", action: "take_G04"|"take_G12"|"unlock_G04"|"unlock_G12" }
   *   { type: "source", cabId: "SRC1"|"SRC2"|"SRC3", target: true|false }
   *   { type: "tripMotor", motorCabId: "G03"|"G11"|"G17" }
   */
  function executeAction(state, action) {
    const catalog = window.ALTopology.CABINET_CATALOG;
    const c = state.cabinets;

    // 1. 模拟外部 10kV 市电正常/失压
    if (action.type === "source") {
      const sid = action.cabId;
      state.sources[sid] = Boolean(action.target);
      const tripped = applyUndervoltageProtection(state);
      const label = catalog[sid] ? catalog[sid].code : sid;
      if (!state.sources[sid]) {
        return {
          ok: true,
          triggerBztCheck: sid,
          msg:
            label +
            " 模拟失压（电压<25%）。" +
            (tripped.length ? " 保护动作跳开: " + tripped.join("、") + "。" : "") +
            (state.bztLink ? " 备自投控制器正在判别串联快切条件..." : " 当前 BZTLINK 压板未投用，备自投不动作。")
        };
      }
      return {
        ok: true,
        msg: label + " 已恢复 10.2kV 正常市电电压（如需切回本段进线供电，须遵循先分母联、再合进线原则）。"
      };
    }

    // 2. 备自投压板投退
    if (action.type === "bztLink") {
      state.bztLink = Boolean(action.target);
      return {
        ok: true,
        msg: "G10 母联柜门 BZTLINK 备自投压板已" + (state.bztLink ? "投用。" : "退出运行。")
      };
    }

    // 3. 1#变频器「2选1措施锁钥匙」操作
    if (action.type === "vsiKey") {
      if (action.op === "take_G04") {
        if (state.vsi1KeyHolder !== "G04") {
          return { ok: false, msg: "2选1钥匙当前不在 G04 柜上。" };
        }
        if (c.G04.breaker === "closed" || c.G04.truck !== "test") {
          return {
            ok: false,
            msg: "程序锁闭锁：必须先将 G04 开关分闸并将手车摇至试验位，方可施锁取出 2选1 钥匙！"
          };
        }
        state.vsi1KeyHolder = "FREE";
        return { ok: true, msg: "已对 G04 手车施锁并取出 2选1 措施锁钥匙（G04 现已锁定在试验位）。" };
      }
      if (action.op === "take_G12") {
        if (state.vsi1KeyHolder !== "G12") {
          return { ok: false, msg: "2选1钥匙当前不在 G12 柜上。" };
        }
        if (c.G12.breaker === "closed" || c.G12.truck !== "test") {
          return {
            ok: false,
            msg: "程序锁闭锁：必须先将 G12 开关分闸并将手车摇至试验位，方可施锁取出 2选1 钥匙！"
          };
        }
        state.vsi1KeyHolder = "FREE";
        return { ok: true, msg: "已对 G12 手车施锁并取出 2选1 措施锁钥匙（G12 现已锁定在试验位）。" };
      }
      if (action.op === "unlock_G04") {
        if (state.vsi1KeyHolder !== "FREE") {
          return {
            ok: false,
            msg: "无可用钥匙：2选1 钥匙当前锁定在 " + state.vsi1KeyHolder + " 柜，请先去对方柜摇至试验位施锁取匙。"
          };
        }
        state.vsi1KeyHolder = "G04";
        return { ok: true, msg: "已用 2选1 钥匙解锁 G04 手车机构，现在可将 G04 摇至工作位。" };
      }
      if (action.op === "unlock_G12") {
        if (state.vsi1KeyHolder !== "FREE") {
          return {
            ok: false,
            msg: "无可用钥匙：2选1 钥匙当前锁定在 " + state.vsi1KeyHolder + " 柜，请先去对方柜摇至试验位施锁取匙。"
          };
        }
        state.vsi1KeyHolder = "G12";
        return { ok: true, msg: "已用 2选1 钥匙解锁 G12 手车机构，现在可将 G12 摇至工作位。" };
      }
    }

    const cabId = action.cabId;
    const cab = c[cabId];
    const meta = catalog[cabId];
    if (!cab || !meta) {
      return { ok: false, msg: "未找到目标开关柜: " + cabId };
    }

    if (meta.decommissioned && ((action.type === "truck" && action.target === "work") || (action.type === "breaker" && action.target === "closed"))) {
      return {
        ok: false,
        msg: "退运停用闭锁：G20 (AH20) 原下游 APSA 设备已拆走，本柜处于退运锁定状态，禁止摇入工作位或合闸送电！"
      };
    }

    // 4. 手车摇进 / 摇出操作
    if (action.type === "truck") {
      const targetPos = action.target;
      if (cab.truck === targetPos) {
        return { ok: true, msg: meta.code + " 手车已在" + (targetPos === "work" ? "工作位。" : "试验位。") };
      }

      // 五防1：断路器合闸严禁动小车
      if (cab.breaker === "closed") {
        return {
          ok: false,
          msg: "五防机械闭锁：" + meta.code + " 断路器当前在合闸位，严禁带负荷摇动小车！请先分闸。"
        };
      }

      // 母联隔离柜 G07 / G15：配套母联断路器 G10 / G16 合闸时严禁摇动隔离小车
      if (cabId === "G07" && c.G10.breaker === "closed") {
        return {
          ok: false,
          msg: "五防闭锁：I-II段母联断路器 G10 在合闸位，严禁带负荷摇动隔离柜 G07 小车！请先分断 G10。"
        };
      }
      if (cabId === "G15" && c.G16.breaker === "closed") {
        return {
          ok: false,
          msg: "五防闭锁：II-III段母联断路器 G16 在合闸位，严禁带负荷摇动隔离柜 G15 小车！请先分断 G16。"
        };
      }

      // VSI 进线隔离柜 BH01 / BH04：变频进线合闸带电时禁拉隔离小车
      if (cabId === "BH01" && (c.G04.breaker === "closed" || c.G12.breaker === "closed")) {
        return { ok: false, msg: "五防闭锁：1#变频器进线仍在合闸带电状态，禁止摇动 BH01 隔离小车。" };
      }
      if (cabId === "BH04" && c.G19.breaker === "closed") {
        return { ok: false, msg: "五防闭锁：2#变频器进线 G19 仍在合闸带电状态，禁止摇动 BH04 隔离小车。" };
      }

      if (targetPos === "work") {
        // 五防2：接地刀合位或挂有临时接地线时严禁摇进工作位
        if (cab.earth === "closed") {
          return {
            ok: false,
            msg: "五防机械闭锁：" + meta.code + " 接地刀在合位，严禁将手车摇至工作位（防带地刀送电）！请先分开接地刀。"
          };
        }
        if (cab.groundWire) {
          return {
            ok: false,
            msg: "安全联锁拦截：" + meta.code + " 进线侧仍挂有临时高压接地线，严禁摇进手车！请先拆除接地线。"
          };
        }
        // 2选1措施锁硬闭锁 (G04 与 G12)
        if ((cabId === "G04" || cabId === "G12") && state.vsi1KeyHolder !== cabId) {
          const other = cabId === "G04" ? "G12" : "G04";
          return {
            ok: false,
            msg:
              "2选1措施锁闭锁：" +
              meta.code +
              " 手车被机械程序锁锁定在试验位！请先从 " +
              other +
              " 柜（分闸并摇至试验位后）取出 2选1 钥匙解锁本柜。"
          };
        }
      }

      cab.truck = targetPos;
      applyUndervoltageProtection(state);
      return {
        ok: true,
        msg: meta.code + " (" + meta.drawingCode + ") 手车已摇至" + (targetPos === "work" ? "工作位并锁定。" : "试验位。")
      };
    }

    // 5. 接地刀分合操作
    if (action.type === "earth") {
      const targetEarth = action.target;
      if (targetEarth === "closed") {
        if (cab.truck === "work") {
          return {
            ok: false,
            msg: "五防机械闭锁：" + meta.code + " 手车当前在工作位，严禁合上接地刀！必须先分断开关并将手车摇至试验位。"
          };
        }
      }
      cab.earth = targetEarth;
      return {
        ok: true,
        msg: meta.code + " 接地刀已" + (targetEarth === "closed" ? "合上（馈线侧可靠接地）。" : "分开。")
      };
    }

    // 6. 进线柜临时接地线挂拆 (SOP 6.2.8 / 6.2.9 / 6.2.10)
    if (action.type === "groundWire") {
      const attach = Boolean(action.target);
      if (attach) {
        if (cab.breaker === "closed" || cab.truck === "work") {
          return {
            ok: false,
            msg: "安全规程闭锁：" + meta.code + " 未退至试验位隔离，严禁挂临时高压接地线！"
          };
        }
      }
      cab.groundWire = attach;
      return {
        ok: true,
        msg: meta.code + (attach ? " 已完成验电并挂好临时接地线。" : " 已拆除临时接地线。")
      };
    }

    // 7. 断路器合闸 / 分闸操作
    if (action.type === "breaker") {
      const targetBrk = action.target;
      if (cab.breaker === targetBrk) {
        return { ok: true, msg: meta.code + " 开关已在" + (targetBrk === "closed" ? "合闸位。" : "分闸位。") };
      }

      if (targetBrk === "closed") {
        // 操作规程核对：手车须先摇至工作位再合闸送电
        if (cab.truck !== "work") {
          return {
            ok: false,
            msg:
              "操作顺序提示（SOP 6.2.2）：" +
              meta.code +
              " 手车当前在试验位，一次主回路未接通。请按「先摇进小车至工作位，后合开关」顺序操作。"
          };
        }
        if (cab.earth === "closed" || cab.groundWire) {
          return { ok: false, msg: "五防闭锁：" + meta.code + " 处于接地状态，严禁合闸！" };
        }

        // 母联柜合闸前置检查：配套隔离柜必须在工作位
        if (cabId === "G10" && c.G07.truck !== "work") {
          return {
            ok: false,
            msg: "母联闭锁：I-II段母联隔离柜 G07 小车不在工作位，无法通过 G10 母联送电！请先摇进 G07。"
          };
        }
        if (cabId === "G16" && c.G15.truck !== "work") {
          return {
            ok: false,
            msg: "母联闭锁：II-III段母联隔离柜 G15 小车不在工作位，无法通过 G16 母联送电！请先摇进 G15。"
          };
        }

        // 3900kW 大型空压机禁止零速直接合工频柜硬起动
        if (cabId === "G03" || cabId === "G11" || cabId === "G17") {
          const curDerived = evaluateDerived(state);
          const mKey = meta.targetMotor;
          if (!curDerived.motors[mKey].running) {
            const vsiHint =
              cabId === "G03"
                ? "1#变频器进线柜 G04"
                : cabId === "G11"
                ? "1#变频器进线柜 G12"
                : "2#变频器进线柜 G19";
            return {
              ok: false,
              msg:
                "大容量电机起动闭锁：" +
                mKey.replace("_", ".") +
                " 为 3900kW 10kV 高压空压机，严禁零速直接合工频柜 " +
                cabId +
                " 硬起动！请合上 " +
                vsiHint +
                " 执行变频软起并同期切换。"
            };
          }
        }

        // 预演拓扑图：严格拦截 10kV 合环、向失压进线反送电、单路带三段母线、0.4kV 低压合环
        const nextState = cloneState(state);
        nextState.cabinets[cabId].breaker = "closed";
        const prospective = solveNetworkGraph(nextState);

        if (prospective.has10kVLoop) {
          return {
            ok: false,
            msg:
              "防合环硬闭锁（SOP 6.2.1）：合上 " +
              meta.code +
              " 将导致两路独立 10kV 市电电源并列合环运行！必须严格执行「先分断进线，再合母联（或先分母联，再合进线）」。"
          };
        }
        if (prospective.has10kVBackfeed) {
          return {
            ok: false,
            msg:
              "防反送电闭锁（SOP 6.2.7）：合上 " +
              meta.code +
              " 将通过未分断的失压段进线开关向外网反送高压电！请先断开失压段进线开关并摇至试验位。"
          };
        }
        if (prospective.hasThreeBusOverload) {
          return {
            ok: false,
            msg:
              "过载与保护闭锁（SOP 6.2.1 / 6.2.7）：10kV 一段进线只允许带两段母线运行！禁止同时合上 G10 与 G16 由单路进线带全厂三段母线。"
          };
        }
        if (prospective.hasLvLoop) {
          return {
            ok: false,
            msg:
              "0.4kV 母联冷备互锁（SOP 6.2.1）：低压 1&2 段双路主变同供期间，严禁合上 " +
              meta.code +
              " 造成 0.4kV 低压侧合环！"
          };
        }

        // 通过全部联锁校验，执行合闸
        cab.breaker = "closed";

        // 判断是否触发 1# 或 2# 变频器软起动空压机流程
        let vsiStartTask = null;
        const afterDerived = evaluateDerived(state);
        if (cabId === "G04" && afterDerived.bus1.live && !afterDerived.motors.C01_1.running) {
          if (c.BH01.truck === "work" && c.BH02.truck === "work") {
            c.BH02.breaker = "closed";
            vsiStartTask = {
              unit: "vsi1",
              targetMotor: "C01_1",
              inCab: "G04",
              outCab: "BH02",
              dolCab: "G03"
            };
          }
        } else if (cabId === "G12" && afterDerived.bus2.live && !afterDerived.motors.C01_2.running) {
          if (c.BH01.truck === "work" && c.BH03.truck === "work") {
            c.BH03.breaker = "closed";
            vsiStartTask = {
              unit: "vsi1",
              targetMotor: "C01_2",
              inCab: "G12",
              outCab: "BH03",
              dolCab: "G11"
            };
          }
        } else if (cabId === "G19" && afterDerived.bus3.live && !afterDerived.motors.C01_3.running) {
          if (c.BH04.truck === "work" && c.BH05.truck === "work") {
            c.BH05.breaker = "closed";
            vsiStartTask = {
              unit: "vsi2",
              targetMotor: "C01_3",
              inCab: "G19",
              outCab: "BH05",
              dolCab: "G17"
            };
          }
        }

        if (vsiStartTask) {
          state.vsiRamp[vsiStartTask.unit] = {
            targetMotor: vsiStartTask.targetMotor,
            freq: 10,
            inCab: vsiStartTask.inCab,
            outCab: vsiStartTask.outCab,
            dolCab: vsiStartTask.dolCab
          };
          return {
            ok: true,
            vsiStartTask: vsiStartTask,
            msg:
              meta.code +
              " 合闸成功！" +
              (vsiStartTask.unit === "vsi1" ? "1#变频器" : "2#变频器") +
              " 已联动合上 " +
              vsiStartTask.outCab +
              "，正在拖动 " +
              vsiStartTask.targetMotor.replace("_", ".") +
              " 从 0Hz 变频软起升速..."
          };
        }

        return {
          ok: true,
          msg: meta.code + " (" + meta.name + ") 合闸操作完成。"
        };
      } else {
        // 分闸操作
        cab.breaker = "open";
        if (cabId === "G04") {
          c.BH02.breaker = "open";
          if (state.vsiRamp.vsi1 && state.vsiRamp.vsi1.inCab === "G04") state.vsiRamp.vsi1 = null;
        }
        if (cabId === "G12") {
          c.BH03.breaker = "open";
          if (state.vsiRamp.vsi1 && state.vsiRamp.vsi1.inCab === "G12") state.vsiRamp.vsi1 = null;
        }
        if (cabId === "G19") {
          c.BH05.breaker = "open";
          state.vsiRamp.vsi2 = null;
        }

        const tripped = applyUndervoltageProtection(state);
        return {
          ok: true,
          msg:
            meta.code +
            " (" +
            meta.name +
            ") 已分闸断开。" +
            (tripped.length ? " 下游失压跳开: " + tripped.join("、") + "。" : "")
        };
      }
    }

    return { ok: false, msg: "未知操作指令。" };
  }

  /**
   * 备自投控制器 (SOP 6.2.11): 当某路进线失压(<25%)且 BZTLINK 投用时，评估并生成串联快切动作序列
   */
  function evaluateBztPlan(state, lostSrcId) {
    if (!state.bztLink) return null;
    const c = state.cabinets;

    if (
      lostSrcId === "SRC1" &&
      !state.sources.SRC1 &&
      c.G01.breaker === "closed" &&
      c.G02.truck === "work" &&
      state.sources.SRC2 &&
      c.G08.truck === "work" &&
      c.G08.breaker === "closed" &&
      c.G07.truck === "work" &&
      c.G10.truck === "work" &&
      c.G10.breaker === "open" &&
      c.G16.breaker === "open"
    ) {
      return {
        title: "I段失压备自投动作",
        tripCab: "G01",
        closeTie: "G10",
        desc: "G02 PT 检测到 I段母线电压<25%，II段母线正常且 G16 在分位，备自投执行串联快切：先跳开 G01，再合上母联 G10！"
      };
    }

    if (
      lostSrcId === "SRC2" &&
      !state.sources.SRC2 &&
      c.G08.breaker === "closed" &&
      c.G09.truck === "work" &&
      state.sources.SRC1 &&
      c.G01.truck === "work" &&
      c.G01.breaker === "closed" &&
      c.G07.truck === "work" &&
      c.G10.truck === "work" &&
      c.G10.breaker === "open" &&
      c.G16.breaker === "open"
    ) {
      return {
        title: "II段失压备自投动作",
        tripCab: "G08",
        closeTie: "G10",
        desc: "G09 PT 检测到 II段母线电压<25%，I段母线正常且 G16 在分位，备自投执行串联快切：先跳开 G08，再合上母联 G10！"
      };
    }

    if (
      lostSrcId === "SRC3" &&
      !state.sources.SRC3 &&
      c.G22.breaker === "closed" &&
      c.G21.truck === "work" &&
      state.sources.SRC2 &&
      c.G08.truck === "work" &&
      c.G08.breaker === "closed" &&
      c.G15.truck === "work" &&
      c.G16.truck === "work" &&
      c.G16.breaker === "open" &&
      c.G10.breaker === "open"
    ) {
      return {
        title: "III段失压备自投动作",
        tripCab: "G22",
        closeTie: "G16",
        desc: "G21 PT 检测到 III段母线电压<25%，II段母线正常且 G10 在分位，备自投执行串联快切：先跳开 G22，再合上母联 G16！"
      };
    }

    return null;
  }

  window.ALPowerEngine = {
    createPresetState: createPresetState,
    cloneState: cloneState,
    solveNetworkGraph: solveNetworkGraph,
    evaluateDerived: evaluateDerived,
    executeAction: executeAction,
    evaluateBztPlan: evaluateBztPlan
  };
})();
