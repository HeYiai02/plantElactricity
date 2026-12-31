(function () {
  "use strict";

  /**
   * 3D 配电间权威空间注册表、五防柜门/2选1钥匙状态机、P3F60/P343 遥测与空间导航引擎
   * 几何布局 1:1 对齐实景视频《配电间.mp4》10kV 高压配电直廊蓝图：
   * - 封闭长方形 10kV 主配电室沿 Z 轴展开：近端入口 (+Z) 直通远端 (-Z, yawRad = 0)
   * - 左侧柜列 (-X, 朝右 +X): G01-G07 -> [1.2m通道+母线桥] -> G08-G15 -> [1.2m通道+母线桥] -> G16-G22 -> [直流屏辅机列]
   * - 右侧柜列 (+X, 朝左 -X): 1#ATV1200变频器+G24/G23 -> BH03/BH02/BH01(G27-G25) -> [手车转运区] -> 2#ATV1200+G29/G28 -> BH06/BH05/BH04(G32-G30)
   */

  const SOURCE_TO_CABINET = {
    SRC1: "G01",
    SRC2: "G08",
    SRC3: "G22"
  };

  const MOTOR_TO_CABINET = {
    C01_1: "G03",
    C01_2: "G11",
    C01_3: "G17"
  };

  const CABINET_TO_MOTOR = {
    G03: "C01_1",
    G11: "C01_2",
    G17: "C01_3"
  };

  const CABINET_TO_SOURCE = {
    G01: "SRC1",
    G08: "SRC2",
    G22: "SRC3"
  };

  // 现场实景铭牌柜号与开关调度编号对照 (源自配电间实景视频核对)
  const SITE_CODES = {
    BH01: "G25",
    BH02: "G26",
    BH03: "G27",
    BH04: "G30",
    BH05: "G31",
    BH06: "G32"
  };

  const SWITCH_NUMBERS = {
    G01: "601开关",
    G03: "801开关",
    G04: "802开关",
    G05: "803开关",
    G06: "804开关",
    G08: "602开关",
    G10: "603开关",
    G11: "805开关",
    G12: "806开关",
    G13: "807开关",
    G14: "808开关",
    G16: "604开关",
    G17: "809开关",
    G18: "810开关",
    G19: "811开关",
    G20: "812开关",
    G22: "605开关",
    BH02: "813开关",
    BH03: "814开关",
    BH05: "815开关",
    BH06: "816开关"
  };

  const SHORT_NAMES = {
    G01: "10kV I段进线柜",
    G02: "10kV I段 PT柜",
    G03: "1#空压机工频柜",
    G04: "1#变频 I段进线柜",
    G05: "I段电容器柜",
    G06: "1#变压器出线柜",
    G07: "I-II母联隔离柜",
    G08: "10kV II段进线柜",
    G09: "10kV II段 PT柜",
    G10: "I-II母联柜(BZT)",
    G11: "2#空压机工频柜",
    G12: "1#变频 II段进线柜",
    G13: "II段电容器柜",
    G14: "2#变压器出线柜",
    G15: "II-III母联隔离柜",
    G16: "II-III母联柜",
    G17: "3#空压机工频柜",
    G18: "III段电容器柜",
    G19: "2#变频进线柜",
    G20: "退运备用(原APSA)",
    G21: "10kV III段 PT柜",
    G22: "10kV III段进线柜",
    BH01: "1#VSI 进线隔离PT",
    BH02: "1#VSI 出线(C01.1)",
    BH03: "1#VSI 出线(C01.2)",
    BH04: "2#VSI 进线隔离PT",
    BH05: "2#VSI 出线(C01.3)",
    BH06: "2#VSI 备用出线柜",
    A01: "0.4kV I段进线总柜",
    B01: "0.4kV II段进线总柜",
    LV_TIE: "0.4kV I-II段母联"
  };

  // 实拍照片 1:1 对应的顶眉左栏红字与中门双行白底铭牌
  const TOP_HEADER_LEFT = {
    G01: "10kV G01 进线柜",
    G02: "10kV G02 PT柜",
    G03: "10kV G03 1#空压机工频柜",
    G04: "10kV G04 1#变频I段进线柜",
    G05: "10kV G05 电容器柜",
    G06: "10kV G06 1#变压器柜",
    G07: "10kV G07 隔离柜",
    G08: "10kV G08 进线柜",
    G09: "10kV G09 PT柜",
    G10: "10kV G10 母联柜",
    G11: "10kV G11 2#空压机工频柜",
    G12: "10kV G12 1#变频II段进线柜",
    G13: "10kV G13 电容器柜",
    G14: "10kV G14 2#变压器柜",
    G15: "10kV G15 隔离柜",
    G16: "10kV G16 母联柜",
    G17: "10kV G17 3#空压机工频柜",
    G18: "10kV G18 电容器柜",
    G19: "10kV G19 2#变频进线柜",
    G20: "10kV G20 备用柜",
    G21: "10kV G21 PT柜",
    G22: "10kV G22 进线柜",
    BH01: "10kV G25 1#变频隔离PT柜",
    BH02: "10kV G26 1#变频出线柜1",
    BH03: "10kV G27 1#变频出线柜2",
    BH04: "10kV G30 2#变频隔离PT柜",
    BH05: "10kV G31 2#变频出线柜1",
    BH06: "10kV G32 2#变频备用柜"
  };

  const MIDDLE_DOOR_TITLES = {
    G01: "进线柜",
    G02: "PT柜",
    G03: "1#空压机工频柜",
    G04: "1#变频I段进线柜",
    G05: "电容器柜",
    G06: "1#变压器出线柜",
    G07: "隔离柜",
    G08: "进线柜",
    G09: "PT柜",
    G10: "母联柜",
    G11: "2#空压机工频柜",
    G12: "1#变频II段进线柜",
    G13: "电容器柜",
    G14: "2#变压器出线柜",
    G15: "隔离柜",
    G16: "母联柜",
    G17: "3#空压机工频柜",
    G18: "电容器柜",
    G19: "2#变频进线柜",
    G20: "退运备用柜",
    G21: "PT柜",
    G22: "进线柜",
    BH01: "1#VSI进线隔离PT柜",
    BH02: "1#VSI出线柜(C01.1)",
    BH03: "1#VSI出线柜(C01.2)",
    BH04: "2#VSI进线隔离PT柜",
    BH05: "2#VSI出线柜(C01.3)",
    BH06: "2#VSI备用出线柜"
  };

  // 实拍照片 1:1 对应的 EvoPact HVX 5位机械动作计数器底数 (Photo 6 实拍为 00093)
  const INITIAL_OPS_COUNTS = {
    G01: 93,
    G02: 12,
    G03: 126,
    G04: 93,
    G05: 93,
    G06: 52,
    G07: 15,
    G08: 45,
    G09: 11,
    G10: 34,
    G11: 118,
    G12: 93,
    G13: 69,
    G14: 50,
    G15: 14,
    G16: 93,
    G17: 131,
    G18: 71,
    G19: 93,
    G20: 19,
    G21: 11,
    G22: 43,
    BH01: 18,
    BH02: 88,
    BH03: 85,
    BH04: 16,
    BH05: 91,
    BH06: 8,
    A01: 37,
    B01: 35,
    LV_TIE: 14
  };

  // 实拍照片 1:1 对应的 CD40-3 温湿度控制器基准读数 (°C / %RH)
  const ENV_SENSOR_BASE = {
    G01: { tempC: 24, humidityPct: 54 },
    G02: { tempC: 31, humidityPct: 36 },
    G03: { tempC: 32, humidityPct: 29 },
    G04: { tempC: 36, humidityPct: 25 },
    G05: { tempC: 28, humidityPct: 41 },
    G06: { tempC: 29, humidityPct: 39 },
    G07: { tempC: 30, humidityPct: 34 },
    G08: { tempC: 25, humidityPct: 52 },
    G09: { tempC: 30, humidityPct: 37 },
    G10: { tempC: 27, humidityPct: 43 },
    G11: { tempC: 31, humidityPct: 32 },
    G12: { tempC: 34, humidityPct: 28 },
    G13: { tempC: 28, humidityPct: 40 },
    G14: { tempC: 29, humidityPct: 38 },
    G15: { tempC: 33, humidityPct: 30 },
    G16: { tempC: 27, humidityPct: 44 },
    G17: { tempC: 32, humidityPct: 30 },
    G18: { tempC: 28, humidityPct: 42 },
    G19: { tempC: 33, humidityPct: 29 },
    G20: { tempC: 25, humidityPct: 46 },
    G21: { tempC: 30, humidityPct: 36 },
    G22: { tempC: 25, humidityPct: 51 },
    BH01: { tempC: 29, humidityPct: 35 },
    BH02: { tempC: 30, humidityPct: 34 },
    BH03: { tempC: 30, humidityPct: 34 },
    BH04: { tempC: 29, humidityPct: 36 },
    BH05: { tempC: 31, humidityPct: 33 },
    BH06: { tempC: 25, humidityPct: 45 }
  };

  // 实拍 PM5560 / EasyLogic PM4633 累计有功电能底数
  const ENERGY_READOUTS = {
    G01: "27.916 GWh",
    G03: "22959.808 MWh",
    G04: "16424.008 MWh",
    G05: "184.620 MWh",
    G06: "8412.350 MWh",
    G08: "26.408 GWh",
    G10: "3915.120 MWh",
    G11: "21480.640 MWh",
    G12: "15892.410 MWh",
    G13: "176.840 MWh",
    G14: "8105.920 MWh",
    G16: "4182.520 MWh",
    G17: "23510.280 MWh",
    G18: "181.300 MWh",
    G19: "17104.560 MWh",
    G20: "6240.000 MWh",
    G22: "25.194 GWh"
  };

  // 实拍 PM5560 / PM4633 相电压基准值 (V, 对应线电压约 10.29 ~ 10.35 kV)
  const PHASE_VOLTAGE_BASE_V = {
    G01: 5973.3,
    G02: 5970.0,
    G03: 5972.0,
    G04: 5962.0,
    G05: 5970.5,
    G06: 5969.2,
    G07: 5971.0,
    G08: 5958.4,
    G09: 5957.0,
    G10: 5956.0,
    G11: 5954.8,
    G12: 5955.0,
    G13: 5953.5,
    G14: 5952.8,
    G15: 5954.0,
    G16: 5939.0,
    G17: 5938.2,
    G18: 5937.6,
    G19: 5936.8,
    G20: 5936.0,
    G21: 5939.5,
    G22: 5940.2,
    BH01: 5962.0,
    BH02: 5961.5,
    BH03: 5955.0,
    BH04: 5936.8,
    BH05: 5936.5,
    BH06: 5936.0
  };

  const YELLOW_DYMO_TAGS = {
    G01: ["G01", "高压进线3"],
    G08: ["G08", "高压进线2"],
    G22: ["G22", "高压进线1"]
  };

  function pad5(num) {
    const n = Math.max(0, Math.floor(Number(num) || 0)) % 100000;
    return String(n).padStart(5, "0");
  }

  const roomState = {
    doors: {},
    mvLights: {},
    opsCounts: {},
    lastBreakerState: {},
    ppeChecked: true,
    lastTakenFrom: "G04"
  };

  function ensureDoorsInit() {
    const ids = window.ALTopology ? window.ALTopology.ORDERED_TABLE_IDS : [];
    ids.forEach(function (id) {
      if (roomState.doors[id] === undefined) {
        roomState.doors[id] = false;
      }
      if (roomState.mvLights[id] === undefined) {
        roomState.mvLights[id] = false;
      }
      if (roomState.opsCounts[id] === undefined) {
        roomState.opsCounts[id] =
          INITIAL_OPS_COUNTS[id] !== undefined ? INITIAL_OPS_COUNTS[id] : 25;
      }
    });
  }

  function syncBreakerCounters(plantState) {
    ensureDoorsInit();
    if (!plantState || !plantState.cabinets) return;
    Object.keys(plantState.cabinets).forEach(function (id) {
      const cab = plantState.cabinets[id];
      if (!cab || (cab.breaker !== "open" && cab.breaker !== "closed")) return;
      const prev = roomState.lastBreakerState[id];
      if (prev === undefined) {
        roomState.lastBreakerState[id] = cab.breaker;
      } else if (prev !== cab.breaker) {
        roomState.opsCounts[id] = (roomState.opsCounts[id] || 0) + 1;
        roomState.lastBreakerState[id] = cab.breaker;
      }
    });
  }

  function resetRoomState(plantState) {
    ensureDoorsInit();
    Object.keys(roomState.doors).forEach(function (id) {
      roomState.doors[id] = false;
      roomState.mvLights[id] = false;
      roomState.opsCounts[id] =
        INITIAL_OPS_COUNTS[id] !== undefined ? INITIAL_OPS_COUNTS[id] : 25;
    });
    roomState.lastBreakerState = {};
    if (plantState && plantState.cabinets) {
      Object.keys(plantState.cabinets).forEach(function (id) {
        const cab = plantState.cabinets[id];
        if (cab && (cab.breaker === "open" || cab.breaker === "closed")) {
          roomState.lastBreakerState[id] = cab.breaker;
        }
      });
    }
    roomState.ppeChecked = true;
    if (plantState && (plantState.vsi1KeyHolder === "G04" || plantState.vsi1KeyHolder === "G12")) {
      roomState.lastTakenFrom = plantState.vsi1KeyHolder;
    } else {
      roomState.lastTakenFrom = "G04";
    }
  }

  function getRoomState(plantState) {
    ensureDoorsInit();
    if (plantState) {
      syncBreakerCounters(plantState);
    }
    return {
      doors: Object.assign({}, roomState.doors),
      mvLights: Object.assign({}, roomState.mvLights),
      opsCounts: Object.assign({}, roomState.opsCounts),
      ppeChecked: roomState.ppeChecked,
      lastTakenFrom: roomState.lastTakenFrom
    };
  }

  /**
   * 封闭直通长方形 10kV 高压配电大厅完整几何蓝图
   * Three.js 约定：
   * - 相机 yawRad = 0 朝向 -Z，即 forward = (-sin(yawRad), 0, -cos(yawRad))
   * - 柜体/设备局部正面为 +Z，绕 Y 轴旋转 rotationY 后世界正面法线 frontNormal = (sin(rotationY), 0, cos(rotationY))
   * - 玩家在 standPoint 正对柜门时，camera.rotation.y === standPoint.yawRad === cabinet.rotationY
   */
  const LAYOUT_SPEC = {
    version: "3.0.0",
    units: "meters",
    width: 8.35,
    depth: 31.80,
    height: 4.8,
    bounds: {
      minX: -4.55,
      maxX: 3.80,
      minZ: -16.10,
      maxZ: 15.70,
      eyeHeight: 1.65,
      playerRadius: 0.32
    },
    // 四面封闭直廊围护墙体
    walls: [
      {
        id: "wall_west_main",
        label: "主厅西侧外墙 (G01-G22 背侧巡检通道墙)",
        x: -4.65,
        y: 0,
        z: -0.20,
        width: 0.20,
        height: 4.8,
        depth: 32.0,
        collidable: true
      },
      {
        id: "wall_east_hv",
        label: "主厅东侧外墙 (变频器与VSI切换柜背墙)",
        x: 3.90,
        y: 0,
        z: -0.20,
        width: 0.20,
        height: 4.8,
        depth: 32.0,
        collidable: true
      },
      {
        id: "wall_north_far",
        label: "远端端墙 (挂设一次系统图框与消火栓)",
        x: -0.375,
        y: 0,
        z: -16.20,
        width: 8.75,
        height: 4.8,
        depth: 0.20,
        collidable: true
      },
      {
        id: "wall_south_entry",
        label: "入口端墙 (工器具柜与值班区)",
        x: -0.375,
        y: 0,
        z: 15.80,
        width: 8.75,
        height: 4.8,
        depth: 0.20,
        collidable: true
      }
    ],
    spawn: {
      x: 0.0,
      y: 1.65,
      z: 12.60,
      yawRad: 0.0, // 正视 -Z 方向纵览 10kV 主配电走廊 (左 G01->G22，右 1#VFD->2#VFD)
      pitchRad: -0.02
    },
    rows: [
      // ==================== 左侧 10kV PIX 主配电列 (分3段，中间留 2 处 1.2m 过人通道 + 架空母线桥) ====================
      {
        id: "hv_bus1_block",
        label: "10kV I段主配电柜组 (G01 - G07)",
        cabIds: ["G01", "G02", "G03", "G04", "G05", "G06", "G07"],
        startX: -2.20,
        stepX: 0,
        z: 11.25,
        stepZ: -0.90,
        rotationY: Math.PI / 2, // 柜门朝右 (+X) 面向主走廊
        cabWidth: 0.90,
        cabHeight: 2.30,
        cabDepth: 1.50
      },
      {
        id: "hv_bus2_block",
        label: "10kV II段主配电柜组 (G08 - G15)",
        cabIds: ["G08", "G09", "G10", "G11", "G12", "G13", "G14", "G15"],
        startX: -2.20,
        stepX: 0,
        z: 3.75,
        stepZ: -0.90,
        rotationY: Math.PI / 2,
        cabWidth: 0.90,
        cabHeight: 2.30,
        cabDepth: 1.50
      },
      {
        id: "hv_bus3_block",
        label: "10kV III段主配电柜组 (G16 - G22)",
        cabIds: ["G16", "G17", "G18", "G19", "G20", "G21", "G22"],
        startX: -2.20,
        stepX: 0,
        z: -4.65,
        stepZ: -0.90,
        rotationY: Math.PI / 2,
        cabWidth: 0.90,
        cabHeight: 2.30,
        cabDepth: 1.50
      },

      // ==================== 右侧 1# / 2# VSI 变频一拖二切换柜列 (对向左侧 G07-G10 与 G19-G22) ====================
      {
        id: "vsi1_switch_block",
        label: "1# VSI 变频切换柜组 (现场 G27-G25 / 图纸 BH03-BH01)",
        cabIds: ["BH03", "BH02", "BH01"],
        startX: 2.20,
        stepX: 0,
        z: 4.65,
        stepZ: -0.90,
        rotationY: -Math.PI / 2, // 柜门朝左 (-X) 面向主走廊
        cabWidth: 0.90,
        cabHeight: 2.30,
        cabDepth: 1.50
      },
      {
        id: "vsi2_switch_block",
        label: "2# VSI 变频切换柜组 (现场 G32-G30 / 图纸 BH06-BH04)",
        cabIds: ["BH06", "BH05", "BH04"],
        startX: 2.20,
        stepX: 0,
        z: -6.85,
        stepZ: -0.90,
        rotationY: -Math.PI / 2,
        cabWidth: 0.90,
        cabHeight: 2.30,
        cabDepth: 1.50
      }
    ],

    // 砖红色绝缘胶垫 (遇到段间通道整齐断开，配 10kV 红白警示边带)
    mats: [
      {
        id: "mat_hv_bus1",
        label: "10kV I段柜前砖红绝缘胶垫",
        x: -0.94,
        z: 8.55,
        width: 1.00,
        depth: 6.32,
        rotationY: 0,
        color: "#9A4A3E",
        tapeStyle: "red_white"
      },
      {
        id: "mat_hv_bus2",
        label: "10kV II段柜前砖红绝缘胶垫",
        x: -0.94,
        z: 0.60,
        width: 1.00,
        depth: 7.22,
        rotationY: 0,
        color: "#9A4A3E",
        tapeStyle: "red_white"
      },
      {
        id: "mat_hv_bus3",
        label: "10kV III段柜前砖红绝缘胶垫",
        x: -0.94,
        z: -7.35,
        width: 1.00,
        depth: 6.32,
        rotationY: 0,
        color: "#9A4A3E",
        tapeStyle: "red_white"
      },
      {
        id: "mat_dc_aux",
        label: "直流屏前砖红绝缘胶垫",
        x: -0.94,
        z: -13.30,
        width: 1.00,
        depth: 3.20,
        rotationY: 0,
        color: "#9A4A3E",
        tapeStyle: "red_white"
      },
      {
        id: "mat_vfd1_row",
        label: "1#变频器与电抗器柜前绝缘胶垫",
        x: 0.80,
        z: 8.90,
        width: 1.00,
        depth: 5.60,
        rotationY: 0,
        color: "#9A4A3E",
        tapeStyle: "red_white"
      },
      {
        id: "mat_vsi1_switch",
        label: "1#VSI切换柜前绝缘胶垫",
        x: 0.94,
        z: 3.75,
        width: 1.00,
        depth: 2.72,
        rotationY: 0,
        color: "#9A4A3E",
        tapeStyle: "red_white"
      },
      {
        id: "mat_vfd2_row",
        label: "2#变频器与电抗器柜前绝缘胶垫",
        x: 0.80,
        z: -2.60,
        width: 1.00,
        depth: 5.60,
        rotationY: 0,
        color: "#9A4A3E",
        tapeStyle: "red_white"
      },
      {
        id: "mat_vsi2_switch",
        label: "2#VSI切换柜前绝缘胶垫",
        x: 0.94,
        z: -7.75,
        width: 1.00,
        depth: 2.72,
        rotationY: 0,
        color: "#9A4A3E",
        tapeStyle: "red_white"
      }
    ],

    // 实景 10kV 配电室配套设备与建筑细节陈设
    props: [
      // 1. 架空封闭母线桥 (跨越 10kV I-II段、II-III段 1.2m 通道上方，y=2.30m 不阻挡行人通过)
      {
        id: "busbridge_1_2",
        kind: "bus_bridge",
        label: "I-II段架空封闭母线桥",
        sublabel: "连接 G07 隔离柜至 G10 母联柜",
        x: -2.20,
        y: 2.30,
        z: 4.80,
        width: 1.35,
        height: 0.46,
        depth: 1.25,
        rotationY: 0,
        linkedCabId: "G10",
        collidable: false
      },
      {
        id: "busbridge_2_3",
        kind: "bus_bridge",
        label: "II-III段架空封闭母线桥",
        sublabel: "连接 G15 隔离柜至 G16 母联柜",
        x: -2.20,
        y: 2.30,
        z: -3.60,
        width: 1.35,
        height: 0.46,
        depth: 1.25,
        rotationY: 0,
        linkedCabId: "G16",
        collidable: false
      },

      // 2. 右列 1# 与 2# 施耐德 ATV 1200C-S 高压变频器本体 + 电抗器/涌流柜 (G23/G24, G28/G29)
      {
        id: "vfd_1_atv1200",
        kind: "vfd_atv1200",
        label: "1# 中压变频器 (Schneider ATV 1200C-S)",
        sublabel: "ATV1200C-S820 · 一拖二软起 C01.1 / C01.2",
        x: 2.10,
        y: 0,
        z: 9.80,
        width: 3.80,
        height: 2.55,
        depth: 1.70,
        rotationY: -Math.PI / 2,
        linkedCabId: "BH01",
        vsiUnit: "vsi1",
        collidable: true
      },
      {
        id: "vfd_1_aux_g24_g23",
        kind: "vfd_reactor_pair",
        label: "10kV G24 电抗器柜 / G23 激磁涌流抑制柜",
        sublabel: "1#电机变频供电配套柜 (23.9°C)",
        x: 2.20,
        y: 0,
        z: 7.00,
        width: 1.80,
        height: 2.35,
        depth: 1.50,
        rotationY: -Math.PI / 2,
        linkedCabId: "BH01",
        collidable: true
      },
      {
        id: "vfd_2_atv1200",
        kind: "vfd_atv1200",
        label: "2# 中压变频器 (Schneider ATV 1200C-S)",
        sublabel: "ATV1200C-S820 · 软起拖动 C01.3",
        x: 2.10,
        y: 0,
        z: -1.70,
        width: 3.80,
        height: 2.55,
        depth: 1.70,
        rotationY: -Math.PI / 2,
        linkedCabId: "BH04",
        vsiUnit: "vsi2",
        collidable: true
      },
      {
        id: "vfd_2_aux_g29_g28",
        kind: "vfd_reactor_pair",
        label: "10kV G29 电抗器柜 / G28 激磁涌流抑制柜",
        sublabel: "2#电机变频供电配套柜 (24.0°C)",
        x: 2.20,
        y: 0,
        z: -4.50,
        width: 1.80,
        height: 2.35,
        depth: 1.50,
        rotationY: -Math.PI / 2,
        linkedCabId: "BH04",
        collidable: true
      },

      // 3. 右列中段检修泊位：3台 HVX 手车转运小车 + 登高踏台 + 安全锥 (对向 G11-G12)
      {
        id: "service_bay_trolleys",
        kind: "handcart_trolley_bay",
        label: "HVX 断路器手车转运小车泊位",
        sublabel: "3台手车转运车 · 黄色绝缘踏台",
        x: 2.15,
        y: 0,
        z: 1.30,
        width: 1.90,
        height: 1.15,
        depth: 1.20,
        rotationY: -Math.PI / 2,
        linkedCabId: null,
        collidable: true
      },

      // 4. 左列远端延续：BK-GZDW 电池柜、直流屏与站用交流辅机柜
      {
        id: "dc_panel_bank",
        kind: "dc_aux_bank",
        label: "BK-GZDW 直流操作电源屏与电池柜组",
        sublabel: "DC 220V 合闸/控制母线电源 (电池柜+直流屏+交流屏)",
        x: -2.20,
        y: 0,
        z: -13.30,
        width: 3.20,
        height: 2.26,
        depth: 1.20,
        rotationY: Math.PI / 2,
        linkedCabId: null,
        collidable: true
      },

      // 5. 近端入口与远端封闭端墙工业陈设：双开设备大门+防鼠板、绝缘工器具柜、精密空调、值班台、一次系统图挂图
      {
        id: "entry_double_door",
        kind: "double_door_rodent",
        label: "配电室设备大门 (带不锈钢防鼠板)",
        sublabel: "安全出口 · 常闭防火防鼠",
        x: -4.52,
        y: 0,
        z: 13.70,
        width: 3.00,
        height: 3.20,
        depth: 0.18,
        rotationY: Math.PI / 2,
        linkedCabId: null,
        collidable: false
      },
      {
        id: "ac_far_york",
        kind: "precision_ac",
        label: "2# YORK 工业精密空调",
        sublabel: "恒温除湿 24.0°C",
        x: 2.25,
        y: 0,
        z: -10.35,
        width: 0.95,
        height: 2.15,
        depth: 1.10,
        rotationY: -Math.PI / 2,
        linkedCabId: null,
        collidable: true
      },
      {
        id: "ppe_tool_cabinets",
        kind: "ppe_cabinet_pair",
        label: "高压绝缘安全工器具柜 (双柜)",
        sublabel: "10kV 验电器 / 绝缘靴 / 绝缘手套 / 接地线 / 推车灭火器",
        x: 1.45,
        y: 0,
        z: 15.15,
        width: 2.00,
        height: 2.05,
        depth: 0.65,
        rotationY: Math.PI,
        linkedCabId: null,
        collidable: true
      },
      {
        id: "duty_desk",
        kind: "operator_desk",
        label: "配电间值班记录台",
        sublabel: "倒闸操作票夹与运行台账",
        x: -1.45,
        y: 0,
        z: 14.95,
        width: 1.40,
        height: 0.78,
        depth: 0.80,
        rotationY: Math.PI,
        linkedCabId: null,
        collidable: true
      },
      {
        id: "sld_wallboards_far",
        kind: "sld_wallboard",
        label: "全站 10kV / 0.4kV 一次系统图挂图",
        sublabel: "PIX-09504-SLD 现场核对图板与消火栓",
        x: -0.35,
        y: 1.25,
        z: -16.05,
        width: 4.20,
        height: 1.65,
        depth: 0.08,
        rotationY: 0,
        linkedCabId: null,
        collidable: false
      }
    ]
  };

  let placementList = [];
  let placementById = {};
  let obstacleBoxes = [];

  function computeBoxAabb(x, z, width, height, depth, rotationY) {
    const cosA = Math.abs(Math.cos(rotationY || 0));
    const sinA = Math.abs(Math.sin(rotationY || 0));
    const halfW = (width / 2) * cosA + (depth / 2) * sinA;
    const halfD = (width / 2) * sinA + (depth / 2) * cosA;
    return {
      minX: Number((x - halfW).toFixed(4)),
      maxX: Number((x + halfW).toFixed(4)),
      minY: 0,
      maxY: height,
      minZ: Number((z - halfD).toFixed(4)),
      maxZ: Number((z + halfD).toFixed(4))
    };
  }

  function normalizeAngle(rad) {
    let a = rad;
    while (a > Math.PI) a -= Math.PI * 2;
    while (a < -Math.PI) a += Math.PI * 2;
    return a;
  }

  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }

  function rebuildSpatialIndex() {
    const catalog = window.ALTopology ? window.ALTopology.CABINET_CATALOG : {};
    const ordered = window.ALTopology ? window.ALTopology.ORDERED_TABLE_IDS : [];
    const byId = {};
    const boxes = [];
    const b = LAYOUT_SPEC.bounds;

    LAYOUT_SPEC.rows.forEach(function (row) {
      row.cabIds.forEach(function (cabId, idx) {
        const meta = catalog[cabId] || {
          id: cabId,
          code: cabId,
          drawingCode: cabId,
          name: cabId,
          section: "",
          kind: "feeder"
        };
        const stepX = row.stepX || 0;
        const stepZ = row.stepZ || 0;
        const cx = Number((row.startX + idx * stepX).toFixed(4));
        const cz = Number((row.z + idx * stepZ).toFixed(4));
        const rotY = row.rotationY || 0;
        const fnX = Number(Math.sin(rotY).toFixed(4));
        const fnZ = Number(Math.cos(rotY).toFixed(4));

        const frontFaceX = cx + fnX * (row.cabDepth / 2);
        const frontFaceZ = cz + fnZ * (row.cabDepth / 2);
        // 10kV 走廊净宽 2.9m，取 1.42m 站立点落在走廊中线；0.4kV 通道净宽 2.4m，取 1.20m 落在通道中线
        const standDist = meta.section === "0.4kV 低压系统" ? 1.20 : 1.42;
        const sx = clamp(
          frontFaceX + fnX * standDist,
          b.minX + b.playerRadius + 0.12,
          b.maxX - b.playerRadius - 0.12
        );
        const sz = clamp(
          frontFaceZ + fnZ * standDist,
          b.minZ + b.playerRadius + 0.12,
          b.maxZ - b.playerRadius - 0.12
        );
        const yawRad = Number(normalizeAngle(Math.atan2(fnX, fnZ)).toFixed(4));
        const aabb = computeBoxAabb(cx, cz, row.cabWidth, row.cabHeight, row.cabDepth, rotY);

        const item = {
          cabId: cabId,
          code: meta.code,
          siteCode: SITE_CODES[cabId] || meta.code,
          drawingCode: meta.drawingCode,
          switchNumber: SWITCH_NUMBERS[cabId] || null,
          name: meta.name,
          shortName: SHORT_NAMES[cabId] || meta.name,
          section: meta.section,
          kind: meta.kind,
          rowId: row.id,
          indexInRow: idx,
          position: { x: cx, y: 0, z: cz },
          rotationY: rotY,
          frontNormal: { x: fnX, z: fnZ },
          standPoint: {
            x: Number(sx.toFixed(4)),
            y: b.eyeHeight,
            z: Number(sz.toFixed(4)),
            yawRad: yawRad,
            lookTarget: {
              x: Number(frontFaceX.toFixed(4)),
              y: 1.35,
              z: Number(frontFaceZ.toFixed(4))
            }
          },
          dimensions: {
            width: row.cabWidth,
            height: row.cabHeight,
            depth: row.cabDepth
          },
          aabb: aabb
        };

        byId[cabId] = item;
        boxes.push({ id: cabId, kind: "cabinet", aabb: aabb });
      });
    });

    (LAYOUT_SPEC.walls || []).forEach(function (w) {
      if (w.collidable === false) return;
      const aabb = computeBoxAabb(w.x, w.z, w.width, w.height, w.depth, w.rotationY || 0);
      boxes.push({ id: w.id, kind: "wall", aabb: aabb });
    });

    LAYOUT_SPEC.props.forEach(function (p) {
      if (p.collidable === false) return;
      const aabb = computeBoxAabb(p.x, p.z, p.width, p.height, p.depth, p.rotationY || 0);
      boxes.push({ id: p.id, kind: "prop", aabb: aabb });
    });

    placementById = byId;
    obstacleBoxes = boxes;
    placementList = ordered
      .map(function (id) {
        return byId[id];
      })
      .filter(Boolean);
  }

  function resolvePhysicalCabId(cabId) {
    if (!cabId) return null;
    if (SOURCE_TO_CABINET[cabId]) return SOURCE_TO_CABINET[cabId];
    if (MOTOR_TO_CABINET[cabId]) return MOTOR_TO_CABINET[cabId];
    return placementById[cabId] ? cabId : null;
  }

  /**
   * 查询某面 3D 开关柜自身或其直连空压机/进线市电点位的独立声光报警状态
   */
  function getCabinetAlarm(cabId, alarmPoints) {
    if (!cabId) return null;
    if (placementList.length === 0) rebuildSpatialIndex();
    const physId = resolvePhysicalCabId(cabId) || cabId;
    let pts = alarmPoints;
    if (!pts && window.ALAppBridge) {
      if (typeof window.ALAppBridge.getAlarmPoints === "function") {
        pts = window.ALAppBridge.getAlarmPoints();
      } else if (typeof window.ALAppBridge.getSnapshot === "function") {
        const snap = window.ALAppBridge.getSnapshot();
        pts = snap && snap.alarm ? snap.alarm.points : null;
      }
    }
    if (!pts) return null;
    if (pts[physId]) return pts[physId];
    if (pts[cabId]) return pts[cabId];
    const pairedMotor = CABINET_TO_MOTOR[physId];
    if (pairedMotor && pts[pairedMotor]) return pts[pairedMotor];
    const pairedSource = CABINET_TO_SOURCE[physId];
    if (pairedSource && pts[pairedSource]) return pts[pairedSource];
    return null;
  }

  function getRoomConfig() {
    if (placementList.length === 0) rebuildSpatialIndex();
    return LAYOUT_SPEC;
  }

  function getCabinetPlacements() {
    if (placementList.length === 0) rebuildSpatialIndex();
    return placementList.slice();
  }

  function getCabinetPlacement(cabId) {
    if (placementList.length === 0) rebuildSpatialIndex();
    const physId = resolvePhysicalCabId(cabId);
    if (!physId) return null;
    const base = placementById[physId];
    if (!base) return null;
    if (cabId !== physId) {
      return Object.assign({}, base, { requestedId: cabId });
    }
    return base;
  }

  /**
   * 圆形对 AABB 圆角滑动碰撞与地面可行走域几何工具：
   * - 采用真实圆形最近点法向推离 (Minkowski 圆角矩形)，转角、母线桥过道及 0.4kV 翼廊拐弯顺滑不卡角
   * - 提供 isWalkablePoint / clampPointToWalkable / computeWalkPath 支持鼠标点地自由行走
   */
  function depenetrateCircle(px, pz, r) {
    const b = LAYOUT_SPEC.bounds;
    let x = clamp(px, b.minX + r, b.maxX - r);
    let z = clamp(pz, b.minZ + r, b.maxZ - r);
    let hit = x !== px || z !== pz;

    for (let pass = 0; pass < 4; pass++) {
      let movedInPass = false;
      for (let i = 0; i < obstacleBoxes.length; i++) {
        const box = obstacleBoxes[i].aabb;
        // 快速宽相剔除
        if (
          x <= box.minX - r ||
          x >= box.maxX + r ||
          z <= box.minZ - r ||
          z >= box.maxZ + r
        ) {
          continue;
        }

        const cx = clamp(x, box.minX, box.maxX);
        const cz = clamp(z, box.minZ, box.maxZ);
        const dx = x - cx;
        const dz = z - cz;
        const distSq = dx * dx + dz * dz;

        if (distSq >= r * r) continue;

        hit = true;
        movedInPass = true;

        if (distSq > 1e-8) {
          const dist = Math.sqrt(distSq);
          const push = r - dist + 0.0005;
          x += (dx / dist) * push;
          z += (dz / dist) * push;
        } else {
          // 圆心落在盒内：向最近自由边推出
          const dMinX = Math.abs(x - box.minX);
          const dMaxX = Math.abs(box.maxX - x);
          const dMinZ = Math.abs(z - box.minZ);
          const dMaxZ = Math.abs(box.maxZ - z);
          const m = Math.min(dMinX, dMaxX, dMinZ, dMaxZ);
          if (m === dMinX) x = box.minX - r - 0.001;
          else if (m === dMaxX) x = box.maxX + r + 0.001;
          else if (m === dMinZ) z = box.minZ - r - 0.001;
          else z = box.maxZ + r + 0.001;
        }
      }

      const cxBound = clamp(x, b.minX + r, b.maxX - r);
      const czBound = clamp(z, b.minZ + r, b.maxZ - r);
      if (cxBound !== x || czBound !== z) {
        x = cxBound;
        z = czBound;
        hit = true;
      }
      if (!movedInPass) break;
    }

    return { x: x, z: z, collided: hit };
  }

  function isWalkablePoint(x, z, customRadius) {
    if (placementList.length === 0) rebuildSpatialIndex();
    const b = LAYOUT_SPEC.bounds;
    const r = typeof customRadius === "number" ? customRadius : b.playerRadius;
    if (
      typeof x !== "number" ||
      typeof z !== "number" ||
      x < b.minX + r - 1e-4 ||
      x > b.maxX - r + 1e-4 ||
      z < b.minZ + r - 1e-4 ||
      z > b.maxZ - r + 1e-4
    ) {
      return false;
    }
    for (let i = 0; i < obstacleBoxes.length; i++) {
      const box = obstacleBoxes[i].aabb;
      if (x <= box.minX - r || x >= box.maxX + r || z <= box.minZ - r || z >= box.maxZ + r) {
        continue;
      }
      const cx = clamp(x, box.minX, box.maxX);
      const cz = clamp(z, box.minZ, box.maxZ);
      const dx = x - cx;
      const dz = z - cz;
      if (dx * dx + dz * dz < (r - 0.002) * (r - 0.002)) {
        return false;
      }
    }
    return true;
  }

  function clampPointToWalkable(x, z, customRadius) {
    if (placementList.length === 0) rebuildSpatialIndex();
    const b = LAYOUT_SPEC.bounds;
    const r = typeof customRadius === "number" ? customRadius : b.playerRadius;
    const marginR = r + 0.03;

    const tx = clamp(typeof x === "number" ? x : 0, b.minX + marginR, b.maxX - marginR);
    const tz = clamp(typeof z === "number" ? z : 0, b.minZ + marginR, b.maxZ - marginR);
    let adjusted = tx !== x || tz !== z;

    const res = depenetrateCircle(tx, tz, marginR);
    let outX = res.x;
    let outZ = res.z;
    if (res.collided) adjusted = true;

    // 若点击落在多联并柜内部接缝处，由近及远作极坐标环向采样，确保任意落点均可投影至最近可行走走廊位置
    if (!isWalkablePoint(outX, outZ, r)) {
      adjusted = true;
      let found = false;
      for (let rad = 0.25; rad <= 4.5 && !found; rad += 0.25) {
        for (let k = 0; k < 16; k++) {
          const ang = (k / 16) * Math.PI * 2;
          const sx = tx + Math.cos(ang) * rad;
          const sz = tz + Math.sin(ang) * rad;
          if (isWalkablePoint(sx, sz, marginR)) {
            outX = sx;
            outZ = sz;
            found = true;
            break;
          }
        }
      }
      if (!found) {
        outX = LAYOUT_SPEC.spawn.x;
        outZ = LAYOUT_SPEC.spawn.z;
      }
    }

    return {
      x: Number(outX.toFixed(4)),
      y: b.eyeHeight,
      z: Number(outZ.toFixed(4)),
      valid: isWalkablePoint(outX, outZ, r),
      adjusted: adjusted
    };
  }

  function isSegmentWalkable(ax, az, bx, bz, r) {
    const dist = Math.hypot(bx - ax, bz - az);
    const steps = Math.max(2, Math.ceil(dist / 0.22));
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      if (!isWalkablePoint(ax + (bx - ax) * t, az + (bz - az) * t, r)) {
        return false;
      }
    }
    return true;
  }

  /**
   * 计算地面点击自由行走路径点（支持主 10kV 直廊直达，以及借道母线桥过道往返背侧巡检通道）
   */
  function computeWalkPath(fromPos, toPos, customRadius) {
    if (placementList.length === 0) rebuildSpatialIndex();
    if (!fromPos || !toPos) return [];
    const b = LAYOUT_SPEC.bounds;
    const r = typeof customRadius === "number" ? customRadius : b.playerRadius;
    const startX = typeof fromPos.x === "number" ? fromPos.x : LAYOUT_SPEC.spawn.x;
    const startZ = typeof fromPos.z === "number" ? fromPos.z : LAYOUT_SPEC.spawn.z;
    const goal = clampPointToWalkable(toPos.x, toPos.z, r);

    if (Math.hypot(goal.x - startX, goal.z - startZ) < 0.05) {
      return [{ x: goal.x, y: b.eyeHeight, z: goal.z }];
    }

    if (isSegmentWalkable(startX, startZ, goal.x, goal.z, r * 0.92)) {
      return [{ x: goal.x, y: b.eyeHeight, z: goal.z }];
    }

    // 柜列前走廊 <-> 背侧巡检通道：自动借道最近过人母线桥缺口 (z = 13.6 / 4.80 / -3.60 / -11.10)
    const startRear = startX < -2.5;
    const goalRear = goal.x < -2.5;
    if (startRear !== goalRear) {
      const gapZs = [13.60, 4.80, -3.60, -11.10];
      let bestGapZ = gapZs[0];
      let bestCost = Infinity;
      for (let i = 0; i < gapZs.length; i++) {
        const gz = gapZs[i];
        const cost = Math.abs(startZ - gz) + Math.abs(goal.z - gz);
        if (cost < bestCost) {
          bestCost = cost;
          bestGapZ = gz;
        }
      }
      const xA = startRear ? -3.75 : 0.0;
      const xB = goalRear ? -3.75 : 0.0;
      return [
        { x: xA, y: b.eyeHeight, z: bestGapZ },
        { x: xB, y: b.eyeHeight, z: bestGapZ },
        { x: goal.x, y: b.eyeHeight, z: goal.z }
      ];
    }

    // 同走廊内轻微遮挡：先对齐主走廊中线再前往落点
    const mid = clampPointToWalkable(0.0, goal.z, r);
    return [
      { x: mid.x, y: b.eyeHeight, z: mid.z },
      { x: goal.x, y: b.eyeHeight, z: goal.z }
    ];
  }

  function resolveMovement(fromPos, toPos, customRadius, opts) {
    if (placementList.length === 0) rebuildSpatialIndex();
    const b = LAYOUT_SPEC.bounds;
    const r = typeof customRadius === "number" ? customRadius : b.playerRadius;

    const startX = typeof fromPos.x === "number" ? fromPos.x : LAYOUT_SPEC.spawn.x;
    const startZ = typeof fromPos.z === "number" ? fromPos.z : LAYOUT_SPEC.spawn.z;
    const targetY = typeof toPos.y === "number" ? toPos.y : b.eyeHeight;
    const destX = typeof toPos.x === "number" ? toPos.x : startX;
    const destZ = typeof toPos.z === "number" ? toPos.z : startZ;

    const stepDist = Math.hypot(destX - startX, destZ - startZ);
    const forceWalk = Boolean(opts && opts.mode === "walk");

    // 远距瞬移或小地图点击跳转 (步长 > 1.5m 且非连续步行帧)
    if (stepDist > 1.5 && !forceWalk) {
      const clamped = clampPointToWalkable(destX, destZ, r);
      return {
        x: clamped.x,
        y: targetY,
        z: clamped.z,
        collided: clamped.adjusted
      };
    }

    // 连续自由移动：子步细分 + 真实圆形圆角法向滑移，任何对角贴墙/拐角丝滑不卡顿
    const subSteps = Math.max(1, Math.min(12, Math.ceil(stepDist / 0.16)));
    let curX = startX;
    let curZ = startZ;
    let anyCollided = false;

    for (let s = 1; s <= subSteps; s++) {
      const t = s / subSteps;
      const tryX = startX + (destX - startX) * t;
      const tryZ = startZ + (destZ - startZ) * t;
      const stepRes = depenetrateCircle(tryX, tryZ, r);
      curX = stepRes.x;
      curZ = stepRes.z;
      if (stepRes.collided) anyCollided = true;
    }

    return {
      x: Number(curX.toFixed(4)),
      y: targetY,
      z: Number(curZ.toFixed(4)),
      collided: anyCollided
    };
  }

  function intersectRayAabb(origin, dir, aabb, maxDist) {
    let tMin = 0.04;
    let tMax = maxDist;

    const axes = [
      { o: origin.x, d: dir.x, min: aabb.minX, max: aabb.maxX },
      { o: origin.y, d: dir.y, min: aabb.minY, max: aabb.maxY },
      { o: origin.z, d: dir.z, min: aabb.minZ, max: aabb.maxZ }
    ];

    for (let i = 0; i < 3; i++) {
      const ax = axes[i];
      if (Math.abs(ax.d) < 1e-7) {
        if (ax.o < ax.min || ax.o > ax.max) return null;
      } else {
        let t1 = (ax.min - ax.o) / ax.d;
        let t2 = (ax.max - ax.o) / ax.d;
        if (t1 > t2) {
          const tmp = t1;
          t1 = t2;
          t2 = tmp;
        }
        tMin = Math.max(tMin, t1);
        tMax = Math.min(tMax, t2);
        if (tMin > tMax) return null;
      }
    }

    return tMin;
  }

  function findInteractableCabinet(playerPos, lookDir, maxDistance) {
    if (placementList.length === 0) rebuildSpatialIndex();
    if (!playerPos || !lookDir) return null;

    const maxD = typeof maxDistance === "number" ? maxDistance : 3.4;
    const len = Math.hypot(lookDir.x || 0, lookDir.y || 0, lookDir.z || 0);
    if (len < 1e-6) return null;
    const dir = {
      x: (lookDir.x || 0) / len,
      y: (lookDir.y || 0) / len,
      z: (lookDir.z || 0) / len
    };
    const origin = {
      x: playerPos.x,
      y: typeof playerPos.y === "number" ? playerPos.y : LAYOUT_SPEC.bounds.eyeHeight,
      z: playerPos.z
    };

    let best = null;
    for (let i = 0; i < placementList.length; i++) {
      const p = placementList[i];
      const t = intersectRayAabb(origin, dir, p.aabb, maxD);
      if (t !== null && (!best || t < best.distance)) {
        best = {
          cabId: p.cabId,
          distance: Number(t.toFixed(3)),
          hitPoint: {
            x: Number((origin.x + dir.x * t).toFixed(3)),
            y: Number((origin.y + dir.y * t).toFixed(3)),
            z: Number((origin.z + dir.z * t).toFixed(3))
          },
          placement: p
        };
      }
    }

    if (best) return best;

    const horizLen = Math.hypot(dir.x, dir.z);
    if (horizLen < 1e-4) return null;
    const hx = dir.x / horizLen;
    const hz = dir.z / horizLen;

    let coneBest = null;
    for (let i = 0; i < placementList.length; i++) {
      const p = placementList[i];
      const target = p.standPoint.lookTarget;
      const dx = target.x - origin.x;
      const dz = target.z - origin.z;
      const d = Math.hypot(dx, dz);
      if (d > 2.25 || d < 0.15) continue;
      const dot = (dx / d) * hx + (dz / d) * hz;
      if (dot > 0.90 && (!coneBest || d < coneBest.distance)) {
        coneBest = {
          cabId: p.cabId,
          distance: Number(d.toFixed(3)),
          hitPoint: { x: target.x, y: 1.35, z: target.z },
          placement: p
        };
      }
    }
    return coneBest;
  }

  function isCabinetWithinReach(playerPos, cabId, maxReachM) {
    const p = getCabinetPlacement(cabId);
    if (!p || !playerPos) return false;
    const reach = typeof maxReachM === "number" ? maxReachM : 3.5;
    const cx = clamp(playerPos.x, p.aabb.minX, p.aabb.maxX);
    const cz = clamp(playerPos.z, p.aabb.minZ, p.aabb.maxZ);
    return Math.hypot(playerPos.x - cx, playerPos.z - cz) <= reach;
  }

  /**
   * 返回玩家当前站位最近的单面 3D 开关柜 ID (默认 4.0m 范围内，供手持实时图纸高亮「当前位置」)
   */
  function getNearestCabinetId(playerPos, maxDist) {
    if (placementList.length === 0) rebuildSpatialIndex();
    if (!playerPos || typeof playerPos.x !== "number" || typeof playerPos.z !== "number") {
      return null;
    }
    const maxD = typeof maxDist === "number" && maxDist > 0 ? maxDist : 4.0;
    const maxDSq = maxD * maxD;
    const px = playerPos.x;
    const pz = playerPos.z;

    let bestId = null;
    let bestFaceDistSq = Infinity;

    for (let i = 0; i < placementList.length; i++) {
      const p = placementList[i];
      const cx = clamp(px, p.aabb.minX, p.aabb.maxX);
      const cz = clamp(pz, p.aabb.minZ, p.aabb.maxZ);
      const adx = px - cx;
      const adz = pz - cz;
      if (adx * adx + adz * adz > maxDSq) continue;

      const lt = p.standPoint.lookTarget;
      const fdx = px - lt.x;
      const fdz = pz - lt.z;
      const faceDistSq = fdx * fdx + fdz * fdz;
      if (faceDistSq < bestFaceDistSq) {
        bestFaceDistSq = faceDistSq;
        bestId = p.cabId;
      }
    }

    return bestId;
  }

  /**
   * 返回距离玩家 maxDist (默认 4.8m) 以内的所有 3D 开关柜 ID 数组 (供 3D 射线拾取距离裁剪)
   */
  function getNearbyCabinetIds(playerPos, maxDist) {
    if (placementList.length === 0) rebuildSpatialIndex();
    if (!playerPos || typeof playerPos.x !== "number" || typeof playerPos.z !== "number") {
      return [];
    }
    const maxD = typeof maxDist === "number" && maxDist > 0 ? maxDist : 4.8;
    const maxDSq = maxD * maxD;
    const px = playerPos.x;
    const pz = playerPos.z;
    const out = [];

    for (let i = 0; i < placementList.length; i++) {
      const p = placementList[i];
      const cx = clamp(px, p.aabb.minX, p.aabb.maxX);
      const cz = clamp(pz, p.aabb.minZ, p.aabb.maxZ);
      const dx = px - cx;
      const dz = pz - cz;
      if (dx * dx + dz * dz <= maxDSq) {
        out.push(p.cabId);
      }
    }

    return out;
  }

  /**
   * 基于真实有功/无功功率矢量 (P, Q) 合成各 10kV 母线段总负荷：
   * - 空压机工频额定运行工况 (Photo 4 G03 实测): P = 3385.8 kW, Q = +4046.3 kvar -> S = 5276.0 kVA, I = 294.49 A (U_ph = 5972.0 V)
   * - 主变单段带载工况: P = 952.97 kW, Q = +458.0 kvar (两段合供时翻倍; 空载励磁 P = 11.5 kW, Q = +36.0 kvar)
   * - 10kV 并联电容器组投运无功补偿: Q_cap = -3454.5 kvar
   *   因此在 I 段默认工况 (C01.1 工频 + TR1 带载 + G05 电容投运) 下：
   *   G01 总有功 P = 3385.8 + 952.97 = 4338.77 kW，净无功 Q = +1049.8 kvar，视在 S = 4463.96 kVA -> I = 249.1 A (与 Photo 1 PM5560 实测完全吻合)
   */
  function computeSectionLoadVector(busIndex, state, derived) {
    const c = state.cabinets;
    let kw = 0;
    let kvar = 0;

    if (busIndex === 1 && derived.bus1.live) {
      if (derived.motors.C01_1.mode === "dol") {
        kw += 3385.8;
        kvar += 4046.3;
      }
      if (c.G04.truck === "work" && c.G04.breaker === "closed") {
        const f = state.vsiRamp.vsi1
          ? state.vsiRamp.vsi1.freq
          : derived.motors.C01_1.mode === "vsi_run" || derived.motors.C01_2.mode === "vsi_run"
          ? 50
          : 0;
        if (f > 0) {
          const ratio = f / 50;
          kw += 95 + ratio * 3290.8;
          kvar += 140 + ratio * 920.0;
        } else {
          kw += 28.0;
          kvar += 42.0;
        }
      }
      if (derived.tr1Live) {
        if (derived.lvBus1Live) {
          const dualShare = derived.lvTieConducting && (!derived.tr2Live || c.B01.breaker !== "closed");
          kw += dualShare ? 1905.94 : 952.97;
          kvar += dualShare ? 916.0 : 458.0;
        } else {
          kw += 11.5;
          kvar += 36.0;
        }
      }
      if (derived.cap1Live) {
        kvar -= 3454.5;
      }
    }

    if (busIndex === 2 && derived.bus2.live) {
      if (derived.motors.C01_2.mode === "dol") {
        kw += 3385.8;
        kvar += 4046.3;
      }
      if (c.G12.truck === "work" && c.G12.breaker === "closed") {
        const f = state.vsiRamp.vsi1
          ? state.vsiRamp.vsi1.freq
          : derived.motors.C01_1.mode === "vsi_run" || derived.motors.C01_2.mode === "vsi_run"
          ? 50
          : 0;
        if (f > 0) {
          const ratio = f / 50;
          kw += 95 + ratio * 3290.8;
          kvar += 140 + ratio * 920.0;
        } else {
          kw += 28.0;
          kvar += 42.0;
        }
      }
      if (derived.tr2Live) {
        if (derived.lvBus2Live) {
          const dualShare = derived.lvTieConducting && (!derived.tr1Live || c.A01.breaker !== "closed");
          kw += dualShare ? 1905.94 : 948.4;
          kvar += dualShare ? 916.0 : 452.0;
        } else {
          kw += 11.5;
          kvar += 36.0;
        }
      }
      if (derived.cap2Live) {
        kvar -= 3454.5;
      }
    }

    if (busIndex === 3 && derived.bus3.live) {
      if (derived.motors.C01_3.mode === "dol") {
        kw += 3385.8;
        kvar += 4046.3;
      }
      if (c.G19.truck === "work" && c.G19.breaker === "closed") {
        const f = state.vsiRamp.vsi2
          ? state.vsiRamp.vsi2.freq
          : derived.motors.C01_3.mode === "vsi_run"
          ? 50
          : 0;
        if (f > 0) {
          const ratio = f / 50;
          kw += 95 + ratio * 3290.8;
          kvar += 140 + ratio * 920.0;
        } else {
          kw += 28.0;
          kvar += 42.0;
        }
      }
      if (derived.cap3Live) {
        kvar -= 3454.5;
      }
    }

    const phaseV = busIndex === 1 ? 5973.3 : busIndex === 2 ? 5958.4 : 5940.2;
    const sKva = Math.hypot(kw, kvar);
    const amps = sKva > 0 ? (sKva * 1000) / (3 * phaseV) : 0;
    return { amps: amps, kw: kw, kvar: kvar, sKva: sKva };
  }

  function getSectionBusLive(section, derived) {
    if (section === "10kV I段") return derived.bus1.live;
    if (section === "10kV II段") return derived.bus2.live;
    if (section === "10kV III段") return derived.bus3.live;
    if (section === "1# VSI切换柜") return derived.vsi1BusLive;
    if (section === "2# VSI切换柜") return derived.vsi2BusLive;
    if (section === "0.4kV 低压系统") return derived.lvBus1Live || derived.lvBus2Live;
    return false;
  }

  function getPanelTemplate(cabId, meta) {
    if (meta.section === "0.4kV 低压系统") return "lv_acb";
    if (meta.kind === "motor_dol" || cabId === "G20") return "pix_motor";
    if (meta.kind === "pt" || meta.kind === "vsi_iso") return "pix_pt";
    if (meta.kind === "tie_iso") return "pix_iso";
    if (meta.kind === "vsi_out") return "pix_vsi_out";
    return "pix_feeder";
  }

  function getMeterModel(meta) {
    if (meta.section === "0.4kV 低压系统") return "MICROLOGIC";
    if (meta.kind === "incomer") return "PM5560";
    if (meta.kind === "pt" || meta.kind === "vsi_iso") return "DUAL_ANALOG_PT";
    if (meta.kind === "tie_iso" || meta.kind === "vsi_out") return null;
    return "PM4633";
  }

  function buildTestLinksSpec(physId, meta, state, derived) {
    if (meta.section === "0.4kV 低压系统") return [];
    if (meta.kind === "incomer") {
      return [
        { id: "prot_trip", label: "PROTECTION TRIP", closed: true },
        {
          id: "bzt_open_inc",
          label: "BZT OPEN INCOMING PANEL",
          closed: physId === "G22" ? true : Boolean(state.bztLink)
        }
      ];
    }
    if (physId === "G10") {
      const bztOn = Boolean(state.bztLink);
      return [
        { id: "prot_trip", label: "PROTECTION TRIP", closed: true },
        { id: "bzt_close_bus", label: "BZT CLOSE BUSBAR PANEL", closed: bztOn },
        { id: "bzt_link", label: "BZTLINK", closed: bztOn, interactive: true }
      ];
    }
    if (physId === "G16") {
      return [
        { id: "prot_trip", label: "PROTECTION TRIP", closed: true },
        { id: "bzt_close_bus", label: "BZT CLOSE BUSBAR PANEL", closed: true }
      ];
    }
    if (meta.kind === "motor_dol" || physId === "G20") {
      const active = !meta.decommissioned;
      const mState = meta.targetMotor && derived && derived.motors ? derived.motors[meta.targetMotor] : null;
      const vsiLinked = Boolean(mState && (mState.mode === "vsi_ramp" || mState.mode === "vsi_run"));
      return [
        { id: "prot_trip", label: "PROTECTION TRIP", closed: active },
        { id: "keep_stopping", label: "KEEP STOPPING", closed: active },
        { id: "pluse_stop", label: "PLUSE STOP", closed: active },
        { id: "connection_link", label: "CONNECTION LINK", closed: active && vsiLinked }
      ];
    }
    if (meta.hasBreaker && meta.kind !== "vsi_out") {
      return [{ id: "prot_trip", label: "PROTECTION TRIP", closed: true }];
    }
    return [];
  }

  /**
   * 获取单面开关柜的完整 3D 面板视觉描述符、实景铭牌属性与综保/电表实时遥测
   */
  function getCabinetVisualState(cabId, state, derived, context) {
    ensureDoorsInit();
    syncBreakerCounters(state);
    const physId = resolvePhysicalCabId(cabId) || cabId;
    const catalog = window.ALTopology.CABINET_CATALOG;
    const meta = catalog[physId];
    const cab = state.cabinets[physId];
    if (!meta || !cab) return null;

    const ctx = context || {};
    const c = state.cabinets;
    const busLive = getSectionBusLive(meta.section, derived);
    const panelTemplate = getPanelTemplate(physId, meta);
    const meterModel = getMeterModel(meta);
    const isLv = panelTemplate === "lv_acb";
    const basePhaseV = PHASE_VOLTAGE_BASE_V[physId] || 5960.0;
    const baseLineKv = (basePhaseV * Math.sqrt(3)) / 1000;

    let feederLive = false;
    let cvdLive = false;
    let phaseVoltageNum = 0;
    let voltageKv = "0.00";
    let ptPrimaryKv = "0.00";
    let ptResidualV = "0.0";
    let unitV = "kV";
    let currentNum = 0;
    let freqHz = "0.0";
    let powerNum = 0;
    let reactiveNum = 0;
    let statusLine = "冷备分闸";
    let tone = "dead";

    const load1 = computeSectionLoadVector(1, state, derived);
    const load2 = computeSectionLoadVector(2, state, derived);
    const load3 = computeSectionLoadVector(3, state, derived);

    if (meta.kind === "incomer") {
      const srcId = CABINET_TO_SOURCE[physId];
      const srcLive = Boolean(state.sources[srcId]);
      const busIdx = physId === "G01" ? 1 : physId === "G08" ? 2 : 3;
      const isConducting = cab.truck === "work" && cab.breaker === "closed" && srcLive;
      feederLive = isConducting;
      cvdLive = srcLive || (cab.truck === "work" && cab.breaker === "closed" && busLive);

      if (isConducting) {
        let totalKw = busIdx === 1 ? load1.kw : busIdx === 2 ? load2.kw : load3.kw;
        let totalKvar = busIdx === 1 ? load1.kvar : busIdx === 2 ? load2.kvar : load3.kvar;
        if (busIdx === 1 && derived.tie12Conducting && !(c.G08.truck === "work" && c.G08.breaker === "closed")) {
          totalKw += load2.kw;
          totalKvar += load2.kvar;
        } else if (busIdx === 2 && derived.tie12Conducting && !(c.G01.truck === "work" && c.G01.breaker === "closed")) {
          totalKw += load1.kw;
          totalKvar += load1.kvar;
        }
        if (busIdx === 2 && derived.tie23Conducting && !(c.G22.truck === "work" && c.G22.breaker === "closed")) {
          totalKw += load3.kw;
          totalKvar += load3.kvar;
        } else if (busIdx === 3 && derived.tie23Conducting && !(c.G08.truck === "work" && c.G08.breaker === "closed")) {
          totalKw += load2.kw;
          totalKvar += load2.kvar;
        }
        const totalSkva = Math.hypot(totalKw, totalKvar);
        phaseVoltageNum = basePhaseV;
        voltageKv = baseLineKv.toFixed(2);
        currentNum = totalSkva > 0 ? (totalSkva * 1000) / (3 * basePhaseV) : 0;
        freqHz = "50.0";
        powerNum = totalKw;
        reactiveNum = totalKvar;
        statusLine = "进线受电运行";
        tone = "live";
      } else if (srcLive) {
        phaseVoltageNum = cab.truck === "work" ? basePhaseV : 0;
        voltageKv = cab.truck === "work" ? baseLineKv.toFixed(2) : "0.00";
        freqHz = cab.truck === "work" ? "50.0" : "0.0";
        statusLine = cab.truck === "work" ? "电缆侧带电·分闸" : "试验位隔离(来电)";
        tone = cab.truck === "work" ? "open" : "warn";
      } else {
        phaseVoltageNum = 0;
        voltageKv = "0.00";
        freqHz = "0.0";
        statusLine = cab.groundWire ? "已挂接地线检修" : "上游市电失压";
        tone = "warn";
      }
    } else if (meta.kind === "pt") {
      const ptMeasuring = busLive && cab.truck === "work";
      feederLive = ptMeasuring;
      cvdLive = ptMeasuring;
      phaseVoltageNum = ptMeasuring ? basePhaseV : 0;
      voltageKv = ptMeasuring ? baseLineKv.toFixed(2) : "0.00";
      ptPrimaryKv = ptMeasuring ? baseLineKv.toFixed(2) : "0.00";
      ptResidualV = "0.0";
      freqHz = ptMeasuring ? "50.0" : "0.0";
      statusLine = ptMeasuring ? "母线电压监测中" : cab.truck === "test" ? "PT手车在试验位" : "母线无压";
      tone = ptMeasuring ? "live" : cab.truck === "test" ? "warn" : "dead";
    } else if (meta.kind === "motor_dol") {
      const mState = derived.motors[meta.targetMotor];
      const dolConducting = busLive && cab.truck === "work" && cab.breaker === "closed";
      feederLive = dolConducting || mState.running;
      cvdLive = feederLive || (busLive && cab.truck === "work");
      if (mState.mode === "dol") {
        phaseVoltageNum = basePhaseV;
        voltageKv = baseLineKv.toFixed(2);
        currentNum = 294.49;
        freqHz = "50.0";
        powerNum = 3385.8;
        reactiveNum = 4046.3;
        statusLine = "工频满载运行";
        tone = "live";
      } else if (mState.mode === "vsi_ramp" || mState.mode === "vsi_run") {
        const ratio = mState.freq / 50;
        phaseVoltageNum = busLive ? basePhaseV : basePhaseV * ratio;
        voltageKv = ((busLive ? baseLineKv : baseLineKv * ratio)).toFixed(2);
        currentNum = 0;
        freqHz = mState.freq.toFixed(1);
        statusLine = "变频升速待同期";
        tone = "vsi";
      } else if (busLive) {
        phaseVoltageNum = basePhaseV;
        voltageKv = baseLineKv.toFixed(2);
        freqHz = "50.0";
        statusLine = cab.truck === "work" ? "工作位热备分闸" : "试验位热备待命";
        tone = cab.truck === "work" ? "open" : "warn";
      } else {
        statusLine = cab.earth === "closed" ? "试验位已合地刀" : "停机退备";
        tone = cab.earth === "closed" ? "warn" : "dead";
      }
    } else if (meta.kind === "vsi_in") {
      const isVsi1 = physId === "G04" || physId === "G12";
      const ramp = isVsi1 ? state.vsiRamp.vsi1 : state.vsiRamp.vsi2;
      const vsiContinuous = isVsi1
        ? derived.motors.C01_1.mode === "vsi_run" || derived.motors.C01_2.mode === "vsi_run"
        : derived.motors.C01_3.mode === "vsi_run";
      feederLive = busLive && cab.truck === "work" && cab.breaker === "closed";
      cvdLive = feederLive;
      const keyLocked = meta.hasTwoOfOneLock && state.vsi1KeyHolder !== physId;

      if (feederLive) {
        phaseVoltageNum = basePhaseV;
        voltageKv = baseLineKv.toFixed(2);
        freqHz = "50.0";
        if (ramp) {
          const ratio = ramp.freq / 50;
          powerNum = 95 + ratio * 3290.8;
          reactiveNum = 140 + ratio * 920.0;
          currentNum = (Math.hypot(powerNum, reactiveNum) * 1000) / (3 * basePhaseV);
          statusLine = "变频软起 " + ramp.freq.toFixed(0) + "Hz";
        } else if (vsiContinuous) {
          powerNum = 3385.8;
          reactiveNum = 1060.0;
          currentNum = (Math.hypot(powerNum, reactiveNum) * 1000) / (3 * basePhaseV);
          statusLine = "变频持续拖动";
        } else {
          powerNum = 28.0;
          reactiveNum = 42.0;
          currentNum = (Math.hypot(powerNum, reactiveNum) * 1000) / (3 * basePhaseV);
          statusLine = "变频输入充电就绪";
        }
        tone = "vsi";
      } else if (keyLocked) {
        phaseVoltageNum = busLive ? basePhaseV : 0;
        voltageKv = busLive ? baseLineKv.toFixed(2) : "0.00";
        freqHz = busLive ? "50.0" : "0.0";
        statusLine = "试验位 2选1锁闭";
        tone = "warn";
      } else if (busLive) {
        phaseVoltageNum = basePhaseV;
        voltageKv = baseLineKv.toFixed(2);
        freqHz = "50.0";
        statusLine = cab.truck === "work" ? "变频热备待命" : "试验位已解锁";
        tone = cab.truck === "work" ? "open" : "warn";
      } else {
        statusLine = cab.truck === "test" ? "试验位待解锁" : "母线未带电";
        tone = cab.truck === "test" ? "warn" : "dead";
      }
    } else if (meta.kind === "cap") {
      feederLive = busLive && cab.truck === "work" && cab.breaker === "closed";
      cvdLive = feederLive;
      if (feederLive) {
        phaseVoltageNum = basePhaseV;
        voltageKv = baseLineKv.toFixed(2);
        powerNum = 4.2;
        reactiveNum = -3454.5;
        currentNum = (Math.hypot(powerNum, reactiveNum) * 1000) / (3 * basePhaseV);
        freqHz = "50.0";
        statusLine = "无功补偿投运";
        tone = "live";
      } else {
        phaseVoltageNum = busLive ? basePhaseV : 0;
        voltageKv = busLive ? baseLineKv.toFixed(2) : "0.00";
        freqHz = busLive ? "50.0" : "0.0";
        statusLine = cab.earth === "closed" ? "已接地放电" : "电容分闸退出";
        tone = cab.earth === "closed" ? "warn" : "open";
      }
    } else if (meta.kind === "tr_feeder") {
      const isTr1 = physId === "G06";
      const trLive = isTr1 ? derived.tr1Live : derived.tr2Live;
      const lvLive = isTr1 ? derived.lvBus1Live : derived.lvBus2Live;
      const otherTrDown = isTr1
        ? !derived.tr2Live || c.B01.breaker !== "closed"
        : !derived.tr1Live || c.A01.breaker !== "closed";
      feederLive = trLive;
      cvdLive = trLive;
      if (trLive) {
        phaseVoltageNum = basePhaseV;
        voltageKv = baseLineKv.toFixed(2);
        freqHz = "50.0";
        if (lvLive) {
          const dual = derived.lvTieConducting && otherTrDown;
          powerNum = dual ? 1905.94 : isTr1 ? 952.97 : 948.4;
          reactiveNum = dual ? 916.0 : isTr1 ? 458.0 : 452.0;
          currentNum = (Math.hypot(powerNum, reactiveNum) * 1000) / (3 * basePhaseV);
          statusLine = "主变带载供电";
        } else {
          powerNum = 11.5;
          reactiveNum = 36.0;
          currentNum = (Math.hypot(powerNum, reactiveNum) * 1000) / (3 * basePhaseV);
          statusLine = "主变空载充电";
        }
        tone = "live";
      } else {
        phaseVoltageNum = busLive ? basePhaseV : 0;
        voltageKv = busLive ? baseLineKv.toFixed(2) : "0.00";
        freqHz = busLive ? "50.0" : "0.0";
        statusLine = cab.earth === "closed" ? "试验位已合地刀" : "主变停电分闸";
        tone = cab.earth === "closed" ? "warn" : "open";
      }
    } else if (meta.kind === "tie_iso") {
      const is12 = physId === "G07";
      const tieClosed = is12 ? derived.tie12Conducting : derived.tie23Conducting;
      const sideLive = is12 ? derived.bus1.live : derived.bus2.live;
      feederLive = tieClosed || (sideLive && cab.truck === "work");
      cvdLive = feederLive;
      phaseVoltageNum = feederLive ? basePhaseV : 0;
      voltageKv = feederLive ? baseLineKv.toFixed(2) : "0.00";
      freqHz = feederLive ? "50.0" : "0.0";
      statusLine = tieClosed
        ? "联络导通运行"
        : cab.truck === "work"
        ? "隔离工作位热备"
        : "隔离手车试验位";
      tone = tieClosed ? "live" : cab.truck === "work" ? "open" : "warn";
    } else if (meta.kind === "tie_cb") {
      const is12 = physId === "G10";
      const tieClosed = is12 ? derived.tie12Conducting : derived.tie23Conducting;
      const anySideLive = is12
        ? derived.bus2.live || (derived.bus1.live && c.G07.truck === "work")
        : derived.bus3.live || (derived.bus2.live && c.G15.truck === "work");
      feederLive = tieClosed;
      cvdLive = anySideLive && cab.truck === "work";

      if (tieClosed) {
        let xferVec = { kw: 0, kvar: 0 };
        if (is12) {
          const from2 = !(c.G01.truck === "work" && c.G01.breaker === "closed");
          xferVec = from2 ? load1 : load2;
        } else {
          const from2 = !(c.G22.truck === "work" && c.G22.breaker === "closed");
          xferVec = from2 ? load3 : load2;
        }
        phaseVoltageNum = basePhaseV;
        voltageKv = baseLineKv.toFixed(2);
        powerNum = xferVec.kw;
        reactiveNum = xferVec.kvar;
        currentNum = (Math.hypot(powerNum, reactiveNum) * 1000) / (3 * basePhaseV);
        freqHz = "50.0";
        statusLine = "母联合闸跨段供电";
        tone = "live";
      } else {
        phaseVoltageNum = anySideLive ? basePhaseV : 0;
        voltageKv = anySideLive ? baseLineKv.toFixed(2) : "0.00";
        freqHz = anySideLive ? "50.0" : "0.0";
        statusLine =
          cab.truck === "work"
            ? is12 && state.bztLink
              ? "分闸热备(BZT投用)"
              : "分闸热备待命"
            : "母联退出试验位";
        tone = cab.truck === "work" ? "open" : "warn";
      }
    } else if (meta.kind === "decommissioned") {
      feederLive = false;
      cvdLive = false;
      phaseVoltageNum = 0;
      voltageKv = "0.00";
      freqHz = "0.0";
      statusLine = "原APSA拆走退运";
      tone = "dead";
    } else if (meta.kind === "vsi_iso") {
      const isVsi1 = physId === "BH01";
      const ramp = isVsi1 ? state.vsiRamp.vsi1 : state.vsiRamp.vsi2;
      const inLive = isVsi1 ? derived.vsi1InputLive : derived.vsi2InputLive;
      const outBusLive = isVsi1 ? derived.vsi1BusLive : derived.vsi2BusLive;
      feederLive = outBusLive;
      cvdLive = inLive;
      if (outBusLive) {
        const f = ramp ? ramp.freq : 50;
        const ratio = f / 50;
        phaseVoltageNum = basePhaseV * ratio;
        voltageKv = (baseLineKv * ratio).toFixed(2);
        ptPrimaryKv = voltageKv;
        ptResidualV = "0.0";
        freqHz = f.toFixed(1);
        statusLine = ramp ? "同期PT跟踪升频" : "50Hz 同期电压正常";
        tone = "vsi";
      } else {
        ptPrimaryKv = "0.00";
        ptResidualV = "0.0";
        statusLine = cab.truck === "work" ? "隔离工作位待命" : "隔离手车试验位";
        tone = cab.truck === "work" ? "open" : "warn";
      }
    } else if (meta.kind === "vsi_out") {
      const isVsi1 = physId === "BH02" || physId === "BH03";
      const vsiBus = isVsi1 ? derived.vsi1BusLive : derived.vsi2BusLive;
      const ramp = isVsi1 ? state.vsiRamp.vsi1 : state.vsiRamp.vsi2;
      const targetMotorId =
        physId === "BH02" ? "C01_1" : physId === "BH03" ? "C01_2" : physId === "BH05" ? "C01_3" : null;
      const mState = targetMotorId ? derived.motors[targetMotorId] : null;
      const conducting = vsiBus && cab.truck === "work" && cab.breaker === "closed";
      feederLive = conducting;
      cvdLive = conducting || Boolean(mState && mState.running);

      if (conducting) {
        const f = ramp ? ramp.freq : 50;
        const ratio = f / 50;
        phaseVoltageNum = basePhaseV * ratio;
        voltageKv = (baseLineKv * ratio).toFixed(2);
        currentNum = 58 + ratio * 236.5;
        freqHz = f.toFixed(1);
        powerNum = ratio * 3385.8;
        reactiveNum = ratio * 1060.0;
        statusLine = ramp ? "变频拖动升频中" : "变频50Hz带载输出";
        tone = "vsi";
      } else {
        phaseVoltageNum = mState && mState.running ? basePhaseV : 0;
        voltageKv = mState && mState.running ? baseLineKv.toFixed(2) : "0.00";
        freqHz = mState && mState.running ? "50.0" : "0.0";
        statusLine = physId === "BH06" ? "备用支路分闸" : "切换完成·分闸待命";
        tone = cab.truck === "test" ? "warn" : "open";
      }
    } else if (meta.kind === "lv_incomer") {
      unitV = "kV";
      const isA = physId === "A01";
      const trUp = isA ? derived.tr1Live : derived.tr2Live;
      const lvBus = isA ? derived.lvBus1Live : derived.lvBus2Live;
      const conducting = trUp && cab.truck === "work" && cab.breaker === "closed";
      feederLive = conducting;
      cvdLive = trUp || lvBus;
      if (conducting) {
        const otherOpen = isA
          ? !derived.tr2Live || c.B01.breaker !== "closed"
          : !derived.tr1Live || c.A01.breaker !== "closed";
        const dual = derived.lvTieConducting && otherOpen;
        voltageKv = "0.40";
        currentNum = dual ? 3120 : 1580;
        freqHz = "50.0";
        powerNum = dual ? 1906 : 953;
        statusLine = "0.4kV 正常供电";
        tone = "live";
      } else {
        voltageKv = cvdLive ? "0.40" : "0.00";
        freqHz = cvdLive ? "50.0" : "0.0";
        statusLine = trUp ? "进线有压·分闸" : "上游主变停电";
        tone = cab.truck === "test" ? "warn" : "open";
      }
    } else if (meta.kind === "lv_tie") {
      unitV = "kV";
      feederLive = derived.lvTieConducting;
      cvdLive = derived.lvTieConducting || (cab.truck === "work" && (derived.lvBus1Live || derived.lvBus2Live));
      if (derived.lvTieConducting) {
        voltageKv = "0.40";
        currentNum = 1540;
        freqHz = "50.0";
        powerNum = 948;
        statusLine = "低压母联合闸供电";
        tone = "live";
      } else {
        voltageKv = cvdLive ? "0.40" : "0.00";
        freqHz = cvdLive ? "50.0" : "0.0";
        statusLine = cab.truck === "test" ? "冷备互锁·试验位" : "工作位·分闸";
        tone = cab.truck === "test" ? "warn" : "open";
      }
    }

    // 按真实 PM5560 / EasyLogic PM4633 电表小数位数格式化 (Photo 1/4/5/8)
    let currentStr = "0";
    let powerStr = "0";
    if (meterModel === "PM5560") {
      currentStr = currentNum > 0.05 ? currentNum.toFixed(1) : "0.0";
      powerStr = Math.abs(powerNum) > 0.05 ? powerNum.toFixed(2) : "0.00";
    } else if (meterModel === "PM4633") {
      currentStr = currentNum > 0.01 ? currentNum.toFixed(2) : "0.0000";
      powerStr = Math.abs(powerNum) > 0.05 ? powerNum.toFixed(1) : "0.0000";
    } else {
      currentStr = String(Math.round(currentNum));
      powerStr = String(Math.round(powerNum));
    }

    const phaseVoltageStr = isLv ? null : phaseVoltageNum > 0.1 ? phaseVoltageNum.toFixed(1) : "0.0";
    const sApparent = Math.hypot(powerNum, reactiveNum);
    const pfStr = sApparent > 1.0 ? (Math.abs(powerNum) / sApparent).toFixed(2) : "1.00";

    const doorOpen = Boolean(roomState.doors[physId]);
    const mvLightOn = Boolean(roomState.mvLights[physId]);
    const opsCount = roomState.opsCounts[physId] || 0;
    const opsCountText = pad5(opsCount);
    const keyPresent = Boolean(meta.hasTwoOfOneLock && state.vsi1KeyHolder === physId);
    const keyLockedOut = Boolean(meta.hasTwoOfOneLock && state.vsi1KeyHolder !== physId);
    const siteCode = SITE_CODES[physId] || meta.code;

    // 实景磁性状态挂牌 (绿牌「运行」 / 黄牌「备用」 / 蓝牌「维修」)
    let magneticPlacard = { text: "备用", color: "yellow" };
    if (meta.decommissioned || (physId === "BH06" && cab.truck === "test" && cab.breaker === "open")) {
      magneticPlacard = { text: "维修", color: "blue" };
    } else if (
      (meta.hasBreaker && cab.breaker === "closed" && cab.truck === "work") ||
      (meta.kind === "pt" && cab.truck === "work" && busLive) ||
      (meta.kind === "tie_iso" && cab.truck === "work" && feederLive)
    ) {
      magneticPlacard = { text: "运行", color: "green" };
    }

    let badge = cab.truck === "work" ? "工作位" : "试验位";
    if (meta.hasBreaker) {
      badge += cab.breaker === "closed" ? " · 合闸" : " · 分闸";
    }
    if (cab.earth === "closed" || cab.groundWire) {
      badge += " · 已接地";
    } else if (keyLockedOut) {
      badge += " · 2选1锁闭";
    } else if (meta.decommissioned) {
      badge = "试验位 · 已拆退运";
    }

    const headerText = SITE_CODES[physId]
      ? SITE_CODES[physId] + " (" + meta.drawingCode + ")"
      : meta.drawingCode && meta.drawingCode.indexOf("0.4kV") < 0
      ? meta.code + " · " + meta.drawingCode
      : meta.code;

    const envBase = ENV_SENSOR_BASE[physId];
    const envSensor = !isLv && envBase
      ? {
          model: "CD40-3",
          tempC: String(envBase.tempC),
          humidityPct: String(envBase.humidityPct),
          running: true
        }
      : null;

    let cvdUnits = [];
    if (!isLv) {
      if (meta.kind === "incomer") {
        const srcId = CABINET_TO_SOURCE[physId];
        const incomingSideLive = Boolean(state.sources[srcId]);
        const outgoingSideLive = Boolean(feederLive || (busLive && cab.truck === "work"));
        cvdUnits = [
          { id: "outgoing", tag: "OUTGOING SIDE INDICATOR", live: outgoingSideLive },
          { id: "incoming", tag: "INCOMING SIDE INDICATOR", live: incomingSideLive }
        ];
      } else {
        cvdUnits = [{ id: "main", tag: null, live: Boolean(cvdLive) }];
      }
    }

    const motorMode =
      panelTemplate === "pix_motor" && meta.targetMotor && derived.motors[meta.targetMotor]
        ? derived.motors[meta.targetMotor].mode
        : null;

    const cabAlarm = getCabinetAlarm(
      physId,
      ctx.alarmPoints || (ctx.alarm && ctx.alarm.points)
    );

    return {
      cabId: physId,
      code: meta.code,
      siteCode: siteCode,
      drawingCode: meta.drawingCode,
      switchNumber: SWITCH_NUMBERS[physId] || null,
      panelTemplate: panelTemplate,
      alarmActive: Boolean(cabAlarm),
      alarmMessage: cabAlarm ? cabAlarm.message : "",
      alarmPointId: cabAlarm ? cabAlarm.pointId : null,
      alarmLabel: cabAlarm ? cabAlarm.label || meta.code : meta.code,
      alarmCount: cabAlarm ? cabAlarm.count || 1 : 0,
      topHeaderLeft: TOP_HEADER_LEFT[physId] || headerText,
      middleNameplate: {
        line1: meta.drawingCode,
        line2: MIDDLE_DOOR_TITLES[physId] || SHORT_NAMES[physId] || meta.name
      },
      ratingPlate: !isLv
        ? {
            mfr: "Schneider Electric (Xiamen) Switchgear Equipment Co., Ltd.",
            spec: "PIX 12kV 1250A 31.5kA/4s LSC2B IP4X",
            standard: "GB/T3906-2020",
            date: "2025.06",
            fqcPassed: true
          }
        : null,
      yellowSafetyCards: isLv
        ? []
        : meta.hasBreaker
        ? ["WARNING", "CAUTION", "Operating Conditions of the VCB"]
        : ["WARNING", "CAUTION"],
      meterModel: meterModel,
      yellowDymoTags: YELLOW_DYMO_TAGS[physId] || [],
      envSensor: envSensor,
      testLinks: buildTestLinksSpec(physId, meta, state, derived),
      dualCvd: meta.kind === "incomer",
      cvdUnits: cvdUnits,
      semaphores: !isLv
        ? {
            truck: cab.truck === "work" ? "red" : "green",
            breaker: meta.hasBreaker
              ? cab.breaker === "closed"
                ? "red_vertical"
                : "green_horizontal"
              : null,
            earth: meta.hasEarth
              ? cab.earth === "closed"
                ? "red_vertical"
                : "green_horizontal"
              : null
          }
        : null,
      pilotLamps: meta.hasBreaker
        ? {
            cbClose: cab.breaker === "closed" && !meta.decommissioned,
            cbOpen: cab.breaker === "open" && !meta.decommissioned,
            cbCharged: !meta.decommissioned
          }
        : null,
      knobs: !isLv
        ? {
            pistolState: !meta.hasBreaker ? null : cab.breaker === "closed" ? "CLOSE" : "OPEN",
            pistolAngleRad: !meta.hasBreaker ? 0 : cab.breaker === "closed" ? 0.52 : -0.52,
            localRemote: "LOCAL",
            vsiDolMode:
              panelTemplate === "pix_motor"
                ? motorMode === "vsi_ramp" || motorMode === "vsi_run"
                  ? "VSI"
                  : "DOL"
                : null,
            aptPhase: meta.kind === "pt" || meta.kind === "vsi_iso" ? "AB" : null,
            mvLightOn: mvLightOn
          }
        : null,
      mvLightOn: mvLightOn,
      opsCount: opsCount,
      opsCountText: opsCountText,
      hvxFascia: !isLv
        ? {
            hasBreakerFascia: Boolean(meta.hasBreaker),
            opsCount: opsCount,
            opsCountText: opsCountText,
            springCharged: !meta.decommissioned,
            breakerFlag: !meta.hasBreaker ? null : cab.breaker === "closed" ? "I_RED" : "O_GREEN",
            interiorLit: mvLightOn
          }
        : null,
      magneticPlacard: magneticPlacard,
      specialSticker:
        meta.hasTwoOfOneLock ? "合闸前确认AH04、AH12接地刀在分位" : null,
      headerText: headerText,
      name: meta.name,
      shortName: SHORT_NAMES[physId] || meta.name,
      section: meta.section,
      kind: meta.kind,
      switchModel: meta.switchModel || "",
      relayModel: (meta.relay || "P3F60").split("/")[0].trim(),
      busLive: Boolean(busLive),
      feederLive: Boolean(feederLive),
      cvdLive: Boolean(cvdLive),
      hasBreaker: Boolean(meta.hasBreaker),
      breaker: meta.hasBreaker ? cab.breaker : null,
      hasTruck: Boolean(meta.hasTruck),
      truck: meta.hasTruck ? cab.truck : null,
      truckOffsetRatio: cab.truck === "work" ? 1.0 : 0.0,
      hasEarth: Boolean(meta.hasEarth),
      earth: meta.hasEarth ? cab.earth : null,
      hasGroundWire: Boolean(meta.hasGroundWire),
      groundWire: Boolean(cab.groundWire),
      hasBztPlate: Boolean(meta.hasBztPlate),
      bztLink: Boolean(state.bztLink),
      hasTwoOfOneLock: Boolean(meta.hasTwoOfOneLock),
      vsi1KeyHolder: state.vsi1KeyHolder,
      keyPresent: keyPresent,
      keyLockedOut: keyLockedOut,
      canOpenDoor: !meta.decommissioned,
      doorOpen: doorOpen,
      doorAngleRad: doorOpen ? 1.32 : 0.0,
      decommissioned: Boolean(meta.decommissioned),
      lotoPadlocked: Boolean(
        meta.decommissioned || (physId === "BH06" && cab.truck === "test" && cab.breaker === "open")
      ),
      lockTagText: meta.decommissioned
        ? "禁止合闸 · 原APSA拆走退运"
        : physId === "BH06" && cab.truck === "test"
        ? "备用支路 · LOTO施锁"
        : null,
      telemetry: {
        voltageKv: String(voltageKv),
        phaseVoltageV: phaseVoltageStr,
        ptPrimaryKv: String(ptPrimaryKv),
        ptResidualV: String(ptResidualV),
        unitV: unitV,
        currentA: currentStr,
        freqHz: String(freqHz),
        powerKw: powerStr,
        reactiveKvar: reactiveNum.toFixed(1),
        powerFactor: pfStr,
        energyText: ENERGY_READOUTS[physId] || null,
        statusLine: statusLine,
        tone: tone
      },
      isSelected: ctx.selectedCabId === physId,
      isGuidedTarget: resolvePhysicalCabId(ctx.targetCabId) === physId,
      stateBadgeText: badge
    };
  }

  /**
   * 校验并执行物理房间操作（前柜门开闭五防联锁、高压手车室观察照明灯、机械紧急分闸按钮、PPE 穿戴核验）
   */
  function executePhysicalAction(state, derived, action) {
    ensureDoorsInit();
    const catalog = window.ALTopology.CABINET_CATALOG;

    if (action.type === "ppe") {
      roomState.ppeChecked = Boolean(action.target);
      return {
        ok: true,
        level: roomState.ppeChecked ? "success" : "warn",
        msg: roomState.ppeChecked
          ? "个人防护核验已确认：已穿戴 10kV 绝缘靴、绝缘手套与安全帽。"
          : "提示：已取消高压绝缘防护勾选，倒闸作业前请务必穿戴合格绝缘护具。"
      };
    }

    if (action.type === "mvLight") {
      const physId = resolvePhysicalCabId(action.cabId) || action.cabId;
      const meta = catalog[physId];
      if (!meta) {
        return { ok: false, level: "error", msg: "未找到目标开关柜: " + action.cabId };
      }
      const nextOn =
        typeof action.target === "boolean" ? action.target : !roomState.mvLights[physId];
      roomState.mvLights[physId] = nextOn;
      return {
        ok: true,
        level: "success",
        msg:
          (nextOn ? "已旋至 ON 开启 " : "已旋至 OFF 关闭 ") +
          meta.code +
          " (" +
          meta.drawingCode +
          ") 高压手车室内部观察照明灯 (LIGHTING IN MV ROOM)。"
      };
    }

    if (action.type === "mechTripNoop") {
      const physId = resolvePhysicalCabId(action.cabId) || action.cabId;
      const meta = catalog[physId];
      if (!meta) {
        return { ok: false, level: "error", msg: "未找到目标开关柜: " + action.cabId };
      }
      if (meta.decommissioned) {
        return {
          ok: false,
          level: "error",
          msg: "退运铅封闭锁：G20 (AH20) 原下游 APSA 已拆除并挂牌上锁，禁止触动机械分闸按钮！"
        };
      }
      return {
        ok: true,
        level: "warn",
        msg:
          meta.code +
          " (" +
          meta.drawingCode +
          ") 断路器当前已在分闸位 (O)，按下机械紧急分闸按钮无动作（机械脱扣机构仅可分闸，不可合闸）。"
      };
    }

    if (action.type === "door" || action.type === "toggleDoor") {
      const physId = resolvePhysicalCabId(action.cabId) || action.cabId;
      const meta = catalog[physId];
      const cab = state.cabinets[physId];
      if (!meta || !cab) {
        return { ok: false, level: "error", msg: "未找到目标开关柜: " + action.cabId };
      }

      const wantOpen =
        action.type === "toggleDoor" ? !roomState.doors[physId] : Boolean(action.target);

      if (!wantOpen) {
        roomState.doors[physId] = false;
        return {
          ok: true,
          level: "success",
          msg: "已关闭并锁紧 " + meta.code + " (" + meta.drawingCode + ") 前下柜门。"
        };
      }

      if (meta.decommissioned) {
        return {
          ok: false,
          level: "error",
          msg: "退运铅封闭锁：G20 (AH20) 原下游 APSA 已拆除并挂牌上锁，禁止开启高压手车室柜门！"
        };
      }

      // 五防第5条（防止误入带电间隔）：高压柜在工作位合闸或隔离带电运行期间机械闭锁前下柜门
      const isHv = meta.section !== "0.4kV 低压系统";
      if (isHv && cab.truck === "work") {
        if (meta.hasBreaker && cab.breaker === "closed") {
          return {
            ok: false,
            level: "error",
            msg:
              "五防机械闭锁（防止误入带电间隔）：" +
              meta.code +
              " 当前处于工作位合闸带电运行状态，高压手车室柜门已被五防机构锁死！必须先分闸并摇至试验位。"
          };
        }
        if (!meta.hasBreaker && getSectionBusLive(meta.section, derived)) {
          return {
            ok: false,
            level: "error",
            msg:
              "五防机械闭锁（防止误入带电间隔）：" +
              meta.code +
              " 隔离/PT手车当前在工作位一次带电运行，严禁开启高压室柜门！请先将手车摇至试验位。"
          };
        }
      }

      roomState.doors[physId] = true;
      return {
        ok: true,
        level: "success",
        msg:
          "已打开 " +
          meta.code +
          " 前柜门" +
          (meta.hasTwoOfOneLock ? "，可操作门内手车 2选1 措施锁机构。" : "，可执行手车机构与接地状态检查。")
      };
    }

    return { ok: false, level: "error", msg: "未知物理交互动作: " + action.type };
  }

  function syncAfterElectricalAction(action, state, result) {
    ensureDoorsInit();
    syncBreakerCounters(state);
    if (!result || !result.ok) return;

    if (action.type === "vsiKey") {
      if (action.op === "take_G04") {
        roomState.doors.G04 = true;
        roomState.lastTakenFrom = "G04";
      } else if (action.op === "take_G12") {
        roomState.doors.G12 = true;
        roomState.lastTakenFrom = "G12";
      } else if (action.op === "unlock_G04") {
        roomState.doors.G04 = true;
      } else if (action.op === "unlock_G12") {
        roomState.doors.G12 = true;
      }
    }

    if (action.type === "truck" && action.target === "work" && action.cabId) {
      if (roomState.doors[action.cabId]) {
        roomState.doors[action.cabId] = false;
      }
    }
  }

  function getCabinetControls(cabId, state, derived, context) {
    ensureDoorsInit();
    const catalog = window.ALTopology.CABINET_CATALOG;
    const physId = resolvePhysicalCabId(cabId) || cabId;
    const meta = catalog[physId];
    if (!meta) return null;

    const vis = getCabinetVisualState(physId, state, derived, context);
    const cab = state.cabinets[physId];
    const controls = [];
    const badges = [meta.section, vis.stateBadgeText];
    if (vis.alarmActive) badges.unshift("声光报警待复归");
    if (vis.switchNumber) badges.push(vis.switchNumber);
    if (meta.hasBreaker) badges.push("计数 " + vis.opsCountText);
    if (vis.cvdLive) badges.push("CVD9-Q 带电亮");
    if (vis.doorOpen) badges.push("前柜门已开");

    if (vis.alarmActive) {
      controls.push({
        id: "alarm_reset",
        label: "本柜声光报警",
        valueText: "告警闪烁中 (" + vis.alarmLabel + ")",
        tone: "live",
        buttonText: "就地复位 " + vis.alarmLabel,
        disabled: false,
        action: {
          type: "resetPointAlarm",
          pointId: vis.alarmPointId || physId
        }
      });
    }

    if (meta.hasBreaker) {
      const isClosed = cab.breaker === "closed";
      const isRemoteCloseOnly = Boolean(meta.remoteCloseOnly || meta.kind === "motor_dol");
      controls.push({
        id: "breaker",
        label: "断路器开关",
        valueText: isClosed
          ? "合闸位"
          : isRemoteCloseOnly
          ? "分闸位 (中控远操合闸)"
          : "分闸位",
        tone: isClosed ? "live" : isRemoteCloseOnly ? "warn" : "open",
        buttonText: isClosed
          ? "执行分闸"
          : isRemoteCloseOnly
          ? "就地合闸(中控闭锁)"
          : "执行合闸",
        disabled: Boolean(meta.decommissioned),
        action: {
          type: "breaker",
          cabId: physId,
          target: isClosed ? "open" : "closed"
        }
      });
    }

    if (meta.hasTruck) {
      const isWork = cab.truck === "work";
      controls.push({
        id: "truck",
        label: "手车/抽屉位置",
        valueText: isWork ? "工作位" : "试验位",
        tone: isWork ? "neutral" : "warn",
        buttonText: isWork ? "摇至试验位" : "摇至工作位",
        disabled: Boolean(meta.decommissioned),
        action: {
          type: "truck",
          cabId: physId,
          target: isWork ? "test" : "work"
        }
      });
    }

    if (meta.hasTwoOfOneLock) {
      const holder = state.vsi1KeyHolder;
      if (holder === physId) {
        controls.push({
          id: "vsi_key",
          label: "2选1措施锁",
          valueText: "钥匙在本柜 (已解锁)",
          tone: "open",
          buttonText: vis.doorOpen ? "施锁并取出钥匙" : "开门施锁并取匙",
          disabled: false,
          action: { type: "vsiKey", op: "take_" + physId }
        });
      } else if (holder === "FREE") {
        controls.push({
          id: "vsi_key",
          label: "2选1措施锁",
          valueText: "本柜闭锁 (钥匙在手)",
          tone: "vsi",
          buttonText: vis.doorOpen ? "插入钥匙解锁手车" : "开门插匙解锁手车",
          disabled: false,
          action: { type: "vsiKey", op: "unlock_" + physId }
        });
      } else {
        controls.push({
          id: "vsi_key",
          label: "2选1措施锁",
          valueText: "程序锁闭 (钥匙在 " + holder + ")",
          tone: "warn",
          buttonText: "前往 " + holder + " 柜取匙",
          disabled: false,
          action: { type: "navigateCab", cabId: holder }
        });
      }
    }

    if (meta.hasEarth) {
      const eClosed = cab.earth === "closed";
      controls.push({
        id: "earth",
        label: "接地刀 (ESW)",
        valueText: eClosed ? "合位 (已接地)" : "分位",
        tone: eClosed ? "warn" : "open",
        buttonText: eClosed ? "分开接地刀" : "合上接地刀",
        disabled: Boolean(meta.decommissioned),
        action: {
          type: "earth",
          cabId: physId,
          target: eClosed ? "open" : "closed"
        }
      });
    }

    if (meta.hasGroundWire) {
      const gw = Boolean(cab.groundWire);
      controls.push({
        id: "ground_wire",
        label: "临时高压接地线",
        valueText: gw ? "已挂设接地线" : "未挂设",
        tone: gw ? "warn" : "neutral",
        buttonText: gw ? "拆除临时接地线" : "验电挂临时接地线",
        disabled: false,
        action: {
          type: "groundWire",
          cabId: physId,
          target: !gw
        }
      });
    }

    if (meta.hasBztPlate) {
      const bztOn = Boolean(state.bztLink);
      controls.push({
        id: "bzt_link",
        label: "BZTLINK 压板",
        valueText: bztOn ? "已投用" : "已退出",
        tone: bztOn ? "open" : "warn",
        buttonText: bztOn ? "退出备自投压板" : "投用备自投压板",
        disabled: false,
        action: {
          type: "bztLink",
          target: !bztOn
        }
      });
    }

    if (CABINET_TO_SOURCE[physId]) {
      const srcId = CABINET_TO_SOURCE[physId];
      const srcMeta = catalog[srcId];
      const srcLive = Boolean(state.sources[srcId]);
      controls.push({
        id: "upstream_source",
        label: srcMeta ? srcMeta.code : "上级10kV市电",
        valueText: srcLive ? "正常 10.2kV" : "失压 (<25%)",
        tone: srcLive ? "live" : "warn",
        buttonText: srcLive ? "模拟市电突发失压" : "恢复 10.2kV 市电",
        disabled: false,
        action: {
          type: "source",
          cabId: srcId,
          target: !srcLive
        }
      });
    }

    controls.push({
      id: "front_door",
      label: "高压室前柜门",
      valueText: meta.decommissioned
        ? "退运铅封锁定"
        : vis.doorOpen
        ? "已打开"
        : "已锁紧关闭",
      tone: vis.doorOpen ? "warn" : "neutral",
      buttonText: vis.doorOpen ? "关闭前柜门" : "打开前柜门",
      disabled: Boolean(meta.decommissioned),
      action: {
        type: "door",
        cabId: physId,
        target: !vis.doorOpen
      }
    });

    if (vis.panelTemplate !== "lv_acb") {
      controls.push({
        id: "mv_light",
        label: "手车室照明",
        valueText: vis.mvLightOn ? "ON (已开启)" : "OFF (已关闭)",
        tone: vis.mvLightOn ? "open" : "neutral",
        buttonText: vis.mvLightOn ? "旋至 OFF 关灯" : "旋至 ON 开灯",
        disabled: false,
        action: {
          type: "mvLight",
          cabId: physId,
          target: !vis.mvLightOn
        }
      });
    }

    controls.push({
      id: "ppe_check",
      label: "绝缘防护 (PPE)",
      valueText: roomState.ppeChecked ? "绝缘靴/手套已穿戴" : "未核验护具",
      tone: roomState.ppeChecked ? "open" : "warn",
      buttonText: roomState.ppeChecked ? "重新核验护具" : "确认穿戴护具",
      disabled: false,
      action: {
        type: "ppe",
        target: !roomState.ppeChecked
      }
    });

    const titlePrefix = SITE_CODES[physId]
      ? SITE_CODES[physId] + " (" + meta.code + ") · "
      : meta.code + " · ";

    return {
      cabId: physId,
      title: titlePrefix + meta.name,
      subtitle:
        "图纸号: " +
        meta.drawingCode +
        (vis.switchNumber ? " | 调度号: " + vis.switchNumber : "") +
        " | 开关: " +
        meta.switchModel,
      desc: meta.desc,
      telemetry: vis.telemetry,
      badges: badges,
      controls: controls
    };
  }

  function getPlayerInventory(state) {
    ensureDoorsInit();
    const holding = Boolean(state && state.vsi1KeyHolder === "FREE");
    const fromCab = roomState.lastTakenFrom || "G04";
    const suggestedTarget = fromCab === "G04" ? "G12" : "G04";
    return {
      holdingKey: holding,
      item: holding
        ? {
            id: "VSI1_2OF1_KEY",
            label: "1#变频 2选1措施锁钥匙",
            fromCabId: fromCab,
            suggestedCabId: suggestedTarget,
            hint:
              "已从 " +
              fromCab +
              " 取出钥匙，请沿走廊前往 " +
              suggestedTarget +
              " 柜前开门插入钥匙解锁手车"
          }
        : null,
      ppeChecked: roomState.ppeChecked
    };
  }

  function bearingToDirectionText(bearingRad, distM) {
    if (distM <= 1.75) return "已到达柜前";
    const deg = (bearingRad * 180) / Math.PI;
    if (deg >= -22.5 && deg <= 22.5) return "正前方";
    if (deg > 22.5 && deg <= 67.5) return "右前方";
    if (deg > 67.5 && deg <= 112.5) return "右侧";
    if (deg > 112.5 && deg <= 157.5) return "右后方";
    if (deg < -22.5 && deg >= -67.5) return "左前方";
    if (deg < -67.5 && deg >= -112.5) return "左侧";
    if (deg < -112.5 && deg >= -157.5) return "左后方";
    return "后方";
  }

  function getGuidedNavigation(playerPos, playerYawRad, snapshot) {
    if (placementList.length === 0) rebuildSpatialIndex();
    if (!snapshot || snapshot.mode !== "guided") {
      return {
        active: false,
        completed: false,
        scenarioId: null,
        scenarioTitle: null,
        stepIndex: -1,
        totalSteps: 0,
        stepKind: null,
        targetCabId: null,
        rawCabId: null,
        promptText: "当前为自由倒闸沙盒模式，可漫游点击任意开关柜就地操作。",
        worldTarget: null,
        standPoint: null,
        distanceM: null,
        bearingRad: null,
        directionHint: null,
        primaryButtonText: null
      };
    }

    const sc = snapshot.scenario;
    const activeStep = snapshot.activeStep;

    if (!activeStep) {
      return {
        active: false,
        completed: true,
        scenarioId: sc ? sc.id : null,
        scenarioTitle: sc ? sc.title : null,
        stepIndex: sc ? sc.totalSteps : 0,
        totalSteps: sc ? sc.totalSteps : 0,
        stepKind: null,
        targetCabId: null,
        rawCabId: null,
        promptText: "本张操作票全部步骤已演练完成。",
        worldTarget: null,
        standPoint: null,
        distanceM: null,
        bearingRad: null,
        directionHint: "已完成",
        primaryButtonText: null
      };
    }

    const physId = resolvePhysicalCabId(activeStep.cabId);
    const placement = physId ? getCabinetPlacement(physId) : null;
    const worldTarget = placement
      ? {
          x: placement.standPoint.lookTarget.x,
          y: 2.42,
          z: placement.standPoint.lookTarget.z
        }
      : null;

    let distanceM = null;
    let bearingRad = null;
    let directionHint = null;

    if (placement && playerPos) {
      const dx = placement.standPoint.lookTarget.x - playerPos.x;
      const dz = placement.standPoint.lookTarget.z - playerPos.z;
      distanceM = Number(Math.hypot(dx, dz).toFixed(1));
      const yaw = typeof playerYawRad === "number" ? playerYawRad : 0;
      const fwd = -Math.sin(yaw) * dx - Math.cos(yaw) * dz;
      const right = Math.cos(yaw) * dx - Math.sin(yaw) * dz;
      bearingRad = Number(Math.atan2(right, fwd).toFixed(4));
      directionHint = bearingToDirectionText(bearingRad, distanceM);
    }

    const stepNum = activeStep.index + 1;
    const isMotorStep = Boolean(MOTOR_TO_CABINET[activeStep.cabId]);
    const primaryButtonText =
      activeStep.kind === "check"
        ? "核对无误，确认第 " + stepNum + " 步"
        : isMotorStep
        ? "执行第 " + stepNum + " 步: 中控启动 " + activeStep.cabId.replace("_", ".")
        : "执行第 " + stepNum + " 步: 操作 " + (physId || activeStep.cabId);

    return {
      active: true,
      completed: false,
      scenarioId: sc ? sc.id : null,
      scenarioTitle: sc ? sc.title : null,
      stepIndex: activeStep.index,
      totalSteps: activeStep.total,
      stepKind: activeStep.kind,
      targetCabId: physId,
      rawCabId: activeStep.cabId,
      promptText: "第 " + stepNum + "/" + activeStep.total + " 步 [" + activeStep.cabId + "] " + activeStep.text,
      worldTarget: worldTarget,
      standPoint: placement ? placement.standPoint : null,
      distanceM: distanceM,
      bearingRad: bearingRad,
      directionHint: directionHint,
      primaryButtonText: primaryButtonText
    };
  }

  function getWaypoints(state, derived, guidedNav) {
    if (placementList.length === 0) rebuildSpatialIndex();

    function makeCabWaypoint(id, label, cabId, highlight) {
      const p = cabId ? getCabinetPlacement(cabId) : null;
      if (!p) {
        return {
          id: id,
          label: label,
          cabId: null,
          x: LAYOUT_SPEC.spawn.x,
          y: LAYOUT_SPEC.bounds.eyeHeight,
          z: LAYOUT_SPEC.spawn.z,
          yawRad: LAYOUT_SPEC.spawn.yawRad,
          lookTarget: { x: 0, y: 1.5, z: 0 },
          highlight: Boolean(highlight),
          disabled: true
        };
      }
      return {
        id: id,
        label: label,
        cabId: p.cabId,
        x: p.standPoint.x,
        y: p.standPoint.y,
        z: p.standPoint.z,
        yawRad: p.standPoint.yawRad,
        lookTarget: p.standPoint.lookTarget,
        highlight: Boolean(highlight),
        disabled: false
      };
    }

    const targetCab = guidedNav && guidedNav.targetCabId ? guidedNav.targetCabId : null;
    const targetLabel = targetCab
      ? "前往当前目标柜 (" + targetCab + ")"
      : "前往当前目标柜";

    return [
      makeCabWaypoint("target", targetLabel, targetCab, true),
      makeCabWaypoint("bus1", "10kV I段", "G04", false),
      makeCabWaypoint("bus2", "10kV II段", "G11", false),
      makeCabWaypoint("bus3", "10kV III段", "G19", false),
      makeCabWaypoint("vsi", "变频切换区", "BH02", false)
    ];
  }

  /**
   * 柜体表面真实物理操作热点定义 (getCabinetHotspots / executeCabinetHotspot)
   * 1:1 对齐施耐德 PIX 12kV / EvoPact HVX 柜面真实浮雕机构坐标，且保证同柜全部热点包围盒零重叠：
   * - breaker: 上门带锁 OPEN/0/CLOSE 分合闸手枪柄旋钮
   * - mvLight: 上门右下 LIGHTING IN MV ROOM (OFF/ON) 高压手车室内部观察照明旋钮
   * - bztLink: G10 母联柜上门右侧 BZTLINK 黄铜备自投压板
   * - mechTrip: 中门深灰饰框右上不锈钢 O 机械紧急分闸按钮 (仅分闸脱扣，已在分位时给出提示不合闸)
   * - truck: 中门下中带挂锁耳黑色手车摇把滑盖操作孔 (O <-> I)
   * - vsiKey: G04 / G12 中门右下 2选1措施锁机械锁芯与钥匙
   * - door: 中门右侧内嵌镀铬门锁把手
   * - earth: 下门右下 ESW-1208 接地刀闸操作轴孔
   * - groundWire: 进线柜下门临时高压接地线挂接耳
   */
  function getCabinetHotspots(cabId, state, derived, context) {
    ensureDoorsInit();
    if (placementList.length === 0) rebuildSpatialIndex();

    const physId = resolvePhysicalCabId(cabId) || cabId;
    const catalog = window.ALTopology ? window.ALTopology.CABINET_CATALOG : {};
    const meta = catalog[physId];
    const placement = getCabinetPlacement(physId);
    if (!meta || !placement || !state || !state.cabinets[physId]) return [];

    const cab = state.cabinets[physId];
    const vis = getCabinetVisualState(physId, state, derived, context);
    const w = placement.dimensions.width;
    const d = placement.dimensions.depth;
    const isLv = vis.panelTemplate === "lv_acb";

    const seamW = w - 0.014;
    const lowH = isLv ? 0.56 : 0.72;
    const doorW = seamW;
    const frontZ = Number((d / 2 + 0.024).toFixed(4));
    const codeLabel = SITE_CODES[physId] ? SITE_CODES[physId] + "(" + meta.code + ")" : meta.code;

    const list = [];

    // 0. 本柜独立声光报警就地物理 [R] 复归按钮热点 (仅当 vis.alarmActive === true 时激活挂载，零包围盒重叠)
    if (vis.alarmActive) {
      let rx = -0.2726;
      let ry = 2.0288;
      let rz = frontZ + 0.022;
      let rw = 0.13;
      let rh = 0.12;
      let rd = 0.065;
      let resetPartLabel = "综保 [R] 告警复归键";

      if (vis.panelTemplate === "pix_motor") {
        rx = 0.1326;
        ry = 1.9885;
      } else if (
        vis.panelTemplate === "pix_pt" ||
        vis.panelTemplate === "pix_iso" ||
        vis.panelTemplate === "pix_vsi_out"
      ) {
        rx = 0.195;
        ry = 1.835;
        rz = frontZ + 0.014;
        rw = 0.11;
        rh = 0.10;
        rd = 0.055;
        resetPartLabel = "柜面告警复归钮 [R]";
      } else if (isLv) {
        rx = 0.0;
        ry = 1.94;
        rz = frontZ + 0.014;
        rw = 0.20;
        rh = 0.13;
        rd = 0.055;
        resetPartLabel = "柜面告警复归钮 [R]";
      }

      const resetTargetId = vis.alarmPointId || physId;
      const resetActTxt = "点击按 [R] 复归键就地复位 " + vis.alarmLabel + " 报警";

      list.push({
        cabId: physId,
        partId: "alarmReset",
        priority: 10,
        attachTo: "root",
        localPos: {
          x: Number(rx.toFixed(4)),
          y: Number(ry.toFixed(4)),
          z: Number(rz.toFixed(4))
        },
        doorLocalPos: null,
        size: { width: rw, height: rh, depth: rd },
        partLabel: resetPartLabel,
        stateText: "声光报警待复归",
        actionText: resetActTxt,
        tooltip: codeLabel + " · " + resetActTxt,
        tone: "live",
        disabled: false,
        action: {
          type: "resetPointAlarm",
          pointId: resetTargetId
        }
      });
    }

    // 1. 带锁 OPEN / 0 / CLOSE 断路器分合闸手枪柄旋钮 (上部低压继电室门，或 0.4kV ACB 面板)
    if (meta.hasBreaker) {
      const isClosed = cab.breaker === "closed";
      let bx = 0.10;
      let by = 1.94;
      let bw = 0.17;
      let bh = 0.17;

      if (isLv) {
        bx = 0.0;
        by = 1.66;
        bw = 0.50;
        bh = 0.22;
      } else if (vis.panelTemplate === "pix_motor") {
        // 电动机柜实景镜像 (Photo 4): 右侧为 P343，左下 CVD9-Q 右侧为 OPEN/0/CLOSE 手枪柄 (801开关)
        bx = -0.11;
        by = 1.71;
        bw = 0.16;
        bh = 0.16;
      } else if (vis.panelTemplate === "pix_vsi_out") {
        bx = 0.08;
        by = 1.98;
        bw = 0.18;
        bh = 0.17;
      } else if (meta.hasBztPlate) {
        // G10 母联柜: 手枪柄在压板排上方，与下方 BZTLINK 压板留足 4cm 垂直净距
        bx = 0.10;
        by = 1.99;
        bw = 0.17;
        bh = 0.15;
      }

      const swTitle = "分合闸旋钮" + (vis.switchNumber ? " (" + vis.switchNumber + ")" : "");
      const isRemoteCloseOnly = Boolean(meta.remoteCloseOnly || meta.kind === "motor_dol");
      const stTxt = isClosed ? "合闸位 CLOSE" : "分闸位 OPEN";
      const actTxt = meta.decommissioned
        ? "退运闭锁禁合"
        : isClosed
        ? "点击旋至 OPEN 分闸"
        : isRemoteCloseOnly
        ? "中控室远程合闸(就地合闸闭锁)"
        : "点击旋至 CLOSE 合闸";

      list.push({
        cabId: physId,
        partId: "breaker",
        attachTo: "root",
        localPos: { x: Number(bx.toFixed(4)), y: Number(by.toFixed(4)), z: Number((frontZ + 0.010).toFixed(4)) },
        doorLocalPos: null,
        size: { width: bw, height: bh, depth: 0.065 },
        partLabel: swTitle,
        stateText: stTxt,
        actionText: actTxt,
        tooltip: codeLabel + " " + swTitle + " [" + stTxt + "] · " + actTxt,
        tone: meta.decommissioned ? "dead" : isClosed ? "live" : isRemoteCloseOnly ? "warn" : "open",
        disabled: Boolean(meta.decommissioned),
        action: {
          type: "breaker",
          cabId: physId,
          target: isClosed ? "open" : "closed"
        }
      });
    }

    // 2. G10 母联柜上门 BZTLINK 黄铜铰链压板操作区
    if (meta.hasBztPlate) {
      const bztOn = Boolean(state.bztLink);
      const stTxt = bztOn ? "已合上投用" : "已翻开退出";
      const actTxt = bztOn ? "点击翻开退出压板" : "点击合上投用压板";
      list.push({
        cabId: physId,
        partId: "bztLink",
        attachTo: "root",
        localPos: { x: 0.17, y: 1.81, z: Number((frontZ + 0.006).toFixed(4)) },
        doorLocalPos: null,
        size: { width: 0.18, height: 0.13, depth: 0.055 },
        partLabel: "BZTLINK 备自投压板",
        stateText: stTxt,
        actionText: actTxt,
        tooltip: codeLabel + " BZTLINK 压板 [" + stTxt + "] · " + actTxt,
        tone: bztOn ? "live" : "warn",
        disabled: false,
        action: {
          type: "bztLink",
          target: !bztOn
        }
      });
    }

    // 3. 10kV PIX 上门右下 LIGHTING IN MV ROOM (OFF / ON) 高压手车室照明旋钮
    if (!isLv) {
      const lightOn = Boolean(vis.mvLightOn);
      const lx = vis.panelTemplate === "pix_motor" ? 0.18 : 0.16;
      const ly = 1.64;
      const stTxt = lightOn ? "ON (已开启)" : "OFF (已关闭)";
      const actTxt = lightOn ? "点击旋至 OFF 关闭观察灯" : "点击旋至 ON 点亮手车室";
      list.push({
        cabId: physId,
        partId: "mvLight",
        attachTo: "root",
        localPos: { x: lx, y: ly, z: Number((frontZ + 0.008).toFixed(4)) },
        doorLocalPos: null,
        size: { width: 0.15, height: 0.13, depth: 0.055 },
        partLabel: "手车室照明 (LIGHTING IN MV ROOM)",
        stateText: stTxt,
        actionText: actTxt,
        tooltip: codeLabel + " 手车室观察照明 [" + stTxt + "] · " + actTxt,
        tone: lightOn ? "open" : "neutral",
        disabled: false,
        action: {
          type: "mvLight",
          cabId: physId,
          target: !lightOn
        }
      });
    }

    // 4. PIX 中门深灰内饰框右上不锈钢 O 机械紧急分闸按钮 (随 doorPivot 旋转，仅断路器柜具备)
    if (!isLv && meta.hasBreaker) {
      const isClosed = cab.breaker === "closed";
      const doorX = 0.665;
      const doorY = 0.555;
      const stTxt = meta.decommissioned
        ? "退运铅封锁定"
        : isClosed
        ? "可机械紧急脱扣"
        : "已在分位 (O)";
      const actTxt = meta.decommissioned
        ? "退运禁止触动"
        : isClosed
        ? "点击按下 O 机械紧急分闸"
        : "分位空按无动作(仅分闸)";

      list.push({
        cabId: physId,
        partId: "mechTrip",
        attachTo: "doorPivot",
        localPos: {
          x: Number((-seamW / 2 + doorX).toFixed(4)),
          y: Number((lowH + doorY).toFixed(4)),
          z: Number((frontZ + 0.014).toFixed(4))
        },
        doorLocalPos: {
          x: Number(doorX.toFixed(4)),
          y: doorY,
          z: 0.038
        },
        size: { width: 0.13, height: 0.13, depth: 0.065 },
        partLabel: "机械紧急分闸按钮 (O)",
        stateText: stTxt,
        actionText: actTxt,
        tooltip: codeLabel + " 机械紧急分闸按钮 (O) [" + stTxt + "] · " + actTxt,
        tone: meta.decommissioned ? "dead" : isClosed ? "warn" : "neutral",
        disabled: Boolean(meta.decommissioned),
        action:
          !meta.decommissioned && isClosed
            ? {
                type: "breaker",
                cabId: physId,
                target: "open",
                via: "mechTrip"
              }
            : {
                type: "mechTripNoop",
                cabId: physId
              }
      });
    }

    // 5. 中门下中带挂锁耳手车摇把滑盖操作孔 O <-> I (随 doorPivot 旋转，G04/G12 左移避让右侧 2选1 锁芯)
    if (meta.hasTruck) {
      const isWork = cab.truck === "work";
      const doorX = meta.hasTwoOfOneLock ? doorW * 0.43 : doorW * 0.50;
      const doorY = 0.12;
      const tw = meta.hasTwoOfOneLock ? 0.24 : 0.26;
      const th = 0.16;
      const pLabel = isLv ? "抽出式框架摇把孔" : "手车摇把滑盖孔 (O/I)";
      const stTxt = isWork ? "工作位 (I)" : "试验位 (O)";
      const actTxt = meta.decommissioned
        ? "退运锁定试验位"
        : isWork
        ? "点击拨开滑盖摇出至试验位"
        : "点击拨开滑盖摇进至工作位";

      list.push({
        cabId: physId,
        partId: "truck",
        attachTo: "doorPivot",
        localPos: {
          x: Number((-seamW / 2 + doorX).toFixed(4)),
          y: Number((lowH + doorY).toFixed(4)),
          z: Number((frontZ + 0.014).toFixed(4))
        },
        doorLocalPos: {
          x: Number(doorX.toFixed(4)),
          y: doorY,
          z: 0.038
        },
        size: { width: tw, height: th, depth: 0.065 },
        partLabel: pLabel,
        stateText: stTxt,
        actionText: actTxt,
        tooltip: codeLabel + " " + pLabel + " [" + stTxt + "] · " + actTxt,
        tone: meta.decommissioned ? "dead" : isWork ? "live" : "warn",
        disabled: Boolean(meta.decommissioned),
        action: {
          type: "truck",
          cabId: physId,
          target: isWork ? "test" : "work"
        }
      });
    }

    // 6. G04 / G12 专属 2选1措施锁钥匙与锁芯热点 (位于中门右下，随 doorPivot 旋转)
    if (meta.hasTwoOfOneLock) {
      const holder = state.vsi1KeyHolder;
      const doorX = doorW * 0.74;
      const doorY = 0.13;
      let stTxt = "";
      let actTxt = "";
      let tone = "warn";
      let keyAction = null;

      if (holder === physId) {
        stTxt = "钥匙在本柜";
        if (cab.breaker === "closed" || cab.truck !== "test") {
          actTxt = "需先分闸摇至试验位取匙";
          tone = "open";
        } else {
          actTxt = vis.doorOpen ? "点击施锁并拔出钥匙" : "点击开门施锁并拔出钥匙";
          tone = "live";
        }
        keyAction = { type: "vsiKey", op: "take_" + physId };
      } else if (holder === "FREE") {
        stTxt = "闭锁中·手持钥匙";
        actTxt = vis.doorOpen ? "点击插入钥匙解锁手车" : "点击开门插入钥匙解锁";
        tone = "live";
        keyAction = { type: "vsiKey", op: "unlock_" + physId };
      } else {
        stTxt = "无钥匙闭锁(在" + holder + ")";
        actTxt = "请先前往 " + holder + " 柜取匙";
        tone = "warn";
        keyAction = { type: "vsiKey", op: "unlock_" + physId };
      }

      list.push({
        cabId: physId,
        partId: "vsiKey",
        attachTo: "doorPivot",
        localPos: {
          x: Number((-seamW / 2 + doorX).toFixed(4)),
          y: Number((lowH + doorY).toFixed(4)),
          z: Number((frontZ + 0.024).toFixed(4))
        },
        doorLocalPos: {
          x: Number(doorX.toFixed(4)),
          y: doorY,
          z: 0.052
        },
        size: { width: 0.20, height: 0.16, depth: 0.085 },
        partLabel: "2选1措施锁",
        stateText: stTxt,
        actionText: actTxt,
        tooltip: codeLabel + " 2选1措施锁 [" + stTxt + "] · " + actTxt,
        tone: tone,
        disabled: false,
        action: keyAction
      });
    }

    // 7. 高压手车室前中门右侧镀铬门锁把手 (随 doorPivot 旋转)
    {
      const doorX = doorW - 0.060;
      const doorY = 0.42;
      const stTxt = meta.decommissioned
        ? "铅封锁定"
        : vis.doorOpen
        ? "已打开"
        : "已锁紧";
      const actTxt = meta.decommissioned
        ? "退运禁止开门"
        : vis.doorOpen
        ? "点击关闭前柜门"
        : "点击打开前柜门";

      list.push({
        cabId: physId,
        partId: "door",
        attachTo: "doorPivot",
        localPos: {
          x: Number((-seamW / 2 + doorX).toFixed(4)),
          y: Number((lowH + doorY).toFixed(4)),
          z: Number((frontZ + 0.016).toFixed(4))
        },
        doorLocalPos: {
          x: Number(doorX.toFixed(4)),
          y: doorY,
          z: 0.042
        },
        size: { width: 0.11, height: 0.24, depth: 0.075 },
        partLabel: "前柜门锁把",
        stateText: stTxt,
        actionText: actTxt,
        tooltip: codeLabel + " 前柜门锁把 [" + stTxt + "] · " + actTxt,
        tone: vis.doorOpen ? "warn" : "neutral",
        disabled: Boolean(meta.decommissioned),
        action: {
          type: "door",
          cabId: physId,
          target: !vis.doorOpen
        }
      });
    }

    // 8. 下门右下接地刀闸操作轴孔 (ESW-1208，仅 hasEarth === true 柜型)
    if (meta.hasEarth) {
      const eClosed = cab.earth === "closed";
      const stTxt = eClosed ? "合位(已接地)" : "分位";
      const actTxt = meta.decommissioned
        ? "退运锁定"
        : eClosed
        ? "点击分开接地刀"
        : "点击合上接地刀";

      list.push({
        cabId: physId,
        partId: "earth",
        attachTo: "root",
        localPos: {
          x: Number((seamW * 0.30).toFixed(4)),
          y: Number((lowH * 0.35).toFixed(4)),
          z: Number((frontZ + 0.012).toFixed(4))
        },
        doorLocalPos: null,
        size: { width: 0.22, height: 0.26, depth: 0.065 },
        partLabel: "接地刀闸 (ESW-1208)",
        stateText: stTxt,
        actionText: actTxt,
        tooltip: codeLabel + " 接地刀闸 [" + stTxt + "] · " + actTxt,
        tone: eClosed ? "warn" : "open",
        disabled: Boolean(meta.decommissioned),
        action: {
          type: "earth",
          cabId: physId,
          target: eClosed ? "open" : "closed"
        }
      });
    }

    // 9. 进线柜下门临时高压接地线挂接点 (G01 / G08 / G22)
    if (meta.hasGroundWire) {
      const gw = Boolean(cab.groundWire);
      const stTxt = gw ? "已挂接地线" : "未挂设";
      const actTxt = gw ? "点击拆除临时接地线" : "点击验电挂设接地线";

      list.push({
        cabId: physId,
        partId: "groundWire",
        attachTo: "root",
        localPos: {
          x: Number((seamW * 0.25).toFixed(4)),
          y: Number((lowH * 0.34).toFixed(4)),
          z: Number((frontZ + 0.016).toFixed(4))
        },
        doorLocalPos: null,
        size: { width: 0.26, height: 0.28, depth: 0.070 },
        partLabel: "临时高压接地线",
        stateText: stTxt,
        actionText: actTxt,
        tooltip: codeLabel + " 临时高压接地线 [" + stTxt + "] · " + actTxt,
        tone: gw ? "warn" : "neutral",
        disabled: false,
        action: {
          type: "groundWire",
          cabId: physId,
          target: !gw
        }
      });
    }

    return list;
  }

  /**
   * 直接执行柜面指定部位热点动作（通过 ALAppBridge 统一走五防联锁、状态更新与双向广播）
   */
  function executeCabinetHotspot(cabId, partId) {
    const bridge = window.ALAppBridge;
    if (!bridge) {
      return { ok: false, msg: "应用桥接层尚未就绪。", level: "error" };
    }
    const physId = resolvePhysicalCabId(cabId) || cabId;
    const snap = bridge.getSnapshot();
    if (!snap) {
      return { ok: false, msg: "未获取到当前配电状态。", level: "error" };
    }

    const hotspots = getCabinetHotspots(physId, snap.state, snap.derived, {
      alarmPoints: snap.alarm ? snap.alarm.points : null
    });
    let targetHotspot = null;
    for (let i = 0; i < hotspots.length; i++) {
      if (hotspots[i].partId === partId) {
        targetHotspot = hotspots[i];
        break;
      }
    }

    bridge.selectCabinet(physId, { source: "3d", silent: true });

    if (!targetHotspot || !targetHotspot.action) {
      return {
        ok: false,
        msg: physId + " 无此可操作机构部位: " + partId,
        level: "warn"
      };
    }

    const res = bridge.dispatchAction(targetHotspot.action);
    return Object.assign({}, res, { hotspot: targetHotspot });
  }

  rebuildSpatialIndex();

  window.ALRoomLogic = {
    getRoomConfig: getRoomConfig,
    getCabinetPlacements: getCabinetPlacements,
    getCabinetPlacement: getCabinetPlacement,
    resolvePhysicalCabId: resolvePhysicalCabId,
    getWaypoints: getWaypoints,
    resolveMovement: resolveMovement,
    isWalkablePoint: isWalkablePoint,
    clampPointToWalkable: clampPointToWalkable,
    computeWalkPath: computeWalkPath,
    findInteractableCabinet: findInteractableCabinet,
    isCabinetWithinReach: isCabinetWithinReach,
    getNearestCabinetId: getNearestCabinetId,
    getNearbyCabinetIds: getNearbyCabinetIds,
    getCabinetAlarm: getCabinetAlarm,
    getCabinetVisualState: getCabinetVisualState,
    getCabinetControls: getCabinetControls,
    getCabinetHotspots: getCabinetHotspots,
    getInteractiveHotspots: getCabinetHotspots,
    executeCabinetHotspot: executeCabinetHotspot,
    getPlayerInventory: getPlayerInventory,
    getGuidedNavigation: getGuidedNavigation,
    getRoomState: getRoomState,
    resetRoomState: resetRoomState,
    executePhysicalAction: executePhysicalAction,
    syncAfterElectricalAction: syncAfterElectricalAction
  };
})();
