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

  function addTitle(parent, text) {
    if (!text) return;
    parent.appendChild(el("title", null, text));
  }

  // 严格两色规范：红色 = 带电 / 灰色 = 不带电（配深墨灰图标线条与文字）
  const COLORS = {
    live: "#c92a2a",
    liveFill: "#fff5f5",
    dead: "#94a3b8",
    deadStroke: "#64748b",
    ink: "#0f1d2e",
    inkSoft: "#334155",
    boxStroke: "#94a3b8",
    boxFill: "#ffffff",
    textDark: "#0f1d2e",
    textMuted: "#52637a"
  };

  function wireColor(isLive) {
    return isLive ? COLORS.live : COLORS.dead;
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

  function drawJunctionDot(svg, cx, cy, isLive) {
    svg.appendChild(
      el("circle", {
        cx: cx,
        cy: cy,
        r: 4.5,
        fill: wireColor(isLive),
        stroke: "#ffffff",
        "stroke-width": 1.2
      })
    );
  }

  // ==================== 标准 IEC 电气图元绘制器 ====================

  /**
   * 垂直抽出式小车双箭头符号 (工作位紧咬合 / 试验位明显拉开并配隔离虚线)
   */
  function drawVerticalTruckPair(parent, x, yTop, yBot, isWork, colorTop, colorBot) {
    const g = el("g", {});
    addTitle(g, "手车位置: " + (isWork ? "工作位 (一次触头咬合)" : "试验位 (一次触头分离)"));

    if (isWork) {
      // 上组紧咬合双尖角
      g.appendChild(
        el("path", {
          d:
            "M" + (x - 4.5) + " " + (yTop - 2) + " L" + x + " " + (yTop + 2.5) + " L" + (x + 4.5) + " " + (yTop - 2) +
            " M" + (x - 4.5) + " " + (yTop + 2) + " L" + x + " " + (yTop + 6.5) + " L" + (x + 4.5) + " " + (yTop + 2),
          fill: "none",
          stroke: colorTop,
          "stroke-width": 1.7,
          "stroke-linecap": "round",
          "stroke-linejoin": "round"
        })
      );
      // 下组紧咬合双尖角
      g.appendChild(
        el("path", {
          d:
            "M" + (x - 4.5) + " " + (yBot - 2) + " L" + x + " " + (yBot - 6.5) + " L" + (x + 4.5) + " " + (yBot - 2) +
            " M" + (x - 4.5) + " " + (yBot + 2) + " L" + x + " " + (yBot - 2.5) + " L" + (x + 4.5) + " " + (yBot + 2),
          fill: "none",
          stroke: colorBot,
          "stroke-width": 1.7,
          "stroke-linecap": "round",
          "stroke-linejoin": "round"
        })
      );
    } else {
      // 试验位：上下静动触头明显拉开，中间画细隔离虚线
      g.appendChild(
        el("path", {
          d:
            "M" + (x - 4.5) + " " + (yTop - 4.5) + " L" + x + " " + (yTop - 0.5) + " L" + (x + 4.5) + " " + (yTop - 4.5) +
            " M" + (x - 4.5) + " " + (yTop + 4) + " L" + x + " " + (yTop + 7.5) + " L" + (x + 4.5) + " " + (yTop + 4),
          fill: "none",
          stroke: colorTop,
          "stroke-width": 1.5,
          "stroke-linecap": "round",
          "stroke-linejoin": "round"
        })
      );
      g.appendChild(
        el("line", {
          x1: x - 7,
          y1: yTop + 1.8,
          x2: x + 7,
          y2: yTop + 1.8,
          stroke: COLORS.dead,
          "stroke-width": 1,
          "stroke-dasharray": "2 2"
        })
      );
      g.appendChild(
        el("path", {
          d:
            "M" + (x - 4.5) + " " + (yBot - 4) + " L" + x + " " + (yBot - 7.5) + " L" + (x + 4.5) + " " + (yBot - 4) +
            " M" + (x - 4.5) + " " + (yBot + 4.5) + " L" + x + " " + (yBot + 0.5) + " L" + (x + 4.5) + " " + (yBot + 4.5),
          fill: "none",
          stroke: colorBot,
          "stroke-width": 1.5,
          "stroke-linecap": "round",
          "stroke-linejoin": "round"
        })
      );
      g.appendChild(
        el("line", {
          x1: x - 7,
          y1: yBot - 1.8,
          x2: x + 7,
          y2: yBot - 1.8,
          stroke: COLORS.dead,
          "stroke-width": 1,
          "stroke-dasharray": "2 2"
        })
      );
    }

    parent.appendChild(g);
  }

  /**
   * 垂直断路器开关图标 (合闸实线触点 / 分闸约38度张开刀片)
   */
  function drawVerticalBreaker(parent, x, y1, y2, isClosed, color) {
    const g = el("g", { class: "cab-breaker-icon" });
    addTitle(g, "断路器开关: " + (isClosed ? "合闸位" : "分闸位"));

    g.appendChild(
      el("circle", {
        cx: x,
        cy: y1,
        r: 2.3,
        fill: isClosed ? color : "#ffffff",
        stroke: color,
        "stroke-width": 1.5
      })
    );
    g.appendChild(
      el("circle", {
        cx: x,
        cy: y2,
        r: 2.3,
        fill: color
      })
    );

    if (isClosed) {
      g.appendChild(
        el("line", {
          x1: x,
          y1: y1,
          x2: x,
          y2: y2,
          stroke: color,
          "stroke-width": 2.4,
          "stroke-linecap": "round"
        })
      );
      // 断路器中点小横杠/触头标记
      const ym = (y1 + y2) / 2;
      g.appendChild(
        el("line", {
          x1: x - 3.2,
          y1: ym - 3.2,
          x2: x + 3.2,
          y2: ym + 3.2,
          stroke: color,
          "stroke-width": 1.6,
          "stroke-linecap": "round"
        })
      );
    } else {
      // 分闸张开刀片 (~38°)
      const len = y2 - y1;
      const tipX = x + Math.sin(0.66) * len;
      const tipY = y2 - Math.cos(0.66) * len;
      g.appendChild(
        el("line", {
          x1: x,
          y1: y2,
          x2: tipX,
          y2: tipY,
          stroke: color,
          "stroke-width": 2.2,
          "stroke-linecap": "round"
        })
      );
    }

    parent.appendChild(g);
  }

  /**
   * 标准 IEC 接地刀闸图标 (三横线接地符号 ⏚ + 合位横搭主干带实心点 / 分位斜张断开)
   */
  function drawEarthingSwitchIcon(parent, stemX, yJoin, isClosed, isTempWire) {
    const g = el("g", { class: "cab-earth-icon" });
    const labelPrefix = isTempWire ? "临时高压接地线" : "接地刀闸 (ESW)";
    addTitle(g, labelPrefix + ": " + (isClosed ? "已合上/挂接接地" : "分位/未挂接"));

    const gx = stemX + 25;
    const strokeCol = isClosed ? COLORS.ink : COLORS.dead;

    // 接地三横线符号 ⏚ (置于右侧)
    g.appendChild(
      el("line", {
        x1: gx,
        y1: yJoin,
        x2: gx,
        y2: yJoin + 5,
        stroke: strokeCol,
        "stroke-width": isClosed ? 1.8 : 1.3,
        "stroke-linecap": "round"
      })
    );
    g.appendChild(
      el("line", {
        x1: gx - 6,
        y1: yJoin + 5,
        x2: gx + 6,
        y2: yJoin + 5,
        stroke: strokeCol,
        "stroke-width": isClosed ? 1.8 : 1.3,
        "stroke-linecap": "round"
      })
    );
    g.appendChild(
      el("line", {
        x1: gx - 4,
        y1: yJoin + 7.8,
        x2: gx + 4,
        y2: yJoin + 7.8,
        stroke: strokeCol,
        "stroke-width": isClosed ? 1.6 : 1.2,
        "stroke-linecap": "round"
      })
    );
    g.appendChild(
      el("line", {
        x1: gx - 2,
        y1: yJoin + 10.4,
        x2: gx + 2,
        y2: yJoin + 10.4,
        stroke: strokeCol,
        "stroke-width": isClosed ? 1.5 : 1.1,
        "stroke-linecap": "round"
      })
    );

    // 铰链支点
    const pivotX = gx - 5;
    g.appendChild(
      el("line", {
        x1: pivotX,
        y1: yJoin,
        x2: gx,
        y2: yJoin,
        stroke: strokeCol,
        "stroke-width": isClosed ? 1.8 : 1.3,
        "stroke-linecap": "round"
      })
    );
    g.appendChild(
      el("circle", {
        cx: pivotX,
        cy: yJoin,
        r: 1.7,
        fill: strokeCol
      })
    );

    if (isClosed) {
      // 合位：刀片水平闭合直搭主干并显示实心触点
      g.appendChild(
        el("line", {
          x1: stemX,
          y1: yJoin,
          x2: pivotX,
          y2: yJoin,
          stroke: COLORS.ink,
          "stroke-width": 2.1,
          "stroke-linecap": "round",
          "stroke-dasharray": isTempWire ? "3 2" : null
        })
      );
      g.appendChild(
        el("circle", {
          cx: stemX,
          cy: yJoin,
          r: 2.6,
          fill: COLORS.ink
        })
      );
    } else {
      // 分位：刀片斜向右上张开，与主干明显分离
      g.appendChild(
        el("line", {
          x1: pivotX,
          y1: yJoin,
          x2: pivotX - 8,
          y2: yJoin - 8.5,
          stroke: COLORS.dead,
          "stroke-width": 1.6,
          "stroke-linecap": "round",
          "stroke-dasharray": isTempWire ? "2 2" : null
        })
      );
      g.appendChild(
        el("circle", {
          cx: stemX + 6,
          cy: yJoin,
          r: 1.5,
          fill: "#ffffff",
          stroke: COLORS.dead,
          "stroke-width": 1.2
        })
      );
    }

    parent.appendChild(g);
  }

  /**
   * 2选1措施锁 矢量钥匙 (已解锁) / 矢量挂锁 (已闭锁) 图标 (置于柜框左上内部角落)
   */
  function drawTwoOfOneLockIcon(parent, cx, cy, isUnlocked) {
    const g = el("g", { class: "cab-lock-icon" });
    addTitle(
      g,
      isUnlocked
        ? "2选1措施锁: 钥匙在本柜 (已解锁)"
        : "2选1措施锁: 机械闭锁中 (无钥匙)"
    );

    if (isUnlocked) {
      // 矢量钥匙图标
      g.appendChild(
        el("circle", {
          cx: cx - 3.5,
          cy: cy,
          r: 3.4,
          fill: "#ffffff",
          stroke: COLORS.ink,
          "stroke-width": 1.7
        })
      );
      g.appendChild(
        el("path", {
          d:
            "M" + (cx - 0.1) + " " + cy + " H" + (cx + 7.5) +
            " M" + (cx + 4.2) + " " + cy + " V" + (cy + 3.2) +
            " M" + (cx + 6.8) + " " + cy + " V" + (cy + 3.2),
          fill: "none",
          stroke: COLORS.ink,
          "stroke-width": 1.7,
          "stroke-linecap": "round"
        })
      );
    } else {
      // 矢量闭锁挂锁图标
      g.appendChild(
        el("path", {
          d:
            "M" + (cx - 3.2) + " " + (cy - 1.5) +
            " V" + (cy - 4.2) +
            " A3.2 3.2 0 0 1 " + (cx + 3.2) + " " + (cy - 4.2) +
            " V" + (cy - 1.5),
          fill: "none",
          stroke: COLORS.deadStroke,
          "stroke-width": 1.6,
          "stroke-linecap": "round"
        })
      );
      g.appendChild(
        el("rect", {
          x: cx - 5.2,
          y: cy - 1.5,
          width: 10.4,
          height: 8.2,
          rx: 1.6,
          fill: COLORS.deadStroke
        })
      );
      g.appendChild(
        el("circle", {
          cx: cx,
          cy: cy + 2.4,
          r: 1.3,
          fill: "#ffffff"
        })
      );
    }

    parent.appendChild(g);
  }

  /**
   * 退运锁定 × 标记 (G20)
   */
  function drawDecommissionedIcon(parent, cx, cy) {
    const g = el("g", {});
    addTitle(g, "退运停用锁定 (原 APSA 已拆除)");
    g.appendChild(
      el("circle", {
        cx: cx,
        cy: cy,
        r: 6,
        fill: "#ffffff",
        stroke: COLORS.deadStroke,
        "stroke-width": 1.5
      })
    );
    g.appendChild(
      el("path", {
        d:
          "M" + (cx - 3.2) + " " + (cy - 3.2) + " L" + (cx + 3.2) + " " + (cy + 3.2) +
          " M" + (cx + 3.2) + " " + (cy - 3.2) + " L" + (cx - 3.2) + " " + (cy + 3.2),
        stroke: COLORS.deadStroke,
        "stroke-width": 1.6,
        "stroke-linecap": "round"
      })
    );
    parent.appendChild(g);
  }

  /**
   * 迷你双绕组 PT 互感器图标 (用于 PT 柜与 VSI 同期隔离柜)
   */
  function drawMiniPtIcon(parent, cx, cy, color) {
    const g = el("g", {});
    addTitle(g, "电压互感器 (PT)");
    g.appendChild(
      el("circle", {
        cx: cx,
        cy: cy - 3.2,
        r: 5.2,
        fill: "#ffffff",
        stroke: color,
        "stroke-width": 1.6
      })
    );
    g.appendChild(
      el("circle", {
        cx: cx,
        cy: cy + 3.2,
        r: 5.2,
        fill: "none",
        stroke: color,
        "stroke-width": 1.6
      })
    );
    parent.appendChild(g);
  }

  /**
   * 水平母联柜内部图标 (水平双尖角小车 + 水平开关刀片/隔离桥)
   */
  function drawHorizontalTieInternals(parent, cx, cy, isWork, hasBreaker, isClosed, colorL, colorR) {
    const g = el("g", {});
    addTitle(
      g,
      "手车: " + (isWork ? "工作位" : "试验位") +
      (hasBreaker ? " | 断路器: " + (isClosed ? "合闸" : "分闸") : " | 母联隔离小车")
    );

    const xL = cx - 22;
    const xR = cx + 22;
    const midCol = isClosed || (!hasBreaker && isWork) ? (colorL === COLORS.live || colorR === COLORS.live ? COLORS.live : COLORS.dead) : COLORS.dead;

    // 左右引线
    g.appendChild(el("line", { x1: cx - 34, y1: cy, x2: xL - 2, y2: cy, stroke: colorL, "stroke-width": 1.8 }));
    g.appendChild(el("line", { x1: xR + 2, y1: cy, x2: cx + 34, y2: cy, stroke: colorR, "stroke-width": 1.8 }));

    if (isWork) {
      g.appendChild(
        el("path", {
          d:
            "M" + (xL - 3) + " " + (cy - 4) + " L" + (xL + 1) + " " + cy + " L" + (xL - 3) + " " + (cy + 4) +
            " M" + (xL + 1) + " " + (cy - 4) + " L" + (xL + 5) + " " + cy + " L" + (xL + 1) + " " + (cy + 4),
          fill: "none",
          stroke: colorL,
          "stroke-width": 1.5,
          "stroke-linecap": "round",
          "stroke-linejoin": "round"
        })
      );
      g.appendChild(
        el("path", {
          d:
            "M" + (xR + 3) + " " + (cy - 4) + " L" + (xR - 1) + " " + cy + " L" + (xR + 3) + " " + (cy + 4) +
            " M" + (xR - 1) + " " + (cy - 4) + " L" + (xR - 5) + " " + cy + " L" + (xR - 1) + " " + (cy + 4),
          fill: "none",
          stroke: colorR,
          "stroke-width": 1.5,
          "stroke-linecap": "round",
          "stroke-linejoin": "round"
        })
      );
    } else {
      g.appendChild(
        el("path", {
          d:
            "M" + (xL - 4) + " " + (cy - 4) + " L" + xL + " " + cy + " L" + (xL - 4) + " " + (cy + 4) +
            " M" + (xL + 4) + " " + (cy - 4) + " L" + (xL + 7.5) + " " + cy + " L" + (xL + 4) + " " + (cy + 4),
          fill: "none",
          stroke: colorL,
          "stroke-width": 1.4,
          "stroke-linecap": "round",
          "stroke-linejoin": "round"
        })
      );
      g.appendChild(
        el("path", {
          d:
            "M" + (xR + 4) + " " + (cy - 4) + " L" + xR + " " + cy + " L" + (xR + 4) + " " + (cy + 4) +
            " M" + (xR - 4) + " " + (cy - 4) + " L" + (xR - 7.5) + " " + cy + " L" + (xR - 4) + " " + (cy + 4),
          fill: "none",
          stroke: colorR,
          "stroke-width": 1.4,
          "stroke-linecap": "round",
          "stroke-linejoin": "round"
        })
      );
    }

    const sx1 = cx - 10;
    const sx2 = cx + 10;
    if (hasBreaker) {
      g.appendChild(el("circle", { cx: sx1, cy: cy, r: 2.1, fill: midCol }));
      g.appendChild(el("circle", { cx: sx2, cy: cy, r: 2.1, fill: isClosed ? midCol : "#ffffff", stroke: midCol, "stroke-width": 1.4 }));
      if (isClosed) {
        g.appendChild(el("line", { x1: sx1, y1: cy, x2: sx2, y2: cy, stroke: midCol, "stroke-width": 2.3, "stroke-linecap": "round" }));
      } else {
        g.appendChild(el("line", { x1: sx1, y1: cy, x2: sx1 + 15, y2: cy - 10.5, stroke: COLORS.deadStroke, "stroke-width": 2, "stroke-linecap": "round" }));
      }
    } else {
      g.appendChild(
        el("line", {
          x1: xL + 6,
          y1: cy,
          x2: xR - 6,
          y2: cy,
          stroke: isWork ? midCol : COLORS.dead,
          "stroke-width": 2.1,
          "stroke-dasharray": isWork ? null : "3 2"
        })
      );
    }

    parent.appendChild(g);
  }

  /**
   * 3D 手持图纸模式专用「当前位置」定位框与标注 (仅当传入 uiState.playerCabId 时渲染，不影响常规 2D 图)
   */
  function drawPlayerLocationBadge(g, x, y, w, h) {
    const locG = el("g", { class: "sld-player-loc" });
    locG.appendChild(
      el("rect", {
        x: x - 3.5,
        y: y - 3.5,
        width: w + 7,
        height: h + 7,
        rx: 7,
        fill: "none",
        stroke: COLORS.ink,
        "stroke-width": 2.6,
        "stroke-dasharray": "5 2.5"
      })
    );
    const pillW = 54;
    const pillH = 15;
    const px = x + w / 2 - pillW / 2;
    const py = Math.max(2, y - pillH - 2);
    locG.appendChild(
      el("rect", {
        x: px,
        y: py,
        width: pillW,
        height: pillH,
        rx: 3,
        fill: COLORS.ink
      })
    );
    locG.appendChild(
      el("circle", {
        cx: px + 7.5,
        cy: py + pillH / 2,
        r: 2.8,
        fill: COLORS.live
      })
    );
    locG.appendChild(
      el(
        "text",
        {
          x: px + 32,
          y: py + 10.8,
          "text-anchor": "middle",
          "font-size": "9",
          "font-weight": "700",
          fill: "#ffffff"
        },
        "当前位置"
      )
    );
    g.appendChild(locG);
  }

  /**
   * 点位独立声光报警红闪边框与右上角 "! 报警" 红徽章 (仅该点位报警时渲染)
   */
  function drawPointAlarmOverlay(g, x, y, w, h, isPill) {
    const alarmG = el("g", { class: "sld-point-alarm" });
    alarmG.appendChild(
      el("rect", {
        class: "sld-alarm-ring",
        x: x - 3,
        y: y - 3,
        width: w + 6,
        height: h + 6,
        rx: isPill ? 35 : 7,
        fill: "none",
        stroke: "#dc2626",
        "stroke-width": 2.8
      })
    );
    const bw = 38;
    const bh = 14;
    const bx = x + w - bw + 3;
    const by = Math.max(2, y - 11);
    const badge = el("g", { class: "sld-alarm-badge" });
    badge.appendChild(
      el("rect", {
        x: bx,
        y: by,
        width: bw,
        height: bh,
        rx: 3,
        fill: "#dc2626",
        stroke: "#ffffff",
        "stroke-width": 1
      })
    );
    badge.appendChild(
      el(
        "text",
        {
          x: bx + bw / 2,
          y: by + 10.2,
          "text-anchor": "middle",
          "font-size": "8.8",
          "font-weight": "700",
          fill: "#ffffff"
        },
        "! 报警"
      )
    );
    alarmG.appendChild(badge);
    g.appendChild(alarmG);
  }

  /**
   * 绘制带标准 IEC 电气图标的 2D 开关柜节点 (严格红=带电 / 灰=不带电，无文字挤压冲突)
   */
  function drawCabinetNode(svg, opts) {
    const g = el("g", {
      class:
        "sld-node" +
        (opts.selected ? " is-selected" : "") +
        (opts.highlighted ? " is-target" : "") +
        (opts.isPlayerHere ? " is-player-here" : "") +
        (opts.isAlarming ? " is-alarming" : ""),
      "data-cab-id": opts.id,
      tabindex: "0",
      role: "button",
      "aria-label": opts.code + " " + opts.title + (opts.isAlarming ? " (报警中)" : "")
    });

    const x = opts.cx - opts.w / 2;
    const y = opts.cy - opts.h / 2;

    const stroke = opts.energizedOut ? COLORS.live : COLORS.boxStroke;
    const fill = opts.energizedOut ? COLORS.liveFill : COLORS.boxFill;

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

    // 顶部紧凑编号与简称
    const headerText = opts.subCode ? opts.code + "·" + opts.subCode : opts.code;
    g.appendChild(
      el(
        "text",
        {
          x: opts.cx,
          y: y + 13.5,
          "text-anchor": "middle",
          "font-size": "11",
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
          y: y + 24.5,
          "text-anchor": "middle",
          "font-size": "9.5",
          "font-weight": "500",
          fill: COLORS.textMuted
        },
        opts.title
      )
    );

    // 水平母联型柜体 (G07, G10, G15, G16, LV_TIE)
    if (opts.horizontal) {
      drawHorizontalTieInternals(
        g,
        opts.cx,
        y + 44,
        opts.truck === "work",
        Boolean(opts.breaker),
        opts.breaker === "closed",
        wireColor(opts.busInLive),
        wireColor(opts.busOutLive !== undefined ? opts.busOutLive : opts.energizedOut)
      );
      if (opts.footerText) {
        g.appendChild(
          el(
            "text",
            {
              x: opts.cx,
              y: y + opts.h - 5,
              "text-anchor": "middle",
              "font-size": "9.5",
              "font-weight": "600",
              fill: COLORS.textMuted
            },
            opts.footerText
          )
        );
      }
      if (opts.isPlayerHere) {
        drawPlayerLocationBadge(g, x, y, opts.w, opts.h);
      }
      if (opts.isAlarming) {
        drawPointAlarmOverlay(g, x, y, opts.w, opts.h, false);
      }
      svg.appendChild(g);
      return;
    }

    // 垂直进线/馈线/PT/VSI/低压柜内部标准图标区
    const stemX = opts.hasEarth || opts.hasGroundWire ? opts.cx - 5 : opts.cx;
    const isWork = opts.truck === "work";
    const isClosed = opts.breaker === "closed";
    const topCol = wireColor(opts.busInLive);
    const botCol = wireColor(opts.energizedOut);

    const schemTop = y + 29;
    const schemBot = y + opts.h - 3;
    const yTruckTop = schemTop + 7;
    const yTruckBot = schemBot - 8;

    // 顶部与底部短引线
    g.appendChild(
      el("line", {
        x1: stemX,
        y1: schemTop,
        x2: stemX,
        y2: yTruckTop - 2,
        stroke: topCol,
        "stroke-width": 1.8
      })
    );
    g.appendChild(
      el("line", {
        x1: stemX,
        y1: yTruckBot + 2,
        x2: stemX,
        y2: schemBot,
        stroke: botCol,
        "stroke-width": 1.8
      })
    );

    if (opts.truck) {
      drawVerticalTruckPair(g, stemX, yTruckTop, yTruckBot, isWork, topCol, botCol);
    }

    const yBrkTop = yTruckTop + 8;
    const yBrkBot = yTruckBot - 8;
    if (opts.breaker) {
      drawVerticalBreaker(g, stemX, yBrkTop, yBrkBot, isClosed, botCol);
    } else if (opts.isPt) {
      drawMiniPtIcon(g, stemX, (yBrkTop + yBrkBot) / 2, botCol);
    } else {
      g.appendChild(
        el("line", {
          x1: stemX,
          y1: yBrkTop,
          x2: stemX,
          y2: yBrkBot,
          stroke: botCol,
          "stroke-width": 2
        })
      );
    }

    // 左上内部角落：2选1 钥匙/挂锁图标 (G04 / G12) 或 退运锁定 × 图标 (G20)
    if (opts.twoOfOneState) {
      drawTwoOfOneLockIcon(g, x + 14, y + 41, opts.twoOfOneState === "unlocked");
    } else if (opts.decommissioned) {
      drawDecommissionedIcon(g, x + 14, y + 41);
    }

    // 右下分支：标准 IEC 接地刀闸 ⏚ (含 G04 / G12!) 或 进线临时高压接地线 ⏚
    if (opts.hasEarth) {
      drawEarthingSwitchIcon(g, stemX, y + opts.h - 16, opts.earth === "closed", false);
    } else if (opts.hasGroundWire) {
      drawEarthingSwitchIcon(g, stemX, y + opts.h - 15, Boolean(opts.groundWire), true);
    }

    if (opts.isPlayerHere) {
      drawPlayerLocationBadge(g, x, y, opts.w, opts.h);
    }
    if (opts.isAlarming) {
      drawPointAlarmOverlay(g, x, y, opts.w, opts.h, false);
    }

    svg.appendChild(g);
  }

  function drawSourceNode(svg, id, cx, cy, label, live, selected, highlighted, isAlarming) {
    const g = el("g", {
      class:
        "sld-node" +
        (selected ? " is-selected" : "") +
        (highlighted ? " is-target" : "") +
        (isAlarming ? " is-alarming" : ""),
      "data-cab-id": id,
      tabindex: "0",
      role: "button",
      "aria-label": label + (isAlarming ? " (报警中)" : "")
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
        fill: live ? COLORS.liveFill : COLORS.boxFill,
        stroke: live ? COLORS.live : COLORS.dead,
        "stroke-width": live ? 1.8 : 1.4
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
          fill: live ? COLORS.live : COLORS.textMuted
        },
        live ? "市电正常 10.2kV" : "市电失压 (<25%)"
      )
    );
    if (isAlarming) {
      drawPointAlarmOverlay(g, cx - w / 2, cy - h / 2, w, h, false);
    }
    svg.appendChild(g);
  }

  function drawMotorUnit(svg, motorId, cx, cy, code, subLabel, motorState, standbyReady, opts) {
    const motorNum = motorId === "C01_1" ? "1#" : motorId === "C01_2" ? "2#" : "3#";
    const isSelected = Boolean(opts && opts.selected);
    const isTarget = Boolean(opts && opts.highlighted);
    const isAlarming = Boolean(opts && opts.isAlarming);
    const g = el("g", {
      class:
        "sld-node sld-motor-node" +
        (isSelected ? " is-selected" : "") +
        (isTarget ? " is-target" : "") +
        (isAlarming ? " is-alarming" : ""),
      "data-motor-id": motorId,
      tabindex: "0",
      role: "button",
      "aria-label": motorNum + "空压机 " + code + " 中控室远程启停" + (isAlarming ? " (报警中)" : "")
    });
    const w = 136;
    const h = 64;
    const isRunning = Boolean(motorState.running);
    const stroke = isRunning ? COLORS.live : COLORS.dead;
    const fill = isRunning ? COLORS.liveFill : COLORS.boxFill;
    let statusStr = standbyReady ? "备用待命" : "停机待起动";
    const statusColor = isRunning ? COLORS.live : COLORS.textMuted;

    if (motorState.mode === "dol") {
      statusStr = "工频运行 50.0Hz";
    } else if (motorState.mode === "vsi_ramp") {
      statusStr = "变频软起 " + motorState.freq.toFixed(0) + "Hz";
    } else if (motorState.mode === "vsi_run") {
      statusStr = "变频运行 " + motorState.freq.toFixed(0) + "Hz";
    }

    if (isTarget || isSelected) {
      g.appendChild(
        el("rect", {
          x: cx - w / 2 - 4,
          y: cy - h / 2 - 4,
          width: w + 8,
          height: h + 8,
          rx: 34,
          fill: "none",
          stroke: isTarget ? COLORS.live : COLORS.ink,
          "stroke-width": isTarget ? 2.4 : 2,
          "stroke-dasharray": isTarget ? "5 2.5" : null
        })
      );
    }

    g.appendChild(
      el("rect", {
        class: "node-box",
        x: cx - w / 2,
        y: cy - h / 2,
        width: w,
        height: h,
        rx: 32,
        fill: fill,
        stroke: stroke,
        "stroke-width": isRunning ? 2.2 : 1.4
      })
    );
    g.appendChild(
      el(
        "text",
        {
          x: cx,
          y: cy - 13,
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
          y: cy - 1,
          "text-anchor": "middle",
          "font-size": "9.5",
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
          y: cy + 12,
          "text-anchor": "middle",
          "font-size": "10.5",
          "font-weight": "700",
          fill: statusColor
        },
        statusStr
      )
    );
    g.appendChild(
      el(
        "text",
        {
          x: cx,
          y: cy + 24,
          "text-anchor": "middle",
          "font-size": "8.8",
          "font-weight": "600",
          fill: COLORS.inkSoft
        },
        "点击中控启停"
      )
    );
    if (isAlarming) {
      drawPointAlarmOverlay(g, cx - w / 2, cy - h / 2, w, h, true);
    }
    svg.appendChild(g);
  }

  function drawTransformer(svg, cx, cy, label, live, labelSide) {
    const color = wireColor(live);
    const isLeft = labelSide === "left";
    const tx = isLeft ? cx - 22 : cx + 22;
    const anchor = isLeft ? "end" : "start";
    const g = el("g", {});
    g.appendChild(
      el("circle", {
        cx: cx,
        cy: cy - 9,
        r: 14,
        fill: live ? COLORS.liveFill : COLORS.boxFill,
        stroke: color,
        "stroke-width": 2
      })
    );
    g.appendChild(
      el("circle", {
        cx: cx,
        cy: cy + 9,
        r: 14,
        fill: live ? COLORS.liveFill : COLORS.boxFill,
        stroke: color,
        "stroke-width": 2
      })
    );
    g.appendChild(
      el(
        "text",
        {
          x: tx,
          y: cy - 3,
          "text-anchor": anchor,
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
          x: tx,
          y: cy + 12,
          "text-anchor": anchor,
          "font-size": "10",
          fill: live ? COLORS.live : COLORS.textMuted
        },
        "2500kVA 10/0.4kV"
      )
    );
    svg.appendChild(g);
  }

  function drawCapBank(svg, cx, yTop, label, live) {
    const color = wireColor(live);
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

    const sel = uiState && uiState.selectedCabId;
    const selMotor = (uiState && uiState.selectedMotorId) || null;
    const target = uiState && uiState.targetCabId;
    const playerCab = (uiState && uiState.playerCabId) || null;
    const alarmPoints = (uiState && uiState.alarmPoints) || null;
    function hasPointAlarm(id) {
      return Boolean(alarmPoints && alarmPoints[id]);
    }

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
    drawLine(svg, 267, 60, 267, 80, wireColor(state.sources.SRC1), 2.6);
    drawLine(
      svg,
      267,
      156,
      267,
      busY,
      wireColor(b1Live && state.cabinets.G01.truck === "work" && state.cabinets.G01.breaker === "closed"),
      2.8
    );
    drawLine(svg, 120, 156, 120, busY, wireColor(b1Live), 2.2);

    drawLine(svg, 772, 60, 772, 80, wireColor(state.sources.SRC2), 2.6);
    drawLine(
      svg,
      772,
      156,
      772,
      busY,
      wireColor(b2Live && state.cabinets.G08.truck === "work" && state.cabinets.G08.breaker === "closed"),
      2.8
    );
    drawLine(svg, 642, 156, 642, busY, wireColor(b2Live), 2.2);

    drawLine(svg, 1222, 60, 1222, 80, wireColor(state.sources.SRC3), 2.6);
    drawLine(
      svg,
      1222,
      156,
      1222,
      busY,
      wireColor(b3Live && state.cabinets.G22.truck === "work" && state.cabinets.G22.breaker === "closed"),
      2.8
    );
    drawLine(svg, 1362, 156, 1362, busY, wireColor(b3Live), 2.2);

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
            "text-anchor": "middle",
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
            "text-anchor": "middle",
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
    drawCapBank(svg, 75, 324, "C1 1200kvar", derived.cap1Live);
    drawCapBank(svg, 917, 324, "C2 1200kvar", derived.cap2Live);
    drawCapBank(svg, 1459, 324, "C3 1200kvar", derived.cap3Live);

    // 1#主变 TR1 & 0.4kV I段
    drawLine(svg, 171, 324, 171, 385, wireColor(derived.tr1Live), 2.4);
    drawTransformer(svg, 171, 408, "TR1 (1#主变)", derived.tr1Live, "left");
    drawLine(svg, 171, 431, 171, 460, wireColor(derived.tr1Live), 2.4);
    drawLine(svg, 171, 528, 171, 558, wireColor(derived.lvBus1Live), 2.8);
    drawLine(svg, 46, 558, 224, 558, wireColor(derived.lvBus1Live), 4.8);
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
    drawLine(svg, 821, 324, 821, 385, wireColor(derived.tr2Live), 2.4);
    drawTransformer(svg, 821, 408, "TR2 (2#主变)", derived.tr2Live);
    drawLine(svg, 821, 431, 821, 460, wireColor(derived.tr2Live), 2.4);
    drawLine(svg, 821, 528, 821, 558, wireColor(derived.lvBus2Live), 2.8);
    drawLine(svg, 774, 558, 952, 558, wireColor(derived.lvBus2Live), 4.8);
    svg.appendChild(
      el(
        "text",
        {
          x: 834,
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

    // 1# VSI 变频一拖二系统 (中心 X=496)：G11 居左 (cx=629) 垂直直贯 M·C01.2，G12 居右 (cx=725) 跨 G11 接 1#VSI 右侧
    const g04OutLive = b1Live && state.cabinets.G04.truck === "work" && state.cabinets.G04.breaker === "closed";
    const g12OutLive = b2Live && state.cabinets.G12.truck === "work" && state.cabinets.G12.breaker === "closed";
    const g11OutLive = b2Live && state.cabinets.G11.truck === "work" && state.cabinets.G11.breaker === "closed";
    const vsi1BusLive = derived.vsi1BusLive;
    const bh03OutLive = vsi1BusLive && state.cabinets.BH03.truck === "work" && state.cabinets.BH03.breaker === "closed";
    const c2SharedLive = g11OutLive || bh03OutLive;

    // 先绘制 G11 (x=629) 竖干线，使 G12 出线与 2选1 联锁虚线桥在 x=629 处跳弧清晰置顶
    drawLine(svg, 629, 324, 629, 593, wireColor(c2SharedLive), 2.6);
    drawPolyline(svg, "548,568 548,576 629,576", wireColor(c2SharedLive), 2.6);
    drawJunctionDot(svg, 629, 576, c2SharedLive);

    // G04 -> 1# VSI 左侧
    drawPolyline(svg, "363,324 363,396 428,396", wireColor(g04OutLive), 2.5);

    // G12 (x=725) -> 1# VSI 右侧 (564,396)，在跨越 G11 竖干线 (629,396) 处绘制标准 IEC 跨线绝缘跳弧
    drawPolyline(svg, "725,324 725,396 637,396", wireColor(g12OutLive), 2.5);
    drawLine(svg, 621, 396, 564, 396, wireColor(g12OutLive), 2.5);
    svg.appendChild(
      el("path", {
        d: "M621 396 A8 8 0 0 1 637 396",
        fill: "none",
        stroke: "#fafcfe",
        "stroke-width": 5.5,
        "stroke-linecap": "round"
      })
    );
    svg.appendChild(
      el("path", {
        d: "M621 396 A8 8 0 0 1 637 396",
        fill: "none",
        stroke: wireColor(g12OutLive),
        "stroke-width": 2.5,
        "stroke-linecap": "round"
      })
    );

    // 2选1机械程序锁联锁虚线桥 (Y=350，从 G04 x=363 延伸至 G12 x=725，在 x=629 处干净避让 G11 竖干线)
    drawLine(svg, 363, 350, 621, 350, COLORS.dead, 1.5, "4 3");
    drawLine(svg, 637, 350, 725, 350, COLORS.dead, 1.5, "4 3");
    svg.appendChild(
      el("path", {
        d: "M621 350 A8 8 0 0 1 637 350",
        fill: "none",
        stroke: "#fafcfe",
        "stroke-width": 4.2,
        "stroke-linecap": "round"
      })
    );
    svg.appendChild(
      el("path", {
        d: "M621 350 A8 8 0 0 1 637 350",
        fill: "none",
        stroke: COLORS.dead,
        "stroke-width": 1.5,
        "stroke-linecap": "round"
      })
    );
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
        fill: COLORS.boxFill,
        stroke: COLORS.dead,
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
          fill: COLORS.textDark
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
        fill: vsi1Live ? COLORS.liveFill : COLORS.boxFill,
        stroke: vsi1Live ? COLORS.live : COLORS.boxStroke,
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
          fill: vsi1Live ? COLORS.live : COLORS.textMuted
        },
        derived.vsi1StatusText
      )
    );

    drawLine(svg, 496, 416, 496, 428, wireColor(vsi1Live), 2.5);
    drawLine(svg, 496, 484, 496, 495, wireColor(vsi1BusLive), 2.5);
    drawLine(svg, 444, 495, 548, 495, wireColor(vsi1BusLive), 3.2);
    drawLine(svg, 444, 495, 444, 506, wireColor(vsi1BusLive), 2.4);
    drawLine(svg, 548, 495, 548, 506, wireColor(vsi1BusLive), 2.4);

    // ===== 笔直竖干线 + 水平 T 接支线：M·C01.1 (cx=267)、M·C01.2 (cx=629)、M·C01.3 (cx=1180) =====
    // 1) G03 (x=267) 垂直贯通进 M·C01.1 (x=267)，BH02 (444,568)->(444,576)->(267,576) 水平 T 接
    const g03OutLive = b1Live && state.cabinets.G03.truck === "work" && state.cabinets.G03.breaker === "closed";
    const bh02OutLive = vsi1BusLive && state.cabinets.BH02.truck === "work" && state.cabinets.BH02.breaker === "closed";
    const c1SharedLive = g03OutLive || bh02OutLive;
    drawLine(svg, 267, 324, 267, 593, wireColor(c1SharedLive), 2.6);
    drawPolyline(svg, "444,568 444,576 267,576", wireColor(c1SharedLive), 2.6);
    drawJunctionDot(svg, 267, 576, c1SharedLive);

    // 2# VSI 变频系统 (中心 X=1273)
    const g19OutLive = b3Live && state.cabinets.G19.truck === "work" && state.cabinets.G19.breaker === "closed";
    drawLine(svg, 1273, 324, 1273, 376, wireColor(g19OutLive), 2.5);

    svg.appendChild(
      el("rect", {
        x: 1210,
        y: 376,
        width: 126,
        height: 40,
        rx: 5,
        fill: g19OutLive ? COLORS.liveFill : COLORS.boxFill,
        stroke: g19OutLive ? COLORS.live : COLORS.boxStroke,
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
          fill: g19OutLive ? COLORS.live : COLORS.textMuted
        },
        derived.vsi2StatusText
      )
    );

    drawLine(svg, 1273, 416, 1273, 428, wireColor(g19OutLive), 2.5);
    const vsi2BusLive = derived.vsi2BusLive;
    drawLine(svg, 1273, 484, 1273, 495, wireColor(vsi2BusLive), 2.5);
    drawLine(svg, 1230, 495, 1318, 495, wireColor(vsi2BusLive), 3.2);
    drawLine(svg, 1230, 495, 1230, 506, wireColor(vsi2BusLive), 2.4);
    drawLine(svg, 1318, 495, 1318, 506, wireColor(vsi2BusLive), 2.4);

    // 3) G17 (x=1180) 垂直贯通进 M·C01.3 (x=1180)，BH05 (1230,568)->(1230,576)->(1180,576) 水平 T 接
    const g17OutLive = b3Live && state.cabinets.G17.truck === "work" && state.cabinets.G17.breaker === "closed";
    const bh05OutLive = vsi2BusLive && state.cabinets.BH05.truck === "work" && state.cabinets.BH05.breaker === "closed";
    const c3SharedLive = g17OutLive || bh05OutLive;
    drawLine(svg, 1180, 324, 1180, 593, wireColor(c3SharedLive), 2.6);
    drawPolyline(svg, "1230,568 1230,576 1180,576", wireColor(c3SharedLive), 2.6);
    drawJunctionDot(svg, 1180, 576, c3SharedLive);

    // G20 下游原 APSA 设备已拆除：绘制退运封端标识
    drawLine(svg, 1366, 324, 1366, 344, COLORS.dead, 2, "3 3");
    drawLine(svg, 1358, 344, 1374, 344, COLORS.dead, 2.2);
    svg.appendChild(
      el(
        "text",
        {
          x: 1366,
          y: 359,
          "text-anchor": "middle",
          "font-size": "10",
          "font-weight": "600",
          fill: COLORS.textMuted
        },
        "原APSA已拆"
      )
    );

    // 压缩空气汇流管至 TCN 制氮机 (Y=682，对齐电机中心 267 / 629 / 1180)
    const c1Air = derived.motors.C01_1.running;
    const c2Air = derived.motors.C01_2.running;
    const c3Air = derived.motors.C01_3.running;
    const anyAir = c1Air || c2Air || c3Air;
    drawPolyline(svg, "267,657 267,682 1080,682", wireColor(c1Air || c2Air), 2.6, "7 4");
    drawLine(svg, 629, 657, 629, 682, wireColor(c2Air), 2.6, "7 4");
    drawPolyline(svg, "1180,657 1180,682 1080,682 1080,710", wireColor(c3Air || anyAir), 2.6, "7 4");
    svg.appendChild(
      el(
        "text",
        {
          x: 692,
          y: 675,
          "font-size": "10.5",
          "font-weight": "600",
          fill: anyAir ? COLORS.live : COLORS.textMuted
        },
        "压缩空气总管 (C01.1 / C01.2 / C01.3 原料气汇流 → TCN 制氮机)"
      )
    );

    // 三台空压机居中正对 G03 (267)、G11 (629)、G17 (1180)，支持点击弹出中控室 DCS 启停控制
    drawMotorUnit(
      svg,
      "C01_1",
      267,
      625,
      "C01.1",
      "1#空压机 3900kW",
      derived.motors.C01_1,
      b1Live && state.cabinets.G03.truck === "work",
      { selected: selMotor === "C01_1", highlighted: target === "C01_1", isAlarming: hasPointAlarm("C01_1") }
    );
    drawMotorUnit(
      svg,
      "C01_2",
      629,
      625,
      "C01.2",
      "2#空压机 3900kW",
      derived.motors.C01_2,
      b2Live && state.cabinets.G11.truck === "work",
      { selected: selMotor === "C01_2", highlighted: target === "C01_2", isAlarming: hasPointAlarm("C01_2") }
    );
    drawMotorUnit(
      svg,
      "C01_3",
      1180,
      625,
      "C01.3",
      "3#空压机 3900kW",
      derived.motors.C01_3,
      b3Live && state.cabinets.G17.truck === "work",
      { selected: selMotor === "C01_3", highlighted: target === "C01_3", isAlarming: hasPointAlarm("C01_3") }
    );

    const tcnLive = tcnLvLive && anyAir;
    svg.appendChild(
      el("rect", {
        x: 908,
        y: 710,
        width: 424,
        height: 66,
        rx: 6,
        fill: tcnLive ? COLORS.liveFill : COLORS.boxFill,
        stroke: tcnLive ? COLORS.live : COLORS.dead,
        "stroke-width": tcnLive ? 1.8 : 1.4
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
          fill: tcnLive ? COLORS.live : COLORS.textMuted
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
    drawSourceNode(svg, "SRC1", 267, 39, "10kV I段市电", state.sources.SRC1, sel === "SRC1", target === "SRC1", hasPointAlarm("SRC1"));
    drawSourceNode(svg, "SRC2", 772, 39, "10kV II段市电", state.sources.SRC2, sel === "SRC2", target === "SRC2", hasPointAlarm("SRC2"));
    drawSourceNode(svg, "SRC3", 1222, 39, "10kV III段市电", state.sources.SRC3, sel === "SRC3", target === "SRC3", hasPointAlarm("SRC3"));

    // BZT 备自投压板快捷状态框 (带连接片开合图标)
    const bztG = el("g", {
      class: "sld-node",
      "data-cab-id": "G10",
      tabindex: "0",
      role: "button",
      "aria-label": "G10 备自投压板状态"
    });
    addTitle(bztG, "G10 BZTLINK 压板: " + (state.bztLink ? "已投用 (连片闭合)" : "已退出 (连片断开)"));
    bztG.appendChild(
      el("rect", {
        class: "node-box",
        x: 422,
        y: 114,
        width: 148,
        height: 26,
        rx: 4,
        fill: COLORS.boxFill,
        stroke: COLORS.boxStroke,
        "stroke-width": 1.3
      })
    );
    // 连接片小图标 (左侧 x=432..452)
    bztG.appendChild(el("circle", { cx: 434, cy: 127, r: 2, fill: COLORS.ink }));
    bztG.appendChild(el("circle", { cx: 450, cy: 127, r: 2, fill: state.bztLink ? COLORS.ink : "#ffffff", stroke: COLORS.ink, "stroke-width": 1.3 }));
    if (state.bztLink) {
      bztG.appendChild(el("line", { x1: 434, y1: 127, x2: 450, y2: 127, stroke: COLORS.ink, "stroke-width": 2.2, "stroke-linecap": "round" }));
    } else {
      bztG.appendChild(el("line", { x1: 434, y1: 127, x2: 448, y2: 119, stroke: COLORS.deadStroke, "stroke-width": 2, "stroke-linecap": "round" }));
    }
    bztG.appendChild(
      el(
        "text",
        {
          x: 508,
          y: 131,
          "text-anchor": "middle",
          "font-size": "10.5",
          "font-weight": "700",
          fill: COLORS.textDark
        },
        "BZTLINK: " + (state.bztLink ? "已投用" : "已退出")
      )
    );
    svg.appendChild(bztG);

    // 1. 顶部进线与 PT 柜 (G01, G02, G08, G09, G21, G22)
    const topCabs = [
      { id: "G02", sub: "AH02", cx: 120, cy: 118, w: 88, h: 76, title: "I段 PT柜", busIn: b1Live, live: b1Live && state.cabinets.G02.truck === "work", isPt: true },
      { id: "G01", sub: "AH01", cx: 267, cy: 118, w: 88, h: 76, title: "I段进线柜", busIn: state.sources.SRC1, live: b1Live && state.cabinets.G01.breaker === "closed" && state.cabinets.G01.truck === "work", hasGroundWire: true },
      { id: "G09", sub: "AH09", cx: 642, cy: 118, w: 88, h: 76, title: "II段 PT柜", busIn: b2Live, live: b2Live && state.cabinets.G09.truck === "work", isPt: true },
      { id: "G08", sub: "AH08", cx: 772, cy: 118, w: 88, h: 76, title: "II段进线柜", busIn: state.sources.SRC2, live: b2Live && state.cabinets.G08.breaker === "closed" && state.cabinets.G08.truck === "work", hasGroundWire: true },
      { id: "G22", sub: "AH22", cx: 1222, cy: 118, w: 88, h: 76, title: "III段进线柜", busIn: state.sources.SRC3, live: b3Live && state.cabinets.G22.breaker === "closed" && state.cabinets.G22.truck === "work", hasGroundWire: true },
      { id: "G21", sub: "AH21", cx: 1362, cy: 118, w: 88, h: 76, title: "III段 PT柜", busIn: b3Live, live: b3Live && state.cabinets.G21.truck === "work", isPt: true }
    ];
    topCabs.forEach(function (item) {
      const c = state.cabinets[item.id];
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
        isPt: item.isPt,
        busInLive: item.busIn,
        energizedOut: item.live,
        hasGroundWire: item.hasGroundWire,
        groundWire: Boolean(c.groundWire),
        selected: sel === item.id,
        highlighted: target === item.id,
        isPlayerHere: playerCab === item.id,
        isAlarming: hasPointAlarm(item.id)
      });
    });

    // 2. 水平母联隔离与断路器柜 (G07, G10, G15, G16)
    const tieCabs = [
      { id: "G07", sub: "AH07", cx: 453, cy: 186, w: 74, h: 68, title: "I-II隔离", busIn: b1Live, busOut: tie12Closed || tie12MidLive, live: tie12Closed },
      { id: "G10", sub: "AH10", cx: 537, cy: 186, w: 78, h: 68, title: "I-II母联", busIn: tie12Closed || tie12MidLive, busOut: b2Live, live: tie12Closed },
      { id: "G15", sub: "AH15", cx: 1007, cy: 186, w: 74, h: 68, title: "II-III隔离", busIn: b2Live, busOut: tie23Closed || tie23MidLive, live: tie23Closed },
      { id: "G16", sub: "AH16", cx: 1091, cy: 186, w: 78, h: 68, title: "II-III母联", busIn: tie23Closed || tie23MidLive, busOut: b3Live, live: tie23Closed }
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
        horizontal: true,
        truck: c.truck,
        breaker: c.breaker,
        busInLive: item.busIn,
        busOutLive: item.busOut,
        energizedOut: item.live,
        footerText: item.sub,
        selected: sel === item.id,
        highlighted: target === item.id,
        isPlayerHere: playerCab === item.id,
        isAlarming: hasPointAlarm(item.id)
      });
    });

    // 3. 12面 10kV 馈线柜 (全量展示小车 + 断路器 + 接地刀 ⏚，G04/G12 同步展示 2选1 钥匙/挂锁图标!)
    const feederCabs = [
      { id: "G05", sub: "AH05", cx: 75, title: "电容 C1", busIn: b1Live, live: derived.cap1Live },
      { id: "G06", sub: "AH06", cx: 171, title: "1#主变柜", busIn: b1Live, live: derived.tr1Live },
      { id: "G03", sub: "AH03", cx: 267, title: "C01.1工频", busIn: b1Live, live: g03OutLive },
      { id: "G04", sub: "AH04", cx: 363, title: "1#变频I段", busIn: b1Live, live: g04OutLive, twoOfOne: true },
      { id: "G11", sub: "AH11", cx: 629, title: "C01.2工频", busIn: b2Live, live: g11OutLive },
      { id: "G12", sub: "AH12", cx: 725, title: "1#变频II段", busIn: b2Live, live: g12OutLive, twoOfOne: true },
      { id: "G14", sub: "AH14", cx: 821, title: "2#主变柜", busIn: b2Live, live: derived.tr2Live },
      { id: "G13", sub: "AH13", cx: 917, title: "电容 C2", busIn: b2Live, live: derived.cap2Live },
      { id: "G17", sub: "AH17", cx: 1180, title: "C01.3工频", busIn: b3Live, live: g17OutLive },
      { id: "G19", sub: "AH19", cx: 1273, title: "2#变频进线", busIn: b3Live, live: g19OutLive },
      { id: "G20", sub: "AH20", cx: 1366, title: "原APSA(已拆)", busIn: b3Live, live: false, decommissioned: true },
      { id: "G18", sub: "AH18", cx: 1459, title: "电容 C3", busIn: b3Live, live: derived.cap3Live }
    ];
    feederCabs.forEach(function (item) {
      const c = state.cabinets[item.id];
      drawCabinetNode(svg, {
        id: item.id,
        code: item.id,
        subCode: item.sub,
        cx: item.cx,
        cy: 281,
        w: 86,
        h: 86,
        title: item.title,
        truck: c.truck,
        breaker: c.breaker,
        hasEarth: true,
        earth: c.earth,
        twoOfOneState: item.twoOfOne ? (state.vsi1KeyHolder === item.id ? "unlocked" : "locked") : null,
        decommissioned: Boolean(item.decommissioned),
        busInLive: item.busIn,
        energizedOut: item.live,
        selected: sel === item.id,
        highlighted: target === item.id,
        isPlayerHere: playerCab === item.id,
        isAlarming: hasPointAlarm(item.id)
      });
    });

    // 4. VSI 切换柜 (BH01 - BH06)
    const bhCabs = [
      { id: "BH01", cx: 496, cy: 456, w: 118, h: 56, title: "1#VSI隔离+PT", busIn: vsi1Live, live: vsi1BusLive, isPt: true },
      { id: "BH02", cx: 444, cy: 537, w: 92, h: 62, title: "VSI出线→C01.1", busIn: vsi1BusLive, live: bh02OutLive },
      { id: "BH03", cx: 548, cy: 537, w: 92, h: 62, title: "VSI出线→C01.2", busIn: vsi1BusLive, live: bh03OutLive },
      { id: "BH04", cx: 1273, cy: 456, w: 118, h: 56, title: "2#VSI隔离+PT", busIn: g19OutLive, live: vsi2BusLive, isPt: true },
      { id: "BH05", cx: 1230, cy: 537, w: 84, h: 62, title: "出线→C01.3", busIn: vsi2BusLive, live: bh05OutLive },
      { id: "BH06", cx: 1318, cy: 537, w: 84, h: 62, title: "VSI-2备用", busIn: vsi2BusLive, live: vsi2BusLive && state.cabinets.BH06.truck === "work" && state.cabinets.BH06.breaker === "closed" }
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
        isPt: item.isPt,
        busInLive: item.busIn,
        energizedOut: item.live,
        selected: sel === item.id,
        highlighted: target === item.id,
        isPlayerHere: playerCab === item.id,
        isAlarming: hasPointAlarm(item.id)
      });
    });

    // 5. 0.4kV 低压总开关与水平母联 (A01, B01, LV_TIE)
    const lvCabs = [
      { id: "A01", cx: 171, cy: 494, w: 92, h: 68, title: "0.4kV I段总开关", busIn: derived.tr1Live, live: derived.lvBus1Live && state.cabinets.A01.breaker === "closed" },
      { id: "B01", cx: 821, cy: 494, w: 92, h: 68, title: "0.4kV II段总开关", busIn: derived.tr2Live, live: derived.lvBus2Live && state.cabinets.B01.breaker === "closed" },
      { id: "LV_TIE", cx: 496, cy: 742, w: 92, h: 66, title: "0.4kV母联冷备", horizontal: true, busIn: derived.lvBus1Live, busOut: derived.lvBus2Live, live: derived.lvTieConducting }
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
        horizontal: Boolean(item.horizontal),
        truck: c.truck,
        breaker: c.breaker,
        busInLive: item.busIn,
        busOutLive: item.busOut,
        energizedOut: item.live,
        selected: sel === item.id,
        highlighted: target === item.id,
        isPlayerHere: playerCab === item.id,
        isAlarming: hasPointAlarm(item.id)
      });
    });
  }

  window.ALDiagramRenderer = {
    renderDiagram: renderDiagram
  };
})();
