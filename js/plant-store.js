(function () {
  "use strict";

  const API_URL = "/api/plant-state";
  const LS_STATE_KEY = "al_live_plant_state_v1";
  const LS_GAME_KEY = "al_game_stats_v1";

  let memoryStateRecord = null;
  let memoryGameStats = null;

  function cleanText(val, maxLen, fallback) {
    if (typeof val !== "string") return fallback || "";
    const cleaned = val
      .replace(/[\u0000-\u001F\u007F]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (!cleaned) return fallback || "";
    return cleaned.slice(0, maxLen);
  }

  function sanitizeStateSnapshot(rawState) {
    const Engine = window.ALPowerEngine;
    const base = Engine.createPresetState("normal");
    if (!rawState || typeof rawState !== "object") {
      return base;
    }

    if (rawState.sources && typeof rawState.sources === "object") {
      if (rawState.sources.SRC1 !== undefined) base.sources.SRC1 = Boolean(rawState.sources.SRC1);
      if (rawState.sources.SRC2 !== undefined) base.sources.SRC2 = Boolean(rawState.sources.SRC2);
      if (rawState.sources.SRC3 !== undefined) base.sources.SRC3 = Boolean(rawState.sources.SRC3);
    }

    if (rawState.bztLink !== undefined) {
      base.bztLink = Boolean(rawState.bztLink);
    }

    if (
      rawState.vsi1KeyHolder === "G04" ||
      rawState.vsi1KeyHolder === "G12" ||
      rawState.vsi1KeyHolder === "FREE"
    ) {
      base.vsi1KeyHolder = rawState.vsi1KeyHolder;
    }

    if (rawState.vsiTransferMode === "continuous" || rawState.vsiTransferMode === "transfer") {
      base.vsiTransferMode = rawState.vsiTransferMode;
    }

    base.vsiRamp = { vsi1: null, vsi2: null };

    if (rawState.cabinets && typeof rawState.cabinets === "object") {
      Object.keys(base.cabinets).forEach(function (id) {
        const src = rawState.cabinets[id];
        const dst = base.cabinets[id];
        if (!src || typeof src !== "object" || !dst) return;
        if (dst.truck !== undefined && (src.truck === "work" || src.truck === "test")) {
          dst.truck = src.truck;
        }
        if (dst.breaker !== undefined && (src.breaker === "open" || src.breaker === "closed")) {
          dst.breaker = src.breaker;
        }
        if (dst.earth !== undefined && (src.earth === "open" || src.earth === "closed")) {
          dst.earth = src.earth;
        }
        if (dst.groundWire !== undefined) {
          dst.groundWire = Boolean(src.groundWire);
        }
      });
    }

    // G20 原 APSA 退运锁定
    if (base.cabinets.G20) {
      base.cabinets.G20.truck = "test";
      base.cabinets.G20.breaker = "open";
    }

    return base;
  }

  function createDefaultRecord() {
    return {
      version: 0,
      updatedAt: "",
      updatedBy: "系统默认实况",
      note: "三路独立同供 · C01.1与C01.3工频运行 / C01.2热备",
      isDefault: true,
      state: sanitizeStateSnapshot(null)
    };
  }

  function normalizeRecord(rec) {
    if (!rec || typeof rec !== "object" || !rec.state) {
      return createDefaultRecord();
    }
    return {
      version: Number.isFinite(Number(rec.version)) ? Math.max(0, Math.floor(Number(rec.version))) : 1,
      updatedAt: typeof rec.updatedAt === "string" ? rec.updatedAt : "",
      updatedBy: cleanText(rec.updatedBy, 32, "现场值班员"),
      note: cleanText(rec.note, 140, ""),
      isDefault: Boolean(rec.isDefault),
      state: sanitizeStateSnapshot(rec.state)
    };
  }

  function readLocalRecord() {
    try {
      if (window.localStorage) {
        const raw = window.localStorage.getItem(LS_STATE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && parsed.state) {
            const norm = normalizeRecord(parsed);
            memoryStateRecord = norm;
            return norm;
          }
        }
      }
    } catch (e) {
      // 受限存储环境降级至内存态
    }
    return memoryStateRecord ? normalizeRecord(memoryStateRecord) : null;
  }

  function writeLocalRecord(record) {
    const norm = normalizeRecord(record);
    memoryStateRecord = norm;
    try {
      if (window.localStorage) {
        window.localStorage.setItem(LS_STATE_KEY, JSON.stringify(norm));
      }
    } catch (e) {
      // ignore quota / file:// restriction
    }
    return norm;
  }

  function getInitialRecordSync() {
    const localRec = readLocalRecord();
    if (localRec) {
      return {
        source: "local-storage",
        exists: true,
        record: localRec
      };
    }
    return {
      source: "default",
      exists: false,
      record: createDefaultRecord()
    };
  }

  function canUseNetworkApi() {
    if (typeof window.fetch !== "function") return false;
    if (window.location && window.location.protocol === "file:") return false;
    return true;
  }

  function fetchWithTimeout(url, options, timeoutMs) {
    const opts = Object.assign({}, options || {});
    const ms = typeof timeoutMs === "number" && timeoutMs > 0 ? timeoutMs : 3500;
    if (typeof window.AbortController === "function") {
      const ctrl = new window.AbortController();
      opts.signal = ctrl.signal;
      const timer = setTimeout(function () {
        try {
          ctrl.abort();
        } catch (e) {
          // ignore
        }
      }, ms);
      return window
        .fetch(url, opts)
        .then(function (res) {
          clearTimeout(timer);
          return res;
        })
        .catch(function (err) {
          clearTimeout(timer);
          throw err;
        });
    }
    return window.fetch(url, opts);
  }

  /**
   * 读取工厂保存的实际运行工况：优先 Cloudflare KV (/api/plant-state)，离线或本地静态服务自动降级 localStorage / 默认实况
   */
  function loadSavedState() {
    if (!canUseNetworkApi()) {
      const syncInfo = getInitialRecordSync();
      return Promise.resolve({
        ok: true,
        source: syncInfo.source,
        exists: syncInfo.exists,
        record: syncInfo.record
      });
    }

    return fetchWithTimeout(
      API_URL,
      {
        method: "GET",
        headers: { Accept: "application/json" },
        cache: "no-store"
      },
      3500
    )
      .then(function (res) {
        if (!res || !res.ok) {
          throw new Error("HTTP " + (res ? res.status : 0));
        }
        return res.json();
      })
      .then(function (data) {
        if (!data || !data.ok) {
          throw new Error("Invalid KV payload");
        }
        if (data.exists && data.record && data.record.state) {
          const cloudRec = normalizeRecord(Object.assign({}, data.record, { isDefault: false }));
          writeLocalRecord(cloudRec);
          return {
            ok: true,
            source: "cloudflare-kv",
            exists: true,
            record: cloudRec
          };
        }
        const localRec = readLocalRecord();
        return {
          ok: true,
          source: "cloudflare-kv",
          exists: false,
          record: localRec || createDefaultRecord()
        };
      })
      .catch(function () {
        const localRec = readLocalRecord();
        if (localRec) {
          return {
            ok: true,
            source: "local-storage",
            exists: true,
            record: localRec
          };
        }
        return {
          ok: true,
          source: "default",
          exists: false,
          record: createDefaultRecord()
        };
      });
  }

  /**
   * 保存实际运行工况：先清洗瞬态并写入 localStorage，再同步 PUT /api/plant-state 至 Cloudflare KV
   */
  function saveSavedState(payload) {
    const opts = payload || {};
    const cleanState = sanitizeStateSnapshot(opts.state);
    const updatedBy = cleanText(opts.updatedBy, 32, "现场值班员");
    const note = cleanText(opts.note, 140, "");

    const prevLocal = readLocalRecord();
    const nextLocalVer = prevLocal && !prevLocal.isDefault ? (prevLocal.version || 0) + 1 : 1;
    const localRecord = writeLocalRecord({
      version: nextLocalVer,
      updatedAt: new Date().toISOString(),
      updatedBy: updatedBy,
      note: note,
      isDefault: false,
      state: cleanState
    });

    if (!canUseNetworkApi()) {
      return Promise.resolve({
        ok: true,
        source: "local-storage",
        record: localRecord
      });
    }

    return fetchWithTimeout(
      API_URL,
      {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json"
        },
        body: JSON.stringify({
          state: cleanState,
          updatedBy: updatedBy,
          note: note
        })
      },
      4000
    )
      .then(function (res) {
        if (!res || !res.ok) {
          throw new Error("HTTP " + (res ? res.status : 0));
        }
        return res.json();
      })
      .then(function (data) {
        if (!data || !data.ok || !data.record || !data.record.state) {
          throw new Error("Invalid PUT response");
        }
        const cloudRecord = writeLocalRecord(
          Object.assign({}, data.record, { isDefault: false })
        );
        return {
          ok: true,
          source: "cloudflare-kv",
          record: cloudRecord
        };
      })
      .catch(function () {
        return {
          ok: true,
          source: "local-storage",
          record: localRecord
        };
      });
  }

  function createEmptyGameStats() {
    return {
      bestScore: 0,
      totalScore: 0,
      streak: 0,
      bestStreak: 0,
      completedCount: 0,
      history: []
    };
  }

  function normalizeGameStats(raw) {
    const base = createEmptyGameStats();
    if (!raw || typeof raw !== "object") return base;
    base.bestScore = Number.isFinite(Number(raw.bestScore)) ? Math.max(0, Math.round(Number(raw.bestScore))) : 0;
    base.totalScore = Number.isFinite(Number(raw.totalScore)) ? Math.max(0, Math.round(Number(raw.totalScore))) : 0;
    base.streak = Number.isFinite(Number(raw.streak)) ? Math.max(0, Math.round(Number(raw.streak))) : 0;
    base.bestStreak = Number.isFinite(Number(raw.bestStreak)) ? Math.max(0, Math.round(Number(raw.bestStreak))) : 0;
    base.completedCount = Number.isFinite(Number(raw.completedCount))
      ? Math.max(0, Math.round(Number(raw.completedCount)))
      : 0;
    if (Array.isArray(raw.history)) {
      base.history = raw.history.slice(0, 12).map(function (item) {
        return {
          roundNo: Number(item && item.roundNo) || 1,
          code: cleanText(item && item.code, 16, "EM"),
          title: cleanText(item && item.title, 60, "应急处置任务"),
          score: Number(item && item.score) || 0,
          grade: cleanText(item && item.grade, 4, "B"),
          elapsedSec: Number(item && item.elapsedSec) || 0,
          errorCount: Number(item && item.errorCount) || 0,
          timestamp: cleanText(item && item.timestamp, 32, "")
        };
      });
    }
    return base;
  }

  function loadGameStats() {
    try {
      if (window.localStorage) {
        const raw = window.localStorage.getItem(LS_GAME_KEY);
        if (raw) {
          const norm = normalizeGameStats(JSON.parse(raw));
          memoryGameStats = norm;
          return norm;
        }
      }
    } catch (e) {
      // ignore
    }
    return memoryGameStats ? normalizeGameStats(memoryGameStats) : createEmptyGameStats();
  }

  function saveGameStats(stats) {
    const norm = normalizeGameStats(stats);
    memoryGameStats = norm;
    try {
      if (window.localStorage) {
        window.localStorage.setItem(LS_GAME_KEY, JSON.stringify(norm));
      }
    } catch (e) {
      // ignore
    }
    return norm;
  }

  function recordGameRoundResult(entry) {
    const stats = loadGameStats();
    const score = Math.max(0, Math.min(100, Math.round(Number(entry && entry.score) || 0)));
    stats.completedCount += 1;
    stats.totalScore += score;
    stats.streak += 1;
    if (stats.streak > stats.bestStreak) stats.bestStreak = stats.streak;
    if (score > stats.bestScore) stats.bestScore = score;
    stats.history.unshift({
      roundNo: Number(entry && entry.roundNo) || stats.completedCount,
      code: cleanText(entry && entry.code, 16, "EM"),
      title: cleanText(entry && entry.title, 60, "应急处置任务"),
      score: score,
      grade: cleanText(entry && entry.grade, 4, "B"),
      elapsedSec: Math.max(0, Math.round(Number(entry && entry.elapsedSec) || 0)),
      errorCount: Math.max(0, Math.round(Number(entry && entry.errorCount) || 0)),
      timestamp: new Date().toISOString()
    });
    if (stats.history.length > 12) {
      stats.history.length = 12;
    }
    return saveGameStats(stats);
  }

  window.ALPlantStore = {
    sanitizeStateSnapshot: sanitizeStateSnapshot,
    createDefaultRecord: createDefaultRecord,
    getInitialRecordSync: getInitialRecordSync,
    loadSavedState: loadSavedState,
    saveSavedState: saveSavedState,
    loadGameStats: loadGameStats,
    saveGameStats: saveGameStats,
    recordGameRoundResult: recordGameRoundResult
  };
})();
