(function () {
  "use strict";

  const SVG_NS = "http://www.w3.org/2000/svg";

  function el(tag, attrs, text) {
    const node = document.createElementNS(SVG_NS, tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (attrs[k] !== undefined && attrs[k] !== null) {
          node.setAttribute(k, String(attrs[k]));
        }
      });
    }
    if (text !== undefined && text !== null) {
      node.textContent = String(text);
    }
    return node;
  }

  const COLORS = {
    live: "#c92a2a",
    liveFill: "#fff5f5",
    open: "#1b7a43",
    openFill: "#f2fbf5",
    vsi: "#0066b3",
    vsiFill: "#edf6fd",
    warn: "#b45309",
    warnFill: "#fffbeb",
    dead: "#94a3b8",
    boxStroke: "#94a3b8",
    boxFill: "#ffffff",
    textDark: "#0f1d2e",
    textMuted: "#52637a",
    airLive: "#0b7285",
    airDead: "#b0bec5"
  };

  function wireColor(isLive, isVsi) {
    if (!isLive) return COLORS.dead;
    return isVsi ? COLORS.vsi : COLORS.live;
  }

  function drawCabinetNode(svg, opts) {
    const g = el("g", {
      class:
        "sld-node" +
        (opts.selected ? " is-selected" : "") +
        (opts.highlighted ? " is-target" : ""),
      "data-cab-id": opts.id,
      tabindex: "0",
      role: "button",
      "aria-label": opts.code + " " + opts.title
    });

    const x = opts.cx - opts.w / 2;
    const y = opts.cy - opts.h / 2;

    let stroke = COLORS.boxStroke;
    let fill = COLORS.boxFill;
    if (opts.energizedOut) {
      stroke = opts.isVsi ? COLORS.vsi : COLORS.live;
      fill = opts.isVsi ? COLORS.vsiFill : COLORS.liveFill;
    } else if (opts.grounded || opts.keyLocked) {
      stroke = COLORS.warn;
      fill = COLORS.warnFill;
    }

    g.appendChild(
      el("rect", {
        class: "node-box",
        x: x,
        y: y,
        width: opts.w,
        height: opts.h,
        rx: 5,
        fill: fill,
        stroke: stroke,
        "stroke-width": opts.energizedOut ? 1.8 : 1.3
      })
    );

    const headerText = opts.subCode ? opts.code + "·" + opts.subCode : opts.code;
    g.appendChild(
      el(
        "text",
        {
          x: opts.cx,
          y: y + 15,
          "text-anchor": "middle",
          "font-size": "11.5",
          "font-weight": "700",
          fill: COLORS.textDark
        },
        headerText
      )
    );

    g.appendChild(
      el(
        "text",
        {
          x: opts.cx,
          y: y + 29,
          "text-anchor": "middle",
          "font-size": "10.5",
          "font-weight": "500",
          fill: COLORS.textMuted
        },
        opts.title
      )
    );

    const symY = opts.h <= 58 ? y + 46 : y + 49;

    if (opts.truck) {
      const isWork = opts.truck === "work";
      g.appendChild(
        el(
          "text",
          {
            x: x + 7,
            y: symY,
            "font-size": "10",
            "font-weight": "600",
            fill: isWork ? COLORS.textDark : COLORS.warn
          },
          isWork ? "工作位" : "试验位"
        )
      );
    }

    if (opts.breaker) {
      const isClosed = opts.breaker === "closed";
      const bx = x + opts.w - 33;
      const by = symY - 9.5;
      g.appendChild(
        el("rect", {
          x: bx,
          y: by,
          width: 26,
          height: 13,
          rx: 2,
          fill: isClosed ? COLORS.live : COLORS.open
        })
      );
      g.appendChild(
        el(
          "text",
          {
            x: bx + 13,
            y: by + 10,
            "text-anchor": "middle",
            "font-size": "9.5",
            "font-weight": "700",
            fill: "#ffffff"
          },
          isClosed ? "合闸" : "分闸"
        )
      );
    } else if (opts.badgeText) {
      g.appendChild(
        el(
          "text",
          {
            x: x + opts.w - 7,
            y: symY,
            "text-anchor": "end",
            "font-size": "10",
            "font-weight": "600",
            fill: opts.energizedOut ? COLORS.live : COLORS.textMuted
          },
          opts.badgeText
        )
      );
    }

    if (opts.footerText) {
      g.appendChild(
        el(
          "text",
          {
            x: opts.cx,
            y: y + opts.h - 7,
            "text-anchor": "middle",
            "font-size": "10",
            "font-weight": "600",
            fill: opts.footerWarn ? COLORS.warn : COLORS.textMuted
          },
          opts.footerText
        )
      );
    }

    svg.appendChild(g);
  }

  function drawLine(svg, x1, y1, x2, y2, color, width, dashed) {
    svg.appendChild(
      el("line", {
        x1: x1,
        y1: y1,
        x2: x2,
        y2: y2,
        stroke: color,
        "stroke-width": width || 2.4,
        "stroke-linecap": "round",
        "stroke-dasharray": dashed || null
      })
    );
  }

  function drawPolyline(svg, points, color, width, dashed) {
    svg.appendChild(
      el("polyline", {
        points: points,
        fill: "none",
        stroke: color,
        "stroke-width": width || 2.4,
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
        "stroke-dasharray": dashed || null
      })
    );
  }

  function drawSourceNode(svg, id, cx, cy, label, live, selected, highlighted) {
    const g = el("g", {
      class:
        "sld-node" +
        (selected ? " is-selected" : "") +
        (highlighted ? " is-target" : ""),
      "data-cab-id": id,
      tabindex: "0",
      role: "button",
      "aria-label": label
    });
    const w = 132;
    const h = 42;
    g.appendChild(
      el("rect", {
        class: "node-box",
        x: cx - w / 2,
        y: cy - h / 2,
        width: w,
        height: h,
        rx: 5,
        fill: live ? COLORS.liveFill : COLORS.warnFill,
        stroke: live ? COLORS.live : COLORS.warn,
        "stroke-width": 1.8
      })
    );
    g.appendChild(
      el(
        "text",
        {
          x: cx,
          y: cy - 4,
          "text-anchor": "middle",
          "font-size": "11.5",
          "font-weight": "700",
          fill: COLORS.textDark
        },
        label
      )
    );
    g.appendChild(
      el(
        "text",
        {
          x: cx,
          y: cy + 12,
          "text-anchor": "middle",
          "font-size": "10.5",
          "font-weight": "700",
          fill: live ? COLORS.live : COLORS.warn
        },
        live ? "市电正常 10.2kV" : "市电失压 (<25%)"
      )
    );
    svg.appendChild(g);
  }

  function drawMotorUnit(svg, cx, cy, code, subLabel, motorState, standbyReady) {
    const g = el("g", {});
    const w = 128;
    const h = 58;
    let stroke = COLORS.dead;
    let fill = "#ffffff";
    let statusStr = standbyReady ? "备用待命" : "停机待起动";
    let statusColor = standbyReady ? COLORS.open : COLORS.textMuted;

    if (motorState.mode === "dol") {
      stroke = COLORS.live;
      fill = COLORS.liveFill;
      statusStr = "工频运行 50.0Hz";
      statusColor = COLORS.live;
    } else if (motorState.mode === "vsi_ramp" || motorState.mode === "vsi_run") {
      stroke = COLORS.vsi;
      fill = COLORS.vsiFill;
      statusStr =
        motorState.mode === "vsi_ramp"
          ? "变频软起 " + motorState.freq.toFixed(0) + "Hz"
          : "变频运行 " + motorState.freq.toFixed(0) + "Hz";
      statusColor = COLORS.vsi;
    }

    g.appendChild(
      el("rect", {
        x: cx - w / 2,
        y: cy - h / 2,
        width: w,
        height: h,
        rx: 29,
        fill: fill,
        stroke: stroke,
        "stroke-width": motorState.running ? 2.2 : 1.4
      })
    );
    g.appendChild(
      el(
        "text",
        {
          x: cx,
          y: cy - 8,
          "text-anchor": "middle",
          "font-size": "12",
          "font-weight": "700",
          fill: COLORS.textDark
        },
        "M · " + code
      )
    );
    g.appendChild(
      el(
        "text",
        {
          x: cx,
          y: cy + 6,
          "text-anchor": "middle",
          "font-size": "10",
          fill: COLORS.textMuted
        },
        subLabel
      )
    );
    g.appendChild(
      el(
        "text",
        {
          x: cx,
          y: cy + 20,
          "text-anchor": "middle",
          "font-size": "10.5",
          "font-weight": "700",
          fill: statusColor
        },
        statusStr
      )
    );
    svg.appendChild(g);
  }

  function drawTransformer(svg, cx, cy, label, live) {
    const color = live ? COLORS.live : COLORS.dead;
    const g = el("g", {});
    g.appendChild(
      el("circle", {
        cx: cx,
        cy: cy - 9,
        r: 14,
        fill: live ? COLORS.liveFill : "#ffffff",
        stroke: color,
        "stroke-width": 2
      })
    );
    g.appendChild(
      el("circle", {
        cx: cx,
        cy: cy + 9,
        r: 14,
        fill: live ? COLORS.liveFill : "#ffffff",
        stroke: color,
        "stroke-width": 2
      })
    );
    g.appendChild(
      el(
        "text",
        {
          x: cx + 22,
          y: cy - 3,
          "font-size": "11",
          "font-weight": "700",
          fill: COLORS.textDark
        },
        label
      )
    );
    g.appendChild(
      el(
        "text",
        {
          x: cx + 22,
          y: cy + 12,
          "font-size": "10",
          fill: live ? COLORS.live : COLORS.textMuted
        },
        "2500kVA 10/0.4kV"
      )
    );
    svg.appendChild(g);
  }

  function drawCapBank(svg, cx, yTop, label, live) {
    const color = live ? COLORS.live : COLORS.dead;
    drawLine(svg, cx, yTop, cx, yTop + 18, color, 2.2);
    drawLine(svg, cx - 12, yTop + 18, cx + 12, yTop + 18, color, 2.4);
    drawLine(svg, cx - 12, yTop + 24, cx + 12, yTop + 24, color, 2.4);
    drawLine(svg, cx, yTop + 24, cx, yTop + 34, color, 2);
    svg.appendChild(
      el(
        "text",
        {
          x: cx,
          y: yTop + 47,
          "text-anchor": "middle",
          "font-size": "10",
          "font-weight": "600",
          fill: live ? COLORS.live : COLORS.textMuted
        },
        label
      )
    );
  }

  function renderDiagram(svg, state, derived, uiState) {
    while (svg.firstChild) {
      svg.removeChild(svg.firstChild);
    }

    const sel = uiState.selectedCabId;
    const target = uiState.targetCabId;

    // 三段 10kV 配电分区浅底块
    const zones = [
      { x: 18, y: 10, w: 394, h: 326 },
      { x: 576, y: 10, w: 392, h: 326 },
      { x: 1130, y: 10, w: 378, h: 326 }
    ];
    zones.forEach(function (z) {
      svg.appendChild(
        el("rect", {
          x: z.x,
          y: z.y,
          width: z.w,
          height: z.h,
          rx: 6,
          fill: "#f3f7fb",
          stroke: "#e2e8f0",
          "stroke-width": 1
        })
      );
    });

    const busY = 186;
    const b1Live = derived.bus1.live;
    const b2Live = derived.bus2.live;
    const b3Live = derived.bus3.live;

    // 市电至进线柜，进线与PT至母线
    drawLine(svg, 267, 60, 267, 82, wireColor(state.sources.SRC1), 2.6);
    drawLine(svg, 267, 154, 267, busY, wireColor(b1Live && state.cabinets.G01.truck === "work" && state.cabinets.G01.breaker === "closed"), 2.8);
    drawLine(svg, 120, 154, 120, busY, wireColor(b1Live), 2.2);

    drawLine(svg, 772, 60, 772, 82, wireColor(state.sources.SRC2), 2.6);
    drawLine(svg, 772, 154, 772, busY, wireColor(b2Live && state.cabinets.G08.truck === "work" && state.cabinets.G08.breaker === "closed"), 2.8);
    drawLine(svg, 642, 154, 642, busY, wireColor(b2Live), 2.2);

    drawLine(svg, 1222, 60, 1222, 82, wireColor(state.sources.SRC3), 2.6);
    drawLine(svg, 1222, 154, 1222, busY, wireColor(b3Live && state.cabinets.G22.truck === "work" && state.cabinets.G22.breaker === "closed"), 2.8);
    drawLine(svg, 1362, 154, 1362, busY, wireColor(b3Live), 2.2);

    // 三段 10kV 主母线
    drawLine(svg, 30, busY, 408, busY, wireColor(b1Live), 5.5);
    drawLine(svg, 584, busY, 962, busY, wireColor(b2Live), 5.5);
    drawLine(svg, 1138, busY, 1500, busY, wireColor(b3Live), 5.5);

    const busLabels = [
      { x: 358, text: "10kV I段母线", v: derived.pt1Voltage, live: b1Live },
      { x: 904, text: "10kV II段母线", v: derived.pt2Voltage, live: b2Live },
      { x: 1456, text: "10kV III段母线", v: derived.pt3Voltage, live: b3Live }
    ];
    busLabels.forEach(function (bl) {
      svg.appendChild(
        el(
          "text",
          {
            x: bl.x,
            y: 162,
            "text-anchor": bl.alignLeft ? "start" : "middle",
            "font-size": "11.5",
            "font-weight": "700",
            fill: bl.live ? COLORS.live : COLORS.textMuted
          },
          bl.text
        )
      );
      svg.appendChild(
        el(
          "text",
          {
            x: bl.x,
            y: 176,
            "text-anchor": bl.alignLeft ? "start" : "middle",
            "font-size": "10.5",
            "font-weight": "600",
            fill: bl.live ? COLORS.live : COLORS.textMuted
          },
          "PT: " + bl.v
        )
      );
    });

    // I-II 母联连线 & II-III 母联连线
    const tie12MidLive = b1Live && state.cabinets.G07.truck === "work";
    const tie12Closed = derived.tie12Conducting;
    drawLine(svg, 408, busY, 416, busY, wireColor(b1Live), 3.5);
    drawLine(svg, 490, busY, 498, busY, wireColor(tie12Closed || tie12MidLive), 3.5);
    drawLine(svg, 576, busY, 584, busY, wireColor(b2Live), 3.5);

    const tie23MidLive = b2Live && state.cabinets.G15.truck === "work";
    const tie23Closed = derived.tie23Conducting;
    drawLine(svg, 962, busY, 970, busY, wireColor(b2Live), 3.5);
    drawLine(svg, 1044, busY, 1052, busY, wireColor(tie23Closed || tie23MidLive), 3.5);
    drawLine(svg, 1130, busY, 1138, busY, wireColor(b3Live), 3.5);

    // 12路 10kV 馈线引下线
    [75, 171, 267, 363].forEach(function (fx) {
      drawLine(svg, fx, busY, fx, 238, wireColor(b1Live), 2.4);
    });
    [629, 725, 821, 917].forEach(function (fx) {
      drawLine(svg, fx, busY, fx, 238, wireColor(b2Live), 2.4);
    });
    [1180, 1273, 1366, 1459].forEach(function (fx) {
      drawLine(svg, fx, busY, fx, 238, wireColor(b3Live), 2.4);
    });

    // 电容器支路
    drawCapBank(svg, 75, 322, "C1 1200kvar", derived.cap1Live);
    drawCapBank(svg, 917, 322, "C2 1200kvar", derived.cap2Live);
    drawCapBank(svg, 1459, 322, "C3 1200kvar", derived.cap3Live);

    // 1#主变 TR1 & 0.4kV I段
    drawLine(svg, 171, 322, 171, 385, wireColor(derived.tr1Live), 2.4);
    drawTransformer(svg, 171, 408, "TR1 (1#主变)", derived.tr1Live);
    drawLine(svg, 171, 431, 171, 460, wireColor(derived.tr1Live), 2.4);
    drawLine(svg, 171, 528, 171, 558, wireColor(derived.lvBus1Live), 2.8);
    drawLine(svg, 46, 558, 226, 558, wireColor(derived.lvBus1Live), 4.8);
    svg.appendChild(
      el(
        "text",
        {
          x: 50,
          y: 548,
          "font-size": "11",
          "font-weight": "700",
          fill: derived.lvBus1Live ? COLORS.live : COLORS.textMuted
        },
        "0.4kV I段母线 (380V)"
      )
    );

    // 2#主变 TR2 & 0.4kV II段
    drawLine(svg, 821, 322, 821, 385, wireColor(derived.tr2Live), 2.4);
    drawTransformer(svg, 821, 408, "TR2 (2#主变)", derived.tr2Live);
    drawLine(svg, 821, 431, 821, 460, wireColor(derived.tr2Live), 2.4);
    drawLine(svg, 821, 528, 821, 558, wireColor(derived.lvBus2Live), 2.8);
    drawLine(svg, 772, 558, 952, 558, wireColor(derived.lvBus2Live), 4.8);
    svg.appendChild(
      el(
        "text",
        {
          x: 776,
          y: 548,
          "font-size": "11",
          "font-weight": "700",
          fill: derived.lvBus2Live ? COLORS.live : COLORS.textMuted
        },
        "0.4kV II段母线 (380V)"
      )
    );

    // 0.4kV I-II段母联走廊 (Y=742)
    drawPolyline(svg, "135,558 135,742 450,742", wireColor(derived.lvBus1Live), 2.4);
    drawPolyline(svg, "542,742 862,742 862,558", wireColor(derived.lvBus2Live), 2.4);
    const tcnLvLive = derived.lvBus1Live || derived.lvBus2Live;
    drawPolyline(svg, "862,742 908,742", wireColor(tcnLvLive), 2.4, "5 3");

    // 1# VSI 变频一拖二系统 (中心 X=496)
    const g04OutLive = b1Live && state.cabinets.G04.truck === "work" && state.cabinets.G04.breaker === "closed";
    const g12OutLive = b2Live && state.cabinets.G12.truck === "work" && state.cabinets.G12.breaker === "closed";
    drawPolyline(svg, "363,322 363,396 428,396", wireColor(g04OutLive, true), 2.5);
    drawPolyline(svg, "629,322 629,396 564,396", wireColor(g12OutLive, true), 2.5);

    // 2选1机械程序锁联锁虚线桥 (Y=350)
    drawLine(svg, 363, 350, 629, 350, COLORS.warn, 1.5, "4 3");
    const keyHolderLabel =
      state.vsi1KeyHolder === "G04"
        ? "2选1钥匙在 G04 (G12闭锁)"
        : state.vsi1KeyHolder === "G12"
        ? "2选1钥匙在 G12 (G04闭锁)"
        : "2选1钥匙已取出 (待插匙解锁)";
    svg.appendChild(
      el("rect", {
        x: 412,
        y: 339,
        width: 168,
        height: 22,
        rx: 4,
        fill: COLORS.warnFill,
        stroke: COLORS.warn,
        "stroke-width": 1.1
      })
    );
    svg.appendChild(
      el(
        "text",
        {
          x: 496,
          y: 354,
          "text-anchor": "middle",
          "font-size": "10",
          "font-weight": "700",
          fill: COLORS.warn
        },
        keyHolderLabel
      )
    );

    // 1# 变频器本体盒 (Y=376..416)
    const vsi1Live = derived.vsi1InputLive;
    svg.appendChild(
      el("rect", {
        x: 428,
        y: 376,
        width: 136,
        height: 40,
        rx: 5,
        fill: vsi1Live ? COLORS.vsiFill : "#ffffff",
        stroke: vsi1Live ? COLORS.vsi : COLORS.boxStroke,
        "stroke-width": vsi1Live ? 2 : 1.4
      })
    );
    svg.appendChild(
      el(
        "text",
        {
          x: 496,
          y: 393,
          "text-anchor": "middle",
          "font-size": "11.5",
          "font-weight": "700",
          fill: COLORS.textDark
        },
        "1# 中压变频器 (一拖二)"
      )
    );
    svg.appendChild(
      el(
        "text",
        {
          x: 496,
          y: 408,
          "text-anchor": "middle",
          "font-size": "10",
          "font-weight": "600",
          fill: vsi1Live ? COLORS.vsi : COLORS.textMuted
        },
        derived.vsi1StatusText
      )
    );

    drawLine(svg, 496, 416, 496, 428, wireColor(vsi1Live, true), 2.5);
    const vsi1BusLive = derived.vsi1BusLive;
    drawLine(svg, 496, 484, 496, 495, wireColor(vsi1BusLive, true), 2.5);
    drawLine(svg, 444, 495, 548, 495, wireColor(vsi1BusLive, true), 3.2);
    drawLine(svg, 444, 495, 444, 506, wireColor(vsi1BusLive, true), 2.4);
    drawLine(svg, 548, 495, 548, 506, wireColor(vsi1BusLive, true), 2.4);

    // G03 + BH02 -> C01.1 (X=315, Y=622)
    const g03OutLive = b1Live && state.cabinets.G03.truck === "work" && state.cabinets.G03.breaker === "closed";
    const bh02OutLive = vsi1BusLive && state.cabinets.BH02.truck === "work" && state.cabinets.BH02.breaker === "closed";
    drawPolyline(svg, "267,322 267,580 295,580 295,593", wireColor(g03OutLive), 2.5);
    drawPolyline(svg, "444,568 444,580 335,580 335,593", wireColor(bh02OutLive, true), 2.5);

    // G11 + BH03 -> C01.2 (X=675, Y=622)
    const g11OutLive = b2Live && state.cabinets.G11.truck === "work" && state.cabinets.G11.breaker === "closed";
    const bh03OutLive = vsi1BusLive && state.cabinets.BH03.truck === "work" && state.cabinets.BH03.breaker === "closed";
    drawPolyline(svg, "725,322 725,580 695,580 695,593", wireColor(g11OutLive), 2.5);
    drawPolyline(svg, "548,568 548,580 655,580 655,593", wireColor(bh03OutLive, true), 2.5);

    // 2# VSI 变频系统 (中心 X=1273)
    const g19OutLive = b3Live && state.cabinets.G19.truck === "work" && state.cabinets.G19.breaker === "closed";
    drawLine(svg, 1273, 322, 1273, 376, wireColor(g19OutLive, true), 2.5);

    svg.appendChild(
      el("rect", {
        x: 1210,
        y: 376,
        width: 126,
        height: 40,
        rx: 5,
        fill: g19OutLive ? COLORS.vsiFill : "#ffffff",
        stroke: g19OutLive ? COLORS.vsi : COLORS.boxStroke,
        "stroke-width": g19OutLive ? 2 : 1.4
      })
    );
    svg.appendChild(
      el(
        "text",
        {
          x: 1273,
          y: 393,
          "text-anchor": "middle",
          "font-size": "11.5",
          "font-weight": "700",
          fill: COLORS.textDark
        },
        "2# 中压变频器"
      )
    );
    svg.appendChild(
      el(
        "text",
        {
          x: 1273,
          y: 408,
          "text-anchor": "middle",
          "font-size": "10",
          "font-weight": "600",
          fill: g19OutLive ? COLORS.vsi : COLORS.textMuted
        },
        derived.vsi2StatusText
      )
    );

    drawLine(svg, 1273, 416, 1273, 428, wireColor(g19OutLive, true), 2.5);
    const vsi2BusLive = derived.vsi2BusLive;
    drawLine(svg, 1273, 484, 1273, 495, wireColor(vsi2BusLive, true), 2.5);
    drawLine(svg, 1230, 495, 1318, 495, wireColor(vsi2BusLive, true), 3.2);
    drawLine(svg, 1230, 495, 1230, 506, wireColor(vsi2BusLive, true), 2.4);
    drawLine(svg, 1318, 495, 1318, 506, wireColor(vsi2BusLive, true), 2.4);

    // G17 + BH05 -> C01.3 (X=1195, Y=622)
    const g17OutLive = b3Live && state.cabinets.G17.truck === "work" && state.cabinets.G17.breaker === "closed";
    const bh05OutLive = vsi2BusLive && state.cabinets.BH05.truck === "work" && state.cabinets.BH05.breaker === "closed";
    drawPolyline(svg, "1180,322 1180,593", wireColor(g17OutLive), 2.5);
    drawPolyline(svg, "1230,568 1230,580 1212,580 1212,593", wireColor(bh05OutLive, true), 2.5);

    // G20 下游原 APSA 设备已拆除：绘制退运封端标识
    drawLine(svg, 1366, 322, 1366, 342, COLORS.dead, 2, "3 3");
    drawLine(svg, 1358, 342, 1374, 342, COLORS.dead, 2.2);
    svg.appendChild(
      el(
        "text",
        {
          x: 1366,
          y: 357,
          "text-anchor": "middle",
          "font-size": "10",
          "font-weight": "600",
          fill: COLORS.textMuted
        },
        "原APSA已拆"
      )
    );

    // 压缩空气汇流管至 TCN 制氮机 (Y=682)
    const c1Air = derived.motors.C01_1.running;
    const c2Air = derived.motors.C01_2.running;
    const c3Air = derived.motors.C01_3.running;
    const anyAir = c1Air || c2Air || c3Air;
    drawPolyline(svg, "315,651 315,682 1080,682", c1Air || c2Air ? COLORS.airLive : COLORS.airDead, 2.6, "7 4");
    drawLine(svg, 675, 651, 675, 682, c2Air ? COLORS.airLive : COLORS.airDead, 2.6, "7 4");
    drawPolyline(svg, "1195,651 1195,682 1080,682 1080,710", c3Air || anyAir ? COLORS.airLive : COLORS.airDead, 2.6, "7 4");
    svg.appendChild(
      el(
        "text",
        {
          x: 692,
          y: 675,
          "font-size": "10.5",
          "font-weight": "600",
          fill: anyAir ? COLORS.airLive : COLORS.textMuted
        },
        "压缩空气总管 (C01.1 / C01.2 / C01.3 原料气汇流 → TCN 制氮机)"
      )
    );

    // 三台空压机与 TCN 制氮机主装置（原 APSA 已拆除）
    drawMotorUnit(svg, 315, 622, "C01.1", "1#空压机 3900kW", derived.motors.C01_1, b1Live && state.cabinets.G03.truck === "work");
    drawMotorUnit(svg, 675, 622, "C01.2", "2#空压机 3900kW", derived.motors.C01_2, b2Live && state.cabinets.G11.truck === "work");
    drawMotorUnit(svg, 1195, 622, "C01.3", "3#空压机 3900kW", derived.motors.C01_3, b3Live && state.cabinets.G17.truck === "work");

    const tcnOk = derived.tcnStatus.level === "normal" || derived.tcnStatus.level === "reduced";
    svg.appendChild(
      el("rect", {
        x: 908,
        y: 710,
        width: 424,
        height: 66,
        rx: 6,
        fill: tcnOk ? "#edf8fa" : COLORS.warnFill,
        stroke: tcnOk ? COLORS.airLive : COLORS.warn,
        "stroke-width": 1.8
      })
    );
    svg.appendChild(
      el(
        "text",
        {
          x: 1120,
          y: 733,
          "text-anchor": "middle",
          "font-size": "13",
          "font-weight": "700",
          fill: COLORS.textDark
        },
        "TCN 深冷制氮机核心产气装置"
      )
    );
    svg.appendChild(
      el(
        "text",
        {
          x: 1120,
          y: 752,
          "text-anchor": "middle",
          "font-size": "11",
          "font-weight": "700",
          fill: tcnOk ? COLORS.airLive : COLORS.warn
        },
        derived.tcnStatus.headline
      )
    );
    svg.appendChild(
      el(
        "text",
        {
          x: 1120,
          y: 767,
          "text-anchor": "middle",
          "font-size": "10",
          fill: COLORS.textMuted
        },
        derived.tcnStatus.detail
      )
    );

    // 三路外部电源节点
    drawSourceNode(svg, "SRC1", 267, 39, "10kV I段市电", state.sources.SRC1, sel === "SRC1", target === "SRC1");
    drawSourceNode(svg, "SRC2", 772, 39, "10kV II段市电", state.sources.SRC2, sel === "SRC2", target === "SRC2");
    drawSourceNode(svg, "SRC3", 1222, 39, "10kV III段市电", state.sources.SRC3, sel === "SRC3", target === "SRC3");

    // BZT 备自投压板快捷状态框
    const bztG = el("g", {
      class: "sld-node",
      "data-cab-id": "G10",
      role: "button",
      "aria-label": "G10 备自投压板状态"
    });
    bztG.appendChild(
      el("rect", {
        class: "node-box",
        x: 426,
        y: 114,
        width: 140,
        height: 26,
        rx: 4,
        fill: state.bztLink ? "#e6f4ea" : "#f1f5f9",
        stroke: state.bztLink ? COLORS.open : COLORS.boxStroke,
        "stroke-width": 1.3
      })
    );
    bztG.appendChild(
      el(
        "text",
        {
          x: 496,
          y: 131,
          "text-anchor": "middle",
          "font-size": "10.5",
          "font-weight": "700",
          fill: state.bztLink ? COLORS.open : COLORS.textMuted
        },
        "BZTLINK压板: " + (state.bztLink ? "已投用" : "已退出")
      )
    );
    svg.appendChild(bztG);

    function cabFooter(c, id) {
      if (id === "G20") return { text: "退运停用", warn: false };
      if (c.groundWire) return { text: "已挂临时接地线", warn: true };
      if (c.earth === "closed") return { text: "接地刀: 合位", warn: true };
      if (id === "G04" || id === "G12") {
        const locked = state.vsi1KeyHolder !== id;
        return { text: locked ? "2选1锁: 已闭锁" : "2选1钥匙: 已解锁", warn: locked };
      }
      if (c.earth === "open") return { text: "接地刀: 分位", warn: false };
      return { text: "", warn: false };
    }

    const topCabs = [
      { id: "G02", sub: "AH02", cx: 120, cy: 118, w: 88, h: 72, title: "I段 PT柜", live: b1Live && state.cabinets.G02.truck === "work", badge: "PT" },
      { id: "G01", sub: "AH01", cx: 267, cy: 118, w: 88, h: 72, title: "I段进线柜", live: b1Live && state.cabinets.G01.breaker === "closed" && state.cabinets.G01.truck === "work" },
      { id: "G09", sub: "AH09", cx: 642, cy: 118, w: 88, h: 72, title: "II段 PT柜", live: b2Live && state.cabinets.G09.truck === "work", badge: "PT" },
      { id: "G08", sub: "AH08", cx: 772, cy: 118, w: 88, h: 72, title: "II段进线柜", live: b2Live && state.cabinets.G08.breaker === "closed" && state.cabinets.G08.truck === "work" },
      { id: "G22", sub: "AH22", cx: 1222, cy: 118, w: 88, h: 72, title: "III段进线柜", live: b3Live && state.cabinets.G22.breaker === "closed" && state.cabinets.G22.truck === "work" },
      { id: "G21", sub: "AH21", cx: 1362, cy: 118, w: 88, h: 72, title: "III段 PT柜", live: b3Live && state.cabinets.G21.truck === "work", badge: "PT" }
    ];
    topCabs.forEach(function (item) {
      const c = state.cabinets[item.id];
      const ft = cabFooter(c, item.id);
      drawCabinetNode(svg, {
        id: item.id,
        code: item.id,
        subCode: item.sub,
        cx: item.cx,
        cy: item.cy,
        w: item.w,
        h: item.h,
        title: item.title,
        truck: c.truck,
        breaker: c.breaker,
        badgeText: item.badge,
        energizedOut: item.live,
        grounded: c.groundWire,
        footerText: ft.text,
        footerWarn: ft.warn,
        selected: sel === item.id,
        highlighted: target === item.id
      });
    });

    const tieCabs = [
      { id: "G07", sub: "AH07", cx: 453, cy: 186, w: 74, h: 68, title: "I-II隔离", live: tie12Closed, badge: "隔离" },
      { id: "G10", sub: "AH10", cx: 537, cy: 186, w: 78, h: 68, title: "I-II母联", live: tie12Closed },
      { id: "G15", sub: "AH15", cx: 1007, cy: 186, w: 74, h: 68, title: "II-III隔离", live: tie23Closed, badge: "隔离" },
      { id: "G16", sub: "AH16", cx: 1091, cy: 186, w: 78, h: 68, title: "II-III母联", live: tie23Closed }
    ];
    tieCabs.forEach(function (item) {
      const c = state.cabinets[item.id];
      drawCabinetNode(svg, {
        id: item.id,
        code: item.id,
        subCode: "",
        cx: item.cx,
        cy: item.cy,
        w: item.w,
        h: item.h,
        title: item.title,
        truck: c.truck,
        breaker: c.breaker,
        badgeText: item.badge,
        energizedOut: item.live,
        footerText: item.sub,
        footerWarn: false,
        selected: sel === item.id,
        highlighted: target === item.id
      });
    });

    const feederCabs = [
      { id: "G05", sub: "AH05", cx: 75, title: "电容 C1", live: derived.cap1Live },
      { id: "G06", sub: "AH06", cx: 171, title: "1#主变柜", live: derived.tr1Live },
      { id: "G03", sub: "AH03", cx: 267, title: "C01.1工频", live: g03OutLive },
      { id: "G04", sub: "AH04", cx: 363, title: "1#变频I段", live: g04OutLive, isVsi: true },
      { id: "G12", sub: "AH12", cx: 629, title: "1#变频II段", live: g12OutLive, isVsi: true },
      { id: "G11", sub: "AH11", cx: 725, title: "C01.2工频", live: g11OutLive },
      { id: "G14", sub: "AH14", cx: 821, title: "2#主变柜", live: derived.tr2Live },
      { id: "G13", sub: "AH13", cx: 917, title: "电容 C2", live: derived.cap2Live },
      { id: "G17", sub: "AH17", cx: 1180, title: "C01.3工频", live: g17OutLive },
      { id: "G19", sub: "AH19", cx: 1273, title: "2#变频进线", live: g19OutLive, isVsi: true },
      { id: "G20", sub: "AH20", cx: 1366, title: "原APSA(已拆)", live: false },
      { id: "G18", sub: "AH18", cx: 1459, title: "电容 C3", live: derived.cap3Live }
    ];
    feederCabs.forEach(function (item) {
      const c = state.cabinets[item.id];
      const ft = cabFooter(c, item.id);
      drawCabinetNode(svg, {
        id: item.id,
        code: item.id,
        subCode: item.sub,
        cx: item.cx,
        cy: 280,
        w: 84,
        h: 84,
        title: item.title,
        truck: c.truck,
        breaker: c.breaker,
        energizedOut: item.live,
        isVsi: item.isVsi,
        grounded: c.earth === "closed",
        keyLocked: (item.id === "G04" || item.id === "G12") && state.vsi1KeyHolder !== item.id,
        footerText: ft.text,
        footerWarn: ft.warn,
        selected: sel === item.id,
        highlighted: target === item.id
      });
    });

    const bhCabs = [
      { id: "BH01", cx: 496, cy: 456, w: 118, h: 56, title: "1#VSI隔离+PT", live: vsi1BusLive, badge: "PT同期" },
      { id: "BH02", cx: 444, cy: 537, w: 92, h: 62, title: "VSI出线→C01.1", live: bh02OutLive },
      { id: "BH03", cx: 548, cy: 537, w: 92, h: 62, title: "VSI出线→C01.2", live: bh03OutLive },
      { id: "BH04", cx: 1273, cy: 456, w: 118, h: 56, title: "2#VSI隔离+PT", live: vsi2BusLive, badge: "PT同期" },
      { id: "BH05", cx: 1230, cy: 537, w: 84, h: 62, title: "出线→C01.3", live: bh05OutLive },
      { id: "BH06", cx: 1318, cy: 537, w: 84, h: 62, title: "VSI-2备用", live: vsi2BusLive && state.cabinets.BH06.truck === "work" && state.cabinets.BH06.breaker === "closed" }
    ];
    bhCabs.forEach(function (item) {
      const c = state.cabinets[item.id];
      drawCabinetNode(svg, {
        id: item.id,
        code: item.id,
        subCode: "",
        cx: item.cx,
        cy: item.cy,
        w: item.w,
        h: item.h,
        title: item.title,
        truck: c.truck,
        breaker: c.breaker,
        badgeText: item.badge,
        energizedOut: item.live,
        isVsi: true,
        selected: sel === item.id,
        highlighted: target === item.id
      });
    });

    const lvCabs = [
      { id: "A01", cx: 171, cy: 494, w: 92, h: 68, title: "0.4kV I段总开关", live: derived.lvBus1Live && state.cabinets.A01.breaker === "closed" },
      { id: "B01", cx: 821, cy: 494, w: 92, h: 68, title: "0.4kV II段总开关", live: derived.lvBus2Live && state.cabinets.B01.breaker === "closed" },
      { id: "LV_TIE", cx: 496, cy: 742, w: 92, h: 66, title: "0.4kV母联冷备", live: derived.lvTieConducting }
    ];
    lvCabs.forEach(function (item) {
      const c = state.cabinets[item.id];
      drawCabinetNode(svg, {
        id: item.id,
        code: item.id === "LV_TIE" ? "0.4kV母联" : item.id,
        subCode: "",
        cx: item.cx,
        cy: item.cy,
        w: item.w,
        h: item.h,
        title: item.title,
        truck: c.truck,
        breaker: c.breaker,
        energizedOut: item.live,
        selected: sel === item.id,
        highlighted: target === item.id
      });
    });
  }

  window.ALDiagramRenderer = {
    renderDiagram: renderDiagram
  };
})();
