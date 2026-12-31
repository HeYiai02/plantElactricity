(function () {
  "use strict";

  /**
   * 突发事件无尽应急演练游戏引擎 (window.ALGameEngine)
   * - 基于当前实际运行工况动态筛选可解突发故障与调度指令
   * - 实时追踪处置目标达成状态、用时、一次操作准确率、五防误操作扣分与 S/A/B/C 评级
   */

  function noRampActive(state) {
    return Boolean(state && state.vsiRamp && !state.vsiRamp.vsi1 && !state.vsiRamp.vsi2);
  }

  function motorSteady50Hz(derived, motorId) {
    const m = derived && derived.motors ? derived.motors[motorId] : null;
    return Boolean(m && m.running && m.freq >= 50 && m.mode !== "vsi_ramp");
  }

  const EVENT_BANK = [
    {
      id: "evt_c01_3_trip_restart",
      code: "EM-01",
      severity: "紧急故障",
      title: "3#空压机 C01.3 非电气联锁跳机应急重起",
      brief:
        "现场工艺联锁误动导致 3#空压机工频柜 G17 跳闸停机，TCN 原料空气压力下降！工艺已复位就绪，请立即通过 2#变频器软起恢复 C01.3 运行。",
      parSeconds: 55,
      hint:
        "确认 G17、G19、BH04、BH05 手车均在工作位且地刀在分位 -> 合上变频进线柜 G19 使 2#变频带电待命 -> 在中控 DCS 面板点击 C01.3 执行 Start 软起并网。",
      isEligible: function (s, d) {
        return Boolean(d.bus3.live && d.motors.C01_3.mode === "dol" && noRampActive(s));
      },
      applyFault: function (s) {
        s.vsiRamp.vsi2 = null;
        s.cabinets.G17.breaker = "open";
        s.cabinets.G17.truck = "work";
        s.cabinets.G17.earth = "open";
        s.cabinets.G19.breaker = "open";
        s.cabinets.G19.truck = "work";
        s.cabinets.G19.earth = "open";
        s.cabinets.BH04.truck = "work";
        s.cabinets.BH05.truck = "work";
        s.cabinets.BH05.breaker = "open";
      },
      getObjectives: function (s, d) {
        const v2EnergizedOrDol =
          (s.cabinets.G19.truck === "work" && s.cabinets.G19.breaker === "closed") ||
          d.motors.C01_3.mode === "dol" ||
          d.motors.C01_3.mode === "vsi_run";
        return [
          {
            id: "vsi2_ready",
            text: "合上 G19 投入 2#变频电源 (或已切入 G17 工频)",
            done: Boolean(d.bus3.live && v2EnergizedOrDol)
          },
          {
            id: "c01_3_run",
            text: "中控启动 C01.3 升速至 50Hz 稳定运行",
            done: motorSteady50Hz(d, "C01_3")
          },
          {
            id: "air_two",
            text: "全站恢复至少 2 台空压机供气",
            done: d.airRunningCount >= 2 && noRampActive(s)
          }
        ];
      }
    },

    {
      id: "evt_c01_1_trip_restart",
      code: "EM-02",
      severity: "紧急故障",
      title: "1#空压机 C01.1 冷却水波动跳机应急恢复",
      brief:
        "1#空压机 C01.1 因冷却水流量瞬时低报联锁跳开 G03 工频开关，水压现已恢复正常。请核对 1#变频 2选1 钥匙与 G04 状态，尽快软起恢复 C01.1 供气。",
      parSeconds: 65,
      hint:
        "若 2选1 钥匙在 G12，先将 G12 分闸摇至试验位取匙解锁 G04；确认 G04 与 G12 地刀均分位、BH01/BH02 在工作位 -> 摇进并合上 G04 -> 中控 DCS 点击 C01.1 执行 Start。",
      isEligible: function (s, d) {
        return Boolean(
          d.bus1.live &&
            d.motors.C01_1.mode === "dol" &&
            d.motors.C01_2.mode !== "vsi_run" &&
            noRampActive(s)
        );
      },
      applyFault: function (s) {
        s.vsiRamp.vsi1 = null;
        s.cabinets.G03.breaker = "open";
        s.cabinets.G03.truck = "work";
        s.cabinets.G03.earth = "open";
        s.cabinets.G04.breaker = "open";
        s.cabinets.G04.earth = "open";
        s.cabinets.G12.breaker = "open";
        s.cabinets.G12.earth = "open";
        s.cabinets.BH01.truck = "work";
        s.cabinets.BH02.truck = "work";
        s.cabinets.BH02.breaker = "open";
      },
      getObjectives: function (s, d) {
        const g04ReadyOrDol =
          (s.vsi1KeyHolder === "G04" &&
            s.cabinets.G04.truck === "work" &&
            s.cabinets.G04.breaker === "closed") ||
          d.motors.C01_1.mode === "dol";
        return [
          {
            id: "g04_energized",
            text: "G04 持匙摇入工作位并合闸送 1#变频电源",
            done: Boolean(d.bus1.live && g04ReadyOrDol)
          },
          {
            id: "c01_1_run",
            text: "中控启动 C01.1 升速至 50Hz 稳定运行",
            done: motorSteady50Hz(d, "C01_1")
          },
          {
            id: "air_two",
            text: "全站恢复至少 2 台空压机供气",
            done: d.airRunningCount >= 2 && noRampActive(s)
          }
        ];
      }
    },

    {
      id: "evt_c01_2_trip_restart",
      code: "EM-03",
      severity: "紧急故障",
      title: "2#空压机 C01.2 仪表风压波动跳机重起",
      brief:
        "10kV II段 2#空压机 C01.2 工艺跳开 G11 工频开关。请通过 1#变频 II段进线柜 G12（核对 2选1 措施锁钥匙）远程重起 C01.2 恢复满负荷产气。",
      parSeconds: 80,
      hint:
        "若 2选1 钥匙在 G04，先分断 G04 并摇至试验位取出钥匙 -> 前往 G12 插入钥匙解锁并摇至工作位 -> 确认 G04/G12 地刀分位且 BH01/BH03 在工作位 -> 合上 G12 -> 中控点击 C01.2 执行 Start。",
      isEligible: function (s, d) {
        return Boolean(
          d.bus2.live &&
            d.motors.C01_2.mode === "dol" &&
            d.motors.C01_1.mode !== "vsi_run" &&
            noRampActive(s)
        );
      },
      applyFault: function (s) {
        s.vsiRamp.vsi1 = null;
        s.cabinets.G11.breaker = "open";
        s.cabinets.G11.truck = "work";
        s.cabinets.G11.earth = "open";
        s.cabinets.G12.breaker = "open";
        s.cabinets.G12.earth = "open";
        s.cabinets.G04.breaker = "open";
        s.cabinets.G04.earth = "open";
        s.cabinets.BH01.truck = "work";
        s.cabinets.BH03.truck = "work";
        s.cabinets.BH03.breaker = "open";
      },
      getObjectives: function (s, d) {
        return [
          {
            id: "g12_key_work",
            text: "将 2选1 钥匙移交至 G12 并摇入工作位",
            done: s.vsi1KeyHolder === "G12" && s.cabinets.G12.truck === "work"
          },
          {
            id: "c01_2_run",
            text: "合上 G12 并由中控启动 C01.2 至 50Hz 运行",
            done: motorSteady50Hz(d, "C01_2")
          },
          {
            id: "air_two",
            text: "全站恢复至少 2 台空压机稳定供气",
            done: d.airRunningCount >= 2 && noRampActive(s)
          }
        ];
      }
    },

    {
      id: "evt_swap_c01_1_to_c01_2",
      code: "DP-04",
      severity: "调度指令",
      title: "空压机定期热倒机：启动备机 C01.2 并停运 C01.1",
      brief:
        "接生产调度令：1#空压机 C01.1 计划停机做油路滤芯保养。请执行「先起备机、后停运机」无扰倒机，用 2选1 钥匙经 G12 启动 C01.2 并网后再停运 C01.1。",
      parSeconds: 95,
      hint:
        "1. 将 G04 摇至试验位施锁取出 2选1 钥匙 -> 2. 前往 G12 插匙解锁、摇至工作位并合上 G12 -> 3. 中控 Start 启动 C01.2 至 50Hz 工频运行 -> 4. 中控 Stop C01.1（或分断 G03）。",
      isEligible: function (s, d) {
        return Boolean(
          d.bus1.live &&
            d.bus2.live &&
            d.motors.C01_1.mode === "dol" &&
            !d.motors.C01_2.running &&
            noRampActive(s)
        );
      },
      applyFault: function (s) {
        s.vsiRamp.vsi1 = null;
        s.cabinets.G04.breaker = "open";
        s.cabinets.G04.earth = "open";
        s.cabinets.G12.breaker = "open";
        s.cabinets.G12.truck = "test";
        s.cabinets.G12.earth = "open";
        s.vsi1KeyHolder = "G04";
        s.cabinets.G11.truck = "work";
        s.cabinets.G11.breaker = "open";
        s.cabinets.G11.earth = "open";
        s.cabinets.BH01.truck = "work";
        s.cabinets.BH03.truck = "work";
        s.cabinets.BH03.breaker = "open";
      },
      getObjectives: function (s, d) {
        return [
          {
            id: "key_to_g12",
            text: "从 G04 取 2选1 钥匙解锁 G12 并摇至工作位",
            done: s.vsi1KeyHolder === "G12" && s.cabinets.G12.truck === "work"
          },
          {
            id: "c01_2_online",
            text: "启动备用空压机 C01.2 达 50Hz 正常运行",
            done: motorSteady50Hz(d, "C01_2")
          },
          {
            id: "c01_1_offline",
            text: "将 C01.1 停机转备用且维持全站 2 台机供气",
            done: !d.motors.C01_1.running && d.airRunningCount >= 2 && noRampActive(s)
          }
        ];
      }
    },

    {
      id: "evt_swap_c01_2_to_c01_1",
      code: "DP-05",
      severity: "调度指令",
      title: "空压机反向热倒机：启动备机 C01.1 并停运 C01.2",
      brief:
        "接生产调度令：1#空压机 C01.1 保养结束，现需将 2#空压机 C01.2 倒出转热备。请从 G12 移交 2选1 钥匙回 G04，先启动 C01.1 并网后再停运 C01.2。",
      parSeconds: 95,
      hint:
        "1. 确认 G12 分闸并摇至试验位施锁取匙 -> 2. 前往 G04 插匙解锁、摇至工作位并合上 G04 -> 3. 中控 Start 启动 C01.1 至 50Hz -> 4. 中控 Stop C01.2（或分断 G11）。",
      isEligible: function (s, d) {
        return Boolean(
          d.bus1.live &&
            d.bus2.live &&
            d.motors.C01_2.mode === "dol" &&
            !d.motors.C01_1.running &&
            noRampActive(s)
        );
      },
      applyFault: function (s) {
        s.vsiRamp.vsi1 = null;
        s.cabinets.G12.breaker = "open";
        s.cabinets.G12.earth = "open";
        s.cabinets.G04.breaker = "open";
        s.cabinets.G04.truck = "test";
        s.cabinets.G04.earth = "open";
        s.vsi1KeyHolder = "G12";
        s.cabinets.G12.truck = "work";
        s.cabinets.G03.truck = "work";
        s.cabinets.G03.breaker = "open";
        s.cabinets.G03.earth = "open";
        s.cabinets.BH01.truck = "work";
        s.cabinets.BH02.truck = "work";
        s.cabinets.BH02.breaker = "open";
      },
      getObjectives: function (s, d) {
        return [
          {
            id: "key_to_g04",
            text: "从 G12 取 2选1 钥匙解锁 G04 并摇至工作位",
            done: s.vsi1KeyHolder === "G04" && s.cabinets.G04.truck === "work"
          },
          {
            id: "c01_1_online",
            text: "启动 C01.1 升速至 50Hz 正常运行",
            done: motorSteady50Hz(d, "C01_1")
          },
          {
            id: "c01_2_offline",
            text: "将 C01.2 停机转备用且维持全站 2 台机供气",
            done: !d.motors.C01_2.running && d.airRunningCount >= 2 && noRampActive(s)
          }
        ];
      }
    },

    {
      id: "evt_interlock_hunt_vsi1",
      code: "EM-06",
      severity: "紧急故障",
      title: "跨柜地刀与切换柜检修遗留：排查联锁抢起 C01.1",
      brief:
        "1#空压机 C01.1 停机急需重起，但白班检修在 1#变频回路遗留了安全措施（对侧 G12 接地刀未分、切换柜 BH02 手车在试验位）！请逐一解除联锁并启动 C01.1。",
      parSeconds: 85,
      hint:
        "注意跨柜联锁：1. 先去 II段 G12 分开接地刀 -> 2. 去变频切换区将 BH01、BH02 手车摇至工作位 -> 3. 将 G04 摇至工作位并合闸 -> 4. 中控 DCS 点击 C01.1 执行 Start。",
      isEligible: function (s, d) {
        return Boolean(
          d.bus1.live &&
            d.motors.C01_2.mode !== "vsi_run" &&
            (d.motors.C01_3.running || d.motors.C01_2.running) &&
            noRampActive(s)
        );
      },
      applyFault: function (s) {
        s.vsiRamp.vsi1 = null;
        s.cabinets.G03.breaker = "open";
        s.cabinets.G03.truck = "work";
        s.cabinets.G03.earth = "open";
        s.cabinets.G04.breaker = "open";
        s.cabinets.G04.truck = "test";
        s.cabinets.G04.earth = "open";
        s.cabinets.G12.breaker = "open";
        s.cabinets.G12.truck = "test";
        s.cabinets.G12.earth = "closed";
        s.vsi1KeyHolder = "G04";
        s.cabinets.BH01.truck = "work";
        s.cabinets.BH02.breaker = "open";
        s.cabinets.BH02.truck = "test";
      },
      getObjectives: function (s, d) {
        return [
          {
            id: "g12_earth_open",
            text: "解除对侧柜 G12 跨柜接地刀闭锁 (分地刀)",
            done: s.cabinets.G12.earth === "open"
          },
          {
            id: "bh02_work",
            text: "将切换柜 BH01 与 BH02 手车均恢复至工作位",
            done: s.cabinets.BH01.truck === "work" && s.cabinets.BH02.truck === "work"
          },
          {
            id: "c01_1_started",
            text: "摇进合上 G04 并中控启动 C01.1 至 50Hz",
            done: motorSteady50Hz(d, "C01_1") && noRampActive(s)
          }
        ];
      }
    },

    {
      id: "evt_src1_loss_manual_tie",
      code: "EM-07",
      severity: "紧急故障",
      title: "10kV I段市电失压（BZT退出）：手动倒母联 G10 抢送电",
      brief:
        "上游 10kV I路专线突发失压！因 G10 母联 BZTLINK 压板此前退出定检，备自投未动作，10kV I段母线与 1#主变失电、C01.1 欠压跳闸。请手动倒母联恢复 I段母线并启动备机保证双机供气！",
      parSeconds: 105,
      hint:
        "防反送电原则：1. 先分断失压进线柜 G01（建议摇至试验位） -> 2. 确认 G07、G10 在工作位后合上母联 G10 恢复 I段与 1#主变供电 -> 3. 若当前仅 1 台空压机运行，用 1#变频启动 C01.2 或 C01.1 恢复双机供气。",
      isEligible: function (s, d) {
        return Boolean(
          s.sources.SRC1 &&
            s.sources.SRC2 &&
            d.bus1.live &&
            d.bus2.live &&
            !d.tie12Conducting &&
            !d.tie23Conducting &&
            noRampActive(s)
        );
      },
      applyFault: function (s) {
        s.bztLink = false;
        s.sources.SRC1 = false;
        s.vsiRamp.vsi1 = null;
        s.cabinets.G01.truck = "work";
        s.cabinets.G01.breaker = "closed";
        s.cabinets.G03.breaker = "open";
        s.cabinets.G04.breaker = "open";
        s.cabinets.BH02.breaker = "open";
        s.cabinets.G07.truck = "work";
        s.cabinets.G10.truck = "work";
        s.cabinets.G10.breaker = "open";
      },
      getObjectives: function (s, d) {
        return [
          {
            id: "g01_open_iso",
            text: "分断失压进线柜 G01 防止向市电外网反送电",
            done: s.cabinets.G01.breaker === "open"
          },
          {
            id: "g10_tie_live",
            text: "合上母联 G10 恢复 10kV I段与 0.4kV I段供电",
            done: Boolean(d.tie12Conducting && d.bus1.live && d.lvBus1Live)
          },
          {
            id: "two_comp_running",
            text: "恢复全站至少 2 台空压机 50Hz 并网供气",
            done: d.airRunningCount >= 2 && noRampActive(s)
          }
        ];
      }
    },

    {
      id: "evt_src1_restored_unloop",
      code: "DP-08",
      severity: "调度指令",
      title: "10kV I段市电恢复：严禁合环，分母联 G10 倒回独立供电",
      brief:
        "供电局通知 10kV I路市电已恢复正常 10.2kV 电压！当前全站正由 II段经母联 G10 跨段带 I段运行。请严格按防合环规程倒回三路独立供电并投用 BZT 压板。",
      parSeconds: 70,
      hint:
        "严禁先合 G01 造成两路市电合环！正确顺序：1. 先分断母联断路器 G10 -> 2. 将 G01 摇至工作位并合上 G01 恢复 I段独立受电 -> 3. 投用 G10 柜门 BZTLINK 备自投压板（若空压机因短时断母联跳机请重起补足 2 台）。",
      isEligible: function (s, d) {
        return Boolean(
          d.tie12Conducting &&
            s.sources.SRC2 &&
            !(s.cabinets.G01.truck === "work" && s.cabinets.G01.breaker === "closed") &&
            noRampActive(s)
        );
      },
      applyFault: function (s) {
        s.sources.SRC1 = true;
        s.cabinets.G01.groundWire = false;
        s.cabinets.G01.breaker = "open";
      },
      getObjectives: function (s, d) {
        return [
          {
            id: "g10_opened",
            text: "先分断母联 G10 解除跨段联络 (严禁合环)",
            done: s.cabinets.G10.breaker === "open" && !d.tie12Conducting
          },
          {
            id: "g01_closed",
            text: "摇进并合上 G01 恢复 10kV I段独立市电供电",
            done:
              s.cabinets.G01.truck === "work" &&
              s.cabinets.G01.breaker === "closed" &&
              d.bus1.live
          },
          {
            id: "bzt_and_air",
            text: "投用 BZTLINK 压板且保持至少 2 台空压机运行",
            done: Boolean(s.bztLink && d.airRunningCount >= 2 && noRampActive(s))
          }
        ];
      }
    },

    {
      id: "evt_src3_loss_manual_tie",
      code: "EM-09",
      severity: "紧急故障",
      title: "10kV III段市电失压（BZT未投）：手动投母联 G16 并重起 C01.3",
      brief:
        "10kV III段外部进线突发失压且备自投未投用，III段母线失电导致 3#空压机 C01.3 低电压保护跳闸！请先隔离失压进线 G22，合上 II-III 母联 G16 后重起 C01.3。",
      parSeconds: 95,
      hint:
        "1. 分断失压进线柜 G22 -> 2. 确认 G15、G16 手车在工作位后合上母联 G16 使 III段恢复带电 -> 3. 合上 G19 使 2#变频待命 -> 4. 中控 DCS 点击 C01.3 执行 Start。",
      isEligible: function (s, d) {
        return Boolean(
          s.sources.SRC3 &&
            s.sources.SRC2 &&
            d.bus2.live &&
            d.bus3.live &&
            !d.tie12Conducting &&
            !d.tie23Conducting &&
            noRampActive(s)
        );
      },
      applyFault: function (s) {
        s.bztLink = false;
        s.sources.SRC3 = false;
        s.vsiRamp.vsi2 = null;
        s.cabinets.G22.truck = "work";
        s.cabinets.G22.breaker = "closed";
        s.cabinets.G17.breaker = "open";
        s.cabinets.G17.truck = "work";
        s.cabinets.G17.earth = "open";
        s.cabinets.G19.breaker = "open";
        s.cabinets.G19.truck = "work";
        s.cabinets.G19.earth = "open";
        s.cabinets.BH04.truck = "work";
        s.cabinets.BH05.truck = "work";
        s.cabinets.BH05.breaker = "open";
        s.cabinets.G15.truck = "work";
        s.cabinets.G16.truck = "work";
        s.cabinets.G16.breaker = "open";
      },
      getObjectives: function (s, d) {
        return [
          {
            id: "g22_isolated",
            text: "分断失压进线柜 G22 防止向外网反送电",
            done: s.cabinets.G22.breaker === "open"
          },
          {
            id: "g16_closed",
            text: "合上母联 G16 由 II段向 10kV III段送电",
            done: Boolean(d.tie23Conducting && d.bus3.live)
          },
          {
            id: "c01_3_restarted",
            text: "经 G19 + 2#变频重起 C01.3 恢复双机供气",
            done: motorSteady50Hz(d, "C01_3") && d.airRunningCount >= 2 && noRampActive(s)
          }
        ];
      }
    },

    {
      id: "evt_src3_restored_unloop",
      code: "DP-10",
      severity: "调度指令",
      title: "10kV III段外电恢复：分断母联 G16 倒回 G22 独立受电",
      brief:
        "10kV III路外部市电已恢复正常供电！当前 III段正由 II段经母联 G16 跨段供电，请按防合环原则倒回 G22 独立进线供电，并确保全站至少 2 台空压机稳定运行。",
      parSeconds: 85,
      hint:
        "防合环顺序：1. 先分断母联 G16（III段短时失压会自动跳开 G17） -> 2. 摇进并合上 G22 恢复 III段独立带电 -> 3. 合上 G19 并中控 Start 重起 C01.3 恢复双机运行。",
      isEligible: function (s, d) {
        return Boolean(
          d.tie23Conducting &&
            s.sources.SRC2 &&
            !(s.cabinets.G22.truck === "work" && s.cabinets.G22.breaker === "closed") &&
            noRampActive(s)
        );
      },
      applyFault: function (s) {
        s.sources.SRC3 = true;
        s.cabinets.G22.groundWire = false;
        s.cabinets.G22.breaker = "open";
      },
      getObjectives: function (s, d) {
        return [
          {
            id: "g16_open",
            text: "分断 II-III 母联 G16 解除跨段供电",
            done: s.cabinets.G16.breaker === "open" && !d.tie23Conducting
          },
          {
            id: "g22_closed",
            text: "摇进并合上 G22 恢复 10kV III段独立供电",
            done:
              s.cabinets.G22.truck === "work" &&
              s.cabinets.G22.breaker === "closed" &&
              d.bus3.live
          },
          {
            id: "air_restored",
            text: "确保全站至少 2 台空压机 50Hz 稳定供气",
            done: d.airRunningCount >= 2 && noRampActive(s)
          }
        ];
      }
    },

    {
      id: "evt_tr1_trip_lv_tie_rescue",
      code: "EM-11",
      severity: "紧急故障",
      title: "1#主变 G06 跳闸致 0.4kV I段失电：投入低压母联抢通辅机",
      brief:
        "1#主变高压柜 G06 突发重瓦斯告警跳闸退至试验位，0.4kV I段低压母线失电！请立即隔离失压低压进线 A01，将冷备低压母联 LV_TIE 摇入并合闸，由 2#主变恢复双段 0.4kV 供电。",
      parSeconds: 65,
      hint:
        "0.4kV 母联互锁规程：1. 先分断失压侧 0.4kV I段总开关 A01（建议摇至试验位）解除低压合环互锁 -> 2. 将低压母联 LV_TIE 从试验位摇至工作位 -> 3. 合上 LV_TIE。",
      isEligible: function (s, d) {
        return Boolean(
          d.tr1Live &&
            d.tr2Live &&
            d.lvBus1Live &&
            d.lvBus2Live &&
            !d.lvTieConducting &&
            noRampActive(s)
        );
      },
      applyFault: function (s) {
        s.cabinets.G06.breaker = "open";
        s.cabinets.G06.truck = "test";
        s.cabinets.A01.truck = "work";
        s.cabinets.A01.breaker = "closed";
        s.cabinets.LV_TIE.truck = "test";
        s.cabinets.LV_TIE.breaker = "open";
      },
      getObjectives: function (s, d) {
        return [
          {
            id: "a01_open",
            text: "分断失压侧 0.4kV 总开关 A01 解除低压互锁",
            done: s.cabinets.A01.breaker === "open"
          },
          {
            id: "lv_tie_work",
            text: "将 0.4kV 母联 LV_TIE 摇入工作位并合闸",
            done: d.lvTieConducting
          },
          {
            id: "lv_both_live",
            text: "恢复 0.4kV I段与 II段双段辅机母线带电",
            done: Boolean(d.lvBus1Live && d.lvBus2Live)
          }
        ];
      }
    },

    {
      id: "evt_tr1_repaired_lv_normal",
      code: "DP-12",
      severity: "调度指令",
      title: "1#主变消缺完毕：退出低压母联 LV_TIE 恢复双变分列运行",
      brief:
        "1#主变试验合格具备送电条件。当前 0.4kV 正经 LV_TIE 单变跨段运行，请先送 1#主变高压侧 G06，退出并摇出 LV_TIE 至试验位冷备后合上 A01 恢复双变独立供电。",
      parSeconds: 70,
      hint:
        "1. 确认 G06 地刀在分位，将 G06 摇至工作位并合闸为 1#主变充电 -> 2. 分断低压母联 LV_TIE 并摇回试验位冷备 -> 3. 将 A01 摇至工作位并合闸。",
      isEligible: function (s, d) {
        return Boolean(d.lvTieConducting && d.bus1.live && d.tr2Live && noRampActive(s));
      },
      applyFault: function (s) {
        s.cabinets.G06.earth = "open";
        s.cabinets.G06.breaker = "open";
      },
      getObjectives: function (s, d) {
        return [
          {
            id: "tr1_charged",
            text: "摇进并合上 G06 恢复 1#主变高压侧受电",
            done: Boolean(d.tr1Live)
          },
          {
            id: "lv_tie_cold",
            text: "分断 0.4kV 母联 LV_TIE 并退回试验位冷备",
            done:
              s.cabinets.LV_TIE.breaker === "open" &&
              s.cabinets.LV_TIE.truck === "test"
          },
          {
            id: "a01_restored",
            text: "合上 A01 恢复 0.4kV I/II段双主变分列供电",
            done: Boolean(d.lvBus1Live && d.lvBus2Live && !d.lvTieConducting)
          }
        ];
      }
    },

    {
      id: "evt_bzt_and_cap_readiness",
      code: "DP-13",
      severity: "调度指令",
      title: "雷雨季防晃电整备：恢复母联 BZT 热备与三段无功电容补偿",
      brief:
        "气象台发布强雷暴预警！巡检发现 I-II 母联 G07/G10 仍在试验位、BZTLINK 压板未投，且 I/II 段无功电容柜 G05、G13 分闸未投。请立即完成防晃电热备与无功整备。",
      parSeconds: 65,
      hint:
        "1. 将母联隔离柜 G07 与母联柜 G10 手车均摇至工作位（保持 G10 开关在分闸热备位） -> 2. 投用 G10 柜门 BZTLINK 压板 -> 3. 确认 G05、G13 在工作位并合上断路器投运电容补偿。",
      isEligible: function (s, d) {
        return Boolean(
          d.bus1.live &&
            d.bus2.live &&
            d.bus3.live &&
            !d.tie12Conducting &&
            !d.tie23Conducting &&
            noRampActive(s)
        );
      },
      applyFault: function (s) {
        s.bztLink = false;
        s.cabinets.G07.truck = "test";
        s.cabinets.G10.breaker = "open";
        s.cabinets.G10.truck = "test";
        s.cabinets.G05.breaker = "open";
        s.cabinets.G05.earth = "open";
        s.cabinets.G05.truck = "work";
        s.cabinets.G13.breaker = "open";
        s.cabinets.G13.earth = "open";
        s.cabinets.G13.truck = "work";
      },
      getObjectives: function (s, d) {
        return [
          {
            id: "tie_hot_standby",
            text: "将 G07 与 G10 摇至工作位分闸热备",
            done:
              s.cabinets.G07.truck === "work" &&
              s.cabinets.G10.truck === "work" &&
              s.cabinets.G10.breaker === "open"
          },
          {
            id: "bzt_on",
            text: "投用 G10 母联备自投压板 BZTLINK",
            done: Boolean(s.bztLink)
          },
          {
            id: "caps_live",
            text: "投运 I段 G05 与 II段 G13 并联电容器组",
            done: Boolean(d.cap1Live && d.cap2Live)
          }
        ];
      }
    }
  ];

  const FALLBACK_EVENT = {
    id: "evt_universal_power_recovery",
    code: "EM-99",
    severity: "紧急故障",
    title: "全站异常工况综合恢复：重建母线供电与双空压机产气",
    brief:
      "当前全站处于非标准停电或欠负荷工况。外部三路 10kV 市电现已正常来电，请按五防规程恢复至少两段 10kV 母线、双段 0.4kV 辅机供电，并软起至少 2 台空压机恢复 TCN 满产！",
    parSeconds: 135,
    hint:
      "1. 若进线或馈线挂有接地线/合有地刀，先拆地线、分地刀 -> 2. 先摇进 PT 柜与进线柜合闸恢复 10kV 母线 -> 3. 合上 G06/G14 及 A01/B01（或 LV_TIE）恢复双段 0.4kV -> 4. 经 1# 与 2# 变频器分别启动两台空压机至 50Hz。",
    isEligible: function () {
      return true;
    },
    applyFault: function (s, d) {
      s.sources.SRC1 = true;
      s.sources.SRC2 = true;
      s.sources.SRC3 = true;
      s.vsiRamp.vsi1 = null;
      s.vsiRamp.vsi2 = null;
      // 若传入工况本来已完全健康，则模拟 I段进线 + C01.3 复合跳闸以构成有效挑战
      if (d.bus1.live && d.bus2.live && d.lvBus1Live && d.lvBus2Live && d.airRunningCount >= 2) {
        s.bztLink = false;
        s.cabinets.G01.breaker = "open";
        s.cabinets.G03.breaker = "open";
        s.cabinets.G17.breaker = "open";
        s.cabinets.G19.breaker = "open";
      }
    },
    getObjectives: function (s, d) {
      const busCount =
        (d.bus1.live ? 1 : 0) + (d.bus2.live ? 1 : 0) + (d.bus3.live ? 1 : 0);
      return [
        {
          id: "hv_buses",
          text: "恢复至少两段 10kV 母线正常带电",
          done: busCount >= 2
        },
        {
          id: "lv_buses",
          text: "恢复 0.4kV I段与 II段双段辅机母线带电",
          done: Boolean(d.lvBus1Live && d.lvBus2Live)
        },
        {
          id: "two_motors",
          text: "启动并保持至少 2 台空压机 50Hz 稳定供气",
          done: d.airRunningCount >= 2 && noRampActive(s)
        }
      ];
    }
  };

  function getEventCatalog() {
    return EVENT_BANK.concat([FALLBACK_EVENT]).map(function (ev) {
      return {
        id: ev.id,
        code: ev.code,
        severity: ev.severity,
        title: ev.title,
        parSeconds: ev.parSeconds
      };
    });
  }

  function pickNextEvent(state, derived, opts) {
    const options = opts || {};
    if (options.eventId) {
      const all = EVENT_BANK.concat([FALLBACK_EVENT]);
      for (let i = 0; i < all.length; i++) {
        if (all[i].id === options.eventId) return all[i];
      }
    }

    const recentIds = Array.isArray(options.excludeEventIds) ? options.excludeEventIds : [];
    const eligible = EVENT_BANK.filter(function (ev) {
      try {
        return Boolean(ev.isEligible(state, derived));
      } catch (e) {
        return false;
      }
    });

    if (eligible.length === 0) {
      return FALLBACK_EVENT;
    }

    const fresh = eligible.filter(function (ev) {
      return recentIds.indexOf(ev.id) < 0;
    });
    const pool = fresh.length > 0 ? fresh : eligible;
    const pickIdx = Math.floor(Math.random() * pool.length);
    return pool[pickIdx] || pool[0];
  }

  function createRound(opts) {
    const Engine = window.ALPowerEngine;
    const options = opts || {};
    const roundNo = Math.max(1, Math.floor(Number(options.roundNo) || 1));
    const baseState = Engine.cloneState(options.baseState || Engine.createPresetState("normal"));
    baseState.vsiRamp = { vsi1: null, vsi2: null };

    const baseDerived = Engine.evaluateDerived(baseState);
    const ev = pickNextEvent(baseState, baseDerived, {
      eventId: options.eventId || null,
      excludeEventIds: options.excludeEventIds || []
    });

    const faultedState = Engine.cloneState(baseState);
    ev.applyFault(faultedState, baseDerived);
    const faultDerived = Engine.evaluateDerived(faultedState);

    // 若故障注入后意外已满足全部目标（极端自定义初态），切换至通用综合恢复故障保证关卡可玩性
    let chosenEv = ev;
    const initObjs = chosenEv.getObjectives(faultedState, faultDerived);
    const alreadyDone = initObjs.length > 0 && initObjs.every(function (o) { return Boolean(o.done); });
    if (alreadyDone && chosenEv.id !== FALLBACK_EVENT.id && !options.eventId) {
      chosenEv = FALLBACK_EVENT;
      FALLBACK_EVENT.applyFault(faultedState, faultDerived);
    }

    return {
      roundNo: roundNo,
      event: chosenEv,
      preFaultState: Engine.cloneState(baseState),
      initialFaultState: Engine.cloneState(faultedState),
      startedAtMs: Date.now(),
      finishedAtMs: 0,
      validActions: 0,
      errorCount: 0,
      errors: [],
      hintUsed: false,
      hintVisible: false,
      completed: false,
      result: null
    };
  }

  function evaluateRound(round, state, precomputedDerived) {
    if (!round || !round.event || !state) {
      return {
        objectives: [],
        doneCount: 0,
        totalCount: 0,
        isComplete: false
      };
    }
    const Engine = window.ALPowerEngine;
    const derived = precomputedDerived || Engine.evaluateDerived(state);
    const objectives = round.event.getObjectives(state, derived);
    let doneCount = 0;
    for (let i = 0; i < objectives.length; i++) {
      if (objectives[i].done) doneCount += 1;
    }
    const isComplete =
      objectives.length > 0 &&
      doneCount === objectives.length &&
      noRampActive(state);

    return {
      objectives: objectives,
      doneCount: doneCount,
      totalCount: objectives.length,
      isComplete: isComplete
    };
  }

  /**
   * 结算本局评分：
   * - 速度分 (0-40)：elapsedSec <= parSeconds 得满分 40，超时平滑递减至最低 10 分
   * - 准确率分 (0-60)：结合 validActions / totalAttempts 比例、每次五防/联锁误操作扣 8 分、使用提示扣 5 分，钳制 [0, 60]
   * - 总分 (0-100) 与评级：S (>=92 且 0 误操作) / A (>=80) / B (>=65) / C (<65)
   */
  function computeRoundScore(round, nowMs) {
    if (!round || !round.event) return null;
    const endMs = round.finishedAtMs || nowMs || Date.now();
    const elapsedSec = Math.max(1, Math.round((endMs - round.startedAtMs) / 1000));
    const parSeconds = Math.max(15, Number(round.event.parSeconds) || 60);

    let speedPts = 40;
    if (elapsedSec > parSeconds) {
      const overSec = elapsedSec - parSeconds;
      const decaySpan = Math.max(35, Math.round(parSeconds * 1.5));
      const penalty = Math.ceil((overSec / decaySpan) * 30);
      speedPts = Math.max(10, 40 - penalty);
    }

    const validActions = Math.max(0, Number(round.validActions) || 0);
    const errorCount = Math.max(0, Number(round.errorCount) || 0);
    const totalAttempts = validActions + errorCount;
    const accuracyRatio = totalAttempts > 0 ? validActions / totalAttempts : 1;
    const accuracyPct = Math.round(accuracyRatio * 100);

    const ratioDeduction = errorCount > 0 ? Math.round((1 - accuracyRatio) * 12) : 0;
    const errorDeduction = errorCount * 8;
    const hintDeduction = round.hintUsed ? 5 : 0;
    const accuracyPts = Math.max(
      0,
      Math.min(60, 60 - errorDeduction - ratioDeduction - hintDeduction)
    );

    const totalScore = Math.max(0, Math.min(100, speedPts + accuracyPts));

    let grade = "C";
    let gradeLabel = "超时或多次违章 · 需加强规程演练";
    if (totalScore >= 92 && errorCount === 0) {
      grade = "S";
      gradeLabel = "零失误金牌处置 · 标准示范级";
    } else if (totalScore >= 80) {
      grade = "A";
      gradeLabel = "快速准确处置 · 优良值班水平";
    } else if (totalScore >= 65) {
      grade = "B";
      gradeLabel = "完成故障恢复 · 操作尚有优化空间";
    }

    return {
      totalScore: totalScore,
      grade: grade,
      gradeLabel: gradeLabel,
      speedPts: speedPts,
      accuracyPts: accuracyPts,
      elapsedSec: elapsedSec,
      parSeconds: parSeconds,
      validActions: validActions,
      errorCount: errorCount,
      totalAttempts: totalAttempts,
      accuracyPct: accuracyPct,
      hintUsed: Boolean(round.hintUsed)
    };
  }

  window.ALGameEngine = {
    getEventCatalog: getEventCatalog,
    createRound: createRound,
    evaluateRound: evaluateRound,
    computeRoundScore: computeRoundScore
  };
})();
