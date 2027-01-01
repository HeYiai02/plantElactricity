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
  const POINTER_LOCK_SENSITIVITY = 0.0022;
  const DRAG_LOOK_SENSITIVITY = 0.0032;
  const POINTER_LOCK_SPIKE_CLAMP = 260;
  const POINTER_LOCK_GLITCH_DROP = 500;
  const HVX_CULL_DIST_SQ = 9.5 * 9.5;
  const HVX_CULL_MOVE_THRESHOLD_SQ = 0.4 * 0.4;
  const MOUSE_SENS_STORAGE_KEY = "al_3d_mouse_sens";
  const MOUSE_SENS_PRESETS = { low: 0.7, medium: 1.0, high: 1.45 };
  const PERF_MODE_STORAGE_KEY = "al_3d_perf_mode";
  const DRS_STEPS = [1.0, 0.88, 0.78, 0.68, 0.65];
  const DRS_CHECK_INTERVAL_MS = 900;
  const INTERACT_MAX_DIST = 5.4;
  const RAYCAST_THROTTLE_MS = 50; // <= 20 Hz 节流射线检测

  // 模块级预分配数学暂存对象，确保 tick() 与动态实例更新零 GC 分配
  let SCRATCH = null;
  function getScratch() {
    if (SCRATCH) return SCRATCH;
    SCRATCH = {
      m4: new THREE.Matrix4(),
      m4b: new THREE.Matrix4(),
      m4c: new THREE.Matrix4(),
      v2: new THREE.Vector2(),
      v3: new THREE.Vector3(),
      v3b: new THREE.Vector3(),
      v3s: new THREE.Vector3(),
      q: new THREE.Quaternion(),
      qb: new THREE.Quaternion(),
      euler: new THREE.Euler(0, 0, 0, "XYZ"),
      col: new THREE.Color(),
      zeroM4: new THREE.Matrix4().makeScale(0, 0, 0)
    };
    return SCRATCH;
  }

  function composeBoxMatrix(outM4, px, py, pz, sx, sy, sz, rx, ry, rz) {
    const sc = getScratch();
    sc.v3.set(px, py, pz);
    sc.euler.set(rx || 0, ry || 0, rz || 0, "XYZ");
    sc.q.setFromEuler(sc.euler);
    sc.v3s.set(sx, sy, sz);
    outM4.compose(sc.v3, sc.q, sc.v3s);
    return outM4;
  }

  /**
   * 静态几何 InstancedMesh 合批收集器：支持共享材质与逐实例染色，把全站建筑构件、陈设与 28 面柜静态五金合批为极少 Draw Call
   */
  function createInstancedBatcher() {
    const buckets = {};
    const order = [];
    return {
      add: function (key, geom, mat, worldMatrix, colorHex) {
        let b = buckets[key];
        if (!b) {
          b = { geom: geom, mat: mat, matrices: [], colors: [], useColor: false };
          buckets[key] = b;
          order.push(key);
        }
        b.matrices.push(worldMatrix.clone());
        if (colorHex !== undefined && colorHex !== null) {
          b.useColor = true;
          b.colors.push(colorHex);
        } else {
          b.colors.push(0xffffff);
        }
      },
      flush: function (scene) {
        const meshes = [];
        const tmpCol = new THREE.Color();
        for (let i = 0; i < order.length; i++) {
          const b = buckets[order[i]];
          const count = b.matrices.length;
          if (count === 0) continue;
          const im = new THREE.InstancedMesh(b.geom, b.mat, count);
          im.frustumCulled = false;
          for (let j = 0; j < count; j++) {
            im.setMatrixAt(j, b.matrices[j]);
            if (b.useColor) {
              tmpCol.setHex(b.colors[j]);
              im.setColorAt(j, tmpCol);
            }
          }
          im.instanceMatrix.needsUpdate = true;
          if (b.useColor && im.instanceColor) im.instanceColor.needsUpdate = true;
          scene.add(im);
          meshes.push(im);
        }
        return meshes;
      }
    };
  }

  /**
   * 动态 InstancedMesh 池构建器 (支持按柜体按需更新单实例矩阵/颜色，保持 100% 3D 动效与极低 Draw Call)
   */
  function createDynamicInstanceManager() {
    const pools = {};
    const order = [];
    return {
      alloc: function (key, geom, mat, useColor) {
        let p = pools[key];
        if (!p) {
          p = {
            geom: geom,
            mat: mat,
            useColor: Boolean(useColor),
            initMatrices: [],
            initColors: [],
            mesh: null
          };
          pools[key] = p;
          order.push(key);
        }
        const idx = p.initMatrices.length;
        p.initMatrices.push(new THREE.Matrix4().makeScale(0, 0, 0));
        if (p.useColor) p.initColors.push(new THREE.Color(0xffffff));
        return idx;
      },
      flush: function (scene) {
        for (let i = 0; i < order.length; i++) {
          const p = pools[order[i]];
          const count = p.initMatrices.length;
          if (count === 0) continue;
          const im = new THREE.InstancedMesh(p.geom, p.mat, count);
          im.frustumCulled = false;
          im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
          for (let j = 0; j < count; j++) {
            im.setMatrixAt(j, p.initMatrices[j]);
            if (p.useColor) {
              im.setColorAt(j, p.initColors[j]);
            }
          }
          im.instanceMatrix.needsUpdate = true;
          if (p.useColor && im.instanceColor) im.instanceColor.needsUpdate = true;
          scene.add(im);
          p.mesh = im;
        }
      },
      setMatrix: function (key, idx, mat4) {
        const p = pools[key];
        if (!p) return;
        if (p.mesh) {
          p.mesh.setMatrixAt(idx, mat4);
          p.mesh.instanceMatrix.needsUpdate = true;
        } else if (idx < p.initMatrices.length) {
          p.initMatrices[idx].copy(mat4);
        }
      },
      setColorHex: function (key, idx, hex) {
        const p = pools[key];
        if (!p || !p.useColor) return;
        const sc = getScratch();
        sc.col.setHex(hex);
        if (p.mesh) {
          p.mesh.setColorAt(idx, sc.col);
          if (p.mesh.instanceColor) p.mesh.instanceColor.needsUpdate = true;
        } else if (idx < p.initColors.length) {
          p.initColors[idx].copy(sc.col);
        }
      }
    };
  }

  /**
   * 构造沿 Y 轴、省略底盖的 6 段圆柱 (16 面替代原 32 面，视觉一致且大幅降低铰链/报警底座/极柱面数)
   */
  function buildTopCappedCylYGeometry(radius, height, radialSegs) {
    const r = radius || 1;
    const h = height || 1;
    const halfH = h / 2;
    const segs = radialSegs || 6;
    const pos = [];
    const norm = [];
    const uv = [];
    const indices = [];

    for (let i = 0; i <= segs; i++) {
      const t = (i / segs) * Math.PI * 2;
      const cx = Math.cos(t);
      const cz = Math.sin(t);
      pos.push(cx * r, -halfH, cz * r, cx * r, halfH, cz * r);
      norm.push(cx, 0, cz, cx, 0, cz);
      uv.push(i / segs, 0, i / segs, 1);
    }
    for (let i = 0; i < segs; i++) {
      const b = i * 2;
      indices.push(b, b + 3, b + 1, b, b + 2, b + 3);
    }

    const capBase = pos.length / 3;
    for (let i = 0; i < segs; i++) {
      const t = (i / segs) * Math.PI * 2;
      const cx = Math.cos(t);
      const cz = Math.sin(t);
      pos.push(cx * r, halfH, cz * r);
      norm.push(0, 1, 0);
      uv.push(0.5 + cx * 0.5, 0.5 + cz * 0.5);
    }
    for (let i = 1; i < segs - 1; i++) {
      indices.push(capBase, capBase + i + 1, capBase + i);
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    geom.setAttribute("normal", new THREE.Float32BufferAttribute(norm, 3));
    geom.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    geom.setIndex(indices);
    return geom;
  }

  /**
   * 构造沿 Z 轴、省略柜门内部不可见背盖的 6 段圆柱 (16 面替代原 14 段 56 面，大幅降低 450+ 圆柱实例总面数)
   */
  function buildFrontCappedCylZGeometry(radialSegs) {
    const segs = radialSegs || 6;
    const pos = [];
    const norm = [];
    const uv = [];
    const indices = [];

    // 1. 侧面环带 (z: -0.5 .. +0.5)
    for (let i = 0; i <= segs; i++) {
      const t = (i / segs) * Math.PI * 2;
      const cx = Math.cos(t);
      const cy = Math.sin(t);
      pos.push(cx, cy, -0.5, cx, cy, 0.5);
      norm.push(cx, cy, 0, cx, cy, 0);
      uv.push(i / segs, 0, i / segs, 1);
    }
    for (let i = 0; i < segs; i++) {
      const b = i * 2;
      indices.push(b, b + 1, b + 3, b, b + 3, b + 2);
    }

    // 2. 前端面盖板 (z = +0.5，面向走廊可见，扇形三角仅 segs - 2 面)
    const capBase = pos.length / 3;
    for (let i = 0; i < segs; i++) {
      const t = (i / segs) * Math.PI * 2;
      const cx = Math.cos(t);
      const cy = Math.sin(t);
      pos.push(cx, cy, 0.5);
      norm.push(0, 0, 1);
      uv.push(0.5 + cx * 0.5, 0.5 + cy * 0.5);
    }
    for (let i = 1; i < segs - 1; i++) {
      indices.push(capBase, capBase + i, capBase + i + 1);
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    geom.setAttribute("normal", new THREE.Float32BufferAttribute(norm, 3));
    geom.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    geom.setIndex(indices);
    return geom;
  }

  /**
   * 通用合批 BufferGeometry 累加器：将多个变换后网格（可重映射 UV）合并为单 Draw Call 静态缓冲
   */
  function createMergedGeomBuilder() {
    return { pos: [], norm: [], uv: [], indices: [] };
  }

  function appendGeometryTransformed(builder, geom, worldMatrix, uvRemapFn) {
    const posAttr = geom.getAttribute("position");
    if (!posAttr) return 0;
    const normAttr = geom.getAttribute("normal");
    const uvAttr = geom.getAttribute("uv");
    const indexAttr = geom.getIndex();
    const baseVert = builder.pos.length / 3;
    const v = new THREE.Vector3();
    const n = new THREE.Vector3();
    const normalMat = new THREE.Matrix3().getNormalMatrix(worldMatrix);

    for (let i = 0; i < posAttr.count; i++) {
      v.fromBufferAttribute(posAttr, i).applyMatrix4(worldMatrix);
      builder.pos.push(v.x, v.y, v.z);
      if (normAttr) {
        n.fromBufferAttribute(normAttr, i).applyMatrix3(normalMat).normalize();
      } else {
        n.set(0, 0, 1);
      }
      builder.norm.push(n.x, n.y, n.z);
      let u = uvAttr ? uvAttr.getX(i) : 0;
      let vv = uvAttr ? uvAttr.getY(i) : 0;
      if (uvRemapFn) {
        const res = uvRemapFn(u, vv, i, n.x, n.y, n.z);
        u = res[0];
        vv = res[1];
      }
      builder.uv.push(u, vv);
    }

    if (indexAttr) {
      for (let i = 0; i < indexAttr.count; i++) {
        builder.indices.push(baseVert + indexAttr.getX(i));
      }
    } else {
      for (let i = 0; i < posAttr.count; i++) {
        builder.indices.push(baseVert + i);
      }
    }
    return baseVert;
  }

  function finalizeMergedGeometry(builder) {
    const geom = new THREE.BufferGeometry();
    geom.setAttribute("position", new THREE.Float32BufferAttribute(builder.pos, 3));
    geom.setAttribute("normal", new THREE.Float32BufferAttribute(builder.norm, 3));
    geom.setAttribute("uv", new THREE.Float32BufferAttribute(builder.uv, 2));
    geom.setIndex(builder.indices);
    return geom;
  }

  /**
   * 构造合并 UV 浮雕几何体：1 个 Draw Call + 图集子格同时渲染上部低压门 + 凸起 3D 继电器/电表/CD40/CVD + 下部电缆室门面！
   * 局部坐标系 Y 直接对应柜体 root 高度 (y=0 地面)，Z=0 对应 frontFaceZ
   */
  function buildCabinetFrontReliefGeometry(uW, topH, lowH, midH, layout) {
    const pos = [];
    const norm = [];
    const uv = [];
    const indices = [];

    const totalH = 900;
    const upperPxH = 640;
    const lowerPxH = 256;
    const upY0 = lowH + midH + 0.005;
    const upY1 = lowH + midH + topH - 0.005;
    const upH = upY1 - upY0;
    const loY0 = 0.005;
    const loY1 = lowH - 0.005;

    function pushQuad(x0, y0, x1, y1, z, u0, v0, u1, v1) {
      const base = pos.length / 3;
      pos.push(x0, y0, z, x1, y0, z, x1, y1, z, x0, y1, z);
      norm.push(0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1);
      uv.push(u0, v0, u1, v0, u1, v1, u0, v1);
      indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }

    function upperV(y3d) {
      const frac = clamp((y3d - upY0) / upH, 0, 1);
      return (totalH - upperPxH + frac * upperPxH) / totalH;
    }

    // 1. 上部低压门整幅平面 (映射至画布顶部 0..640)
    pushQuad(-uW / 2, upY0, uW / 2, upY1, 0, 0, (totalH - upperPxH) / totalH, 1, 1);

    // 2. 下部电缆室门整幅平面 (映射至画布底部 644..900，留 4px 隔离带避免采样渗色)
    pushQuad(-uW / 2, loY0, uW / 2, loY1, 0, 0, 0, 1, lowerPxH / totalH);

    // 3. 上部 3D 物理凸起仪表面 (与 batcher 外壳厚度完全吻合)
    function addRaisedRect(x3d, y3d, rw, rh, zOff) {
      const x0 = x3d - rw / 2;
      const x1 = x3d + rw / 2;
      const y0 = y3d - rh / 2;
      const y1 = y3d + rh / 2;
      const u0 = clamp((x0 + uW / 2) / uW, 0, 1);
      const u1 = clamp((x1 + uW / 2) / uW, 0, 1);
      pushQuad(x0, y0, x1, y1, zOff, u0, upperV(y0), u1, upperV(y1));
    }

    if (layout.relay) {
      addRaisedRect(layout.relay.x, layout.relay.y, layout.relay.w - 0.004, layout.relay.h - 0.004, layout.relay.d + 0.0012);
    }
    if (layout.meter) {
      addRaisedRect(layout.meter.x, layout.meter.y, layout.meter.w - 0.004, layout.meter.h - 0.004, layout.meter.d + 0.0012);
    }
    layout.analogMeters.forEach(function (am) {
      addRaisedRect(am.x, am.y, am.w - 0.004, am.h - 0.004, am.d + 0.0012);
    });
    if (layout.cd40) {
      addRaisedRect(layout.cd40.x, layout.cd40.y, layout.cd40.w - 0.003, layout.cd40.h - 0.003, layout.cd40.d + 0.0012);
    }
    layout.cvdUnits.forEach(function (cu) {
      addRaisedRect(cu.x, cu.y, cu.w - 0.003, cu.h - 0.003, 0.0118);
    });

    const geom = new THREE.BufferGeometry();
    geom.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    geom.setAttribute("normal", new THREE.Float32BufferAttribute(norm, 3));
    geom.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    geom.setIndex(indices);
    return geom;
  }

  /**
   * 构造中门单 Draw Call 镂空门面几何体 (4 块无缝拼接环绕玻璃观察窗孔)
   */
  function buildMidDoorCutoutGeometry(doorW, midH, winY, winH, sideStileW) {
    const pos = [];
    const norm = [];
    const uv = [];
    const indices = [];

    function pushQuad(x0, y0, x1, y1) {
      const base = pos.length / 3;
      const z = 0.0246;
      pos.push(x0, y0, z, x1, y0, z, x1, y1, z, x0, y1, z);
      norm.push(0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1);
      uv.push(
        x0 / doorW, y0 / midH,
        x1 / doorW, y0 / midH,
        x1 / doorW, y1 / midH,
        x0 / doorW, y1 / midH
      );
      indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }

    pushQuad(0, winY + winH, doorW, midH); // 上半带 + 上饰框
    pushQuad(0, 0, doorW, winY); // 下半框 + 摇孔丝印
    pushQuad(0, winY, sideStileW, winY + winH); // 左立柱
    pushQuad(doorW - sideStileW, winY, doorW, winY + winH); // 右立柱

    const geom = new THREE.BufferGeometry();
    geom.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    geom.setAttribute("normal", new THREE.Float32BufferAttribute(norm, 3));
    geom.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    geom.setIndex(indices);
    return geom;
  }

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
    tex.anisotropy = Math.max(1, sceneApp.maxAnisotropy || 4);
    if (repeatX || repeatY) {
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(repeatX || 1, repeatY || 1);
    }
    if (sceneApp && Array.isArray(sceneApp.allTextures)) {
      sceneApp.allTextures.push(tex);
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

  /**
   * 8 块砖红绝缘胶垫共享单张 512x512 图集贴图 (上 384px 砖红防滑橡胶，下 128px 红白斜纹警示边带)
   */
  function createSharedInsulatingMatTexture() {
    const c = makeCanvas(512, 512);
    const ctx = c.getContext("2d");

    // 顶部区域 y: 0..384 (v: 0.25..1.0): 实景砖红色绝缘胶垫防滑细纹 #9A4A3E
    ctx.fillStyle = "#9A4A3E";
    ctx.fillRect(0, 0, 512, 384);
    ctx.fillStyle = "rgba(65, 24, 18, 0.24)";
    for (let x = 6; x < 512; x += 8) {
      ctx.fillRect(x, 0, 2, 384);
    }

    // 底部区域 y: 384..512 (v: 0.0..0.25): 红白斜纹警示胶带条
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 384, 512, 128);
    ctx.clip();
    ctx.fillStyle = "#DC2626";
    ctx.fillRect(0, 384, 512, 128);
    ctx.fillStyle = "#F8FAFC";
    const step = 64;
    for (let x = -160; x < 720; x += step) {
      ctx.beginPath();
      ctx.moveTo(x, 512);
      ctx.lineTo(x + 32, 512);
      ctx.lineTo(x + 32 + 128, 384);
      ctx.lineTo(x + 128, 384);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();

    const tex = createCanvasTexture(c, 1, 1);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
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

  function createSldWallboardCanvas() {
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
    ctx.fillText("10kV配电室 10kV / 0.4kV 一次系统模拟接线挂图 (PIX-09504-SLD)", 512, 41);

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

    return c;
  }

  function createDcAuxBankCanvas() {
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

    return c;
  }

  function createReactorPairCanvas(label, sublabel) {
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

    return c;
  }

  function createPpeCabinetCanvas() {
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

    return c;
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

  // ==================== 共享轻量 Lambert/Phong 材质与几何体缓存 ====================

  let SHARED_CAB_ASSETS = null;

  function getSharedCabinetAssets() {
    if (SHARED_CAB_ASSETS) return SHARED_CAB_ASSETS;

    const steelMat = new THREE.MeshLambertMaterial({ color: 0xcfcfd0 });
    const darkInteriorMat = new THREE.MeshLambertMaterial({ color: 0x1b2028 });
    const pixOuterMat = new THREE.MeshLambertMaterial({ color: 0x525860 });
    const pixInnerMat = new THREE.MeshLambertMaterial({ color: 0x8b9095 });
    const relayCaseMat = new THREE.MeshLambertMaterial({ color: 0x32373c });
    const meterCaseMat = new THREE.MeshLambertMaterial({ color: 0x282c30 });
    const cd40CaseMat = new THREE.MeshLambertMaterial({ color: 0xc5c8ca });
    const cvdCaseMat = new THREE.MeshLambertMaterial({ color: 0x23262a });
    const epdmRubberMat = new THREE.MeshLambertMaterial({ color: 0x1b1e21 });
    const blackPlasticMat = new THREE.MeshLambertMaterial({ color: 0x1e2227 });
    const handleMat = new THREE.MeshPhongMaterial({
      color: 0x363b42,
      specular: 0x5a6573,
      shininess: 42
    });
    const chromeMat = new THREE.MeshPhongMaterial({
      color: 0xd2d7dc,
      specular: 0xffffff,
      shininess: 96
    });
    const darkSteelMat = new THREE.MeshPhongMaterial({
      color: 0x4b5563,
      specular: 0x8b97a6,
      shininess: 54
    });
    const brassMat = new THREE.MeshPhongMaterial({
      color: 0xd4b66a,
      specular: 0xfff3c4,
      shininess: 82
    });
    const phenolicMat = new THREE.MeshLambertMaterial({ color: 0x9e9a7a });
    const whiteBarMat = new THREE.MeshBasicMaterial({ color: 0xf8fafc });
    const redPushMat = new THREE.MeshLambertMaterial({
      color: 0xdc2626,
      emissive: 0x280505
    });
    const glassMat = new THREE.MeshPhongMaterial({
      color: 0x9ec0de,
      specular: 0xe0f2fe,
      shininess: 110,
      transparent: true,
      opacity: 0.22,
      side: THREE.DoubleSide
    });
    const goldKeyMat = new THREE.MeshPhongMaterial({
      color: 0xfacc15,
      emissive: 0x3d1902,
      specular: 0xfffbeb,
      shininess: 92
    });
    const lotoRedMat = new THREE.MeshLambertMaterial({ color: 0xdc2626 });
    const lotoBlueMat = new THREE.MeshLambertMaterial({ color: 0x1d4ed8 });
    const poleMat = new THREE.MeshLambertMaterial({ color: 0x8b3a2b });
    const chassisMat = new THREE.MeshPhongMaterial({
      color: 0x64748b,
      specular: 0x94a3b8,
      shininess: 48
    });

    // 共享缓存低模几何体 (跨全部 28 面柜与房间建筑 InstancedMesh 复用，总三角面压降至 <= 28,500)
    const unitBoxGeom = new THREE.BoxGeometry(1, 1, 1);
    const unitPlaneGeom = new THREE.PlaneGeometry(1, 1);
    const unitCylZGeom = buildFrontCappedCylZGeometry(6);
    const unitCylYGeom = buildTopCappedCylYGeometry(1, 1, 6);
    const semSquareGeom = new THREE.PlaneGeometry(0.04, 0.04);
    const semCircleGeom = new THREE.CircleGeometry(0.0165, 10);
    const lampDomeGeom = new THREE.SphereGeometry(0.0125, 6, 3, 0, Math.PI * 2, 0, Math.PI / 2);
    lampDomeGeom.rotateX(Math.PI / 2);
    const poleGeom = buildTopCappedCylYGeometry(0.072, 0.44, 6);
    const midDoorCutoutGeom = buildMidDoorCutoutGeometry(0.886, 0.84, 0.24, 0.26, 0.145);

    // 合并 2选1 金钥匙 (轴杆 + 环柄 = 1 个几何体 1 DC)
    const keyBuilder = createMergedGeomBuilder();
    const shaftG = new THREE.BoxGeometry(0.01, 0.01, 0.042);
    appendGeometryTransformed(keyBuilder, shaftG, new THREE.Matrix4());
    shaftG.dispose();
    const bowG = new THREE.TorusGeometry(0.026, 0.007, 6, 12);
    const bowM4 = new THREE.Matrix4().makeTranslation(0, 0, 0.036);
    appendGeometryTransformed(keyBuilder, bowG, bowM4);
    bowG.dispose();
    const mergedKeyGeom = finalizeMergedGeometry(keyBuilder);

    // 合并中门开启动态钢背板 (仅在某柜门打开时随 dynMidDoorMesh 显示，常态关门 0 顶点/0 DC!)
    const doorBackBuilder = createMergedGeomBuilder();
    function addDoorBackBox(lx, ly, lz, sx, sy, sz) {
      const bg = new THREE.BoxGeometry(sx, sy, sz);
      appendGeometryTransformed(doorBackBuilder, bg, new THREE.Matrix4().makeTranslation(lx, ly, lz));
      bg.dispose();
    }
    const dbW = 0.886;
    const dbMidH = 0.84;
    const dbWinY = 0.24;
    const dbWinH = 0.26;
    const dbTopH = dbMidH - (dbWinY + dbWinH);
    const dbSideW = 0.145;
    addDoorBackBox(dbW / 2, dbWinY + dbWinH + dbTopH / 2, 0.012, dbW, dbTopH, 0.0235);
    addDoorBackBox(dbW / 2, dbWinY / 2, 0.012, dbW, dbWinY, 0.0235);
    addDoorBackBox(dbSideW / 2, dbWinY + dbWinH / 2, 0.012, dbSideW, dbWinH, 0.0235);
    addDoorBackBox(dbW - dbSideW / 2, dbWinY + dbWinH / 2, 0.012, dbSideW, dbWinH, 0.0235);
    const midDoorBackGeom = finalizeMergedGeometry(doorBackBuilder);

    const instMatteStdMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
    const instMetalStdMat = new THREE.MeshPhongMaterial({
      color: 0xffffff,
      specular: 0xdbe4ee,
      shininess: 68
    });
    const instBasicWhiteMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const lampInstMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const barInstMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const earthLeverInstMat = new THREE.MeshPhongMaterial({
      color: 0xffffff,
      specular: 0x94a3b8,
      shininess: 52
    });
    const dynBoxMatteMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
    const dynBoxMetalMat = new THREE.MeshPhongMaterial({
      color: 0xffffff,
      specular: 0xcbd5e1,
      shininess: 68
    });
    const dynBoxBasicMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const dynCylZMat = new THREE.MeshPhongMaterial({
      color: 0xffffff,
      specular: 0xe2e8f0,
      shininess: 82
    });

    // 模块级共享离屏仪器画布，用于零分配绘入各柜前门图集子格
    const scratchCanvases = {
      relay: makeCanvas(320, 440),
      meter: makeCanvas(256, 256),
      cd40: makeCanvas(160, 160),
      cvd: makeCanvas(256, 128)
    };

    // 6 种信号灯箱图标打包至 1 张 384x256 共享图集 (3x2 格，1 Texture + 1 Draw Call 覆盖全站 84 只信号灯!)
    const semAtlasCanvas = makeCanvas(384, 256);
    const semAtlasCtx = semAtlasCanvas.getContext("2d");
    const semSlotDefs = [
      { key: "truck_red", kind: "truck", mode: "red", col: 0, row: 0 },
      { key: "truck_green", kind: "truck", mode: "green", col: 1, row: 0 },
      { key: "breaker_red_vertical", kind: "breaker", mode: "red_vertical", col: 2, row: 0 },
      { key: "breaker_green_horizontal", kind: "breaker", mode: "green_horizontal", col: 0, row: 1 },
      { key: "earth_red_vertical", kind: "earth", mode: "red_vertical", col: 1, row: 1 },
      { key: "earth_green_horizontal", kind: "earth", mode: "green_horizontal", col: 2, row: 1 }
    ];
    const semSlotUvs = {};
    const semPadU = 1.5 / 384;
    const semPadV = 1.5 / 256;
    semSlotDefs.forEach(function (sd) {
      semAtlasCtx.save();
      semAtlasCtx.beginPath();
      semAtlasCtx.rect(sd.col * 128, sd.row * 128, 128, 128);
      semAtlasCtx.clip();
      semAtlasCtx.translate(sd.col * 128, sd.row * 128);
      paintSemaphoreToContext(semAtlasCtx, sd.kind, sd.mode);
      semAtlasCtx.restore();
      semSlotUvs[sd.key] = {
        u0: sd.col / 3 + semPadU,
        u1: (sd.col + 1) / 3 - semPadU,
        v0: 1 - (sd.row + 1) / 2 + semPadV,
        v1: 1 - sd.row / 2 - semPadV
      };
    });
    const semAtlasTex = createCanvasTexture(semAtlasCanvas);
    const semAtlasMat = new THREE.MeshBasicMaterial({ map: semAtlasTex, alphaTest: 0.45 });

    SHARED_CAB_ASSETS = {
      steelMat: steelMat,
      darkInteriorMat: darkInteriorMat,
      pixOuterMat: pixOuterMat,
      pixInnerMat: pixInnerMat,
      relayCaseMat: relayCaseMat,
      meterCaseMat: meterCaseMat,
      cd40CaseMat: cd40CaseMat,
      cvdCaseMat: cvdCaseMat,
      epdmRubberMat: epdmRubberMat,
      blackPlasticMat: blackPlasticMat,
      handleMat: handleMat,
      chromeMat: chromeMat,
      darkSteelMat: darkSteelMat,
      brassMat: brassMat,
      phenolicMat: phenolicMat,
      whiteBarMat: whiteBarMat,
      redPushMat: redPushMat,
      glassMat: glassMat,
      goldKeyMat: goldKeyMat,
      lotoRedMat: lotoRedMat,
      lotoBlueMat: lotoBlueMat,
      poleMat: poleMat,
      chassisMat: chassisMat,
      semAtlasTex: semAtlasTex,
      semAtlasMat: semAtlasMat,
      semSlotUvs: semSlotUvs,
      dynBoxMatteMat: dynBoxMatteMat,
      dynBoxMetalMat: dynBoxMetalMat,
      dynBoxBasicMat: dynBoxBasicMat,
      dynCylZMat: dynCylZMat,
      unitBoxGeom: unitBoxGeom,
      unitPlaneGeom: unitPlaneGeom,
      unitCylZGeom: unitCylZGeom,
      unitCylYGeom: unitCylYGeom,
      semSquareGeom: semSquareGeom,
      semCircleGeom: semCircleGeom,
      midDoorCutoutGeom: midDoorCutoutGeom,
      midDoorBackGeom: midDoorBackGeom,
      mergedKeyGeom: mergedKeyGeom,
      instMatteStdMat: instMatteStdMat,
      instMetalStdMat: instMetalStdMat,
      instBasicWhiteMat: instBasicWhiteMat,
      lampInstMat: lampInstMat,
      barInstMat: barInstMat,
      earthLeverInstMat: earthLeverInstMat,
      scratchCanvases: scratchCanvases,
      lampDomeGeom: lampDomeGeom,
      poleGeom: poleGeom
    };
    return SHARED_CAB_ASSETS;
  }

  function drawRoundedRectPath(ctx, x, y, w, h, r) {
    const rad = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.lineTo(x + w - rad, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
    ctx.lineTo(x + w, y + h - rad);
    ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
    ctx.lineTo(x + rad, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
    ctx.lineTo(x, y + rad);
    ctx.quadraticCurveTo(x, y, x + rad, y);
    ctx.closePath();
  }

  /**
   * 统一计算 10kV PIX 低压仪表室前门 3D 物理元件与高清面板贴图共用坐标
   * 保证 3D 凸起继电器/指示灯/手枪开关/铜压板/旋钮与底层标牌及 ALRoomLogic 热点毫米级对齐
   */
  function getCabinetFrontLayout(vis) {
    const tpl = vis.panelTemplate || "pix_feeder";
    const isG10 = vis.cabId === "G10" || Boolean(vis.hasBztPlate);
    const hasRelay = tpl === "pix_feeder" || tpl === "pix_motor";
    const isMotor = tpl === "pix_motor";
    const isPt = tpl === "pix_pt";
    const isIso = tpl === "pix_iso";
    const isVsiOut = tpl === "pix_vsi_out";

    const layout = {
      tpl: tpl,
      relay: null,
      lamps: [],
      meter: null,
      analogMeters: [],
      cd40: null,
      pistol: null,
      localRemote: null,
      vsiDol: null,
      aptKnob: null,
      cbCloseBtn: null,
      mvLight: { x: isMotor ? 0.18 : 0.16, y: 1.64 },
      testLinks: [],
      cvdUnits: [],
      qrPos: { x: -0.365, y: 1.615 },
      semaphores: {
        x: 0.342,
        truckY: 2.045,
        breakerY: vis.hasBreaker ? 1.885 : null,
        earthY: vis.hasEarth ? 1.725 : null
      },
      handlePos: { x: 0.382, y: 2.155 }
    };

    const linksData = Array.isArray(vis.testLinks) ? vis.testLinks : [];
    const cvdData = Array.isArray(vis.cvdUnits) && vis.cvdUnits.length > 0
      ? vis.cvdUnits
      : [{ id: "cvd_main", tag: "", live: Boolean(vis.cvdLive) }];

    if (isMotor) {
      // G03 / G11 / G17 / G20 实景镜像：大号 PowerLogic P343 居右，左列灯/PM4633/CD40-3/4压板/红按钮/旋钮
      layout.relay = { x: 0.125, y: 1.995, w: 0.242, h: 0.358, d: 0.028, isP343: true };
      layout.lamps = [
        { key: "cbClose", label: "CB CLOSE", x: -0.355, y: 2.172 },
        { key: "cbOpen", label: "CB OPEN", x: -0.265, y: 2.172 },
        { key: "cbCharged", label: "CB CHARGED", x: -0.175, y: 2.172 }
      ];
      layout.meter = { x: -0.312, y: 2.055, w: 0.114, h: 0.104, d: 0.013, model: vis.meterModel || "PM4633" };
      layout.cd40 = { x: -0.155, y: 2.062, w: 0.068, h: 0.068, d: 0.011 };
      const motorLinkXs = [-0.378, -0.298, -0.218, -0.138];
      linksData.slice(0, 4).forEach(function (lk, idx) {
        layout.testLinks.push({
          id: lk.id,
          label: lk.label,
          closed: Boolean(lk.closed),
          interactive: Boolean(lk.interactive),
          x: motorLinkXs[idx],
          y: 1.93
        });
      });
      layout.cbCloseBtn = { x: -0.362, y: 1.825 };
      layout.cvdUnits = [{ id: cvdData[0].id, tag: cvdData[0].tag || "", x: -0.285, y: 1.69, w: 0.128, h: 0.062 }];
      layout.pistol = { x: -0.11, y: 1.71 };
      layout.localRemote = { x: -0.004, y: 1.678 };
      layout.vsiDol = { x: 0.086, y: 1.678 };
      layout.qrPos = { x: -0.382, y: 1.605 };
    } else if (isPt) {
      // G02 / G09 / G21 / BH01 / BH04 PT 柜：双模拟方形表 (kV 0-12kV + V 0-100V) + CD40-3 + APT 相间切换
      layout.analogMeters = [
        { id: "kv", x: -0.175, y: 2.085, w: 0.132, h: 0.132, d: 0.013, maxVal: 12, unit: "kV" },
        { id: "v", x: 0.045, y: 2.085, w: 0.132, h: 0.132, d: 0.013, maxVal: 100, unit: "V" }
      ];
      layout.cd40 = { x: -0.065, y: 1.938, w: 0.07, h: 0.07, d: 0.011 };
      layout.aptKnob = { x: -0.065, y: 1.785 };
      layout.cvdUnits = [{ id: cvdData[0].id, tag: cvdData[0].tag || "", x: -0.275, y: 1.735, w: 0.134, h: 0.066 }];
      layout.qrPos = { x: -0.355, y: 1.615 };
    } else if (isIso) {
      // G07 / G15 隔离柜：极简低压仪表门 (CD40-3 + 1x CVD9-Q + LIGHTING IN MV ROOM)
      layout.cd40 = { x: -0.03, y: 1.96, w: 0.074, h: 0.074, d: 0.011 };
      layout.cvdUnits = [{ id: cvdData[0].id, tag: cvdData[0].tag || "", x: -0.275, y: 1.735, w: 0.134, h: 0.066 }];
      layout.qrPos = { x: -0.355, y: 1.615 };
    } else if (isVsiOut) {
      // BH02 / BH03 / BH05 / BH06 变频出线切换柜
      layout.lamps = [
        { key: "cbClose", label: "CB CLOSE", x: -0.24, y: 2.165 },
        { key: "cbOpen", label: "CB OPEN", x: -0.12, y: 2.165 },
        { key: "cbCharged", label: "CB CHARGED", x: 0.0, y: 2.165 }
      ];
      layout.cd40 = { x: -0.215, y: 1.985, w: 0.07, h: 0.07, d: 0.011 };
      layout.localRemote = { x: -0.065, y: 1.98 };
      layout.pistol = { x: 0.08, y: 1.98 };
      layout.cvdUnits = [{ id: cvdData[0].id, tag: cvdData[0].tag || "", x: -0.275, y: 1.735, w: 0.134, h: 0.066 }];
      layout.qrPos = { x: -0.355, y: 1.615 };
    } else {
      // 标准进线 / 馈线 / VSI 进线 / 母联柜 (G01, G04, G05, G06, G08, G10, G12, G13, G14, G16, G18, G19, G22)
      layout.relay = { x: -0.28, y: 2.035, w: 0.236, h: 0.34, d: 0.028, isP343: false };
      layout.lamps = [
        { key: "cbClose", label: "CB CLOSE", x: -0.065, y: 2.172 },
        { key: "cbOpen", label: "CB OPEN", x: 0.025, y: 2.172 },
        { key: "cbCharged", label: "CB CHARGED", x: 0.115, y: 2.172 }
      ];
      layout.meter = { x: -0.045, y: 2.065, w: 0.114, h: 0.104, d: 0.013, model: vis.meterModel || "PM4633" };
      layout.cd40 = { x: 0.195, y: 2.09, w: 0.068, h: 0.068, d: 0.011 };
      layout.pistol = { x: 0.1, y: isG10 ? 1.99 : 1.94 };
      layout.localRemote = { x: -0.045, y: 1.93 };

      if (isG10) {
        const g10Xs = [-0.01, 0.08, 0.17];
        linksData.slice(0, 3).forEach(function (lk, idx) {
          layout.testLinks.push({
            id: lk.id,
            label: lk.label,
            closed: Boolean(lk.closed),
            interactive: Boolean(lk.interactive),
            x: g10Xs[idx],
            y: 1.81
          });
        });
      } else if (linksData.length >= 2) {
        const pairXs = [-0.03, 0.075];
        linksData.slice(0, 2).forEach(function (lk, idx) {
          layout.testLinks.push({
            id: lk.id,
            label: lk.label,
            closed: Boolean(lk.closed),
            interactive: Boolean(lk.interactive),
            x: pairXs[idx],
            y: 1.8
          });
        });
      } else if (linksData.length === 1) {
        layout.testLinks.push({
          id: linksData[0].id,
          label: linksData[0].label,
          closed: Boolean(linksData[0].closed),
          interactive: Boolean(linksData[0].interactive),
          x: -0.045,
          y: 1.795
        });
      }

      if (cvdData.length >= 2) {
        layout.cvdUnits = [
          { id: cvdData[0].id, tag: cvdData[0].tag || "OUTGOING SIDE INDICATOR", x: -0.275, y: 1.78, w: 0.138, h: 0.062 },
          { id: cvdData[1].id, tag: cvdData[1].tag || "INCOMING SIDE INDICATOR", x: -0.275, y: 1.69, w: 0.138, h: 0.062 }
        ];
        layout.qrPos = { x: -0.365, y: 1.608 };
      } else {
        layout.cvdUnits = [
          { id: cvdData[0].id, tag: cvdData[0].tag || "", x: -0.275, y: 1.74, w: 0.138, h: 0.066 }
        ];
        layout.qrPos = { x: -0.365, y: 1.615 };
      }
    }

    if (!hasRelay) {
      layout.relay = null;
    }
    return layout;
  }

  /**
   * 1. 高清绘制凸起 3D PowerLogic P3F60 / P343 微机保护装置前面板 (320x440)
   */
  function paintRelayFaceCanvas(canvas, vis, isP343) {
    const ctx = canvas.getContext("2d");
    const w = canvas.width;
    const h = canvas.height;
    const tel = vis.telemetry || {};

    // 深炭灰微机保护外壳面板 #30353B
    ctx.fillStyle = "#30353B";
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = "#181C20";
    ctx.lineWidth = 6;
    ctx.strokeRect(3, 3, w - 6, h - 6);

    // 顶部品牌标与 4 颗状态指示灯 (ON 绿灯常亮)
    ctx.fillStyle = "#E2E8F0";
    ctx.font = "700 17px 'IBM Plex Sans', sans-serif";
    ctx.textAlign = "left";
    ctx.fillText("PowerLogic", 16, 26);
    ctx.fillStyle = "#1EA84C";
    ctx.fillRect(16, 32, 68, 4);

    ctx.fillStyle = "#94A3B8";
    ctx.font = "700 15px 'IBM Plex Sans', sans-serif";
    ctx.textAlign = "right";
    ctx.fillText(isP343 ? "P343" : "P3F60", w - 16, 26);

    const topLeds = [
      { lbl: "ON", on: true, col: "#22C55E" },
      { lbl: "RUN", on: Boolean(vis.busLive), col: "#22C55E" },
      { lbl: "TRIP", on: false, col: "#EF4444" },
      { lbl: "ALM", on: Boolean(vis.alarmActive), col: "#EF4444" }
    ];
    topLeds.forEach(function (ld, idx) {
      const lx = 152 + idx * 38;
      ctx.beginPath();
      ctx.arc(lx, 46, 5.5, 0, Math.PI * 2);
      ctx.fillStyle = ld.on ? ld.col : "#1E242B";
      ctx.fill();
      ctx.fillStyle = "#CBD5E1";
      ctx.font = "600 9px 'IBM Plex Sans', sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(ld.lbl, lx, 62);
    });

    // 左侧单色背光 LCD 液晶屏 + 右侧中文保护信号灯带 (100% 贴合照片 1 / 4 / 5)
    const lcdX = 14;
    const lcdY = 72;
    const lcdW = 174;
    const lcdH = 128;
    ctx.fillStyle = "#1F2933";
    ctx.fillRect(lcdX - 3, lcdY - 3, lcdW + 6, lcdH + 6);
    ctx.fillStyle = "#C9DAC4";
    ctx.fillRect(lcdX, lcdY, lcdW, lcdH);
    ctx.strokeStyle = "#4B5D4A";
    ctx.lineWidth = 2;
    ctx.strokeRect(lcdX, lcdY, lcdW, lcdH);

    // LCD 顶栏与实时遥测数据
    ctx.fillStyle = "#263829";
    ctx.fillRect(lcdX, lcdY, lcdW, 20);
    ctx.fillStyle = "#E9F5E6";
    ctx.font = "700 12px 'IBM Plex Sans', sans-serif";
    ctx.textAlign = "left";
    ctx.fillText(vis.code + "  " + (isP343 ? "MOTOR" : "FEEDER"), lcdX + 6, lcdY + 14);
    ctx.textAlign = "right";
    ctx.fillText(tel.freqHz ? tel.freqHz + "Hz" : "50.0Hz", lcdX + lcdW - 6, lcdY + 14);

    ctx.fillStyle = "#102014";
    ctx.font = "700 16px 'IBM Plex Sans', sans-serif";
    ctx.textAlign = "left";
    ctx.fillText("Uab: " + (tel.voltageKv || "0.00") + " kV", lcdX + 8, lcdY + 44);
    ctx.fillText("IL : " + (tel.currentA || "0.0") + " A", lcdX + 8, lcdY + 68);
    ctx.font = "600 14px 'IBM Plex Sans', sans-serif";
    ctx.fillText("P  : " + (tel.powerKw || "0.0") + " kW", lcdX + 8, lcdY + 90);
    ctx.fillStyle = "#1E3A24";
    ctx.font = "700 13px 'Noto Sans SC', sans-serif";
    ctx.fillText((tel.statusLine || "正常待命").slice(0, 11), lcdX + 8, lcdY + 116);

    // 右侧白底中文报警灯贴纸条 (P343 12行 / P3F60 10行)
    const stripX = 198;
    const stripY = 72;
    const stripW = 108;
    const stripH = 198;
    ctx.fillStyle = "#ECEFF2";
    ctx.fillRect(stripX, stripY, stripW, stripH);
    ctx.strokeStyle = "#1E242B";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(stripX, stripY, stripW, stripH);

    const alarms = isP343
      ? ["过流保护I段", "过流保护II段", "电动机差动", "零序过流", "低电压保护", "过热保护", "堵转保护", "不平衡电流", "负序电压", "备用信号1", "备用信号2", "装置告警"]
      : ["速断保护", "过流I段", "过流II段", "零序保护", "低电压", "PT断线", "备自投动作", "弹簧未储能", "控回断线", "装置运行"];
    const rowH = stripH / alarms.length;
    alarms.forEach(function (txt, idx) {
      const ry = stripY + idx * rowH;
      if (idx > 0) {
        ctx.fillStyle = "#CBD5E1";
        ctx.fillRect(stripX, ry, stripW, 1);
      }
      const isRun = !isP343 && idx === alarms.length - 1;
      const isAlmRow = isP343 && idx === alarms.length - 1 && Boolean(vis.alarmActive);
      ctx.fillStyle = isAlmRow ? "#EF4444" : isRun ? "#22C55E" : "#475569";
      ctx.fillRect(stripX + 4, ry + rowH * 0.3, 8, Math.max(4, rowH * 0.4));
      ctx.fillStyle = isAlmRow ? "#B91C1C" : "#0F172A";
      ctx.font = "600 10px 'Noto Sans SC', sans-serif";
      ctx.textAlign = "left";
      ctx.fillText(txt, stripX + 16, ry + rowH * 0.74, stripW - 20);
    });

    // 下部施耐德标志性操作按键区: 红O / 绿I / 绿Home / 蓝R / 方向十字键 / USB橡胶盖 / F1-F6
    // O / I 按键
    ctx.fillStyle = "#DC2626";
    ctx.fillRect(20, 214, 34, 28);
    ctx.fillStyle = "#FFFFFF";
    ctx.font = "700 15px 'IBM Plex Sans', sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("O", 37, 234);

    ctx.fillStyle = "#16A34A";
    ctx.fillRect(64, 214, 34, 28);
    ctx.fillStyle = "#FFFFFF";
    ctx.fillText("I", 81, 234);

    // 绿 Home & 蓝 R (报警时红圈高亮提示按 [R] 就地复位)
    ctx.fillStyle = "#15803D";
    ctx.fillRect(114, 214, 32, 28);
    if (vis.alarmActive) {
      ctx.strokeStyle = "#EF4444";
      ctx.lineWidth = 4;
      ctx.strokeRect(150, 210, 40, 36);
    }
    ctx.fillStyle = vis.alarmActive ? "#DC2626" : "#2563EB";
    ctx.fillRect(154, 214, 32, 28);
    ctx.fillStyle = "#FFFFFF";
    ctx.font = "700 13px 'IBM Plex Sans', sans-serif";
    ctx.fillText("H", 130, 233);
    ctx.fillText("R", 170, 233);

    // 十字方向导航键 + OK
    const dcx = 104;
    const dcy = 310;
    ctx.fillStyle = "#47505A";
    ctx.fillRect(dcx - 42, dcy - 14, 84, 28);
    ctx.fillRect(dcx - 14, dcy - 42, 28, 84);
    ctx.fillStyle = "#1E293B";
    ctx.fillRect(dcx - 13, dcy - 13, 26, 26);
    ctx.fillStyle = "#E2E8F0";
    ctx.font = "700 10px 'IBM Plex Sans', sans-serif";
    ctx.fillText("OK", dcx, dcy + 4);

    // 右侧黑色 USB 橡胶防尘盖 + F1-F4 键
    ctx.fillStyle = "#181C20";
    ctx.fillRect(216, 288, 28, 52);
    ctx.fillStyle = "#94A3B8";
    ctx.font = "600 9px 'IBM Plex Sans', sans-serif";
    ctx.fillText("USB", 230, 352);

    for (let f = 0; f < 4; f++) {
      const fx = 22 + f * 72;
      ctx.fillStyle = "#47505A";
      ctx.fillRect(fx, 368, 56, 22);
      ctx.fillStyle = "#E2E8F0";
      ctx.font = "700 11px 'IBM Plex Sans', sans-serif";
      ctx.fillText("F" + (f + 1), fx + 28, 383);
    }

    // 底部 Schneider Electric 铭刻
    ctx.fillStyle = "#94A3B8";
    ctx.font = "600 13px 'IBM Plex Sans', sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("Schneider Electric", w / 2, h - 16);
  }

  /**
   * 2. 高清绘制凸起 3D PM5560 / EasyLogic PM4633 数字多功能电表前面板 (256x256)
   */
  function paintMeterFaceCanvas(canvas, vis, modelName) {
    const ctx = canvas.getContext("2d");
    const w = canvas.width;
    const h = canvas.height;
    const is5560 = modelName === "PM5560";
    const tel = vis.telemetry || {};

    ctx.fillStyle = is5560 ? "#282C30" : "#404449";
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = "#14171A";
    ctx.lineWidth = 6;
    ctx.strokeRect(3, 3, w - 6, h - 6);

    // 顶标 + 绿色心跳 LED
    ctx.fillStyle = "#E2E8F0";
    ctx.font = "700 14px 'IBM Plex Sans', sans-serif";
    ctx.textAlign = "left";
    ctx.fillText(is5560 ? "PowerLogic PM5560" : "EasyLogic PM4633", 14, 24);
    ctx.beginPath();
    ctx.arc(w - 20, 19, 4.5, 0, Math.PI * 2);
    ctx.fillStyle = "#22C55E";
    ctx.fill();

    // 背光液晶屏幕 (复刻照片 1/4/5 淡青灰背光黑字或深蓝高对比读数)
    const sx = 16;
    const sy = 36;
    const sw = w - 32;
    const sh = 162;
    ctx.fillStyle = is5560 ? "#DDEBF4" : "#DCE7F0";
    ctx.fillRect(sx, sy, sw, sh);
    ctx.strokeStyle = "#1E293B";
    ctx.lineWidth = 3;
    ctx.strokeRect(sx, sy, sw, sh);

    // 屏顶标题栏
    ctx.fillStyle = "#1E3A5F";
    ctx.fillRect(sx, sy, sw, 24);
    ctx.fillStyle = "#FFFFFF";
    ctx.font = "700 12px 'IBM Plex Sans', 'Noto Sans SC', sans-serif";
    ctx.textAlign = "left";
    ctx.fillText("汇总 Summary", sx + 8, sy + 16);
    ctx.textAlign = "right";
    ctx.fillText(tel.powerFactor || "0.95", sx + sw - 8, sy + 16);

    // 4行实景电表数值 (V avg / I avg / P总 / 电能)
    const rows = [
      { k: "V avg", v: (tel.phaseVoltageV || "0.0") + " V" },
      { k: "I avg", v: (tel.currentA || "0.0000") + " A" },
      { k: "P总", v: (tel.powerKw || "0.00") + " kW" },
      { k: "E总", v: tel.energyText || "0.000 MWh" }
    ];
    rows.forEach(function (r, idx) {
      const ry = sy + 50 + idx * 32;
      if (idx > 0) {
        ctx.fillStyle = "#B6C9D8";
        ctx.fillRect(sx + 6, ry - 22, sw - 12, 1);
      }
      ctx.fillStyle = "#334155";
      ctx.font = "700 14px 'IBM Plex Sans', 'Noto Sans SC', sans-serif";
      ctx.textAlign = "left";
      ctx.fillText(r.k, sx + 8, ry);
      ctx.fillStyle = "#0F172A";
      ctx.font = "700 18px 'IBM Plex Sans', sans-serif";
      ctx.textAlign = "right";
      ctx.fillText(r.v, sx + sw - 8, ry);
    });

    // 底部 4 只 (PM5560) 或 3 只 (PM4633) 椭圆实体按键
    const btnCount = is5560 ? 4 : 3;
    const gap = sw / btnCount;
    for (let b = 0; b < btnCount; b++) {
      const bx = sx + gap * (b + 0.5);
      ctx.fillStyle = "#181C20";
      drawRoundedRectPath(ctx, bx - 18, 212, 36, 18, 9);
      ctx.fill();
      ctx.strokeStyle = "#94A3B8";
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  }

  /**
   * 3. 高清绘制 PT 柜 96x96 指针式方形电压表 (0-12kV / 0-100V，照片 3)
   */
  function paintAnalogMeterCanvas(canvas, value, maxVal, unit) {
    const ctx = canvas.getContext("2d");
    const w = canvas.width;
    const h = canvas.height;

    ctx.fillStyle = "#202428";
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = "#F4F5F3";
    ctx.fillRect(14, 14, w - 28, h - 28);
    ctx.strokeStyle = "#94A3B8";
    ctx.lineWidth = 2;
    ctx.strokeRect(14, 14, w - 28, h - 28);

    // 左下原点 90° 扇形刻度弧
    const cx = 42;
    const cy = h - 42;
    const r = w - 86;

    ctx.strokeStyle = "#1E293B";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(cx, cy, r, -Math.PI / 2, 0);
    ctx.stroke();

    const ticks = maxVal === 12 ? [0, 3, 6, 9, 12] : [0, 25, 50, 75, 100];
    ticks.forEach(function (tv, idx) {
      const frac = idx / (ticks.length - 1);
      const ang = -Math.PI / 2 + frac * (Math.PI / 2);
      ctx.strokeStyle = "#1E293B";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(ang) * (r - 12), cy + Math.sin(ang) * (r - 12));
      ctx.lineTo(cx + Math.cos(ang) * (r + 4), cy + Math.sin(ang) * (r + 4));
      ctx.stroke();

      ctx.fillStyle = "#0F172A";
      ctx.font = "700 18px 'IBM Plex Sans', sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(
        String(tv),
        cx + Math.cos(ang) * (r - 28),
        cy + Math.sin(ang) * (r - 28) + 6
      );
    });

    // 细刻度
    for (let s = 0; s <= 24; s++) {
      const ang = -Math.PI / 2 + (s / 24) * (Math.PI / 2);
      ctx.strokeStyle = "#475569";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(ang) * (r - 6), cy + Math.sin(ang) * (r - 6));
      ctx.lineTo(cx + Math.cos(ang) * r, cy + Math.sin(ang) * r);
      ctx.stroke();
    }

    // 单位大字 (kV / V)
    ctx.fillStyle = "#0F172A";
    ctx.font = "700 30px 'IBM Plex Sans', sans-serif";
    ctx.textAlign = "right";
    ctx.fillText(unit, w - 28, 56);

    // 黑色指针 + 底部中心转轴帽
    const ratio = clamp(Number(value || 0) / maxVal, 0, 1);
    const pAng = -Math.PI / 2 + ratio * (Math.PI / 2);
    ctx.strokeStyle = "#111827";
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(pAng) * (r - 8), cy + Math.sin(pAng) * (r - 8));
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx, cy, 12, 0, Math.PI * 2);
    ctx.fillStyle = "#1E242B";
    ctx.fill();
  }

  /**
   * 4. 高清绘制 CD40-3 温湿度控制器前面板 (160x160，照片 1/3/4/5/7/8)
   */
  function paintCd40FaceCanvas(canvas, envSensor) {
    const ctx = canvas.getContext("2d");
    const w = canvas.width;
    const h = canvas.height;
    const env = envSensor || { tempC: 28, humidityPct: 40, running: true };

    ctx.fillStyle = "#C5C8CA";
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = "#7D838A";
    ctx.lineWidth = 5;
    ctx.strokeRect(3, 3, w - 6, h - 6);

    ctx.fillStyle = "#1E293B";
    ctx.font = "700 13px 'IBM Plex Sans', sans-serif";
    ctx.textAlign = "left";
    ctx.fillText("CD40-3", 12, 22);

    // 绿色运行指示灯
    ctx.beginPath();
    ctx.arc(w - 20, 18, 5, 0, Math.PI * 2);
    ctx.fillStyle = env.running !== false ? "#22C55E" : "#475569";
    ctx.fill();

    // 双行黑底红色 7 段数码管 (上: °C / 下: %RH)
    ctx.fillStyle = "#15181C";
    ctx.fillRect(14, 30, w - 28, 42);
    ctx.fillRect(14, 78, w - 28, 42);

    ctx.fillStyle = "#FF3B30";
    ctx.font = "700 28px 'IBM Plex Sans', monospace";
    ctx.textAlign = "right";
    ctx.fillText(String(env.tempC), w - 42, 61);
    ctx.fillText(String(env.humidityPct), w - 42, 109);

    ctx.fillStyle = "#CBD5E1";
    ctx.font = "700 11px 'IBM Plex Sans', sans-serif";
    ctx.textAlign = "left";
    ctx.fillText("C", w - 34, 58);
    ctx.fillText("%", w - 34, 106);

    // 底部设定旋钮与微标
    ctx.beginPath();
    ctx.arc(w / 2, 139, 11, 0, Math.PI * 2);
    ctx.fillStyle = "#9BA3AC";
    ctx.fill();
    ctx.strokeStyle = "#475569";
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  /**
   * 5. 高清绘制 CVD9-Q 核相/带电显示器前面板 (256x128，照片 1/3/4/5)
   */
  function paintCvdFaceCanvas(canvas, unit) {
    const ctx = canvas.getContext("2d");
    const w = canvas.width;
    const h = canvas.height;
    const isLive = Boolean(unit && unit.live);

    ctx.fillStyle = "#23262A";
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = "#AEB2B6";
    ctx.fillRect(10, 10, w - 20, h - 20);
    ctx.strokeStyle = "#3F464F";
    ctx.lineWidth = 2;
    ctx.strokeRect(10, 10, w - 20, h - 20);

    // 顶部文字 + Power 绿灯 + Block 红灯
    ctx.fillStyle = "#1E242B";
    ctx.font = "700 13px 'IBM Plex Sans', sans-serif";
    ctx.textAlign = "left";
    ctx.fillText("CVD9-Q  Voltage Indicator", 18, 29);

    ctx.beginPath();
    ctx.arc(204, 24, 5, 0, Math.PI * 2);
    ctx.fillStyle = "#22C55E";
    ctx.fill();
    ctx.beginPath();
    ctx.arc(228, 24, 5, 0, Math.PI * 2);
    ctx.fillStyle = isLive ? "#EF4444" : "#5A2A2D";
    ctx.fill();

    // L1 / L2 / L3 三相发光验电插孔 + Check 按钮
    const phases = ["L1", "L2", "L3"];
    phases.forEach(function (ph, idx) {
      const px = 44 + idx * 54;
      const py = 74;
      ctx.fillStyle = "#1E242B";
      ctx.font = "700 13px 'IBM Plex Sans', sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(ph, px, 50);

      // 发光氖灯外环
      ctx.beginPath();
      ctx.arc(px, py, 14, 0, Math.PI * 2);
      ctx.fillStyle = "#2B3138";
      ctx.fill();

      ctx.beginPath();
      ctx.arc(px, py, 10, 0, Math.PI * 2);
      ctx.fillStyle = isLive ? "#FF2A2A" : "#3E2628";
      ctx.fill();

      if (isLive) {
        ctx.beginPath();
        ctx.arc(px - 2, py - 2, 4, 0, Math.PI * 2);
        ctx.fillStyle = "#FECACA";
        ctx.fill();
      }

      // 下方测试插孔
      ctx.beginPath();
      ctx.arc(px, 102, 5, 0, Math.PI * 2);
      ctx.fillStyle = "#111827";
      ctx.fill();
    });

    // 右侧 Check 灰色试验按钮
    ctx.fillStyle = "#64748B";
    drawRoundedRectPath(ctx, 198, 60, 38, 36, 5);
    ctx.fill();
    ctx.fillStyle = "#FFFFFF";
    ctx.font = "700 10px 'IBM Plex Sans', sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("Check", 217, 82);
  }

  /**
   * 6. 高清绘制发光指示信号灯箱 (Ψ 手车 / | 或 - 断路器 / 圆形接地刀)
   */
  function paintSemaphoreToContext(ctx, kind, mode) {
    ctx.save();
    if (kind === "earth") {
      ctx.clearRect(0, 0, 128, 128);
      ctx.beginPath();
      ctx.arc(64, 64, 60, 0, Math.PI * 2);
      ctx.fillStyle = "#1E2227";
      ctx.fill();
      const isClosed = mode === "red_vertical";
      const col = isClosed ? "#FF3333" : "#00E65B";
      ctx.beginPath();
      ctx.arc(64, 64, 52, 0, Math.PI * 2);
      ctx.fillStyle = isClosed ? "rgba(255, 51, 51, 0.28)" : "rgba(0, 230, 91, 0.26)";
      ctx.fill();
      ctx.strokeStyle = col;
      ctx.lineWidth = 6;
      ctx.stroke();
      ctx.fillStyle = col;
      if (isClosed) {
        ctx.fillRect(56, 22, 16, 84);
      } else {
        ctx.fillRect(22, 56, 84, 16);
      }
      ctx.restore();
      return;
    }

    ctx.fillStyle = "#1E2227";
    ctx.fillRect(0, 0, 128, 128);
    if (kind === "truck") {
      const isRed = mode === "red";
      const col = isRed ? "#FF3333" : "#00E65B";
      const glow = isRed ? "rgba(255, 51, 51, 0.35)" : "rgba(0, 230, 91, 0.32)";
      ctx.fillStyle = glow;
      ctx.fillRect(8, 8, 112, 112);
      ctx.strokeStyle = col;
      ctx.lineWidth = 10;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.beginPath();
      ctx.moveTo(64, 18);
      ctx.lineTo(64, 110);
      ctx.moveTo(28, 30);
      ctx.quadraticCurveTo(28, 72, 64, 72);
      ctx.quadraticCurveTo(100, 72, 100, 30);
      ctx.stroke();
    } else if (kind === "breaker") {
      const isClosed = mode === "red_vertical";
      const col = isClosed ? "#FF3333" : "#00E65B";
      ctx.fillStyle = isClosed ? "rgba(255, 51, 51, 0.32)" : "rgba(0, 230, 91, 0.3)";
      ctx.fillRect(8, 8, 112, 112);
      ctx.fillStyle = col;
      if (isClosed) {
        ctx.fillRect(55, 18, 18, 92);
      } else {
        ctx.fillRect(18, 55, 92, 18);
      }
    }
    ctx.restore();
  }

  /**
   * 7. 高清绘制 EvoPact HVX 真空断路器手车正面机构面板至图集指定格 (256x128)
   */
  function paintHvxFasciaToSlot(ctx, slotX, slotY, slotW, slotH, vis) {
    const fascia = vis.hvxFascia || {};
    const lit = Boolean(fascia.interiorLit || vis.mvLightOn);

    ctx.save();
    ctx.beginPath();
    ctx.rect(slotX, slotY, slotW, slotH);
    ctx.clip();
    ctx.translate(slotX, slotY);
    ctx.scale(slotW / 512, slotH / 256);

    // 金属机构底板 (柜内照明灯打开时呈暖白明亮反射质感)
    ctx.fillStyle = lit ? "#CACAC4" : "#80878F";
    ctx.fillRect(0, 0, 512, 256);
    ctx.strokeStyle = lit ? "#525860" : "#2D333B";
    ctx.lineWidth = 6;
    ctx.strokeRect(3, 3, 506, 250);

    // 上部 EvoPact HVX 型号刻印
    ctx.fillStyle = lit ? "#1E293B" : "#14181F";
    ctx.font = "700 20px 'IBM Plex Sans', sans-serif";
    ctx.textAlign = "left";
    ctx.fillText(vis.hasBreaker ? "EvoPact HVX" : vis.panelTemplate === "pix_pt" ? "PAX-12 PT" : "UTX-12 ISO", 22, 34);

    if (vis.hasBreaker) {
      // 上部居中偏右 5 位机械动作计数器滚轮 (白字黑底 00093，确保透过观察窗完整清晰可见!)
      const countStr = String(fascia.opsCountText || vis.opsCountText || "00093");
      const cx0 = 264;
      const cy0 = 16;
      ctx.fillStyle = "#111519";
      ctx.fillRect(cx0, cy0, 214, 52);
      ctx.strokeStyle = "#475569";
      ctx.lineWidth = 2.5;
      ctx.strokeRect(cx0, cy0, 214, 52);

      for (let d = 0; d < 5; d++) {
        const dx = cx0 + 7 + d * 41;
        ctx.fillStyle = "#1C2127";
        ctx.fillRect(dx, cy0 + 6, 36, 40);
        ctx.fillStyle = "#FFFFFF";
        ctx.font = "700 30px 'IBM Plex Sans', monospace";
        ctx.textAlign = "center";
        ctx.fillText(countStr[d] || "0", dx + 18, cy0 + 37);
      }

      // 左侧亮黄已储能旗标窗口 (黄色 #F2B811 + 粗黑箭头 ⬆ + 弹簧示意)
      const sx = 54;
      const sy = 92;
      ctx.fillStyle = "#1E242B";
      ctx.fillRect(sx - 6, sy - 30, 124, 24);
      ctx.fillStyle = "#F8FAFC";
      ctx.font = "700 14px 'IBM Plex Sans', sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("SPRING CHARGED", sx + 56, sy - 13);

      ctx.fillStyle = "#111519";
      ctx.fillRect(sx - 6, sy - 4, 124, 96);
      ctx.fillStyle = fascia.springCharged !== false ? "#F2B811" : "#E5E7EB";
      ctx.fillRect(sx, sy + 2, 112, 84);
      ctx.fillStyle = "#111519";
      ctx.beginPath();
      ctx.moveTo(sx + 56, sy + 14);
      ctx.lineTo(sx + 84, sy + 44);
      ctx.lineTo(sx + 68, sy + 44);
      ctx.lineTo(sx + 68, sy + 76);
      ctx.lineTo(sx + 44, sy + 76);
      ctx.lineTo(sx + 44, sy + 44);
      ctx.lineTo(sx + 28, sy + 44);
      ctx.closePath();
      ctx.fill();

      // 底部螺旋弹簧图标
      ctx.strokeStyle = "#1E242B";
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(sx + 10, sy + 112);
      for (let z = 0; z < 6; z++) {
        ctx.lineTo(sx + 20 + z * 15, z % 2 === 0 ? sy + 102 : sy + 122);
      }
      ctx.lineTo(sx + 104, sy + 112);
      ctx.stroke();

      // 右侧分合闸机械旗标窗口: 红 I (合闸) / 绿 O (分闸)
      const isClosed = fascia.breakerFlag === "I_RED" || vis.breaker === "closed";
      const fx = 268;
      const fy = 88;
      ctx.fillStyle = "#111519";
      ctx.fillRect(fx - 6, fy - 6, 178, 108);
      ctx.fillStyle = isClosed ? "#D92525" : "#189B4D";
      ctx.fillRect(fx, fy, 166, 96);

      ctx.fillStyle = "#FFFFFF";
      if (isClosed) {
        ctx.fillRect(fx + 72, fy + 16, 22, 64);
      } else {
        ctx.strokeStyle = "#FFFFFF";
        ctx.lineWidth = 13;
        ctx.beginPath();
        ctx.arc(fx + 83, fy + 48, 28, 0, Math.PI * 2);
        ctx.stroke();
      }

      // 底部位置字样
      ctx.fillStyle = lit ? "#1E293B" : "#F1F5F9";
      ctx.font = "700 20px 'Noto Sans SC', sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(vis.truck === "work" ? "手车: 工作位" : "手车: 试验位", fx + 83, fy + 132);
    } else {
      ctx.fillStyle = "#1E242B";
      ctx.fillRect(76, 82, 360, 96);
      ctx.fillStyle = vis.truck === "work" ? "#FCA5A5" : "#FCD34D";
      ctx.font = "700 32px 'Noto Sans SC', sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(vis.truck === "work" ? "工作位 · 已接入" : "试验位 · 已隔离", 256, 142);
    }
    ctx.restore();
  }

  /**
   * 8. 高清绘制 10kV PIX 上部低压仪表室底板 (绘入合并前门画布顶区 768x640)，所有标牌/铭牌/模拟线与 3D 物理部件共用布局坐标
   */
  function paintPixUpperRegion(ctx, regionW, regionH, vis, layout) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, regionW, regionH);
    ctx.clip();
    ctx.scale(regionW / 1024, regionH / 854);
    const w = 1024;
    const h = 854;
    const uW = 0.876;
    const uH = 0.73;

    function toPx(x3d) {
      return ((x3d + uW / 2) / uW) * w;
    }
    function toPy(y3d) {
      return ((2.295 - y3d) / uH) * h;
    }

    // RAL 7035 哑光工业灰底漆
    ctx.fillStyle = "#CFCFD0";
    ctx.fillRect(0, 0, w, h);

    // 微妙工业金属拉丝边框
    ctx.strokeStyle = "#8C939B";
    ctx.lineWidth = 6;
    ctx.strokeRect(3, 3, w - 6, h - 6);

    // ===== 顶眉：左侧 49% 浅灰底深红字 + 右侧 51% 施耐德深翡翠绿 #1E8242 PIX 标识 =====
    const hdrH = 88;
    ctx.fillStyle = "#E1E3E0";
    ctx.fillRect(0, 0, w * 0.495, hdrH);
    ctx.fillStyle = "#1E8242";
    ctx.fillRect(w * 0.495, 0, w * 0.505, hdrH);

    // 顶眉左：实景深红柜号 (e.g. 10kV  G01  进线柜)
    ctx.fillStyle = "#9E1B24";
    ctx.font = "700 36px 'Noto Sans SC', 'Microsoft YaHei', sans-serif";
    ctx.textAlign = "left";
    const hdrLeft = vis.topHeaderLeft || ("10kV  " + vis.code + "  " + vis.shortName);
    ctx.fillText(hdrLeft, 24, 57, w * 0.46);

    // 顶眉右：PIX + Schneider Electric
    ctx.fillStyle = "#FFFFFF";
    ctx.font = "700 38px 'IBM Plex Sans', sans-serif";
    ctx.textAlign = "left";
    ctx.fillText("PIX", w * 0.535, 57);

    ctx.textAlign = "right";
    ctx.font = "700 22px 'IBM Plex Sans', sans-serif";
    ctx.fillText("Schneider", w - 34, 42);
    ctx.font = "600 18px 'IBM Plex Sans', sans-serif";
    ctx.fillText("Electric", w - 34, 67);

    // 顶眉分隔槽线
    ctx.fillStyle = "#6E7680";
    ctx.fillRect(0, hdrH, w, 4);

    // ===== 指示灯下方白底黑字标牌 (CB CLOSE / CB OPEN / CB CHARGED) =====
    layout.lamps.forEach(function (lp) {
      const lx = toPx(lp.x);
      const ly = toPy(lp.y) + 28;
      ctx.fillStyle = "#F4F5F6";
      ctx.fillRect(lx - 42, ly, 84, 21);
      ctx.strokeStyle = "#334155";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(lx - 42, ly, 84, 21);
      ctx.fillStyle = "#0F172A";
      ctx.font = "700 11px 'IBM Plex Sans', sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(lp.label, lx, ly + 15, 78);
    });

    // ===== 电表旁黄色 DYMO 现场资产贴条 (置于电表下方左侧清晰可见，照片 1: G01 / 高压进线3; 照片 4: G03) =====
    if (layout.meter && Array.isArray(vis.yellowDymoTags) && vis.yellowDymoTags.length > 0) {
      const mx = toPx(layout.meter.x);
      const my = toPy(layout.meter.y) + 64;
      vis.yellowDymoTags.slice(0, 2).forEach(function (tag, idx) {
        const tx = mx - 62 + idx * 64;
        ctx.fillStyle = "#FDE047";
        ctx.fillRect(tx, my, 60, 20);
        ctx.strokeStyle = "#854D0E";
        ctx.lineWidth = 1.4;
        ctx.strokeRect(tx, my, 60, 20);
        ctx.fillStyle = "#111827";
        ctx.font = "700 12px 'Noto Sans SC', sans-serif";
        ctx.textAlign = "center";
        ctx.fillText(tag, tx + 30, my + 14.5, 56);
      });
    }

    // ===== 旋钮与手枪开关底板铭牌 =====
    function drawSquareEscutcheon(x3d, y3d, sizePx, topLeft, topCenter, topRight, bottomTag) {
      const ex = toPx(x3d);
      const ey = toPy(y3d);
      ctx.fillStyle = "#F1F3F5";
      ctx.fillRect(ex - sizePx / 2, ey - sizePx / 2, sizePx, sizePx);
      ctx.strokeStyle = "#1E293B";
      ctx.lineWidth = 2.5;
      ctx.strokeRect(ex - sizePx / 2, ey - sizePx / 2, sizePx, sizePx);

      ctx.fillStyle = "#0F172A";
      ctx.font = "700 11px 'IBM Plex Sans', sans-serif";
      if (topLeft) {
        ctx.textAlign = "left";
        ctx.fillText(topLeft, ex - sizePx / 2 + 4, ey - sizePx / 2 + 13);
      }
      if (topCenter) {
        ctx.textAlign = "center";
        ctx.fillText(topCenter, ex, ey - sizePx / 2 + 13);
      }
      if (topRight) {
        ctx.textAlign = "right";
        ctx.fillText(topRight, ex + sizePx / 2 - 4, ey - sizePx / 2 + 13);
      }
      if (bottomTag) {
        const bw = Math.max(sizePx + 14, 88);
        ctx.fillStyle = "#F4F5F6";
        ctx.fillRect(ex - bw / 2, ey + sizePx / 2 + 5, bw, 20);
        ctx.strokeStyle = "#334155";
        ctx.lineWidth = 1.4;
        ctx.strokeRect(ex - bw / 2, ey + sizePx / 2 + 5, bw, 20);
        ctx.fillStyle = "#0F172A";
        ctx.font = "700 10.5px 'IBM Plex Sans', sans-serif";
        ctx.textAlign = "center";
        ctx.fillText(bottomTag, ex, ey + sizePx / 2 + 19, bw - 6);
      }
    }

    if (layout.pistol) {
      drawSquareEscutcheon(layout.pistol.x, layout.pistol.y, 70, "OPEN", "0", "CLOSE", null);
      // 红色边框现场调度开关号牌 (601开关 / 801开关 / 802开关 / 604开关)
      if (vis.switchNumber) {
        const sx = toPx(layout.pistol.x);
        const sy = toPy(layout.pistol.y) + 46;
        ctx.fillStyle = "#FFFFFF";
        ctx.fillRect(sx - 44, sy, 88, 26);
        ctx.strokeStyle = "#DC2626";
        ctx.lineWidth = 2.5;
        ctx.strokeRect(sx - 44, sy, 88, 26);
        ctx.fillStyle = "#C92A2A";
        ctx.font = "700 16px 'Noto Sans SC', sans-serif";
        ctx.textAlign = "center";
        ctx.fillText(vis.switchNumber, sx, sy + 19);
      }
    }

    if (layout.localRemote) {
      drawSquareEscutcheon(layout.localRemote.x, layout.localRemote.y, 58, "LOC", null, "REM", "LOCAL/REMOTE");
    }

    if (layout.vsiDol) {
      drawSquareEscutcheon(layout.vsiDol.x, layout.vsiDol.y, 58, "VSI", null, "DOL", "VSI / DOL");
    }

    if (layout.aptKnob) {
      drawSquareEscutcheon(layout.aptKnob.x, layout.aptKnob.y, 68, "AB", "0/BC", "CA", "APT 电压切换");
    }

    if (layout.cbCloseBtn) {
      const bx = toPx(layout.cbCloseBtn.x);
      const by = toPy(layout.cbCloseBtn.y);
      ctx.fillStyle = "#F4F5F6";
      ctx.fillRect(bx - 52, by + 22, 104, 20);
      ctx.strokeStyle = "#334155";
      ctx.lineWidth = 1.4;
      ctx.strokeRect(bx - 52, by + 22, 104, 20);
      ctx.fillStyle = "#0F172A";
      ctx.font = "700 10px 'IBM Plex Sans', sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("CB CLOSE CONTROL", bx, by + 35, 98);
    }

    // LIGHTING IN MV ROOM 柜内照明旋钮铭牌 (全站 28 面 PIX 柜标配!)
    if (layout.mvLight) {
      const lx = toPx(layout.mvLight.x);
      const ly = toPy(layout.mvLight.y);
      ctx.fillStyle = "#1E2227";
      ctx.fillRect(lx - 30, ly - 28, 60, 56);
      ctx.fillStyle = "#F8FAFC";
      ctx.font = "700 10px 'IBM Plex Sans', sans-serif";
      ctx.textAlign = "left";
      ctx.fillText("OFF", lx - 26, ly - 15);
      ctx.textAlign = "right";
      ctx.fillText("ON", lx + 26, ly - 15);

      ctx.fillStyle = "#F4F5F6";
      ctx.fillRect(lx - 66, ly + 32, 132, 20);
      ctx.strokeStyle = "#334155";
      ctx.lineWidth = 1.4;
      ctx.strokeRect(lx - 66, ly + 32, 132, 20);
      ctx.fillStyle = "#0F172A";
      ctx.font = "700 10px 'IBM Plex Sans', sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("LIGHTING IN MV ROOM", lx, ly + 46, 126);
    }

    // 铜质连接片压板下方标签 (PROTECTION TRIP / BZTLINK / BZT OPEN/CLOSE / KEEP STOPPING...)
    layout.testLinks.forEach(function (lk) {
      const kx = toPx(lk.x);
      const ky = toPy(lk.y) + 36;
      const bw = lk.interactive ? 88 : 80;
      ctx.fillStyle = lk.interactive ? "#FEF3C7" : "#F4F5F6";
      ctx.fillRect(kx - bw / 2, ky, bw, 20);
      ctx.strokeStyle = lk.interactive ? "#B45309" : "#334155";
      ctx.lineWidth = lk.interactive ? 2 : 1.3;
      ctx.strokeRect(kx - bw / 2, ky, bw, 20);
      ctx.fillStyle = "#0F172A";
      ctx.font = "700 9.5px 'IBM Plex Sans', sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(lk.label, kx, ky + 13.5, bw - 6);
    });

    // G04 / G12 实景黄底黑字联锁提示贴条 (照片 5)
    if (vis.specialSticker) {
      const sx = toPx(0.095);
      const sy = toPy(1.755);
      ctx.fillStyle = "#FACC15";
      ctx.fillRect(sx - 102, sy - 16, 204, 34);
      ctx.strokeStyle = "#111827";
      ctx.lineWidth = 2;
      ctx.strokeRect(sx - 102, sy - 16, 204, 34);
      ctx.fillStyle = "#111827";
      ctx.font = "700 13px 'Noto Sans SC', sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("合闸前确认AH04 AH12接地刀在分位", sx, sy + 5, 194);
    }

    // 双叠 CVD9-Q 上下方英语小铭牌 (照片 1: OUTGOING SIDE INDICATOR / INCOMING SIDE INDICATOR)
    layout.cvdUnits.forEach(function (u) {
      if (!u.tag) return;
      const cx = toPx(u.x);
      const cy = toPy(u.y) - 42;
      ctx.fillStyle = "#F4F5F6";
      ctx.fillRect(cx - 76, cy, 152, 16);
      ctx.strokeStyle = "#475569";
      ctx.lineWidth = 1.2;
      ctx.strokeRect(cx - 76, cy, 152, 16);
      ctx.fillStyle = "#0F172A";
      ctx.font = "700 9px 'IBM Plex Sans', sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(u.tag, cx, cy + 11.5, 146);
    });

    // 左下角绿色「千里眼资产管理系统」QR 贴纸 (照片 1/3/4/5)
    const qx = toPx(layout.qrPos.x);
    const qy = toPy(layout.qrPos.y);
    ctx.fillStyle = "#19964D";
    drawRoundedRectPath(ctx, qx - 42, qy - 26, 84, 50, 5);
    ctx.fill();
    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(qx - 36, qy - 20, 32, 32);
    ctx.fillStyle = "#0F172A";
    for (let r = 0; r < 5; r++) {
      for (let c = 0; c < 5; c++) {
        if ((r + c) % 2 === 0 || (r < 2 && c < 2)) {
          ctx.fillRect(qx - 34 + c * 5.5, qy - 18 + r * 5.5, 4.5, 4.5);
        }
      }
    }
    ctx.fillStyle = "#FFFFFF";
    ctx.font = "700 10px 'Noto Sans SC', sans-serif";
    ctx.textAlign = "left";
    ctx.fillText("千里眼", qx + 2, qy - 6);
    ctx.font = "600 8px 'Noto Sans SC', sans-serif";
    ctx.fillText("资产管理", qx + 2, qy + 8);

    // 非 P3 综保柜体 (PT/隔离/BH 切换柜) 上部右侧空位就地 [R] 报警复归实体按钮 (避开双模拟表与旋钮)
    if (!layout.relay) {
      const rx = toPx(0.195);
      const ry = toPy(1.84);
      if (vis.alarmActive) {
        ctx.strokeStyle = "#DC2626";
        ctx.lineWidth = 4;
        ctx.strokeRect(rx - 26, ry - 20, 52, 40);
      }
      ctx.fillStyle = "#1E242B";
      ctx.fillRect(rx - 20, ry - 15, 40, 30);
      ctx.fillStyle = vis.alarmActive ? "#DC2626" : "#2563EB";
      ctx.fillRect(rx - 15, ry - 11, 30, 22);
      ctx.fillStyle = "#FFFFFF";
      ctx.font = "700 15px 'IBM Plex Sans', sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("R", rx, ry + 5.5);

      ctx.fillStyle = "#F4F5F6";
      ctx.fillRect(rx - 32, ry + 18, 64, 17);
      ctx.strokeStyle = vis.alarmActive ? "#DC2626" : "#334155";
      ctx.lineWidth = 1.3;
      ctx.strokeRect(rx - 32, ry + 18, 64, 17);
      ctx.fillStyle = vis.alarmActive ? "#B91C1C" : "#0F172A";
      ctx.font = "700 9.5px 'Noto Sans SC', sans-serif";
      ctx.fillText("报警复归", rx, ry + 30, 60);
    }

    // ===== 右侧暗红棕 #6E1B20 实景一次系统模拟线条 (置于 3D 发光信号灯箱背后!) =====
    const mx = toPx(layout.semaphores.x);
    const topBusY = toPy(2.14);
    const truckY = toPy(layout.semaphores.truckY);
    const brkY = layout.semaphores.breakerY ? toPy(layout.semaphores.breakerY) : truckY + 180;
    const earthY = layout.semaphores.earthY ? toPy(layout.semaphores.earthY) : brkY + 180;

    if (layout.tpl !== "pix_motor") {
      ctx.save();
      ctx.strokeStyle = "#6E1B20";
      ctx.fillStyle = "#6E1B20";
      ctx.lineWidth = 10;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";

      // 顶部水平母线段
      ctx.beginPath();
      ctx.moveTo(mx - 64, topBusY);
      ctx.lineTo(mx + 64, topBusY);
      ctx.stroke();

      // 垂干线
      const bottomEndY = layout.tpl === "pix_iso" ? truckY + 120 : layout.tpl === "pix_pt" ? truckY + 260 : earthY + 120;
      ctx.beginPath();
      ctx.moveTo(mx, topBusY);
      ctx.lineTo(mx, Math.min(h - 32, bottomEndY));
      ctx.stroke();

      if (layout.tpl === "pix_pt") {
        // PT 3 圆互感器 + 熔断器 + 避雷器 + 接地符号 (照片 3)
        ctx.lineWidth = 5;
        ctx.strokeRect(mx - 10, truckY + 62, 20, 44);
        [
          [mx - 16, truckY + 146],
          [mx + 16, truckY + 146],
          [mx, truckY + 174]
        ].forEach(function (ptc) {
          ctx.beginPath();
          ctx.arc(ptc[0], ptc[1], 18, 0, Math.PI * 2);
          ctx.stroke();
        });
        ctx.beginPath();
        ctx.moveTo(mx, truckY + 192);
        ctx.lineTo(mx, truckY + 224);
        ctx.moveTo(mx - 20, truckY + 224);
        ctx.lineTo(mx + 20, truckY + 224);
        ctx.moveTo(mx - 13, truckY + 234);
        ctx.lineTo(mx + 13, truckY + 234);
        ctx.moveTo(mx - 6, truckY + 244);
        ctx.lineTo(mx + 6, truckY + 244);
        ctx.stroke();
      } else if (layout.tpl === "pix_iso" || vis.cabId === "G10" || vis.cabId === "G16") {
        // 母联 / 隔离：向上连接母线桥圆点标记 (照片 7/8)
        ctx.beginPath();
        ctx.arc(mx, topBusY, 12, 0, Math.PI * 2);
        ctx.fill();
      } else {
        // 进线向上箭头 / 出线馈线电缆箭头 + 避雷器支路 (照片 1 & 5)
        const arrowY = Math.min(h - 38, earthY + 95);
        ctx.beginPath();
        if (vis.dualCvd) {
          ctx.moveTo(mx, arrowY - 18);
          ctx.lineTo(mx - 14, arrowY + 6);
          ctx.lineTo(mx + 14, arrowY + 6);
        } else {
          ctx.moveTo(mx, arrowY + 16);
          ctx.lineTo(mx - 14, arrowY - 8);
          ctx.lineTo(mx + 14, arrowY - 8);
        }
        ctx.closePath();
        ctx.fill();

        // 侧边避雷器与接地支路
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(mx, brkY + 75);
        ctx.lineTo(mx - 36, brkY + 75);
        ctx.lineTo(mx - 36, brkY + 128);
        ctx.stroke();
        ctx.strokeRect(mx - 44, brkY + 88, 16, 28);
        ctx.beginPath();
        ctx.moveTo(mx - 48, brkY + 128);
        ctx.lineTo(mx - 24, brkY + 128);
        ctx.moveTo(mx - 43, brkY + 135);
        ctx.lineTo(mx - 29, brkY + 135);
        ctx.stroke();
      }
      ctx.restore();
    }

    // ===== 直接将凸起 3D 仪表 (P3F60/P343、PM5560/PM4633、双指针表、CD40-3、CVD9-Q) 绘入对应子贴图区 =====
    const scCanvas = getSharedCabinetAssets().scratchCanvases;
    function blitSubPanel(srcCanvas, x3d, y3d, rw, rh) {
      const x0 = toPx(x3d - rw / 2);
      const y0 = toPy(y3d + rh / 2);
      const pw = (rw / uW) * w;
      const ph = (rh / uH) * h;
      ctx.drawImage(srcCanvas, x0, y0, pw, ph);
    }

    if (layout.relay) {
      paintRelayFaceCanvas(scCanvas.relay, vis, layout.relay.isP343);
      blitSubPanel(scCanvas.relay, layout.relay.x, layout.relay.y, layout.relay.w, layout.relay.h);
    }
    if (layout.meter) {
      paintMeterFaceCanvas(scCanvas.meter, vis, layout.meter.model);
      blitSubPanel(scCanvas.meter, layout.meter.x, layout.meter.y, layout.meter.w, layout.meter.h);
    }
    if (layout.analogMeters.length > 0) {
      const tel = vis.telemetry || {};
      layout.analogMeters.forEach(function (am) {
        const val = am.id === "kv" ? tel.ptPrimaryKv || tel.voltageKv || 0 : tel.ptResidualV || 0;
        paintAnalogMeterCanvas(scCanvas.meter, val, am.maxVal, am.unit);
        blitSubPanel(scCanvas.meter, am.x, am.y, am.w, am.h);
      });
    }
    if (layout.cd40) {
      paintCd40FaceCanvas(scCanvas.cd40, vis.envSensor);
      blitSubPanel(scCanvas.cd40, layout.cd40.x, layout.cd40.y, layout.cd40.w, layout.cd40.h);
    }
    if (layout.cvdUnits.length > 0) {
      const cvdData = Array.isArray(vis.cvdUnits) && vis.cvdUnits.length > 0
        ? vis.cvdUnits
        : [{ id: "cvd_main", live: Boolean(vis.cvdLive) }];
      layout.cvdUnits.forEach(function (cu, idx) {
        paintCvdFaceCanvas(scCanvas.cvd, cvdData[idx] || cvdData[0]);
        blitSubPanel(scCanvas.cvd, cu.x, cu.y, cu.w, cu.h);
      });
    }

    ctx.restore();
  }

  /**
   * 9B. 合并绘制 PIX 中门完整一体高清贴图 (768x728 -> 逻辑 1024x970)，1 张贴图 + 1 个 Draw Call 无缝环绕玻璃观察窗！
   */
  function paintPixMiddleDoorToSlot(ctx, slotX, slotY, slotW, slotH, vis) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(slotX, slotY, slotW, slotH);
    ctx.clip();
    ctx.translate(slotX, slotY);
    ctx.scale(slotW / 1024, slotH / 970);
    const w = 1024;
    const h = 970;
    const topH = 393; // y: 0.50..0.84
    const botY = 693; // y: 0.24..0.50 为玻璃窗及左右双色立柱，y: 0..0.24 为底框

    ctx.fillStyle = "#CFCFD0";
    ctx.fillRect(0, 0, w, h);

    // 1. 极左金属银铭牌 + 绿色椭圆 FQC Release 标贴
    const rp = vis.ratingPlate || { spec: "PIX 12kV 1250A 31.5kA", date: "2025.06" };
    ctx.fillStyle = "#D4D8DC";
    ctx.fillRect(16, 16, 86, 98);
    ctx.strokeStyle = "#475569";
    ctx.lineWidth = 2;
    ctx.strokeRect(16, 16, 86, 98);
    ctx.fillStyle = "#1E8242";
    ctx.fillRect(18, 18, 82, 16);
    ctx.fillStyle = "#FFFFFF";
    ctx.font = "700 10px 'IBM Plex Sans', sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("Schneider", 59, 30);
    ctx.fillStyle = "#0F172A";
    ctx.font = "700 9px 'IBM Plex Sans', sans-serif";
    ctx.fillText("PIX 12kV", 59, 49);
    ctx.fillText("31.5kA / 4s", 59, 64);
    ctx.fillText("LSC2B IP4X", 59, 79);
    ctx.fillText(rp.date || "2025.06", 59, 96);

    ctx.beginPath();
    ctx.ellipse(59, 134, 34, 14, 0, 0, Math.PI * 2);
    ctx.fillStyle = "#16A34A";
    ctx.fill();
    ctx.fillStyle = "#FFFFFF";
    ctx.font = "700 10px 'IBM Plex Sans', sans-serif";
    ctx.fillText("FQC Release", 59, 138);

    // 2. 竖排磁性运行 / 备用 / 维修挂牌
    const mp = vis.magneticPlacard || { text: "备用", color: "yellow" };
    const mpBg =
      mp.color === "green" ? "#009944" : mp.color === "blue" ? "#1D6FE2" : "#FDE047";
    const mpFg = mp.color === "yellow" ? "#111827" : "#FFFFFF";
    ctx.fillStyle = mpBg;
    drawRoundedRectPath(ctx, 118, 16, 78, 146, 5);
    ctx.fill();
    ctx.strokeStyle = "#F8FAFC";
    ctx.lineWidth = 3;
    ctx.stroke();

    ctx.fillStyle = mpFg;
    ctx.font = "700 44px 'Noto Sans SC', 'Microsoft YaHei', sans-serif";
    ctx.textAlign = "center";
    const chars = String(mp.text || "备用").split("");
    ctx.fillText(chars[0] || "备", 157, 74);
    ctx.fillText(chars[1] || "用", 157, 138);

    // 3. 中间白底两行柜号铭牌
    const np = vis.middleNameplate || { line1: vis.drawingCode || vis.code, line2: vis.shortName || "" };
    ctx.fillStyle = "#F8FAFC";
    ctx.fillRect(240, 26, 420, 124);
    ctx.strokeStyle = "#64748B";
    ctx.lineWidth = 2.5;
    ctx.strokeRect(240, 26, 420, 124);
    ctx.fillStyle = "#0F1D2E";
    ctx.font = "700 40px 'IBM Plex Sans', 'Noto Sans SC', sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(np.line1, 450, 78, 390);
    ctx.font = "700 32px 'Noto Sans SC', 'Microsoft YaHei', sans-serif";
    ctx.fillStyle = "#1E293B";
    ctx.fillText(np.line2, 450, 128, 390);

    // 4. 右侧黄色安全警示牌 (或 G20/BH06 红圈禁止合闸)
    if (vis.lotoPadlocked) {
      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect(712, 16, 206, 148);
      ctx.strokeStyle = "#DC2626";
      ctx.lineWidth = 5;
      ctx.strokeRect(712, 16, 206, 148);
      ctx.beginPath();
      ctx.arc(815, 68, 32, 0, Math.PI * 2);
      ctx.strokeStyle = "#DC2626";
      ctx.lineWidth = 9;
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(792, 45);
      ctx.lineTo(838, 91);
      ctx.stroke();
      ctx.fillStyle = "#DC2626";
      ctx.font = "700 28px 'Noto Sans SC', sans-serif";
      ctx.fillText("禁止合闸", 815, 138);
      ctx.font = "700 13px 'IBM Plex Sans', sans-serif";
      ctx.fillText("DO NOT OPERATE · LOTO", 815, 156);
    } else {
      const cardsArr = Array.isArray(vis.yellowSafetyCards)
        ? vis.yellowSafetyCards
        : vis.hasBreaker
        ? ["WARNING", "CAUTION", "Operating Conditions of the VCB"]
        : ["WARNING", "CAUTION"];
      const cardCount = Math.min(3, Math.max(2, cardsArr.length));
      const cardSub = ["高压危险 · 严禁带负荷拉合", "操作前核对五防联锁位置", "断路器分闸且储能就绪"];
      const cardH = cardCount === 3 ? 46 : 68;
      for (let c = 0; c < cardCount; c++) {
        const cy = 14 + c * (cardH + 5);
        const titleStr = String(cardsArr[c] || (c === 0 ? "WARNING" : c === 1 ? "CAUTION" : "VCB CONDITIONS"));
        ctx.fillStyle = "#FACC15";
        ctx.fillRect(706, cy, 224, cardH);
        ctx.strokeStyle = "#111827";
        ctx.lineWidth = 2;
        ctx.strokeRect(706, cy, 224, cardH);
        ctx.fillStyle = "#111827";
        ctx.fillRect(706, cy, 224, 17);
        ctx.fillStyle = "#FACC15";
        ctx.font = "700 10.5px 'IBM Plex Sans', sans-serif";
        ctx.textAlign = "center";
        ctx.fillText(titleStr, 818, cy + 12.5, 214);
        ctx.fillStyle = "#111827";
        ctx.font = "700 12px 'Noto Sans SC', sans-serif";
        ctx.fillText(cardSub[c], 818, cy + cardH - 10, 212);
      }
    }

    // 5. 完整无缝施耐德 PIX 标志性双色锤纹饰框 (#525860 外框 + #8B9095 内圆角面板)
    ctx.fillStyle = "#525860";
    drawRoundedRectPath(ctx, 48, 192, w - 96, h - 224, 24);
    ctx.fill();

    ctx.fillStyle = "#F1F5F9";
    ctx.font = "700 22px 'IBM Plex Sans', sans-serif";
    ctx.textAlign = "right";
    ctx.fillText("Schneider Electric", w - 76, 228);

    ctx.fillStyle = "#8B9095";
    drawRoundedRectPath(ctx, 96, 240, w - 192, h - 384, 20);
    ctx.fill();

    // 左下白色 PIX 标识
    ctx.fillStyle = "#F8FAFC";
    ctx.font = "700 38px 'IBM Plex Sans', sans-serif";
    ctx.textAlign = "left";
    ctx.fillText("PIX", 78, h - 54);

    // 6. 机械应急分闸柱塞丝印 (精确对齐 doorLocalPos x=0.665, y=0.555)
    if (vis.hasBreaker) {
      const px = (0.665 / 0.886) * w;
      const py = ((0.84 - 0.555) / 0.84) * h;
      ctx.strokeStyle = "#F8FAFC";
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(px - 58, py - 12);
      ctx.lineTo(px - 36, py + 12);
      ctx.stroke();
      ctx.fillStyle = "#F8FAFC";
      ctx.font = "700 22px 'IBM Plex Sans', sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("*", px - 36, py - 2);
      ctx.beginPath();
      ctx.arc(px, py + 38, 11, 0, Math.PI * 2);
      ctx.stroke();
    }

    // 7. 底部摇孔 O/I / ∧↑ / ︽ 丝印 (精确对齐 truck 热点 y=0.12)
    const crankDoorX = vis.hasTwoOfOneLock ? 0.381 : 0.443;
    const cx = (crankDoorX / 0.886) * w;
    const cy = ((0.84 - 0.12) / 0.84) * h;

    ctx.strokeStyle = "#F8FAFC";
    ctx.fillStyle = "#F8FAFC";
    ctx.lineWidth = 3;
    ctx.font = "700 22px 'IBM Plex Sans', sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("O", cx - 54, cy - 54);
    ctx.fillText("I", cx + 54, cy - 54);
    ctx.beginPath();
    ctx.arc(cx, cy, 56, -Math.PI * 0.72, -Math.PI * 0.56);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy, 56, -Math.PI * 0.44, -Math.PI * 0.28);
    ctx.stroke();

    ctx.font = "700 26px 'Noto Sans SC', sans-serif";
    ctx.fillText("∧↑", cx - 96, cy + 16);
    ctx.fillText("︽", cx + 96, cy + 16);

    if (vis.hasTwoOfOneLock) {
      const kx = (0.656 / 0.886) * w;
      const unlocked = Boolean(vis.keyPresent);
      ctx.fillStyle = unlocked ? "#DCFCE7" : "#FEF3C7";
      drawRoundedRectPath(ctx, kx - 96, botY + 18, 192, 62, 8);
      ctx.fill();
      ctx.strokeStyle = unlocked ? "#16A34A" : "#D97706";
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.fillStyle = unlocked ? "#14532D" : "#92400E";
      ctx.font = "700 20px 'Noto Sans SC', sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("2选1 措施锁", kx, botY + 46);
      ctx.font = "700 16px 'Noto Sans SC', sans-serif";
      ctx.fillText(unlocked ? "钥匙在位 · 已解锁" : "程序闭锁 · 需插匙", kx, botY + 70);
    } else if (vis.lockTagText) {
      ctx.fillStyle = "#FEE2E2";
      ctx.fillRect(w - 310, botY + 26, 224, 52);
      ctx.strokeStyle = "#DC2626";
      ctx.lineWidth = 3;
      ctx.strokeRect(w - 310, botY + 26, 224, 52);
      ctx.fillStyle = "#991B1B";
      ctx.font = "700 20px 'Noto Sans SC', sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(vis.lockTagText.slice(0, 12), w - 198, botY + 60);
    }

    // 防止 topH 未使用警告
    void topH;
    ctx.restore();
  }

  /**
   * 10. 高清绘制下部电缆室面板 (绘入合并前门画布底区 y=644..900, 768x256)
   */
  function paintPixLowerRegion(ctx, offsetY, regionW, regionH, vis) {
    ctx.save();
    ctx.translate(0, offsetY);
    ctx.beginPath();
    ctx.rect(0, 0, regionW, regionH);
    ctx.clip();
    ctx.scale(regionW / 1024, regionH / 512);
    const w = 1024;
    const h = 512;

    ctx.fillStyle = "#CFCFD0";
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = "#8C939B";
    ctx.lineWidth = 6;
    ctx.strokeRect(3, 3, w - 6, h - 6);

    // 水平电缆室防爆观察窗 (内部红白斜纹绝缘防触电挡板)
    ctx.fillStyle = "#1B1E21";
    drawRoundedRectPath(ctx, 72, 46, 560, 128, 12);
    ctx.fill();

    ctx.save();
    drawRoundedRectPath(ctx, 88, 60, 528, 100, 6);
    ctx.clip();
    ctx.fillStyle = "#222933";
    ctx.fillRect(88, 60, 528, 100);
    // 斜纹红白安全护栏
    ctx.fillStyle = "#DC2626";
    ctx.fillRect(88, 102, 528, 28);
    ctx.fillStyle = "#F8FAFC";
    for (let sx = 72; sx < 640; sx += 44) {
      ctx.beginPath();
      ctx.moveTo(sx, 130);
      ctx.lineTo(sx + 20, 130);
      ctx.lineTo(sx + 32, 102);
      ctx.lineTo(sx + 12, 102);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();

    // 左下红边现场设备规格卡片
    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(72, 218, 496, 178);
    ctx.strokeStyle = "#C92A2A";
    ctx.lineWidth = 4;
    ctx.strokeRect(72, 218, 496, 178);
    ctx.fillStyle = "#0F1D2E";
    ctx.font = "700 32px 'IBM Plex Sans', 'Noto Sans SC', sans-serif";
    ctx.textAlign = "left";
    ctx.fillText(vis.headerText, 98, 268);
    ctx.fillStyle = "#334155";
    ctx.font = "600 22px 'IBM Plex Sans', 'Noto Sans SC', sans-serif";
    ctx.fillText((vis.switchModel || "HVX 12-31").slice(0, 26), 98, 316);
    ctx.fillStyle = "#475569";
    ctx.fillText("回路: " + (vis.shortName || "").slice(0, 16), 98, 360);

    // 右下 ESW-1208 接地刀操作轴位刻度盘 (精确对齐 hotspot x=+0.2658, y=0.2520)
    if (vis.hasEarth) {
      const ex = ((0.2658 + 0.438) / 0.876) * w;
      const ey = ((0.715 - 0.252) / 0.71) * h;
      const eClosed = vis.earth === "closed";

      ctx.fillStyle = eClosed ? "#FEF3C7" : "#E5E7EB";
      drawRoundedRectPath(ctx, ex - 108, ey - 102, 216, 206, 10);
      ctx.fill();
      ctx.strokeStyle = eClosed ? "#D97706" : "#475569";
      ctx.lineWidth = 4;
      ctx.stroke();

      ctx.fillStyle = "#1E293B";
      ctx.font = "700 22px 'IBM Plex Sans', 'Noto Sans SC', sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("ESW-1208 接地刀", ex, ey - 68);

      // 接地符号 ⏚ + 开关状态标签
      ctx.strokeStyle = eClosed ? "#DC2626" : "#15803D";
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(ex - 72, ey - 24);
      ctx.lineTo(ex - 72, ey - 4);
      ctx.moveTo(ex - 88, ey - 4);
      ctx.lineTo(ex - 56, ey - 4);
      ctx.moveTo(ex - 82, ey + 4);
      ctx.lineTo(ex - 62, ey + 4);
      ctx.moveTo(ex - 76, ey + 12);
      ctx.lineTo(ex - 68, ey + 12);
      ctx.stroke();

      ctx.fillStyle = eClosed ? "#DC2626" : "#15803D";
      ctx.font = "700 28px 'Noto Sans SC', sans-serif";
      ctx.fillText(eClosed ? "合位 (已接地)" : "分位 (安全)", ex, ey + 82);
    } else if (vis.hasGroundWire) {
      const gx = ((0.2215 + 0.438) / 0.876) * w;
      const gy = ((0.715 - 0.2448) / 0.71) * h;
      const gw = Boolean(vis.groundWire);
      ctx.fillStyle = gw ? "#FEF3C7" : "#E5E7EB";
      drawRoundedRectPath(ctx, gx - 114, gy - 84, 228, 168, 10);
      ctx.fill();
      ctx.strokeStyle = gw ? "#D97706" : "#64748B";
      ctx.lineWidth = 4;
      ctx.stroke();
      ctx.fillStyle = gw ? "#92400E" : "#334155";
      ctx.font = "700 24px 'Noto Sans SC', sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("临时高压接地线", gx, gy - 26);
      ctx.fillStyle = gw ? "#DC2626" : "#475569";
      ctx.font = "700 26px 'Noto Sans SC', sans-serif";
      ctx.fillText(gw ? "已挂设接地线" : "未挂设", gx, gy + 36);
    }
    ctx.restore();
  }

  /**
   * 11. 合并绘制整柜固定前门 (上部低压室 + 凸起仪器面 + 下部电缆室) 至单张 768x900 画布
   */
  function paintCabinetFrontToSlot(ctx, slotX, slotY, slotW, slotH, vis, layout) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(slotX, slotY, slotW, slotH);
    ctx.clip();
    ctx.translate(slotX, slotY);
    ctx.scale(slotW / 768, slotH / 900);
    paintPixUpperRegion(ctx, 768, 640, vis, layout);
    ctx.fillStyle = "#5A616A";
    ctx.fillRect(0, 640, 768, 4);
    paintPixLowerRegion(ctx, 644, 768, 256, vis);
    ctx.restore();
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
    cabinetIdList: [],
    interactableMeshes: [],
    cabinetHitProxies: {},
    cabinetHotspotProxies: {},
    _nearHitList: [],
    _nearHsList: [],
    proxyRoot: null,
    hoverOutlineMesh: null,
    hoverOutlineMat: null,
    hoverOutlineEdgeMat: null,
    hotspotMeshes: [],
    hotspotRecords: {},
    walkableMeshes: [],
    vfdHmiUpdaters: [],
    busBridgeIndicators: {},
    dynInst: null,
    pooledMvPointLight: null,
    activeLightCount: 2,

    targetBeacon: null,
    selectionRing: null,
    hoverRing: null,
    walkDestMarker: null,
    floorHoverMarker: null,
    alarmingCabIds: [],
    localAlarmCabId: null,
    localAlarmPointId: null,
    lastAlarmFlashPhase: -1,

    snapshot: null,
    snapshotRev: 0,
    lastViewMode: "2d",
    aimedCabId: null,
    aimedHotspot: null,
    centerAimedHotspot: null,
    hoveredHotspotKey: null,
    toastTimer: null,
    expanded: false,
    wasFullscreenActive: false,
    relockPointerAfterZoom: false,
    pendingFullscreenPointerLock: false,
    fsLockRetryTimer: null,
    hostRect: { left: 0, top: 0, width: 0, height: 0 },
    hasPointerMoveEvent: false,

    // 第一视角左手持实时一次图状态 (两档: half=拿在手边 / zoomed=放到脸上放大细看)
    blueprint: {
      open: false,
      zoomed: false,
      stowedTicketOnZoom: false,
      isFlipping: false,
      pendingRafId: null,
      lastSwayX: "0px",
      lastSwayY: "0px",
      playerCabId: null,
      selectedMotorId: null,
      lastRenderSig: ""
    },

    // 第一视角右手持纸质倒闸操作票状态 (两档: half=拿在手边 / zoomed=放到脸上放大细看)
    ticket: {
      mode: "hidden",
      stowedBlueprintOnZoom: false,
      isFlipping: false,
      lastSwayX: "0px",
      lastSwayY: "0px",
      lastRenderSig: "",
      lastActiveStepIdx: -1,
      scenariosPopulated: false,
      hintTimer: null
    },

    // 性能统计与零分配射线节流状态
    perf: {
      lastFrameMs: 0,
      frameSamples: new Float32Array(60),
      frameSampleCount: 0,
      frameSampleIdx: 0,
      rafSamples: new Float32Array(60),
      rafSampleCount: 0,
      rafSampleIdx: 0,
      lastRafTs: 0,
      lastFlipSetupMs: 0,
      textureRedraws: 0,
      lastRaycastMs: 0,
      lastRayDirty: true,
      lastRayState: new Int32Array(8),
      lastGameClockSyncMs: 0
    },

    hwMaxAnisotropy: 4,
    maxAnisotropy: 4,
    perfMode: "auto",
    drsScale: 1.0,
    drsLowStreak: 0,
    drsHighStreak: 0,
    lastDrsCheckMs: 0,
    atlasCount: 0,
    staticFrozenCount: 0,
    allTextures: [],
    frontAtlases: [],
    midDoorAtlases: [],
    hvxAtlas: null,
    semBatch: null,
    dynamicSceneObjs: null,
    mouseSensPreset: "medium",
    mouseSensScale: 1.0,
    lastHvxCullPos: { x: 9999, z: 9999 },
    visibleHvxCount: 0,
    materialAudit: { standard: 0, lambert: 0, phong: 0, basic: 0 },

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
      viewLiveRadio: document.getElementById("view-mode-live"),
      toolbar2d: document.getElementById("toolbar-2d"),
      toolbar3d: document.getElementById("toolbar-3d"),
      diagramViewport: document.getElementById("diagram-viewport"),
      roomStage: document.getElementById("room-3d-stage"),
      canvasHost: document.getElementById("room-3d-canvas-host"),
      hudLayer: document.getElementById("room-hud-layer"),
      roomGameHud: document.getElementById("room-game-hud"),
      roomGameRound: document.getElementById("room-game-round"),
      roomGameTitle: document.getElementById("room-game-title"),
      roomGameProgress: document.getElementById("room-game-progress"),
      roomGameTimer: document.getElementById("room-game-timer"),
      gameResultModal: document.getElementById("game-result-modal"),
      fallback: document.getElementById("room-3d-fallback"),
      fallbackMsg: document.getElementById("room-3d-fallback-msg"),
      fallbackBtn: document.getElementById("room-fallback-2d-btn"),
      fullscreenBtn: document.getElementById("room-fullscreen-btn"),
      fsLockBtn: document.getElementById("room-fs-lock-btn"),
      exitFsBtn: document.getElementById("room-exit-fs-btn"),
      blueprintBtn: document.getElementById("room-blueprint-btn"),
      mobileBpBtn: document.getElementById("room-mobile-bp-btn"),
      ticketBtn: document.getElementById("room-ticket-btn"),
      mobileTicketBtn: document.getElementById("room-mobile-ticket-btn"),
      handBlueprint: document.getElementById("room-hand-blueprint"),
      handTicket: document.getElementById("room-hand-ticket"),
      tkNo: document.getElementById("room-tk-no"),
      tkProgress: document.getElementById("room-tk-progress"),
      tkSelect: document.getElementById("room-tk-select"),
      tkResetBtn: document.getElementById("room-tk-reset-btn"),
      tkZoomBtn: document.getElementById("room-tk-zoom-btn"),
      tkCloseBtn: document.getElementById("room-tk-close-btn"),
      tkTitle: document.getElementById("room-tk-title"),
      tkHint: document.getElementById("room-tk-hint"),
      tkList: document.getElementById("room-tk-list"),
      tkSeal: document.getElementById("room-tk-seal"),
      bpLocBadge: document.getElementById("room-bp-loc-badge"),
      bpZoomBtn: document.getElementById("room-bp-zoom-btn"),
      bpCloseBtn: document.getElementById("room-bp-close-btn"),
      bpPaper: document.getElementById("room-bp-paper"),
      handSldSvg: document.getElementById("room-hand-sld-svg"),
      bpDcsBar: document.getElementById("room-bp-dcs-bar"),
      bpDcsTitle: document.getElementById("room-bp-dcs-title"),
      bpDcsStatus: document.getElementById("room-bp-dcs-status"),
      bpDcsStartBtn: document.getElementById("room-bp-dcs-start"),
      bpDcsStopBtn: document.getElementById("room-bp-dcs-stop"),
      bpDcsResetBtn: document.getElementById("room-bp-dcs-reset"),
      roomLocalAlarm: document.getElementById("room-local-alarm"),
      roomLocalAlarmTag: document.getElementById("room-local-alarm-tag"),
      roomLocalAlarmText: document.getElementById("room-local-alarm-text"),
      roomLocalAlarmResetBtn: document.getElementById("room-local-alarm-reset-btn"),
      pointerLockBtn: document.getElementById("room-pointer-lock-btn"),
      resetViewBtn: document.getElementById("room-reset-view-btn"),
      mouseSensSelect: document.getElementById("room-mouse-sens-select"),
      perfModeSelect: document.getElementById("room-perf-mode-select"),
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

  function buildHallArchitecture(scene, cfg, batcher) {
    const assets = getSharedCabinetAssets();
    const sc = getScratch();
    const wallTex = createWallDadoTexture();
    const floorTex = createEpoxyFloorTexture();
    const yellowMat = new THREE.MeshBasicMaterial({ color: 0xeab308 });
    const ceilingMat = new THREE.MeshLambertMaterial({ color: 0xe6eaef });

    const b = cfg.bounds || { minX: -4.55, maxX: 3.8, minZ: -16.1, maxZ: 15.7 };
    const hallW = b.maxX - b.minX;
    const hallD = b.maxZ - b.minZ;
    const hallCx = (b.minX + b.maxX) / 2;
    const hallCz = (b.minZ + b.maxZ) / 2;

    // 1. 封闭矩形 10kV 配电大厅深灰工业环氧地坪 (#5A5F65)
    const floorMatMain = new THREE.MeshLambertMaterial({ map: floorTex });
    const mainFloor = new THREE.Mesh(new THREE.PlaneGeometry(hallW, hallD), floorMatMain);
    mainFloor.rotation.x = -Math.PI / 2;
    mainFloor.position.set(hallCx, 0, hallCz);
    mainFloor.userData.walkable = true;
    scene.add(mainFloor);
    sceneApp.walkableMeshes.push(mainFloor);

    // 2. 地面明黄色直线巡检通道边线 (合批至 static_basic_box)
    const lineLenMain = Math.max(4, hallD - 2.6);
    batcher.add("static_basic_box", assets.unitBoxGeom, assets.instBasicWhiteMat, composeBoxMatrix(sc.m4, -0.42, 0.004, hallCz, 0.07, 0.002, lineLenMain), 0xeab308);
    batcher.add("static_basic_box", assets.unitBoxGeom, assets.instBasicWhiteMat, composeBoxMatrix(sc.m4, 0.32, 0.004, hallCz, 0.07, 0.002, lineLenMain), 0xeab308);
    batcher.add("static_basic_box", assets.unitBoxGeom, assets.instBasicWhiteMat, composeBoxMatrix(sc.m4, -3.75, 0.004, hallCz + 0.3, 0.07, 0.002, Math.max(4, hallD - 4.4)), 0xeab308);

    // 3. 封闭矩形四周围护墙体合批为 1 个 BufferGeometry + 共享 1 张墙面贴图 (5 DC / 5 Tex -> 1 DC / 1 Tex)
    const wallsBuilder = createMergedGeomBuilder();
    const wallBoxMat4 = new THREE.Matrix4();
    (cfg.walls || []).forEach(function (w) {
      if (w.invisibleCollider) return;
      const box = new THREE.BoxGeometry(w.width, w.height, w.depth);
      const repX = Math.max(1, Math.round(w.width / 3.2));
      const repZ = Math.max(1, Math.round(w.depth / 3.2));
      wallBoxMat4.makeTranslation(w.x, w.height / 2, w.z);
      appendGeometryTransformed(wallsBuilder, box, wallBoxMat4, function (u, v, idx, nx, ny, nz) {
        const rep = Math.abs(nx) > 0.5 ? repZ : repX;
        return [u * rep, v];
      });
      box.dispose();
    });
    if (wallsBuilder.pos.length > 0) {
      const mergedWallsMesh = new THREE.Mesh(
        finalizeMergedGeometry(wallsBuilder),
        new THREE.MeshLambertMaterial({ map: wallTex })
      );
      scene.add(mergedWallsMesh);
    }

    // 4. 矩形工业顶棚、混凝土顶梁、冷白 LED 灯带、架空桥架 (全部合批入 InstancedMesh) 与黄色消防管道
    const mainCeil = new THREE.Mesh(new THREE.PlaneGeometry(hallW, hallD), ceilingMat);
    mainCeil.rotation.x = Math.PI / 2;
    mainCeil.position.set(hallCx, cfg.height, hallCz);
    scene.add(mainCeil);

    for (let bz = b.minZ + 2.1; bz <= b.maxZ - 1.7; bz += 4.0) {
      batcher.add("static_matte_box", assets.unitBoxGeom, assets.instMatteStdMat, composeBoxMatrix(sc.m4, hallCx, cfg.height - 0.16, bz, hallW - 0.1, 0.32, 0.28), 0xdbe0e6);
    }

    for (let lz = b.minZ + 1.9; lz <= b.maxZ - 2.0; lz += 3.5) {
      batcher.add("static_matte_box", assets.unitBoxGeom, assets.instMatteStdMat, composeBoxMatrix(sc.m4, 0.0, cfg.height - 0.36, lz, 0.22, 0.08, 1.45), 0xcbd5e1);
      batcher.add("static_basic_box", assets.unitBoxGeom, assets.instBasicWhiteMat, composeBoxMatrix(sc.m4, 0.0, cfg.height - 0.41, lz, 0.16, 0.04, 1.38), 0xf8fcff);
    }

    batcher.add("static_metal_box", assets.unitBoxGeom, assets.instMetalStdMat, composeBoxMatrix(sc.m4, -2.2, 3.62, -0.4, 0.56, 0.12, 27.6), 0x9aa4b0);
    batcher.add("static_metal_box", assets.unitBoxGeom, assets.instMetalStdMat, composeBoxMatrix(sc.m4, 2.2, 3.62, 1.1, 0.56, 0.12, 24.4), 0x9aa4b0);
    [9.0, 1.2, -7.8].forEach(function (tz) {
      batcher.add("static_metal_box", assets.unitBoxGeom, assets.instMetalStdMat, composeBoxMatrix(sc.m4, 0.0, 3.68, tz, 4.6, 0.1, 0.4), 0x9aa4b0);
    });

    // 顶棚黄色气体灭火消防管道
    batcher.add(
      "static_cyl_z",
      assets.unitCylZGeom,
      assets.instMatteStdMat,
      composeBoxMatrix(sc.m4, b.minX + 0.32, 4.15, hallCz, 0.045, 0.045, hallD - 1.2),
      0xeab308
    );

    // 悬挂绿色安全出口灯牌 (InstancedMesh 1 DC)
    const exitTex = createExitSignTexture("安全出口");
    const exitMat = new THREE.MeshBasicMaterial({ map: exitTex });
    batcher.add("arch_exit", assets.unitBoxGeom, exitMat, composeBoxMatrix(sc.m4, -0.35, 3.55, b.minZ + 0.06, 0.58, 0.22, 0.05));
    batcher.add("arch_exit", assets.unitBoxGeom, exitMat, composeBoxMatrix(sc.m4, b.minX + 0.06, 3.55, 13.7, 0.58, 0.22, 0.05, 0, Math.PI / 2, 0));

    // 防止 yellowMat 未使用警告
    void yellowMat;

    // 5. 8 块砖红绝缘胶垫合批为 1 个 BufferGeometry + 共享 1 张贴图 (8 DC / 8 Tex -> 1 DC / 1 Tex，四周统一 7.5cm 红白边带)
    const sharedMatTex = createSharedInsulatingMatTexture();
    const matsBuilder = createMergedGeomBuilder();
    const matM4 = new THREE.Matrix4();
    const matV = new THREE.Vector3();
    function pushMatQuad(x0, z0, x1, z1, u0, v0, u1, v1, rotUv90) {
      const base = matsBuilder.pos.length / 3;
      const pts = rotUv90
        ? [
            [x0, 0.012, z1, u0, v0],
            [x1, 0.012, z1, u0, v1],
            [x1, 0.012, z0, u1, v1],
            [x0, 0.012, z0, u1, v0]
          ]
        : [
            [x0, 0.012, z1, u0, v0],
            [x1, 0.012, z1, u1, v0],
            [x1, 0.012, z0, u1, v1],
            [x0, 0.012, z0, u0, v1]
          ];
      for (let k = 0; k < 4; k++) {
        matV.set(pts[k][0], pts[k][1], pts[k][2]).applyMatrix4(matM4);
        matsBuilder.pos.push(matV.x, matV.y, matV.z);
        matsBuilder.norm.push(0, 1, 0);
        matsBuilder.uv.push(pts[k][3], pts[k][4]);
      }
      matsBuilder.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
    (cfg.mats || []).forEach(function (m) {
      composeBoxMatrix(matM4, m.x, 0, m.z, 1, 1, 1, 0, m.rotationY || 0, 0);
      const hw = m.width / 2;
      const hd = m.depth / 2;
      const bw = Math.min(0.075, hw * 0.28, hd * 0.28);
      const repW = Math.max(1, m.width / 0.36);
      const repD = Math.max(1, m.depth / 0.36);
      // 中心砖红橡胶面 (v: 0.27..0.98)
      pushMatQuad(-hw + bw, -hd + bw, hw - bw, hd - bw, 0, 0.27, Math.max(1, m.width), 0.98, false);
      // 南北横边红白警示边带 (u 沿 X，v 沿 Z)
      pushMatQuad(-hw, -hd, hw, -hd + bw, 0, 0.02, repW, 0.23, false);
      pushMatQuad(-hw, hd - bw, hw, hd, 0, 0.02, repW, 0.23, false);
      // 东西纵边红白警示边带 (旋转 90° UV：u 沿 Z 延展，v 沿 X 跨带，斜纹清晰零发粉!)
      pushMatQuad(-hw, -hd + bw, -hw + bw, hd - bw, 0, 0.02, repD, 0.23, true);
      pushMatQuad(hw - bw, -hd + bw, hw, hd - bw, 0, 0.02, repD, 0.23, true);
    });
    if (matsBuilder.pos.length > 0) {
      const mergedMatsMesh = new THREE.Mesh(
        finalizeMergedGeometry(matsBuilder),
        new THREE.MeshLambertMaterial({ map: sharedMatTex })
      );
      mergedMatsMesh.userData.walkable = true;
      scene.add(mergedMatsMesh);
      sceneApp.walkableMeshes.push(mergedMatsMesh);
    }
  }

  function buildRoomProps(scene, cfg, batcher) {
    const assets = getSharedCabinetAssets();
    const sc = getScratch();
    const hazardYB = createHazardStripeTexture("#EAB308", "#1E242B", 1, 4);
    const hazardRW = createHazardStripeTexture("#DC2626", "#F8FAFC", 4, 1);
    const hazardGuardMat = new THREE.MeshBasicMaterial({ map: hazardYB });
    const vfdLouverTex = createVfdLouverTexture();
    const vfdLouverMat = new THREE.MeshLambertMaterial({ map: vfdLouverTex });

    // 静态陈设立面图集 (1024x2048，打包 DC屏 + 2x电抗器柜 + PPE工器具柜 + 2xVFD眉牌 + 一次图挂板 = 1 DC / 1 Tex!)
    const propAtlasW = 1024;
    const propAtlasH = 2048;
    const propAtlasCanvas = makeCanvas(propAtlasW, propAtlasH);
    const paCtx = propAtlasCanvas.getContext("2d");
    const propAtlasBuilder = createMergedGeomBuilder();
    let reactorSlotIdx = 0;

    function addPropAtlasQuad(worldM4, lx, ly, lz, qw, qh, px, py, pw, ph) {
      const padU = 1.5 / propAtlasW;
      const padV = 1.5 / propAtlasH;
      const u0 = px / propAtlasW + padU;
      const u1 = (px + pw) / propAtlasW - padU;
      const v0 = 1 - (py + ph) / propAtlasH + padV;
      const v1 = 1 - py / propAtlasH - padV;
      const plane = new THREE.PlaneGeometry(qw, qh);
      const localM4 = composeBoxMatrix(new THREE.Matrix4(), lx, ly, lz, 1, 1, 1);
      const finalM4 = new THREE.Matrix4().multiplyMatrices(worldM4, localM4);
      appendGeometryTransformed(propAtlasBuilder, plane, finalM4, function (u, v) {
        return [u0 + u * (u1 - u0), v0 + v * (v1 - v0)];
      });
      plane.dispose();
    }

    // 两台 VFD 实时 HMI 屏合批为 1 张 640x256 共享动态贴图 + 1 个 2-Quad 网格 (2 DC / 2 Tex -> 1 DC / 1 Tex!)
    const sharedHmiCanvas = makeCanvas(640, 256);
    const sharedHmiTex = createCanvasTexture(sharedHmiCanvas);
    const sharedHmiBuilder = createMergedGeomBuilder();
    const sharedHmiTempCanvas = makeCanvas(320, 256);

    (cfg.props || []).forEach(function (p) {
      const g = new THREE.Group();
      g.position.set(p.x, p.y || 0, p.z);
      g.rotation.y = p.rotationY || 0;
      const propWorldM4 = composeBoxMatrix(
        new THREE.Matrix4(),
        p.x,
        p.y || 0,
        p.z,
        1,
        1,
        1,
        0,
        p.rotationY || 0,
        0
      );

      function addPropPart(bucket, geom, mat, lx, ly, lz, sx, sy, sz, colorHex, rx, ry, rz) {
        composeBoxMatrix(sc.m4b, lx, ly, lz, sx, sy, sz, rx || 0, ry || 0, rz || 0);
        sc.m4.multiplyMatrices(propWorldM4, sc.m4b);
        batcher.add(bucket, geom, mat, sc.m4, colorHex);
      }

      const w = p.width;
      const h = p.height;
      const d = p.depth;
      let needsGroup = false;

      if (p.kind === "bus_bridge") {
        // 架空封闭母线桥 (灰色钢壳静态合批 + 底部带电指示条并入 dyn_box_basic 动态染色池，省 2 DC!)
        addPropPart("static_matte_box", assets.unitBoxGeom, assets.instMatteStdMat, 0, h / 2, 0, w, h, d, 0xc5cbd2);

        if (p.linkedCabId && sceneApp.dynInst) {
          const stripeIdx = sceneApp.dynInst.alloc("dyn_box_basic", assets.unitBoxGeom, assets.dynBoxBasicMat, true);
          composeBoxMatrix(sc.m4b, 0, 0.01, 0, w + 0.02, 0.04, d - 0.12);
          sc.m4.multiplyMatrices(propWorldM4, sc.m4b);
          sceneApp.dynInst.setMatrix("dyn_box_basic", stripeIdx, sc.m4);
          sceneApp.dynInst.setColorHex("dyn_box_basic", stripeIdx, 0x334155);
          sceneApp.busBridgeIndicators[p.linkedCabId] = stripeIdx;
        }
      } else if (p.kind === "vfd_atv1200") {
        // 施耐德 ATV 1200C-S 三柜宽中压变频器本体 + 顶部标识入 propAtlas + 22 片滤网合批 + 实时 HMI 屏
        addPropPart("static_matte_box", assets.unitBoxGeom, assets.instMatteStdMat, 0, h / 2, 0, w, h, d, 0xdcdedb);
        addPropPart("static_matte_box", assets.unitBoxGeom, assets.instMatteStdMat, 0, h - 0.09, d / 2 + 0.012, w + 0.01, 0.14, 0.045, 0x1e8242);

        const hdrY = p.vsiUnit === "vsi2" ? 1152 : 1024;
        paCtx.save();
        paCtx.fillStyle = "#1E8242";
        paCtx.fillRect(512, hdrY, 512, 64);
        paCtx.fillStyle = "#FFFFFF";
        paCtx.font = "700 28px 'IBM Plex Sans', sans-serif";
        paCtx.textAlign = "left";
        paCtx.fillText((p.vsiUnit === "vsi2" ? "2# " : "1# ") + "ATV 1200C-S", 536, hdrY + 42);
        paCtx.textAlign = "right";
        paCtx.font = "600 22px 'IBM Plex Sans', sans-serif";
        paCtx.fillText("Schneider Electric", 1000, hdrY + 42);
        paCtx.restore();
        addPropAtlasQuad(propWorldM4, 0, h - 0.09, d / 2 + 0.0375, w + 0.01, 0.14, 512, hdrY, 512, 64);

        const bayW = w / 3;
        for (let b = 0; b < 3; b++) {
          const bx = -w / 2 + bayW * (b + 0.5);
          addPropPart("static_basic_box", assets.unitBoxGeom, assets.instBasicWhiteMat, bx - bayW / 2, h / 2, d / 2 + 0.006, 0.015, h - 0.16, 0.02, 0x64748b);

          for (let row = 0; row < 4; row++) {
            if (b === 2 && row === 0) continue;
            addPropPart("prop_vfd_louver", assets.unitPlaneGeom, vfdLouverMat, bx, h - 0.5 - row * 0.51, d / 2 + 0.014, bayW - 0.22, 0.42, 1);
          }

          addPropPart("static_matte_box", assets.unitBoxGeom, assets.instMatteStdMat, bx, 0.14, d / 2 + 0.01, bayW - 0.22, 0.07, 0.016, 0x1e2227);
        }

        // 右门 10寸 Magelis 实时频率触摸屏 (2 台合批入 1 张 640x256 动态贴图与 1 个网格) + 急停按钮
        const unitKey = p.vsiUnit || "vsi1";
        const hmiSlot = unitKey === "vsi2" ? 1 : 0;
        paintVfdHmiCanvas(sharedHmiTempCanvas, unitKey, null, null);
        sharedHmiCanvas.getContext("2d").drawImage(sharedHmiTempCanvas, hmiSlot * 320, 0);
        addPropPart("static_matte_box", assets.unitBoxGeom, assets.instMatteStdMat, w / 2 - bayW * 0.5, h - 0.52, d / 2 + 0.012, 0.8, 0.62, 0.024, 0x262b30);

        const hmiPlane = new THREE.PlaneGeometry(0.74, 0.55);
        const hmiLocalM4 = composeBoxMatrix(new THREE.Matrix4(), w / 2 - bayW * 0.5, h - 0.52, d / 2 + 0.027, 1, 1, 1);
        const hmiFinalM4 = new THREE.Matrix4().multiplyMatrices(propWorldM4, hmiLocalM4);
        const hu0 = hmiSlot * 0.5 + 1.5 / 640;
        const hu1 = (hmiSlot + 1) * 0.5 - 1.5 / 640;
        appendGeometryTransformed(sharedHmiBuilder, hmiPlane, hmiFinalM4, function (u, v) {
          return [hu0 + u * (hu1 - hu0), v];
        });
        hmiPlane.dispose();

        addPropPart("static_matte_box", assets.unitBoxGeom, assets.instMatteStdMat, w / 2 - bayW * 0.5 - 0.24, h - 0.94, d / 2 + 0.014, 0.11, 0.11, 0.02, 0xfacc15);
        addPropPart("static_cyl_z", assets.unitCylZGeom, assets.instMatteStdMat, w / 2 - bayW * 0.5 - 0.24, h - 0.94, d / 2 + 0.032, 0.03, 0.03, 0.03, 0xdc2626);

        sceneApp.vfdHmiUpdaters.push({
          unit: unitKey,
          slot: hmiSlot,
          tempCanvas: sharedHmiTempCanvas,
          atlasCanvas: sharedHmiCanvas,
          texture: sharedHmiTex,
          lastSig: ""
        });
      } else if (p.kind === "vfd_reactor_pair") {
        addPropPart("static_matte_box", assets.unitBoxGeom, assets.instMatteStdMat, 0, h / 2, 0, w, h, d, 0xdcdedb);
        const rCanvas = createReactorPairCanvas(p.label, p.sublabel);
        const rx = (reactorSlotIdx % 2) * 512;
        reactorSlotIdx += 1;
        paCtx.drawImage(rCanvas, rx, 512, 512, 512);
        addPropAtlasQuad(propWorldM4, 0, h / 2, d / 2 + 0.01, w - 0.02, h - 0.04, rx, 512, 512, 512);
      } else if (p.kind === "handcart_trolley_bay") {
        const pad = new THREE.Mesh(
          new THREE.PlaneGeometry(w + 0.25, d + 0.25),
          new THREE.MeshBasicMaterial({ map: hazardRW })
        );
        pad.rotation.x = -Math.PI / 2;
        pad.position.y = 0.008;
        g.add(pad);
        needsGroup = true;

        // 3台钢制 HVX 手车转运小车 (18 根钢件全合批)
        for (let i = -1; i <= 1; i++) {
          const tx = i * 0.56;
          const tz = -0.05;
          addPropPart("static_metal_box", assets.unitBoxGeom, assets.instMetalStdMat, tx, 0.62, tz, 0.46, 0.06, 0.72, 0x475569);
          addPropPart("static_metal_box", assets.unitBoxGeom, assets.instMetalStdMat, tx, 0.86, tz + 0.34, 0.46, 0.44, 0.05, 0x475569);
          [
            [-0.19, -0.3],
            [0.19, -0.3],
            [-0.19, 0.3],
            [0.19, 0.3]
          ].forEach(function (legPos) {
            addPropPart("static_metal_box", assets.unitBoxGeom, assets.instMetalStdMat, tx + legPos[0], 0.31, tz + legPos[1], 0.05, 0.62, 0.05, 0x475569);
          });
        }

        // 黄色双层绝缘踏台 + 橙色反光安全锥
        addPropPart("static_matte_box", assets.unitBoxGeom, assets.instMatteStdMat, -0.78, 0.18, 0.42, 0.42, 0.36, 0.34, 0xeab308);
        const cone = new THREE.Mesh(
          new THREE.ConeGeometry(0.14, 0.48, 8),
          new THREE.MeshLambertMaterial({ color: 0xf97316 })
        );
        cone.position.set(0.78, 0.24, 0.42);
        g.add(cone);
      } else if (p.kind === "dc_aux_bank") {
        addPropPart("static_matte_box", assets.unitBoxGeom, assets.instMatteStdMat, 0, h / 2, 0, w, h, d, 0xd4d8dc);
        const dcCanvas = createDcAuxBankCanvas();
        paCtx.drawImage(dcCanvas, 0, 0, 1024, 512);
        addPropAtlasQuad(propWorldM4, 0, h / 2, d / 2 + 0.01, w - 0.02, h - 0.02, 0, 0, 1024, 512);
      } else if (p.kind === "structural_column") {
        addPropPart("static_matte_box", assets.unitBoxGeom, assets.instMatteStdMat, 0, h / 2, 0, w, h, d, 0xedf0f3);
        [
          [-w / 2, -d / 2],
          [w / 2, -d / 2],
          [-w / 2, d / 2],
          [w / 2, d / 2]
        ].forEach(function (corner) {
          addPropPart("prop_col_guard", assets.unitBoxGeom, hazardGuardMat, corner[0], 0.68, corner[1], 0.08, 1.35, 0.08);
        });
      } else if (p.kind === "double_door_rodent") {
        addPropPart("static_matte_box", assets.unitBoxGeom, assets.instMatteStdMat, 0, h / 2, 0, w, h, d, 0x2f353d);
        addPropPart("static_basic_box", assets.unitBoxGeom, assets.instBasicWhiteMat, 0, h / 2, d / 2 + 0.012, 0.03, h - 0.004, 0.024, 0x111827);
        addPropPart("static_metal_box", assets.unitBoxGeom, assets.instMetalStdMat, 0, 0.225, d / 2 + 0.06, w + 0.06, 0.45, 0.06, 0xcbd5e1);
        addPropPart("prop_col_guard", assets.unitBoxGeom, hazardGuardMat, 0, 0.482, d / 2 + 0.06, w + 0.07, 0.06, 0.07);
      } else if (p.kind === "precision_ac") {
        addPropPart("static_matte_box", assets.unitBoxGeom, assets.instMatteStdMat, 0, 0.09, 0, w + 0.08, 0.18, d + 0.08, 0xeab308);
        addPropPart("static_metal_box", assets.unitBoxGeom, assets.instMetalStdMat, 0, 0.182 + (h - 0.182) / 2, 0, w, h - 0.182, d, 0xc5cdd6);
        addPropPart("static_matte_box", assets.unitBoxGeom, assets.instMatteStdMat, 0, h * 0.65, d / 2 + 0.012, w * 0.76, h * 0.42, 0.012, 0x334155);
      } else if (p.kind === "ppe_cabinet_pair") {
        addPropPart("static_matte_box", assets.unitBoxGeom, assets.instMatteStdMat, 0, h / 2, 0, w, h, d, 0x1d4ed8);
        const ppeCanvas = createPpeCabinetCanvas();
        paCtx.drawImage(ppeCanvas, 0, 1024, 512, 512);
        addPropAtlasQuad(propWorldM4, 0, h / 2, d / 2 + 0.01, w - 0.02, h - 0.02, 0, 1024, 512, 512);

        // 旁侧两台红色推车式干粉灭火器 (合批)
        [-w / 2 - 0.34, -w / 2 - 0.72].forEach(function (ex) {
          addPropPart("static_cyl_y", assets.unitCylYGeom, assets.instMatteStdMat, ex, 0.5, 0.05, 0.13, 0.76, 0.13, 0xdc2626);
          addPropPart("static_cyl_y", assets.unitCylYGeom, assets.instMatteStdMat, ex, 0.11, 0.05, 0.11, 0.32, 0.11, 0x1e293b, 0, 0, Math.PI / 2);
        });
      } else if (p.kind === "operator_desk") {
        addPropPart("static_matte_box", assets.unitBoxGeom, assets.instMatteStdMat, 0, h - 0.03, 0, w, 0.06, d, 0xd8dee6);
        [
          [-w / 2 + 0.08, -d / 2 + 0.08],
          [w / 2 - 0.08, -d / 2 + 0.08],
          [-w / 2 + 0.08, d / 2 - 0.08],
          [w / 2 - 0.08, d / 2 - 0.08]
        ].forEach(function (lp) {
          addPropPart("static_metal_box", assets.unitBoxGeom, assets.instMetalStdMat, lp[0], (h - 0.06) / 2, lp[1], 0.05, h - 0.06, 0.05, 0x475569);
        });
        addPropPart("static_matte_box", assets.unitBoxGeom, assets.instMatteStdMat, -0.24, h + 0.022, 0.05, 0.32, 0.04, 0.24, 0xc92a2a);
        addPropPart("static_matte_box", assets.unitBoxGeom, assets.instMatteStdMat, 0.12, 0.46, 0.52, 0.46, 0.06, 0.46, 0x1e242b);
        addPropPart("static_matte_box", assets.unitBoxGeom, assets.instMatteStdMat, 0.12, 0.72, 0.72, 0.44, 0.48, 0.05, 0x1e242b);
        addPropPart("static_cyl_y", assets.unitCylYGeom, assets.instMatteStdMat, 0.12, 0.22, 0.52, 0.045, 0.42, 0.045, 0x1e242b);
      } else if (p.kind === "sld_wallboard") {
        addPropPart("static_matte_box", assets.unitBoxGeom, assets.instMatteStdMat, 0, h / 2, 0, w, h, d, 0x334155);
        const sldCanvas = createSldWallboardCanvas();
        paCtx.drawImage(sldCanvas, 0, 1536, 1024, 384);
        addPropAtlasQuad(propWorldM4, 0, h / 2, d / 2 + 0.008, w, h, 0, 1536, 1024, 384);
        addPropPart("static_matte_box", assets.unitBoxGeom, assets.instMatteStdMat, w / 2 + 0.65, 0.12, 0.1, 0.72, 1.15, 0.22, 0xdc2626);
      } else {
        addPropPart("static_matte_box", assets.unitBoxGeom, assets.instMatteStdMat, 0, h / 2, 0, w, h, d, 0xd1d5db);
      }

      if (needsGroup) {
        scene.add(g);
      }
    });

    if (propAtlasBuilder.pos.length > 0) {
      const propAtlasTex = createCanvasTexture(propAtlasCanvas);
      const propAtlasMesh = new THREE.Mesh(
        finalizeMergedGeometry(propAtlasBuilder),
        new THREE.MeshLambertMaterial({ map: propAtlasTex })
      );
      scene.add(propAtlasMesh);
      sceneApp.atlasCount += 1;
    }

    if (sharedHmiBuilder.pos.length > 0) {
      sharedHmiTex.needsUpdate = true;
      const sharedHmiMesh = new THREE.Mesh(
        finalizeMergedGeometry(sharedHmiBuilder),
        new THREE.MeshBasicMaterial({ map: sharedHmiTex })
      );
      scene.add(sharedHmiMesh);
    }
  }

  // ==================== 28 面开关柜图集系统与 8 池合一动态实例管理 ====================

  function initCabinetAtlases() {
    const compactTex = isTouchOnlyMobileDevice() || window.innerWidth <= 900;
    const frontSize = compactTex ? 1024 : 2048;
    const midSize = compactTex ? 1024 : 2048;
    const assets = getSharedCabinetAssets();

    // 1. 4 张 cabFront 纹理图集 (每张 4x2 = 8 格，支持 32 面柜)
    const frontAtlases = [];
    for (let a = 0; a < 4; a++) {
      const canvas = makeCanvas(frontSize, frontSize);
      const tex = createCanvasTexture(canvas);
      const mat = new THREE.MeshLambertMaterial({ map: tex });
      frontAtlases.push({
        index: a,
        canvas: canvas,
        ctx: canvas.getContext("2d"),
        tex: tex,
        mat: mat,
        width: frontSize,
        height: frontSize,
        cols: 4,
        rows: 2,
        cellW: frontSize / 4,
        cellH: frontSize / 2,
        builder: createMergedGeomBuilder(),
        mesh: null,
        dirty: false
      });
    }

    // 2. 2 张 midDoor 纹理图集 (每张 4x4 = 16 格，闭门合批网格 + 开门零开销切换动态门)
    const midDoorAtlases = [];
    for (let a = 0; a < 2; a++) {
      const canvas = makeCanvas(midSize, midSize);
      const tex = createCanvasTexture(canvas);
      const mat = new THREE.MeshLambertMaterial({ map: tex });
      midDoorAtlases.push({
        index: a,
        canvas: canvas,
        ctx: canvas.getContext("2d"),
        tex: tex,
        mat: mat,
        width: midSize,
        height: midSize,
        cols: 4,
        rows: 4,
        cellW: midSize / 4,
        cellH: midSize / 4,
        builder: createMergedGeomBuilder(),
        mesh: null,
        posAttr: null,
        dirty: false
      });
    }

    // 3. 1 张 1024x1024 hvxFace 纹理图集 (4x8 = 32 格 x 256x128) + 1 个 112 顶点合批动态缓冲网格
    const hvxCanvas = makeCanvas(1024, 1024);
    const hvxTex = createCanvasTexture(hvxCanvas);
    const hvxMat = new THREE.MeshLambertMaterial({ map: hvxTex, vertexColors: true });
    const hvxAtlas = {
      canvas: hvxCanvas,
      ctx: hvxCanvas.getContext("2d"),
      tex: hvxTex,
      mat: hvxMat,
      width: 1024,
      height: 1024,
      cols: 4,
      rows: 8,
      cellW: 256,
      cellH: 128,
      pos: [],
      norm: [],
      uv: [],
      col: [],
      indices: [],
      mesh: null,
      posAttr: null,
      colAttr: null,
      dirty: false
    };

    // 4. 全站 84 只信号灯箱合批动态 UV 缓冲 (1 DC + 1 Texture)
    const semBatch = {
      mat: assets.semAtlasMat,
      slotUvs: assets.semSlotUvs,
      pos: [],
      norm: [],
      uv: [],
      indices: [],
      mesh: null,
      uvAttr: null
    };

    sceneApp.frontAtlases = frontAtlases;
    sceneApp.midDoorAtlases = midDoorAtlases;
    sceneApp.hvxAtlas = hvxAtlas;
    sceneApp.semBatch = semBatch;
    // 4 cabFront + 2 midDoor + 1 hvx + 1 sem + 1 propAtlas = 9 组图集
    sceneApp.atlasCount += 8;
  }

  function finalizeCabinetAtlases(scene) {
    // 1. 提交 4 个 cabFront 合批网格 (4 DC)
    for (let i = 0; i < sceneApp.frontAtlases.length; i++) {
      const fa = sceneApp.frontAtlases[i];
      if (fa.builder.pos.length === 0) continue;
      fa.mesh = new THREE.Mesh(finalizeMergedGeometry(fa.builder), fa.mat);
      scene.add(fa.mesh);
      fa.builder = null;
    }

    // 2. 提交 2 个 midDoor 闭门合批网格 (2 DC，开/关门原地折叠或还原 16 顶点)
    for (let i = 0; i < sceneApp.midDoorAtlases.length; i++) {
      const ma = sceneApp.midDoorAtlases[i];
      if (ma.builder.pos.length === 0) continue;
      const geom = finalizeMergedGeometry(ma.builder);
      ma.posAttr = geom.getAttribute("position");
      ma.posAttr.setUsage(THREE.DynamicDrawUsage);
      ma.mesh = new THREE.Mesh(geom, ma.mat);
      ma.mesh.frustumCulled = false;
      scene.add(ma.mesh);
      ma.builder = null;
    }

    // 3. 提交 1 个 hvxFace 112 顶点合批动态网格 (1 DC，支持手车移动、9.5m 裁剪与 mvLight 顶点提亮)
    const ha = sceneApp.hvxAtlas;
    if (ha && ha.pos.length > 0) {
      const geom = new THREE.BufferGeometry();
      ha.posAttr = new THREE.Float32BufferAttribute(ha.pos, 3);
      ha.posAttr.setUsage(THREE.DynamicDrawUsage);
      ha.colAttr = new THREE.Float32BufferAttribute(ha.col, 3);
      ha.colAttr.setUsage(THREE.DynamicDrawUsage);
      geom.setAttribute("position", ha.posAttr);
      geom.setAttribute("normal", new THREE.Float32BufferAttribute(ha.norm, 3));
      geom.setAttribute("uv", new THREE.Float32BufferAttribute(ha.uv, 2));
      geom.setAttribute("color", ha.colAttr);
      geom.setIndex(ha.indices);
      ha.mesh = new THREE.Mesh(geom, ha.mat);
      ha.mesh.frustumCulled = false;
      scene.add(ha.mesh);
      ha.pos = null;
      ha.norm = null;
      ha.uv = null;
      ha.col = null;
      ha.indices = null;
    }

    // 4. 提交 1 个全站信号灯箱动态 UV 网格 (1 DC)
    const sb = sceneApp.semBatch;
    if (sb && sb.pos.length > 0) {
      const geom = new THREE.BufferGeometry();
      geom.setAttribute("position", new THREE.Float32BufferAttribute(sb.pos, 3));
      geom.setAttribute("normal", new THREE.Float32BufferAttribute(sb.norm, 3));
      sb.uvAttr = new THREE.Float32BufferAttribute(sb.uv, 2);
      sb.uvAttr.setUsage(THREE.DynamicDrawUsage);
      geom.setAttribute("uv", sb.uvAttr);
      geom.setIndex(sb.indices);
      sb.mesh = new THREE.Mesh(geom, sb.mat);
      scene.add(sb.mesh);
      sb.pos = null;
      sb.norm = null;
      sb.uv = null;
      sb.indices = null;
    }
  }

  function flushDirtyAtlases() {
    for (let i = 0; i < sceneApp.frontAtlases.length; i++) {
      const fa = sceneApp.frontAtlases[i];
      if (fa && fa.dirty) {
        fa.tex.needsUpdate = true;
        fa.dirty = false;
      }
    }
    for (let i = 0; i < sceneApp.midDoorAtlases.length; i++) {
      const ma = sceneApp.midDoorAtlases[i];
      if (ma && ma.dirty) {
        ma.tex.needsUpdate = true;
        ma.dirty = false;
      }
    }
    const ha = sceneApp.hvxAtlas;
    if (ha && ha.dirty) {
      ha.tex.needsUpdate = true;
      ha.dirty = false;
    }
  }

  function setCabinetMidDoorDynamicMode(rec, isDynamic) {
    const want = Boolean(isDynamic);
    if (rec.midDoorDynamicActive === want) return;
    rec.midDoorDynamicActive = want;
    if (rec.dynMidDoorMesh) {
      rec.dynMidDoorMesh.visible = want;
    }
    const ma = rec.midDoorAtlas;
    if (ma && ma.posAttr && rec.midDoorClosedPos) {
      const arr = ma.posAttr.array;
      const base = rec.midDoorVertOffset * 3;
      if (want) {
        arr.fill(0, base, base + rec.midDoorClosedPos.length);
      } else {
        arr.set(rec.midDoorClosedPos, base);
      }
      ma.posAttr.needsUpdate = true;
    }
  }

  function updateCabinetHvxQuad(rec) {
    const ha = sceneApp.hvxAtlas;
    if (!ha || !ha.posAttr || !ha.colAttr || rec.hvxVertOffset === undefined) return;
    const pArr = ha.posAttr.array;
    const cArr = ha.colAttr.array;
    const base = rec.hvxVertOffset * 3;

    if (!rec.hvxVisible) {
      pArr.fill(0, base, base + 12);
      ha.posAttr.needsUpdate = true;
      return;
    }

    const sc = getScratch();
    const tz = rec.truckTestZ + (rec.truckWorkZ - rec.truckTestZ) * rec.currentTruckRatio;
    const hw = rec.hvxHalfW;
    const hh = 0.14;
    const cy = rec.hvxCenterY;
    const cz = tz + 0.2705;

    sc.v3.set(-hw, cy - hh, cz).applyMatrix4(rec.rootWorldM4);
    pArr[base] = sc.v3.x;
    pArr[base + 1] = sc.v3.y;
    pArr[base + 2] = sc.v3.z;

    sc.v3.set(hw, cy - hh, cz).applyMatrix4(rec.rootWorldM4);
    pArr[base + 3] = sc.v3.x;
    pArr[base + 4] = sc.v3.y;
    pArr[base + 5] = sc.v3.z;

    sc.v3.set(hw, cy + hh, cz).applyMatrix4(rec.rootWorldM4);
    pArr[base + 6] = sc.v3.x;
    pArr[base + 7] = sc.v3.y;
    pArr[base + 8] = sc.v3.z;

    sc.v3.set(-hw, cy + hh, cz).applyMatrix4(rec.rootWorldM4);
    pArr[base + 9] = sc.v3.x;
    pArr[base + 10] = sc.v3.y;
    pArr[base + 11] = sc.v3.z;
    ha.posAttr.needsUpdate = true;

    // 柜内照明开启时原地提亮该柜 4 个顶点暖白色 (免 emissiveMap 二次采样!)
    const cr = rec.mvLightOn ? 1.32 : 1.0;
    const cg = rec.mvLightOn ? 1.28 : 1.0;
    const cb = rec.mvLightOn ? 1.18 : 1.0;
    if (cArr[base] !== cr || cArr[base + 1] !== cg || cArr[base + 2] !== cb) {
      for (let v = 0; v < 4; v++) {
        cArr[base + v * 3] = cr;
        cArr[base + v * 3 + 1] = cg;
        cArr[base + v * 3 + 2] = cb;
      }
      ha.colAttr.needsUpdate = true;
    }
  }

  function setSemaphoreSlotUv(sRec, slotKey) {
    const sb = sceneApp.semBatch;
    if (!sRec || !sb) return;
    const uvs = sb.slotUvs[slotKey];
    if (!uvs) return;
    const arr = sb.uvAttr ? sb.uvAttr.array : sb.uv;
    if (!arr) return;
    const b = sRec.vertOffset * 2;
    arr[b] = uvs.u0;
    arr[b + 1] = uvs.v0;
    arr[b + 2] = uvs.u1;
    arr[b + 3] = uvs.v0;
    arr[b + 4] = uvs.u1;
    arr[b + 5] = uvs.v1;
    arr[b + 6] = uvs.u0;
    arr[b + 7] = uvs.v1;
    if (sb.uvAttr) {
      sb.uvAttr.needsUpdate = true;
    }
  }

  function updateRotaryKnobInstance(rec, k, angleRad) {
    if (!k || !sceneApp.dynInst) return;
    const sc = getScratch();
    const sinA = Math.sin(angleRad);
    const cosA = Math.cos(angleRad);

    composeBoxMatrix(sc.m4b, k.x, k.y, k.baseZ + k.gripZ, k.gripW, k.gripH, k.gripD, 0, 0, angleRad);
    sc.m4.multiplyMatrices(rec.rootWorldM4, sc.m4b);
    sceneApp.dynInst.setMatrix("dyn_box_matte", k.gripIdx, sc.m4);

    composeBoxMatrix(
      sc.m4b,
      k.x - sinA * k.ptrY,
      k.y + cosA * k.ptrY,
      k.baseZ + k.ptrZ,
      k.ptrW,
      k.ptrH,
      k.ptrD,
      0,
      0,
      angleRad
    );
    sc.m4.multiplyMatrices(rec.rootWorldM4, sc.m4b);
    sceneApp.dynInst.setMatrix("dyn_box_basic", k.ptrIdx, sc.m4);
  }

  function updateBrassBladeInstance(rec, lk, angleRad) {
    if (!lk || !sceneApp.dynInst) return;
    const sc = getScratch();
    const bx = lk.x - Math.sin(angleRad) * 0.016;
    const by = lk.y - 0.016 + Math.cos(angleRad) * 0.016;
    composeBoxMatrix(sc.m4b, bx, by, lk.z, 0.01, 0.038, 0.004, 0, 0, angleRad);
    sc.m4.multiplyMatrices(rec.rootWorldM4, sc.m4b);
    sceneApp.dynInst.setMatrix("dyn_box_metal", lk.bladeIdx, sc.m4);
  }

  function updateEarthLeverInstance(rec, angleRad) {
    const el = rec.dyn.earthLever;
    if (!el || !sceneApp.dynInst) return;
    const sc = getScratch();
    composeBoxMatrix(sc.m4b, el.x, el.y, el.z, 0.024, 0.13, 0.02, 0, 0, angleRad);
    sc.m4.multiplyMatrices(rec.rootWorldM4, sc.m4b);
    sceneApp.dynInst.setMatrix("dyn_box_metal", el.idx, sc.m4);
  }

  function updateDoorInstances(rec) {
    const dyn = sceneApp.dynInst;
    if (!dyn || !rec.dyn.door) return;
    const dp = rec.dyn.door;
    const sc = getScratch();

    // 计算中门门扇当前世界变换矩阵: rootWorldM4 * doorPivotLocalM4
    composeBoxMatrix(
      sc.m4b,
      dp.pivotX,
      dp.pivotY,
      dp.pivotZ,
      1,
      1,
      1,
      0,
      rec.currentDoorAngle,
      0
    );
    sc.m4c.multiplyMatrices(rec.rootWorldM4, sc.m4b);

    function setDoorPart(poolKey, idx, lx, ly, lz, sx, sy, sz, rz) {
      composeBoxMatrix(sc.m4b, lx, ly, lz, sx, sy, sz, 0, 0, rz || 0);
      sc.m4.multiplyMatrices(sc.m4c, sc.m4b);
      dyn.setMatrix(poolKey, idx, sc.m4);
    }

    // 1. 4 条凸起 EPDM 黑色橡胶观察窗压条 + 半透明防爆玻璃窗 (门体钢背板已挂在开门态 dynMidDoorMesh，闭门零开销!)
    const doorW = dp.doorW;
    const winY = dp.winY;
    const winH = dp.winH;
    const sideStileW = dp.sideStileW;
    const winW = dp.winW;

    const gt = 0.02;
    const gd = 0.014;
    setDoorPart("dyn_box_matte", dp.gasketIdx[0], doorW / 2, winY + winH + gt / 2 - 0.004, 0.024, winW + gt * 2, gt, gd);
    setDoorPart("dyn_box_matte", dp.gasketIdx[1], doorW / 2, winY - gt / 2 + 0.004, 0.024, winW + gt * 2, gt, gd);
    setDoorPart("dyn_box_matte", dp.gasketIdx[2], sideStileW - gt / 2 + 0.004, winY + winH / 2, 0.024, gt, winH, gd);
    setDoorPart("dyn_box_matte", dp.gasketIdx[3], doorW - sideStileW + gt / 2 - 0.004, winY + winH / 2, 0.024, gt, winH, gd);
    setDoorPart("dyn_door_glass", dp.glassIdx, doorW / 2, winY + winH / 2, 0.018, winW, winH, 1);

    // 3. 机械应急分闸柱塞 (合并至 dyn_cyl_z)
    if (dp.plungerCollarIdx !== null) {
      const press = rec.mechTripTimer > 0 ? Math.sin((rec.mechTripTimer / 0.28) * Math.PI) : 0;
      setDoorPart("dyn_cyl_z", dp.plungerCollarIdx, 0.665, 0.555, 0.026, 0.016, 0.016, 0.012);
      setDoorPart("dyn_cyl_z", dp.plungerBtnIdx, 0.665, 0.555, 0.036 - press * 0.008, 0.0115, 0.0115, 0.016);
    }

    // 4. 底部摇孔镀铬衬套 + 黑孔 + 铰链活门片 + 右下双 M6 螺柱 + 右缘镀铬门锁 + LOTO 挂锁
    const cx = dp.crankDoorX;
    setDoorPart("dyn_cyl_z", dp.crankSocketIdx, cx, 0.12, 0.025, 0.022, 0.022, 0.008);
    setDoorPart("dyn_cyl_z", dp.crankHoleIdx, cx, 0.12, 0.027, 0.014, 0.014, 0.01);

    const shAng = rec.currentShutterAngle || 0;
    const cosS = Math.cos(shAng);
    const sinS = Math.sin(shAng);
    const shOx = cx - 0.028;
    const shOy = 0.12;
    setDoorPart("dyn_box_matte", dp.shutterFlapIdx, shOx + 0.028 * cosS, shOy + 0.028 * sinS, 0.033, 0.058, 0.048, 0.008, shAng);
    setDoorPart("dyn_box_matte", dp.shutterTabIdx, shOx + 0.048 * cosS + 0.012 * sinS, shOy + 0.048 * sinS - 0.012 * cosS, 0.039, 0.016, 0.014, 0.014, shAng);

    setDoorPart("dyn_cyl_z", dp.studIdx[0], doorW - 0.092, 0.082, 0.028, 0.006, 0.006, 0.012);
    setDoorPart("dyn_cyl_z", dp.studIdx[1], doorW - 0.092, 0.115, 0.028, 0.006, 0.006, 0.012);
    setDoorPart("dyn_cyl_z", dp.camLockIdx, 0.826, 0.42, 0.026, 0.0145, 0.0145, 0.01);
    setDoorPart("dyn_box_matte", dp.camSlotIdx, 0.826, 0.42, 0.032, 0.005, 0.018, 0.004);

    if (dp.brassLockIdx !== null) {
      setDoorPart("dyn_cyl_z", dp.brassLockIdx, 0.656, 0.13, 0.03, 0.02, 0.02, 0.026);
    }

    if (dp.lotoRedIdx !== null && dp.lotoBlueIdx !== null) {
      if (rec.lotoPadlocked) {
        setDoorPart("dyn_box_matte", dp.lotoRedIdx, cx + 0.02, 0.12, 0.044, 0.052, 0.07, 0.028);
        setDoorPart("dyn_box_matte", dp.lotoBlueIdx, 0.826, 0.355, 0.042, 0.044, 0.062, 0.026);
      } else {
        dyn.setMatrix("dyn_box_matte", dp.lotoRedIdx, sc.zeroM4);
        dyn.setMatrix("dyn_box_matte", dp.lotoBlueIdx, sc.zeroM4);
      }
    }
  }

  function updateTruckInstances(rec) {
    const dyn = sceneApp.dynInst;
    if (!dyn || !rec.dyn.truck) return;
    const tp = rec.dyn.truck;
    const sc = getScratch();
    const tz = rec.truckTestZ + (rec.truckWorkZ - rec.truckTestZ) * rec.currentTruckRatio;

    composeBoxMatrix(sc.m4b, 0, tp.baseY, tz, 1, 1, 1);
    sc.m4c.multiplyMatrices(rec.rootWorldM4, sc.m4b);

    // 手车底盘 + 机构深钢背箱 (合并至 dyn_box_metal) + 三相极柱
    composeBoxMatrix(sc.m4b, 0, 0.05, 0, tp.chassisW, 0.1, 0.56);
    sc.m4.multiplyMatrices(sc.m4c, sc.m4b);
    dyn.setMatrix("dyn_box_metal", tp.chassisIdx, sc.m4);

    composeBoxMatrix(sc.m4b, 0, 0.232, 0.24, tp.mechW, 0.28, 0.06);
    sc.m4.multiplyMatrices(sc.m4c, sc.m4b);
    dyn.setMatrix("dyn_box_metal", tp.mechBackIdx, sc.m4);

    for (let p = -1; p <= 1; p++) {
      composeBoxMatrix(sc.m4b, p * 0.2, 0.34, -0.06, 1, 1, 1);
      sc.m4.multiplyMatrices(sc.m4c, sc.m4b);
      dyn.setMatrix("dyn_truck_poles", tp.poleIdx[p + 1], sc.m4);
    }

    updateCabinetHvxQuad(rec);
  }

  function updatePooledMvPointLight() {
    const pt = sceneApp.pooledMvPointLight;
    if (!pt) return;
    let bestRec = null;
    let bestDistSq = Infinity;
    const ids = Object.keys(sceneApp.cabinetRecords);
    for (let i = 0; i < ids.length; i++) {
      const rec = sceneApp.cabinetRecords[ids[i]];
      if (!rec || !rec.mvLightOn) continue;
      const dx = rec.placement.position.x - sceneApp.playerPos.x;
      const dz = rec.placement.position.z - sceneApp.playerPos.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestDistSq) {
        bestDistSq = d2;
        bestRec = rec;
      }
    }
    if (bestRec) {
      const sc = getScratch();
      sc.v3.set(0, 1.4, 0.26).applyMatrix4(bestRec.rootWorldM4);
      pt.position.copy(sc.v3);
      pt.intensity = 1.65;
      sceneApp.activeLightCount = 3;
    } else {
      pt.intensity = 0;
      sceneApp.activeLightCount = 2;
    }
  }

  function createInteractiveCabinet(placement, initialVis, batcher, dynInst, cabIndex) {
    const assets = getSharedCabinetAssets();
    const sc = getScratch();
    const layout = getCabinetFrontLayout(initialVis);
    const w = placement.dimensions.width;
    const h = placement.dimensions.height;
    const d = placement.dimensions.depth;
    const frontFaceZ = d / 2 + 0.008;

    const root = new THREE.Group();
    root.position.set(placement.position.x, 0, placement.position.z);
    root.rotation.y = placement.rotationY || 0;
    root.userData.cabId = placement.cabId;

    const rootWorldM4 = composeBoxMatrix(
      new THREE.Matrix4(),
      placement.position.x,
      0,
      placement.position.z,
      1,
      1,
      1,
      0,
      placement.rotationY || 0,
      0
    );

    function allocDynBox(poolKey, mat, hex) {
      const idx = dynInst.alloc(poolKey, assets.unitBoxGeom, mat, true);
      if (hex !== undefined) dynInst.setColorHex(poolKey, idx, hex);
      return idx;
    }

    function allocDynCylZ(hex) {
      const idx = dynInst.alloc("dyn_cyl_z", assets.unitCylZGeom, assets.dynCylZMat, true);
      if (hex !== undefined) dynInst.setColorHex("dyn_cyl_z", idx, hex);
      return idx;
    }

    function addCabStatic(bucket, geom, mat, lx, ly, lz, sx, sy, sz, colorHex, rx, ry, rz) {
      composeBoxMatrix(sc.m4b, lx, ly, lz, sx, sy, sz, rx || 0, ry || 0, rz || 0);
      sc.m4.multiplyMatrices(rootWorldM4, sc.m4b);
      batcher.add(bucket, geom, mat, sc.m4, colorHex);
    }

    const seamW = w - 0.014;
    const lowH = 0.72;
    const midH = 0.84;
    const topH = h - lowH - midH;

    // 1. 柜体单体整幅灰白后背钢板 + 前段三段钢壳 + 严格内缩中腔暗色内衬 (彻底消除柜背暗块、共面 Z-fighting 与接缝细线!)
    const rearPlateD = 0.05;
    const frontBodyD = d - rearPlateD;
    const frontBodyZ = rearPlateD / 2;
    // 单体整高整宽灰白后背钢板 (背面齐平 z = -d/2，全高 h 无任何横竖接缝与缝隙!)
    addCabStatic("static_matte_box", assets.unitBoxGeom, assets.instMatteStdMat, 0, h / 2, -d / 2 + rearPlateD / 2, seamW, h, rearPlateD, 0xd6dadf);
    // 前段下柜体与上柜体 (背面齐平 -d/2 + 0.05，与后背钢板零重叠、零共面)
    addCabStatic("static_matte_box", assets.unitBoxGeom, assets.instMatteStdMat, 0, lowH / 2, frontBodyZ, seamW, lowH, frontBodyD, 0xd6dadf);
    addCabStatic("static_matte_box", assets.unitBoxGeom, assets.instMatteStdMat, 0, lowH + midH + topH / 2, frontBodyZ, seamW, topH, frontBodyD, 0xd6dadf);
    const sideThick = 0.055;
    // 左右侧板 (背面同样齐平 -d/2 + 0.05，上下留 1mm 净距防远距斜视微闪)
    addCabStatic("static_matte_box", assets.unitBoxGeom, assets.instMatteStdMat, -seamW / 2 + sideThick / 2, lowH + midH / 2, frontBodyZ, sideThick, midH - 0.002, frontBodyD, 0xd6dadf);
    addCabStatic("static_matte_box", assets.unitBoxGeom, assets.instMatteStdMat, seamW / 2 - sideThick / 2, lowH + midH / 2, frontBodyZ, sideThick, midH - 0.002, frontBodyD, 0xd6dadf);
    // 内腔暗色后内衬 (严格内缩至整幅背板内侧 z: -d/2+0.075 .. -d/2+0.215，距背板/侧板/上下板均 >= 6mm，不遮挡母线发光条与手车工作位)
    addCabStatic("static_matte_box", assets.unitBoxGeom, assets.instMatteStdMat, 0, lowH + midH / 2, -d / 2 + 0.145, seamW - sideThick * 2 - 0.012, midH - 0.012, 0.14, 0x1f252e);
    // 内腔暗色底板 (底面抬高至 lowH + 0.008，严防与下段顶面 lowH 共面闪烁)
    addCabStatic("static_matte_box", assets.unitBoxGeom, assets.instMatteStdMat, 0, lowH + 0.022, 0.03, seamW - sideThick * 2 - 0.012, 0.028, d - 0.18, 0x1f252e);

    [0.24, 0.94, 1.42, 2.02].forEach(function (hy) {
      addCabStatic("static_cyl_y", assets.unitCylYGeom, assets.instMetalStdMat, -seamW / 2 + 0.004, hy, d / 2 + 0.008, 0.008, 0.072, 0.008, 0xc8cdd2);
    });

    // 腔内顶部暖白照明灯条 + 后部母线带电条 (合并至 dyn_box_basic)
    const mvLampBarIdx = allocDynBox("dyn_box_basic", assets.dynBoxBasicMat, 0x333c48);
    composeBoxMatrix(sc.m4b, 0, lowH + midH - 0.03, 0.22, seamW - 0.22, 0.025, 0.06);
    sc.m4.multiplyMatrices(rootWorldM4, sc.m4b);
    dynInst.setMatrix("dyn_box_basic", mvLampBarIdx, sc.m4);

    const busGlowBarIdx = allocDynBox("dyn_box_basic", assets.dynBoxBasicMat, 0x334155);
    composeBoxMatrix(sc.m4b, 0, lowH + midH - 0.07, -d / 2 + 0.25, seamW - 0.18, 0.045, 0.04);
    sc.m4.multiplyMatrices(rootWorldM4, sc.m4b);
    dynInst.setMatrix("dyn_box_basic", busGlowBarIdx, sc.m4);

    // 2. 内部 EvoPact HVX 手车 (28 柜合并为 1 个 112 顶点动态缓冲网格 + 1 张 1024x1024 图集!)
    const truckGroup = new THREE.Group();
    const truckWorkZ = 0.24;
    const truckTestZ = 0.44;
    const initRatio = initialVis.truckOffsetRatio || 0;
    const initTruckZ = truckTestZ + (truckWorkZ - truckTestZ) * initRatio;
    truckGroup.position.set(0, lowH + 0.04, initTruckZ);
    root.add(truckGroup);

    const hvxAtlas = sceneApp.hvxAtlas;
    const hvxCol = cabIndex % hvxAtlas.cols;
    const hvxRow = Math.floor(cabIndex / hvxAtlas.cols);
    const hvxSlotX = hvxCol * hvxAtlas.cellW;
    const hvxSlotY = hvxRow * hvxAtlas.cellH;
    const hvxPadU = 1.5 / hvxAtlas.width;
    const hvxPadV = 1.5 / hvxAtlas.height;
    const hvxU0 = hvxCol / hvxAtlas.cols + hvxPadU;
    const hvxU1 = (hvxCol + 1) / hvxAtlas.cols - hvxPadU;
    const hvxV0 = 1 - (hvxRow + 1) / hvxAtlas.rows + hvxPadV;
    const hvxV1 = 1 - hvxRow / hvxAtlas.rows - hvxPadV;

    const hvxVertOffset = hvxAtlas.pos.length / 3;
    const hvxHalfW = (seamW - 0.24) / 2;
    const hvxCenterY = lowH + 0.04 + 0.232;
    const hvxNormal = new THREE.Vector3(0, 0, 1).transformDirection(rootWorldM4).normalize();
    for (let vi = 0; vi < 4; vi++) {
      hvxAtlas.pos.push(0, 0, 0);
      hvxAtlas.norm.push(hvxNormal.x, hvxNormal.y, hvxNormal.z);
      hvxAtlas.col.push(1, 1, 1);
    }
    hvxAtlas.uv.push(hvxU0, hvxV0, hvxU1, hvxV0, hvxU1, hvxV1, hvxU0, hvxV1);
    hvxAtlas.indices.push(
      hvxVertOffset, hvxVertOffset + 1, hvxVertOffset + 2,
      hvxVertOffset, hvxVertOffset + 2, hvxVertOffset + 3
    );

    const dynTruck = {
      baseY: lowH + 0.04,
      chassisW: seamW - 0.18,
      mechW: seamW - 0.24,
      chassisIdx: allocDynBox("dyn_box_metal", assets.dynBoxMetalMat, 0x64748b),
      mechBackIdx: allocDynBox("dyn_box_metal", assets.dynBoxMetalMat, 0x4b5563),
      poleIdx: [
        dynInst.alloc("dyn_truck_poles", assets.poleGeom, assets.poleMat, false),
        dynInst.alloc("dyn_truck_poles", assets.poleGeom, assets.poleMat, false),
        dynInst.alloc("dyn_truck_poles", assets.poleGeom, assets.poleMat, false)
      ]
    };

    // 3. 前门 3D UV 浮雕几何体直接合批写入所属 2048x2048 图集 (28 DC / 28 Tex -> 4 DC / 4 Tex!)
    const frontAtlasIdx = Math.floor(cabIndex / 8);
    const frontSlotIdx = cabIndex % 8;
    const frontAtlas = sceneApp.frontAtlases[frontAtlasIdx];
    const frontCol = frontSlotIdx % frontAtlas.cols;
    const frontRow = Math.floor(frontSlotIdx / frontAtlas.cols);
    const frontSlotX = frontCol * frontAtlas.cellW;
    const frontSlotY = frontRow * frontAtlas.cellH;
    const frontPadU = 1.5 / frontAtlas.width;
    const frontPadV = 1.5 / frontAtlas.height;
    const frontU0 = frontCol / frontAtlas.cols + frontPadU;
    const frontU1 = (frontCol + 1) / frontAtlas.cols - frontPadU;
    const frontV0 = 1 - (frontRow + 1) / frontAtlas.rows + frontPadV;
    const frontV1 = 1 - frontRow / frontAtlas.rows - frontPadV;

    const cabFrontGeom = buildCabinetFrontReliefGeometry(seamW - 0.01, topH, lowH, midH, layout);
    const frontLocalM4 = composeBoxMatrix(new THREE.Matrix4(), 0, 0, frontFaceZ, 1, 1, 1);
    const frontWorldM4 = new THREE.Matrix4().multiplyMatrices(rootWorldM4, frontLocalM4);
    appendGeometryTransformed(frontAtlas.builder, cabFrontGeom, frontWorldM4, function (u, v) {
      return [frontU0 + u * (frontU1 - frontU0), frontV0 + v * (frontV1 - frontV0)];
    });
    cabFrontGeom.dispose();

    // LV 右上黑色 T 型翼片门锁把手 (+36mm 凸起，合批)
    const hp = layout.handlePos;
    addCabStatic("static_matte_box", assets.unitBoxGeom, assets.instMatteStdMat, hp.x, hp.y, frontFaceZ + 0.007, 0.032, 0.095, 0.014, 0x32363b);
    addCabStatic("static_matte_box", assets.unitBoxGeom, assets.instMatteStdMat, hp.x, hp.y + 0.012, frontFaceZ + 0.022, 0.016, 0.022, 0.024, 0x32363b);
    addCabStatic("static_matte_box", assets.unitBoxGeom, assets.instMatteStdMat, hp.x, hp.y - 0.01, frontFaceZ + 0.033, 0.022, 0.072, 0.012, 0x1e2227);

    // 柜顶眉板正中小号工业红罩独立报警灯 (底座静态合批，红罩共享 1 个动态 InstancedMesh = 1 DC，零灯光!)
    const crownZ = d / 2 - 0.09;
    addCabStatic("static_cyl_y", assets.unitCylYGeom, assets.instMatteStdMat, 0, h + 0.014, crownZ, 0.044, 0.028, 0.044, 0x1e242b);
    addCabStatic("static_cyl_y", assets.unitCylYGeom, assets.instMetalStdMat, 0, h + 0.096, crownZ, 0.038, 0.012, 0.038, 0x94a3b8);
    const alarmDomeIdx = dynInst.alloc("dyn_cab_alarm_dome", assets.unitCylYGeom, assets.lampInstMat, true);
    composeBoxMatrix(sc.m4b, 0, h + 0.058, crownZ, 0.036, 0.068, 0.036);
    sc.m4.multiplyMatrices(rootWorldM4, sc.m4b);
    dynInst.setMatrix("dyn_cab_alarm_dome", alarmDomeIdx, sc.m4);
    dynInst.setColorHex("dyn_cab_alarm_dome", alarmDomeIdx, 0x4d1515);

    // 3A-3E. 凸起 3D 仪器外壳侧面实体 (保证斜视 +28mm / +13mm / +11mm / +10mm 立体凸起厚度，全部合批!)
    if (layout.relay) {
      const rl = layout.relay;
      addCabStatic("static_matte_box", assets.unitBoxGeom, assets.instMatteStdMat, rl.x, rl.y, frontFaceZ + rl.d / 2, rl.w, rl.h, rl.d, 0x2d3238);
      addCabStatic("static_basic_box", assets.unitBoxGeom, assets.instBasicWhiteMat, rl.x - 0.006, rl.y + rl.h * 0.395, frontFaceZ + rl.d + 0.002, 0.007, 0.007, 0.004, 0x22c55e);
    }
    if (layout.meter) {
      const mt = layout.meter;
      addCabStatic("static_matte_box", assets.unitBoxGeom, assets.instMatteStdMat, mt.x, mt.y, frontFaceZ + mt.d / 2, mt.w, mt.h, mt.d, 0x3a3f45);
    }
    layout.analogMeters.forEach(function (am) {
      addCabStatic("static_matte_box", assets.unitBoxGeom, assets.instMatteStdMat, am.x, am.y, frontFaceZ + am.d / 2, am.w, am.h, am.d, 0x1e2227);
    });
    if (layout.cd40) {
      const cd = layout.cd40;
      addCabStatic("static_matte_box", assets.unitBoxGeom, assets.instMatteStdMat, cd.x, cd.y, frontFaceZ + cd.d / 2, cd.w, cd.h, cd.d, 0xbec2c6);
    }
    layout.cvdUnits.forEach(function (cu) {
      addCabStatic("static_matte_box", assets.unitBoxGeom, assets.instMatteStdMat, cu.x, cu.y, frontFaceZ + 0.0055, cu.w, cu.h, 0.011, 0x22262b);
    });

    // 3B. 3 只凸起半球形指示灯 (金属灯圈静态合批 + 发光穹顶动态染色合批)
    const lampIndices = {};
    layout.lamps.forEach(function (lp) {
      addCabStatic("static_cyl_z", assets.unitCylZGeom, assets.instMetalStdMat, lp.x, lp.y, frontFaceZ + 0.004, 0.016, 0.016, 0.008, 0xc8cdd2);
      const domeIdx = dynInst.alloc("dyn_lamp_dome", assets.lampDomeGeom, assets.lampInstMat, true);
      composeBoxMatrix(sc.m4b, lp.x, lp.y, frontFaceZ + 0.006, 1, 1, 1);
      sc.m4.multiplyMatrices(rootWorldM4, sc.m4b);
      dynInst.setMatrix("dyn_lamp_dome", domeIdx, sc.m4);
      lampIndices[lp.key] = domeIdx;
    });

    // 3F. 凸起带钥匙 OPEN/0/CLOSE 手枪开关 + 各类旋钮 (静态底座合批，可旋转拨柄入 dynInst)
    let dynPistol = null;
    if (layout.pistol) {
      addCabStatic("static_cyl_z", assets.unitCylZGeom, assets.instMatteStdMat, layout.pistol.x, layout.pistol.y, frontFaceZ + 0.006, 0.015, 0.015, 0.012, 0x1e2227);
      addCabStatic("static_cyl_z", assets.unitCylZGeom, assets.instMetalStdMat, layout.pistol.x, layout.pistol.y - 0.028, frontFaceZ + 0.008, 0.0145, 0.0145, 0.01, 0x47505a);
      dynPistol = {
        x: layout.pistol.x,
        y: layout.pistol.y,
        baseZ: frontFaceZ + 0.014,
        gripZ: 0.011,
        gripW: 0.015,
        gripH: 0.046,
        gripD: 0.022,
        ptrY: 0.012,
        ptrZ: 0.023,
        ptrW: 0.005,
        ptrH: 0.018,
        ptrD: 0.004,
        gripIdx: allocDynBox("dyn_box_matte", assets.dynBoxMatteMat, 0x1e2227),
        ptrIdx: allocDynBox("dyn_box_basic", assets.dynBoxBasicMat, 0xf8fafc)
      };
    }

    function addStaticKnob(pos, angleRad) {
      const sinA = Math.sin(angleRad);
      const cosA = Math.cos(angleRad);
      addCabStatic("static_cyl_z", assets.unitCylZGeom, assets.instMatteStdMat, pos.x, pos.y, frontFaceZ + 0.006, 0.015, 0.015, 0.012, 0x1e2227);
      addCabStatic("static_matte_box", assets.unitBoxGeom, assets.instMatteStdMat, pos.x, pos.y, frontFaceZ + 0.02, 0.01, 0.032, 0.014, 0x1e2227, 0, 0, angleRad);
      addCabStatic("static_basic_box", assets.unitBoxGeom, assets.instBasicWhiteMat, pos.x - sinA * 0.006, pos.y + cosA * 0.006, frontFaceZ + 0.028, 0.004, 0.016, 0.003, 0xf8fafc, 0, 0, angleRad);
    }

    function allocDynKnob(pos) {
      addCabStatic("static_cyl_z", assets.unitCylZGeom, assets.instMatteStdMat, pos.x, pos.y, frontFaceZ + 0.006, 0.015, 0.015, 0.012, 0x1e2227);
      return {
        x: pos.x,
        y: pos.y,
        baseZ: frontFaceZ + 0.013,
        gripZ: 0.007,
        gripW: 0.01,
        gripH: 0.032,
        gripD: 0.014,
        ptrY: 0.006,
        ptrZ: 0.015,
        ptrW: 0.004,
        ptrH: 0.016,
        ptrD: 0.003,
        gripIdx: allocDynBox("dyn_box_matte", assets.dynBoxMatteMat, 0x1e2227),
        ptrIdx: allocDynBox("dyn_box_basic", assets.dynBoxBasicMat, 0xf8fafc)
      };
    }

    if (layout.localRemote) addStaticKnob(layout.localRemote, 0.55);
    const dynVsiDol = layout.vsiDol ? allocDynKnob(layout.vsiDol) : null;
    if (layout.aptKnob) addStaticKnob(layout.aptKnob, 0.35);
    const dynMvLight = layout.mvLight ? allocDynKnob(layout.mvLight) : null;

    if (layout.cbCloseBtn) {
      addCabStatic("static_cyl_z", assets.unitCylZGeom, assets.instMetalStdMat, layout.cbCloseBtn.x, layout.cbCloseBtn.y, frontFaceZ + 0.006, 0.016, 0.016, 0.012, 0xc8cdd2);
      addCabStatic("static_cyl_z", assets.unitCylZGeom, assets.instMatteStdMat, layout.cbCloseBtn.x, layout.cbCloseBtn.y, frontFaceZ + 0.014, 0.0115, 0.0115, 0.016, 0xdc2626);
    }

    // 3G. 凸起黄铜铰链试验连接片压板 (底座与铜柱合批，活动铜片入 dyn_box_metal)
    const testLinkEntries = {};
    layout.testLinks.forEach(function (lk) {
      addCabStatic("static_matte_box", assets.unitBoxGeom, assets.instMatteStdMat, lk.x, lk.y, frontFaceZ + 0.0045, 0.032, 0.056, 0.009, 0x9e9a7a);
      addCabStatic("static_cyl_z", assets.unitCylZGeom, assets.instMetalStdMat, lk.x, lk.y + 0.016, frontFaceZ + 0.013, 0.0042, 0.0042, 0.016, 0xc9af66);
      addCabStatic("static_cyl_z", assets.unitCylZGeom, assets.instMetalStdMat, lk.x, lk.y - 0.016, frontFaceZ + 0.013, 0.0042, 0.0042, 0.016, 0xc9af66);

      const initAng = lk.closed ? 0 : -0.88;
      testLinkEntries[lk.id] = {
        x: lk.x,
        y: lk.y,
        z: frontFaceZ + 0.017,
        bladeIdx: allocDynBox("dyn_box_metal", assets.dynBoxMetalMat, 0xd4b66a),
        currentAngle: initAng,
        targetAngle: initAng
      };
    });

    // 3H. 凸起发光模拟信号灯箱 (黑外壳静态合批，发光面合批至全站唯一 semBatch 动态 UV 网格 = 1 DC / 1 Tex!)
    function allocSemaphore(x, y, isRound, redKey, greenKey) {
      if (isRound) {
        addCabStatic("static_cyl_z", assets.unitCylZGeom, assets.instMatteStdMat, x, y, frontFaceZ + 0.006, 0.0195, 0.0195, 0.012, 0x1e2227);
      } else {
        addCabStatic("static_matte_box", assets.unitBoxGeom, assets.instMatteStdMat, x, y, frontFaceZ + 0.0065, 0.044, 0.044, 0.013, 0x1e2227);
      }
      const sb = sceneApp.semBatch;
      const half = isRound ? 0.017 : 0.02;
      const z = frontFaceZ + 0.0136;
      const vertOffset = sb.pos.length / 3;
      const semN = new THREE.Vector3(0, 0, 1).transformDirection(rootWorldM4).normalize();
      const corners = [
        [x - half, y - half, z],
        [x + half, y - half, z],
        [x + half, y + half, z],
        [x - half, y + half, z]
      ];
      for (let ci = 0; ci < 4; ci++) {
        sc.v3.set(corners[ci][0], corners[ci][1], corners[ci][2]).applyMatrix4(rootWorldM4);
        sb.pos.push(sc.v3.x, sc.v3.y, sc.v3.z);
        sb.norm.push(semN.x, semN.y, semN.z);
      }
      const initUv = sb.slotUvs[greenKey];
      sb.uv.push(initUv.u0, initUv.v0, initUv.u1, initUv.v0, initUv.u1, initUv.v1, initUv.u0, initUv.v1);
      sb.indices.push(vertOffset, vertOffset + 1, vertOffset + 2, vertOffset, vertOffset + 2, vertOffset + 3);
      return {
        vertOffset: vertOffset,
        redKey: redKey,
        greenKey: greenKey,
        lastState: ""
      };
    }

    const dynSem = {
      truck: allocSemaphore(layout.semaphores.x, layout.semaphores.truckY, false, "truck_red", "truck_green"),
      breaker: layout.semaphores.breakerY
        ? allocSemaphore(layout.semaphores.x, layout.semaphores.breakerY, false, "breaker_red_vertical", "breaker_green_horizontal")
        : null,
      earth: layout.semaphores.earthY
        ? allocSemaphore(layout.semaphores.x, layout.semaphores.earthY, true, "earth_red_vertical", "earth_green_horizontal")
        : null
    };

    // 4. 中部 PIX 高压室前柜门 (常态 28 门合批在 2 个闭门图集网格中 = 2 DC；开门/动画期间切换至 doorPivot 动态门!)
    const doorPivot = new THREE.Group();
    doorPivot.position.set(-seamW / 2, lowH, d / 2 + 0.004);

    const doorW = seamW;
    const winH = 0.26;
    const winY = 0.24;
    const topDoorH = midH - (winY + winH);
    const botDoorH = winY;
    const sideStileW = 0.145;
    const winW = doorW - sideStileW * 2;
    const crankDoorX = initialVis.hasTwoOfOneLock ? 0.381 : 0.443;

    const midAtlasIdx = Math.floor(cabIndex / 16);
    const midSlotIdx = cabIndex % 16;
    const midDoorAtlas = sceneApp.midDoorAtlases[midAtlasIdx];
    const midCol = midSlotIdx % midDoorAtlas.cols;
    const midRow = Math.floor(midSlotIdx / midDoorAtlas.cols);
    const midSlotX = midCol * midDoorAtlas.cellW;
    const midSlotY = midRow * midDoorAtlas.cellH;
    const midPadU = 1.5 / midDoorAtlas.width;
    const midPadV = 1.5 / midDoorAtlas.height;
    const midU0 = midCol / midDoorAtlas.cols + midPadU;
    const midU1 = (midCol + 1) / midDoorAtlas.cols - midPadU;
    const midV0 = 1 - (midRow + 1) / midDoorAtlas.rows + midPadV;
    const midV1 = 1 - midRow / midDoorAtlas.rows - midPadV;

    // 4A. 写入闭门合批缓冲并保存 16 顶点闭门世界坐标拷贝 (O(1) 折叠/还原!)
    const scaleXDoor = Math.abs(doorW - 0.886) > 0.001 ? doorW / 0.886 : 1;
    const closedDoorLocalM4 = composeBoxMatrix(new THREE.Matrix4(), -seamW / 2, lowH, d / 2 + 0.004, scaleXDoor, 1, 1);
    const closedDoorWorldM4 = new THREE.Matrix4().multiplyMatrices(rootWorldM4, closedDoorLocalM4);
    const midDoorVertOffset = appendGeometryTransformed(
      midDoorAtlas.builder,
      assets.midDoorCutoutGeom,
      closedDoorWorldM4,
      function (u, v) {
        return [midU0 + u * (midU1 - midU0), midV0 + v * (midV1 - midV0)];
      }
    );
    const midDoorClosedPos = new Float32Array(
      midDoorAtlas.builder.pos.slice(midDoorVertOffset * 3, midDoorVertOffset * 3 + 48)
    );

    // 4B. 创建挂在 doorPivot 上的动态门网格 (共享同一图集材质与同格 UV，关门态默认 visible = false 零 DC!)
    const dynDoorGeom = assets.midDoorCutoutGeom.clone();
    const dUv = dynDoorGeom.getAttribute("uv");
    for (let ui = 0; ui < dUv.count; ui++) {
      dUv.setXY(ui, midU0 + dUv.getX(ui) * (midU1 - midU0), midV0 + dUv.getY(ui) * (midV1 - midV0));
    }
    dUv.needsUpdate = true;
    const dynMidDoorMesh = new THREE.Mesh(dynDoorGeom, midDoorAtlas.mat);
    if (scaleXDoor !== 1) {
      dynMidDoorMesh.scale.x = scaleXDoor;
    }
    const doorBackMesh = new THREE.Mesh(assets.midDoorBackGeom, assets.darkInteriorMat);
    dynMidDoorMesh.add(doorBackMesh);
    dynMidDoorMesh.visible = false;
    doorPivot.add(dynMidDoorMesh);

    const hasLotoSlot = initialVis.lotoPadlocked || placement.cabId === "G20" || placement.cabId === "BH06";
    const dynDoor = {
      pivotX: -seamW / 2,
      pivotY: lowH,
      pivotZ: d / 2 + 0.004,
      doorW: doorW,
      winY: winY,
      winH: winH,
      topDoorH: topDoorH,
      botDoorH: botDoorH,
      sideStileW: sideStileW,
      winW: winW,
      crankDoorX: crankDoorX,
      gasketIdx: [
        allocDynBox("dyn_box_matte", assets.dynBoxMatteMat, 0x1b1e21),
        allocDynBox("dyn_box_matte", assets.dynBoxMatteMat, 0x1b1e21),
        allocDynBox("dyn_box_matte", assets.dynBoxMatteMat, 0x1b1e21),
        allocDynBox("dyn_box_matte", assets.dynBoxMatteMat, 0x1b1e21)
      ],
      glassIdx: dynInst.alloc("dyn_door_glass", assets.unitPlaneGeom, assets.glassMat, false),
      plungerCollarIdx: initialVis.hasBreaker ? allocDynCylZ(0xd2d7dc) : null,
      plungerBtnIdx: initialVis.hasBreaker ? allocDynCylZ(0xd2d7dc) : null,
      crankSocketIdx: allocDynCylZ(0xd2d7dc),
      crankHoleIdx: allocDynCylZ(0x1e2227),
      shutterFlapIdx: allocDynBox("dyn_box_matte", assets.dynBoxMatteMat, 0x1e2227),
      shutterTabIdx: allocDynBox("dyn_box_matte", assets.dynBoxMatteMat, 0x1e2227),
      studIdx: [allocDynCylZ(0xd2d7dc), allocDynCylZ(0xd2d7dc)],
      camLockIdx: allocDynCylZ(0xd2d7dc),
      camSlotIdx: allocDynBox("dyn_box_matte", assets.dynBoxMatteMat, 0x1e2227),
      brassLockIdx: initialVis.hasTwoOfOneLock ? allocDynCylZ(0xd4b66a) : null,
      lotoRedIdx: hasLotoSlot ? allocDynBox("dyn_box_matte", assets.dynBoxMatteMat, 0xdc2626) : null,
      lotoBlueIdx: hasLotoSlot ? allocDynBox("dyn_box_matte", assets.dynBoxMatteMat, 0x1d4ed8) : null
    };

    // 4D. G04 / G12 专属 3D 金色 2选1 钥匙 (单几何体 1 DC，同一时刻仅 1 把可见)
    let keyMeshGroup = null;
    if (initialVis.hasTwoOfOneLock) {
      keyMeshGroup = new THREE.Mesh(assets.mergedKeyGeom, assets.goldKeyMat);
      keyMeshGroup.position.set(0.656, 0.13, 0.048);
      doorPivot.add(keyMeshGroup);
    }

    root.add(doorPivot);

    // 5. 下部 ESW-1208 接地刀轴座(静态合批)与拨杆(合并至 dyn_box_metal 动态染色)
    let dynEarthLever = null;
    if (initialVis.hasEarth) {
      addCabStatic("static_cyl_z", assets.unitCylZGeom, assets.instMetalStdMat, 0.2658, 0.252, frontFaceZ + 0.007, 0.023, 0.023, 0.014, 0x47505a);
      dynEarthLever = {
        x: 0.2658,
        y: 0.252,
        z: frontFaceZ + 0.018,
        idx: allocDynBox("dyn_box_metal", assets.dynBoxMetalMat, 0x1e242b)
      };
    }

    let groundWireGroup = null;
    if (initialVis.hasGroundWire) {
      groundWireGroup = new THREE.Group();
      const clampMesh = new THREE.Mesh(
        new THREE.BoxGeometry(0.16, 0.11, 0.044),
        new THREE.MeshLambertMaterial({ color: 0xeab308, emissive: 0x3f2600 })
      );
      clampMesh.position.set(0.2215, 0.2448, frontFaceZ + 0.026);
      groundWireGroup.add(clampMesh);
      const cableMesh = new THREE.Mesh(
        new THREE.CylinderGeometry(0.011, 0.011, 0.3, 8),
        new THREE.MeshLambertMaterial({ color: 0xd97706 })
      );
      cableMesh.position.set(0.2215, 0.1, frontFaceZ + 0.026);
      groundWireGroup.add(cableMesh);
      groundWireGroup.visible = Boolean(initialVis.groundWire);
      root.add(groundWireGroup);
    }

    // 6. 离屏射线碰撞代理层 (不加入 scene，0 Draw Call，支持按距离剔除与动态门/手车同步!)
    const proxyCabRoot = new THREE.Group();
    proxyCabRoot.position.set(placement.position.x, 0, placement.position.z);
    proxyCabRoot.rotation.y = placement.rotationY || 0;

    const proxyDoorPivot = new THREE.Group();
    proxyDoorPivot.position.set(-seamW / 2, lowH, d / 2 + 0.004);
    proxyCabRoot.add(proxyDoorPivot);

    const proxyTruckGroup = new THREE.Group();
    proxyTruckGroup.position.set(0, lowH + 0.04, initTruckZ);
    proxyCabRoot.add(proxyTruckGroup);

    const hitProxy = new THREE.Mesh(assets.unitBoxGeom);
    hitProxy.position.set(0, h / 2, 0);
    hitProxy.scale.set(w, h, d + 0.04);
    hitProxy.userData.cabId = placement.cabId;
    proxyCabRoot.add(hitProxy);
    sceneApp.cabinetHitProxies[placement.cabId] = hitProxy;
    sceneApp.interactableMeshes.push(hitProxy);

    const cabHotspotsList = [];
    sceneApp.cabinetHotspotProxies[placement.cabId] = cabHotspotsList;

    // 7. 绑定全部 ALRoomLogic 物理操作热点 (仅放入离屏 proxyRoot，共享 unitBoxGeom，0 Draw Call!)
    const RL = window.ALRoomLogic;
    const initSnap =
      sceneApp.snapshot || (window.ALAppBridge ? window.ALAppBridge.getSnapshot() : null);
    if (RL && typeof RL.getCabinetHotspots === "function" && initSnap) {
      const hotspots = RL.getCabinetHotspots(placement.cabId, initSnap.state, initSnap.derived);
      hotspots.forEach(function (hs) {
        const key = placement.cabId + ":" + hs.partId;
        const mesh = new THREE.Mesh(assets.unitBoxGeom);
        const pos =
          hs.attachTo === "doorPivot" && hs.doorLocalPos ? hs.doorLocalPos : hs.localPos;
        mesh.position.set(pos.x, pos.y, pos.z);
        mesh.scale.set(hs.size.width, hs.size.height, hs.size.depth);
        mesh.userData = {
          cabId: placement.cabId,
          partId: hs.partId,
          hotspotKey: key
        };

        if (hs.attachTo === "doorPivot") {
          proxyDoorPivot.add(mesh);
        } else {
          proxyCabRoot.add(mesh);
        }
        cabHotspotsList.push(mesh);
        sceneApp.hotspotMeshes.push(mesh);

        const recEntry = {
          cabId: placement.cabId,
          partId: hs.partId,
          meshes: [mesh]
        };

        if (hs.partId === "truck") {
          const innerMesh = new THREE.Mesh(assets.unitBoxGeom);
          innerMesh.position.set(0, 0.32, 0.28);
          innerMesh.scale.set(seamW - 0.24, 0.44, 0.1);
          innerMesh.userData = {
            cabId: placement.cabId,
            partId: "truck",
            hotspotKey: key
          };
          proxyTruckGroup.add(innerMesh);
          cabHotspotsList.push(innerMesh);
          sceneApp.hotspotMeshes.push(innerMesh);
          recEntry.meshes.push(innerMesh);
        }

        sceneApp.hotspotRecords[key] = recEntry;
      });
    }

    // 7B. 每面柜预置离屏 alarmReset 物理复归按钮代理 (仅当该柜 alarmActive === true 时参与射线检测与高亮!)
    const alarmResetKey = placement.cabId + ":alarmReset";
    const alarmResetProxy = new THREE.Mesh(assets.unitBoxGeom);
    if (layout.relay) {
      alarmResetProxy.position.set(
        layout.relay.x + layout.relay.w * 0.04,
        layout.relay.y - layout.relay.h * 0.02,
        frontFaceZ + layout.relay.d + 0.014
      );
    } else {
      alarmResetProxy.position.set(0.195, 1.84, frontFaceZ + 0.024);
    }
    alarmResetProxy.scale.set(0.07, 0.07, 0.06);
    alarmResetProxy.userData = {
      cabId: placement.cabId,
      partId: "alarmReset",
      hotspotKey: alarmResetKey
    };
    proxyCabRoot.add(alarmResetProxy);
    sceneApp.hotspotRecords[alarmResetKey] = {
      cabId: placement.cabId,
      partId: "alarmReset",
      meshes: [alarmResetProxy]
    };

    sceneApp.proxyRoot.add(proxyCabRoot);
    sceneApp.scene.add(root);

    const initPistolAngle =
      initialVis.knobs && typeof initialVis.knobs.pistolAngleRad === "number"
        ? -initialVis.knobs.pistolAngleRad
        : 0;
    const initMvAngle = initialVis.mvLightOn ? -0.68 : 0.68;
    const initVsiAngle =
      initialVis.knobs && initialVis.knobs.vsiDolMode === "VSI" ? 0.55 : -0.55;

    const rec = {
      cabId: placement.cabId,
      placement: placement,
      layout: layout,
      root: root,
      rootWorldM4: rootWorldM4,
      proxyCabRoot: proxyCabRoot,
      proxyDoorPivot: proxyDoorPivot,
      proxyTruckGroup: proxyTruckGroup,
      alarmResetProxy: alarmResetProxy,
      frontAtlas: frontAtlas,
      frontSlotX: frontSlotX,
      frontSlotY: frontSlotY,
      midDoorAtlas: midDoorAtlas,
      midDoorSlotX: midSlotX,
      midDoorSlotY: midSlotY,
      midDoorVertOffset: midDoorVertOffset,
      midDoorClosedPos: midDoorClosedPos,
      dynMidDoorMesh: dynMidDoorMesh,
      midDoorDynamicActive: false,
      hvxSlotX: hvxSlotX,
      hvxSlotY: hvxSlotY,
      hvxVertOffset: hvxVertOffset,
      hvxHalfW: hvxHalfW,
      hvxCenterY: hvxCenterY,
      hvxVisible: true,
      doorPivot: doorPivot,
      truckGroup: truckGroup,
      truckWorkZ: truckWorkZ,
      truckTestZ: truckTestZ,
      keyMeshGroup: keyMeshGroup,
      lotoPadlocked: Boolean(initialVis.lotoPadlocked),
      groundWireGroup: groundWireGroup,
      mvLightOn: Boolean(initialVis.mvLightOn),
      alarmActive: Boolean(initialVis.alarmActive),
      alarmMessage: initialVis.alarmMessage || "",
      alarmPointId: initialVis.alarmPointId || placement.cabId,
      mechTripTimer: 0,
      currentShutterAngle: 0,
      dyn: {
        mvLampBarIdx: mvLampBarIdx,
        busGlowBarIdx: busGlowBarIdx,
        alarmDomeIdx: alarmDomeIdx,
        lamps: lampIndices,
        semaphores: dynSem,
        pistol: dynPistol,
        vsiDol: dynVsiDol,
        mvLight: dynMvLight,
        testLinks: testLinkEntries,
        testLinkList: Object.keys(testLinkEntries).map(function (k) { return testLinkEntries[k]; }),
        earthLever: dynEarthLever,
        door: dynDoor,
        truck: dynTruck
      },
      targetDoorAngle: initialVis.doorOpen ? -initialVis.doorAngleRad : 0,
      currentDoorAngle: initialVis.doorOpen ? -initialVis.doorAngleRad : 0,
      targetTruckRatio: initialVis.truckOffsetRatio || 0,
      currentTruckRatio: initialVis.truckOffsetRatio || 0,
      targetPistolAngle: initPistolAngle,
      currentPistolAngle: initPistolAngle,
      targetMvAngle: initMvAngle,
      currentMvAngle: initMvAngle,
      vsiDolAngle: initVsiAngle,
      targetEarthAngle: initialVis.earth === "closed" ? Math.PI / 2 : 0,
      currentEarthAngle: initialVis.earth === "closed" ? Math.PI / 2 : 0,
      lastSignature: ""
    };

    applyCabinetVisual(rec, initialVis, true);
    return rec;
  }

  function makeVisualSignature(vis) {
    const linksSig = Array.isArray(vis.testLinks)
      ? vis.testLinks.map(function (l) { return l.id + ":" + (l.closed ? 1 : 0); }).join(",")
      : "";
    const env = vis.envSensor || {};
    const tel = vis.telemetry || {};
    return [
      vis.busLive ? 1 : 0,
      vis.feederLive ? 1 : 0,
      vis.cvdLive ? 1 : 0,
      vis.breaker || "-",
      vis.truck || "-",
      vis.earth || "-",
      vis.groundWire ? 1 : 0,
      vis.bztLink ? 1 : 0,
      vis.mvLightOn ? 1 : 0,
      vis.alarmActive ? 1 : 0,
      vis.opsCountText || "00093",
      vis.vsi1KeyHolder || "-",
      vis.doorOpen ? 1 : 0,
      vis.lotoPadlocked ? 1 : 0,
      vis.magneticPlacard ? vis.magneticPlacard.text + vis.magneticPlacard.color : "",
      linksSig,
      env.tempC || "",
      env.humidityPct || "",
      tel.phaseVoltageV || "",
      tel.voltageKv || "",
      tel.currentA || "",
      tel.powerKw || "",
      tel.freqHz || "",
      tel.statusLine || "",
      vis.stateBadgeText || ""
    ].join("|");
  }

  function applyCabinetVisual(rec, vis, immediate) {
    const dyn = sceneApp.dynInst;
    const sc = getScratch();

    // 1. 门体、手车、手枪开关、照明旋钮、铜压板与接地刀平滑目标参数
    rec.targetDoorAngle = vis.doorOpen ? -(vis.doorAngleRad || 1.32) : 0;
    rec.targetTruckRatio = vis.truckOffsetRatio || 0;
    rec.targetPistolAngle =
      vis.knobs && typeof vis.knobs.pistolAngleRad === "number"
        ? -vis.knobs.pistolAngleRad
        : vis.breaker === "closed"
        ? -0.52
        : 0.52;
    rec.targetMvAngle = vis.mvLightOn ? -0.68 : 0.68;
    rec.targetEarthAngle = vis.earth === "closed" ? Math.PI / 2 : 0;
    rec.mvLightOn = Boolean(vis.mvLightOn);
    const prevAlarm = rec.alarmActive;
    rec.alarmActive = Boolean(vis.alarmActive);
    rec.alarmMessage = vis.alarmMessage || "";
    rec.alarmPointId = vis.alarmPointId || rec.cabId;

    if (dyn && rec.dyn.alarmDomeIdx !== undefined && (immediate || prevAlarm !== rec.alarmActive)) {
      dyn.setColorHex("dyn_cab_alarm_dome", rec.dyn.alarmDomeIdx, rec.alarmActive ? 0xff2424 : 0x4d1515);
    }

    // 该柜处于报警态时，实时对齐 room-logic.js 输出的 [R] 物理复归键热点位置
    if (rec.alarmActive && (immediate || !prevAlarm) && rec.alarmResetProxy) {
      const RL = window.ALRoomLogic;
      const snap = sceneApp.snapshot;
      if (RL && snap && typeof RL.getCabinetHotspots === "function") {
        const hsList = RL.getCabinetHotspots(rec.cabId, snap.state, snap.derived, {
          alarmPoints: snap.alarm ? snap.alarm.points : null
        });
        for (let hi = 0; hi < hsList.length; hi++) {
          if (hsList[hi].partId === "alarmReset") {
            const h = hsList[hi];
            if (h.localPos) rec.alarmResetProxy.position.set(h.localPos.x, h.localPos.y, h.localPos.z);
            if (h.size) rec.alarmResetProxy.scale.set(h.size.width, h.size.height, h.size.depth);
            if (rec.proxyCabRoot && rec.proxyCabRoot.parent) {
              rec.alarmResetProxy.updateMatrixWorld(true);
            }
            break;
          }
        }
      }
    }

    if (immediate) {
      rec.currentDoorAngle = rec.targetDoorAngle;
      rec.currentTruckRatio = rec.targetTruckRatio;
      rec.currentPistolAngle = rec.targetPistolAngle;
      rec.currentMvAngle = rec.targetMvAngle;
      rec.currentEarthAngle = rec.targetEarthAngle;
      rec.doorPivot.rotation.y = rec.currentDoorAngle;
      rec.proxyDoorPivot.rotation.y = rec.currentDoorAngle;
      const tz = rec.truckTestZ + (rec.truckWorkZ - rec.truckTestZ) * rec.currentTruckRatio;
      rec.truckGroup.position.z = tz;
      rec.proxyTruckGroup.position.z = tz;
      if (rec.proxyCabRoot && rec.proxyCabRoot.parent) {
        rec.proxyDoorPivot.updateMatrixWorld(true);
        rec.proxyTruckGroup.updateMatrixWorld(true);
      }
      updateDoorInstances(rec);
      updateTruckInstances(rec);
      if (rec.dyn.pistol) updateRotaryKnobInstance(rec, rec.dyn.pistol, rec.currentPistolAngle);
      if (rec.dyn.mvLight) updateRotaryKnobInstance(rec, rec.dyn.mvLight, rec.currentMvAngle);
      if (rec.dyn.earthLever) updateEarthLeverInstance(rec, rec.currentEarthAngle);
    }

    // 2. 实时 3D 指示灯 (动态 InstancedMesh 逐实例颜色更新)
    const lamps = vis.pilotLamps || {
      cbClose: vis.breaker === "closed",
      cbOpen: vis.breaker === "open",
      cbCharged: Boolean(vis.busLive)
    };
    if (dyn) {
      if (rec.dyn.lamps.cbClose !== undefined) {
        dyn.setColorHex("dyn_lamp_dome", rec.dyn.lamps.cbClose, lamps.cbClose ? 0xff2828 : 0x3a1214);
      }
      if (rec.dyn.lamps.cbOpen !== undefined) {
        dyn.setColorHex("dyn_lamp_dome", rec.dyn.lamps.cbOpen, lamps.cbOpen ? 0x00e65b : 0x0e2a19);
      }
      if (rec.dyn.lamps.cbCharged !== undefined) {
        dyn.setColorHex("dyn_lamp_dome", rec.dyn.lamps.cbCharged, lamps.cbCharged ? 0xe6f4ff : 0x2b3440);
      }

      if (rec.dyn.vsiDol) {
        const vsiAng = vis.knobs && vis.knobs.vsiDolMode === "VSI" ? 0.55 : -0.55;
        if (immediate || vsiAng !== rec.vsiDolAngle) {
          rec.vsiDolAngle = vsiAng;
          updateRotaryKnobInstance(rec, rec.dyn.vsiDol, vsiAng);
        }
      }

      if (Array.isArray(vis.testLinks)) {
        vis.testLinks.forEach(function (lk) {
          const entry = rec.dyn.testLinks[lk.id];
          if (!entry) return;
          entry.targetAngle = lk.closed ? 0 : -0.88;
          if (immediate) {
            entry.currentAngle = entry.targetAngle;
            updateBrassBladeInstance(rec, entry, entry.currentAngle);
          }
        });
      }

      // 柜内照明灯条与母线带电条 (dyn_box_basic) + 接地刀拨杆 (dyn_box_metal)
      dyn.setColorHex("dyn_box_basic", rec.dyn.mvLampBarIdx, rec.mvLightOn ? 0xfff3c4 : 0x333c48);
      dyn.setColorHex("dyn_box_basic", rec.dyn.busGlowBarIdx, vis.busLive ? 0xdc2626 : 0x334155);

      if (rec.dyn.earthLever) {
        dyn.setColorHex("dyn_box_metal", rec.dyn.earthLever.idx, vis.earth === "closed" ? 0xf59e0b : 0x1e242b);
      }
    }

    const prevLoto = rec.lotoPadlocked;
    rec.lotoPadlocked = Boolean(vis.lotoPadlocked);
    if (!immediate && prevLoto !== rec.lotoPadlocked) {
      updateDoorInstances(rec);
    }

    // 开门/摆动切换至动态门网格，关门静止还原闭门合批 (常态仅 2 DC!)
    const wantDynamicDoor = Math.abs(rec.targetDoorAngle) > 0.002 || Math.abs(rec.currentDoorAngle) > 0.002;
    if (wantDynamicDoor) {
      setCabinetMidDoorDynamicMode(rec, true);
    } else if (immediate) {
      setCabinetMidDoorDynamicMode(rec, false);
    }

    if (sceneApp.initialized) {
      const doorOpenNow = Math.abs(rec.targetDoorAngle) > 0.05 || Math.abs(rec.currentDoorAngle) > 0.05;
      if (doorOpenNow && !rec.hvxVisible) {
        updateHvxFaceCulling(true);
      } else if (!doorOpenNow && rec.hvxVisible) {
        const dx = rec.placement.position.x - sceneApp.playerPos.x;
        const dz = rec.placement.position.z - sceneApp.playerPos.z;
        if (dx * dx + dz * dz > HVX_CULL_DIST_SQ) {
          updateHvxFaceCulling(true);
        } else {
          updateCabinetHvxQuad(rec);
        }
      } else if (rec.hvxVisible) {
        updateCabinetHvxQuad(rec);
      }
    }

    if (rec.keyMeshGroup) {
      rec.keyMeshGroup.visible = Boolean(vis.keyPresent);
    }

    if (rec.groundWireGroup) {
      rec.groundWireGroup.visible = Boolean(vis.groundWire);
    }

    // 3. 仅当状态签名发生变化时重绘该柜在所属图集上的那一格并置脏标 (同帧每图集至多上传 1 次!)
    const sig = makeVisualSignature(vis);
    if (sig === rec.lastSignature) return;
    const isInitialPaint = rec.lastSignature === "";
    rec.lastSignature = sig;
    if (!isInitialPaint) {
      sceneApp.perf.textureRedraws += 1;
    }

    // 切换全站合批信号灯箱动态 UV (1 DC / 1 Tex!)
    const sem = vis.semaphores || {
      truck: vis.truck === "work" ? "red" : "green",
      breaker: vis.hasBreaker ? (vis.breaker === "closed" ? "red_vertical" : "green_horizontal") : null,
      earth: vis.hasEarth ? (vis.earth === "closed" ? "red_vertical" : "green_horizontal") : null
    };
    function applySemState(sRec, isRed) {
      if (!sRec) return;
      const st = isRed ? "R" : "G";
      if (!immediate && sRec.lastState === st) return;
      sRec.lastState = st;
      setSemaphoreSlotUv(sRec, isRed ? sRec.redKey : sRec.greenKey);
    }
    applySemState(rec.dyn.semaphores.truck, sem.truck === "red");
    if (rec.dyn.semaphores.breaker && sem.breaker) {
      applySemState(rec.dyn.semaphores.breaker, sem.breaker === "red_vertical");
    }
    if (rec.dyn.semaphores.earth && sem.earth) {
      applySemState(rec.dyn.semaphores.earth, sem.earth === "red_vertical");
    }

    if (rec.frontAtlas) {
      paintCabinetFrontToSlot(
        rec.frontAtlas.ctx,
        rec.frontSlotX,
        rec.frontSlotY,
        rec.frontAtlas.cellW,
        rec.frontAtlas.cellH,
        vis,
        rec.layout
      );
      rec.frontAtlas.dirty = true;
    }

    if (rec.midDoorAtlas) {
      paintPixMiddleDoorToSlot(
        rec.midDoorAtlas.ctx,
        rec.midDoorSlotX,
        rec.midDoorSlotY,
        rec.midDoorAtlas.cellW,
        rec.midDoorAtlas.cellH,
        vis
      );
      rec.midDoorAtlas.dirty = true;
    }

    if (sceneApp.hvxAtlas) {
      paintHvxFasciaToSlot(
        sceneApp.hvxAtlas.ctx,
        rec.hvxSlotX,
        rec.hvxSlotY,
        sceneApp.hvxAtlas.cellW,
        sceneApp.hvxAtlas.cellH,
        vis
      );
      sceneApp.hvxAtlas.dirty = true;
    }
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

    // 6. 全局唯一复用热点悬停高亮框 (替代 144 个独立不可见网格，省 144 Draw Calls!)
    const assets = getSharedCabinetAssets();
    const hovFillMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.22,
      depthWrite: false
    });
    const hovEdgeMat = new THREE.LineBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.95
    });
    const hovBox = new THREE.Mesh(assets.unitBoxGeom, hovFillMat);
    const hovEdges = new THREE.LineSegments(new THREE.EdgesGeometry(assets.unitBoxGeom), hovEdgeMat);
    hovBox.add(hovEdges);
    hovBox.visible = false;
    hovBox.renderOrder = 8;
    scene.add(hovBox);
    sceneApp.hoverOutlineMesh = hovBox;
    sceneApp.hoverOutlineMat = hovFillMat;
    sceneApp.hoverOutlineEdgeMat = hovEdgeMat;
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
        powerPreference: "high-performance",
        alpha: false,
        depth: true,
        stencil: false
      });
    } catch (err) {
      showWebglFallback("浏览器 WebGL 上下文创建失败，您可继续使用 2D 一次系统图视图完成全部操作票演练。");
      return false;
    }

    const hwMaxAniso =
      renderer.capabilities && typeof renderer.capabilities.getMaxAnisotropy === "function"
        ? renderer.capabilities.getMaxAnisotropy()
        : 1;
    sceneApp.hwMaxAnisotropy = Math.max(1, hwMaxAniso || 1);
    const targetAnisoCap = sceneApp.perfMode === "turbo" ? 2 : 4;
    sceneApp.maxAnisotropy = Math.max(1, Math.min(targetAnisoCap, sceneApp.hwMaxAnisotropy));
    sceneApp.allTextures = [];
    sceneApp.atlasCount = 0;
    sceneApp.staticFrozenCount = 0;

    const rect = dom.canvasHost.getBoundingClientRect();
    sceneApp.hostRect.left = rect.left;
    sceneApp.hostRect.top = rect.top;
    sceneApp.hostRect.width = rect.width;
    sceneApp.hostRect.height = rect.height;
    const initW = Math.max(320, Math.floor(rect.width || 960));
    const initH = Math.max(320, Math.floor(rect.height || 610));

    renderer.setPixelRatio(computeAdaptiveDpr(initW, initH));
    renderer.setSize(initW, initH, false);
    renderer.outputEncoding = THREE.sRGBEncoding;
    renderer.toneMapping = THREE.NoToneMapping;

    dom.canvasHost.innerHTML = "";
    dom.canvasHost.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x232b36);
    scene.fog = new THREE.Fog(0x232b36, 26, 48);

    const camera = new THREE.PerspectiveCamera(62, initW / initH, 0.08, 70);
    camera.rotation.order = "YXZ";

    // 精简高效工业照明 (配合 Lambert/Phong 与 NoToneMapping 保持白/绿/红通透对比度，activeLights <= 3)
    const hemi = new THREE.HemisphereLight(0xf8fbff, 0x7b8591, 0.98);
    scene.add(hemi);

    const dir1 = new THREE.DirectionalLight(0xffffff, 0.42);
    dir1.position.set(4, 10, 6);
    scene.add(dir1);

    const pooledMvLight = new THREE.PointLight(0xffe9b8, 0, 2.4, 1.7);
    scene.add(pooledMvLight);

    sceneApp.renderer = renderer;
    sceneApp.scene = scene;
    sceneApp.camera = camera;
    sceneApp.raycaster = new THREE.Raycaster();
    sceneApp.pooledMvPointLight = pooledMvLight;
    sceneApp.activeLightCount = 2;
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

    // 构建静态合批器、动态实例池与离屏射线代理根
    const batcher = createInstancedBatcher();
    const dynInst = createDynamicInstanceManager();
    sceneApp.dynInst = dynInst;
    sceneApp.proxyRoot = new THREE.Group();

    buildHallArchitecture(scene, sceneApp.roomConfig, batcher);
    buildRoomProps(scene, sceneApp.roomConfig, batcher);
    createMarkers(scene);
    initCabinetAtlases();

    // 创建全部 28 面 10kV / VSI 可交互开关柜 (前门/中门/HVX/信号灯全入共享图集!)
    const snap = sceneApp.snapshot || (window.ALAppBridge ? window.ALAppBridge.getSnapshot() : null);
    const initAlarmPoints = snap && snap.alarm && snap.alarm.points ? snap.alarm.points : {};
    sceneApp.placements.forEach(function (p, cabIndex) {
      const vis = snap
        ? RL.getCabinetVisualState(p.cabId, snap.state, snap.derived, {
            selectedCabId: snap.selectedCabId,
            targetCabId: snap.targetCabId,
            alarmPoints: initAlarmPoints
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
      sceneApp.cabinetRecords[p.cabId] = createInteractiveCabinet(p, vis, batcher, dynInst, cabIndex);
    });
    sceneApp.cabinetIdList = Object.keys(sceneApp.cabinetRecords);

    // 提交全部静态 InstancedMesh、动态池与 28 柜图集合批网格，冻结静态场景图矩阵
    batcher.flush(scene);
    dynInst.flush(scene);
    finalizeCabinetAtlases(scene);
    sceneApp.proxyRoot.updateMatrixWorld(true);
    updatePooledMvPointLight();
    updateHvxFaceCulling(true);
    for (let ci = 0; ci < sceneApp.cabinetIdList.length; ci++) {
      const crec = sceneApp.cabinetRecords[sceneApp.cabinetIdList[ci]];
      if (crec) {
        setCabinetMidDoorDynamicMode(crec, Math.abs(crec.currentDoorAngle) > 0.002);
      }
    }
    flushDirtyAtlases();
    auditSceneMaterials(scene);
    freezeStaticSceneObjects(scene);

    // 自适应容器缩放与滚动缓存监听 (彻底消除鼠标移动时的同步回流)
    if (typeof ResizeObserver !== "undefined") {
      sceneApp.resizeObserver = new ResizeObserver(function () {
        resizeRenderer();
      });
      sceneApp.resizeObserver.observe(dom.canvasHost);
    }
    window.addEventListener("resize", resizeRenderer);
    window.addEventListener("scroll", refreshHostRect, { passive: true });

    bindCanvasInteractionEvents(dom.canvasHost);

    sceneApp.initialized = true;
    if (sceneApp.snapshot) {
      syncSceneFromSnapshot(sceneApp.snapshot);
    }
    return true;
  }

  function auditSceneMaterials(scene) {
    const counts = { standard: 0, lambert: 0, phong: 0, basic: 0 };
    if (!scene || typeof scene.traverse !== "function") {
      sceneApp.materialAudit = counts;
      return counts;
    }
    const seen = new Set();
    scene.traverse(function (obj) {
      if (!obj || !obj.material) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (let i = 0; i < mats.length; i++) {
        const m = mats[i];
        if (!m || seen.has(m)) continue;
        seen.add(m);
        if (m.isMeshStandardMaterial) counts.standard += 1;
        else if (m.isMeshLambertMaterial) counts.lambert += 1;
        else if (m.isMeshPhongMaterial) counts.phong += 1;
        else if (m.isMeshBasicMaterial) counts.basic += 1;
      }
    });
    sceneApp.materialAudit = counts;
    return counts;
  }

  function freezeStaticSceneObjects(scene) {
    if (!scene || typeof scene.traverse !== "function") return 0;
    const dynSet = new Set();
    function markDynamicSubtree(obj) {
      if (!obj) return;
      dynSet.add(obj);
      if (obj.children && obj.children.length > 0) {
        for (let i = 0; i < obj.children.length; i++) {
          markDynamicSubtree(obj.children[i]);
        }
      }
    }

    markDynamicSubtree(sceneApp.camera);
    markDynamicSubtree(sceneApp.pooledMvPointLight);
    if (sceneApp.targetBeacon) markDynamicSubtree(sceneApp.targetBeacon.group);
    markDynamicSubtree(sceneApp.selectionRing);
    markDynamicSubtree(sceneApp.hoverRing);
    if (sceneApp.walkDestMarker) markDynamicSubtree(sceneApp.walkDestMarker.group);
    markDynamicSubtree(sceneApp.floorHoverMarker);
    markDynamicSubtree(sceneApp.hoverOutlineMesh);

    const ids = sceneApp.cabinetIdList;
    for (let i = 0; i < ids.length; i++) {
      const rec = sceneApp.cabinetRecords[ids[i]];
      if (!rec) continue;
      markDynamicSubtree(rec.doorPivot);
      markDynamicSubtree(rec.truckGroup);
      markDynamicSubtree(rec.groundWireGroup);
    }

    scene.updateMatrixWorld(true);
    let frozen = 0;
    scene.traverse(function (obj) {
      if (!obj || obj === scene || dynSet.has(obj)) return;
      obj.updateMatrix();
      obj.matrixAutoUpdate = false;
      frozen += 1;
    });
    sceneApp.staticFrozenCount = frozen;
    return frozen;
  }

  function updateHvxFaceCulling(force) {
    const px = sceneApp.playerPos.x;
    const pz = sceneApp.playerPos.z;
    if (!force) {
      const mdx = px - sceneApp.lastHvxCullPos.x;
      const mdz = pz - sceneApp.lastHvxCullPos.z;
      if (mdx * mdx + mdz * mdz < HVX_CULL_MOVE_THRESHOLD_SQ) {
        return;
      }
    }
    sceneApp.lastHvxCullPos.x = px;
    sceneApp.lastHvxCullPos.z = pz;

    const ids = sceneApp.cabinetIdList;
    let visCount = 0;
    for (let i = 0; i < ids.length; i++) {
      const rec = sceneApp.cabinetRecords[ids[i]];
      if (!rec || rec.hvxVertOffset === undefined) continue;
      const doorOpen = Math.abs(rec.targetDoorAngle) > 0.05 || Math.abs(rec.currentDoorAngle) > 0.05;
      const dx = rec.placement.position.x - px;
      const dz = rec.placement.position.z - pz;
      const show = doorOpen || dx * dx + dz * dz <= HVX_CULL_DIST_SQ;
      const changed = rec.hvxVisible !== show;
      rec.hvxVisible = show;
      if (force || changed) {
        updateCabinetHvxQuad(rec);
      }
      if (show) visCount += 1;
    }
    sceneApp.visibleHvxCount = visCount;
  }

  function applyRendererQuality() {
    const targetAniso = Math.max(
      1,
      Math.min(sceneApp.perfMode === "turbo" ? 2 : 4, sceneApp.hwMaxAnisotropy || 4)
    );
    if (sceneApp.maxAnisotropy !== targetAniso) {
      sceneApp.maxAnisotropy = targetAniso;
      for (let i = 0; i < sceneApp.allTextures.length; i++) {
        const t = sceneApp.allTextures[i];
        if (t) {
          t.anisotropy = targetAniso;
          t.needsUpdate = true;
        }
      }
    }
    if (sceneApp.renderer) {
      const w = Math.max(240, Math.floor(sceneApp.hostRect.width || 960));
      const h = Math.max(240, Math.floor(sceneApp.hostRect.height || 610));
      sceneApp.renderer.setPixelRatio(computeAdaptiveDpr(w, h));
    }
  }

  function setPerfMode(mode, skipPersist) {
    const normalized = mode === "turbo" || mode === "high" ? mode : "auto";
    sceneApp.perfMode = normalized;
    sceneApp.drsLowStreak = 0;
    sceneApp.drsHighStreak = 0;
    sceneApp.drsScale = normalized === "turbo" ? 0.78 : 1.0;

    const dom = getDom();
    if (dom.perfModeSelect && dom.perfModeSelect.value !== normalized) {
      dom.perfModeSelect.value = normalized;
    }
    if (!skipPersist) {
      try {
        window.localStorage.setItem(PERF_MODE_STORAGE_KEY, normalized);
      } catch (err) {
        // ignore storage restrictions
      }
    }
    applyRendererQuality();
    return normalized;
  }

  function loadPerfMode() {
    let saved = null;
    try {
      saved = window.localStorage.getItem(PERF_MODE_STORAGE_KEY);
    } catch (err) {
      saved = null;
    }
    setPerfMode(saved || "auto", true);
  }

  function updateAutoDrs(nowMs) {
    if (sceneApp.perfMode !== "auto" || !sceneApp.renderer) return;
    if (sceneApp.lastDrsCheckMs === 0) {
      sceneApp.lastDrsCheckMs = nowMs;
      return;
    }
    if (nowMs - sceneApp.lastDrsCheckMs < DRS_CHECK_INTERVAL_MS) return;
    sceneApp.lastDrsCheckMs = nowMs;

    const rc = sceneApp.perf.rafSampleCount;
    if (rc < 10) return;
    let sum = 0;
    for (let i = 0; i < rc; i++) {
      sum += sceneApp.perf.rafSamples[i];
    }
    const avgMs = sum / rc;
    if (avgMs <= 0) return;
    const fps = 1000 / avgMs;

    let stepIdx = 0;
    for (let i = 0; i < DRS_STEPS.length; i++) {
      if (Math.abs(DRS_STEPS[i] - sceneApp.drsScale) < 0.02) {
        stepIdx = i;
        break;
      }
    }

    if (fps < 52) {
      sceneApp.drsLowStreak += 1;
      sceneApp.drsHighStreak = 0;
      if (sceneApp.drsLowStreak >= 2 && stepIdx < DRS_STEPS.length - 1) {
        sceneApp.drsLowStreak = 0;
        sceneApp.drsScale = DRS_STEPS[stepIdx + 1];
        applyRendererQuality();
      }
    } else if (fps > 58) {
      sceneApp.drsHighStreak += 1;
      sceneApp.drsLowStreak = 0;
      if (sceneApp.drsHighStreak >= 2 && stepIdx > 0) {
        sceneApp.drsHighStreak = 0;
        sceneApp.drsScale = DRS_STEPS[stepIdx - 1];
        applyRendererQuality();
      }
    } else {
      sceneApp.drsLowStreak = 0;
      sceneApp.drsHighStreak = 0;
    }
  }

  function setMouseSensitivity(val, skipPersist) {
    let preset = "medium";
    let scale = 1.0;
    if (typeof val === "string" && Object.prototype.hasOwnProperty.call(MOUSE_SENS_PRESETS, val)) {
      preset = val;
      scale = MOUSE_SENS_PRESETS[val];
    } else {
      const num = Number(val);
      if (Number.isFinite(num) && num > 0) {
        scale = Number(clamp(num, 0.4, 2.5).toFixed(2));
        if (Math.abs(scale - 0.7) < 0.05) preset = "low";
        else if (Math.abs(scale - 1.45) < 0.05) preset = "high";
        else if (Math.abs(scale - 1.0) < 0.05) preset = "medium";
        else preset = scale < 0.85 ? "low" : scale > 1.22 ? "high" : "medium";
      }
    }
    sceneApp.mouseSensPreset = preset;
    sceneApp.mouseSensScale = scale;

    const dom = getDom();
    if (dom.mouseSensSelect && dom.mouseSensSelect.value !== preset) {
      dom.mouseSensSelect.value = preset;
    }
    if (!skipPersist) {
      try {
        window.localStorage.setItem(MOUSE_SENS_STORAGE_KEY, preset);
      } catch (err) {
        // ignore storage restrictions
      }
    }
    return scale;
  }

  function loadMouseSensitivity() {
    let saved = null;
    try {
      saved = window.localStorage.getItem(MOUSE_SENS_STORAGE_KEY);
    } catch (err) {
      saved = null;
    }
    if (saved) {
      setMouseSensitivity(saved, true);
    } else {
      setMouseSensitivity("medium", true);
    }
  }

  function isTouchOnlyMobileDevice() {
    const coarse = Boolean(window.matchMedia && window.matchMedia("(pointer: coarse)").matches);
    if (!coarse) return false;
    const anyFine = Boolean(window.matchMedia && window.matchMedia("(any-pointer: fine)").matches);
    if (!anyFine) return true;
    return window.innerWidth <= 920;
  }

  function computeAdaptiveDpr(w, h) {
    const nativeDpr = window.devicePixelRatio || 1;
    const isCoarseMobile = isTouchOnlyMobileDevice() || window.innerWidth <= 900;
    const area = Math.max(1, w * h);

    if (sceneApp.perfMode === "turbo") {
      const maxPixels = 950000;
      const areaCap = Math.sqrt(maxPixels / area);
      const eff = Math.min(nativeDpr, 0.78, areaCap);
      return Number(Math.max(0.55, eff).toFixed(2));
    }

    if (sceneApp.perfMode === "high") {
      const baseCap = isCoarseMobile ? 1.25 : 1.5;
      const maxPixels = 2200000;
      const areaCap = Math.sqrt(maxPixels / area);
      const eff = Math.min(nativeDpr, baseCap, Math.max(1.0, areaCap));
      return Number(Math.max(1.0, eff).toFixed(2));
    }

    // auto (默认流畅档): 起步 1.25 封顶 + <= 1.65M 像素 + 实时 DRS 动态倍率
    const baseCap = isCoarseMobile ? 1.15 : 1.25;
    const maxPixels = 1650000;
    const areaCap = Math.sqrt(maxPixels / area);
    const baseDpr = Math.min(nativeDpr, baseCap, Math.max(0.75, areaCap));
    const eff = baseDpr * (sceneApp.drsScale || 1.0);
    return Number(Math.max(0.65, eff).toFixed(2));
  }

  function refreshHostRect() {
    const dom = getDom();
    if (!dom.canvasHost || (dom.roomStage && dom.roomStage.hidden)) return;
    const rect = dom.canvasHost.getBoundingClientRect();
    sceneApp.hostRect.left = rect.left;
    sceneApp.hostRect.top = rect.top;
    sceneApp.hostRect.width = rect.width;
    sceneApp.hostRect.height = rect.height;
  }

  function resizeRenderer() {
    if (!sceneApp.renderer || !sceneApp.camera) return;
    const dom = getDom();
    if (!dom.canvasHost || dom.roomStage.hidden) return;
    const rect = dom.canvasHost.getBoundingClientRect();
    sceneApp.hostRect.left = rect.left;
    sceneApp.hostRect.top = rect.top;
    sceneApp.hostRect.width = rect.width;
    sceneApp.hostRect.height = rect.height;
    const w = Math.max(240, Math.floor(rect.width));
    const h = Math.max(240, Math.floor(rect.height));
    sceneApp.camera.aspect = w / h;
    sceneApp.camera.updateProjectionMatrix();
    sceneApp.renderer.setPixelRatio(computeAdaptiveDpr(w, h));
    sceneApp.renderer.setSize(w, h, false);
    sceneApp.perf.lastRayDirty = true;
  }

  function syncCameraTransform() {
    if (!sceneApp.camera) return;
    const speed = Math.hypot(sceneApp.velX, sceneApp.velZ);
    const bob =
      !REDUCED_MOTION && speed > 0.35
        ? Math.sin(sceneApp.walkBobPhase) * 0.004 * clamp(speed / PLAYER_WALK_SPEED, 0, 1.2)
        : 0;
    sceneApp.camera.position.set(
      sceneApp.playerPos.x,
      sceneApp.playerPos.y + bob,
      sceneApp.playerPos.z
    );
    sceneApp.camera.rotation.y = sceneApp.yawRad;
    sceneApp.camera.rotation.x = sceneApp.pitchRad;
    sceneApp.camera.rotation.z = 0;
    sceneApp.camera.updateMatrixWorld();
  }

  // ==================== 状态同步与 HUD 渲染 ====================

  function syncSceneFromSnapshot(snapshot) {
    if (!snapshot) return;
    sceneApp.snapshot = snapshot;
    sceneApp.snapshotRev += 1;
    const RL = window.ALRoomLogic;
    if (!RL) return;

    // 1. 同步视图单选框与 2D / 3D / 实际运行状态容器显隐
    const dom = getDom();
    const vm = snapshot.viewMode || "2d";
    const is3d = vm === "3d";
    const entering3d = is3d && sceneApp.lastViewMode !== "3d";
    sceneApp.lastViewMode = vm;

    if (dom.view2dRadio) dom.view2dRadio.checked = vm === "2d";
    if (dom.view3dRadio) dom.view3dRadio.checked = is3d;
    if (dom.viewLiveRadio) dom.viewLiveRadio.checked = vm === "live";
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
      if (sceneApp.blueprint.open) {
        setBlueprintState(false, false);
      }
      if (sceneApp.ticket.mode !== "hidden") {
        setTicketState("hidden");
      }
      if (sceneApp.expanded || getFullscreenElement()) {
        exitFullscreenMode();
      }
    }

    // 2. 更新所有 3D 开关柜状态与贴图 (同步各柜独立点位报警与柜顶红罩)
    if (sceneApp.initialized) {
      const alarmPoints = snapshot.alarm && snapshot.alarm.points ? snapshot.alarm.points : {};
      const ctx = {
        selectedCabId: snapshot.selectedCabId,
        targetCabId: snapshot.targetCabId,
        alarmPoints: alarmPoints
      };
      const alarmingCabs = [];
      sceneApp.placements.forEach(function (p) {
        const rec = sceneApp.cabinetRecords[p.cabId];
        if (!rec) return;
        const vis = RL.getCabinetVisualState(p.cabId, snapshot.state, snapshot.derived, ctx);
        if (vis) {
          const cabAl = resolveCabinetAlarmInfo(p.cabId, alarmPoints);
          if (cabAl && !vis.alarmActive) {
            vis.alarmActive = true;
            vis.alarmMessage = cabAl.message || "";
            vis.alarmPointId = cabAl.pointId || p.cabId;
          }
          applyCabinetVisual(rec, vis, false);
          if (rec.alarmActive) alarmingCabs.push(p.cabId);
        }
      });
      sceneApp.alarmingCabIds = alarmingCabs;
      sceneApp.lastAlarmFlashPhase = -1;

      updatePooledMvPointLight();

      // 更新 1# / 2# 施耐德 ATV 1200C-S 变频器共享动态 HMI 图集
      sceneApp.vfdHmiUpdaters.forEach(function (u) {
        const ramp = snapshot.state.vsiRamp[u.unit];
        const sig = [
          ramp ? ramp.freq : 0,
          u.unit === "vsi1" ? snapshot.derived.vsi1StatusText : snapshot.derived.vsi2StatusText
        ].join("|");
        if (sig !== u.lastSig) {
          u.lastSig = sig;
          paintVfdHmiCanvas(u.tempCanvas, u.unit, snapshot.derived, snapshot.state);
          u.atlasCanvas.getContext("2d").drawImage(u.tempCanvas, u.slot * 320, 0);
          u.texture.needsUpdate = true;
        }
      });

      // 更新母线桥带电色条 (已并入 dyn_box_basic 动态染色池)
      if (sceneApp.dynInst && sceneApp.busBridgeIndicators.G10 !== undefined) {
        sceneApp.dynInst.setColorHex(
          "dyn_box_basic",
          sceneApp.busBridgeIndicators.G10,
          snapshot.derived.tie12Conducting ? 0xdc2626 : 0x334155
        );
      }
      if (sceneApp.dynInst && sceneApp.busBridgeIndicators.G16 !== undefined) {
        sceneApp.dynInst.setColorHex(
          "dyn_box_basic",
          sceneApp.busBridgeIndicators.G16,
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

    // 3. 同步极简覆盖提示、3D 突发事件模拟任务条、当前面对报警柜局部提示卡、手持实时图纸与操作票
    renderMinimalOverlay(snapshot);
    syncRoomGameHud(snapshot);
    syncLocalAlarmHud();
    if (snapshot.selectedMotorId !== undefined) {
      sceneApp.blueprint.selectedMotorId = snapshot.selectedMotorId || null;
    }
    syncBlueprintDcsBar(snapshot);
    if (sceneApp.blueprint.open) {
      scheduleHandheldBlueprintRefresh();
    }
    if (sceneApp.ticket.mode !== "hidden") {
      renderHandheldTicket(snapshot, false);
    }
  }

  function formatGameClock3d(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    const mm = String(Math.floor(s / 60)).padStart(2, "0");
    const ss = String(s % 60).padStart(2, "0");
    return mm + ":" + ss;
  }

  function syncRoomGameHud(snapshot) {
    const dom = getDom();
    const g = snapshot && snapshot.game ? snapshot.game : null;
    const modalOpen = Boolean(
      (dom.gameResultModal && !dom.gameResultModal.hidden) ||
        (g && (g.resultOpen || g.modalOpen || g.showResult || (g.completed && !g.active)))
    );
    if (modalOpen && sceneApp.pointerLocked) {
      exitPointerLockIfActive();
    }

    if (!dom.roomGameHud) return;
    const show = Boolean(
      snapshot &&
        snapshot.viewMode === "3d" &&
        snapshot.mode === "game" &&
        g &&
        (g.active || g.roundNo || g.title)
    );
    dom.roomGameHud.hidden = !show;
    if (!show) return;

    if (dom.roomGameRound) {
      dom.roomGameRound.textContent = g.roundLabel || ("第 " + (g.roundNo || g.round || 1) + " 关");
    }
    if (dom.roomGameTitle) {
      dom.roomGameTitle.textContent = g.title || (g.event && g.event.title) || "突发事件处置";
    }
    if (dom.roomGameProgress) {
      if (g.progressText) {
        dom.roomGameProgress.textContent = g.progressText;
      } else if (Array.isArray(g.objectives)) {
        const doneCount = g.objectives.filter(function (o) { return Boolean(o && o.done); }).length;
        dom.roomGameProgress.textContent = doneCount + "/" + g.objectives.length;
      } else if (typeof g.completedObjectives === "number" && typeof g.totalObjectives === "number") {
        dom.roomGameProgress.textContent = g.completedObjectives + "/" + g.totalObjectives;
      }
    }
    if (dom.roomGameTimer) {
      dom.roomGameTimer.textContent =
        g.timerText || formatGameClock3d(g.elapsedSec !== undefined ? g.elapsedSec : g.elapsed);
    }
  }

  const CAB_TO_MOTOR_LINK = { G03: "C01_1", G11: "C01_2", G17: "C01_3" };
  const MOTOR_TO_CAB_LINK = { C01_1: "G03", C01_2: "G11", C01_3: "G17" };

  function resolveCabinetAlarmInfo(cabId, alarmPoints) {
    if (!cabId || !alarmPoints) return null;
    const RL = window.ALRoomLogic;
    if (RL && typeof RL.getCabinetAlarm === "function") {
      const info = RL.getCabinetAlarm(cabId, alarmPoints);
      if (info) return info;
    }
    if (alarmPoints[cabId]) return alarmPoints[cabId];
    const linkedMotor = CAB_TO_MOTOR_LINK[cabId];
    if (linkedMotor && alarmPoints[linkedMotor]) return alarmPoints[linkedMotor];
    const linkedCab = MOTOR_TO_CAB_LINK[cabId];
    if (linkedCab && alarmPoints[linkedCab]) return alarmPoints[linkedCab];
    return null;
  }

  function findFacedAlarmingCabinet() {
    if (!sceneApp.initialized || sceneApp.alarmingCabIds.length === 0) return null;

    // 1. 优先取准星或指针直接瞄准的报警柜
    if (sceneApp.aimedHotspot) {
      const r1 = sceneApp.cabinetRecords[sceneApp.aimedHotspot.cabId];
      if (r1 && r1.alarmActive) return r1;
    }
    if (sceneApp.aimedCabId) {
      const r2 = sceneApp.cabinetRecords[sceneApp.aimedCabId];
      if (r2 && r2.alarmActive) return r2;
    }

    // 2. 取屏幕中心视线直指的报警柜
    const centerHit = raycastCabinetAtNdc(0, 0, 4.8);
    if (centerHit) {
      const r3 = sceneApp.cabinetRecords[centerHit.cabId];
      if (r3 && r3.alarmActive) return r3;
    }

    // 3. 若就近站立在某报警柜前 (<= 2.6m) 且面朝该柜 (前向点积 > 0.35)，展示该柜局部提示卡；转身看别处即隐藏
    const RL = window.ALRoomLogic;
    if (RL && typeof RL.getNearestCabinetId === "function") {
      const nearId = RL.getNearestCabinetId(sceneApp.playerPos, 2.6);
      const r4 = nearId ? sceneApp.cabinetRecords[nearId] : null;
      if (r4 && r4.alarmActive) {
        const dx = r4.placement.position.x - sceneApp.playerPos.x;
        const dz = r4.placement.position.z - sceneApp.playerPos.z;
        const len = Math.hypot(dx, dz) || 1;
        const fwdX = -Math.sin(sceneApp.yawRad);
        const fwdZ = -Math.cos(sceneApp.yawRad);
        if ((dx * fwdX + dz * fwdZ) / len > 0.35) {
          return r4;
        }
      }
    }
    return null;
  }

  function syncLocalAlarmHud() {
    const dom = getDom();
    if (!dom.roomLocalAlarm) return;
    const rec = findFacedAlarmingCabinet();
    if (!rec) {
      sceneApp.localAlarmCabId = null;
      sceneApp.localAlarmPointId = null;
      dom.roomLocalAlarm.hidden = true;
      return;
    }
    const alarmPoints =
      sceneApp.snapshot && sceneApp.snapshot.alarm && sceneApp.snapshot.alarm.points
        ? sceneApp.snapshot.alarm.points
        : {};
    const info = resolveCabinetAlarmInfo(rec.cabId, alarmPoints);
    const pointId = (info && info.pointId) || rec.alarmPointId || rec.cabId;
    const label = (info && info.label) || rec.cabId;
    const msg = (info && info.message) || rec.alarmMessage || "本柜存在联锁或操作报警，请核对后就地复位";

    sceneApp.localAlarmCabId = rec.cabId;
    sceneApp.localAlarmPointId = pointId;
    dom.roomLocalAlarm.hidden = false;
    if (dom.toast && !dom.toast.hidden && dom.toast.classList.contains("is-error")) {
      if (sceneApp.toastTimer) {
        clearTimeout(sceneApp.toastTimer);
        sceneApp.toastTimer = null;
      }
      dom.toast.hidden = true;
    }
    if (dom.roomLocalAlarmTag) dom.roomLocalAlarmTag.textContent = label + " 报警";
    if (dom.roomLocalAlarmText) dom.roomLocalAlarmText.textContent = msg;
    if (dom.roomLocalAlarmResetBtn) {
      dom.roomLocalAlarmResetBtn.textContent = "复位 " + label + " (R)";
    }
  }

  const MOTOR_META_3D = {
    C01_1: { title: "1#空压机 C01.1", short: "C01.1", cab: "G03" },
    C01_2: { title: "2#空压机 C01.2", short: "C01.2", cab: "G11" },
    C01_3: { title: "3#空压机 C01.3", short: "C01.3", cab: "G17" }
  };

  function syncBlueprintDcsBar(snapshot) {
    const dom = getDom();
    if (!dom.bpDcsBar) return;
    const snap = snapshot || sceneApp.snapshot;
    const motorId =
      (snap && snap.selectedMotorId) || sceneApp.blueprint.selectedMotorId || null;

    if (!sceneApp.blueprint.open || !sceneApp.blueprint.zoomed || !motorId || !MOTOR_META_3D[motorId]) {
      dom.bpDcsBar.hidden = true;
      return;
    }

    const meta = MOTOR_META_3D[motorId];
    const mState =
      snap && snap.derived && snap.derived.motors && snap.derived.motors[motorId]
        ? snap.derived.motors[motorId]
        : { running: false, mode: "stopped", freq: 0 };
    const isRunning = Boolean(mState.running);
    const alarmPoints = snap && snap.alarm && snap.alarm.points ? snap.alarm.points : {};
    const motorAlarm = alarmPoints[motorId] || alarmPoints[meta.cab] || null;

    let statusText = "停机待命 (中控室远程启动)";
    if (mState.mode === "dol") statusText = "工频运行 50.0Hz (" + meta.cab + " 已合闸)";
    else if (mState.mode === "vsi_ramp") statusText = "变频软起升频 " + Number(mState.freq || 0).toFixed(0) + "Hz";
    else if (mState.mode === "vsi_run") statusText = "变频运行 " + Number(mState.freq || 0).toFixed(0) + "Hz";
    if (motorAlarm) {
      statusText = "报警: " + (motorAlarm.message || statusText);
    }

    dom.bpDcsBar.hidden = false;
    if (dom.bpDcsTitle) dom.bpDcsTitle.textContent = meta.title + " · 中控 DCS";
    if (dom.bpDcsStatus) {
      dom.bpDcsStatus.textContent = statusText;
      dom.bpDcsStatus.classList.toggle("is-live", isRunning || Boolean(motorAlarm));
    }
    if (dom.bpDcsStartBtn) dom.bpDcsStartBtn.disabled = isRunning;
    if (dom.bpDcsStopBtn) dom.bpDcsStopBtn.disabled = !isRunning;
    if (dom.bpDcsResetBtn) {
      dom.bpDcsResetBtn.hidden = !motorAlarm;
      if (motorAlarm) {
        dom.bpDcsResetBtn.setAttribute("data-reset-point", motorAlarm.pointId || motorId);
        dom.bpDcsResetBtn.textContent = "复位 " + meta.short + " 报警";
      }
    }
  }

  // ==================== 第一视角手持实时一次图 (工业写字板) ====================

  function scheduleHandheldBlueprintRefresh() {
    if (!sceneApp.blueprint.open) return;
    if (sceneApp.blueprint.pendingRafId !== null) return;
    sceneApp.blueprint.pendingRafId = requestAnimationFrame(function () {
      sceneApp.blueprint.pendingRafId = null;
      refreshHandheldBlueprint(false);
    });
  }

  function cancelHandheldFlip(el, which) {
    if (which === "blueprint") sceneApp.blueprint.isFlipping = false;
    else if (which === "ticket") sceneApp.ticket.isFlipping = false;
    if (!el || !el._flipState) return;
    const st = el._flipState;
    if (st.rafId) cancelAnimationFrame(st.rafId);
    if (st.timerId) clearTimeout(st.timerId);
    if (st.onEnd) el.removeEventListener("transitionend", st.onEnd);
    el.style.transition = "";
    el.style.transform = "";
    el.style.willChange = "";
    el._flipState = null;
  }

  function animateHandheldFlip(el, which, toZoomed, mutateClassesFn) {
    if (!el) {
      mutateClassesFn();
      return;
    }
    cancelHandheldFlip(el, which);
    if (REDUCED_MOTION || el.hidden) {
      mutateClassesFn();
      return;
    }

    const t0 = performance.now();
    const first = el.getBoundingClientRect();
    mutateClassesFn();
    const last = el.getBoundingClientRect();

    if (first.width < 10 || first.height < 10 || last.width < 10 || last.height < 10) {
      sceneApp.perf.lastFlipSetupMs = Number((performance.now() - t0).toFixed(2));
      return;
    }

    const sx = clamp(first.width / last.width, 0.25, 4);
    const sy = clamp(first.height / last.height, 0.25, 4);
    let dx = 0;
    let dy = 0;
    let startTransform = "";

    if (toZoomed) {
      dx = (first.left + first.width * 0.5) - (last.left + last.width * 0.5);
      dy = (first.top + first.height * 0.5) - (last.top + last.height * 0.5);
      startTransform =
        "translate3d(" + dx.toFixed(1) + "px, " + dy.toFixed(1) + "px, 0) translate3d(-50%, 0, 0) scale(" +
        sx.toFixed(4) + ", " + sy.toFixed(4) + ")";
    } else {
      const compact = isCompactViewport();
      if (compact) {
        dx = (first.left + first.width * 0.5) - (last.left + last.width * 0.5);
      } else if (which === "ticket") {
        dx = first.right - last.right;
      } else {
        dx = first.left - last.left;
      }
      dy = first.bottom - last.bottom;
      startTransform =
        "translate3d(" + dx.toFixed(1) + "px, " + dy.toFixed(1) + "px, 0) scale(" +
        sx.toFixed(4) + ", " + sy.toFixed(4) + ")";
    }

    if (Math.abs(dx) < 1 && Math.abs(dy) < 1 && Math.abs(sx - 1) < 0.01 && Math.abs(sy - 1) < 0.01) {
      sceneApp.perf.lastFlipSetupMs = Number((performance.now() - t0).toFixed(2));
      return;
    }

    if (which === "blueprint") sceneApp.blueprint.isFlipping = true;
    else if (which === "ticket") sceneApp.ticket.isFlipping = true;

    el.style.willChange = "transform";
    el.style.transition = "none";
    el.style.transform = startTransform;
    // 提交逆向变换初始帧
    void el.offsetWidth;
    sceneApp.perf.lastFlipSetupMs = Number((performance.now() - t0).toFixed(2));

    const finish = function () {
      cancelHandheldFlip(el, which);
    };
    const onEnd = function (ev) {
      if (ev.target === el && ev.propertyName === "transform") {
        finish();
      }
    };
    const state = { rafId: null, timerId: null, onEnd: onEnd };
    el._flipState = state;
    el.addEventListener("transitionend", onEnd);

    state.rafId = requestAnimationFrame(function () {
      if (el._flipState !== state) return;
      state.rafId = null;
      el.style.transition = "transform 165ms cubic-bezier(0.22, 1, 0.36, 1)";
      el.style.transform = "";
      state.timerId = setTimeout(finish, 230);
    });
  }

  function refreshHandheldBlueprint(force) {
    if (!sceneApp.blueprint.open) return;
    const dom = getDom();
    if (!dom.handSldSvg) return;
    const RL = window.ALRoomLogic;
    const bridge = window.ALAppBridge;
    const playerCabId =
      RL && typeof RL.getNearestCabinetId === "function"
        ? RL.getNearestCabinetId(sceneApp.playerPos, 4.0)
        : null;
    const selectedMotorId =
      (sceneApp.snapshot && sceneApp.snapshot.selectedMotorId) ||
      sceneApp.blueprint.selectedMotorId ||
      null;

    // 缩放状态 (half <-> zoomed) 不再纳入 SVG 重建签名，仅 O(1) 同步交互开关
    dom.handSldSvg.__alInteractive = Boolean(sceneApp.blueprint.zoomed);

    const renderKey =
      sceneApp.snapshotRev +
      "|" +
      (playerCabId || "") +
      "|" +
      (selectedMotorId || "");

    if (dom.bpLocBadge && (force || playerCabId !== sceneApp.blueprint.playerCabId)) {
      if (playerCabId) {
        const pl = RL && typeof RL.getCabinetPlacement === "function" ? RL.getCabinetPlacement(playerCabId) : null;
        const shortLbl = pl && pl.shortName ? " " + pl.shortName : "";
        dom.bpLocBadge.textContent = "当前位置 · " + playerCabId + shortLbl;
      } else {
        dom.bpLocBadge.textContent = "当前位置 · 主通道";
      }
    }

    sceneApp.blueprint.playerCabId = playerCabId;

    if (!force && renderKey === sceneApp.blueprint.lastRenderSig) {
      return;
    }
    sceneApp.blueprint.lastRenderSig = renderKey;

    if (bridge && typeof bridge.renderLiveSldInto === "function") {
      bridge.renderLiveSldInto(dom.handSldSvg, {
        playerCabId: playerCabId,
        selectedMotorId: selectedMotorId,
        interactive: Boolean(sceneApp.blueprint.zoomed),
        derived: sceneApp.snapshot ? sceneApp.snapshot.derived : undefined,
        force: Boolean(force),
        onSelectMotor: function (mid) {
          sceneApp.blueprint.selectedMotorId = mid || null;
          if (
            mid &&
            bridge &&
            typeof bridge.selectMotor === "function" &&
            !(sceneApp.snapshot && sceneApp.snapshot.selectedMotorId === mid)
          ) {
            bridge.selectMotor(mid);
          }
          syncBlueprintDcsBar(sceneApp.snapshot);
        }
      });
    }
  }

  function isCompactViewport() {
    return Boolean(
      window.innerWidth <= 920 ||
        (window.matchMedia && window.matchMedia("(max-width: 920px)").matches)
    );
  }

  function getBlueprintState() {
    return {
      open: sceneApp.blueprint.open,
      zoomed: sceneApp.blueprint.zoomed,
      mode: !sceneApp.blueprint.open
        ? "closed"
        : sceneApp.blueprint.zoomed
        ? "zoomed"
        : "half",
      playerCabId: sceneApp.blueprint.playerCabId,
      selectedMotorId: sceneApp.blueprint.selectedMotorId
    };
  }

  function setBlueprintState(open, zoomed, internalOpts) {
    const opts = internalOpts || {};
    const nextOpen = Boolean(open);
    const nextZoomed = Boolean(nextOpen && zoomed);
    const wasZoomed = Boolean(sceneApp.blueprint.open && sceneApp.blueprint.zoomed);
    const modeChanged =
      sceneApp.blueprint.open !== nextOpen || sceneApp.blueprint.zoomed !== nextZoomed;

    // 移动端双持互斥；桌面放大图纸时临时收起操作票防叠压，退回手边半举时自动恢复双持
    let restoreTicketHalf = false;
    if (nextOpen && nextZoomed) {
      if (sceneApp.ticket.mode !== "hidden") {
        if (!isCompactViewport() && sceneApp.ticket.mode === "half") {
          sceneApp.blueprint.stowedTicketOnZoom = true;
        } else {
          sceneApp.blueprint.stowedTicketOnZoom = false;
        }
        setTicketState("hidden", { preserveStow: true });
      }
    } else if (nextOpen && !nextZoomed) {
      if (isCompactViewport() && sceneApp.ticket.mode !== "hidden") {
        setTicketState("hidden", { preserveStow: true });
      } else if (wasZoomed && sceneApp.blueprint.stowedTicketOnZoom && !isCompactViewport()) {
        restoreTicketHalf = true;
      }
      sceneApp.blueprint.stowedTicketOnZoom = false;
    } else {
      sceneApp.blueprint.stowedTicketOnZoom = false;
    }

    if (!opts.preserveStow) {
      sceneApp.ticket.stowedBlueprintOnZoom = false;
    }

    const wasOpen = sceneApp.blueprint.open;
    const isFlipZoomToggle = wasOpen && nextOpen && wasZoomed !== nextZoomed;

    sceneApp.blueprint.open = nextOpen;
    sceneApp.blueprint.zoomed = nextZoomed;

    const dom = getDom();
    if (dom.handBlueprint) {
      const applyBpClasses = function () {
        dom.handBlueprint.hidden = !nextOpen;
        dom.handBlueprint.classList.toggle("is-half", nextOpen && !nextZoomed);
        dom.handBlueprint.classList.toggle("is-zoomed", nextOpen && nextZoomed);
        if (!nextOpen || nextZoomed) {
          if (sceneApp.blueprint.lastSwayX !== "0px" || sceneApp.blueprint.lastSwayY !== "0px") {
            sceneApp.blueprint.lastSwayX = "0px";
            sceneApp.blueprint.lastSwayY = "0px";
            dom.handBlueprint.style.setProperty("--bp-sway-x", "0px");
            dom.handBlueprint.style.setProperty("--bp-sway-y", "0px");
          }
        }
      };
      if (isFlipZoomToggle) {
        animateHandheldFlip(dom.handBlueprint, "blueprint", nextZoomed, applyBpClasses);
      } else {
        cancelHandheldFlip(dom.handBlueprint, "blueprint");
        applyBpClasses();
      }
    }
    if (dom.handSldSvg) {
      dom.handSldSvg.__alInteractive = nextZoomed;
    }
    if (dom.hudLayer) {
      dom.hudLayer.classList.toggle("has-half-blueprint", nextOpen && !nextZoomed);
    }
    if (dom.blueprintBtn) {
      dom.blueprintBtn.setAttribute("aria-pressed", nextOpen ? "true" : "false");
      dom.blueprintBtn.classList.toggle("is-active", nextOpen);
    }
    if (dom.mobileBpBtn) {
      dom.mobileBpBtn.setAttribute("aria-pressed", nextOpen ? "true" : "false");
      dom.mobileBpBtn.classList.toggle("is-active", nextOpen);
    }
    if (dom.bpZoomBtn) {
      dom.bpZoomBtn.textContent = nextZoomed ? "半举对照 (Q)" : "放大细看 (Q)";
    }
    if (dom.bpPaper) {
      dom.bpPaper.setAttribute(
        "title",
        nextZoomed ? "点击图上柜体或压缩机可同步操控" : "点击图纸或按 Q 可放大细看"
      );
    }

    if (nextOpen && nextZoomed) {
      if (sceneApp.pointerLocked) {
        if (isInFullscreen3d()) sceneApp.relockPointerAfterZoom = true;
        exitPointerLockIfActive();
      }
    } else if (wasZoomed && !nextZoomed) {
      if (sceneApp.relockPointerAfterZoom && isInFullscreen3d() && sceneApp.ticket.mode !== "zoomed") {
        sceneApp.relockPointerAfterZoom = false;
        requestPointerLockSafe();
      }
    }

    syncBlueprintDcsBar(sceneApp.snapshot);

    if (nextOpen) {
      refreshHandheldBlueprint(false);
    }

    if (restoreTicketHalf && sceneApp.ticket.mode === "hidden") {
      setTicketState("half", { preserveStow: true });
    }

    sceneApp.perf.lastRayDirty = true;
    return getBlueprintState();
  }

  function toggleBlueprintZoom() {
    if (!sceneApp.blueprint.open) {
      return getBlueprintState();
    }
    return setBlueprintState(true, !sceneApp.blueprint.zoomed);
  }

  function toggleBlueprint() {
    if (sceneApp.blueprint.open) {
      return setBlueprintState(false, false);
    }
    return setBlueprintState(true, false);
  }

  function setBlueprintMode(mode) {
    if (mode === "zoomed") return setBlueprintState(true, true);
    if (mode === "half") return setBlueprintState(true, false);
    return setBlueprintState(false, false);
  }

  // ==================== 第一视角右手持纸质倒闸操作票 (核对打勾) ====================

  function populateTicketScenarioOptions() {
    const dom = getDom();
    const bridge = window.ALAppBridge;
    if (!dom.tkSelect || !bridge || typeof bridge.getScenarios !== "function") return;
    if (sceneApp.ticket.scenariosPopulated && dom.tkSelect.options.length > 0) return;

    const list = bridge.getScenarios();
    if (!Array.isArray(list) || list.length === 0) return;

    dom.tkSelect.innerHTML = "";
    const groups = {};
    list.forEach(function (item) {
      const grpName = item.group || "标准倒闸操作票";
      let og = groups[grpName];
      if (!og) {
        og = document.createElement("optgroup");
        og.label = grpName;
        groups[grpName] = og;
        dom.tkSelect.appendChild(og);
      }
      const opt = document.createElement("option");
      opt.value = String(item.index);
      opt.textContent =
        "OP-" + String(item.index + 1).padStart(2, "0") + " · " + item.title;
      og.appendChild(opt);
    });
    sceneApp.ticket.scenariosPopulated = true;
  }

  function createPenCheckSvg() {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("class", "tk-pen-svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", "M3.5 12.6 Q7.4 16.4 9.6 19.2 Q14.2 11.4 21.6 3.8");
    path.setAttribute("fill", "none");
    path.setAttribute("stroke", "#b91c1c");
    path.setAttribute("stroke-width", "2.7");
    path.setAttribute("stroke-linecap", "round");
    path.setAttribute("stroke-linejoin", "round");
    svg.appendChild(path);
    return svg;
  }

  function showTicketHint(msg) {
    const dom = getDom();
    if (!dom.tkHint || !msg) return;
    dom.tkHint.textContent = msg;
    dom.tkHint.hidden = false;
    if (sceneApp.ticket.hintTimer) {
      clearTimeout(sceneApp.ticket.hintTimer);
    }
    sceneApp.ticket.hintTimer = setTimeout(function () {
      sceneApp.ticket.hintTimer = null;
      const d = getDom();
      if (d.tkHint) d.tkHint.hidden = true;
    }, 3500);
  }

  function clearTicketHint() {
    if (sceneApp.ticket.hintTimer) {
      clearTimeout(sceneApp.ticket.hintTimer);
      sceneApp.ticket.hintTimer = null;
    }
    const dom = getDom();
    if (dom.tkHint) dom.tkHint.hidden = true;
  }

  function renderHandheldTicket(snapshot, force) {
    if (sceneApp.ticket.mode === "hidden") return;
    const dom = getDom();
    if (!dom.tkList) return;
    const snap = snapshot || sceneApp.snapshot;
    const tk = snap && snap.ticket ? snap.ticket : null;
    if (!tk || !Array.isArray(tk.steps)) return;

    populateTicketScenarioOptions();

    const sig = [
      tk.scenarioIdx,
      tk.mode,
      tk.executedCount,
      tk.tickedCount,
      tk.activeStepIdx,
      tk.allExecuted ? 1 : 0,
      tk.allTicked ? 1 : 0,
      tk.steps
        .map(function (s) {
          return (
            (s.isActive ? "1" : "0") +
            (s.conditionMet ? "1" : "0") +
            (s.executed ? "1" : "0") +
            (s.ticked ? "1" : "0") +
            (s.tickedTime || "")
          );
        })
        .join(",")
    ].join("|");

    if (!force && sig === sceneApp.ticket.lastRenderSig) {
      return;
    }
    sceneApp.ticket.lastRenderSig = sig;

    if (dom.tkNo) dom.tkNo.textContent = tk.ticketNo || "OP-01";
    if (dom.tkProgress) {
      dom.tkProgress.textContent = "已打勾 " + tk.tickedCount + "/" + tk.totalSteps;
    }
    if (dom.tkTitle) dom.tkTitle.textContent = tk.title || "";
    if (dom.tkSelect && String(dom.tkSelect.value) !== String(tk.scenarioIdx)) {
      dom.tkSelect.value = String(tk.scenarioIdx);
    }
    if (dom.tkSeal) {
      dom.tkSeal.hidden = !(tk.allExecuted && tk.allTicked);
    }

    const frag = document.createDocumentFragment();
    let activeRowEl = null;

    tk.steps.forEach(function (st) {
      const readyToTick =
        !st.ticked &&
        ((st.kind === "check" && st.isActive && st.conditionMet) ||
          (st.kind === "action" && st.executed));

      const row = document.createElement("div");
      row.className =
        "room-tk-row" +
        (st.isActive ? " is-active" : "") +
        (st.executed ? " is-executed" : "") +
        (st.ticked ? " is-ticked" : "") +
        (readyToTick ? " is-ready-tick" : "");
      row.setAttribute("role", "listitem");
      row.setAttribute("data-step-idx", String(st.index));
      row.setAttribute("data-cab-id", st.cabId || "");

      const seqEl = document.createElement("span");
      seqEl.className = "tk-seq";
      seqEl.textContent = String(st.index + 1).padStart(2, "0");

      const descBtn = document.createElement("button");
      descBtn.type = "button";
      descBtn.className = "tk-desc-btn";
      descBtn.setAttribute("data-tk-focus-cab", st.cabId || "");
      const cabSpan = document.createElement("span");
      cabSpan.className = "tk-cab-code";
      cabSpan.textContent = "[" + (st.cabId || "-") + "]";
      descBtn.appendChild(cabSpan);
      descBtn.appendChild(document.createTextNode(st.text || ""));
      if (readyToTick) {
        const note = document.createElement("span");
        note.className = "tk-kind-note";
        note.textContent = st.kind === "check" ? "(可核对打勾)" : "(已到位·请打勾)";
        descBtn.appendChild(note);
      }

      const timeEl = document.createElement("span");
      timeEl.className = "tk-time";
      timeEl.textContent = st.ticked && st.tickedTime ? st.tickedTime : "";

      const markCell = document.createElement("div");
      markCell.className = "tk-mark-cell";
      const chkBtn = document.createElement("button");
      chkBtn.type = "button";
      chkBtn.className =
        "tk-check-btn" +
        (st.ticked ? " is-ticked" : "") +
        (readyToTick ? " is-ready" : "");
      chkBtn.setAttribute("data-tick-step", String(st.index));
      chkBtn.setAttribute("aria-pressed", st.ticked ? "true" : "false");
      chkBtn.setAttribute(
        "aria-label",
        (st.ticked ? "已打勾复核第 " : "核对并打勾第 ") + (st.index + 1) + " 步"
      );
      const box = document.createElement("span");
      box.className = "tk-check-box";
      if (st.ticked) {
        box.appendChild(createPenCheckSvg());
      }
      chkBtn.appendChild(box);
      markCell.appendChild(chkBtn);

      row.appendChild(seqEl);
      row.appendChild(descBtn);
      row.appendChild(timeEl);
      row.appendChild(markCell);
      frag.appendChild(row);

      if (st.isActive) {
        activeRowEl = row;
      }
    });

    dom.tkList.innerHTML = "";
    dom.tkList.appendChild(frag);

    if (activeRowEl && (force || tk.activeStepIdx !== sceneApp.ticket.lastActiveStepIdx)) {
      try {
        activeRowEl.scrollIntoView({
          block: "nearest",
          behavior: REDUCED_MOTION ? "auto" : "smooth"
        });
      } catch (err) {
        // ignore unsupported smooth options
      }
    }
    sceneApp.ticket.lastActiveStepIdx = tk.activeStepIdx;
  }

  function getTicketState() {
    const tk = sceneApp.snapshot && sceneApp.snapshot.ticket ? sceneApp.snapshot.ticket : null;
    const m = sceneApp.ticket.mode;
    return {
      mode: m,
      open: m !== "hidden",
      zoomed: m === "zoomed",
      scenarioIdx: tk ? tk.scenarioIdx : 0,
      ticketNo: tk ? tk.ticketNo : "OP-01",
      tickedCount: tk ? tk.tickedCount : 0,
      executedCount: tk ? tk.executedCount : 0,
      totalSteps: tk ? tk.totalSteps : 0,
      activeStepIdx: tk ? tk.activeStepIdx : 0,
      allTicked: tk ? Boolean(tk.allTicked) : false
    };
  }

  function setTicketState(mode, internalOpts) {
    const opts = internalOpts || {};
    const nextMode =
      mode === "zoomed" ? "zoomed" : mode === "half" ? "half" : "hidden";
    const isOpen = nextMode !== "hidden";
    const isZoomed = nextMode === "zoomed";
    const wasZoomed = sceneApp.ticket.mode === "zoomed";

    // 移动端单持互斥；桌面放大操作票时临时收起图纸防叠压，退回手边半举时自动恢复双持
    let restoreBlueprintHalf = false;
    if (isOpen && isZoomed) {
      if (sceneApp.blueprint.open) {
        if (!isCompactViewport() && !sceneApp.blueprint.zoomed) {
          sceneApp.ticket.stowedBlueprintOnZoom = true;
        } else {
          sceneApp.ticket.stowedBlueprintOnZoom = false;
        }
        setBlueprintState(false, false, { preserveStow: true });
      }
    } else if (isOpen && !isZoomed) {
      if (isCompactViewport() && sceneApp.blueprint.open) {
        setBlueprintState(false, false, { preserveStow: true });
      } else if (wasZoomed && sceneApp.ticket.stowedBlueprintOnZoom && !isCompactViewport()) {
        restoreBlueprintHalf = true;
      }
      sceneApp.ticket.stowedBlueprintOnZoom = false;
    } else {
      sceneApp.ticket.stowedBlueprintOnZoom = false;
    }

    if (!opts.preserveStow) {
      sceneApp.blueprint.stowedTicketOnZoom = false;
    }

    const wasOpen = sceneApp.ticket.mode !== "hidden";
    const isFlipZoomToggle = wasOpen && isOpen && wasZoomed !== isZoomed;

    sceneApp.ticket.mode = nextMode;

    const dom = getDom();
    if (dom.handTicket) {
      const applyTkClasses = function () {
        dom.handTicket.hidden = !isOpen;
        dom.handTicket.classList.toggle("is-half", nextMode === "half");
        dom.handTicket.classList.toggle("is-zoomed", isZoomed);
        if (nextMode !== "half") {
          if (sceneApp.ticket.lastSwayX !== "0px" || sceneApp.ticket.lastSwayY !== "0px") {
            sceneApp.ticket.lastSwayX = "0px";
            sceneApp.ticket.lastSwayY = "0px";
            dom.handTicket.style.setProperty("--tk-sway-x", "0px");
            dom.handTicket.style.setProperty("--tk-sway-y", "0px");
          }
        }
      };
      if (isFlipZoomToggle) {
        animateHandheldFlip(dom.handTicket, "ticket", isZoomed, applyTkClasses);
      } else {
        cancelHandheldFlip(dom.handTicket, "ticket");
        applyTkClasses();
      }
    }
    if (dom.hudLayer) {
      dom.hudLayer.classList.toggle("has-half-ticket", nextMode === "half");
    }
    if (dom.ticketBtn) {
      dom.ticketBtn.setAttribute("aria-pressed", isOpen ? "true" : "false");
      dom.ticketBtn.classList.toggle("is-active", isOpen);
    }
    if (dom.mobileTicketBtn) {
      dom.mobileTicketBtn.setAttribute("aria-pressed", isOpen ? "true" : "false");
      dom.mobileTicketBtn.classList.toggle("is-active", isOpen);
    }
    if (dom.tkZoomBtn) {
      dom.tkZoomBtn.textContent = isZoomed ? "半举对照 (E)" : "放大细看 (E)";
    }

    if (isZoomed) {
      if (sceneApp.pointerLocked) {
        if (isInFullscreen3d()) sceneApp.relockPointerAfterZoom = true;
        exitPointerLockIfActive();
      }
    } else if (wasZoomed && !isZoomed) {
      if (sceneApp.relockPointerAfterZoom && isInFullscreen3d() && !sceneApp.blueprint.zoomed) {
        sceneApp.relockPointerAfterZoom = false;
        requestPointerLockSafe();
      }
    }

    if (isOpen) {
      renderHandheldTicket(sceneApp.snapshot, false);
    } else {
      clearTicketHint();
    }

    if (restoreBlueprintHalf && !sceneApp.blueprint.open) {
      setBlueprintState(true, false, { preserveStow: true });
    }

    sceneApp.perf.lastRayDirty = true;
    return getTicketState();
  }

  function toggleTicketZoom() {
    if (sceneApp.ticket.mode === "hidden") {
      return getTicketState();
    }
    return setTicketState(sceneApp.ticket.mode === "zoomed" ? "half" : "zoomed");
  }

  function toggleTicket() {
    if (sceneApp.ticket.mode !== "hidden") {
      return setTicketState("hidden");
    }
    return setTicketState("half");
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

    const isTicketHint = Boolean(fb.action && fb.action.type === "ticketTickHint");
    if (isTicketHint && sceneApp.ticket.mode !== "hidden") {
      showTicketHint(fb.text);
    }

    const isErr = fb.level === "error" || (!fb.level && fb.ok === false);

    // 仅在错误级别且局部报警提示卡 #room-local-alarm 已接管展示时，才抑制底部重复红框；绝不误吞 level === "warn" 的操作票轻提示
    if (isErr) {
      if (dom.roomLocalAlarm && !dom.roomLocalAlarm.hidden) {
        if (sceneApp.toastTimer) {
          clearTimeout(sceneApp.toastTimer);
          sceneApp.toastTimer = null;
        }
        dom.toast.hidden = true;
        return;
      }
    }

    dom.toast.textContent = fb.text;
    dom.toast.className = "room-toast";
    if (fb.level === "error") dom.toast.classList.add("is-error");
    else if (fb.level === "warn") dom.toast.classList.add("is-warn");
    else if (fb.level === "success") dom.toast.classList.add("is-success");
    else if (fb.ok === false) dom.toast.classList.add("is-error");
    dom.toast.hidden = false;

    if (sceneApp.toastTimer) clearTimeout(sceneApp.toastTimer);
    sceneApp.toastTimer = setTimeout(function () {
      dom.toast.hidden = true;
    }, isErr ? 4200 : 3500);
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
      if (sceneApp.initialized) {
        updateHvxFaceCulling(true);
      }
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
    const sc = getScratch();
    sc.v2.set(ndcX, ndcY);
    sceneApp.raycaster.setFromCamera(sc.v2, sceneApp.camera);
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

  function collectNearbyProxies(maxDist) {
    const RL = window.ALRoomLogic;
    const nearHits = sceneApp._nearHitList;
    const nearHs = sceneApp._nearHsList;
    nearHits.length = 0;
    nearHs.length = 0;

    if (RL && typeof RL.getNearbyCabinetIds === "function") {
      const ids = RL.getNearbyCabinetIds(sceneApp.playerPos, maxDist || 4.8);
      for (let i = 0; i < ids.length; i++) {
        const cid = ids[i];
        const hp = sceneApp.cabinetHitProxies[cid];
        if (hp) nearHits.push(hp);
        const rec = sceneApp.cabinetRecords[cid];
        if (rec && rec.alarmActive && rec.alarmResetProxy) {
          nearHs.push(rec.alarmResetProxy);
        }
        const hlist = sceneApp.cabinetHotspotProxies[cid];
        if (hlist) {
          for (let j = 0; j < hlist.length; j++) {
            nearHs.push(hlist[j]);
          }
        }
      }
      return { hits: nearHits, hotspots: nearHs };
    }

    return {
      hits: sceneApp.interactableMeshes,
      hotspots: sceneApp.hotspotMeshes
    };
  }

  function raycastCabinetAtNdc(ndcX, ndcY, maxCullDist) {
    if (!sceneApp.camera || !sceneApp.raycaster) return null;
    const cands = collectNearbyProxies(maxCullDist || 5.6);
    if (cands.hits.length === 0) return null;
    const sc = getScratch();
    sc.v2.set(ndcX, ndcY);
    sceneApp.raycaster.setFromCamera(sc.v2, sceneApp.camera);
    const hits = sceneApp.raycaster.intersectObjects(cands.hits, false);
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
    const cands = collectNearbyProxies(4.8);
    if (cands.hotspots.length === 0) return null;
    const sc = getScratch();
    sc.v2.set(ndcX, ndcY);
    sceneApp.raycaster.setFromCamera(sc.v2, sceneApp.camera);
    const hits = sceneApp.raycaster.intersectObjects(cands.hotspots, false);
    if (hits.length === 0 || hits[0].distance > INTERACT_MAX_DIST) return null;

    const top = hits[0];
    const cabHit = raycastCabinetAtNdc(ndcX, ndcY, 4.8);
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
    const list = RL.getCabinetHotspots(cabId, snap.state, snap.derived, {
      alarmPoints: snap.alarm ? snap.alarm.points : null
    });
    for (let i = 0; i < list.length; i++) {
      if (list[i].partId === partId) return list[i];
    }
    if (partId === "alarmReset") {
      const rec = sceneApp.cabinetRecords[cabId];
      if (rec && rec.alarmActive) {
        return {
          cabId: cabId,
          partId: "alarmReset",
          partLabel: "报警复归",
          tooltip: "点击按 [R] 复归键就地复位 " + cabId + " 报警",
          tone: "live",
          action: { type: "resetPointAlarm", pointId: rec.alarmPointId || cabId }
        };
      }
    }
    return null;
  }

  function setHoveredHotspotHighlight(key, tone) {
    sceneApp.hoveredHotspotKey = key || null;
    const box = sceneApp.hoverOutlineMesh;
    if (!box) return;
    if (!key) {
      box.visible = false;
      return;
    }
    const rec = sceneApp.hotspotRecords[key];
    if (!rec || !rec.meshes || rec.meshes.length === 0) {
      box.visible = false;
      return;
    }

    const colorHex =
      tone === "live"
        ? 0xf87171
        : tone === "warn"
        ? 0xfbbf24
        : tone === "dead"
        ? 0x94a3b8
        : 0x38bdf8;
    if (sceneApp.hoverOutlineMat) {
      sceneApp.hoverOutlineMat.color.setHex(colorHex);
    }
    if (sceneApp.hoverOutlineEdgeMat) {
      sceneApp.hoverOutlineEdgeMat.color.setHex(colorHex);
    }

    const sc = getScratch();
    const proxy = rec.meshes[0];
    proxy.matrixWorld.decompose(sc.v3, sc.q, sc.v3s);
    box.position.copy(sc.v3);
    box.quaternion.copy(sc.q);
    box.scale.copy(sc.v3s);
    box.visible = true;
  }

  function triggerHotspotAction(cabId, partId) {
    const RL = window.ALRoomLogic;
    if (partId === "mechTrip" && sceneApp.cabinetRecords[cabId]) {
      sceneApp.cabinetRecords[cabId].mechTripTimer = 0.28;
    }
    if (partId === "alarmReset") {
      if (RL && typeof RL.executeCabinetHotspot === "function") {
        const res = RL.executeCabinetHotspot(cabId, partId);
        if (res && res.ok) return res;
      }
      const rec = sceneApp.cabinetRecords[cabId];
      const ptId = (rec && rec.alarmPointId) || cabId;
      if (window.ALAppBridge && typeof window.ALAppBridge.resetPointAlarm === "function") {
        return window.ALAppBridge.resetPointAlarm(ptId);
      }
      return null;
    }
    if (!RL || typeof RL.executeCabinetHotspot !== "function") return null;
    return RL.executeCabinetHotspot(cabId, partId);
  }

  function formatMobileActionLabel(hsDesc) {
    if (!hsDesc) return "";
    const act = hsDesc.action || {};
    if (hsDesc.disabled) return "已退运闭锁";
    switch (hsDesc.partId) {
      case "alarmReset":
        return "复位 " + (hsDesc.cabId || act.pointId || "") + " 报警";
      case "breaker":
        return act.target === "open" ? "操作 · 分闸" : "操作 · 合闸";
      case "mechTrip":
        return "操作 · 机械分闸";
      case "mvLight":
        return act.target ? "操作 · 开柜内灯" : "操作 · 关柜内灯";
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

  function updateAimFeedback(nowMs, force) {
    const dom = getDom();
    if (!dom.crosshair || !dom.aimPrompt) return;

    // 放大手持图纸或操作票遮挡中央视口时直接跳过 3D 射线检测
    if (sceneApp.blueprint.zoomed || sceneApp.ticket.mode === "zoomed") {
      if (sceneApp.hoveredHotspotKey) setHoveredHotspotHighlight(null, null);
      if (!dom.aimPrompt.hidden) dom.aimPrompt.hidden = true;
      if (sceneApp.hoverRing && sceneApp.hoverRing.visible) sceneApp.hoverRing.visible = false;
      if (sceneApp.floorHoverMarker && sceneApp.floorHoverMarker.visible) sceneApp.floorHoverMarker.visible = false;
      return;
    }

    const ts = typeof nowMs === "number" ? nowMs : performance.now();
    const rayThrottleMs = sceneApp.perfMode === "turbo" ? 85 : RAYCAST_THROTTLE_MS;
    if (!force && ts - sceneApp.perf.lastRaycastMs < rayThrottleMs) {
      return;
    }

    // 零内存分配整数脏检（彻底消除每帧字符串模板拼接与 toFixed GC）
    const s = sceneApp.perf.lastRayState;
    const r0 = Math.round(sceneApp.playerPos.x * 100);
    const r1 = Math.round(sceneApp.playerPos.z * 100);
    const r2 = Math.round(sceneApp.yawRad * 1000);
    const r3 = Math.round(sceneApp.pitchRad * 1000);
    const r4 = Math.round(sceneApp.pointerNdc.x * 1000);
    const r5 = Math.round(sceneApp.pointerNdc.y * 1000);
    const r6 =
      (sceneApp.pointerInsideCanvas ? 1 : 0) |
      (sceneApp.pointerLocked ? 2 : 0) |
      (sceneApp.dragging ? 4 : 0);
    const r7 = sceneApp.snapshotRev;

    if (
      !force &&
      !sceneApp.perf.lastRayDirty &&
      s[0] === r0 &&
      s[1] === r1 &&
      s[2] === r2 &&
      s[3] === r3 &&
      s[4] === r4 &&
      s[5] === r5 &&
      s[6] === r6 &&
      s[7] === r7
    ) {
      return;
    }
    s[0] = r0;
    s[1] = r1;
    s[2] = r2;
    s[3] = r3;
    s[4] = r4;
    s[5] = r5;
    s[6] = r6;
    s[7] = r7;
    sceneApp.perf.lastRayDirty = false;
    sceneApp.perf.lastRaycastMs = ts;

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
      syncLocalAlarmHud();
      return;
    }

    dom.aimPrompt.hidden = true;
    if (sceneApp.hoverRing) sceneApp.hoverRing.visible = false;
    syncLocalAlarmHud();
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
      if (isTouch) {
        sceneApp.targetYawRad = normalizeAngle(sceneApp.targetYawRad - dx * 0.0044);
        sceneApp.targetPitchRad = clamp(
          sceneApp.targetPitchRad - dy * 0.0038,
          MIN_PITCH,
          MAX_PITCH
        );
      } else {
        const sens = DRAG_LOOK_SENSITIVITY * sceneApp.mouseSensScale;
        const nextYaw = normalizeAngle(sceneApp.yawRad - dx * sens);
        const nextPitch = clamp(sceneApp.pitchRad - dy * sens, MIN_PITCH, MAX_PITCH);
        sceneApp.yawRad = nextYaw;
        sceneApp.pitchRad = nextPitch;
        sceneApp.targetYawRad = nextYaw;
        sceneApp.targetPitchRad = nextPitch;
        syncCameraTransform();
      }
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

      // 若全屏默认锁定因浏览器冷却/策略延迟生效，首次点击 3D 画布即无缝锁定自由视角
      if (
        isMouse &&
        e.button === 0 &&
        sceneApp.pendingFullscreenPointerLock &&
        isInFullscreen3d() &&
        !sceneApp.blueprint.zoomed &&
        sceneApp.ticket.mode !== "zoomed"
      ) {
        requestPointerLockSafe();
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
        sceneApp.hasPointerMoveEvent = true;
        const rect = sceneApp.hostRect;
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
        const rawMx = e.movementX || 0;
        const rawMy = e.movementY || 0;
        // 直接丢弃 >500px 的 Windows OS 指针瞬移毛刺，不再用 65px 截断正常快速转身
        if (Math.abs(rawMx) > POINTER_LOCK_GLITCH_DROP || Math.abs(rawMy) > POINTER_LOCK_GLITCH_DROP) {
          return;
        }
        const mx = clamp(rawMx, -POINTER_LOCK_SPIKE_CLAMP, POINTER_LOCK_SPIKE_CLAMP);
        const my = clamp(rawMy, -POINTER_LOCK_SPIKE_CLAMP, POINTER_LOCK_SPIKE_CLAMP);
        const sens = POINTER_LOCK_SENSITIVITY * sceneApp.mouseSensScale;
        const nextYaw = normalizeAngle(sceneApp.yawRad - mx * sens);
        const nextPitch = clamp(sceneApp.pitchRad - my * sens, MIN_PITCH, MAX_PITCH);
        sceneApp.yawRad = nextYaw;
        sceneApp.pitchRad = nextPitch;
        sceneApp.targetYawRad = nextYaw;
        sceneApp.targetPitchRad = nextPitch;
        syncCameraTransform();
        return;
      }

      if (!sceneApp.hasPointerMoveEvent) {
        const rect = sceneApp.hostRect;
        if (rect.width > 0 && rect.height > 0) {
          sceneApp.pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
          sceneApp.pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
        }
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
      refreshHostRect();
    });
    host.addEventListener("mouseleave", function () {
      sceneApp.pointerInsideCanvas = false;
    });

    document.addEventListener("pointerlockchange", function () {
      syncPointerLockUi();
    });

    document.addEventListener("pointerlockerror", function () {
      syncPointerLockState();
      if (isInFullscreen3d() && !isTouchOnlyMobileDevice() && !sceneApp.pointerLocked) {
        sceneApp.pendingFullscreenPointerLock = true;
      }
      syncPointerLockUi();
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
    sceneApp.perf.lastRafTs = 0;
    if (sceneApp.rafId !== null) {
      cancelAnimationFrame(sceneApp.rafId);
      sceneApp.rafId = null;
    }
    if (sceneApp.blueprint.pendingRafId !== null) {
      cancelAnimationFrame(sceneApp.blueprint.pendingRafId);
      sceneApp.blueprint.pendingRafId = null;
    }
    sceneApp.relockPointerAfterZoom = false;
    sceneApp.pendingFullscreenPointerLock = false;
    if (sceneApp.fsLockRetryTimer) {
      clearTimeout(sceneApp.fsLockRetryTimer);
      sceneApp.fsLockRetryTimer = null;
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
      sceneApp.perf.lastRafTs = 0;
      return;
    }

    if (sceneApp.perf.lastRafTs > 0) {
      const rafDelta = nowMs - sceneApp.perf.lastRafTs;
      if (rafDelta > 0 && rafDelta < 500) {
        sceneApp.perf.rafSamples[sceneApp.perf.rafSampleIdx] = rafDelta;
        sceneApp.perf.rafSampleIdx = (sceneApp.perf.rafSampleIdx + 1) % sceneApp.perf.rafSamples.length;
        if (sceneApp.perf.rafSampleCount < sceneApp.perf.rafSamples.length) {
          sceneApp.perf.rafSampleCount += 1;
        }
      }
    }
    sceneApp.perf.lastRafTs = nowMs;

    const frameStartMs = performance.now();
    const dt = Math.min(0.05, Math.max(0.001, (nowMs - sceneApp.lastTimeMs) / 1000));
    sceneApp.lastTimeMs = nowMs;

    const RL = window.ALRoomLogic;
    const prevPlayerX = sceneApp.playerPos.x;
    const prevPlayerZ = sceneApp.playerPos.z;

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
      if (k.ArrowLeft) turnDir += 1;
      if (k.ArrowRight) turnDir -= 1;

      const tickDom = getDom();
      const livePl = Boolean(tickDom.canvasHost && document.pointerLockElement === tickDom.canvasHost);
      if (livePl !== sceneApp.pointerLocked) {
        syncPointerLockUi();
      }

      if (sceneApp.pointerLocked) {
        const resModal = document.getElementById("game-result-modal");
        if (resModal && !resModal.hidden) {
          exitPointerLockIfActive();
        }
      }

      const targetYawVel = turnDir * PLAYER_TURN_SPEED;
      const yawLerp = REDUCED_MOTION ? 1 : 1 - Math.exp(-16 * dt);
      sceneApp.yawVel += (targetYawVel - sceneApp.yawVel) * yawLerp;
      if (Math.abs(sceneApp.yawVel) > 0.002) {
        sceneApp.targetYawRad = normalizeAngle(sceneApp.targetYawRad + sceneApp.yawVel * dt);
      } else {
        sceneApp.yawVel = 0;
      }

      // 仅对键盘方向键转向与手机触控拖拽执行平滑插值；桌面鼠标与 Pointer Lock 已 1:1 零滞后直出
      const lookAlpha = REDUCED_MOTION ? 1 : 1 - Math.exp(-32 * dt);
      if (sceneApp.yawRad !== sceneApp.targetYawRad) {
        sceneApp.yawRad = lerpAngle(sceneApp.yawRad, sceneApp.targetYawRad, lookAlpha);
        if (Math.abs(normalizeAngle(sceneApp.targetYawRad - sceneApp.yawRad)) < 0.0001) {
          sceneApp.yawRad = sceneApp.targetYawRad;
        }
      }
      if (sceneApp.pitchRad !== sceneApp.targetPitchRad) {
        sceneApp.pitchRad += (sceneApp.targetPitchRad - sceneApp.pitchRad) * lookAlpha;
        if (Math.abs(sceneApp.targetPitchRad - sceneApp.pitchRad) < 0.0001) {
          sceneApp.pitchRad = sceneApp.targetPitchRad;
        }
      }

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

      // 分离起停阻尼：起步干脆 (24)、松键急停 (32)，消除踩冰拖尾感
      const targetSpeedSq = targetVx * targetVx + targetVz * targetVz;
      const curSpeedSq = sceneApp.velX * sceneApp.velX + sceneApp.velZ * sceneApp.velZ;
      const velRate = targetSpeedSq < 0.0004 || targetSpeedSq < curSpeedSq ? 32 : 24;
      const velLerp = REDUCED_MOTION ? 1 : 1 - Math.exp(-velRate * dt);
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

    // 3. 柜门开合、HVX 手车摇进摇出、摇孔活门、手枪开关、照明旋钮、铜压板与应急分闸柱塞平滑动画 (零 GC 缓存遍历)
    const animRate = REDUCED_MOTION ? 1 : Math.min(1, dt * 9.0);
    const fastRate = REDUCED_MOTION ? 1 : Math.min(1, dt * 14.0);
    const ids = sceneApp.cabinetIdList;
    let anyProxyDirty = false;
    for (let i = 0; i < ids.length; i++) {
      const rec = sceneApp.cabinetRecords[ids[i]];
      let doorDirty = false;
      let truckDirty = false;

      if (Math.abs(rec.currentDoorAngle - rec.targetDoorAngle) > 0.002) {
        setCabinetMidDoorDynamicMode(rec, true);
        rec.currentDoorAngle += (rec.targetDoorAngle - rec.currentDoorAngle) * animRate;
        rec.doorPivot.rotation.y = rec.currentDoorAngle;
        rec.proxyDoorPivot.rotation.y = rec.currentDoorAngle;
        doorDirty = true;
      } else if (rec.midDoorDynamicActive && Math.abs(rec.targetDoorAngle) <= 0.002) {
        rec.currentDoorAngle = 0;
        rec.doorPivot.rotation.y = 0;
        rec.proxyDoorPivot.rotation.y = 0;
        doorDirty = true;
        setCabinetMidDoorDynamicMode(rec, false);
      }

      const truckDelta = Math.abs(rec.currentTruckRatio - rec.targetTruckRatio);
      if (truckDelta > 0.002) {
        rec.currentTruckRatio += (rec.targetTruckRatio - rec.currentTruckRatio) * animRate;
        const tz = rec.truckTestZ + (rec.truckWorkZ - rec.truckTestZ) * rec.currentTruckRatio;
        rec.truckGroup.position.z = tz;
        rec.proxyTruckGroup.position.z = tz;
        truckDirty = true;
      }

      // 摇手车期间黑色活门自动摆开 (O -> I)，到位后复位合拢
      const targetShutter = truckDelta > 0.025 ? -1.15 : 0;
      if (Math.abs(rec.currentShutterAngle - targetShutter) > 0.004) {
        rec.currentShutterAngle += (targetShutter - rec.currentShutterAngle) * fastRate;
        doorDirty = true;
      }

      if (rec.mechTripTimer > 0) {
        rec.mechTripTimer = Math.max(0, rec.mechTripTimer - dt);
        doorDirty = true;
      }

      if (doorDirty) {
        updateDoorInstances(rec);
        rec.proxyDoorPivot.updateMatrixWorld(true);
        anyProxyDirty = true;
      }
      if (truckDirty) {
        updateTruckInstances(rec);
        rec.proxyTruckGroup.updateMatrixWorld(true);
        anyProxyDirty = true;
      }

      if (rec.dyn.pistol && Math.abs(rec.currentPistolAngle - rec.targetPistolAngle) > 0.003) {
        rec.currentPistolAngle += (rec.targetPistolAngle - rec.currentPistolAngle) * fastRate;
        updateRotaryKnobInstance(rec, rec.dyn.pistol, rec.currentPistolAngle);
      }

      if (rec.dyn.mvLight && Math.abs(rec.currentMvAngle - rec.targetMvAngle) > 0.003) {
        rec.currentMvAngle += (rec.targetMvAngle - rec.currentMvAngle) * fastRate;
        updateRotaryKnobInstance(rec, rec.dyn.mvLight, rec.currentMvAngle);
      }

      if (rec.dyn.earthLever && Math.abs(rec.currentEarthAngle - rec.targetEarthAngle) > 0.003) {
        rec.currentEarthAngle += (rec.targetEarthAngle - rec.currentEarthAngle) * fastRate;
        updateEarthLeverInstance(rec, rec.currentEarthAngle);
      }

      const linkList = rec.dyn.testLinkList;
      if (linkList && linkList.length > 0) {
        for (let j = 0; j < linkList.length; j++) {
          const entry = linkList[j];
          if (Math.abs(entry.currentAngle - entry.targetAngle) > 0.003) {
            entry.currentAngle += (entry.targetAngle - entry.currentAngle) * fastRate;
            updateBrassBladeInstance(rec, entry, entry.currentAngle);
          }
        }
      }
    }

    const playerMoved =
      Math.abs(sceneApp.playerPos.x - prevPlayerX) > 0.001 ||
      Math.abs(sceneApp.playerPos.z - prevPlayerZ) > 0.001;
    if (playerMoved) {
      updateHvxFaceCulling(false);
      if (sceneApp.activeLightCount > 2) {
        updatePooledMvPointLight();
      }
    }

    // 4. 操作票目标信标柔和呼吸动画 + 仅在正在报警的柜体顶部红罩高频闪烁驱动 (零灯光、仅更新报警柜实例)
    if (sceneApp.targetBeacon && sceneApp.targetBeacon.group.visible && !REDUCED_MOTION) {
      sceneApp.targetBeacon.cone.position.y = 2.66 + Math.sin(nowMs * 0.005) * 0.08;
      sceneApp.targetBeacon.cone.rotation.y += dt * 1.4;
      const s = 0.94 + Math.sin(nowMs * 0.005) * 0.1;
      sceneApp.targetBeacon.ring.scale.set(s, s, 1);
    }

    if (sceneApp.alarmingCabIds.length > 0 && sceneApp.dynInst) {
      const phase = REDUCED_MOTION ? 1 : Math.floor(nowMs / 170) % 2;
      if (phase !== sceneApp.lastAlarmFlashPhase) {
        sceneApp.lastAlarmFlashPhase = phase;
        const hex = phase === 1 ? 0xff2424 : 0x5c1010;
        for (let ai = 0; ai < sceneApp.alarmingCabIds.length; ai++) {
          const alRec = sceneApp.cabinetRecords[sceneApp.alarmingCabIds[ai]];
          if (alRec && alRec.dyn && alRec.dyn.alarmDomeIdx !== undefined) {
            sceneApp.dynInst.setColorHex("dyn_cab_alarm_dome", alRec.dyn.alarmDomeIdx, hex);
          }
        }
      }
    }

    // 5. 手持实时图纸 & 右手持倒闸操作票步态微晃动（静止 0 写入、行走 0.5px 量化、FLIP 缩放期间暂停）
    if (sceneApp.blueprint.open || sceneApp.ticket.mode === "half") {
      const dom = getDom();
      const spd = Math.hypot(sceneApp.velX, sceneApp.velZ);
      const amp = spd > 0.05 ? clamp(spd / PLAYER_WALK_SPEED, 0, 1.15) : 0;
      if (sceneApp.blueprint.open) {
        if (!sceneApp.blueprint.zoomed && !sceneApp.blueprint.isFlipping && !REDUCED_MOTION && dom.handBlueprint) {
          let sx = "0px";
          let sy = "0px";
          if (amp > 0.02) {
            const qx = Math.round(Math.cos(sceneApp.walkBobPhase * 0.5) * 4.5 * amp * 2) / 2;
            const qy = Math.round(Math.abs(Math.sin(sceneApp.walkBobPhase * 0.5)) * 5.0 * amp * 2) / 2;
            sx = qx.toFixed(1) + "px";
            sy = qy.toFixed(1) + "px";
          }
          if (sx !== sceneApp.blueprint.lastSwayX || sy !== sceneApp.blueprint.lastSwayY) {
            sceneApp.blueprint.lastSwayX = sx;
            sceneApp.blueprint.lastSwayY = sy;
            dom.handBlueprint.style.setProperty("--bp-sway-x", sx);
            dom.handBlueprint.style.setProperty("--bp-sway-y", sy);
          }
        }
        if (playerMoved) {
          refreshHandheldBlueprint(false);
        }
      }
      if (sceneApp.ticket.mode === "half" && !sceneApp.ticket.isFlipping && !REDUCED_MOTION && dom.handTicket) {
        let tx = "0px";
        let ty = "0px";
        if (amp > 0.02) {
          const qtx = Math.round(-Math.cos(sceneApp.walkBobPhase * 0.5) * 4.2 * amp * 2) / 2;
          const qty = Math.round(Math.abs(Math.sin(sceneApp.walkBobPhase * 0.5 + 0.6)) * 4.8 * amp * 2) / 2;
          tx = qtx.toFixed(1) + "px";
          ty = qty.toFixed(1) + "px";
        }
        if (tx !== sceneApp.ticket.lastSwayX || ty !== sceneApp.ticket.lastSwayY) {
          sceneApp.ticket.lastSwayX = tx;
          sceneApp.ticket.lastSwayY = ty;
          dom.handTicket.style.setProperty("--tk-sway-x", tx);
          dom.handTicket.style.setProperty("--tk-sway-y", ty);
        }
      }
    }

    if (nowMs - sceneApp.perf.lastGameClockSyncMs >= 400) {
      sceneApp.perf.lastGameClockSyncMs = nowMs;
      const gHud = document.getElementById("room-game-hud");
      if (gHud && !gHud.hidden) {
        const srcTimer = document.getElementById("game-timer");
        const dstTimer = document.getElementById("room-game-timer");
        if (srcTimer && dstTimer && srcTimer.textContent && dstTimer.textContent !== srcTimer.textContent) {
          dstTimer.textContent = srcTimer.textContent;
        }
      }
    }

    // 6. 节流射线检测、合批上传脏图集与渲染提交 (同帧每图集至多上传 1 次!)
    updateAimFeedback(nowMs, anyProxyDirty);
    flushDirtyAtlases();
    updateAutoDrs(nowMs);

    sceneApp.renderer.render(sceneApp.scene, sceneApp.camera);
    const frameMs = performance.now() - frameStartMs;
    sceneApp.perf.lastFrameMs = frameMs;
    sceneApp.perf.frameSamples[sceneApp.perf.frameSampleIdx] = frameMs;
    sceneApp.perf.frameSampleIdx = (sceneApp.perf.frameSampleIdx + 1) % sceneApp.perf.frameSamples.length;
    if (sceneApp.perf.frameSampleCount < sceneApp.perf.frameSamples.length) {
      sceneApp.perf.frameSampleCount += 1;
    }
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
    if (k === "t") return "KeyT";
    if (k === "o") return "KeyO";
    if (k === "r") return "KeyR";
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

  function syncPointerLockState() {
    const dom = getDom();
    const locked = Boolean(dom.canvasHost && document.pointerLockElement === dom.canvasHost);
    sceneApp.pointerLocked = locked;
    if (locked) {
      sceneApp.pendingFullscreenPointerLock = false;
      if (sceneApp.fsLockRetryTimer) {
        clearTimeout(sceneApp.fsLockRetryTimer);
        sceneApp.fsLockRetryTimer = null;
      }
    }
    return locked;
  }

  function syncPointerLockUi() {
    const dom = getDom();
    const locked = syncPointerLockState();
    if (dom.pointerLockBtn) {
      dom.pointerLockBtn.setAttribute("aria-pressed", locked ? "true" : "false");
      dom.pointerLockBtn.classList.toggle("is-active", locked);
      dom.pointerLockBtn.textContent = locked ? "退出自由视角 (Esc)" : "自由视角 (锁定)";
    }
    if (dom.fsLockBtn) {
      const showFsLock = isInFullscreen3d() && !isTouchOnlyMobileDevice();
      dom.fsLockBtn.hidden = !showFsLock;
      dom.fsLockBtn.setAttribute("aria-pressed", locked ? "true" : "false");
      dom.fsLockBtn.classList.toggle("is-active", locked);
      dom.fsLockBtn.textContent = locked ? "自由视角: 开" : "开启自由视角 (M)";
    }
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
    syncPointerLockUi();
    setTimeout(resizeRenderer, 40);
    setTimeout(resizeRenderer, 220);
  }

  function isInFullscreen3d() {
    const dom = getDom();
    const fsEl = getFullscreenElement();
    return Boolean(sceneApp.expanded || (dom.roomStage && fsEl === dom.roomStage));
  }

  function requestPointerLockSafe() {
    if (!sceneApp.snapshot || sceneApp.snapshot.viewMode !== "3d") return false;
    if (isTouchOnlyMobileDevice()) return false;
    if (sceneApp.blueprint.zoomed || sceneApp.ticket.mode === "zoomed") return false;
    const dom = getDom();
    if (dom.gameResultModal && !dom.gameResultModal.hidden) return false;
    if (!dom.canvasHost || typeof dom.canvasHost.requestPointerLock !== "function") return false;
    if (document.pointerLockElement === dom.canvasHost) {
      sceneApp.pendingFullscreenPointerLock = false;
      syncPointerLockUi();
      return true;
    }
    try {
      let p;
      try {
        p = dom.canvasHost.requestPointerLock({ unadjustedMovement: true });
      } catch (optErr) {
        p = dom.canvasHost.requestPointerLock();
      }
      if (p && typeof p.then === "function") {
        p.then(function () {
          sceneApp.pendingFullscreenPointerLock = false;
          syncPointerLockUi();
        }).catch(function (err) {
          if (err && (err.name === "NotSupportedError" || err.name === "TypeError")) {
            try {
              const p2 = dom.canvasHost.requestPointerLock();
              if (p2 && typeof p2.then === "function") {
                p2.then(function () {
                  sceneApp.pendingFullscreenPointerLock = false;
                  syncPointerLockUi();
                }).catch(function () {
                  if (isInFullscreen3d() && !syncPointerLockState()) {
                    sceneApp.pendingFullscreenPointerLock = true;
                  }
                  syncPointerLockUi();
                });
              }
              return;
            } catch (fallbackErr) {
              // ignore and fall through
            }
          }
          if (isInFullscreen3d() && !syncPointerLockState()) {
            sceneApp.pendingFullscreenPointerLock = true;
          }
          syncPointerLockUi();
        });
      }
      return true;
    } catch (err) {
      if (isInFullscreen3d() && !sceneApp.pointerLocked) {
        sceneApp.pendingFullscreenPointerLock = true;
      }
      syncPointerLockUi();
      return false;
    }
  }

  function scheduleFullscreenPointerLockRetry() {
    if (!isInFullscreen3d() || isTouchOnlyMobileDevice() || sceneApp.pointerLocked) return;
    if (!sceneApp.pendingFullscreenPointerLock) return;
    requestPointerLockSafe();
    if (sceneApp.fsLockRetryTimer) clearTimeout(sceneApp.fsLockRetryTimer);
    sceneApp.fsLockRetryTimer = setTimeout(function () {
      sceneApp.fsLockRetryTimer = null;
      if (isInFullscreen3d() && !sceneApp.pointerLocked && sceneApp.pendingFullscreenPointerLock) {
        requestPointerLockSafe();
      }
    }, 120);
  }

  function exitFullscreenMode() {
    const dom = getDom();
    const fsEl = getFullscreenElement();
    const isNativeFs = Boolean(dom.roomStage && fsEl === dom.roomStage);
    sceneApp.expanded = false;
    sceneApp.wasFullscreenActive = false;
    sceneApp.relockPointerAfterZoom = false;
    sceneApp.pendingFullscreenPointerLock = false;
    if (sceneApp.fsLockRetryTimer) {
      clearTimeout(sceneApp.fsLockRetryTimer);
      sceneApp.fsLockRetryTimer = null;
    }
    exitPointerLockIfActive();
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
    sceneApp.wasFullscreenActive = true;
    const wantLock = !isTouchOnlyMobileDevice();
    sceneApp.pendingFullscreenPointerLock = wantLock;
    syncFullscreenButtonUi();

    // 关键时序：在 Chromium 中 requestFullscreen() 会同步消耗瞬时用户手势激活，
    // 必须在同一 click 同步栈内先调用 requestPointerLock()，紧接着再调用 requestFullscreen()，
    // 才能单次点击同时进入全屏与自由视角！
    if (wantLock) {
      requestPointerLockSafe();
    }

    try {
      const p = requestElementFullscreen(dom.roomStage);
      if (p && typeof p.then === "function") {
        p.then(function () {
          syncFullscreenButtonUi();
          if (wantLock && isInFullscreen3d() && !sceneApp.pointerLocked) {
            scheduleFullscreenPointerLockRetry();
          }
        }).catch(function () {
          syncFullscreenButtonUi();
          if (wantLock && sceneApp.expanded && !sceneApp.pointerLocked) {
            scheduleFullscreenPointerLockRetry();
          }
        });
      } else if (wantLock && !sceneApp.pointerLocked) {
        scheduleFullscreenPointerLockRetry();
      }
    } catch (err) {
      syncFullscreenButtonUi();
      if (wantLock && !sceneApp.pointerLocked) {
        scheduleFullscreenPointerLockRetry();
      }
    }
    focusCanvasHost();
    return true;
  }

  function bindGlobalUiEvents() {
    const dom = getDom();

    // 2D / 3D / 实际运行状态视图切换单选组
    [dom.view2dRadio, dom.view3dRadio, dom.viewLiveRadio].forEach(function (radio) {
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

    if (dom.fsLockBtn) {
      ["pointerdown", "mousedown", "touchstart", "touchend"].forEach(function (evName) {
        dom.fsLockBtn.addEventListener(
          evName,
          function (e) {
            e.stopPropagation();
          },
          { passive: true }
        );
      });
      dom.fsLockBtn.addEventListener("click", function (e) {
        e.preventDefault();
        e.stopPropagation();
        if (sceneApp.pointerLocked) {
          sceneApp.relockPointerAfterZoom = false;
          sceneApp.pendingFullscreenPointerLock = false;
          exitPointerLockIfActive();
        } else {
          requestPointerLockSafe();
        }
        focusCanvasHost();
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

    // 手持实时图纸工具栏按钮、移动端快捷按钮与写字板交互事件
    if (dom.blueprintBtn) {
      dom.blueprintBtn.addEventListener("click", function (e) {
        e.stopPropagation();
        toggleBlueprint();
        focusCanvasHost();
      });
    }

    if (dom.mobileBpBtn) {
      ["pointerdown", "mousedown", "touchstart", "touchend"].forEach(function (evName) {
        dom.mobileBpBtn.addEventListener(
          evName,
          function (e) {
            e.stopPropagation();
          },
          { passive: true }
        );
      });
      dom.mobileBpBtn.addEventListener("click", function (e) {
        e.preventDefault();
        e.stopPropagation();
        toggleBlueprint();
      });
    }

    if (dom.handBlueprint) {
      ["pointerdown", "mousedown", "touchstart", "wheel"].forEach(function (evName) {
        dom.handBlueprint.addEventListener(
          evName,
          function (e) {
            e.stopPropagation();
          },
          { passive: true }
        );
      });
    }

    if (dom.bpZoomBtn) {
      dom.bpZoomBtn.addEventListener("click", function (e) {
        e.preventDefault();
        e.stopPropagation();
        toggleBlueprintZoom();
      });
    }

    if (dom.bpCloseBtn) {
      dom.bpCloseBtn.addEventListener("click", function (e) {
        e.preventDefault();
        e.stopPropagation();
        setBlueprintState(false, false);
        focusCanvasHost();
      });
    }

    if (dom.bpPaper) {
      dom.bpPaper.addEventListener("click", function (e) {
        e.stopPropagation();
        if (sceneApp.blueprint.open && !sceneApp.blueprint.zoomed) {
          setBlueprintState(true, true);
        }
      });
    }

    // 3D 当前面对报警柜就地复位按钮 (#room-local-alarm-reset-btn)
    if (dom.roomLocalAlarmResetBtn) {
      ["pointerdown", "mousedown", "touchstart", "touchend"].forEach(function (evName) {
        dom.roomLocalAlarmResetBtn.addEventListener(
          evName,
          function (e) {
            e.stopPropagation();
          },
          { passive: true }
        );
      });
      dom.roomLocalAlarmResetBtn.addEventListener("click", function (e) {
        e.preventDefault();
        e.stopPropagation();
        const ptId = sceneApp.localAlarmPointId || sceneApp.localAlarmCabId;
        if (ptId && window.ALAppBridge && typeof window.ALAppBridge.resetPointAlarm === "function") {
          window.ALAppBridge.resetPointAlarm(ptId);
        }
        focusCanvasHost();
      });
    }

    // 3D 手持图纸底部 DCS 压缩机远程启停与就地报警复位按钮
    function bindBpDcsActionBtn(btn, op) {
      if (!btn) return;
      btn.addEventListener("click", function (e) {
        e.preventDefault();
        e.stopPropagation();
        const mid =
          (sceneApp.snapshot && sceneApp.snapshot.selectedMotorId) ||
          sceneApp.blueprint.selectedMotorId;
        if (!mid || !window.ALAppBridge || typeof window.ALAppBridge.dispatchAction !== "function") {
          return;
        }
        window.ALAppBridge.dispatchAction({ type: "dcsMotor", motorId: mid, op: op });
      });
    }
    bindBpDcsActionBtn(dom.bpDcsStartBtn, "start");
    bindBpDcsActionBtn(dom.bpDcsStopBtn, "stop");

    if (dom.bpDcsResetBtn) {
      dom.bpDcsResetBtn.addEventListener("click", function (e) {
        e.preventDefault();
        e.stopPropagation();
        const ptId =
          dom.bpDcsResetBtn.getAttribute("data-reset-point") ||
          (sceneApp.snapshot && sceneApp.snapshot.selectedMotorId) ||
          sceneApp.blueprint.selectedMotorId;
        if (ptId && window.ALAppBridge && typeof window.ALAppBridge.resetPointAlarm === "function") {
          window.ALAppBridge.resetPointAlarm(ptId);
        }
      });
    }

    // 手持倒闸操作票工具栏按钮、移动端快捷按钮与写字板交互事件
    if (dom.ticketBtn) {
      dom.ticketBtn.addEventListener("click", function (e) {
        e.stopPropagation();
        toggleTicket();
        focusCanvasHost();
      });
    }

    if (dom.mobileTicketBtn) {
      ["pointerdown", "mousedown", "touchstart", "touchend"].forEach(function (evName) {
        dom.mobileTicketBtn.addEventListener(
          evName,
          function (e) {
            e.stopPropagation();
          },
          { passive: true }
        );
      });
      dom.mobileTicketBtn.addEventListener("click", function (e) {
        e.preventDefault();
        e.stopPropagation();
        toggleTicket();
      });
    }

    if (dom.handTicket) {
      ["pointerdown", "mousedown", "touchstart", "wheel"].forEach(function (evName) {
        dom.handTicket.addEventListener(
          evName,
          function (e) {
            e.stopPropagation();
          },
          { passive: true }
        );
      });
    }

    if (dom.tkZoomBtn) {
      dom.tkZoomBtn.addEventListener("click", function (e) {
        e.preventDefault();
        e.stopPropagation();
        toggleTicketZoom();
      });
    }

    if (dom.tkCloseBtn) {
      dom.tkCloseBtn.addEventListener("click", function (e) {
        e.preventDefault();
        e.stopPropagation();
        setTicketState("hidden");
        focusCanvasHost();
      });
    }

    if (dom.tkResetBtn) {
      dom.tkResetBtn.addEventListener("click", function (e) {
        e.preventDefault();
        e.stopPropagation();
        clearTicketHint();
        if (window.ALAppBridge && typeof window.ALAppBridge.resetScenario === "function") {
          window.ALAppBridge.resetScenario();
        }
      });
    }

    if (dom.tkSelect) {
      dom.tkSelect.addEventListener("change", function (e) {
        e.stopPropagation();
        clearTicketHint();
        const idx = Number(dom.tkSelect.value);
        if (!Number.isNaN(idx) && window.ALAppBridge && typeof window.ALAppBridge.loadScenario === "function") {
          window.ALAppBridge.loadScenario(idx);
        }
        dom.tkSelect.blur();
      });
    }

    if (dom.tkList) {
      dom.tkList.addEventListener("click", function (e) {
        e.stopPropagation();
        const tickBtn = e.target && e.target.closest ? e.target.closest("[data-tick-step]") : null;
        if (tickBtn) {
          e.preventDefault();
          const stepIdx = Number(tickBtn.getAttribute("data-tick-step"));
          if (
            !Number.isNaN(stepIdx) &&
            window.ALAppBridge &&
            typeof window.ALAppBridge.toggleTicketStep === "function"
          ) {
            const res = window.ALAppBridge.toggleTicketStep(stepIdx);
            if (res && res.ok === false && (res.noAlarm || res.level === "warn")) {
              showTicketHint(res.msg || "相应步骤尚未完成，无法打勾。");
            } else if (res && res.ok) {
              clearTicketHint();
            }
          }
          return;
        }
        const focusBtn = e.target && e.target.closest ? e.target.closest("[data-tk-focus-cab]") : null;
        if (focusBtn && window.ALAppBridge) {
          const cid = focusBtn.getAttribute("data-tk-focus-cab");
          if (!cid) return;
          if ((cid === "C01_1" || cid === "C01_2" || cid === "C01_3") && typeof window.ALAppBridge.selectMotor === "function") {
            window.ALAppBridge.selectMotor(cid);
          } else if (typeof window.ALAppBridge.selectCabinet === "function") {
            window.ALAppBridge.selectCabinet(cid, { source: "ticket" });
          }
        }
      });
    }

    function handleFullscreenChange() {
      const d = getDom();
      const fsEl = getFullscreenElement();
      const isNativeFs = Boolean(d.roomStage && fsEl === d.roomStage);
      const enteredFs = isNativeFs && !sceneApp.wasFullscreenActive;
      const exitedFs = !isNativeFs && sceneApp.wasFullscreenActive;
      if (d.roomStage && !isNativeFs) {
        sceneApp.expanded = false;
      }
      sceneApp.wasFullscreenActive = isNativeFs || sceneApp.expanded;
      refreshHostRect();
      syncFullscreenButtonUi();
      if (isNativeFs && !sceneApp.pointerLocked && (enteredFs || sceneApp.pendingFullscreenPointerLock)) {
        scheduleFullscreenPointerLockRetry();
      } else if (exitedFs) {
        sceneApp.relockPointerAfterZoom = false;
        sceneApp.pendingFullscreenPointerLock = false;
        if (sceneApp.fsLockRetryTimer) {
          clearTimeout(sceneApp.fsLockRetryTimer);
          sceneApp.fsLockRetryTimer = null;
        }
        exitPointerLockIfActive();
      }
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
          sceneApp.relockPointerAfterZoom = false;
          exitPointerLockIfActive();
        } else {
          requestPointerLockSafe();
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

    // 3D 鼠标视角灵敏度持久化下拉调节
    if (dom.mouseSensSelect) {
      dom.mouseSensSelect.value = sceneApp.mouseSensPreset;
      dom.mouseSensSelect.addEventListener("change", function () {
        setMouseSensitivity(dom.mouseSensSelect.value);
        dom.mouseSensSelect.blur();
        focusCanvasHost();
      });
    }

    // 3D 渲染性能档位持久化下拉调节 (auto / turbo / high)
    if (dom.perfModeSelect) {
      dom.perfModeSelect.value = sceneApp.perfMode;
      dom.perfModeSelect.addEventListener("change", function () {
        setPerfMode(dom.perfModeSelect.value);
        dom.perfModeSelect.blur();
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
      if (dom.gameResultModal && !dom.gameResultModal.hidden) return;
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
          code === "KeyM" ||
          code === "KeyT" ||
          code === "KeyO" ||
          code === "KeyR"
        ) {
          active.blur();
          focusCanvasHost();
        } else {
          return;
        }
      }

      // Q 专用于手持图纸在「半举对照 (half)」与「放大细看 (zoomed)」两档循环切换；未举起时无操作且不转镜头
      if (code === "KeyQ") {
        if (sceneApp.blueprint.open) {
          e.preventDefault();
          toggleBlueprintZoom();
        }
        return;
      }

      // E 专用于手持操作票在「半举对照 (half)」与「放大细看 (zoomed)」两档循环切换；未举起时无操作且不转镜头
      if (code === "KeyE") {
        if (sceneApp.ticket.mode !== "hidden") {
          e.preventDefault();
          toggleTicketZoom();
        }
        return;
      }

      if (
        code === "KeyW" ||
        code === "KeyA" ||
        code === "KeyS" ||
        code === "KeyD" ||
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

      if (code === "KeyT") {
        e.preventDefault();
        toggleBlueprint();
        return;
      }

      if (code === "KeyO") {
        e.preventDefault();
        toggleTicket();
        return;
      }

      // R 键仅在正对报警柜时就地复位该柜，严禁全局一键清屏
      if (code === "KeyR") {
        const ptId = sceneApp.localAlarmPointId || sceneApp.localAlarmCabId;
        if (ptId && window.ALAppBridge && typeof window.ALAppBridge.resetPointAlarm === "function") {
          e.preventDefault();
          e.stopPropagation();
          window.ALAppBridge.resetPointAlarm(ptId);
        }
        return;
      }

      if (code === "KeyM") {
        if (dom.canvasHost) {
          if (sceneApp.pointerLocked) {
            sceneApp.relockPointerAfterZoom = false;
            exitPointerLockIfActive();
          } else {
            requestPointerLockSafe();
          }
        }
        return;
      }

      if (code === "Escape") {
        if (sceneApp.ticket.mode === "zoomed") {
          setTicketState("half");
          return;
        }
        if (sceneApp.blueprint.open && sceneApp.blueprint.zoomed) {
          setBlueprintState(true, false);
          return;
        }
        if (sceneApp.ticket.mode !== "hidden") {
          setTicketState("hidden");
          focusCanvasHost();
          return;
        }
        if (sceneApp.blueprint.open) {
          setBlueprintState(false, false);
          focusCanvasHost();
          return;
        }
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
    loadMouseSensitivity();
    loadPerfMode();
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
      if (sceneApp.initialized) {
        updateHvxFaceCulling(true);
      }
      if (sceneApp.blueprint.open) {
        refreshHandheldBlueprint(false);
      }
      if (sceneApp.initialized) {
        updateAimFeedback(performance.now(), true);
      }
    },
    teleportToCabinet: function (cabId) {
      return teleportToCabinet(cabId);
    },
    setMouseSensitivity: function (val) {
      return setMouseSensitivity(val);
    },
    getMouseSensitivity: function () {
      return sceneApp.mouseSensScale;
    },
    setPerfMode: function (mode) {
      return setPerfMode(mode);
    },
    getPerfMode: function () {
      return sceneApp.perfMode;
    },
    getPerfStats: function () {
      const info = sceneApp.renderer ? sceneApp.renderer.info : null;
      const canvas = sceneApp.renderer ? sceneApp.renderer.domElement : null;
      const count = sceneApp.perf.frameSampleCount;
      let avgMs = sceneApp.perf.lastFrameMs;
      let p95Ms = sceneApp.perf.lastFrameMs;
      if (count > 0) {
        const vals = [];
        let sum = 0;
        for (let i = 0; i < count; i++) {
          const v = sceneApp.perf.frameSamples[i];
          vals.push(v);
          sum += v;
        }
        avgMs = sum / count;
        vals.sort(function (a, b) { return a - b; });
        p95Ms = vals[Math.min(count - 1, Math.floor(count * 0.95))];
      }
      const rafCount = sceneApp.perf.rafSampleCount;
      let avgRafMs = 0;
      let p95RafMs = 0;
      if (rafCount > 0) {
        const rvals = [];
        let rsum = 0;
        for (let i = 0; i < rafCount; i++) {
          const rv = sceneApp.perf.rafSamples[i];
          rvals.push(rv);
          rsum += rv;
        }
        avgRafMs = rsum / rafCount;
        rvals.sort(function (a, b) { return a - b; });
        p95RafMs = rvals[Math.min(rafCount - 1, Math.floor(rafCount * 0.95))];
      }
      const realFps = avgRafMs > 0 ? Number((1000 / avgRafMs).toFixed(1)) : 0;
      return {
        drawCalls: info && info.render ? info.render.calls : 0,
        triangles: info && info.render ? info.render.triangles : 0,
        geometries: info && info.memory ? info.memory.geometries : 0,
        textures: info && info.memory ? info.memory.textures : 0,
        pixelRatio: sceneApp.renderer ? Number(sceneApp.renderer.getPixelRatio().toFixed(2)) : 1,
        framebufferPixels: canvas ? Math.round(canvas.width * canvas.height) : 0,
        activeLights: sceneApp.activeLightCount,
        lastFrameMs: Number(sceneApp.perf.lastFrameMs.toFixed(2)),
        avgFrameMs: Number(avgMs.toFixed(2)),
        p95FrameMs: Number(p95Ms.toFixed(2)),
        realFps: realFps,
        avgRafMs: Number(avgRafMs.toFixed(2)),
        p95RafMs: Number(p95RafMs.toFixed(2)),
        materialTier: "lambert-phong",
        standardMaterialCount: sceneApp.materialAudit.standard,
        lambertMaterialCount: sceneApp.materialAudit.lambert,
        phongMaterialCount: sceneApp.materialAudit.phong,
        anisotropy: sceneApp.maxAnisotropy,
        perfMode: sceneApp.perfMode,
        drsScale: Number((sceneApp.drsScale || 1).toFixed(2)),
        atlasCount: sceneApp.atlasCount,
        staticFrozenCount: sceneApp.staticFrozenCount,
        mouseSensitivity: sceneApp.mouseSensScale,
        mouseSensitivityPreset: sceneApp.mouseSensPreset,
        visibleHvxCount: sceneApp.visibleHvxCount,
        lastFlipSetupMs: Number(sceneApp.perf.lastFlipSetupMs.toFixed(2)),
        textureRedraws: sceneApp.perf.textureRedraws,
        pointerLocked: syncPointerLockState(),
        fullscreenDefaultPointerLock: true
      };
    },
    toggleBlueprint: function () {
      return toggleBlueprint();
    },
    toggleBlueprintZoom: function () {
      return toggleBlueprintZoom();
    },
    setBlueprintState: function (open, zoomed) {
      return setBlueprintState(open, zoomed);
    },
    setBlueprintMode: function (mode) {
      return setBlueprintMode(mode);
    },
    getBlueprintState: function () {
      return getBlueprintState();
    },
    setTicketState: function (mode) {
      return setTicketState(mode);
    },
    getTicketState: function () {
      return getTicketState();
    },
    toggleTicket: function () {
      return toggleTicket();
    },
    toggleTicketZoom: function () {
      return toggleTicketZoom();
    },
    isAlarmActive: function () {
      return sceneApp.alarmingCabIds.length > 0;
    },
    getAlarmingCabinets: function () {
      return sceneApp.alarmingCabIds.slice();
    },
    getLocalAlarmPoint: function () {
      return sceneApp.localAlarmPointId;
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
