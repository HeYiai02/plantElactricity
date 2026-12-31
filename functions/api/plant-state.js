const KV_KEY = "live_plant_state_v1";
const MAX_BODY_BYTES = 64 * 1024;

const JSON_HEADERS = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store, no-cache, must-revalidate",
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, PUT, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type"
};

const CABINET_SCHEMA = {
  G01: { truck: true, breaker: true, groundWire: true },
  G02: { truck: true },
  G03: { truck: true, breaker: true, earth: true },
  G04: { truck: true, breaker: true, earth: true },
  G05: { truck: true, breaker: true, earth: true },
  G06: { truck: true, breaker: true, earth: true },
  G07: { truck: true },
  G08: { truck: true, breaker: true, groundWire: true },
  G09: { truck: true },
  G10: { truck: true, breaker: true },
  G11: { truck: true, breaker: true, earth: true },
  G12: { truck: true, breaker: true, earth: true },
  G13: { truck: true, breaker: true, earth: true },
  G14: { truck: true, breaker: true, earth: true },
  G15: { truck: true },
  G16: { truck: true, breaker: true },
  G17: { truck: true, breaker: true, earth: true },
  G18: { truck: true, breaker: true, earth: true },
  G19: { truck: true, breaker: true, earth: true },
  G20: { truck: true, breaker: true, earth: true, decommissioned: true },
  G21: { truck: true },
  G22: { truck: true, breaker: true, groundWire: true },
  BH01: { truck: true },
  BH02: { truck: true, breaker: true },
  BH03: { truck: true, breaker: true },
  BH04: { truck: true },
  BH05: { truck: true, breaker: true },
  BH06: { truck: true, breaker: true },
  A01: { truck: true, breaker: true },
  B01: { truck: true, breaker: true },
  LV_TIE: { truck: true, breaker: true }
};

function jsonResponse(body, status) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: JSON_HEADERS
  });
}

function cleanText(val, maxLen, fallback) {
  if (typeof val !== "string") return fallback || "";
  const cleaned = val
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return fallback || "";
  return cleaned.slice(0, maxLen);
}

function validateAndSanitizeState(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "Invalid state object" };
  }
  if (!raw.cabinets || typeof raw.cabinets !== "object" || Array.isArray(raw.cabinets)) {
    return { ok: false, error: "Missing state.cabinets" };
  }

  const rawSrc = raw.sources && typeof raw.sources === "object" ? raw.sources : {};
  const sources = {
    SRC1: rawSrc.SRC1 !== undefined ? Boolean(rawSrc.SRC1) : true,
    SRC2: rawSrc.SRC2 !== undefined ? Boolean(rawSrc.SRC2) : true,
    SRC3: rawSrc.SRC3 !== undefined ? Boolean(rawSrc.SRC3) : true
  };

  const bztLink = raw.bztLink !== undefined ? Boolean(raw.bztLink) : true;
  const vsi1KeyHolder =
    raw.vsi1KeyHolder === "G04" || raw.vsi1KeyHolder === "G12" || raw.vsi1KeyHolder === "FREE"
      ? raw.vsi1KeyHolder
      : "G04";
  const vsiTransferMode =
    raw.vsiTransferMode === "continuous" ? "continuous" : "transfer";

  const cabinets = {};
  const ids = Object.keys(CABINET_SCHEMA);
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i];
    const spec = CABINET_SCHEMA[id];
    const srcCab = raw.cabinets[id];
    if (!srcCab || typeof srcCab !== "object") {
      return { ok: false, error: "Missing cabinet entry: " + id };
    }
    const entry = {};
    if (spec.truck) {
      entry.truck = srcCab.truck === "test" ? "test" : "work";
    }
    if (spec.breaker) {
      entry.breaker = srcCab.breaker === "closed" ? "closed" : "open";
    }
    if (spec.earth) {
      entry.earth = srcCab.earth === "closed" ? "closed" : "open";
    }
    if (spec.groundWire) {
      entry.groundWire = Boolean(srcCab.groundWire);
    }
    if (spec.decommissioned) {
      entry.truck = "test";
      entry.breaker = "open";
    }
    cabinets[id] = entry;
  }

  return {
    ok: true,
    state: {
      sources: sources,
      bztLink: bztLink,
      vsi1KeyHolder: vsi1KeyHolder,
      vsiTransferMode: vsiTransferMode,
      vsiRamp: { vsi1: null, vsi2: null },
      cabinets: cabinets
    }
  };
}

export async function onRequestOptions() {
  return new Response(null, {
    status: 204,
    headers: JSON_HEADERS
  });
}

export async function onRequestGet(context) {
  const kv = context && context.env ? context.env.PLANT_STATE_KV : null;
  if (!kv) {
    return jsonResponse(
      {
        ok: false,
        storage: "unavailable",
        error: "PLANT_STATE_KV binding is not configured"
      },
      503
    );
  }

  try {
    const raw = await kv.get(KV_KEY);
    if (!raw) {
      return jsonResponse({
        ok: true,
        storage: "cloudflare-kv",
        exists: false,
        record: null
      });
    }
    const parsed = JSON.parse(raw);
    return jsonResponse({
      ok: true,
      storage: "cloudflare-kv",
      exists: true,
      record: parsed
    });
  } catch (err) {
    return jsonResponse(
      {
        ok: false,
        storage: "cloudflare-kv",
        error: "Failed to read KV state"
      },
      500
    );
  }
}

export async function onRequestPut(context) {
  const kv = context && context.env ? context.env.PLANT_STATE_KV : null;
  if (!kv) {
    return jsonResponse(
      {
        ok: false,
        storage: "unavailable",
        error: "PLANT_STATE_KV binding is not configured"
      },
      503
    );
  }

  let rawText = "";
  try {
    rawText = await context.request.text();
  } catch (err) {
    return jsonResponse({ ok: false, error: "Unable to read request body" }, 400);
  }

  if (!rawText || rawText.length > MAX_BODY_BYTES) {
    return jsonResponse(
      {
        ok: false,
        error: "Payload empty or exceeds 64KB limit"
      },
      rawText && rawText.length > MAX_BODY_BYTES ? 413 : 400
    );
  }

  let body = null;
  try {
    body = JSON.parse(rawText);
  } catch (err) {
    return jsonResponse({ ok: false, error: "Malformed JSON body" }, 400);
  }

  const checked = validateAndSanitizeState(body && body.state);
  if (!checked.ok) {
    return jsonResponse({ ok: false, error: checked.error }, 400);
  }

  let prevVersion = 0;
  try {
    const existingRaw = await kv.get(KV_KEY);
    if (existingRaw) {
      const existingObj = JSON.parse(existingRaw);
      if (existingObj && Number.isFinite(Number(existingObj.version))) {
        prevVersion = Math.max(0, Math.floor(Number(existingObj.version)));
      }
    }
  } catch (err) {
    prevVersion = 0;
  }

  const record = {
    version: prevVersion + 1,
    updatedAt: new Date().toISOString(),
    updatedBy: cleanText(body.updatedBy, 32, "现场值班员"),
    note: cleanText(body.note, 140, ""),
    isDefault: false,
    state: checked.state
  };

  try {
    await kv.put(KV_KEY, JSON.stringify(record));
    return jsonResponse({
      ok: true,
      storage: "cloudflare-kv",
      exists: true,
      record: record
    });
  } catch (err) {
    return jsonResponse(
      {
        ok: false,
        storage: "cloudflare-kv",
        error: "Failed to persist KV state"
      },
      500
    );
  }
}
