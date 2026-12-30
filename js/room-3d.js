(function () {
  "use strict";

  const REDUCED_MOTION =
    typeof window !== "undefined" &&
    window.matchMedia &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const PLAYER_WALK_SPEED = 3.5;
  const PLAYER_SPRINT_SPEED = 5.6;
  const PLAYER_TURN_SPEED = 1.95;
  const FLOOR_WALK_SPEED = 3.8;
  const MAX_PITCH = (70 * Math.PI) / 180;
  const MIN_PITCH = -MAX_PITCH;
  const POINTER_LOCK_SENSITIVITY = 0.002;
  const DRAG_LOOK_SENSITIVITY = 0.0028;
  const POINTER_LOCK_SPIKE_CLAMP = 65;
  const INTERACT_MAX_DIST = 5.4;

  function clamp(val, lo, hi) {
    return Math.max(lo, Math.min(hi, val));
  }

  function normalizeAngle(rad) {
    let a = rad;
    while (a > Math.PI) a -= Math.PI * 2;
    while (a < -Math.PI) a += Math.PI * 2;
    return a;
  }

  function lerpAngle(from, to, t) {
    const diff = normalizeAngle(to - from);
    return normalizeAngle(from + diff * t);
  }

  function easeOutCubic(t) {
    return 1 - Math.pow(1 - t, 3);
  }

  function makeCanvas(w, h) {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    return c;
  }

  function createCanvasTexture(canvas, repeatX, repeatY) {
    const tex = new THREE.CanvasTexture(canvas);
    tex.encoding = THREE.sRGBEncoding;
    tex.anisotropy = 4;
    if (repeatX || repeatY) {
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(repeatX || 1, repeatY || 1);
    }
    return tex;
  }

  // ==================== 工业级程序化环境贴图生成器 ====================

  function createEpoxyFloorTexture() {
    const c = makeCanvas(512, 512);
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#5A5F65";
    ctx.fillRect(0, 0, 512, 512);

    // 工业环氧地坪微颗粒质感与浅缝格网
    for (let i = 0; i < 1600; i++) {
      const x = (i * 73) % 512;
      const y = (i * 137) % 512;
      const shade = i % 2 === 0 ? "rgba(255,255,255,0.035)" : "rgba(15,23,42,0.05)";
      ctx.fillStyle = shade;
      ctx.fillRect(x, y, 3, 3);
    }

    ctx.strokeStyle = "rgba(40, 46, 54, 0.28)";
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, 510, 510);
    ctx.beginPath();
    ctx.moveTo(256, 0);
    ctx.lineTo(256, 512);
    ctx.moveTo(0, 256);
    ctx.lineTo(512, 256);
    ctx.stroke();

    return createCanvasTexture(c, 8, 14);
  }

  function createWallDadoTexture() {
    const c = makeCanvas(512, 512);
    const ctx = c.getContext("2d");
    // 哑光工业白墙
    ctx.fillStyle = "#ECEFF2";
    ctx.fillRect(0, 0, 512, 512);

    // 下部踢脚灰带 (0 ~ 0.14m)
    ctx.fillStyle = "#9BA4AE";
    ctx.fillRect(0, 494, 512, 18);

    // 0.85m - 1.02m 连续黄黑斜纹警示腰线 (4.8m 墙高对应 y ≈ 400..422)
    const bandY = 402;
    const bandH = 22;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, bandY, 512, bandH);
    ctx.clip();
    ctx.fillStyle = "#EAB308";
    ctx.fillRect(0, bandY, 512, bandH);
    ctx.fillStyle = "#1E242B";
    for (let x = -40; x < 560; x += 36) {
      ctx.beginPath();
      ctx.moveTo(x, bandY + bandH);
      ctx.lineTo(x + 18, bandY + bandH);
      ctx.lineTo(x + 34, bandY);
      ctx.lineTo(x + 16, bandY);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();

    ctx.fillStyle = "rgba(15, 29, 46, 0.12)";
    ctx.fillRect(0, bandY - 2, 512, 2);
    ctx.fillRect(0, bandY + bandH, 512, 2);

    const tex = createCanvasTexture(c, 1, 1);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    return tex;
  }

  function createHazardStripeTexture(colorA, colorB, repeatX, repeatY) {
    const c = makeCanvas(128, 128);
    const ctx = c.getContext("2d");
    ctx.fillStyle = colorA;
    ctx.fillRect(0, 0, 128, 128);
    ctx.fillStyle = colorB;
    for (let i = -128; i < 256; i += 32) {
      ctx.beginPath();
      ctx.moveTo(i, 128);
      ctx.lineTo(i + 16, 128);
      ctx.lineTo(i + 144, 0);
      ctx.lineTo(i + 128, 0);
      ctx.closePath();
      ctx.fill();
    }
    return createCanvasTexture(c, repeatX || 1, repeatY || 1);
  }

  function createInsulatingMatTexture(tapeStyle, worldW, worldD) {
    const pxPerMeter = 120;
    const cw = clamp(Math.round((worldW || 1.0) * pxPerMeter), 128, 768);
    const ch = clamp(Math.round((worldD || 2.0) * pxPerMeter), 128, 768);
    const c = makeCanvas(cw, ch);
    const ctx = c.getContext("2d");
    // 实景砖红色绝缘胶垫 #9A4A3E
    ctx.fillStyle = "#9A4A3E";
    ctx.fillRect(0, 0, cw, ch);

    // 细密防滑条纹
    ctx.fillStyle = "rgba(65, 24, 18, 0.22)";
    const horiz = cw > ch;
    if (horiz) {
      for (let y = 10; y < ch - 10; y += 6) {
        ctx.fillRect(10, y, cw - 20, 2);
      }
    } else {
      for (let x = 10; x < cw - 10; x += 6) {
        ctx.fillRect(x, 10, 2, ch - 20);
      }
    }

    // 边缘红白斜纹警示胶带 (10kV 配电室绝缘胶垫)，保持固定真实物理宽度 (~7cm)
    const c1 = "#DC2626";
    const c2 = "#F8FAFC";
    const border = 9;

    function drawStripeRect(rx, ry, rw, rh) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(rx, ry, rw, rh);
      ctx.clip();
      ctx.fillStyle = c1;
      ctx.fillRect(rx, ry, rw, rh);
      ctx.fillStyle = c2;
      const step = 18;
      for (let d = -rh - 30; d < rw + rh + 30; d += step) {
        ctx.beginPath();
        ctx.moveTo(rx + d, ry + rh);
        ctx.lineTo(rx + d + step / 2, ry + rh);
        ctx.lineTo(rx + d + step / 2 + rh, ry);
        ctx.lineTo(rx + d + rh, ry);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    }

    drawStripeRect(0, 0, cw, border);
    drawStripeRect(0, ch - border, cw, border);
    drawStripeRect(0, 0, border, ch);
    drawStripeRect(cw - border, 0, border, ch);

    const tex = createCanvasTexture(c, 1, 1);
    tex.anisotropy = 8;
    return tex;
  }

  function createExitSignTexture(text) {
    const c = makeCanvas(256, 96);
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#0F7A42";
    ctx.fillRect(0, 0, 256, 96);
    ctx.strokeStyle = "#E2F7EB";
    ctx.lineWidth = 4;
    ctx.strokeRect(5, 5, 246, 86);

    ctx.fillStyle = "#FFFFFF";
    ctx.font = "700 34px 'Noto Sans SC', 'Microsoft YaHei', sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(text || "安全出口", 128, 42);

    ctx.font = "700 16px 'IBM Plex Sans', sans-serif";
    ctx.fillText("EXIT", 128, 72);
    return createCanvasTexture(c);
  }

  function createVfdLouverTexture() {
    const c = makeCanvas(256, 256);
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#EEF1F3";
    ctx.fillRect(0, 0, 256, 256);

    // 施耐德 ATV 1200C-S 标志性白色菱形/三角形网格滤网贴图
    ctx.strokeStyle = "#9BA3AC";
    ctx.lineWidth = 1.5;
    const step = 16;
    for (let y = 0; y <= 256; y += step) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(256, y);
      ctx.stroke();
    }
    for (let x = -256; x <= 512; x += step) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x + 256, 256);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(x, 256);
      ctx.lineTo(x + 256, 0);
      ctx.stroke();
    }
    ctx.strokeStyle = "#B5BDC6";
    ctx.lineWidth = 6;
    ctx.strokeRect(3, 3, 250, 250);
    return createCanvasTexture(c, 1, 1);
  }

  function createSldWallboardTexture() {
    const c = makeCanvas(1024, 384);
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#F8FAFC";
    ctx.fillRect(0, 0, 1024, 384);

    // 外框
    ctx.strokeStyle = "#334155";
    ctx.lineWidth = 10;
    ctx.strokeRect(5, 5, 1014, 374);

    // 标题栏
    ctx.fillStyle = "#0F1D2E";
    ctx.fillRect(10, 10, 1004, 48);
    ctx.fillStyle = "#FFFFFF";
    ctx.font = "700 24px 'Noto Sans SC', 'Microsoft YaHei', sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("液空东莞 S19 配电室 10kV / 0.4kV 一次系统模拟接线挂图 (PIX-09504-SLD)", 512, 41);

    // 三段 10kV 红母线
    ctx.strokeStyle = "#C92A2A";
    ctx.lineWidth = 6;
    [
      [48, 330, "10kV I段 (G01-G07)"],
      [365, 670, "10kV II段 (G08-G15)"],
      [705, 976, "10kV III段 (G16-G22)"]
    ].forEach(function (seg) {
      ctx.beginPath();
      ctx.moveTo(seg[0], 112);
      ctx.lineTo(seg[1], 112);
      ctx.stroke();
      ctx.fillStyle = "#0F1D2E";
      ctx.font = "700 16px 'Noto Sans SC', sans-serif";
      ctx.fillText(seg[2], (seg[0] + seg[1]) / 2, 92);
    });

    // 母联虚线标识
    ctx.strokeStyle = "#1B7A43";
    ctx.lineWidth = 3;
    ctx.strokeRect(334, 98, 28, 28);
    ctx.strokeRect(674, 98, 28, 28);

    // 馈线竖线与方块
    const xs = [84, 130, 176, 222, 268, 310, 400, 446, 492, 538, 584, 630, 740, 790, 840, 890, 940];
    xs.forEach(function (x, i) {
      ctx.strokeStyle = i % 3 === 1 ? "#0066B3" : "#C92A2A";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(x, 112);
      ctx.lineTo(x, 225);
      ctx.stroke();
      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect(x - 12, 152, 24, 34);
      ctx.strokeRect(x - 12, 152, 24, 34);
    });

    // 下部 1# / 2# VSI 与 0.4kV 示意框
    ctx.fillStyle = "#E7F3FC";
    ctx.strokeStyle = "#0066B3";
    ctx.lineWidth = 3;
    ctx.fillRect(190, 250, 240, 56);
    ctx.strokeRect(190, 250, 240, 56);
    ctx.fillRect(720, 250, 210, 56);
    ctx.strokeRect(720, 250, 210, 56);

    ctx.fillStyle = "#0F1D2E";
    ctx.font = "700 18px 'Noto Sans SC', sans-serif";
    ctx.fillText("1# VSI 变频一拖二 (BH01-03)", 310, 284);
    ctx.fillText("2# VSI 变频 (BH04-06)", 825, 284);

    ctx.fillStyle = "#FEF3C7";
    ctx.strokeStyle = "#B45309";
    ctx.fillRect(465, 250, 220, 56);
    ctx.strokeRect(465, 250, 220, 56);
    ctx.fillStyle = "#0F1D2E";
    ctx.fillText("0.4kV I/II段 (A01/B01)", 575, 284);

    ctx.fillStyle = "#475569";
    ctx.font = "600 15px 'Noto Sans SC', sans-serif";
    ctx.fillText("严禁 10kV / 0.4kV 并列合环 · 单路进线最多带两段母线 · 严格执行五防与 2选1 措施锁", 512, 346);

    return createCanvasTexture(c);
  }

  function createDcAuxBankTexture() {
    const c = makeCanvas(1024, 512);
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#D8DCE0";
    ctx.fillRect(0, 0, 1024, 512);

    const panels = [
      { x: 0, w: 256, title: "BK-GZDW 电池柜", kind: "battery" },
      { x: 256, w: 256, title: "BK-GZDW 直流操作屏", kind: "dc" },
      { x: 512, w: 256, title: "站用交流辅机柜 1#", kind: "ac" },
      { x: 768, w: 256, title: "站用交流辅机柜 2#", kind: "ac" }
    ];

    panels.forEach(function (p) {
      ctx.strokeStyle = "#64748B";
      ctx.lineWidth = 4;
      ctx.strokeRect(p.x + 3, 3, p.w - 6, 506);

      // 顶部标题条 (直流屏蓝色顶眉)
      ctx.fillStyle = p.kind === "dc" ? "#1D4ED8" : "#334155";
      ctx.fillRect(p.x + 6, 6, p.w - 12, 42);
      ctx.fillStyle = "#FFFFFF";
      ctx.font = "700 18px 'Noto Sans SC', sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(p.title, p.x + p.w / 2, 33);

      if (p.kind === "battery") {
        ctx.fillStyle = "#1E293B";
        ctx.fillRect(p.x + 28, 66, p.w - 56, 412);
        for (let r = 0; r < 5; r++) {
          const sy = 90 + r * 76;
          ctx.fillStyle = "#475569";
          ctx.fillRect(p.x + 36, sy + 46, p.w - 72, 8);
          for (let b = 0; b < 4; b++) {
            ctx.fillStyle = "#334155";
            ctx.fillRect(p.x + 42 + b * 44, sy + 6, 36, 40);
            ctx.fillStyle = "#60A5FA";
            ctx.fillRect(p.x + 48 + b * 44, sy + 12, 24, 6);
          }
        }
      } else if (p.kind === "dc") {
        // 4只红色数字 LED 表头 (255.0 / 100.0 / 121.0 / 220.4)
        const vals = ["255.0", "100.0", "121.0", "220.4"];
        vals.forEach(function (v, idx) {
          const mx = p.x + 18 + (idx % 2) * 114;
          const my = 68 + Math.floor(idx / 2) * 52;
          ctx.fillStyle = "#0F172A";
          ctx.fillRect(mx, my, 102, 40);
          ctx.fillStyle = "#EF4444";
          ctx.font = "700 20px 'IBM Plex Sans', sans-serif";
          ctx.fillText(v, mx + 51, my + 27);
        });
        // 双触摸监控 HMI
        ctx.fillStyle = "#0C4A6E";
        ctx.fillRect(p.x + 22, 184, 98, 72);
        ctx.fillRect(p.x + 136, 184, 98, 72);
        ctx.fillStyle = "#7DD3FC";
        ctx.font = "600 13px 'Noto Sans SC', sans-serif";
        ctx.fillText("绝缘监测", p.x + 71, 224);
        ctx.fillText("合母监控", p.x + 185, 224);
        // 3台整流模块
        for (let m = 0; m < 3; m++) {
          const ry = 282 + m * 64;
          ctx.fillStyle = "#334155";
          ctx.fillRect(p.x + 20, ry, p.w - 40, 50);
          ctx.fillStyle = "#22C55E";
          ctx.beginPath();
          ctx.arc(p.x + 42, ry + 25, 6, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = "#E2E8F0";
          ctx.font = "600 14px 'IBM Plex Sans', sans-serif";
          ctx.fillText("RECTIFIER #" + (m + 1), p.x + 140, ry + 30);
        }
      } else {
        // 玻璃门交流辅机柜
        ctx.fillStyle = "#263242";
        ctx.fillRect(p.x + 26, 68, p.w - 52, 404);
        ctx.strokeStyle = "#94A3B8";
        ctx.lineWidth = 3;
        ctx.strokeRect(p.x + 26, 68, p.w - 52, 404);
        for (let k = 0; k < 6; k++) {
          ctx.fillStyle = "#475569";
          ctx.fillRect(p.x + 42, 96 + k * 58, p.w - 84, 28);
          ctx.fillStyle = k % 2 === 0 ? "#22C55E" : "#EF4444";
          ctx.fillRect(p.x + 50, 104 + k * 58, 12, 12);
        }
      }
    });

    return createCanvasTexture(c);
  }

  function createReactorPairTexture(label, sublabel) {
    const c = makeCanvas(512, 512);
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#DCDEDB";
    ctx.fillRect(0, 0, 512, 512);

    // 顶部红色铭牌条
    ctx.fillStyle = "#E8EAE8";
    ctx.fillRect(0, 0, 512, 54);
    ctx.fillStyle = "#C92A2A";
    ctx.font = "700 22px 'Noto Sans SC', 'Microsoft YaHei', sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(label.slice(0, 22), 256, 35);

    // 中缝分隔两面柜体
    ctx.strokeStyle = "#64748B";
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(256, 54);
    ctx.lineTo(256, 512);
    ctx.stroke();

    // 两个方形冲孔通风栅格与红色 LED 温度显示
    [32, 288].forEach(function (bx, idx) {
      ctx.fillStyle = "#1E293B";
      ctx.fillRect(bx + 42, 74, 108, 38);
      ctx.fillStyle = "#EF4444";
      ctx.font = "700 20px 'IBM Plex Sans', sans-serif";
      ctx.fillText(idx === 0 ? "23.9 C" : "24.1 C", bx + 96, 100);

      ctx.fillStyle = "#475569";
      ctx.fillRect(bx, 138, 192, 280);
      ctx.fillStyle = "#1E293B";
      for (let gx = bx + 10; gx < bx + 184; gx += 12) {
        for (let gy = 148; gy < 410; gy += 12) {
          ctx.fillRect(gx, gy, 6, 6);
        }
      }
      ctx.fillStyle = "#334155";
      ctx.font = "700 16px 'Noto Sans SC', sans-serif";
      ctx.fillText(idx === 0 ? "电抗器室" : "涌流抑制室", bx + 96, 466);
    });

    if (sublabel) {
      ctx.fillStyle = "#475569";
      ctx.font = "600 13px 'Noto Sans SC', sans-serif";
      ctx.fillText(sublabel, 256, 496);
    }

    return createCanvasTexture(c);
  }

  function createPpeCabinetTexture() {
    const c = makeCanvas(512, 512);
    const ctx = c.getContext("2d");
    // 实景宝蓝色框架 + 浅灰柜体
    ctx.fillStyle = "#1D4ED8";
    ctx.fillRect(0, 0, 512, 512);

    ctx.fillStyle = "#FFFFFF";
    ctx.font = "700 26px 'Noto Sans SC', 'Microsoft YaHei', sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("高压绝缘安全工器具柜", 256, 38);

    // 左右双柜玻璃窗
    [24, 268].forEach(function (x, idx) {
      ctx.fillStyle = "#CBD5E1";
      ctx.fillRect(x, 60, 220, 424);
      ctx.fillStyle = "#E2E8F0";
      ctx.fillRect(x + 12, 74, 196, 396);
      ctx.strokeStyle = "#1E3A8A";
      ctx.lineWidth = 4;
      ctx.strokeRect(x + 12, 74, 196, 396);

      // 层板
      ctx.fillStyle = "#64748B";
      [184, 294, 388].forEach(function (sy) {
        ctx.fillRect(x + 14, sy, 192, 6);
      });

      if (idx === 0) {
        // 绝缘安全帽与 10kV 验电器示意
        ctx.fillStyle = "#EAB308";
        ctx.beginPath();
        ctx.arc(x + 68, 152, 24, Math.PI, 0);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(x + 144, 152, 24, Math.PI, 0);
        ctx.fill();
        // 绝缘手套
        ctx.fillStyle = "#DC2626";
        ctx.fillRect(x + 48, 228, 38, 50);
        ctx.fillRect(x + 122, 228, 38, 50);
        // 绝缘靴
        ctx.fillStyle = "#1E293B";
        ctx.fillRect(x + 44, 326, 36, 56);
        ctx.fillRect(x + 116, 326, 36, 56);
      } else {
        // 10kV 验电棒与临时接地线
        ctx.strokeStyle = "#DC2626";
        ctx.lineWidth = 8;
        ctx.beginPath();
        ctx.moveTo(x + 56, 98);
        ctx.lineTo(x + 56, 444);
        ctx.moveTo(x + 102, 98);
        ctx.lineTo(x + 102, 444);
        ctx.stroke();
        ctx.strokeStyle = "#D97706";
        ctx.lineWidth = 6;
        ctx.beginPath();
        ctx.arc(x + 158, 240, 26, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(x + 158, 345, 26, 0, Math.PI * 2);
        ctx.stroke();
      }
    });

    return createCanvasTexture(c);
  }

  function paintVfdHmiCanvas(canvas, unitLabel, derived, state) {
    const ctx = canvas.getContext("2d");
    const w = canvas.width;
    const h = canvas.height;
    const isVsi1 = unitLabel === "vsi1";
    const ramp = state ? state.vsiRamp[unitLabel] : null;
    const inLive = derived ? (isVsi1 ? derived.vsi1InputLive : derived.vsi2InputLive) : false;
    const runningMotor = derived
      ? isVsi1
        ? derived.motors.C01_1.mode === "vsi_run" || derived.motors.C01_1.mode === "vsi_ramp"
          ? "C01.1"
          : derived.motors.C01_2.mode === "vsi_run" || derived.motors.C01_2.mode === "vsi_ramp"
          ? "C01.2"
          : null
        : derived.motors.C01_3.mode === "vsi_run" || derived.motors.C01_3.mode === "vsi_ramp"
        ? "C01.3"
        : null
      : null;

    const freq = ramp ? ramp.freq : runningMotor ? 50.0 : 0.0;
    const temp = isVsi1 ? "23.4 C" : "24.0 C";
    const statusText = ramp
      ? "软起升频 " + runningMotor
      : runningMotor
      ? "变频拖动 " + runningMotor
      : inLive
      ? "输入带电待命"
      : "热备待命";

    ctx.fillStyle = "#0F1D2E";
    ctx.fillRect(0, 0, w, h);

    // 顶栏
    ctx.fillStyle = "#1EA84C";
    ctx.fillRect(0, 0, w, 44);
    ctx.fillStyle = "#FFFFFF";
    ctx.font = "700 20px 'IBM Plex Sans', 'Noto Sans SC', sans-serif";
    ctx.textAlign = "left";
    ctx.fillText((isVsi1 ? "1# " : "2# ") + "ATV 1200C-S", 14, 29);
    ctx.textAlign = "right";
    ctx.fillText(temp, w - 14, 29);

    // 频率数字主显示
    ctx.fillStyle = "#1E293B";
    ctx.fillRect(16, 60, w - 32, 92);
    ctx.fillStyle = freq > 0 ? "#38BDF8" : "#94A3B8";
    ctx.font = "700 44px 'IBM Plex Sans', sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(freq.toFixed(2) + " Hz", w / 2, 118);

    // 进度条
    ctx.fillStyle = "#334155";
    ctx.fillRect(16, 166, w - 32, 22);
    const barW = Math.round(((w - 32) * clamp(freq, 0, 50)) / 50);
    ctx.fillStyle = freq >= 49.5 ? "#22C55E" : "#0EA5E9";
    ctx.fillRect(16, 166, barW, 22);

    // 状态文字
    ctx.fillStyle = freq > 0 ? "#7DD3FC" : "#CBD5E1";
    ctx.font = "700 20px 'Noto Sans SC', sans-serif";
    ctx.fillText(statusText, w / 2, 224);
  }

  // ==================== 开关柜动态高分辨率面板绘制 (4大实景 10kV PIX 模板) ====================

  function drawPilotLamp(ctx, x, y, r, colorOn, isOn, label) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, r + 3, 0, Math.PI * 2);
    ctx.fillStyle = "#334155";
    ctx.fill();

    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = isOn ? colorOn : "#475569";
    ctx.fill();

    if (isOn) {
      ctx.beginPath();
      ctx.arc(x - r * 0.25, y - r * 0.25, r * 0.35, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(255,255,255,0.65)";
      ctx.fill();
    }

    if (label) {
      ctx.fillStyle = "#1E293B";
      ctx.font = "700 12px 'Noto Sans SC', sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(label, x, y + r + 15);
    }
    ctx.restore();
  }

  function drawCvdUnit(ctx, x, y, w, h, isLive) {
    ctx.save();
    ctx.fillStyle = "#26303B";
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = "#64748B";
    ctx.lineWidth = 2;
    ctx.strokeRect(x, y, w, h);

    ctx.fillStyle = "#CBD5E1";
    ctx.font = "700 11px 'IBM Plex Sans', sans-serif";
    ctx.textAlign = "left";
    ctx.fillText("CVD9-Q", x + 6, y + 14);

    // L1 L2 L3 三相带电霓虹灯
    const labels = ["L1", "L2", "L3"];
    for (let i = 0; i < 3; i++) {
      const lx = x + 22 + i * 32;
      const ly = y + h - 16;
      ctx.beginPath();
      ctx.arc(lx, ly, 7, 0, Math.PI * 2);
      ctx.fillStyle = isLive ? "#FF2E2E" : "#3F2629";
      ctx.fill();
      if (isLive) {
        ctx.strokeStyle = "#FCA5A5";
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      ctx.fillStyle = "#E2E8F0";
      ctx.font = "700 10px 'IBM Plex Sans', sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(labels[i], lx, ly - 10);
    }
    ctx.restore();
  }

  function drawRelayBox(ctx, x, y, w, h, modelText, telemetry, isMotor) {
    ctx.save();
    // 施耐德 PowerLogic P3F60 / P343 炭灰保护装置外壳
    ctx.fillStyle = "#2D333B";
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = "#111827";
    ctx.lineWidth = 3;
    ctx.strokeRect(x, y, w, h);

    // 绿色小标识条
    ctx.fillStyle = "#1EA84C";
    ctx.fillRect(x + 6, y + 6, 44, 5);
    ctx.fillStyle = "#CBD5E1";
    ctx.font = "700 12px 'IBM Plex Sans', sans-serif";
    ctx.textAlign = "right";
    const shortModel = String(modelText || (isMotor ? "P343" : "P3F60"))
      .split("+")[0]
      .trim();
    ctx.fillText(shortModel, x + w - 8, y + 16, Math.max(48, w - 64));

    // LCD 显示屏
    const lcdX = x + 10;
    const lcdY = y + 24;
    const lcdW = w - 20;
    const lcdH = Math.min(78, h - 56);
    ctx.fillStyle = "#0F2436";
    ctx.fillRect(lcdX, lcdY, lcdW, lcdH);
    ctx.strokeStyle = "#475569";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(lcdX, lcdY, lcdW, lcdH);

    const vStr = (telemetry.voltageKv || "0.0") + " " + (telemetry.unitV || "kV");
    const aStr = (telemetry.currentA || "0") + " A";
    const fStr = (telemetry.freqHz || "0.0") + " Hz";

    ctx.fillStyle = telemetry.tone === "live" ? "#FCA5A5" : telemetry.tone === "vsi" ? "#7DD3FC" : "#86EFAC";
    ctx.font = "700 16px 'IBM Plex Sans', sans-serif";
    ctx.textAlign = "left";
    ctx.fillText(vStr, lcdX + 7, lcdY + 21);
    ctx.textAlign = "right";
    ctx.fillText(aStr, lcdX + lcdW - 7, lcdY + 21);

    ctx.fillStyle = "#E2E8F0";
    ctx.font = "600 13px 'IBM Plex Sans', sans-serif";
    ctx.textAlign = "left";
    ctx.fillText(fStr, lcdX + 7, lcdY + 42);
    if (Number(telemetry.powerKw) > 0) {
      ctx.textAlign = "right";
      ctx.fillText(telemetry.powerKw + " kW", lcdX + lcdW - 7, lcdY + 42);
    }

    ctx.fillStyle = "#F8FAFC";
    ctx.font = "600 12px 'Noto Sans SC', sans-serif";
    ctx.textAlign = "left";
    ctx.fillText((telemetry.statusLine || "").slice(0, 11), lcdX + 7, lcdY + lcdH - 9);

    // 底部按键阵列
    const keyY = lcdY + lcdH + 8;
    for (let k = 0; k < 5; k++) {
      ctx.fillStyle = k === 0 ? "#22C55E" : k === 4 ? "#EF4444" : "#64748B";
      ctx.fillRect(x + 12 + k * ((w - 28) / 5), keyY, 16, 10);
    }
    ctx.restore();
  }

  function drawAnalogVoltmeter(ctx, x, y, size, kvValue, label) {
    ctx.save();
    ctx.fillStyle = "#1E293B";
    ctx.fillRect(x, y, size, size);
    ctx.fillStyle = "#F8FAFC";
    ctx.fillRect(x + 6, y + 6, size - 12, size - 12);

    const cx = x + 14;
    const cy = y + size - 14;
    const r = size - 32;
    ctx.strokeStyle = "#334155";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, cy, r, -Math.PI / 2, 0);
    ctx.stroke();

    const ratio = clamp(Number(kvValue) / 12.0, 0, 1);
    const angle = -Math.PI / 2 + ratio * (Math.PI / 2);
    ctx.strokeStyle = "#DC2626";
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(angle) * (r - 4), cy + Math.sin(angle) * (r - 4));
    ctx.stroke();

    ctx.fillStyle = "#0F1D2E";
    ctx.font = "700 12px 'IBM Plex Sans', sans-serif";
    ctx.textAlign = "right";
    ctx.fillText(label || "kV", x + size - 10, y + 22);
    ctx.fillText(String(kvValue || "0.0"), x + size - 10, y + size - 12);
    ctx.restore();
  }

  function drawMimicStrip(ctx, x, y, w, h, vis) {
    ctx.save();
    // 实景暗红色单线模拟图条
    ctx.strokeStyle = "#8C232C";
    ctx.lineWidth = 4;

    const cx = x + w / 2;
    ctx.beginPath();
    ctx.moveTo(x + 6, y + 20);
    ctx.lineTo(x + w - 6, y + 20);
    ctx.moveTo(cx, y + 20);
    ctx.lineTo(cx, y + h - 22);
    ctx.stroke();

    // 手车双向箭头符号
    const truckColor = vis.truck === "work" ? "#DC2626" : "#B45309";
    ctx.strokeStyle = truckColor;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(cx - 8, y + 54);
    ctx.lineTo(cx, y + 46);
    ctx.lineTo(cx + 8, y + 54);
    ctx.moveTo(cx - 8, y + h - 66);
    ctx.lineTo(cx, y + h - 58);
    ctx.lineTo(cx + 8, y + h - 66);
    ctx.stroke();

    // 中部红合绿分发光断路器方块
    const boxY = y + h / 2 - 22;
    ctx.fillStyle = "#1E293B";
    ctx.fillRect(cx - 14, boxY, 28, 44);
    if (vis.hasBreaker) {
      const closed = vis.breaker === "closed";
      ctx.fillStyle = closed ? "#EF4444" : "#22C55E";
      if (closed) {
        ctx.fillRect(cx - 4, boxY + 6, 8, 32);
      } else {
        ctx.fillRect(cx - 10, boxY + 18, 20, 8);
      }
    } else {
      ctx.fillStyle = vis.truck === "work" ? "#EF4444" : "#F59E0B";
      ctx.fillRect(cx - 4, boxY + 8, 8, 28);
    }

    // 底部接地刀状态灯
    if (vis.hasEarth) {
      const eClosed = vis.earth === "closed";
      ctx.beginPath();
      ctx.arc(cx, y + h - 22, 9, 0, Math.PI * 2);
      ctx.fillStyle = eClosed ? "#F59E0B" : "#16A34A";
      ctx.fill();
      ctx.strokeStyle = "#1E293B";
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    ctx.restore();
  }

  function paintPixUpperCanvas(canvas, vis) {
    const ctx = canvas.getContext("2d");
    const w = canvas.width;
    const h = canvas.height;

    // 浅暖灰金属漆底色 #DCDEDB
    ctx.fillStyle = "#DCDEDB";
    ctx.fillRect(0, 0, w, h);

    // ===== 顶眉：左侧浅灰配大号红字 + 右侧施耐德翡翠绿 PIX 标识 =====
    const hdrH = 66;
    ctx.fillStyle = "#E6E8E5";
    ctx.fillRect(0, 0, w * 0.64, hdrH);
    ctx.fillStyle = "#1EA84C";
    ctx.fillRect(w * 0.64, 0, w * 0.36, hdrH);

    // 左侧红色柜名
    ctx.fillStyle = "#C92A2A";
    ctx.font = "700 24px 'Noto Sans SC', 'Microsoft YaHei', sans-serif";
    ctx.textAlign = "left";
    const leftTitle =
      vis.siteCode && vis.siteCode !== vis.code
        ? "10kV " + vis.siteCode + " (" + vis.code + ")"
        : "10kV " + vis.code + " " + vis.shortName.replace(/^10kV\s*[I]{1,3}段\s*/, "");
    ctx.fillText(leftTitle.slice(0, 15), 14, 30);

    ctx.fillStyle = "#334155";
    ctx.font = "600 15px 'Noto Sans SC', sans-serif";
    ctx.fillText(vis.drawingCode + " · " + vis.shortName.slice(0, 13), 14, 54);

    // 右侧施耐德绿底白字 PIX Logo
    ctx.fillStyle = "#FFFFFF";
    ctx.font = "700 24px 'IBM Plex Sans', sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("PIX", w * 0.82, 30);
    ctx.font = "600 13px 'IBM Plex Sans', sans-serif";
    ctx.fillText("Schneider Electric", w * 0.82, 51);

    // 分隔线
    ctx.fillStyle = "#94A3B8";
    ctx.fillRect(0, hdrH, w, 3);

    // 右侧保留模拟图区域 (x = 428..500)
    drawMimicStrip(ctx, 430, hdrH + 14, 70, h - hdrH - 28, vis);

    const isClosed = vis.hasBreaker && vis.breaker === "closed";
    const isOpen = vis.hasBreaker && vis.breaker === "open";

    if (vis.panelTemplate === "pix_motor") {
      // ===== 电动机柜实景镜像布局 (G03, G11, G17, G20): 左侧灯/表/6压板/急停/旋钮，右侧大号 P343 =====
      drawPilotLamp(ctx, 42, 102, 10, "#EF4444", isClosed, "合闸");
      drawPilotLamp(ctx, 88, 102, 10, "#22C55E", isOpen, "分闸");
      drawPilotLamp(ctx, 134, 102, 10, "#F8FAFC", vis.busLive, "储能");

      // 左侧方表
      ctx.fillStyle = "#1E293B";
      ctx.fillRect(162, 82, 68, 52);
      ctx.fillStyle = "#38BDF8";
      ctx.font = "700 15px 'IBM Plex Sans', sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(vis.telemetry.currentA + "A", 196, 114);

      // 6只连接片压板
      for (let p = 0; p < 6; p++) {
        ctx.fillStyle = "#B45309";
        ctx.fillRect(22 + p * 33, 152, 22, 28);
        ctx.fillStyle = "#FDE68A";
        ctx.fillRect(29 + p * 33, 156, 8, 20);
      }

      // 红色蘑菇头急停按钮 + 3只旋钮
      ctx.fillStyle = "#FACC15";
      ctx.fillRect(24, 200, 44, 44);
      ctx.beginPath();
      ctx.arc(46, 222, 15, 0, Math.PI * 2);
      ctx.fillStyle = "#DC2626";
      ctx.fill();
      for (let sw = 0; sw < 3; sw++) {
        const sx = 98 + sw * 46;
        ctx.fillStyle = "#1E293B";
        ctx.fillRect(sx - 14, 208, 28, 28);
        ctx.strokeStyle = "#E2E8F0";
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(sx - 8, 222);
        ctx.lineTo(sx + 8, 222);
        ctx.stroke();
      }

      // 右侧大号 P343 差动保护装置
      drawRelayBox(ctx, 240, 82, 180, 174, "P343", vis.telemetry, true);

      // 底部 CVD9-Q + 调度开关号 + 绿色资产二维码
      drawCvdUnit(ctx, 22, 316, 114, 62, vis.cvdLive);
      if (vis.switchNumber) {
        ctx.fillStyle = "#FFFFFF";
        ctx.fillRect(156, 326, 98, 34);
        ctx.strokeStyle = "#DC2626";
        ctx.lineWidth = 2.5;
        ctx.strokeRect(156, 326, 98, 34);
        ctx.fillStyle = "#DC2626";
        ctx.font = "700 18px 'Noto Sans SC', sans-serif";
        ctx.textAlign = "center";
        ctx.fillText(vis.switchNumber, 205, 349);
      }
      ctx.fillStyle = "#16A34A";
      ctx.fillRect(280, 324, 44, 44);
      ctx.fillStyle = "#FFFFFF";
      ctx.font = "700 11px 'Noto Sans SC', sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("千里眼", 302, 350);
    } else if (vis.panelTemplate === "pix_pt") {
      // ===== PT 柜与 VSI 同期隔离柜 (G02, G09, G21, BH01, BH04): 两只指针式 kV 电压表 + 转换开关 =====
      drawAnalogVoltmeter(ctx, 34, 92, 118, vis.telemetry.voltageKv, "Uab kV");
      drawAnalogVoltmeter(ctx, 174, 92, 118, vis.telemetry.voltageKv, "Ubc kV");

      // 电压切换旋钮
      ctx.fillStyle = "#1E293B";
      ctx.fillRect(324, 128, 44, 44);
      ctx.strokeStyle = "#F8FAFC";
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(334, 150);
      ctx.lineTo(358, 150);
      ctx.stroke();
      ctx.fillStyle = "#334155";
      ctx.font = "700 13px 'Noto Sans SC', sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("电压切换", 346, 190);

      // 运行状态栏
      ctx.fillStyle = "#0F1D2E";
      ctx.fillRect(34, 232, 352, 48);
      ctx.fillStyle = vis.cvdLive ? "#FCA5A5" : "#94A3B8";
      ctx.font = "700 18px 'IBM Plex Sans', 'Noto Sans SC', sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(vis.telemetry.voltageKv + " kV  |  " + vis.telemetry.statusLine, 210, 263);

      drawCvdUnit(ctx, 34, 314, 114, 62, vis.cvdLive);
    } else if (vis.panelTemplate === "pix_iso" || vis.panelTemplate === "pix_vsi_out") {
      // ===== 母联隔离柜 (G07, G15) 与 VSI 出线切换柜 (BH02, BH03, BH05, BH06) =====
      if (vis.panelTemplate === "pix_vsi_out") {
        drawPilotLamp(ctx, 64, 114, 12, "#EF4444", isClosed, "合闸");
        drawPilotLamp(ctx, 126, 114, 12, "#22C55E", isOpen, "分闸");
        drawPilotLamp(ctx, 188, 114, 12, "#F8FAFC", vis.busLive, "电源");

        // 旋钮与开关牌
        ctx.fillStyle = "#1E293B";
        ctx.fillRect(250, 96, 40, 40);
        ctx.fillRect(310, 96, 40, 40);
        if (vis.switchNumber) {
          ctx.fillStyle = "#FFFFFF";
          ctx.fillRect(248, 154, 104, 34);
          ctx.strokeStyle = "#DC2626";
          ctx.lineWidth = 2.5;
          ctx.strokeRect(248, 154, 104, 34);
          ctx.fillStyle = "#DC2626";
          ctx.font = "700 18px 'Noto Sans SC', sans-serif";
          ctx.textAlign = "center";
          ctx.fillText(vis.switchNumber, 300, 177);
        }
      } else {
        ctx.fillStyle = "#334155";
        ctx.font = "700 22px 'Noto Sans SC', sans-serif";
        ctx.textAlign = "center";
        ctx.fillText("母联隔离手车柜", 215, 134);
      }

      // 实时遥测状态框
      ctx.fillStyle = "#0F1D2E";
      ctx.fillRect(34, 214, 356, 56);
      ctx.fillStyle = vis.telemetry.tone === "vsi" ? "#38BDF8" : vis.telemetry.tone === "live" ? "#FCA5A5" : "#86EFAC";
      ctx.font = "700 18px 'IBM Plex Sans', 'Noto Sans SC', sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(
        vis.telemetry.voltageKv + " kV  " + vis.telemetry.freqHz + " Hz  |  " + vis.telemetry.statusLine,
        212,
        249
      );

      drawCvdUnit(ctx, 34, 314, 114, 62, vis.cvdLive);
    } else {
      // ===== 标准进线/馈线/母联/变频进线柜 (P3F60 左侧 + 3灯 + PM5560 + 旋钮 + 压板 + CVD9-Q) =====
      drawRelayBox(ctx, 20, 82, 184, 168, vis.relayModel || "P3F60", vis.telemetry, false);

      // 3只指示灯 + PM5560 数字电表
      drawPilotLamp(ctx, 236, 102, 10, "#EF4444", isClosed, "合");
      drawPilotLamp(ctx, 274, 102, 10, "#22C55E", isOpen, "分");
      drawPilotLamp(ctx, 312, 102, 10, "#F8FAFC", vis.busLive, "储能");

      ctx.fillStyle = "#1E293B";
      ctx.fillRect(340, 82, 76, 58);
      ctx.fillStyle = "#38BDF8";
      ctx.font = "700 14px 'IBM Plex Sans', sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(vis.telemetry.voltageKv + "kV", 378, 106);
      ctx.fillStyle = "#FDE047";
      ctx.fillText(vis.telemetry.currentA + "A", 378, 128);

      // 旋钮 + 红色调度开关牌
      ctx.fillStyle = "#1E293B";
      ctx.fillRect(224, 154, 34, 34);
      ctx.fillRect(270, 154, 34, 34);
      if (vis.switchNumber) {
        ctx.fillStyle = "#FFFFFF";
        ctx.fillRect(318, 154, 98, 34);
        ctx.strokeStyle = "#DC2626";
        ctx.lineWidth = 2.5;
        ctx.strokeRect(318, 154, 98, 34);
        ctx.fillStyle = "#DC2626";
        ctx.font = "700 18px 'Noto Sans SC', sans-serif";
        ctx.textAlign = "center";
        ctx.fillText(vis.switchNumber, 367, 177);
      }

      // G10 专属三组铜连接片，最右侧明示 BZTLINK 压板！
      if (vis.hasBztPlate) {
        const bztOn = Boolean(vis.bztLink);
        ctx.fillStyle = "#F8FAFC";
        ctx.fillRect(218, 202, 200, 68);
        ctx.strokeStyle = bztOn ? "#16A34A" : "#D97706";
        ctx.lineWidth = 2.5;
        ctx.strokeRect(218, 202, 200, 68);

        const pLabels = ["LP1", "LP2", "BZTLINK"];
        for (let k = 0; k < 3; k++) {
          const px = 232 + k * 60;
          ctx.fillStyle = "#334155";
          ctx.fillRect(px, 210, 44, 32);
          ctx.fillStyle = k === 2 ? (bztOn ? "#22C55E" : "#F59E0B") : "#D97706";
          if (k === 2 && !bztOn) {
            ctx.fillRect(px + 6, 222, 32, 8); // 横向退出态
          } else {
            ctx.fillRect(px + 18, 212, 8, 28); // 竖向投用态
          }
          ctx.fillStyle = k === 2 ? "#0F1D2E" : "#475569";
          ctx.font = "700 11px 'IBM Plex Sans', sans-serif";
          ctx.textAlign = "center";
          ctx.fillText(pLabels[k], px + 22, 258);
        }
        ctx.fillStyle = bztOn ? "#15803D" : "#B45309";
        ctx.font = "700 12px 'Noto Sans SC', sans-serif";
        ctx.textAlign = "right";
        ctx.fillText(bztOn ? "备自投压板: 投用" : "备自投压板: 退出", 412, 286);
      } else if (vis.specialSticker) {
        // G04 / G12 实景黄底黑字警示贴条
        ctx.fillStyle = "#FACC15";
        ctx.fillRect(216, 204, 204, 42);
        ctx.strokeStyle = "#111827";
        ctx.lineWidth = 2;
        ctx.strokeRect(216, 204, 204, 42);
        ctx.fillStyle = "#111827";
        ctx.font = "700 12px 'Noto Sans SC', sans-serif";
        ctx.textAlign = "center";
        ctx.fillText("合闸前确认AH04、AH12", 318, 221);
        ctx.fillText("接地刀在分位", 318, 238);
      }

      // 底部 CVD9-Q (进线柜 G01/G08/G22 实景上下双叠两台 CVD9-Q!)
      if (vis.dualCvd) {
        drawCvdUnit(ctx, 20, 260, 114, 54, vis.cvdLive);
        drawCvdUnit(ctx, 20, 322, 114, 54, vis.cvdLive);
      } else {
        drawCvdUnit(ctx, 20, 314, 114, 62, vis.cvdLive);
      }

      // 绿色资产管理二维码贴纸
      ctx.fillStyle = "#16A34A";
      ctx.fillRect(150, 326, 44, 44);
      ctx.fillStyle = "#FFFFFF";
      ctx.font = "700 11px 'Noto Sans SC', sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("千里眼", 172, 352);
    }

    // 底部边框线
    ctx.strokeStyle = "#64748B";
    ctx.lineWidth = 4;
    ctx.strokeRect(2, 2, w - 4, h - 4);
  }

  function paintPixMiddleTopCanvas(canvas, vis) {
    const ctx = canvas.getContext("2d");
    const w = canvas.width;
    const h = canvas.height;

    // 浅灰外门边 + 标志性双色调深灰内嵌饰框 (#545960 外框, #73787E 内面板)
    ctx.fillStyle = "#DCDEDB";
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = "#545960";
    ctx.fillRect(22, 12, w - 44, h - 12);
    ctx.fillStyle = "#73787E";
    ctx.fillRect(34, 24, w - 68, h - 24);

    // 左上角实景磁性状态挂牌: 绿「运行」 / 黄「备用」 / 蓝「维修」
    const mp = vis.magneticPlacard || { text: "备用", color: "yellow" };
    const mpBg =
      mp.color === "green" ? "#16A34A" : mp.color === "blue" ? "#2563EB" : "#EAB308";
    const mpFg = mp.color === "yellow" ? "#111827" : "#FFFFFF";
    ctx.fillStyle = mpBg;
    ctx.fillRect(46, 36, 94, 44);
    ctx.strokeStyle = "#F8FAFC";
    ctx.lineWidth = 2.5;
    ctx.strokeRect(46, 36, 94, 44);
    ctx.fillStyle = mpFg;
    ctx.font = "700 24px 'Noto Sans SC', 'Microsoft YaHei', sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(mp.text, 93, 66);

    // 中间白底铭牌
    ctx.fillStyle = "#F8FAFC";
    ctx.fillRect(156, 36, 200, 62);
    ctx.strokeStyle = "#334155";
    ctx.lineWidth = 2;
    ctx.strokeRect(156, 36, 200, 62);
    ctx.fillStyle = "#0F1D2E";
    ctx.font = "700 22px 'IBM Plex Sans', 'Noto Sans SC', sans-serif";
    ctx.fillText(vis.headerText, 256, 63);
    ctx.fillStyle = "#475569";
    ctx.font = "600 14px 'Noto Sans SC', sans-serif";
    ctx.fillText(vis.shortName.slice(0, 12), 256, 86);

    // 右上角：正常为黄色 WARNING 标贴；G20/BH06 LOTO 退运态为红圈斜杠「禁止合闸」挂牌！
    if (vis.lotoPadlocked) {
      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect(370, 32, 96, 84);
      ctx.strokeStyle = "#DC2626";
      ctx.lineWidth = 3;
      ctx.strokeRect(370, 32, 96, 84);

      ctx.beginPath();
      ctx.arc(418, 60, 18, 0, Math.PI * 2);
      ctx.strokeStyle = "#DC2626";
      ctx.lineWidth = 5;
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(405, 47);
      ctx.lineTo(431, 73);
      ctx.stroke();

      ctx.fillStyle = "#DC2626";
      ctx.font = "700 16px 'Noto Sans SC', sans-serif";
      ctx.fillText("禁止合闸", 418, 100);
    } else {
      ctx.fillStyle = "#FACC15";
      ctx.fillRect(374, 38, 90, 56);
      ctx.strokeStyle = "#111827";
      ctx.lineWidth = 2;
      ctx.strokeRect(374, 38, 90, 56);
      ctx.fillStyle = "#111827";
      ctx.font = "700 13px 'IBM Plex Sans', sans-serif";
      ctx.fillText("WARNING", 419, 58);
      ctx.font = "700 13px 'Noto Sans SC', sans-serif";
      ctx.fillText("带电高压", 419, 80);
    }

    // 观察窗上方实时位置文字条
    ctx.fillStyle = "#1E293B";
    ctx.fillRect(96, 128, 320, 36);
    ctx.fillStyle =
      vis.breaker === "closed" ? "#FCA5A5" : vis.truck === "test" ? "#FCD34D" : "#86EFAC";
    ctx.font = "700 18px 'Noto Sans SC', sans-serif";
    ctx.fillText(vis.stateBadgeText, 256, 152);
  }

  function paintPixMiddleBottomCanvas(canvas, vis) {
    const ctx = canvas.getContext("2d");
    const w = canvas.width;
    const h = canvas.height;

    ctx.fillStyle = "#DCDEDB";
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = "#545960";
    ctx.fillRect(22, 0, w - 44, h - 12);
    ctx.fillStyle = "#73787E";
    ctx.fillRect(34, 0, w - 68, h - 22);

    // 摇把插孔与黑色滑盖 + 上下推进箭头
    ctx.fillStyle = "#1E293B";
    ctx.fillRect(222, 26, 68, 56);
    ctx.strokeStyle = "#CBD5E1";
    ctx.lineWidth = 2;
    ctx.strokeRect(222, 26, 68, 56);
    ctx.beginPath();
    ctx.arc(256, 54, 15, 0, Math.PI * 2);
    ctx.fillStyle = "#0F172A";
    ctx.fill();

    ctx.fillStyle = "#F8FAFC";
    ctx.font = "700 14px 'Noto Sans SC', sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("摇入工作位 ↑", 142, 50);
    ctx.fillText("摇出试验位 ↓", 142, 74);

    // 2选1措施锁铭牌区 (G04 / G12)
    if (vis.hasTwoOfOneLock) {
      const unlocked = vis.keyPresent;
      ctx.fillStyle = unlocked ? "#DCFCE7" : "#FEF3C7";
      ctx.fillRect(310, 22, 156, 74);
      ctx.strokeStyle = unlocked ? "#16A34A" : "#D97706";
      ctx.lineWidth = 3;
      ctx.strokeRect(310, 22, 156, 74);
      ctx.fillStyle = unlocked ? "#14532D" : "#92400E";
      ctx.font = "700 15px 'Noto Sans SC', sans-serif";
      ctx.fillText("2选1 措施锁", 388, 46);
      ctx.font = "700 13px 'Noto Sans SC', sans-serif";
      ctx.fillText(unlocked ? "钥匙在位 · 已解锁" : "程序闭锁 · 需插匙", 388, 72);
    } else if (vis.lockTagText) {
      ctx.fillStyle = "#FEE2E2";
      ctx.fillRect(306, 24, 160, 62);
      ctx.strokeStyle = "#DC2626";
      ctx.lineWidth = 2.5;
      ctx.strokeRect(306, 24, 160, 62);
      ctx.fillStyle = "#991B1B";
      ctx.font = "700 13px 'Noto Sans SC', sans-serif";
      ctx.fillText(vis.lockTagText.slice(0, 12), 386, 60);
    }
  }

  function paintPixLowerCanvas(canvas, vis) {
    const ctx = canvas.getContext("2d");
    const w = canvas.width;
    const h = canvas.height;

    ctx.fillStyle = "#DCDEDB";
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = "#94A3B8";
    ctx.lineWidth = 4;
    ctx.strokeRect(4, 4, w - 8, h - 8);

    // 水平电缆室观察窗 (内部红白相间防触电警示挡板)
    ctx.fillStyle = "#1E293B";
    ctx.fillRect(46, 30, 310, 68);
    ctx.save();
    ctx.beginPath();
    ctx.rect(54, 38, 294, 52);
    ctx.clip();
    ctx.fillStyle = "#2A323D";
    ctx.fillRect(54, 38, 294, 52);
    ctx.fillStyle = "#DC2626";
    ctx.fillRect(54, 62, 294, 14);
    ctx.fillStyle = "#F8FAFC";
    for (let sx = 64; sx < 350; sx += 28) {
      ctx.fillRect(sx, 62, 14, 14);
    }
    ctx.restore();

    // 红边回路信息卡片
    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(46, 120, 260, 82);
    ctx.strokeStyle = "#DC2626";
    ctx.lineWidth = 2.5;
    ctx.strokeRect(46, 120, 260, 82);
    ctx.fillStyle = "#0F1D2E";
    ctx.font = "700 18px 'Noto Sans SC', sans-serif";
    ctx.textAlign = "left";
    ctx.fillText(vis.headerText, 60, 148);
    ctx.fillStyle = "#475569";
    ctx.font = "600 14px 'Noto Sans SC', sans-serif";
    ctx.fillText(vis.switchModel.slice(0, 24), 60, 174);
    ctx.fillText("馈线: " + vis.shortName.slice(0, 14), 60, 194);

    // 接地刀操作轴位 (仅 hasEarth === true 柜型绘制)
    if (vis.hasEarth) {
      const eClosed = vis.earth === "closed";
      ctx.fillStyle = eClosed ? "#FEF3C7" : "#E2E8F0";
      ctx.fillRect(344, 114, 134, 96);
      ctx.strokeStyle = eClosed ? "#D97706" : "#475569";
      ctx.lineWidth = 3;
      ctx.strokeRect(344, 114, 134, 96);
      ctx.fillStyle = eClosed ? "#B45309" : "#1E293B";
      ctx.font = "700 15px 'Noto Sans SC', sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("接地刀 ESW", 411, 140);
      ctx.fillStyle = eClosed ? "#DC2626" : "#15803D";
      ctx.font = "700 18px 'Noto Sans SC', sans-serif";
      ctx.fillText(eClosed ? "合位 (接地)" : "分位", 411, 192);
    } else if (vis.hasGroundWire && vis.groundWire) {
      ctx.fillStyle = "#FEF3C7";
      ctx.fillRect(334, 114, 146, 88);
      ctx.strokeStyle = "#D97706";
      ctx.lineWidth = 3;
      ctx.strokeRect(334, 114, 146, 88);
      ctx.fillStyle = "#92400E";
      ctx.font = "700 16px 'Noto Sans SC', sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("已挂临时接地线", 407, 164);
    }
  }

  // ==================== 三维场景核心控制器 ====================

  const sceneApp = {
    initialized: false,
    webglFailed: false,
    running: false,
    rafId: null,
    lastTimeMs: 0,
    resizeObserver: null,

    renderer: null,
    scene: null,
    camera: null,
    raycaster: null,

    roomConfig: null,
    placements: [],
    cabinetRecords: {},
    interactableMeshes: [],
    hotspotMeshes: [],
    hotspotRecords: {},
    walkableMeshes: [],
    vfdHmiUpdaters: [],
    busBridgeIndicators: {},

    targetBeacon: null,
    selectionRing: null,
    hoverRing: null,
    walkDestMarker: null,
    floorHoverMarker: null,

    snapshot: null,
    lastViewMode: "2d",
    aimedCabId: null,
    aimedHotspot: null,
    centerAimedHotspot: null,
    hoveredHotspotKey: null,
    toastTimer: null,
    expanded: false,

    // 第一视角状态与丝滑阻尼视角/惯性速度
    playerPos: { x: 0, y: 1.65, z: 12.6 },
    yawRad: 0,
    pitchRad: -0.02,
    targetYawRad: 0,
    targetPitchRad: -0.02,
    velX: 0,
    velZ: 0,
    yawVel: 0,
    wheelImpulse: 0,
    walkBobPhase: 0,
    walkTarget: null,
    keysDown: {},

    // 左下角虚拟摇杆比例控制状态 (独立 pointerId / touchId，与右侧视角拖拽完全隔离)
    joystick: {
      mode: null,
      id: null,
      cx: 0,
      cy: 0,
      maxR: 33,
      nx: 0,
      ny: 0
    },

    // 鼠标/触控拖拽环视与 Pointer Lock 自由视角状态
    pointerLocked: false,
    lookMode: null,
    lookPointerId: null,
    lookPointerType: "mouse",
    lookTouchId: null,
    dragging: false,
    dragButton: -1,
    dragStartX: 0,
    dragStartY: 0,
    dragLastX: 0,
    dragLastY: 0,
    dragMovedDist: 0,
    pointerNdc: { x: 0, y: 0 },
    pointerInsideCanvas: false,

    // 平滑复位/定位插值动画
    glide: null
  };

  function getDom() {
    return {
      view2dRadio: document.getElementById("view-mode-2d"),
      view3dRadio: document.getElementById("view-mode-3d"),
      toolbar2d: document.getElementById("toolbar-2d"),
      toolbar3d: document.getElementById("toolbar-3d"),
      diagramViewport: document.getElementById("diagram-viewport"),
      roomStage: document.getElementById("room-3d-stage"),
      canvasHost: document.getElementById("room-3d-canvas-host"),
      hudLayer: document.getElementById("room-hud-layer"),
      fallback: document.getElementById("room-3d-fallback"),
      fallbackMsg: document.getElementById("room-3d-fallback-msg"),
      fallbackBtn: document.getElementById("room-fallback-2d-btn"),
      fullscreenBtn: document.getElementById("room-fullscreen-btn"),
      exitFsBtn: document.getElementById("room-exit-fs-btn"),
      pointerLockBtn: document.getElementById("room-pointer-lock-btn"),
      resetViewBtn: document.getElementById("room-reset-view-btn"),
      crosshair: document.getElementById("room-crosshair"),
      aimPrompt: document.getElementById("room-aim-prompt"),
      handSlot: document.getElementById("room-hand-slot"),
      handTitle: document.getElementById("room-hand-title"),
      toast: document.getElementById("room-toast"),
      joystickZone: document.getElementById("room-joystick-zone"),
      joystickBase: document.getElementById("room-joystick-base"),
      joystickKnob: document.getElementById("room-joystick-knob"),
      mobileActBtn: document.getElementById("room-mobile-act-btn")
    };
  }

  // ==================== 建筑空间与实景陈设搭建 ====================

  function buildHallArchitecture(scene, cfg) {
    const wallTex = createWallDadoTexture();
    const floorTex = createEpoxyFloorTexture();
    const yellowMat = new THREE.MeshBasicMaterial({ color: 0xeab308 });
    const ceilingMat = new THREE.MeshStandardMaterial({
      color: 0xe6eaef,
      roughness: 0.9,
      metalness: 0.05
    });

    const b = cfg.bounds || { minX: -4.55, maxX: 3.8, minZ: -16.1, maxZ: 15.7 };
    const hallW = b.maxX - b.minX;
    const hallD = b.maxZ - b.minZ;
    const hallCx = (b.minX + b.maxX) / 2;
    const hallCz = (b.minZ + b.maxZ) / 2;

    // 1. 封闭矩形 10kV 配电大厅深灰工业环氧地坪 (#5A5F65)
    const floorMatMain = new THREE.MeshStandardMaterial({
      map: floorTex,
      roughness: 0.34,
      metalness: 0.12
    });
    const mainFloor = new THREE.Mesh(new THREE.PlaneGeometry(hallW, hallD), floorMatMain);
    mainFloor.rotation.x = -Math.PI / 2;
    mainFloor.position.set(hallCx, 0, hallCz);
    mainFloor.userData.walkable = true;
    scene.add(mainFloor);
    sceneApp.walkableMeshes.push(mainFloor);

    // 2. 地面明黄色直线巡检通道边线 (#EAB308)
    function addFloorLine(x, z, w, d) {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), yellowMat);
      m.rotation.x = -Math.PI / 2;
      m.position.set(x, 0.004, z);
      scene.add(m);
    }
    const lineLenMain = Math.max(4, hallD - 2.6);
    addFloorLine(-0.42, hallCz, 0.07, lineLenMain);
    addFloorLine(0.32, hallCz, 0.07, lineLenMain);
    // 左排背侧巡检通道黄线
    addFloorLine(-3.75, hallCz + 0.3, 0.07, Math.max(4, hallD - 4.4));

    // 3. 封闭矩形四周围护墙体 (跳过 invisibleCollider)
    (cfg.walls || []).forEach(function (w) {
      if (w.invisibleCollider) return;
      const span = Math.max(w.width, w.depth);
      const wt = wallTex.clone();
      wt.needsUpdate = true;
      wt.repeat.set(Math.max(1, Math.round(span / 3.2)), 1);
      const mat = new THREE.MeshStandardMaterial({
        map: wt,
        roughness: 0.85,
        metalness: 0.04
      });
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w.width, w.height, w.depth), mat);
      mesh.position.set(w.x, w.height / 2, w.z);
      scene.add(mesh);
    });

    // 4. 矩形工业顶棚、混凝土顶梁、冷白条形 LED 灯带、镀锌架空桥架与黄色消防管道
    const mainCeil = new THREE.Mesh(new THREE.PlaneGeometry(hallW, hallD), ceilingMat);
    mainCeil.rotation.x = Math.PI / 2;
    mainCeil.position.set(hallCx, cfg.height, hallCz);
    scene.add(mainCeil);

    const beamMat = new THREE.MeshStandardMaterial({ color: 0xdbe0e6, roughness: 0.85 });
    for (let bz = b.minZ + 2.1; bz <= b.maxZ - 1.7; bz += 4.0) {
      const beam = new THREE.Mesh(new THREE.BoxGeometry(hallW - 0.1, 0.32, 0.28), beamMat);
      beam.position.set(hallCx, cfg.height - 0.16, bz);
      scene.add(beam);
    }

    // 中央直线型冷白条形 LED 灯具 (贯穿整个矩形 10kV 大厅)
    const fixtureMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.5 });
    const tubeMat = new THREE.MeshBasicMaterial({ color: 0xf8fcff });
    for (let lz = b.minZ + 1.9; lz <= b.maxZ - 2.0; lz += 3.5) {
      const housing = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.08, 1.45), fixtureMat);
      housing.position.set(0.0, cfg.height - 0.36, lz);
      scene.add(housing);
      const tube = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.04, 1.38), tubeMat);
      tube.position.set(0.0, cfg.height - 0.41, lz);
      scene.add(tube);
    }

    // 镀锌钢架空电缆桥架 (两列 10kV 柜体上方直线贯穿)
    const trayMat = new THREE.MeshStandardMaterial({
      color: 0x9aa4b0,
      roughness: 0.45,
      metalness: 0.65
    });
    const leftTray = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.12, 27.6), trayMat);
    leftTray.position.set(-2.2, 3.62, -0.4);
    scene.add(leftTray);

    const rightTray = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.12, 24.4), trayMat);
    rightTray.position.set(2.2, 3.62, 1.1);
    scene.add(rightTray);

    // 跨走廊架空桥架横梁
    [9.0, 1.2, -7.8].forEach(function (tz) {
      const cross = new THREE.Mesh(new THREE.BoxGeometry(4.6, 0.1, 0.4), trayMat);
      cross.position.set(0.0, 3.68, tz);
      scene.add(cross);
    });

    // 顶棚黄色气体灭火消防管道 (沿西墙内侧直线敷设)
    const pipeMat = new THREE.MeshStandardMaterial({
      color: 0xeab308,
      roughness: 0.4,
      metalness: 0.3
    });
    const pipeGeom = new THREE.CylinderGeometry(0.045, 0.045, hallD - 1.2, 10);
    pipeGeom.rotateX(Math.PI / 2);
    const mainPipe = new THREE.Mesh(pipeGeom, pipeMat);
    mainPipe.position.set(b.minX + 0.32, 4.15, hallCz);
    scene.add(mainPipe);

    // 悬挂绿色安全出口灯牌 (远端封闭北墙挂图上方 + 西墙入口大门上方)
    const exitTex = createExitSignTexture("安全出口");
    const exitMat = new THREE.MeshBasicMaterial({ map: exitTex });
    const exitSign1 = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.22, 0.05), exitMat);
    exitSign1.position.set(-0.35, 3.55, b.minZ + 0.06);
    scene.add(exitSign1);

    const exitSign2 = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.22, 0.58), exitMat);
    exitSign2.position.set(b.minX + 0.06, 3.55, 13.7);
    scene.add(exitSign2);

    // 5. 砖红色绝缘胶垫 (8块精准匹配 10kV 段间断开)
    (cfg.mats || []).forEach(function (m) {
      const matTex = createInsulatingMatTexture(
        m.tapeStyle || "red_white",
        m.width,
        m.depth
      );
      const matMesh = new THREE.Mesh(
        new THREE.BoxGeometry(m.width, 0.012, m.depth),
        new THREE.MeshStandardMaterial({
          map: matTex,
          roughness: 0.78,
          metalness: 0.04
        })
      );
      matMesh.position.set(m.x, 0.006, m.z);
      matMesh.rotation.y = m.rotationY || 0;
      matMesh.userData.walkable = true;
      scene.add(matMesh);
      sceneApp.walkableMeshes.push(matMesh);
    });
  }

  function buildRoomProps(scene, cfg) {
    const hazardYB = createHazardStripeTexture("#EAB308", "#1E242B", 1, 4);
    const hazardRW = createHazardStripeTexture("#DC2626", "#F8FAFC", 4, 1);
    const vfdLouverTex = createVfdLouverTexture();
    const sldBoardTex = createSldWallboardTexture();
    const dcBankTex = createDcAuxBankTexture();
    const ppeTex = createPpeCabinetTexture();

    (cfg.props || []).forEach(function (p) {
      const g = new THREE.Group();
      g.position.set(p.x, p.y || 0, p.z);
      g.rotation.y = p.rotationY || 0;

      const w = p.width;
      const h = p.height;
      const d = p.depth;

      if (p.kind === "bus_bridge") {
        // 架空封闭母线桥 (灰色钢壳 + 加强筋 + 底部带电指示条)
        const body = new THREE.Mesh(
          new THREE.BoxGeometry(w, h, d),
          new THREE.MeshStandardMaterial({ color: 0xc5cbd2, roughness: 0.52, metalness: 0.35 })
        );
        body.position.y = h / 2;
        g.add(body);

        const stripe = new THREE.Mesh(
          new THREE.BoxGeometry(w + 0.02, 0.06, d - 0.12),
          new THREE.MeshStandardMaterial({ color: 0x334155, emissive: 0x000000 })
        );
        stripe.position.set(0, 0.05, 0);
        g.add(stripe);
        if (p.linkedCabId) {
          sceneApp.busBridgeIndicators[p.linkedCabId] = stripe;
        }
      } else if (p.kind === "vfd_atv1200") {
        // 施耐德 ATV 1200C-S 三柜宽中压变频器本体 + 动态实时 HMI 屏
        const bodyMat = new THREE.MeshStandardMaterial({
          color: 0xdcdedb,
          roughness: 0.48,
          metalness: 0.22
        });
        const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), bodyMat);
        body.position.y = h / 2;
        g.add(body);

        // 顶部标志性翡翠绿施耐德横条
        const greenRail = new THREE.Mesh(
          new THREE.BoxGeometry(w + 0.01, 0.12, 0.04),
          new THREE.MeshStandardMaterial({ color: 0x1ea84c, roughness: 0.4 })
        );
        greenRail.position.set(0, h - 0.08, d / 2 + 0.01);
        g.add(greenRail);

        // 3个柜门 x 4片白色菱形网孔滤网面板
        const louverMat = new THREE.MeshStandardMaterial({
          map: vfdLouverTex,
          roughness: 0.55,
          metalness: 0.15
        });
        const bayW = w / 3;
        for (let b = 0; b < 3; b++) {
          const bx = -w / 2 + bayW * (b + 0.5);
          // 柜门竖缝
          const seam = new THREE.Mesh(
            new THREE.BoxGeometry(0.015, h - 0.16, 0.02),
            new THREE.MeshBasicMaterial({ color: 0x64748b })
          );
          seam.position.set(bx - bayW / 2, h / 2, d / 2 + 0.006);
          g.add(seam);

          // 每扇门 4 块滤网窗 (靠近电抗器侧门上部保留 HMI 触摸屏位置)
          for (let row = 0; row < 4; row++) {
            if (b === 2 && row === 0) continue;
            const tile = new THREE.Mesh(
              new THREE.PlaneGeometry(bayW - 0.22, 0.42),
              louverMat
            );
            tile.position.set(bx, h - 0.48 - row * 0.52, d / 2 + 0.014);
            g.add(tile);
          }
        }

        // 右门 HMI 实时频率触摸屏 + 急停按钮
        const hmiCanvas = makeCanvas(320, 256);
        paintVfdHmiCanvas(hmiCanvas, p.vsiUnit || "vsi1", null, null);
        const hmiTex = createCanvasTexture(hmiCanvas);
        const hmiMesh = new THREE.Mesh(
          new THREE.PlaneGeometry(0.76, 0.58),
          new THREE.MeshBasicMaterial({ map: hmiTex })
        );
        hmiMesh.position.set(w / 2 - bayW * 0.5, h - 0.52, d / 2 + 0.018);
        g.add(hmiMesh);

        sceneApp.vfdHmiUpdaters.push({
          unit: p.vsiUnit || "vsi1",
          canvas: hmiCanvas,
          texture: hmiTex,
          lastSig: ""
        });
      } else if (p.kind === "vfd_reactor_pair") {
        const body = new THREE.Mesh(
          new THREE.BoxGeometry(w, h, d),
          new THREE.MeshStandardMaterial({ color: 0xdcdedb, roughness: 0.5, metalness: 0.2 })
        );
        body.position.y = h / 2;
        g.add(body);

        const front = new THREE.Mesh(
          new THREE.PlaneGeometry(w - 0.02, h - 0.04),
          new THREE.MeshStandardMaterial({
            map: createReactorPairTexture(p.label, p.sublabel),
            roughness: 0.45
          })
        );
        front.position.set(0, h / 2, d / 2 + 0.01);
        g.add(front);
      } else if (p.kind === "handcart_trolley_bay") {
        // 红白警示泊位底框
        const pad = new THREE.Mesh(
          new THREE.PlaneGeometry(w + 0.25, d + 0.25),
          new THREE.MeshBasicMaterial({ map: hazardRW })
        );
        pad.rotation.x = -Math.PI / 2;
        pad.position.y = 0.008;
        g.add(pad);

        // 3台钢制 HVX 手车转运小车
        const frameMat = new THREE.MeshStandardMaterial({
          color: 0x475569,
          roughness: 0.45,
          metalness: 0.6
        });
        for (let i = -1; i <= 1; i++) {
          const trolley = new THREE.Group();
          trolley.position.set(i * 0.56, 0, -0.05);
          const deck = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.06, 0.72), frameMat);
          deck.position.y = 0.62;
          trolley.add(deck);
          const handle = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.44, 0.05), frameMat);
          handle.position.set(0, 0.86, 0.34);
          trolley.add(handle);
          [
            [-0.19, -0.3],
            [0.19, -0.3],
            [-0.19, 0.3],
            [0.19, 0.3]
          ].forEach(function (legPos) {
            const leg = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.62, 0.05), frameMat);
            leg.position.set(legPos[0], 0.31, legPos[1]);
            trolley.add(leg);
          });
          g.add(trolley);
        }

        // 黄色双层绝缘踏台 + 橙色反光安全锥
        const stool = new THREE.Mesh(
          new THREE.BoxGeometry(0.42, 0.36, 0.34),
          new THREE.MeshStandardMaterial({ color: 0xeab308, roughness: 0.5 })
        );
        stool.position.set(-0.78, 0.18, 0.42);
        g.add(stool);

        const cone = new THREE.Mesh(
          new THREE.ConeGeometry(0.14, 0.48, 12),
          new THREE.MeshStandardMaterial({ color: 0xf97316, roughness: 0.45 })
        );
        cone.position.set(0.78, 0.24, 0.42);
        g.add(cone);
      } else if (p.kind === "dc_aux_bank") {
        const body = new THREE.Mesh(
          new THREE.BoxGeometry(w, h, d),
          new THREE.MeshStandardMaterial({ color: 0xd4d8dc, roughness: 0.5, metalness: 0.2 })
        );
        body.position.y = h / 2;
        g.add(body);
        const front = new THREE.Mesh(
          new THREE.PlaneGeometry(w - 0.02, h - 0.02),
          new THREE.MeshStandardMaterial({ map: dcBankTex, roughness: 0.4 })
        );
        front.position.set(0, h / 2, d / 2 + 0.01);
        g.add(front);
      } else if (p.kind === "structural_column") {
        const col = new THREE.Mesh(
          new THREE.BoxGeometry(w, h, d),
          new THREE.MeshStandardMaterial({ color: 0xedf0f3, roughness: 0.85 })
        );
        col.position.y = h / 2;
        g.add(col);

        // 四角黄黑防撞护角条 (0 ~ 1.35m)
        const guardMat = new THREE.MeshBasicMaterial({ map: hazardYB });
        [
          [-w / 2, -d / 2],
          [w / 2, -d / 2],
          [-w / 2, d / 2],
          [w / 2, d / 2]
        ].forEach(function (corner) {
          const guard = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.35, 0.08), guardMat);
          guard.position.set(corner[0], 0.68, corner[1]);
          g.add(guard);
        });
      } else if (p.kind === "double_door_rodent") {
        // 深炭灰双开设备大门
        const doorMesh = new THREE.Mesh(
          new THREE.BoxGeometry(w, h, d),
          new THREE.MeshStandardMaterial({ color: 0x2f353d, roughness: 0.6, metalness: 0.3 })
        );
        doorMesh.position.y = h / 2;
        g.add(doorMesh);

        // 门缝中线与推杠把手
        const seam = new THREE.Mesh(
          new THREE.BoxGeometry(0.03, h, 0.03),
          new THREE.MeshBasicMaterial({ color: 0x111827 })
        );
        seam.position.set(0, h / 2, d / 2 + 0.01);
        g.add(seam);

        // 0.45m 不锈钢防鼠板 + 顶部黄黑斜纹贴条
        const barrier = new THREE.Mesh(
          new THREE.BoxGeometry(w + 0.06, 0.45, 0.06),
          new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.32, metalness: 0.78 })
        );
        barrier.position.set(0, 0.225, d / 2 + 0.06);
        g.add(barrier);

        const topTrim = new THREE.Mesh(
          new THREE.BoxGeometry(w + 0.07, 0.06, 0.07),
          new THREE.MeshBasicMaterial({ map: createHazardStripeTexture("#EAB308", "#1E242B", 8, 1) })
        );
        topTrim.position.set(0, 0.45, d / 2 + 0.06);
        g.add(topTrim);
      } else if (p.kind === "precision_ac") {
        // 黄色混凝土基座 + 银灰工业精密空调
        const plinth = new THREE.Mesh(
          new THREE.BoxGeometry(w + 0.08, 0.18, d + 0.08),
          new THREE.MeshStandardMaterial({ color: 0xeab308, roughness: 0.75 })
        );
        plinth.position.y = 0.09;
        g.add(plinth);

        const unit = new THREE.Mesh(
          new THREE.BoxGeometry(w, h - 0.18, d),
          new THREE.MeshStandardMaterial({ color: 0xc5cdd6, roughness: 0.42, metalness: 0.45 })
        );
        unit.position.y = 0.18 + (h - 0.18) / 2;
        g.add(unit);

        const vent = new THREE.Mesh(
          new THREE.PlaneGeometry(w * 0.76, h * 0.42),
          new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.7 })
        );
        vent.position.set(0, h * 0.65, d / 2 + 0.01);
        g.add(vent);

        // 入口端精密空调旁附设银色 EA 排风风管 (靠近双开设备大门侧)
        if (p.id === "ac_near_g01") {
          const duct = new THREE.Mesh(
            new THREE.BoxGeometry(0.45, 4.4, 0.45),
            new THREE.MeshStandardMaterial({ color: 0xb8c2cc, roughness: 0.35, metalness: 0.65 })
          );
          duct.position.set(-0.82, 2.2, -0.35);
          g.add(duct);
        }
      } else if (p.kind === "ppe_cabinet_pair") {
        const body = new THREE.Mesh(
          new THREE.BoxGeometry(w, h, d),
          new THREE.MeshStandardMaterial({ color: 0x1d4ed8, roughness: 0.48, metalness: 0.2 })
        );
        body.position.y = h / 2;
        g.add(body);
        const front = new THREE.Mesh(
          new THREE.PlaneGeometry(w - 0.02, h - 0.02),
          new THREE.MeshStandardMaterial({ map: ppeTex, roughness: 0.4 })
        );
        front.position.set(0, h / 2, d / 2 + 0.01);
        g.add(front);

        // 旁侧两台红色推车式干粉灭火器
        const redMat = new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.38, metalness: 0.3 });
        [-w / 2 - 0.34, -w / 2 - 0.72].forEach(function (ex) {
          const tank = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.76, 14), redMat);
          tank.position.set(ex, 0.5, 0.05);
          g.add(tank);
          const wheel = new THREE.Mesh(
            new THREE.CylinderGeometry(0.11, 0.11, 0.32, 12),
            new THREE.MeshStandardMaterial({ color: 0x1e293b })
          );
          wheel.rotation.z = Math.PI / 2;
          wheel.position.set(ex, 0.11, 0.05);
          g.add(wheel);
        });
      } else if (p.kind === "operator_desk") {
        const top = new THREE.Mesh(
          new THREE.BoxGeometry(w, 0.06, d),
          new THREE.MeshStandardMaterial({ color: 0xd8dee6, roughness: 0.5 })
        );
        top.position.y = h - 0.03;
        g.add(top);

        const legMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.5, metalness: 0.4 });
        [
          [-w / 2 + 0.08, -d / 2 + 0.08],
          [w / 2 - 0.08, -d / 2 + 0.08],
          [-w / 2 + 0.08, d / 2 - 0.08],
          [w / 2 - 0.08, d / 2 - 0.08]
        ].forEach(function (lp) {
          const leg = new THREE.Mesh(new THREE.BoxGeometry(0.05, h - 0.06, 0.05), legMat);
          leg.position.set(lp[0], (h - 0.06) / 2, lp[1]);
          g.add(leg);
        });

        // 桌面红色倒闸规程文件夹
        const binder = new THREE.Mesh(
          new THREE.BoxGeometry(0.32, 0.04, 0.24),
          new THREE.MeshStandardMaterial({ color: 0xc92a2a, roughness: 0.5 })
        );
        binder.position.set(-0.24, h + 0.02, 0.05);
        g.add(binder);

        // 黑色网面值班转椅
        const chairMat = new THREE.MeshStandardMaterial({ color: 0x1e242b, roughness: 0.7 });
        const seat = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.06, 0.46), chairMat);
        seat.position.set(0.12, 0.46, 0.52);
        g.add(seat);
        const back = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.48, 0.05), chairMat);
        back.position.set(0.12, 0.72, 0.72);
        g.add(back);
        const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.05, 0.42, 10), chairMat);
        stem.position.set(0.12, 0.22, 0.52);
        g.add(stem);
      } else if (p.kind === "sld_wallboard") {
        const board = new THREE.Mesh(
          new THREE.BoxGeometry(w, h, d),
          new THREE.MeshStandardMaterial({ map: sldBoardTex, roughness: 0.35 })
        );
        board.position.y = h / 2;
        g.add(board);

        // 右侧红色壁挂式室内消火栓箱
        const fireBox = new THREE.Mesh(
          new THREE.BoxGeometry(0.72, 1.15, 0.22),
          new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.45 })
        );
        fireBox.position.set(w / 2 + 0.65, 0.12, 0.1);
        g.add(fireBox);
      } else {
        // 兜底通用工业设备体
        const box = new THREE.Mesh(
          new THREE.BoxGeometry(w, h, d),
          new THREE.MeshStandardMaterial({ color: 0xd1d5db, roughness: 0.55 })
        );
        box.position.y = h / 2;
        g.add(box);
      }

      scene.add(g);
    });
  }

  // ==================== 28 面 10kV / VSI 可交互开关柜三维建模 (门体铰链 + 可视手车 + 2选1锁匙 + LOTO) ====================

  function createInteractiveCabinet(placement, initialVis) {
    const w = placement.dimensions.width;
    const h = placement.dimensions.height;
    const d = placement.dimensions.depth;

    const root = new THREE.Group();
    root.position.set(placement.position.x, 0, placement.position.z);
    root.rotation.y = placement.rotationY || 0;
    root.userData.cabId = placement.cabId;

    const steelMat = new THREE.MeshStandardMaterial({
      color: 0xdcdedb,
      roughness: 0.5,
      metalness: 0.22
    });
    const darkInteriorMat = new THREE.MeshStandardMaterial({
      color: 0x1e252e,
      roughness: 0.78,
      metalness: 0.3
    });
    const seamW = w - 0.014;

    // 柜体垂直三段划分
    const lowH = 0.72;
    const midH = 0.84;
    const topH = h - lowH - midH;

    // 1. 下部电缆室实体 + 上部低压仪表室实体 + 中部手车室空腔后/侧壁
    const lowerBody = new THREE.Mesh(new THREE.BoxGeometry(seamW, lowH, d), steelMat);
    lowerBody.position.set(0, lowH / 2, 0);
    root.add(lowerBody);

    const upperBody = new THREE.Mesh(new THREE.BoxGeometry(seamW, topH, d), steelMat);
    upperBody.position.set(0, lowH + midH + topH / 2, 0);
    root.add(upperBody);

    // 中部空腔外壳 (左壁、右壁、后壁，留出正面可透视及开门展示真实内部手车！)
    const sideThick = 0.055;
    const leftWall = new THREE.Mesh(new THREE.BoxGeometry(sideThick, midH, d), steelMat);
    leftWall.position.set(-seamW / 2 + sideThick / 2, lowH + midH / 2, 0);
    root.add(leftWall);

    const rightWall = new THREE.Mesh(new THREE.BoxGeometry(sideThick, midH, d), steelMat);
    rightWall.position.set(seamW / 2 - sideThick / 2, lowH + midH / 2, 0);
    root.add(rightWall);

    const backWall = new THREE.Mesh(new THREE.BoxGeometry(seamW, midH, 0.22), darkInteriorMat);
    backWall.position.set(0, lowH + midH / 2, -d / 2 + 0.11);
    root.add(backWall);

    const cavityFloor = new THREE.Mesh(new THREE.BoxGeometry(seamW - 0.1, 0.03, d - 0.08), darkInteriorMat);
    cavityFloor.position.set(0, lowH + 0.015, 0);
    root.add(cavityFloor);

    // 腔内母线带电指示灯条 (后部静触头活门上方)
    const busGlowMat = new THREE.MeshBasicMaterial({ color: 0x334155 });
    const busGlowBar = new THREE.Mesh(new THREE.BoxGeometry(seamW - 0.18, 0.045, 0.04), busGlowMat);
    busGlowBar.position.set(0, lowH + midH - 0.07, -d / 2 + 0.25);
    root.add(busGlowBar);

    // 2. 内部真实 3D HVX 断路器手车机构 (沿 Z 轴摇进工作位 / 摇出试验位)
    const truckGroup = new THREE.Group();
    const truckWorkZ = 0.02;
    const truckTestZ = d / 2 - 0.34;
    const initRatio = initialVis.truckOffsetRatio || 0;
    truckGroup.position.set(
      0,
      lowH + 0.04,
      truckTestZ + (truckWorkZ - truckTestZ) * initRatio
    );

    const chassis = new THREE.Mesh(
      new THREE.BoxGeometry(seamW - 0.18, 0.1, 0.56),
      new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.45, metalness: 0.65 })
    );
    chassis.position.set(0, 0.05, 0);
    truckGroup.add(chassis);

    // 3相暗红褐色环氧浇注固封极柱
    const poleMat = new THREE.MeshStandardMaterial({
      color: 0x8b3a2b,
      roughness: 0.42,
      metalness: 0.22
    });
    for (let p = -1; p <= 1; p++) {
      const pole = new THREE.Mesh(
        new THREE.CylinderGeometry(0.075, 0.075, 0.44, 14),
        poleMat
      );
      pole.position.set(p * 0.2, 0.34, -0.06);
      truckGroup.add(pole);
    }

    // 手车正面机构面板
    const mechPlate = new THREE.Mesh(
      new THREE.BoxGeometry(seamW - 0.2, 0.48, 0.06),
      new THREE.MeshStandardMaterial({ color: 0x3c444f, roughness: 0.55, metalness: 0.35 })
    );
    mechPlate.position.set(0, 0.32, 0.24);
    truckGroup.add(mechPlate);

    // 机械分合闸状态色块 (红合 I / 绿分 O) + 黄色储能旗标
    const flagMat = new THREE.MeshBasicMaterial({ color: 0x16a34a });
    const breakerFlag = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.1, 0.03), flagMat);
    breakerFlag.position.set(-0.12, 0.34, 0.275);
    truckGroup.add(breakerFlag);

    const springFlag = new THREE.Mesh(
      new THREE.BoxGeometry(0.12, 0.08, 0.03),
      new THREE.MeshBasicMaterial({ color: 0xfacc15 })
    );
    springFlag.position.set(0.12, 0.34, 0.275);
    truckGroup.add(springFlag);

    root.add(truckGroup);

    // 3. 上部低压仪表室动态 Canvas 面板
    const upperCanvas = makeCanvas(512, 410);
    const upperTex = createCanvasTexture(upperCanvas);
    const upperFront = new THREE.Mesh(
      new THREE.PlaneGeometry(seamW - 0.01, topH - 0.01),
      new THREE.MeshStandardMaterial({ map: upperTex, roughness: 0.42, metalness: 0.12 })
    );
    upperFront.position.set(0, lowH + midH + topH / 2, d / 2 + 0.008);
    root.add(upperFront);

    // 4. 中部可旋转开启前柜门 (左侧铰链 doorPivot，内置真透明玻璃观察窗！)
    const doorPivot = new THREE.Group();
    doorPivot.position.set(-seamW / 2, lowH, d / 2 + 0.004);

    const doorW = seamW;
    const winH = 0.28;
    const winY = 0.24; // 观察窗底边在门内高度
    const topDoorH = midH - (winY + winH);
    const botDoorH = winY;
    const sideStileW = 0.14;

    const midTopCanvas = makeCanvas(512, 180);
    const midTopTex = createCanvasTexture(midTopCanvas);
    const midTopMesh = new THREE.Mesh(
      new THREE.BoxGeometry(doorW, topDoorH, 0.024),
      [
        steelMat,
        steelMat,
        steelMat,
        steelMat,
        new THREE.MeshStandardMaterial({ map: midTopTex, roughness: 0.44 }),
        darkInteriorMat
      ]
    );
    midTopMesh.position.set(doorW / 2, winY + winH + topDoorH / 2, 0.012);
    doorPivot.add(midTopMesh);

    const midBotCanvas = makeCanvas(512, 130);
    const midBotTex = createCanvasTexture(midBotCanvas);
    const midBotMesh = new THREE.Mesh(
      new THREE.BoxGeometry(doorW, botDoorH, 0.024),
      [
        steelMat,
        steelMat,
        steelMat,
        steelMat,
        new THREE.MeshStandardMaterial({ map: midBotTex, roughness: 0.44 }),
        darkInteriorMat
      ]
    );
    midBotMesh.position.set(doorW / 2, botDoorH / 2, 0.012);
    doorPivot.add(midBotMesh);

    const bezelMat = new THREE.MeshStandardMaterial({ color: 0x545960, roughness: 0.5 });
    const leftStile = new THREE.Mesh(new THREE.BoxGeometry(sideStileW, winH, 0.024), bezelMat);
    leftStile.position.set(sideStileW / 2, winY + winH / 2, 0.012);
    doorPivot.add(leftStile);

    const rightStile = new THREE.Mesh(new THREE.BoxGeometry(sideStileW, winH, 0.024), bezelMat);
    rightStile.position.set(doorW - sideStileW / 2, winY + winH / 2, 0.012);
    doorPivot.add(rightStile);

    // 真实半透明深色防爆观察窗玻璃
    const glassPane = new THREE.Mesh(
      new THREE.PlaneGeometry(doorW - sideStileW * 2, winH),
      new THREE.MeshStandardMaterial({
        color: 0x94b8d8,
        transparent: true,
        opacity: 0.24,
        roughness: 0.12,
        metalness: 0.35,
        side: THREE.DoubleSide
      })
    );
    glassPane.position.set(doorW / 2, winY + winH / 2, 0.015);
    doorPivot.add(glassPane);

    // 门右侧金属锁柄
    const latch = new THREE.Mesh(
      new THREE.BoxGeometry(0.03, 0.14, 0.04),
      new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.35, metalness: 0.65 })
    );
    latch.position.set(doorW - 0.055, midH * 0.48, 0.032);
    doorPivot.add(latch);

    // G04 / G12 专属 3D 物理「2选1措施锁」黄铜锁芯与可拔插金色钥匙
    let keyMeshGroup = null;
    if (initialVis.hasTwoOfOneLock) {
      const lockCylinder = new THREE.Mesh(
        new THREE.CylinderGeometry(0.022, 0.022, 0.03, 12),
        new THREE.MeshStandardMaterial({ color: 0xb45309, roughness: 0.35, metalness: 0.78 })
      );
      lockCylinder.rotation.x = Math.PI / 2;
      lockCylinder.position.set(doorW * 0.74, 0.13, 0.03);
      doorPivot.add(lockCylinder);

      keyMeshGroup = new THREE.Group();
      keyMeshGroup.position.set(doorW * 0.74, 0.13, 0.05);
      const goldMat = new THREE.MeshStandardMaterial({
        color: 0xfacc15,
        emissive: 0x451a03,
        roughness: 0.25,
        metalness: 0.85
      });
      const keyShaft = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.012, 0.045), goldMat);
      keyMeshGroup.add(keyShaft);
      const keyBow = new THREE.Mesh(new THREE.TorusGeometry(0.028, 0.008, 8, 16), goldMat);
      keyBow.position.z = 0.04;
      keyMeshGroup.add(keyBow);
      doorPivot.add(keyMeshGroup);
    }

    // G20 / BH06 专属 3D 红色 LOTO 挂锁 + 蓝色门锁挂锁
    const lotoGroup = new THREE.Group();
    const redLock = new THREE.Mesh(
      new THREE.BoxGeometry(0.055, 0.075, 0.03),
      new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.4 })
    );
    redLock.position.set(doorW * 0.5, 0.13, 0.042);
    lotoGroup.add(redLock);

    const blueLock = new THREE.Mesh(
      new THREE.BoxGeometry(0.046, 0.065, 0.028),
      new THREE.MeshStandardMaterial({ color: 0x2563eb, roughness: 0.4 })
    );
    blueLock.position.set(doorW - 0.055, midH * 0.36, 0.048);
    lotoGroup.add(blueLock);
    lotoGroup.visible = Boolean(initialVis.lotoPadlocked);
    doorPivot.add(lotoGroup);

    root.add(doorPivot);

    // 5. 下部电缆室动态 Canvas 面板 + 3D 接地刀轴 / 临时接地线挂牌
    const lowerCanvas = makeCanvas(512, 230);
    const lowerTex = createCanvasTexture(lowerCanvas);
    const lowerFront = new THREE.Mesh(
      new THREE.PlaneGeometry(seamW - 0.01, lowH - 0.01),
      new THREE.MeshStandardMaterial({ map: lowerTex, roughness: 0.46 })
    );
    lowerFront.position.set(0, lowH / 2, d / 2 + 0.008);
    root.add(lowerFront);

    let earthLeverGroup = null;
    if (initialVis.hasEarth) {
      earthLeverGroup = new THREE.Group();
      earthLeverGroup.position.set(seamW * 0.3, lowH * 0.34, d / 2 + 0.028);
      const shaft = new THREE.Mesh(
        new THREE.BoxGeometry(0.028, 0.14, 0.028),
        new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.4, metalness: 0.5 })
      );
      earthLeverGroup.add(shaft);
      root.add(earthLeverGroup);
    }

    let groundWireGroup = null;
    if (initialVis.hasGroundWire) {
      groundWireGroup = new THREE.Group();
      const clampMesh = new THREE.Mesh(
        new THREE.BoxGeometry(0.18, 0.12, 0.05),
        new THREE.MeshStandardMaterial({ color: 0xeab308, emissive: 0x3f2600, roughness: 0.4 })
      );
      clampMesh.position.set(seamW * 0.25, lowH * 0.36, d / 2 + 0.036);
      groundWireGroup.add(clampMesh);
      const cableMesh = new THREE.Mesh(
        new THREE.CylinderGeometry(0.012, 0.012, 0.34, 8),
        new THREE.MeshStandardMaterial({ color: 0xd97706, roughness: 0.5 })
      );
      cableMesh.position.set(seamW * 0.25, lowH * 0.14, d / 2 + 0.036);
      groundWireGroup.add(cableMesh);
      groundWireGroup.visible = Boolean(initialVis.groundWire);
      root.add(groundWireGroup);
    }

    // 6. 透明整体点击碰撞体 (用于遮挡判断与柜体选中)
    const hitProxy = new THREE.Mesh(
      new THREE.BoxGeometry(w, h, d + 0.04),
      new THREE.MeshBasicMaterial({
        transparent: true,
        opacity: 0,
        depthWrite: false
      })
    );
    hitProxy.position.set(0, h / 2, 0);
    hitProxy.userData.cabId = placement.cabId;
    root.add(hitProxy);
    sceneApp.interactableMeshes.push(hitProxy);

    // 7. 柜面真实物理操作热点 (直接点击对应开关/摇车孔/接地刀/门锁/2选1锁芯/BZTLINK压板操作)
    const RL = window.ALRoomLogic;
    const initSnap =
      sceneApp.snapshot || (window.ALAppBridge ? window.ALAppBridge.getSnapshot() : null);
    if (RL && typeof RL.getCabinetHotspots === "function" && initSnap) {
      const hotspots = RL.getCabinetHotspots(placement.cabId, initSnap.state, initSnap.derived);
      hotspots.forEach(function (hs) {
        const key = placement.cabId + ":" + hs.partId;
        const boxGeom = new THREE.BoxGeometry(
          hs.size.width,
          hs.size.height,
          hs.size.depth
        );
        const fillMat = new THREE.MeshBasicMaterial({
          color: 0x38bdf8,
          transparent: true,
          opacity: 0,
          depthWrite: false
        });
        const mesh = new THREE.Mesh(boxGeom, fillMat);
        const borderMat = new THREE.LineBasicMaterial({
          color: 0x38bdf8,
          transparent: true,
          opacity: 0.95
        });
        const border = new THREE.LineSegments(new THREE.EdgesGeometry(boxGeom), borderMat);
        border.visible = false;
        mesh.add(border);

        const pos =
          hs.attachTo === "doorPivot" && hs.doorLocalPos ? hs.doorLocalPos : hs.localPos;
        mesh.position.set(pos.x, pos.y, pos.z);
        mesh.userData = {
          cabId: placement.cabId,
          partId: hs.partId,
          hotspotKey: key
        };

        if (hs.attachTo === "doorPivot") {
          doorPivot.add(mesh);
        } else {
          root.add(mesh);
        }
        sceneApp.hotspotMeshes.push(mesh);

        const recEntry = {
          cabId: placement.cabId,
          partId: hs.partId,
          meshes: [mesh],
          borders: [border],
          fillMats: [fillMat],
          borderMats: [borderMat]
        };

        // 柜门打开时允许直接点击露出的 3D HVX 手车本体执行摇进/摇出
        if (hs.partId === "truck") {
          const innerGeom = new THREE.BoxGeometry(seamW - 0.24, 0.44, 0.1);
          const innerFill = new THREE.MeshBasicMaterial({
            color: 0x38bdf8,
            transparent: true,
            opacity: 0,
            depthWrite: false
          });
          const innerMesh = new THREE.Mesh(innerGeom, innerFill);
          const innerBorderMat = new THREE.LineBasicMaterial({
            color: 0x38bdf8,
            transparent: true,
            opacity: 0.95
          });
          const innerBorder = new THREE.LineSegments(
            new THREE.EdgesGeometry(innerGeom),
            innerBorderMat
          );
          innerBorder.visible = false;
          innerMesh.add(innerBorder);
          innerMesh.position.set(0, 0.32, 0.28);
          innerMesh.userData = {
            cabId: placement.cabId,
            partId: "truck",
            hotspotKey: key
          };
          truckGroup.add(innerMesh);
          sceneApp.hotspotMeshes.push(innerMesh);
          recEntry.meshes.push(innerMesh);
          recEntry.borders.push(innerBorder);
          recEntry.fillMats.push(innerFill);
          recEntry.borderMats.push(innerBorderMat);
        }

        sceneApp.hotspotRecords[key] = recEntry;
      });
    }

    sceneApp.scene.add(root);

    const rec = {
      cabId: placement.cabId,
      placement: placement,
      root: root,
      upperCanvas: upperCanvas,
      upperTex: upperTex,
      midTopCanvas: midTopCanvas,
      midTopTex: midTopTex,
      midBotCanvas: midBotCanvas,
      midBotTex: midBotTex,
      lowerCanvas: lowerCanvas,
      lowerTex: lowerTex,
      doorPivot: doorPivot,
      truckGroup: truckGroup,
      truckWorkZ: truckWorkZ,
      truckTestZ: truckTestZ,
      breakerFlag: breakerFlag,
      busGlowBar: busGlowBar,
      keyMeshGroup: keyMeshGroup,
      lotoGroup: lotoGroup,
      earthLeverGroup: earthLeverGroup,
      groundWireGroup: groundWireGroup,
      targetDoorAngle: initialVis.doorOpen ? -initialVis.doorAngleRad : 0,
      currentDoorAngle: initialVis.doorOpen ? -initialVis.doorAngleRad : 0,
      targetTruckRatio: initialVis.truckOffsetRatio || 0,
      currentTruckRatio: initialVis.truckOffsetRatio || 0,
      lastSignature: ""
    };

    applyCabinetVisual(rec, initialVis, true);
    return rec;
  }

  function makeVisualSignature(vis) {
    return [
      vis.busLive ? 1 : 0,
      vis.feederLive ? 1 : 0,
      vis.cvdLive ? 1 : 0,
      vis.breaker || "-",
      vis.truck || "-",
      vis.earth || "-",
      vis.groundWire ? 1 : 0,
      vis.bztLink ? 1 : 0,
      vis.vsi1KeyHolder || "-",
      vis.doorOpen ? 1 : 0,
      vis.lotoPadlocked ? 1 : 0,
      vis.magneticPlacard ? vis.magneticPlacard.text + vis.magneticPlacard.color : "",
      vis.telemetry.voltageKv,
      vis.telemetry.currentA,
      vis.telemetry.freqHz,
      vis.telemetry.statusLine,
      vis.stateBadgeText
    ].join("|");
  }

  function applyCabinetVisual(rec, vis, immediate) {
    // 平滑目标动画参数
    rec.targetDoorAngle = vis.doorOpen ? -(vis.doorAngleRad || 1.32) : 0;
    rec.targetTruckRatio = vis.truckOffsetRatio || 0;
    if (immediate) {
      rec.currentDoorAngle = rec.targetDoorAngle;
      rec.currentTruckRatio = rec.targetTruckRatio;
      rec.doorPivot.rotation.y = rec.currentDoorAngle;
      rec.truckGroup.position.z =
        rec.truckTestZ + (rec.truckWorkZ - rec.truckTestZ) * rec.currentTruckRatio;
    }

    // 实时 3D 机械部件显隐与色块更新
    if (rec.breakerFlag) {
      const col = vis.hasBreaker
        ? vis.breaker === "closed"
          ? 0xef4444
          : 0x22c55e
        : vis.truck === "work"
        ? 0xef4444
        : 0xf59e0b;
      rec.breakerFlag.material.color.setHex(col);
    }

    if (rec.busGlowBar) {
      rec.busGlowBar.material.color.setHex(vis.busLive ? 0xdc2626 : 0x334155);
    }

    if (rec.keyMeshGroup) {
      rec.keyMeshGroup.visible = Boolean(vis.keyPresent);
    }

    if (rec.lotoGroup) {
      rec.lotoGroup.visible = Boolean(vis.lotoPadlocked);
    }

    if (rec.earthLeverGroup) {
      rec.earthLeverGroup.rotation.z = vis.earth === "closed" ? Math.PI / 2 : 0;
      rec.earthLeverGroup.children[0].material.color.setHex(
        vis.earth === "closed" ? 0xf59e0b : 0x111827
      );
    }

    if (rec.groundWireGroup) {
      rec.groundWireGroup.visible = Boolean(vis.groundWire);
    }

    // 仅当文字/灯光/仪表状态发生实际变化时才重绘 CanvasTexture (保障稳定 60FPS)
    const sig = makeVisualSignature(vis);
    if (sig === rec.lastSignature) return;
    rec.lastSignature = sig;

    paintPixUpperCanvas(rec.upperCanvas, vis);
    paintPixMiddleTopCanvas(rec.midTopCanvas, vis);
    paintPixMiddleBottomCanvas(rec.midBotCanvas, vis);
    paintPixLowerCanvas(rec.lowerCanvas, vis);

    rec.upperTex.needsUpdate = true;
    rec.midTopTex.needsUpdate = true;
    rec.midBotTex.needsUpdate = true;
    rec.lowerTex.needsUpdate = true;
  }

  // ==================== 引导目标信标与选中/悬停指示框 ====================

  function createMarkers(scene) {
    // 1. 操作票当前目标柜上方琥珀色引导菱锥信标 + 地面光环
    const beacon = new THREE.Group();
    const cone = new THREE.Mesh(
      new THREE.ConeGeometry(0.16, 0.34, 4),
      new THREE.MeshBasicMaterial({ color: 0xf59e0b })
    );
    cone.rotation.x = Math.PI;
    cone.position.y = 2.66;
    beacon.add(cone);

    const floorRing = new THREE.Mesh(
      new THREE.RingGeometry(0.28, 0.38, 24),
      new THREE.MeshBasicMaterial({ color: 0xf59e0b, side: THREE.DoubleSide })
    );
    floorRing.rotation.x = -Math.PI / 2;
    floorRing.position.y = 0.022;
    beacon.add(floorRing);
    beacon.visible = false;
    scene.add(beacon);
    sceneApp.targetBeacon = { group: beacon, cone: cone, ring: floorRing };

    // 2. 选中柜体蓝色地脚定位框 (几何体预旋转至水平 XZ 平面，确保任意 rotationY 下贴地平放)
    const selGeom = new THREE.PlaneGeometry(0.96, 0.14);
    selGeom.rotateX(-Math.PI / 2);
    const selMesh = new THREE.Mesh(
      selGeom,
      new THREE.MeshBasicMaterial({ color: 0x0284c7, side: THREE.DoubleSide })
    );
    selMesh.position.y = 0.02;
    selMesh.visible = false;
    scene.add(selMesh);
    sceneApp.selectionRing = selMesh;

    // 3. 准星悬停浅蓝高亮条
    const hovGeom = new THREE.PlaneGeometry(0.94, 0.08);
    hovGeom.rotateX(-Math.PI / 2);
    const hovMesh = new THREE.Mesh(
      hovGeom,
      new THREE.MeshBasicMaterial({ color: 0x38bdf8, side: THREE.DoubleSide })
    );
    hovMesh.position.y = 0.024;
    hovMesh.visible = false;
    scene.add(hovMesh);
    sceneApp.hoverRing = hovMesh;

    // 4. 点击地面步行目标光环 (青色双环，步行到达或按 WASD 后自动消失)
    const destGroup = new THREE.Group();
    const destOuterGeom = new THREE.RingGeometry(0.18, 0.27, 28);
    destOuterGeom.rotateX(-Math.PI / 2);
    const destOuter = new THREE.Mesh(
      destOuterGeom,
      new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.9,
        side: THREE.DoubleSide
      })
    );
    destGroup.add(destOuter);

    const destDotGeom = new THREE.CircleGeometry(0.075, 20);
    destDotGeom.rotateX(-Math.PI / 2);
    const destDot = new THREE.Mesh(
      destDotGeom,
      new THREE.MeshBasicMaterial({ color: 0xe0f2fe, side: THREE.DoubleSide })
    );
    destDot.position.y = 0.003;
    destGroup.add(destDot);
    destGroup.position.y = 0.026;
    destGroup.visible = false;
    scene.add(destGroup);
    sceneApp.walkDestMarker = { group: destGroup, ring: destOuter };

    // 5. 鼠标指向地面可步行落点预览环
    const floorHovGeom = new THREE.RingGeometry(0.14, 0.2, 24);
    floorHovGeom.rotateX(-Math.PI / 2);
    const floorHovMesh = new THREE.Mesh(
      floorHovGeom,
      new THREE.MeshBasicMaterial({
        color: 0x7dd3fc,
        transparent: true,
        opacity: 0.52,
        side: THREE.DoubleSide
      })
    );
    floorHovMesh.position.y = 0.022;
    floorHovMesh.visible = false;
    scene.add(floorHovMesh);
    sceneApp.floorHoverMarker = floorHovMesh;
  }

  function positionFrontBar(mesh, placement, offsetOut) {
    if (!mesh || !placement) return;
    const dist = placement.dimensions.depth / 2 + offsetOut;
    mesh.position.set(
      placement.position.x + placement.frontNormal.x * dist,
      mesh.position.y,
      placement.position.z + placement.frontNormal.z * dist
    );
    mesh.rotation.y = placement.rotationY || 0;
  }

  // ==================== WebGL 场景初始化 ====================

  function showWebglFallback(reasonText) {
    sceneApp.webglFailed = true;
    const dom = getDom();
    if (dom.fallback) dom.fallback.hidden = false;
    if (dom.fallbackMsg && reasonText) dom.fallbackMsg.textContent = reasonText;
    if (dom.hudLayer) dom.hudLayer.hidden = true;
  }

  function initThreeScene() {
    if (sceneApp.initialized || sceneApp.webglFailed) return !sceneApp.webglFailed;

    const dom = getDom();
    if (!dom.canvasHost) return false;
    if (typeof window.THREE === "undefined") {
      showWebglFallback("本地三维引擎库未加载完成，请刷新页面或切换至一次系统图视图。");
      return false;
    }

    const RL = window.ALRoomLogic;
    if (!RL) return false;

    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        powerPreference: "high-performance"
      });
    } catch (err) {
      showWebglFallback("浏览器 WebGL 上下文创建失败，您可继续使用 2D 一次系统图视图完成全部操作票演练。");
      return false;
    }

    const rect = dom.canvasHost.getBoundingClientRect();
    const initW = Math.max(320, Math.floor(rect.width || 960));
    const initH = Math.max(320, Math.floor(rect.height || 610));

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(initW, initH, false);
    renderer.outputEncoding = THREE.sRGBEncoding;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.06;

    dom.canvasHost.innerHTML = "";
    dom.canvasHost.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x232b36);
    scene.fog = new THREE.Fog(0x232b36, 26, 48);

    const camera = new THREE.PerspectiveCamera(62, initW / initH, 0.08, 70);
    camera.rotation.order = "YXZ";

    // 明亮均衡的变电站工业照明 (半球天光 + 双主平行光 + 走廊分段点光)
    const hemi = new THREE.HemisphereLight(0xf8fbff, 0x626c78, 0.92);
    scene.add(hemi);

    const dir1 = new THREE.DirectionalLight(0xffffff, 0.52);
    dir1.position.set(4, 10, 6);
    scene.add(dir1);

    const dir2 = new THREE.DirectionalLight(0xeef6ff, 0.34);
    dir2.position.set(-5, 8, -8);
    scene.add(dir2);

    [
      [0, 4.1, 10.5, 0.42, 16],
      [0, 4.1, 1.5, 0.42, 16],
      [0, 4.1, -7.0, 0.42, 16],
      [-0.35, 4.0, -13.2, 0.46, 15]
    ].forEach(function (cfgL) {
      const pt = new THREE.PointLight(0xf5f9ff, cfgL[3], cfgL[4], 1.4);
      pt.position.set(cfgL[0], cfgL[1], cfgL[2]);
      scene.add(pt);
    });

    sceneApp.renderer = renderer;
    sceneApp.scene = scene;
    sceneApp.camera = camera;
    sceneApp.raycaster = new THREE.Raycaster();
    sceneApp.roomConfig = RL.getRoomConfig();
    sceneApp.placements = RL.getCabinetPlacements();

    // 初始化视角为实景入口观察位
    const sp = sceneApp.roomConfig.spawn;
    sceneApp.playerPos = { x: sp.x, y: sp.y, z: sp.z };
    sceneApp.yawRad = sp.yawRad || 0;
    sceneApp.pitchRad = sp.pitchRad || -0.02;
    sceneApp.targetYawRad = sceneApp.yawRad;
    sceneApp.targetPitchRad = sceneApp.pitchRad;
    syncCameraTransform();

    buildHallArchitecture(scene, sceneApp.roomConfig);
    buildRoomProps(scene, sceneApp.roomConfig);
    createMarkers(scene);

    // 创建全部 28 面 10kV / VSI 可交互开关柜
    const snap = sceneApp.snapshot || (window.ALAppBridge ? window.ALAppBridge.getSnapshot() : null);
    sceneApp.placements.forEach(function (p) {
      const vis = snap
        ? RL.getCabinetVisualState(p.cabId, snap.state, snap.derived, {
            selectedCabId: snap.selectedCabId,
            targetCabId: snap.targetCabId
          })
        : {
            cabId: p.cabId,
            code: p.code,
            siteCode: p.siteCode,
            drawingCode: p.drawingCode,
            headerText: p.code,
            shortName: p.shortName,
            panelTemplate: "pix_feeder",
            switchModel: "",
            telemetry: { voltageKv: "0.0", unitV: "kV", currentA: "0", freqHz: "0.0", powerKw: "0", statusLine: "", tone: "dead" },
            stateBadgeText: ""
          };
      sceneApp.cabinetRecords[p.cabId] = createInteractiveCabinet(p, vis);
    });

    // 自适应容器缩放监听
    if (typeof ResizeObserver !== "undefined") {
      sceneApp.resizeObserver = new ResizeObserver(function () {
        resizeRenderer();
      });
      sceneApp.resizeObserver.observe(dom.canvasHost);
    }
    window.addEventListener("resize", resizeRenderer);

    bindCanvasInteractionEvents(dom.canvasHost);

    sceneApp.initialized = true;
    if (sceneApp.snapshot) {
      syncSceneFromSnapshot(sceneApp.snapshot);
    }
    return true;
  }

  function resizeRenderer() {
    if (!sceneApp.renderer || !sceneApp.camera) return;
    const dom = getDom();
    if (!dom.canvasHost || dom.roomStage.hidden) return;
    const rect = dom.canvasHost.getBoundingClientRect();
    const w = Math.max(240, Math.floor(rect.width));
    const h = Math.max(240, Math.floor(rect.height));
    sceneApp.camera.aspect = w / h;
    sceneApp.camera.updateProjectionMatrix();
    sceneApp.renderer.setSize(w, h, false);
  }

  function syncCameraTransform() {
    if (!sceneApp.camera) return;
    const speed = Math.hypot(sceneApp.velX, sceneApp.velZ);
    const bob =
      !REDUCED_MOTION && speed > 0.35
        ? Math.sin(sceneApp.walkBobPhase) * 0.016 * clamp(speed / PLAYER_WALK_SPEED, 0, 1.2)
        : 0;
    sceneApp.camera.position.set(
      sceneApp.playerPos.x,
      sceneApp.playerPos.y + bob,
      sceneApp.playerPos.z
    );
    sceneApp.camera.rotation.y = sceneApp.yawRad;
    sceneApp.camera.rotation.x = sceneApp.pitchRad;
    sceneApp.camera.rotation.z = 0;
  }

  // ==================== 状态同步与 HUD 渲染 ====================

  function syncSceneFromSnapshot(snapshot) {
    if (!snapshot) return;
    sceneApp.snapshot = snapshot;
    const RL = window.ALRoomLogic;
    if (!RL) return;

    // 1. 同步视图单选框与 2D/3D 容器显隐
    const dom = getDom();
    const is3d = snapshot.viewMode === "3d";
    const entering3d = is3d && sceneApp.lastViewMode !== "3d";
    sceneApp.lastViewMode = is3d ? "3d" : "2d";

    if (dom.view2dRadio) dom.view2dRadio.checked = !is3d;
    if (dom.view3dRadio) dom.view3dRadio.checked = is3d;
    if (dom.toolbar2d) dom.toolbar2d.hidden = is3d;
    if (dom.toolbar3d) dom.toolbar3d.hidden = !is3d;
    if (dom.diagramViewport) dom.diagramViewport.hidden = is3d;
    if (dom.roomStage) dom.roomStage.hidden = !is3d;

    if (is3d) {
      if (!sceneApp.initialized && !sceneApp.webglFailed) {
        initThreeScene();
      }
      resizeRenderer();
      startRenderLoop();
      if (entering3d) {
        focusCanvasHost();
        setTimeout(focusCanvasHost, 0);
      }
    } else {
      stopRenderLoop();
      exitPointerLockIfActive();
      if (sceneApp.expanded || getFullscreenElement()) {
        exitFullscreenMode();
      }
    }

    // 2. 更新所有 3D 开关柜状态与贴图
    if (sceneApp.initialized) {
      const ctx = {
        selectedCabId: snapshot.selectedCabId,
        targetCabId: snapshot.targetCabId
      };
      sceneApp.placements.forEach(function (p) {
        const rec = sceneApp.cabinetRecords[p.cabId];
        if (!rec) return;
        const vis = RL.getCabinetVisualState(p.cabId, snapshot.state, snapshot.derived, ctx);
        if (vis) applyCabinetVisual(rec, vis, false);
      });

      // 更新 1# / 2# 施耐德 ATV 1200C-S 变频器实时频率 HMI
      sceneApp.vfdHmiUpdaters.forEach(function (u) {
        const ramp = snapshot.state.vsiRamp[u.unit];
        const sig = [
          ramp ? ramp.freq : 0,
          u.unit === "vsi1" ? snapshot.derived.vsi1StatusText : snapshot.derived.vsi2StatusText
        ].join("|");
        if (sig !== u.lastSig) {
          u.lastSig = sig;
          paintVfdHmiCanvas(u.canvas, u.unit, snapshot.derived, snapshot.state);
          u.texture.needsUpdate = true;
        }
      });

      // 更新母线桥带电色条
      if (sceneApp.busBridgeIndicators.G10) {
        sceneApp.busBridgeIndicators.G10.material.color.setHex(
          snapshot.derived.tie12Conducting ? 0xdc2626 : 0x334155
        );
      }
      if (sceneApp.busBridgeIndicators.G16) {
        sceneApp.busBridgeIndicators.G16.material.color.setHex(
          snapshot.derived.tie23Conducting ? 0xdc2626 : 0x334155
        );
      }

      // 更新目标信标与选中高亮框
      const targetPlacement = snapshot.targetCabId
        ? RL.getCabinetPlacement(snapshot.targetCabId)
        : null;
      if (sceneApp.targetBeacon) {
        if (targetPlacement && snapshot.mode === "guided") {
          sceneApp.targetBeacon.group.visible = true;
          sceneApp.targetBeacon.group.position.set(
            targetPlacement.position.x + targetPlacement.frontNormal.x * (targetPlacement.dimensions.depth / 2 + 0.36),
            0,
            targetPlacement.position.z + targetPlacement.frontNormal.z * (targetPlacement.dimensions.depth / 2 + 0.36)
          );
        } else {
          sceneApp.targetBeacon.group.visible = false;
        }
      }

      const selPlacement = snapshot.selectedCabId
        ? RL.getCabinetPlacement(snapshot.selectedCabId)
        : null;
      if (sceneApp.selectionRing) {
        if (selPlacement) {
          sceneApp.selectionRing.visible = true;
          positionFrontBar(sceneApp.selectionRing, selPlacement, 0.14);
        } else {
          sceneApp.selectionRing.visible = false;
        }
      }
    }

    // 3. 同步极简覆盖提示 (仅手持 2选1 钥匙时显示右上角提示条)
    renderMinimalOverlay(snapshot);
  }

  function renderMinimalOverlay(snapshot) {
    const dom = getDom();
    const RL = window.ALRoomLogic;
    if (!RL || !snapshot) return;

    const inv = RL.getPlayerInventory(snapshot.state);
    if (dom.handSlot) {
      if (inv.holdingKey && inv.item) {
        dom.handSlot.hidden = false;
        if (dom.handTitle) {
          dom.handTitle.textContent =
            "手持: 2选1措施锁钥匙 (前往 " + inv.item.suggestedCabId + " 锁芯插入)";
        }
      } else {
        dom.handSlot.hidden = true;
      }
    }
  }

  function showToast(fb) {
    const dom = getDom();
    if (!dom.toast || !fb || !fb.text) return;
    if (!sceneApp.snapshot || sceneApp.snapshot.viewMode !== "3d") return;

    dom.toast.textContent = fb.text;
    dom.toast.className = "room-toast";
    if (fb.level === "error" || fb.ok === false) dom.toast.classList.add("is-error");
    else if (fb.level === "success") dom.toast.classList.add("is-success");
    else if (fb.level === "warn") dom.toast.classList.add("is-warn");
    dom.toast.hidden = false;

    if (sceneApp.toastTimer) clearTimeout(sceneApp.toastTimer);
    sceneApp.toastTimer = setTimeout(function () {
      dom.toast.hidden = true;
    }, fb.level === "error" ? 5200 : 3400);
  }

  // ==================== 移动、自由视角平滑控制与柜面直点射线拾取 ====================

  function glideToTarget(target) {
    if (!target) return;
    const endPos = {
      x: target.x,
      y: typeof target.y === "number" ? target.y : 1.65,
      z: target.z
    };
    const endYaw = typeof target.yawRad === "number" ? target.yawRad : sceneApp.targetYawRad;
    let endPitch = typeof target.pitchRad === "number" ? target.pitchRad : -0.04;
    if (target.lookTarget && typeof target.pitchRad !== "number") {
      const horiz = Math.hypot(target.lookTarget.x - endPos.x, target.lookTarget.z - endPos.z);
      if (horiz > 0.2) {
        const dy = (target.lookTarget.y - 0.05) - endPos.y;
        endPitch = clamp(Math.atan2(dy, horiz), -0.32, 0.05);
      }
    }

    if (sceneApp.glide) {
      sceneApp.glide = null;
    }
    cancelFloorWalk();

    if (REDUCED_MOTION) {
      sceneApp.playerPos = endPos;
      sceneApp.yawRad = endYaw;
      sceneApp.pitchRad = endPitch;
      sceneApp.targetYawRad = endYaw;
      sceneApp.targetPitchRad = endPitch;
      sceneApp.velX = 0;
      sceneApp.velZ = 0;
      sceneApp.yawVel = 0;
      sceneApp.wheelImpulse = 0;
      sceneApp.glide = null;
      syncCameraTransform();
      return;
    }

    sceneApp.velX = 0;
    sceneApp.velZ = 0;
    sceneApp.yawVel = 0;
    sceneApp.wheelImpulse = 0;
    sceneApp.glide = {
      startTime: performance.now(),
      duration: 420,
      fromPos: { x: sceneApp.playerPos.x, y: sceneApp.playerPos.y, z: sceneApp.playerPos.z },
      toPos: endPos,
      fromYaw: sceneApp.yawRad,
      toYaw: endYaw,
      fromPitch: sceneApp.pitchRad,
      toPitch: endPitch
    };
  }

  function cancelFloorWalk() {
    sceneApp.walkTarget = null;
    if (sceneApp.walkDestMarker) {
      sceneApp.walkDestMarker.group.visible = false;
    }
  }

  function clampFloorDestination(worldX, worldZ) {
    const RL = window.ALRoomLogic;
    if (!RL) return { x: worldX, z: worldZ };
    if (typeof RL.clampPointToWalkable === "function") {
      const pt = RL.clampPointToWalkable(worldX, worldZ);
      if (pt && typeof pt.x === "number" && typeof pt.z === "number") {
        return { x: pt.x, z: pt.z };
      }
    }
    const safe = RL.resolveMovement(sceneApp.playerPos, {
      x: worldX,
      y: sceneApp.playerPos.y,
      z: worldZ
    });
    return { x: safe.x, z: safe.z };
  }

  function startFloorWalk(worldX, worldZ) {
    const dest = clampFloorDestination(worldX, worldZ);
    const dist = Math.hypot(dest.x - sceneApp.playerPos.x, dest.z - sceneApp.playerPos.z);
    if (dist < 0.15) {
      cancelFloorWalk();
      return false;
    }
    const RL = window.ALRoomLogic;
    let waypoints = [dest];
    if (RL && typeof RL.computeWalkPath === "function") {
      const pathPts = RL.computeWalkPath(sceneApp.playerPos, dest);
      if (Array.isArray(pathPts) && pathPts.length > 0) {
        waypoints = pathPts.map(function (pt) {
          return { x: pt.x, z: pt.z };
        });
      }
    }
    const finalPt = waypoints[waypoints.length - 1];
    sceneApp.glide = null;
    sceneApp.wheelImpulse = 0;
    sceneApp.walkTarget = {
      x: finalPt.x,
      z: finalPt.z,
      waypoints: waypoints,
      stuckTime: 0
    };
    if (sceneApp.walkDestMarker) {
      sceneApp.walkDestMarker.group.position.set(finalPt.x, 0.026, finalPt.z);
      sceneApp.walkDestMarker.group.visible = true;
    }
    return true;
  }

  function raycastFloorAtNdc(ndcX, ndcY) {
    if (!sceneApp.camera || !sceneApp.raycaster || sceneApp.walkableMeshes.length === 0) {
      return null;
    }
    sceneApp.raycaster.setFromCamera({ x: ndcX, y: ndcY }, sceneApp.camera);
    const hits = sceneApp.raycaster.intersectObjects(sceneApp.walkableMeshes, false);
    if (hits.length > 0 && hits[0].distance <= 24) {
      return {
        point: hits[0].point,
        distance: hits[0].distance
      };
    }
    return null;
  }

  function teleportToCabinet(cabId) {
    const RL = window.ALRoomLogic;
    if (!RL) return false;
    const p = RL.getCabinetPlacement(cabId);
    if (!p) return false;
    glideToTarget(p.standPoint);
    if (window.ALAppBridge) {
      window.ALAppBridge.selectCabinet(p.cabId, { source: "3d" });
    }
    return true;
  }

  function exitPointerLockIfActive() {
    if (document.pointerLockElement) {
      try {
        document.exitPointerLock();
      } catch (e) {
        // ignore
      }
    }
  }

  function raycastCabinetAtNdc(ndcX, ndcY) {
    if (!sceneApp.camera || !sceneApp.raycaster) return null;
    sceneApp.raycaster.setFromCamera({ x: ndcX, y: ndcY }, sceneApp.camera);
    const hits = sceneApp.raycaster.intersectObjects(sceneApp.interactableMeshes, false);
    if (hits.length > 0 && hits[0].distance <= INTERACT_MAX_DIST + 2.5) {
      return {
        cabId: hits[0].object.userData.cabId,
        distance: hits[0].distance
      };
    }
    return null;
  }

  function raycastHotspotAtNdc(ndcX, ndcY) {
    if (!sceneApp.camera || !sceneApp.raycaster || sceneApp.hotspotMeshes.length === 0) {
      return null;
    }
    sceneApp.raycaster.setFromCamera({ x: ndcX, y: ndcY }, sceneApp.camera);
    const hits = sceneApp.raycaster.intersectObjects(sceneApp.hotspotMeshes, false);
    if (hits.length === 0 || hits[0].distance > INTERACT_MAX_DIST) return null;

    const top = hits[0];
    const cabHit = raycastCabinetAtNdc(ndcX, ndcY);
    // 禁止隔柜穿墙点击背面柜体上的操作热点
    if (
      cabHit &&
      cabHit.cabId !== top.object.userData.cabId &&
      cabHit.distance + 0.08 < top.distance
    ) {
      return null;
    }

    return {
      cabId: top.object.userData.cabId,
      partId: top.object.userData.partId,
      hotspotKey: top.object.userData.hotspotKey,
      distance: top.distance
    };
  }

  function lookupHotspotDescriptor(cabId, partId) {
    const RL = window.ALRoomLogic;
    const snap = sceneApp.snapshot;
    if (!RL || !snap || typeof RL.getCabinetHotspots !== "function") return null;
    const list = RL.getCabinetHotspots(cabId, snap.state, snap.derived);
    for (let i = 0; i < list.length; i++) {
      if (list[i].partId === partId) return list[i];
    }
    return null;
  }

  function setHoveredHotspotHighlight(key, tone) {
    if (sceneApp.hoveredHotspotKey && sceneApp.hoveredHotspotKey !== key) {
      const prev = sceneApp.hotspotRecords[sceneApp.hoveredHotspotKey];
      if (prev) {
        prev.fillMats.forEach(function (m) {
          m.opacity = 0;
        });
        prev.borders.forEach(function (b) {
          b.visible = false;
        });
      }
    }
    sceneApp.hoveredHotspotKey = key || null;
    if (!key) return;
    const rec = sceneApp.hotspotRecords[key];
    if (!rec) return;

    const colorHex =
      tone === "live"
        ? 0xf87171
        : tone === "warn"
        ? 0xfbbf24
        : tone === "dead"
        ? 0x94a3b8
        : 0x38bdf8;
    rec.fillMats.forEach(function (m) {
      m.color.setHex(colorHex);
      m.opacity = 0.22;
    });
    rec.borderMats.forEach(function (m) {
      m.color.setHex(colorHex);
    });
    rec.borders.forEach(function (b) {
      b.visible = true;
    });
  }

  function triggerHotspotAction(cabId, partId) {
    const RL = window.ALRoomLogic;
    if (!RL || typeof RL.executeCabinetHotspot !== "function") return null;
    return RL.executeCabinetHotspot(cabId, partId);
  }

  function formatMobileActionLabel(hsDesc) {
    if (!hsDesc) return "";
    const act = hsDesc.action || {};
    if (hsDesc.disabled) return "已退运闭锁";
    switch (hsDesc.partId) {
      case "breaker":
        return act.target === "open" ? "操作 · 分闸" : "操作 · 合闸";
      case "truck":
        return act.target === "test" ? "操作 · 摇试验位" : "操作 · 摇工作位";
      case "earth":
        return act.target === "closed" ? "操作 · 合地刀" : "操作 · 分地刀";
      case "door":
        return act.target ? "操作 · 开门" : "操作 · 关门";
      case "vsiKey":
        return String(act.op || "").indexOf("take_") === 0 ? "操作 · 取钥匙" : "操作 · 插钥匙";
      case "bztLink":
        return act.target ? "操作 · 投压板" : "操作 · 退压板";
      case "groundWire":
        return act.target ? "操作 · 挂地线" : "操作 · 拆地线";
      default:
        return "操作 · " + (hsDesc.partLabel || "开关");
    }
  }

  function syncMobileActionButton(centerHsHit, centerHsDesc) {
    const dom = getDom();
    if (!dom.mobileActBtn) return;
    if (centerHsHit && centerHsDesc) {
      const label = formatMobileActionLabel(centerHsDesc);
      sceneApp.centerAimedHotspot = {
        cabId: centerHsHit.cabId,
        partId: centerHsHit.partId,
        label: label,
        tooltip: centerHsDesc.tooltip,
        tone: centerHsDesc.tone
      };
      if (dom.mobileActBtn.textContent !== label) {
        dom.mobileActBtn.textContent = label;
      }
      dom.mobileActBtn.setAttribute("aria-label", centerHsDesc.tooltip || label);
      dom.mobileActBtn.classList.toggle("is-live", centerHsDesc.tone === "live");
      dom.mobileActBtn.classList.toggle("is-warn", centerHsDesc.tone === "warn");
      dom.mobileActBtn.classList.toggle("is-dead", centerHsDesc.tone === "dead" || Boolean(centerHsDesc.disabled));
      dom.mobileActBtn.hidden = false;
    } else {
      sceneApp.centerAimedHotspot = null;
      dom.mobileActBtn.hidden = true;
    }
  }

  function raycastCenterHotspot() {
    let hit = raycastHotspotAtNdc(0, 0);
    if (hit) return hit;
    // 移动端/准星微小容差回退 (仅在中心点微偏几像素时吸附最近柜面部件，看向空走廊仍返回 null)
    const offsets = [
      [0.022, 0],
      [-0.022, 0],
      [0, 0.022],
      [0, -0.022]
    ];
    for (let i = 0; i < offsets.length; i++) {
      hit = raycastHotspotAtNdc(offsets[i][0], offsets[i][1]);
      if (hit) return hit;
    }
    return null;
  }

  function updateAimFeedback() {
    const dom = getDom();
    if (!dom.crosshair || !dom.aimPrompt) return;

    const centerHsHit = raycastCenterHotspot();
    const centerHsDesc = centerHsHit
      ? lookupHotspotDescriptor(centerHsHit.cabId, centerHsHit.partId)
      : null;
    syncMobileActionButton(centerHsHit, centerHsDesc);

    let hsHit = null;
    let pointerCabHit = null;
    let pointerFloorHit = null;

    if (sceneApp.pointerLocked) {
      hsHit = centerHsHit;
    } else if (sceneApp.pointerInsideCanvas && !sceneApp.dragging) {
      hsHit = raycastHotspotAtNdc(sceneApp.pointerNdc.x, sceneApp.pointerNdc.y);
      pointerCabHit = raycastCabinetAtNdc(sceneApp.pointerNdc.x, sceneApp.pointerNdc.y);
      pointerFloorHit = raycastFloorAtNdc(sceneApp.pointerNdc.x, sceneApp.pointerNdc.y);
      if (!hsHit) {
        hsHit = centerHsHit;
      }
    } else {
      hsHit = centerHsHit;
    }

    const hsDesc =
      hsHit === centerHsHit
        ? centerHsDesc
        : hsHit
        ? lookupHotspotDescriptor(hsHit.cabId, hsHit.partId)
        : null;
    sceneApp.aimedHotspot = hsDesc
      ? {
          cabId: hsHit.cabId,
          partId: hsHit.partId,
          tooltip: hsDesc.tooltip,
          tone: hsDesc.tone
        }
      : null;
    sceneApp.aimedCabId = hsHit
      ? hsHit.cabId
      : pointerCabHit
      ? pointerCabHit.cabId
      : null;

    setHoveredHotspotHighlight(hsDesc ? hsHit.hotspotKey : null, hsDesc ? hsDesc.tone : null);
    dom.crosshair.classList.toggle("is-locked-target", Boolean(hsDesc));

    // 地面可步行预览环 (仅非锁定、未悬停开关部件、且指向走廊地面时显示)
    const showFloorPreview = Boolean(
      !sceneApp.pointerLocked &&
        sceneApp.pointerInsideCanvas &&
        !sceneApp.dragging &&
        !hsDesc &&
        pointerFloorHit &&
        (!pointerCabHit || pointerFloorHit.distance < pointerCabHit.distance)
    );
    if (sceneApp.floorHoverMarker) {
      if (showFloorPreview) {
        const pt = clampFloorDestination(pointerFloorHit.point.x, pointerFloorHit.point.z);
        sceneApp.floorHoverMarker.position.set(pt.x, 0.022, pt.z);
        sceneApp.floorHoverMarker.visible = true;
      } else {
        sceneApp.floorHoverMarker.visible = false;
      }
    }

    if (dom.canvasHost) {
      dom.canvasHost.classList.toggle("is-aiming", Boolean(hsDesc) && !sceneApp.dragging);
      dom.canvasHost.classList.toggle("is-floor-walkable", showFloorPreview);
    }

    if (hsDesc) {
      dom.aimPrompt.hidden = false;
      dom.aimPrompt.textContent = hsDesc.tooltip;
      if (sceneApp.hoverRing && window.ALRoomLogic) {
        const p = window.ALRoomLogic.getCabinetPlacement(hsHit.cabId);
        if (p) {
          sceneApp.hoverRing.visible = true;
          positionFrontBar(sceneApp.hoverRing, p, 0.24);
        }
      }
      return;
    }

    dom.aimPrompt.hidden = true;
    if (sceneApp.hoverRing) sceneApp.hoverRing.visible = false;
  }

  function handleCanvasClickAtNdc(nx, ny) {
    const hsHit = raycastHotspotAtNdc(nx, ny);
    const cabHit = raycastCabinetAtNdc(nx, ny);
    const floorHit = raycastFloorAtNdc(nx, ny);

    // 1. 优先响应柜面物理机构热点（直接合分闸、摇手车、接地刀、开门、2选1锁芯、BZTLINK压板）
    if (hsHit && (!floorHit || hsHit.distance <= floorHit.distance + 0.1)) {
      triggerHotspotAction(hsHit.cabId, hsHit.partId);
      return;
    }
    // 2. 点击柜体空白处仅静默同步底部就地控制区，不在 3D 画面上弹出遮挡浮窗
    if (cabHit && (!floorHit || cabHit.distance <= floorHit.distance + 0.1)) {
      if (window.ALAppBridge) {
        window.ALAppBridge.selectCabinet(cabHit.cabId, { source: "3d" });
      }
      return;
    }
    // 3. 点击通道地面或胶垫平滑步行前往
    if (floorHit) {
      startFloorWalk(floorHit.point.x, floorHit.point.z);
    }
  }

  function resetVirtualJoystick() {
    const joy = sceneApp.joystick;
    joy.mode = null;
    joy.id = null;
    joy.nx = 0;
    joy.ny = 0;
    const dom = getDom();
    if (dom.joystickZone) dom.joystickZone.classList.remove("is-active");
    if (dom.joystickKnob) dom.joystickKnob.style.transform = "translate3d(0px, 0px, 0px)";
  }

  function updateVirtualJoystickPoint(clientX, clientY) {
    const joy = sceneApp.joystick;
    const dx = clientX - joy.cx;
    const dy = clientY - joy.cy;
    const dist = Math.hypot(dx, dy);
    const maxR = Math.max(18, joy.maxR || 33);
    const clamped = Math.min(dist, maxR);
    const visDx = dist > 0.0001 ? (dx / dist) * clamped : 0;
    const visDy = dist > 0.0001 ? (dy / dist) * clamped : 0;

    const dom = getDom();
    if (dom.joystickKnob) {
      dom.joystickKnob.style.transform =
        "translate3d(" + visDx.toFixed(1) + "px, " + visDy.toFixed(1) + "px, 0)";
    }

    const deadzone = 0.12;
    const norm = clamped / maxR;
    if (norm <= deadzone || dist <= 0.0001) {
      joy.nx = 0;
      joy.ny = 0;
      return;
    }
    const scaled = (norm - deadzone) / (1 - deadzone);
    joy.nx = (dx / dist) * scaled;
    joy.ny = (dy / dist) * scaled;
    sceneApp.glide = null;
    cancelFloorWalk();
  }

  function bindCanvasInteractionEvents(host) {
    // 阻止右键菜单以便支持右键顺滑拖转视角
    host.addEventListener("contextmenu", function (e) {
      e.preventDefault();
    });

    function startLookDrag(mode, id, pointerType, button, clientX, clientY) {
      sceneApp.lookMode = mode;
      sceneApp.lookPointerId = mode === "pointer" ? id : null;
      sceneApp.lookTouchId = mode === "touch" ? id : null;
      sceneApp.lookPointerType = pointerType || "mouse";
      sceneApp.dragging = true;
      sceneApp.dragButton = button;
      sceneApp.dragStartX = clientX;
      sceneApp.dragStartY = clientY;
      sceneApp.dragLastX = clientX;
      sceneApp.dragLastY = clientY;
      sceneApp.dragMovedDist = 0;
      sceneApp.glide = null;
      host.classList.add("is-dragging");
    }

    function moveLookDrag(clientX, clientY) {
      const dx = clientX - sceneApp.dragLastX;
      const dy = clientY - sceneApp.dragLastY;
      sceneApp.dragLastX = clientX;
      sceneApp.dragLastY = clientY;
      sceneApp.dragMovedDist += Math.hypot(dx, dy);

      const isTouch = sceneApp.lookPointerType === "touch";
      const yawSens = isTouch ? 0.0044 : DRAG_LOOK_SENSITIVITY;
      const pitchSens = isTouch ? 0.0038 : DRAG_LOOK_SENSITIVITY;
      sceneApp.targetYawRad = normalizeAngle(sceneApp.targetYawRad - dx * yawSens);
      sceneApp.targetPitchRad = clamp(
        sceneApp.targetPitchRad - dy * pitchSens,
        MIN_PITCH,
        MAX_PITCH
      );
    }

    function endLookDrag(clientX, clientY, allowClick) {
      const isTouch = sceneApp.lookPointerType === "touch";
      const tapThreshold = isTouch ? 10 : 5;
      const wasTap = allowClick && sceneApp.dragButton === 0 && sceneApp.dragMovedDist < tapThreshold;
      sceneApp.lookMode = null;
      sceneApp.lookPointerId = null;
      sceneApp.lookTouchId = null;
      sceneApp.dragging = false;
      sceneApp.dragButton = -1;
      host.classList.remove("is-dragging");

      if (wasTap) {
        const rect = host.getBoundingClientRect();
        if (
          rect.width > 0 &&
          rect.height > 0 &&
          clientX >= rect.left &&
          clientX <= rect.right &&
          clientY >= rect.top &&
          clientY <= rect.bottom
        ) {
          const nx = ((clientX - rect.left) / rect.width) * 2 - 1;
          const ny = -((clientY - rect.top) / rect.height) * 2 + 1;
          handleCanvasClickAtNdc(nx, ny);
        }
      }
    }

    // 统一 Pointer Events：支持桌面鼠标拖转与手机多指独立拖拽环视 (与左下角摇杆互不干扰)
    host.addEventListener("pointerdown", function (e) {
      const isMouse = e.pointerType === "mouse";
      if (isMouse && e.button !== 0 && e.button !== 2) return;
      focusCanvasHost();

      if (sceneApp.pointerLocked) {
        if (e.button === 0) {
          const hsHit = raycastHotspotAtNdc(0, 0);
          if (hsHit) {
            triggerHotspotAction(hsHit.cabId, hsHit.partId);
          } else {
            const cabHit = raycastCabinetAtNdc(0, 0);
            if (cabHit && window.ALAppBridge) {
              window.ALAppBridge.selectCabinet(cabHit.cabId, { source: "3d" });
            }
          }
        }
        return;
      }

      if (sceneApp.joystick.mode === "pointer" && e.pointerId === sceneApp.joystick.id) return;
      if (sceneApp.lookMode !== null) return;

      startLookDrag(
        "pointer",
        e.pointerId,
        e.pointerType || "mouse",
        isMouse ? e.button : 0,
        e.clientX,
        e.clientY
      );
    });

    window.addEventListener("pointermove", function (e) {
      if (!sceneApp.running) return;
      if (sceneApp.pointerLocked) return;

      if (e.pointerType === "mouse") {
        const rect = host.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          sceneApp.pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
          sceneApp.pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
        }
      }

      if (sceneApp.lookMode === "pointer" && e.pointerId === sceneApp.lookPointerId) {
        moveLookDrag(e.clientX, e.clientY);
      }
    });

    window.addEventListener("pointerup", function (e) {
      if (sceneApp.lookMode === "pointer" && e.pointerId === sceneApp.lookPointerId) {
        endLookDrag(e.clientX, e.clientY, true);
      }
    });

    window.addEventListener("pointercancel", function (e) {
      if (sceneApp.lookMode === "pointer" && e.pointerId === sceneApp.lookPointerId) {
        endLookDrag(e.clientX, e.clientY, false);
      }
    });

    // Mouse Events 兼容路径 (Pointer Lock 环视 + 未触发 PointerEvent 的脚本合成鼠标事件)
    host.addEventListener("mousedown", function (e) {
      if (e.button !== 0 && e.button !== 2) return;
      if (sceneApp.pointerLocked) return;
      if (sceneApp.lookMode !== null) return;
      focusCanvasHost();
      startLookDrag("mouse", null, "mouse", e.button, e.clientX, e.clientY);
    });

    window.addEventListener("mousemove", function (e) {
      if (!sceneApp.running) return;
      if (sceneApp.pointerLocked) {
        sceneApp.glide = null;
        // 钳制 Chrome/Windows Pointer Lock 偶发尖峰跳变，确保 FPS 自由视角顺滑跟手
        const mx = clamp(e.movementX || 0, -POINTER_LOCK_SPIKE_CLAMP, POINTER_LOCK_SPIKE_CLAMP);
        const my = clamp(e.movementY || 0, -POINTER_LOCK_SPIKE_CLAMP, POINTER_LOCK_SPIKE_CLAMP);
        sceneApp.targetYawRad = normalizeAngle(
          sceneApp.targetYawRad - mx * POINTER_LOCK_SENSITIVITY
        );
        sceneApp.targetPitchRad = clamp(
          sceneApp.targetPitchRad - my * POINTER_LOCK_SENSITIVITY,
          MIN_PITCH,
          MAX_PITCH
        );
        return;
      }

      const rect = host.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        sceneApp.pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        sceneApp.pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      }

      if (sceneApp.lookMode === "mouse") {
        moveLookDrag(e.clientX, e.clientY);
      }
    });

    window.addEventListener("mouseup", function (e) {
      if (sceneApp.lookMode === "mouse") {
        endLookDrag(e.clientX, e.clientY, true);
      }
    });

    // Touch Events 多指兼容路径 (供不支持或未合成 PointerEvent 的触控事件使用，支持左手摇杆同时右手拖转视角)
    host.addEventListener(
      "touchstart",
      function (e) {
        if (sceneApp.lookMode !== null) return;
        for (let i = 0; i < e.changedTouches.length; i++) {
          const t = e.changedTouches[i];
          if (sceneApp.joystick.mode === "touch" && t.identifier === sceneApp.joystick.id) {
            continue;
          }
          startLookDrag("touch", t.identifier, "touch", 0, t.clientX, t.clientY);
          break;
        }
      },
      { passive: true }
    );

    window.addEventListener(
      "touchmove",
      function (e) {
        if (sceneApp.lookMode !== "touch") return;
        for (let i = 0; i < e.touches.length; i++) {
          const t = e.touches[i];
          if (t.identifier === sceneApp.lookTouchId) {
            moveLookDrag(t.clientX, t.clientY);
            break;
          }
        }
      },
      { passive: true }
    );

    window.addEventListener(
      "touchend",
      function (e) {
        if (sceneApp.lookMode !== "touch") return;
        for (let i = 0; i < e.changedTouches.length; i++) {
          const t = e.changedTouches[i];
          if (t.identifier === sceneApp.lookTouchId) {
            endLookDrag(t.clientX, t.clientY, true);
            break;
          }
        }
      },
      { passive: true }
    );

    window.addEventListener(
      "touchcancel",
      function (e) {
        if (sceneApp.lookMode !== "touch") return;
        for (let i = 0; i < e.changedTouches.length; i++) {
          const t = e.changedTouches[i];
          if (t.identifier === sceneApp.lookTouchId) {
            endLookDrag(t.clientX, t.clientY, false);
            break;
          }
        }
      },
      { passive: true }
    );

    // 鼠标滚轮前后平滑漫游 (拦截页面滚动)
    host.addEventListener(
      "wheel",
      function (e) {
        if (!sceneApp.running || !sceneApp.snapshot || sceneApp.snapshot.viewMode !== "3d") return;
        e.preventDefault();
        focusCanvasHost();
        sceneApp.glide = null;
        cancelFloorWalk();
        const rawDelta = e.deltaMode === 1 ? e.deltaY * 28 : e.deltaY;
        const step = clamp(-rawDelta * 0.024, -2.4, 2.4);
        sceneApp.wheelImpulse = clamp(sceneApp.wheelImpulse + step * 2.9, -7.2, 7.2);
      },
      { passive: false }
    );

    host.addEventListener("mouseenter", function () {
      sceneApp.pointerInsideCanvas = true;
    });
    host.addEventListener("mouseleave", function () {
      sceneApp.pointerInsideCanvas = false;
    });

    document.addEventListener("pointerlockchange", function () {
      const locked = document.pointerLockElement === host;
      sceneApp.pointerLocked = locked;
      const dom = getDom();
      if (dom.pointerLockBtn) {
        dom.pointerLockBtn.setAttribute("aria-pressed", locked ? "true" : "false");
        dom.pointerLockBtn.classList.toggle("is-active", locked);
        dom.pointerLockBtn.textContent = locked ? "退出自由视角 (Esc)" : "自由视角 (锁定)";
      }
    });
  }

  // ==================== 渲染循环 (仅在 3D 视图与页面可见时运行) ====================

  function startRenderLoop() {
    if (sceneApp.running || !sceneApp.initialized || sceneApp.webglFailed) return;
    sceneApp.running = true;
    sceneApp.lastTimeMs = performance.now();
    sceneApp.rafId = requestAnimationFrame(tick);
  }

  function stopRenderLoop() {
    sceneApp.running = false;
    if (sceneApp.rafId !== null) {
      cancelAnimationFrame(sceneApp.rafId);
      sceneApp.rafId = null;
    }
    sceneApp.keysDown = {};
    sceneApp.velX = 0;
    sceneApp.velZ = 0;
    sceneApp.yawVel = 0;
    sceneApp.wheelImpulse = 0;
    sceneApp.lookMode = null;
    sceneApp.lookPointerId = null;
    sceneApp.lookTouchId = null;
    sceneApp.dragging = false;
    sceneApp.dragButton = -1;
    resetVirtualJoystick();
    cancelFloorWalk();
    setHoveredHotspotHighlight(null, null);
  }

  function tick(nowMs) {
    if (!sceneApp.running) return;
    sceneApp.rafId = requestAnimationFrame(tick);

    if (document.hidden) {
      sceneApp.lastTimeMs = nowMs;
      return;
    }

    const dt = Math.min(0.05, Math.max(0.001, (nowMs - sceneApp.lastTimeMs) / 1000));
    sceneApp.lastTimeMs = nowMs;

    const RL = window.ALRoomLogic;

    // 1. 复位/定位平滑插值
    if (sceneApp.glide) {
      const g = sceneApp.glide;
      const p = clamp((nowMs - g.startTime) / g.duration, 0, 1);
      const e = easeOutCubic(p);
      sceneApp.playerPos.x = g.fromPos.x + (g.toPos.x - g.fromPos.x) * e;
      sceneApp.playerPos.y = g.fromPos.y + (g.toPos.y - g.fromPos.y) * e;
      sceneApp.playerPos.z = g.fromPos.z + (g.toPos.z - g.fromPos.z) * e;
      sceneApp.yawRad = lerpAngle(g.fromYaw, g.toYaw, e);
      sceneApp.pitchRad = g.fromPitch + (g.toPitch - g.fromPitch) * e;
      sceneApp.targetYawRad = sceneApp.yawRad;
      sceneApp.targetPitchRad = sceneApp.pitchRad;
      if (p >= 1) {
        sceneApp.glide = null;
      }
    } else {
      // 2. 自由漫游物理驱动 + 临界阻尼视角微平滑
      const k = sceneApp.keysDown;
      const joy = sceneApp.joystick;

      let turnDir = 0;
      if (k.KeyQ || k.ArrowLeft) turnDir += 1;
      if (k.KeyE || k.ArrowRight) turnDir -= 1;

      const targetYawVel = turnDir * PLAYER_TURN_SPEED;
      const yawLerp = REDUCED_MOTION ? 1 : 1 - Math.exp(-16 * dt);
      sceneApp.yawVel += (targetYawVel - sceneApp.yawVel) * yawLerp;
      if (Math.abs(sceneApp.yawVel) > 0.002) {
        sceneApp.targetYawRad = normalizeAngle(sceneApp.targetYawRad + sceneApp.yawVel * dt);
      } else {
        sceneApp.yawVel = 0;
      }

      // 响应极快且无锯齿抖动的鼠标视角微平滑 (1 - exp(-36*dt))
      const lookAlpha = REDUCED_MOTION ? 1 : 1 - Math.exp(-36 * dt);
      sceneApp.yawRad = lerpAngle(sceneApp.yawRad, sceneApp.targetYawRad, lookAlpha);
      sceneApp.pitchRad += (sceneApp.targetPitchRad - sceneApp.pitchRad) * lookAlpha;

      let keyF = 0;
      let keyR = 0;
      if (k.KeyW || k.ArrowUp) keyF += 1;
      if (k.KeyS || k.ArrowDown) keyF -= 1;
      if (k.KeyD) keyR += 1;
      if (k.KeyA) keyR -= 1;

      const joyF = -joy.ny;
      const joyR = joy.nx;
      const joyMag = Math.hypot(joyF, joyR);

      const manualInput =
        keyF !== 0 || keyR !== 0 || joyMag > 0.001 || Math.abs(sceneApp.wheelImpulse) > 0.03;
      if (manualInput && sceneApp.walkTarget) {
        cancelFloorWalk();
      }

      const fwdX = -Math.sin(sceneApp.yawRad);
      const fwdZ = -Math.cos(sceneApp.yawRad);
      const rightX = Math.cos(sceneApp.yawRad);
      const rightZ = -Math.sin(sceneApp.yawRad);

      let targetVx = 0;
      let targetVz = 0;

      if (keyF !== 0 || keyR !== 0) {
        const mag = Math.hypot(keyF, keyR);
        keyF /= mag;
        keyR /= mag;
        const speed = k.ShiftLeft || k.ShiftRight ? PLAYER_SPRINT_SPEED : PLAYER_WALK_SPEED;
        targetVx += (fwdX * keyF + rightX * keyR) * speed;
        targetVz += (fwdZ * keyF + rightZ * keyR) * speed;
      } else if (joyMag > 0.001) {
        const clampedMag = Math.min(1, joyMag);
        const unitF = joyF / joyMag;
        const unitR = joyR / joyMag;
        // 比例摇杆速度：轻推精细对位，推至外圈平滑提速至快步漫游
        const joySpeed = clampedMag * (PLAYER_WALK_SPEED + 1.05 * clampedMag);
        targetVx += (fwdX * unitF + rightX * unitR) * joySpeed;
        targetVz += (fwdZ * unitF + rightZ * unitR) * joySpeed;
      }

      if (Math.abs(sceneApp.wheelImpulse) > 0.02) {
        targetVx += fwdX * sceneApp.wheelImpulse;
        targetVz += fwdZ * sceneApp.wheelImpulse;
        sceneApp.wheelImpulse *= Math.exp(-7.5 * dt);
        if (Math.abs(sceneApp.wheelImpulse) < 0.02) sceneApp.wheelImpulse = 0;
      }

      if (sceneApp.walkTarget) {
        const wps = sceneApp.walkTarget.waypoints;
        const curWp = wps && wps.length > 0 ? wps[0] : sceneApp.walkTarget;
        const dx = curWp.x - sceneApp.playerPos.x;
        const dz = curWp.z - sceneApp.playerPos.z;
        const dist = Math.hypot(dx, dz);
        const isFinal = !wps || wps.length <= 1;
        const arriveRadius = isFinal ? 0.16 : 0.3;
        if (dist < arriveRadius) {
          if (!isFinal) {
            wps.shift();
          } else {
            cancelFloorWalk();
          }
        }
        if (sceneApp.walkTarget) {
          const nextWp =
            sceneApp.walkTarget.waypoints && sceneApp.walkTarget.waypoints.length > 0
              ? sceneApp.walkTarget.waypoints[0]
              : sceneApp.walkTarget;
          const ndx = nextWp.x - sceneApp.playerPos.x;
          const ndz = nextWp.z - sceneApp.playerPos.z;
          const ndist = Math.hypot(ndx, ndz);
          if (ndist >= 0.02) {
            const finalDist = Math.hypot(
              sceneApp.walkTarget.x - sceneApp.playerPos.x,
              sceneApp.walkTarget.z - sceneApp.playerPos.z
            );
            const approachSpeed = Math.min(FLOOR_WALK_SPEED, Math.max(1.1, finalDist * 3.8));
            targetVx = (ndx / ndist) * approachSpeed;
            targetVz = (ndz / ndist) * approachSpeed;
          }
        }
      }

      const velLerp = REDUCED_MOTION ? 1 : 1 - Math.exp(-13 * dt);
      sceneApp.velX += (targetVx - sceneApp.velX) * velLerp;
      sceneApp.velZ += (targetVz - sceneApp.velZ) * velLerp;

      if (Math.hypot(sceneApp.velX, sceneApp.velZ) > 0.015) {
        const prevX = sceneApp.playerPos.x;
        const prevZ = sceneApp.playerPos.z;
        const nextPos = {
          x: prevX + sceneApp.velX * dt,
          y: sceneApp.playerPos.y,
          z: prevZ + sceneApp.velZ * dt
        };
        const resolved = RL
          ? RL.resolveMovement(sceneApp.playerPos, nextPos, undefined, { mode: "walk" })
          : nextPos;
        const actualDx = resolved.x - prevX;
        const actualDz = resolved.z - prevZ;
        sceneApp.playerPos.x = resolved.x;
        sceneApp.playerPos.z = resolved.z;

        if (Math.abs(actualDx) < Math.abs(sceneApp.velX * dt) * 0.25) sceneApp.velX *= 0.2;
        if (Math.abs(actualDz) < Math.abs(sceneApp.velZ * dt) * 0.25) sceneApp.velZ *= 0.2;

        const actualStep = Math.hypot(actualDx, actualDz);
        if (actualStep > 0.0005) {
          sceneApp.walkBobPhase += actualStep * 4.2;
        }

        if (sceneApp.walkTarget) {
          if (actualStep < 0.008) {
            sceneApp.walkTarget.stuckTime += dt;
            if (sceneApp.walkTarget.stuckTime > 0.35) {
              cancelFloorWalk();
            }
          } else {
            sceneApp.walkTarget.stuckTime = 0;
          }
        }
      } else {
        sceneApp.velX = 0;
        sceneApp.velZ = 0;
      }
    }

    syncCameraTransform();

    if (sceneApp.walkDestMarker && sceneApp.walkDestMarker.group.visible && !REDUCED_MOTION) {
      const ws = 0.92 + Math.sin(nowMs * 0.008) * 0.14;
      sceneApp.walkDestMarker.ring.scale.set(ws, ws, 1);
    }

    // 3. 柜门开合与 HVX 手车摇进摇出平滑动画
    const animRate = REDUCED_MOTION ? 1 : Math.min(1, dt * 8.5);
    const ids = Object.keys(sceneApp.cabinetRecords);
    for (let i = 0; i < ids.length; i++) {
      const rec = sceneApp.cabinetRecords[ids[i]];
      if (Math.abs(rec.currentDoorAngle - rec.targetDoorAngle) > 0.002) {
        rec.currentDoorAngle += (rec.targetDoorAngle - rec.currentDoorAngle) * animRate;
        rec.doorPivot.rotation.y = rec.currentDoorAngle;
      }
      if (Math.abs(rec.currentTruckRatio - rec.targetTruckRatio) > 0.002) {
        rec.currentTruckRatio += (rec.targetTruckRatio - rec.currentTruckRatio) * animRate;
        rec.truckGroup.position.z =
          rec.truckTestZ + (rec.truckWorkZ - rec.truckTestZ) * rec.currentTruckRatio;
      }
    }

    // 4. 操作票目标信标柔和呼吸动画
    if (sceneApp.targetBeacon && sceneApp.targetBeacon.group.visible && !REDUCED_MOTION) {
      sceneApp.targetBeacon.cone.position.y = 2.66 + Math.sin(nowMs * 0.005) * 0.08;
      sceneApp.targetBeacon.cone.rotation.y += dt * 1.4;
      const s = 0.94 + Math.sin(nowMs * 0.005) * 0.1;
      sceneApp.targetBeacon.ring.scale.set(s, s, 1);
    }

    // 5. 更新柜面物理部件准星高亮与单行提示
    updateAimFeedback();

    sceneApp.renderer.render(sceneApp.scene, sceneApp.camera);
  }

  // ==================== 全局 DOM 事件绑定与桥接启动 ====================

  function focusCanvasHost() {
    const dom = getDom();
    if (!dom.canvasHost) return;
    try {
      dom.canvasHost.focus({ preventScroll: true });
    } catch (e) {
      dom.canvasHost.focus();
    }
  }

  function isTypingTarget(el) {
    if (!el) return false;
    const tag = el.tagName;
    if (tag === "TEXTAREA" || el.isContentEditable) return true;
    if (tag === "INPUT") {
      const t = String(el.type || "text").toLowerCase();
      return (
        t !== "radio" &&
        t !== "checkbox" &&
        t !== "button" &&
        t !== "submit" &&
        t !== "reset" &&
        t !== "range"
      );
    }
    return false;
  }

  function resolveNavCode(e) {
    if (e.code) return e.code;
    const k = String(e.key || "").toLowerCase();
    if (k === "w") return "KeyW";
    if (k === "a") return "KeyA";
    if (k === "s") return "KeyS";
    if (k === "d") return "KeyD";
    if (k === "q") return "KeyQ";
    if (k === "e") return "KeyE";
    if (k === "f") return "KeyF";
    if (k === "m") return "KeyM";
    if (k === " ") return "Space";
    if (k === "escape") return "Escape";
    return e.key || "";
  }

  function getFullscreenElement() {
    return document.fullscreenElement || document.webkitFullscreenElement || null;
  }

  function requestElementFullscreen(el) {
    if (!el) return null;
    if (typeof el.requestFullscreen === "function") {
      return el.requestFullscreen();
    }
    if (typeof el.webkitRequestFullscreen === "function") {
      return el.webkitRequestFullscreen();
    }
    return null;
  }

  function exitDocumentFullscreen() {
    if (typeof document.exitFullscreen === "function") {
      return document.exitFullscreen();
    }
    if (typeof document.webkitExitFullscreen === "function") {
      return document.webkitExitFullscreen();
    }
    return null;
  }

  function syncFullscreenButtonUi() {
    const dom = getDom();
    const fsEl = getFullscreenElement();
    const isNativeFs = Boolean(dom.roomStage && fsEl === dom.roomStage);
    const active = isNativeFs || sceneApp.expanded;
    if (dom.roomStage) {
      dom.roomStage.classList.toggle("is-expanded", sceneApp.expanded && !isNativeFs);
    }
    if (document.body) {
      document.body.classList.toggle("room-3d-fs-lock", sceneApp.expanded && !isNativeFs);
    }
    if (dom.fullscreenBtn) {
      dom.fullscreenBtn.setAttribute("aria-pressed", active ? "true" : "false");
      dom.fullscreenBtn.classList.toggle("is-active", active);
      dom.fullscreenBtn.textContent = active ? "退出全屏" : "全屏";
    }
    if (dom.exitFsBtn) {
      dom.exitFsBtn.hidden = !active;
    }
    setTimeout(resizeRenderer, 40);
    setTimeout(resizeRenderer, 220);
  }

  function exitFullscreenMode() {
    const dom = getDom();
    const fsEl = getFullscreenElement();
    const isNativeFs = Boolean(dom.roomStage && fsEl === dom.roomStage);
    sceneApp.expanded = false;
    if (isNativeFs || fsEl) {
      try {
        const p = exitDocumentFullscreen();
        if (p && typeof p.catch === "function") {
          p.catch(function () {});
        }
      } catch (err) {
        // ignore
      }
    }
    syncFullscreenButtonUi();
    focusCanvasHost();
    return false;
  }

  function toggleFullscreenMode() {
    const dom = getDom();
    if (!dom.roomStage) return false;
    const isNativeFs = getFullscreenElement() === dom.roomStage;

    if (isNativeFs || sceneApp.expanded) {
      return exitFullscreenMode();
    }

    sceneApp.expanded = true;
    syncFullscreenButtonUi();
    try {
      const p = requestElementFullscreen(dom.roomStage);
      if (p && typeof p.catch === "function") {
        p.catch(function () {
          syncFullscreenButtonUi();
        });
      }
    } catch (err) {
      syncFullscreenButtonUi();
    }
    focusCanvasHost();
    return true;
  }

  function bindGlobalUiEvents() {
    const dom = getDom();

    // 2D / 3D 视图切换单选组
    [dom.view2dRadio, dom.view3dRadio].forEach(function (radio) {
      if (!radio) return;
      radio.addEventListener("change", function () {
        if (!radio.checked || !window.ALAppBridge) return;
        window.ALAppBridge.setViewMode(radio.value);
        if (radio.value === "3d") {
          focusCanvasHost();
        }
      });
    });

    if (dom.fullscreenBtn) {
      dom.fullscreenBtn.addEventListener("click", function (e) {
        e.stopPropagation();
        toggleFullscreenMode();
      });
    }

    if (dom.exitFsBtn) {
      ["pointerdown", "mousedown", "touchstart", "touchend"].forEach(function (evName) {
        dom.exitFsBtn.addEventListener(
          evName,
          function (e) {
            e.stopPropagation();
          },
          { passive: true }
        );
      });
      dom.exitFsBtn.addEventListener("click", function (e) {
        e.preventDefault();
        e.stopPropagation();
        exitFullscreenMode();
      });
    }

    function handleFullscreenChange() {
      const d = getDom();
      const fsEl = getFullscreenElement();
      if (d.roomStage && fsEl !== d.roomStage) {
        sceneApp.expanded = false;
      }
      syncFullscreenButtonUi();
    }

    document.addEventListener("fullscreenchange", handleFullscreenChange);
    document.addEventListener("webkitfullscreenchange", handleFullscreenChange);
    document.addEventListener("fullscreenerror", syncFullscreenButtonUi);
    document.addEventListener("webkitfullscreenerror", syncFullscreenButtonUi);

    // 任意下拉框选完或工作区按钮点击后自动归还焦点，确保 WASD 持续响应
    document.addEventListener("change", function (e) {
      if (!sceneApp.snapshot || sceneApp.snapshot.viewMode !== "3d") return;
      if (e.target && e.target.tagName === "SELECT") {
        e.target.blur();
        focusCanvasHost();
      }
    });

    document.addEventListener("click", function (e) {
      if (!sceneApp.snapshot || sceneApp.snapshot.viewMode !== "3d") return;
      const btn = e.target && e.target.closest ? e.target.closest("button") : null;
      if (btn && (!dom.roomStage || !dom.roomStage.contains(btn))) {
        setTimeout(focusCanvasHost, 0);
      }
    });

    if (dom.fallbackBtn) {
      dom.fallbackBtn.addEventListener("click", function () {
        if (window.ALAppBridge) window.ALAppBridge.setViewMode("2d");
      });
    }

    // 鼠标锁定 FPS 自由视角切换
    if (dom.pointerLockBtn) {
      dom.pointerLockBtn.addEventListener("click", function () {
        if (!dom.canvasHost) return;
        if (sceneApp.pointerLocked) {
          exitPointerLockIfActive();
        } else if (dom.canvasHost.requestPointerLock) {
          dom.canvasHost.requestPointerLock();
        }
        focusCanvasHost();
      });
    }

    // 重置回配电室入口位置
    if (dom.resetViewBtn) {
      dom.resetViewBtn.addEventListener("click", function () {
        if (!sceneApp.roomConfig) return;
        glideToTarget(sceneApp.roomConfig.spawn);
        focusCanvasHost();
      });
    }

    // 移动端左下角 360° 虚拟摇杆 (独立多指跟踪，与右侧视角拖拽完全隔离)
    if (dom.joystickZone && dom.joystickBase && dom.joystickKnob) {
      const zone = dom.joystickZone;
      const base = dom.joystickBase;

      function initJoystickCenter() {
        const br = base.getBoundingClientRect();
        const kr = dom.joystickKnob.getBoundingClientRect();
        sceneApp.joystick.cx = br.left + br.width / 2;
        sceneApp.joystick.cy = br.top + br.height / 2;
        const knobHalf = kr.width > 0 ? kr.width / 2 : 23;
        sceneApp.joystick.maxR = Math.max(20, br.width / 2 - knobHalf);
      }

      zone.addEventListener("pointerdown", function (e) {
        e.stopPropagation();
        e.preventDefault();
        if (sceneApp.joystick.mode !== null) return;
        focusCanvasHost();
        initJoystickCenter();
        sceneApp.joystick.mode = "pointer";
        sceneApp.joystick.id = e.pointerId;
        zone.classList.add("is-active");
        if (typeof zone.setPointerCapture === "function") {
          try {
            zone.setPointerCapture(e.pointerId);
          } catch (err) {
            // ignore synthetic pointerId capture errors
          }
        }
        updateVirtualJoystickPoint(e.clientX, e.clientY);
      });

      function onJoyPointerMove(e) {
        if (sceneApp.joystick.mode !== "pointer" || e.pointerId !== sceneApp.joystick.id) return;
        e.stopPropagation();
        updateVirtualJoystickPoint(e.clientX, e.clientY);
      }

      function onJoyPointerEnd(e) {
        if (sceneApp.joystick.mode !== "pointer" || e.pointerId !== sceneApp.joystick.id) return;
        e.stopPropagation();
        resetVirtualJoystick();
      }

      zone.addEventListener("pointermove", onJoyPointerMove);
      zone.addEventListener("pointerup", onJoyPointerEnd);
      zone.addEventListener("pointercancel", onJoyPointerEnd);
      window.addEventListener("pointermove", onJoyPointerMove);
      window.addEventListener("pointerup", onJoyPointerEnd);
      window.addEventListener("pointercancel", onJoyPointerEnd);

      zone.addEventListener(
        "touchstart",
        function (e) {
          e.stopPropagation();
          if (sceneApp.joystick.mode !== null) return;
          if (e.cancelable) e.preventDefault();
          const t = e.changedTouches && e.changedTouches[0];
          if (!t) return;
          focusCanvasHost();
          initJoystickCenter();
          sceneApp.joystick.mode = "touch";
          sceneApp.joystick.id = t.identifier;
          zone.classList.add("is-active");
          updateVirtualJoystickPoint(t.clientX, t.clientY);
        },
        { passive: false }
      );

      function onJoyTouchMove(e) {
        if (sceneApp.joystick.mode !== "touch") return;
        for (let i = 0; i < e.touches.length; i++) {
          const t = e.touches[i];
          if (t.identifier === sceneApp.joystick.id) {
            e.stopPropagation();
            if (e.cancelable) e.preventDefault();
            updateVirtualJoystickPoint(t.clientX, t.clientY);
            break;
          }
        }
      }

      function onJoyTouchEnd(e) {
        if (sceneApp.joystick.mode !== "touch") return;
        for (let i = 0; i < e.changedTouches.length; i++) {
          if (e.changedTouches[i].identifier === sceneApp.joystick.id) {
            e.stopPropagation();
            resetVirtualJoystick();
            break;
          }
        }
      }

      zone.addEventListener("touchmove", onJoyTouchMove, { passive: false });
      zone.addEventListener("touchend", onJoyTouchEnd, { passive: true });
      zone.addEventListener("touchcancel", onJoyTouchEnd, { passive: true });
      window.addEventListener("touchmove", onJoyTouchMove, { passive: false });
      window.addEventListener("touchend", onJoyTouchEnd, { passive: true });
      window.addEventListener("touchcancel", onJoyTouchEnd, { passive: true });

      zone.addEventListener("mousedown", function (e) {
        e.stopPropagation();
      });
    }

    // 移动端右下角情景操作按钮 (点击直触瞄准部件，不触发视角拖拽)
    if (dom.mobileActBtn) {
      ["pointerdown", "mousedown", "touchstart", "touchend"].forEach(function (evName) {
        dom.mobileActBtn.addEventListener(
          evName,
          function (e) {
            e.stopPropagation();
          },
          { passive: true }
        );
      });
      dom.mobileActBtn.addEventListener("click", function (e) {
        e.preventDefault();
        e.stopPropagation();
        const target = sceneApp.centerAimedHotspot || raycastHotspotAtNdc(0, 0);
        if (target) {
          triggerHotspotAction(target.cabId, target.partId);
        }
      });
    }

    // 全局键盘自由漫游 (无条件识别物理 e.code，兼容中文输入法 e.key === "Process")
    window.addEventListener("keydown", function (e) {
      if (!sceneApp.snapshot || sceneApp.snapshot.viewMode !== "3d") return;
      const active = document.activeElement;
      if (isTypingTarget(active)) return;

      const code = resolveNavCode(e);

      if (active && active.tagName === "SELECT") {
        if (
          code === "KeyW" ||
          code === "KeyA" ||
          code === "KeyS" ||
          code === "KeyD" ||
          code === "KeyQ" ||
          code === "KeyE" ||
          code === "KeyF" ||
          code === "KeyM"
        ) {
          active.blur();
          focusCanvasHost();
        } else {
          return;
        }
      }

      if (
        code === "KeyW" ||
        code === "KeyA" ||
        code === "KeyS" ||
        code === "KeyD" ||
        code === "KeyQ" ||
        code === "KeyE" ||
        code === "ArrowUp" ||
        code === "ArrowDown" ||
        code === "ArrowLeft" ||
        code === "ArrowRight" ||
        code === "ShiftLeft" ||
        code === "ShiftRight"
      ) {
        if (code.indexOf("Arrow") === 0) {
          e.preventDefault();
          focusCanvasHost();
        }
        sceneApp.keysDown[code] = true;
        sceneApp.glide = null;
        if (code !== "ShiftLeft" && code !== "ShiftRight") {
          cancelFloorWalk();
        }
        return;
      }

      // F 或 空格 直接操作准星瞄准的柜面物理机构
      if (code === "KeyF" || code === "Space") {
        if (code === "Space") {
          e.preventDefault();
        }
        const hs = sceneApp.aimedHotspot || raycastHotspotAtNdc(0, 0);
        if (hs) {
          triggerHotspotAction(hs.cabId, hs.partId);
        }
        return;
      }

      if (code === "KeyM") {
        if (dom.canvasHost) {
          if (sceneApp.pointerLocked) exitPointerLockIfActive();
          else if (dom.canvasHost.requestPointerLock) dom.canvasHost.requestPointerLock();
        }
        return;
      }

      if (code === "Escape") {
        if (sceneApp.expanded || getFullscreenElement()) {
          exitFullscreenMode();
        }
      }
    });

    window.addEventListener("keyup", function (e) {
      const code = resolveNavCode(e);
      delete sceneApp.keysDown[code];
    });

    window.addEventListener("blur", function () {
      sceneApp.keysDown = {};
      sceneApp.lookMode = null;
      sceneApp.lookPointerId = null;
      sceneApp.lookTouchId = null;
      sceneApp.dragging = false;
      sceneApp.dragButton = -1;
      sceneApp.wheelImpulse = 0;
      resetVirtualJoystick();
    });
  }

  function bootstrap() {
    if (!window.ALAppBridge || !window.ALRoomLogic) return;
    bindGlobalUiEvents();

    window.ALAppBridge.onSync(function (snapshot) {
      syncSceneFromSnapshot(snapshot);
    });

    window.ALAppBridge.onFeedback(function (fb) {
      showToast(fb);
    });
  }

  // 对外暴露可控接口以便联动与自动化核验
  window.ALRoom3D = {
    isReady: function () {
      return sceneApp.initialized;
    },
    isRunning: function () {
      return sceneApp.running;
    },
    getCameraState: function () {
      return {
        x: Number(sceneApp.playerPos.x.toFixed(3)),
        y: Number(sceneApp.playerPos.y.toFixed(3)),
        z: Number(sceneApp.playerPos.z.toFixed(3)),
        yawRad: Number(sceneApp.yawRad.toFixed(4)),
        pitchRad: Number(sceneApp.pitchRad.toFixed(4))
      };
    },
    setCameraState: function (pos, yawRad, pitchRad) {
      if (pos && window.ALRoomLogic) {
        const safe = window.ALRoomLogic.resolveMovement(sceneApp.playerPos, pos);
        sceneApp.playerPos.x = safe.x;
        sceneApp.playerPos.z = safe.z;
      }
      if (typeof yawRad === "number") {
        const ny = normalizeAngle(yawRad);
        sceneApp.yawRad = ny;
        sceneApp.targetYawRad = ny;
      }
      if (typeof pitchRad === "number") {
        const np = clamp(pitchRad, MIN_PITCH, MAX_PITCH);
        sceneApp.pitchRad = np;
        sceneApp.targetPitchRad = np;
      }
      sceneApp.velX = 0;
      sceneApp.velZ = 0;
      sceneApp.yawVel = 0;
      sceneApp.wheelImpulse = 0;
      sceneApp.glide = null;
      cancelFloorWalk();
      syncCameraTransform();
    },
    teleportToCabinet: function (cabId) {
      return teleportToCabinet(cabId);
    },
    getAimedHotspot: function () {
      return sceneApp.aimedHotspot;
    },
    getCenterAimedHotspot: function () {
      return sceneApp.centerAimedHotspot;
    },
    getJoystickState: function () {
      return {
        active: sceneApp.joystick.mode !== null,
        nx: Number(sceneApp.joystick.nx.toFixed(3)),
        ny: Number(sceneApp.joystick.ny.toFixed(3))
      };
    },
    getHotspotCount: function () {
      return Object.keys(sceneApp.hotspotRecords).length;
    },
    clickHotspot: function (cabId, partId) {
      return triggerHotspotAction(cabId, partId);
    },
    walkToPoint: function (x, z) {
      return startFloorWalk(x, z);
    },
    getWalkTarget: function () {
      return sceneApp.walkTarget
        ? { x: sceneApp.walkTarget.x, z: sceneApp.walkTarget.z }
        : null;
    },
    toggleFullscreen: function () {
      return toggleFullscreenMode();
    },
    exitFullscreen: function () {
      return exitFullscreenMode();
    },
    isExpanded: function () {
      const d = getDom();
      return Boolean(
        sceneApp.expanded || (d.roomStage && getFullscreenElement() === d.roomStage)
      );
    }
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bootstrap);
  } else {
    bootstrap();
  }
})();
