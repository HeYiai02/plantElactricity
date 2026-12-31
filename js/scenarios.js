(function () {
  "use strict";

  /**
   * 12套标准操作票与应急倒闸演练库
   * 覆盖：
   * - Word SOP (ALDGG-SOP-ASU/PRO-351) 第 6.2.3 ~ 6.2.11 节全部核心送停电与母联倒闸流程
   * - Excel (中压电动机非电气故障停机应急操作 checklist) 全部空压机变频重起与 2选1钥匙倒换工况
   */
  const SCENARIOS = [
    // ==================== 一、空压机变频「一带二」应急与倒机操作 ====================
    {
      id: "chk_c013_restart",
      group: "变频「一带二」空压机应急操作 (Excel表)",
      title: "当前实况应急重起：C01.3 跳闸后合 G19 待命并由中控远程启动恢复",
      desc: "从工厂当前实况（C01.1、C01.3 同时运行，C01.2 备用）出发：模拟 C01.3 非电气跳闸后，核对 G17/G19 无告警及 BH04/BH05 在工作位，合上 G19 使 2#变频器输入带电待命，最后由中控室点击 C01.3 执行 Start 远程软起切入 G17 工频运行。",
      initState: function (engine) {
        return engine.createPresetState("normal");
      },
      steps: [
        {
          cabId: "G17",
          kind: "action",
          text: "模拟故障触发：运行中的 C01.3 发生非电气跳闸（G17 分闸，现仅剩 C01.1 单机运行）",
          action: { type: "breaker", cabId: "G17", target: "open" },
          check: function (s) {
            return s.cabinets.G17.breaker === "open";
          }
        },
        {
          cabId: "G17",
          kind: "check",
          text: "检查 III段 G17 柜、G19 柜及 2#变频柜无告警，确认 G17、G19 手车在工作位且接地刀在分位",
          check: function (s) {
            return (
              s.cabinets.G17.truck === "work" &&
              s.cabinets.G17.earth === "open" &&
              s.cabinets.G19.truck === "work" &&
              s.cabinets.G19.earth === "open"
            );
          }
        },
        {
          cabId: "BH05",
          kind: "check",
          text: "确认 2#VSI 隔离柜 BH04 与切换出线柜 BH05 手车均在工作位",
          check: function (s) {
            return s.cabinets.BH04.truck === "work" && s.cabinets.BH05.truck === "work";
          }
        },
        {
          cabId: "G19",
          kind: "action",
          text: "合上 2#变频进线柜 G19 开关，使 2#中压变频器输入带电待命",
          action: { type: "breaker", cabId: "G19", target: "closed" },
          check: function (s, d) {
            return s.cabinets.G19.breaker === "closed" || d.motors.C01_3.running;
          }
        },
        {
          cabId: "C01_3",
          kind: "action",
          text: "中控室点击压缩机 C01.3 -> Start 远程启动，由 2#变频器软起至 50Hz 同期合上 G17 工频开关",
          action: { type: "dcsMotor", motorId: "C01_3", op: "start" },
          check: function (s, d) {
            return (
              (s.cabinets.G17.breaker === "closed" && d.motors.C01_3.running) ||
              d.motors.C01_3.mode === "vsi_run"
            );
          }
        }
      ]
    },

    {
      id: "chk_standby_switchover",
      group: "变频「一带二」空压机应急操作 (Excel表)",
      title: "当前实况无扰倒机：倒 2选1 钥匙 + 中控远程启动 C01.2，停 C01.3 转备用",
      desc: "从当前实况（C01.1、C01.3 运行，C01.2 备用，1#变频器钥匙在 I段 G04）出发：将 2选1 钥匙从 G04 倒至 II段 G12，核对 G04/G12 接地刀均在分位及 BH01/BH03 在工作位，合上 G12 待命后由中控室远程启动 C01.2，再分断 G17 停运 C01.3 转为备用。",
      initState: function (engine) {
        return engine.createPresetState("normal");
      },
      steps: [
        {
          cabId: "G04",
          kind: "action",
          text: "确认 I段 G04 在分位后，将 G04 手车摇至试验位",
          action: { type: "truck", cabId: "G04", target: "test" },
          check: function (s) {
            return s.cabinets.G04.truck === "test";
          }
        },
        {
          cabId: "G04",
          kind: "action",
          text: "打开 G04 柜门施锁并取出「2选1措施锁钥匙」",
          action: { type: "vsiKey", op: "take_G04" },
          check: function (s) {
            return s.vsi1KeyHolder === "FREE" || s.vsi1KeyHolder === "G12";
          }
        },
        {
          cabId: "G12",
          kind: "action",
          text: "打开 II段 G12 柜门，插入「2选1钥匙」解锁 G12 手车",
          action: { type: "vsiKey", op: "unlock_G12" },
          check: function (s) {
            return s.vsi1KeyHolder === "G12";
          }
        },
        {
          cabId: "G12",
          kind: "check",
          text: "确认 G04 (AH04) 与 G12 (AH12) 接地刀闸均在分位，且工频柜 G11 手车在工作位分闸",
          check: function (s) {
            return (
              s.cabinets.G04.earth === "open" &&
              s.cabinets.G12.earth === "open" &&
              s.cabinets.G11.truck === "work" &&
              s.cabinets.G11.earth === "open"
            );
          }
        },
        {
          cabId: "G12",
          kind: "action",
          text: "将 G12 手车摇至工作位",
          action: { type: "truck", cabId: "G12", target: "work" },
          check: function (s) {
            return s.cabinets.G12.truck === "work";
          }
        },
        {
          cabId: "BH03",
          kind: "check",
          text: "确认 1#VSI 隔离柜 BH01 与切换出线柜 BH03 手车均在工作位",
          check: function (s) {
            return s.cabinets.BH01.truck === "work" && s.cabinets.BH03.truck === "work";
          }
        },
        {
          cabId: "G12",
          kind: "action",
          text: "合上 G12 开关，使 1#中压变频器输入带电待命",
          action: { type: "breaker", cabId: "G12", target: "closed" },
          check: function (s, d) {
            return s.cabinets.G12.breaker === "closed" || d.motors.C01_2.running;
          }
        },
        {
          cabId: "C01_2",
          kind: "action",
          text: "中控室点击压缩机 C01.2 -> Start 远程启动，软起至 50Hz 同期切入 G11 工频（进入三机短时并列）",
          action: { type: "dcsMotor", motorId: "C01_2", op: "start" },
          check: function (s, d) {
            return (
              (s.cabinets.G11.breaker === "closed" && d.motors.C01_2.running) ||
              d.motors.C01_2.mode === "vsi_run"
            );
          }
        },
        {
          cabId: "G17",
          kind: "action",
          text: "管网压力平衡后，分断 III段 G17 开关将 C01.3 停机转为备用（完成倒机）",
          action: { type: "breaker", cabId: "G17", target: "open" },
          check: function (s, d) {
            return !d.motors.C01_3.running && d.airRunningCount === 2;
          }
        }
      ]
    },

    {
      id: "chk_c012_key_swap",
      group: "变频「一带二」空压机应急操作 (Excel表)",
      title: "Excel工况：C01.1+C01.2 同运时 C01.2 跳闸重起 (倒 2选1 钥匙 + 中控启动)",
      desc: "Excel表第 8-16 行工况：C01.1、C01.2 同运且 1#变频器停在 I段 G04 备用时，模拟 C01.2 跳闸后倒换 2选1 钥匙至 G12，核对双柜地刀分位及 BH01/BH03 工作位，合上 G12 待命后由中控室远程启动 C01.2。",
      initState: function (engine) {
        return engine.createPresetState("normal_12");
      },
      steps: [
        {
          cabId: "G11",
          kind: "action",
          text: "模拟故障触发：运行中的 C01.2 发生非电气跳闸（G11 分闸，现仅剩 C01.1 单机运行）",
          action: { type: "breaker", cabId: "G11", target: "open" },
          check: function (s) {
            return s.cabinets.G11.breaker === "open";
          }
        },
        {
          cabId: "G04",
          kind: "check",
          text: "核对 I段 G04 柜开关在分位、手车在工作位",
          check: function (s) {
            return s.cabinets.G04.breaker === "open" && s.cabinets.G04.truck === "work";
          }
        },
        {
          cabId: "G04",
          kind: "action",
          text: "将 G04 柜手车由工作位摇至试验位",
          action: { type: "truck", cabId: "G04", target: "test" },
          check: function (s) {
            return s.cabinets.G04.truck === "test";
          }
        },
        {
          cabId: "G04",
          kind: "action",
          text: "打开 G04 前柜门施锁，取出「2选1措施锁钥匙」并关门",
          action: { type: "vsiKey", op: "take_G04" },
          check: function (s) {
            return s.vsi1KeyHolder === "FREE" || s.vsi1KeyHolder === "G12";
          }
        },
        {
          cabId: "G11",
          kind: "check",
          text: "检查 II段 G11 柜综保、G12 柜综保及 1#变频器面板无报警",
          check: function (s) {
            return s.cabinets.G11.truck === "work" && s.cabinets.G11.earth === "open";
          }
        },
        {
          cabId: "G12",
          kind: "action",
          text: "打开 G12 柜前柜门，用「2选1钥匙」将 G12 手车解锁并关门",
          action: { type: "vsiKey", op: "unlock_G12" },
          check: function (s) {
            return s.vsi1KeyHolder === "G12";
          }
        },
        {
          cabId: "G12",
          kind: "check",
          text: "确认 G12 断路器在分位，且 G04 (AH04) 与 G12 (AH12) 接地刀闸均在分位",
          check: function (s) {
            return (
              s.cabinets.G12.breaker === "open" &&
              s.cabinets.G04.earth === "open" &&
              s.cabinets.G12.earth === "open"
            );
          }
        },
        {
          cabId: "G12",
          kind: "action",
          text: "将 G12 手车摇至工作位（注：原Excel第15行笔误写为实验位，送电须摇至工作位）",
          action: { type: "truck", cabId: "G12", target: "work" },
          check: function (s) {
            return s.cabinets.G12.truck === "work";
          }
        },
        {
          cabId: "BH03",
          kind: "check",
          text: "确认 1#VSI 隔离柜 BH01 与切换出线柜 BH03 手车均在工作位",
          check: function (s) {
            return s.cabinets.BH01.truck === "work" && s.cabinets.BH03.truck === "work";
          }
        },
        {
          cabId: "G12",
          kind: "action",
          text: "合上 G12 开关，使 1#中压变频器输入带电待命",
          action: { type: "breaker", cabId: "G12", target: "closed" },
          check: function (s, d) {
            return s.cabinets.G12.breaker === "closed" || d.motors.C01_2.running;
          }
        },
        {
          cabId: "C01_2",
          kind: "action",
          text: "中控室点击压缩机 C01.2 -> Start 远程启动，软起至 50Hz 同期切入 G11 工频运行",
          action: { type: "dcsMotor", motorId: "C01_2", op: "start" },
          check: function (s, d) {
            return (
              (s.cabinets.G11.breaker === "closed" && d.motors.C01_2.running) ||
              d.motors.C01_2.mode === "vsi_run"
            );
          }
        }
      ]
    },

    {
      id: "chk_c011_key_swap",
      group: "变频「一带二」空压机应急操作 (Excel表)",
      title: "Excel工况：C01.1+C01.2 同运时 C01.1 跳闸重起 (倒 2选1 钥匙 + 中控启动)",
      desc: "Excel表第 19-27 行跨段工况：C01.1、C01.2 同运且 1#变频器停在 II段 G12 备用；模拟 C01.1 跳闸后从 G12 取匙解锁 I段 G04，核对双柜地刀分位及 BH01/BH02 工作位，合上 G04 待命后由中控室远程启动 C01.1。",
      initState: function (engine) {
        const s = engine.createPresetState("normal_12");
        s.vsi1KeyHolder = "G12";
        s.cabinets.G12.truck = "work";
        s.cabinets.G12.breaker = "open";
        s.cabinets.G04.truck = "test";
        s.cabinets.G04.breaker = "open";
        return s;
      },
      steps: [
        {
          cabId: "G03",
          kind: "action",
          text: "模拟故障触发：运行中的 C01.1 发生非电气跳闸（G03 分闸，现仅剩 C01.2 单机运行）",
          action: { type: "breaker", cabId: "G03", target: "open" },
          check: function (s) {
            return s.cabinets.G03.breaker === "open";
          }
        },
        {
          cabId: "G12",
          kind: "check",
          text: "核对 II段 G12 柜开关在分位、手车在工作位",
          check: function (s) {
            return s.cabinets.G12.breaker === "open" && s.cabinets.G12.truck === "work";
          }
        },
        {
          cabId: "G12",
          kind: "action",
          text: "将 G12 手车摇至试验位",
          action: { type: "truck", cabId: "G12", target: "test" },
          check: function (s) {
            return s.cabinets.G12.truck === "test";
          }
        },
        {
          cabId: "G12",
          kind: "action",
          text: "打开 G12 前柜门施锁并取出「2选1钥匙」，关闭柜门",
          action: { type: "vsiKey", op: "take_G12" },
          check: function (s) {
            return s.vsi1KeyHolder === "FREE" || s.vsi1KeyHolder === "G04";
          }
        },
        {
          cabId: "G03",
          kind: "check",
          text: "检查 I段 G03 柜综保、G04 柜综保及 1#变频器面板无报警",
          check: function (s) {
            return s.cabinets.G03.truck === "work" && s.cabinets.G03.earth === "open";
          }
        },
        {
          cabId: "G04",
          kind: "action",
          text: "打开 G04 柜门，用「2选1钥匙」将 G04 手车解锁并关闭柜门",
          action: { type: "vsiKey", op: "unlock_G04" },
          check: function (s) {
            return s.vsi1KeyHolder === "G04";
          }
        },
        {
          cabId: "G04",
          kind: "check",
          text: "确认 G04 断路器在分位，且 G04 (AH04) 与 G12 (AH12) 接地刀闸均在分位",
          check: function (s) {
            return (
              s.cabinets.G04.breaker === "open" &&
              s.cabinets.G04.earth === "open" &&
              s.cabinets.G12.earth === "open"
            );
          }
        },
        {
          cabId: "G04",
          kind: "action",
          text: "将 G04 手车摇至工作位（修正原Excel第26行笔误）",
          action: { type: "truck", cabId: "G04", target: "work" },
          check: function (s) {
            return s.cabinets.G04.truck === "work";
          }
        },
        {
          cabId: "BH02",
          kind: "check",
          text: "确认 1#VSI 隔离柜 BH01 与切换出线柜 BH02 手车均在工作位",
          check: function (s) {
            return s.cabinets.BH01.truck === "work" && s.cabinets.BH02.truck === "work";
          }
        },
        {
          cabId: "G04",
          kind: "action",
          text: "合上 G04 开关，使 1#中压变频器输入带电待命",
          action: { type: "breaker", cabId: "G04", target: "closed" },
          check: function (s, d) {
            return s.cabinets.G04.breaker === "closed" || d.motors.C01_1.running;
          }
        },
        {
          cabId: "C01_1",
          kind: "action",
          text: "中控室点击压缩机 C01.1 -> Start 远程启动，软起至 50Hz 同期切入 G03 工频运行",
          action: { type: "dcsMotor", motorId: "C01_1", op: "start" },
          check: function (s, d) {
            return (
              (s.cabinets.G03.breaker === "closed" && d.motors.C01_1.running) ||
              d.motors.C01_1.mode === "vsi_run"
            );
          }
        }
      ]
    },

    {
      id: "chk_c012_direct_vsi",
      group: "变频「一带二」空压机应急操作 (Excel表)",
      title: "Excel工况：C01.1+C01.2 同运时 C01.2 跳闸重起 (变频已在 G12 备用)",
      desc: "Excel表第 6-7 行工况：C01.1、C01.2 同运且 1#变频器钥匙与手车已停在 II段 G12 工作位热备；模拟 C01.2 跳闸后，核对双柜地刀分位与 BH01/BH03 工作位，合上 G12 待命并由中控室远程启动 C01.2。",
      initState: function (engine) {
        const s = engine.createPresetState("normal_12");
        s.vsi1KeyHolder = "G12";
        s.cabinets.G04.truck = "test";
        s.cabinets.G12.truck = "work";
        s.cabinets.G12.breaker = "open";
        return s;
      },
      steps: [
        {
          cabId: "G11",
          kind: "action",
          text: "模拟故障触发：运行中的 C01.2 发生非电气跳闸（G11 分闸）",
          action: { type: "breaker", cabId: "G11", target: "open" },
          check: function (s) {
            return s.cabinets.G11.breaker === "open";
          }
        },
        {
          cabId: "G12",
          kind: "check",
          text: "检查 G11/G12 综保无报警，确认 G12 已在工作位且 G04 与 G12 接地刀闸均在分位",
          check: function (s) {
            return (
              s.cabinets.G12.truck === "work" &&
              s.cabinets.G04.earth === "open" &&
              s.cabinets.G12.earth === "open" &&
              s.cabinets.G11.truck === "work" &&
              s.cabinets.G11.earth === "open"
            );
          }
        },
        {
          cabId: "BH03",
          kind: "check",
          text: "确认 1#VSI 隔离柜 BH01 与切换出线柜 BH03 手车均在工作位",
          check: function (s) {
            return s.cabinets.BH01.truck === "work" && s.cabinets.BH03.truck === "work";
          }
        },
        {
          cabId: "G12",
          kind: "action",
          text: "合上 G12 开关，使 1#中压变频器输入带电待命",
          action: { type: "breaker", cabId: "G12", target: "closed" },
          check: function (s, d) {
            return s.cabinets.G12.breaker === "closed" || d.motors.C01_2.running;
          }
        },
        {
          cabId: "C01_2",
          kind: "action",
          text: "中控室点击压缩机 C01.2 -> Start 远程启动，软起至 50Hz 同期切入 G11 工频运行",
          action: { type: "dcsMotor", motorId: "C01_2", op: "start" },
          check: function (s, d) {
            return (
              (s.cabinets.G11.breaker === "closed" && d.motors.C01_2.running) ||
              d.motors.C01_2.mode === "vsi_run"
            );
          }
        }
      ]
    },

    // ==================== 二、10kV 母联倒闸与备自投仿真 (SOP 6.2.7 & 6.2.11) ====================
    {
      id: "sop_tie_2_feeds_1",
      group: "10kV 母联倒闸与备自投 (SOP 6.2.7 / 6.2.11)",
      title: "I段进线停电倒闸：由 II段进线带 I、II段母线运行",
      desc: "SOP 6.2.7-一：已提前将空压机倒换为 II段 C01.2 + III段 C01.3 两用、I段 C01.1 停机备用（保证倒闸期间 TCN 满产不断气）。断开并摇出 I段进线 G01，核对 G16 分位后合上母联 G10。",
      initState: function (engine) {
        const s = engine.createPresetState("normal_23");
        s.cabinets.G05.breaker = "open";
        return s;
      },
      steps: [
        {
          cabId: "G01",
          kind: "check",
          text: "检查 10kV I段各柜保护无告警，I段高压电机负荷已停机",
          check: function (s) {
            return s.cabinets.G03.breaker === "open";
          }
        },
        {
          cabId: "G01",
          kind: "action",
          text: "断开 I段进线 G01 (AH01) 断路器开关并确认",
          action: { type: "breaker", cabId: "G01", target: "open" },
          check: function (s) {
            return s.cabinets.G01.breaker === "open";
          }
        },
        {
          cabId: "G01",
          kind: "action",
          text: "将 I段进线 G01 (AH01) 手车摇至试验位隔离外网",
          action: { type: "truck", cabId: "G01", target: "test" },
          check: function (s) {
            return s.cabinets.G01.truck === "test";
          }
        },
        {
          cabId: "G07",
          kind: "check",
          text: "检查 I-II段母联隔离柜 G07 与母联 G10 手车均在工作位",
          check: function (s) {
            return s.cabinets.G07.truck === "work" && s.cabinets.G10.truck === "work";
          }
        },
        {
          cabId: "G16",
          kind: "check",
          text: "检查 II-III段母联 G16 (AH16) 开关确在分位（防一路进线带三段母线）",
          check: function (s) {
            return s.cabinets.G16.breaker === "open";
          }
        },
        {
          cabId: "G10",
          kind: "action",
          text: "合上 I-II段母联 G10 (AH10) 开关，由 II段进线同时供 I、II段母线",
          action: { type: "breaker", cabId: "G10", target: "closed" },
          check: function (s, d) {
            return s.cabinets.G10.breaker === "closed" && d.bus1.live && d.bus2.live;
          }
        }
      ]
    },

    {
      id: "sop_tie_1_feeds_2",
      group: "10kV 母联倒闸与备自投 (SOP 6.2.7 / 6.2.11)",
      title: "II段进线停电倒闸：由 I段进线带 I、II段母线运行",
      desc: "SOP 6.2.7-二：空压机处于 I段 C01.1 + III段 C01.3 两用、II段 C01.2 停机备用态。断开并摇出 II段进线 G08，核对 G07/G10 工作位及 G16 分位，合上母联 G10 由 I段供 I、II段。",
      initState: function (engine) {
        const s = engine.createPresetState("normal_13");
        s.cabinets.G13.breaker = "open";
        return s;
      },
      steps: [
        {
          cabId: "G08",
          kind: "action",
          text: "确认 II段负荷已停后，断开 II段进线 G08 (AH08) 开关",
          action: { type: "breaker", cabId: "G08", target: "open" },
          check: function (s) {
            return s.cabinets.G08.breaker === "open";
          }
        },
        {
          cabId: "G08",
          kind: "action",
          text: "将 II段进线 G08 手车摇至试验位",
          action: { type: "truck", cabId: "G08", target: "test" },
          check: function (s) {
            return s.cabinets.G08.truck === "test";
          }
        },
        {
          cabId: "G16",
          kind: "check",
          text: "检查 G07、G10 手车在工作位，且 II-III母联 G16 开关在分位",
          check: function (s) {
            return s.cabinets.G07.truck === "work" && s.cabinets.G10.truck === "work" && s.cabinets.G16.breaker === "open";
          }
        },
        {
          cabId: "G10",
          kind: "action",
          text: "合上 I-II段母联 G10 (AH10) 开关，恢复 II段母线及 2#主变供电",
          action: { type: "breaker", cabId: "G10", target: "closed" },
          check: function (s, d) {
            return s.cabinets.G10.breaker === "closed" && d.bus1.live && d.bus2.live;
          }
        }
      ]
    },

    {
      id: "sop_tie_2_feeds_3",
      group: "10kV 母联倒闸与备自投 (SOP 6.2.7 / 6.2.11)",
      title: "III段进线停电倒闸：由 II段进线带 II、III段母线运行",
      desc: "SOP 6.2.7-三：空压机先倒至 I段 C01.1 + II段 C01.2 两用、III段 C01.3 停机备用态。断开并摇出 III段进线 G22，核对 G15/G16 工作位且 G10 分位后，合上母联 G16。",
      initState: function (engine) {
        const s = engine.createPresetState("normal_12");
        s.cabinets.G18.breaker = "open";
        return s;
      },
      steps: [
        {
          cabId: "G22",
          kind: "action",
          text: "确认 III段负荷已停后，断开 III段进线 G22 (AH22) 开关",
          action: { type: "breaker", cabId: "G22", target: "open" },
          check: function (s) {
            return s.cabinets.G22.breaker === "open";
          }
        },
        {
          cabId: "G22",
          kind: "action",
          text: "将 III段进线 G22 手车摇至试验位",
          action: { type: "truck", cabId: "G22", target: "test" },
          check: function (s) {
            return s.cabinets.G22.truck === "test";
          }
        },
        {
          cabId: "G10",
          kind: "check",
          text: "核对 G15、G16 手车在工作位，且 I-II母联 G10 开关确在分位",
          check: function (s) {
            return s.cabinets.G15.truck === "work" && s.cabinets.G16.truck === "work" && s.cabinets.G10.breaker === "open";
          }
        },
        {
          cabId: "G16",
          kind: "action",
          text: "合上 II-III段母联 G16 (AH16) 开关，由 II段进线带 II、III段运行",
          action: { type: "breaker", cabId: "G16", target: "closed" },
          check: function (s, d) {
            return s.cabinets.G16.breaker === "closed" && d.bus2.live && d.bus3.live;
          }
        }
      ]
    },

    {
      id: "sop_bzt_auto_demo",
      group: "10kV 母联倒闸与备自投 (SOP 6.2.7 / 6.2.11)",
      title: "备自投 (BZT) 自动串联快切演示：模拟 I段市电突发失压",
      desc: "SOP 6.2.11：三路同供、母联热备且 G10 柜门 BZTLINK 压板投用时，模拟 10kV I段外部市电突发失压(<25%)，观察 BZT 自动先跳 G01、再合母联 G10。",
      initState: function (engine) {
        return engine.createPresetState("normal");
      },
      steps: [
        {
          cabId: "G10",
          kind: "check",
          text: "确认母联 G07/G10 手车在工作位分闸热备，且 BZTLINK 压板已投用",
          check: function (s) {
            return s.bztLink && s.cabinets.G07.truck === "work" && s.cabinets.G10.truck === "work";
          }
        },
        {
          cabId: "SRC1",
          kind: "action",
          text: "触发 10kV I段市电突发失压（电压<25%），观察备自投自动串联快切",
          action: { type: "source", cabId: "SRC1", target: false },
          check: function (s, d) {
            return !s.sources.SRC1 && s.cabinets.G01.breaker === "open" && s.cabinets.G10.breaker === "closed" && d.bus1.live;
          }
        }
      ]
    },

    // ==================== 三、标准送电与停电检修全流程 (SOP 6.2.3 ~ 6.2.8) ====================
    {
      id: "sop_bus1_power_on",
      group: "标准送电与停电检修操作票 (SOP 6.2.3 ~ 6.2.8)",
      title: "10kV I段母线 + 1#变压器 + 0.4kV I段 全流程送电",
      desc: "SOP 6.2.3 标准送电流程：从 I段完全冷态（II/III段已由 C01.2+C01.3 两用正常供气）出发，由上至下依次投 PT、隔离柜、10kV 进线、1#主变与 0.4kV 低压总柜，最后建立母联热备并投 BZT。",
      initState: function (engine) {
        const s = engine.createPresetState("normal_23");
        s.bztLink = false;
        s.vsi1KeyHolder = "G12";
        s.cabinets.G12.truck = "work";
        ["G01", "G02", "G03", "G04", "G05", "G06", "G07", "G10", "A01"].forEach(function (id) {
          if (s.cabinets[id].breaker) s.cabinets[id].breaker = "open";
          if (s.cabinets[id].truck) s.cabinets[id].truck = "test";
          if (s.cabinets[id].earth) s.cabinets[id].earth = "open";
          if (s.cabinets[id].groundWire !== undefined) s.cabinets[id].groundWire = false;
        });
        return s;
      },
      steps: [
        {
          cabId: "G10",
          kind: "check",
          text: "确认所有接地刀已分、I-II母联 G10 在分位、BZTLINK 压板退出运行",
          check: function (s) {
            return !s.bztLink && s.cabinets.G10.breaker === "open";
          }
        },
        {
          cabId: "G02",
          kind: "action",
          text: "摇进 I段 PT柜 G02 (AH02) 小车至工作位，并确认",
          action: { type: "truck", cabId: "G02", target: "work" },
          check: function (s) {
            return s.cabinets.G02.truck === "work";
          }
        },
        {
          cabId: "G07",
          kind: "action",
          text: "摇进 I-II母联隔离柜 G07 (AH07) 小车至工作位并锁定",
          action: { type: "truck", cabId: "G07", target: "work" },
          check: function (s) {
            return s.cabinets.G07.truck === "work";
          }
        },
        {
          cabId: "G01",
          kind: "action",
          text: "检查 G01 进线侧带电后，摇进 I段进线柜 G01 (AH01) 小车至工作位",
          action: { type: "truck", cabId: "G01", target: "work" },
          check: function (s) {
            return s.cabinets.G01.truck === "work";
          }
        },
        {
          cabId: "G01",
          kind: "action",
          text: "合上 G01 (AH01) 进线柜开关（10kV I段母线带电，PT显示 10.2kV）",
          action: { type: "breaker", cabId: "G01", target: "closed" },
          check: function (s, d) {
            return d.bus1.live;
          }
        },
        {
          cabId: "G06",
          kind: "action",
          text: "摇进 1#变压器柜 G06 (AH06) 小车至工作位并锁定",
          action: { type: "truck", cabId: "G06", target: "work" },
          check: function (s) {
            return s.cabinets.G06.truck === "work";
          }
        },
        {
          cabId: "G06",
          kind: "action",
          text: "合上 1#变压器柜 G06 开关，向 TR1 (2500kVA) 冲击送电",
          action: { type: "breaker", cabId: "G06", target: "closed" },
          check: function (s, d) {
            return d.tr1Live;
          }
        },
        {
          cabId: "A01",
          kind: "action",
          text: "摇进 0.4kV I段低压总开关 A01 至工作位并锁定",
          action: { type: "truck", cabId: "A01", target: "work" },
          check: function (s) {
            return s.cabinets.A01.truck === "work";
          }
        },
        {
          cabId: "A01",
          kind: "action",
          text: "合上 A01 总开关（0.4kV I段低压母线带电）",
          action: { type: "breaker", cabId: "A01", target: "closed" },
          check: function (s, d) {
            return d.lvBus1Live;
          }
        },
        {
          cabId: "G10",
          kind: "action",
          text: "摇进 I-II母联柜 G10 (AH10) 小车至工作位（保持分闸热备）",
          action: { type: "truck", cabId: "G10", target: "work" },
          check: function (s) {
            return s.cabinets.G10.truck === "work" && s.cabinets.G10.breaker === "open";
          }
        },
        {
          cabId: "G10",
          kind: "action",
          text: "确认 II段、III段正常运行后，将 G10 柜门上 BZTLINK 压板投用",
          action: { type: "bztLink", target: true },
          check: function (s) {
            return s.bztLink === true;
          }
        }
      ]
    },

    {
      id: "sop_bus2_power_on",
      group: "标准送电与停电检修操作票 (SOP 6.2.3 ~ 6.2.8)",
      title: "10kV II段母线 + 2#变压器 + 0.4kV II段 全流程送电",
      desc: "SOP 6.2.4 标准送电流程：从 II段冷态（I/III段由 C01.1+C01.3 两用供气）出发，依次投 II段 PT G09、两侧母联隔离 G07/G15、II段进线 G08、2#主变 G14 与低压总开关 B01，最后将 G10、G16 摇进热备并投 BZT。",
      initState: function (engine) {
        const s = engine.createPresetState("normal_13");
        s.bztLink = false;
        ["G07", "G08", "G09", "G10", "G11", "G12", "G13", "G14", "G15", "G16", "B01"].forEach(function (id) {
          if (s.cabinets[id].breaker) s.cabinets[id].breaker = "open";
          if (s.cabinets[id].truck) s.cabinets[id].truck = "test";
        });
        return s;
      },
      steps: [
        {
          cabId: "G09",
          kind: "action",
          text: "确认 G10/G16 分位及 BZT 退出后，摇进 II段 PT柜 G09 小车",
          action: { type: "truck", cabId: "G09", target: "work" },
          check: function (s) {
            return s.cabinets.G09.truck === "work";
          }
        },
        {
          cabId: "G07",
          kind: "action",
          text: "摇进 I-II母联隔离柜 G07 小车至工作位",
          action: { type: "truck", cabId: "G07", target: "work" },
          check: function (s) {
            return s.cabinets.G07.truck === "work";
          }
        },
        {
          cabId: "G15",
          kind: "action",
          text: "摇进 II-III母联隔离柜 G15 小车至工作位",
          action: { type: "truck", cabId: "G15", target: "work" },
          check: function (s) {
            return s.cabinets.G15.truck === "work";
          }
        },
        {
          cabId: "G08",
          kind: "action",
          text: "检查进线带电后，摇进 II段进线柜 G08 (AH08) 小车至工作位",
          action: { type: "truck", cabId: "G08", target: "work" },
          check: function (s) {
            return s.cabinets.G08.truck === "work";
          }
        },
        {
          cabId: "G08",
          kind: "action",
          text: "合上 II段进线柜 G08 开关（10kV II段母线带电）",
          action: { type: "breaker", cabId: "G08", target: "closed" },
          check: function (s, d) {
            return d.bus2.live;
          }
        },
        {
          cabId: "G14",
          kind: "action",
          text: "摇进 2#变压器柜 G14 (AH14) 小车至工作位",
          action: { type: "truck", cabId: "G14", target: "work" },
          check: function (s) {
            return s.cabinets.G14.truck === "work";
          }
        },
        {
          cabId: "G14",
          kind: "action",
          text: "合上 2#变压器柜 G14 开关，送电至 TR2",
          action: { type: "breaker", cabId: "G14", target: "closed" },
          check: function (s, d) {
            return d.tr2Live;
          }
        },
        {
          cabId: "B01",
          kind: "action",
          text: "摇进 0.4kV II段总开关 B01 至工作位",
          action: { type: "truck", cabId: "B01", target: "work" },
          check: function (s) {
            return s.cabinets.B01.truck === "work";
          }
        },
        {
          cabId: "B01",
          kind: "action",
          text: "合上 B01 总开关（0.4kV II段母线带电）",
          action: { type: "breaker", cabId: "B01", target: "closed" },
          check: function (s, d) {
            return d.lvBus2Live;
          }
        },
        {
          cabId: "G10",
          kind: "action",
          text: "摇进母联 G10 小车至工作位热备",
          action: { type: "truck", cabId: "G10", target: "work" },
          check: function (s) {
            return s.cabinets.G10.truck === "work";
          }
        },
        {
          cabId: "G16",
          kind: "action",
          text: "摇进母联 G16 小车至工作位热备",
          action: { type: "truck", cabId: "G16", target: "work" },
          check: function (s) {
            return s.cabinets.G16.truck === "work";
          }
        },
        {
          cabId: "G10",
          kind: "action",
          text: "将 G10 柜门上 BZTLINK 备自投压板投用",
          action: { type: "bztLink", target: true },
          check: function (s) {
            return s.bztLink;
          }
        }
      ]
    },

    {
      id: "sop_bus3_power_on",
      group: "标准送电与停电检修操作票 (SOP 6.2.3 ~ 6.2.8)",
      title: "10kV III段母线标准送电",
      desc: "SOP 6.2.5 标准送电流程：10kV III段无低压变压器（I/II段由 C01.1+C01.2 两用供气），确认 G16 分位及 BZT 退出后，摇进 PT G21，送进线 G22，最后恢复 BZT 压板。",
      initState: function (engine) {
        const s = engine.createPresetState("normal_12");
        s.bztLink = false;
        ["G17", "G18", "G19", "G20", "G21", "G22"].forEach(function (id) {
          if (s.cabinets[id].breaker) s.cabinets[id].breaker = "open";
          if (s.cabinets[id].truck) s.cabinets[id].truck = "test";
        });
        return s;
      },
      steps: [
        {
          cabId: "G21",
          kind: "action",
          text: "确认母联 G16 分位及 BZT 退出后，摇进 III段 PT柜 G21 小车",
          action: { type: "truck", cabId: "G21", target: "work" },
          check: function (s) {
            return s.cabinets.G21.truck === "work";
          }
        },
        {
          cabId: "G22",
          kind: "action",
          text: "检查 G22 进线侧带电，摇进 III段进线柜 G22 (AH22) 小车至工作位",
          action: { type: "truck", cabId: "G22", target: "work" },
          check: function (s) {
            return s.cabinets.G22.truck === "work";
          }
        },
        {
          cabId: "G22",
          kind: "action",
          text: "合上 G22 (AH22) 进线开关（10kV III段母线带电）",
          action: { type: "breaker", cabId: "G22", target: "closed" },
          check: function (s, d) {
            return d.bus3.live;
          }
        },
        {
          cabId: "G10",
          kind: "action",
          text: "确认 I段、II段母线正常运行，投用 G10 柜门 BZTLINK 压板",
          action: { type: "bztLink", target: true },
          check: function (s) {
            return s.bztLink;
          }
        }
      ]
    },

    {
      id: "sop_bus1_power_off",
      group: "标准送电与停电检修操作票 (SOP 6.2.3 ~ 6.2.8)",
      title: "10kV I段母线、1#主变及 0.4kV I段 停电检修",
      desc: "SOP 6.2.8 标准停电流程：已将空压机倒至 II/III段 C01.2+C01.3 两用（I段 C01.1 停运）。由下至上先退 BZTLINK 压板，再依次拉摇 A01 -> G06 -> G04 -> G01 -> 母联 G10/G07 -> 挂接地线 -> 退 PT G02。",
      initState: function (engine) {
        const s = engine.createPresetState("normal_23");
        s.cabinets.G05.breaker = "open";
        return s;
      },
      steps: [
        {
          cabId: "G10",
          kind: "action",
          text: "确认下游设备已停机后，先解除 G10 柜门 BZTLINK 备自投压板（防误投母联）",
          action: { type: "bztLink", target: false },
          check: function (s) {
            return !s.bztLink;
          }
        },
        {
          cabId: "A01",
          kind: "action",
          text: "拉开 0.4kV I段低压总开关 A01",
          action: { type: "breaker", cabId: "A01", target: "open" },
          check: function (s) {
            return s.cabinets.A01.breaker === "open";
          }
        },
        {
          cabId: "A01",
          kind: "action",
          text: "摇出 A01 低压总开关至试验位并锁定",
          action: { type: "truck", cabId: "A01", target: "test" },
          check: function (s) {
            return s.cabinets.A01.truck === "test";
          }
        },
        {
          cabId: "G06",
          kind: "action",
          text: "拉开 1#变压器柜 G06 开关",
          action: { type: "breaker", cabId: "G06", target: "open" },
          check: function (s) {
            return s.cabinets.G06.breaker === "open";
          }
        },
        {
          cabId: "G06",
          kind: "action",
          text: "摇出 1#变压器柜 G06 小车至试验位并锁定",
          action: { type: "truck", cabId: "G06", target: "test" },
          check: function (s) {
            return s.cabinets.G06.truck === "test";
          }
        },
        {
          cabId: "G04",
          kind: "action",
          text: "确认 G04 开关在分位后，摇出变频进线 G04 小车至试验位并锁定",
          action: { type: "truck", cabId: "G04", target: "test" },
          check: function (s) {
            return s.cabinets.G04.truck === "test";
          }
        },
        {
          cabId: "G01",
          kind: "action",
          text: "拉开 10kV I段进线柜 G01 开关",
          action: { type: "breaker", cabId: "G01", target: "open" },
          check: function (s) {
            return s.cabinets.G01.breaker === "open";
          }
        },
        {
          cabId: "G01",
          kind: "action",
          text: "摇出 G01 进线柜小车至试验位并锁定",
          action: { type: "truck", cabId: "G01", target: "test" },
          check: function (s) {
            return s.cabinets.G01.truck === "test";
          }
        },
        {
          cabId: "LV_TIE",
          kind: "check",
          text: "检查 0.4kV 低压母联柜小车确在试验位（防止低压侧反送电）",
          check: function (s) {
            return s.cabinets.LV_TIE.truck === "test";
          }
        },
        {
          cabId: "G10",
          kind: "action",
          text: "将 I-II母联 G10 小车摇至试验位并锁定",
          action: { type: "truck", cabId: "G10", target: "test" },
          check: function (s) {
            return s.cabinets.G10.truck === "test";
          }
        },
        {
          cabId: "G07",
          kind: "action",
          text: "摇出 I-II母联隔离柜 G07 小车至试验位并锁定",
          action: { type: "truck", cabId: "G07", target: "test" },
          check: function (s) {
            return s.cabinets.G07.truck === "test";
          }
        },
        {
          cabId: "G01",
          kind: "action",
          text: "向上游确认 G01 进线侧断电后，验电并挂临时高压接地线",
          action: { type: "groundWire", cabId: "G01", target: true },
          check: function (s) {
            return s.cabinets.G01.groundWire === true;
          }
        },
        {
          cabId: "G02",
          kind: "action",
          text: "退出 I段 PT柜 G02 小车至试验位（防止检修试验时 PT 反升压）",
          action: { type: "truck", cabId: "G02", target: "test" },
          check: function (s) {
            return s.cabinets.G02.truck === "test";
          }
        }
      ]
    }
  ];

  window.ALScenarios = {
    SCENARIOS: SCENARIOS
  };
})();
