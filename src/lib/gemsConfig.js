export const GEMS_CONFIG_KEY = "gems_config";
export const MARKET_BRIEF_GEM_KEY = "marketBrief";
export const MARKET_BRIEF_GEM_LABEL = "מבזק בוקר/ערב";
export const MARKET_BRIEF_GEM_URL = "https://gemini.google.com/gem/efb7637a12d6";

// Unified "main summarizer" Gem — one gateway returning ymd_summary_v2 for every video type.
// Opens the Gemini app (not a /gem/ URL); the user can still override it via "ערוך URL".
// (The earlier /customize/skills/d/... link opened the Skill *editor*, so it is not used.)
export const SUMMARY_V2_GEM_KEY = "summaryV2";
export const SUMMARY_V2_GEM_LABEL = "מסכם סרטונים ראשי";
export const SUMMARY_V2_GEM_URL = "https://gemini.google.com/app?usp=sharing";

export const GEM_STORAGE_KEYS = {
  general: "gemUrl.general",
  political: "gemUrl.political",
  market: "gemUrl.market",
  technical: "gemUrl.technical",
  fundamental: "gemUrl.fundamental",
  appBuilder: "gemUrl.appBuilder",
  macro: "gemUrl.macro",
  news: "gemUrl.news",
  dayTrading: "gemUrl.dayTrading",
  marketBrief: "gemUrl.marketBrief",
  summaryV2: "gemUrl.summaryV2",
};

export const defaultGems = {
  fundamental: "https://gemini.google.com/gem/593021ea2734",
  appBuilder: "https://gemini.google.com/gem/c195e8991418",
  political: "https://gemini.google.com/gem/99b982aa44b6",
  general: "",
  market: "",
  technical: "",
  macro: "https://gemini.google.com/gem/a2df68e4d52b",
  news: "https://gemini.google.com/gem/0e687d497bd3",
  dayTrading: "", // TODO: add Gemini GEM URL (TJS מסחר יומי) when ready
  marketBrief: MARKET_BRIEF_GEM_URL,
  summaryV2: SUMMARY_V2_GEM_URL,
};

function normalizeGemUrl(url) {
  const value = String(url || "").trim();
  if (!value) return "";

  try {
    const parsed = new URL(value);
    if (parsed.hostname === "gemini.google.com" && parsed.pathname.startsWith("/gem/")) {
      parsed.searchParams.delete("usp");
      return parsed.toString().replace(/\?$/, "");
    }
  } catch {}

  return value;
}

export function isGeminiGemUrl(url) {
  const value = String(url || "").trim();
  if (!value) return false;
  try {
    const parsed = new URL(value);
    // Gems live under /gem/; the unified summarizer opens the plain Gemini app (/app).
    return parsed.hostname === "gemini.google.com"
      && (parsed.pathname.startsWith("/gem/") || parsed.pathname === "/app");
  } catch {
    return false;
  }
}

function readLegacyConfig() {
  try {
    const parsed = JSON.parse(localStorage.getItem(GEMS_CONFIG_KEY) || "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function getGemConfigSnapshot() {
  const legacy = readLegacyConfig();
  const snapshot = {};

  Object.entries(GEM_STORAGE_KEYS).forEach(([key, storageKey]) => {
    let value = "";

    try {
      value = localStorage.getItem(storageKey) || "";
    } catch {
      value = "";
    }

    if (!value && typeof legacy[key] === "string") {
      value = legacy[key];
    }

    // Drop the earlier wrong default (a Skill-editor link) so the corrected default applies.
    if (key === "summaryV2" && value.includes("/customize/skills/")) value = "";

    snapshot[key] = normalizeGemUrl(value || defaultGems[key] || "");
  });

  return snapshot;
}

export function saveGemConfigSnapshot(nextConfig) {
  const current = getGemConfigSnapshot();
  const merged = {
    ...current,
    ...(nextConfig && typeof nextConfig === "object" ? nextConfig : {}),
  };

  const normalized = Object.fromEntries(
    Object.keys({ ...defaultGems, ...merged }).map((key) => [key, normalizeGemUrl(merged[key] || "")])
  );

  try {
    localStorage.setItem(GEMS_CONFIG_KEY, JSON.stringify(normalized));
  } catch {}

  Object.entries(GEM_STORAGE_KEYS).forEach(([key, storageKey]) => {
    try {
      localStorage.setItem(storageKey, normalized[key] || "");
    } catch {}
  });

  return normalized;
}

export function setGemUrl(key, url) {
  return saveGemConfigSnapshot({ [key]: url });
}

export function getGemUrl(key) {
  const snapshot = getGemConfigSnapshot();
  return normalizeGemUrl(snapshot[key] || "");
}

export function openGeminiGemUrl(url) {
  const normalized = normalizeGemUrl(url);
  if (!normalized || !isGeminiGemUrl(normalized)) return false;
  try {
    // With noopener, browsers may intentionally return null even when the tab
    // opened successfully. Treat a completed safe open call as success instead
    // of reporting a false failure from the missing WindowProxy handle.
    window.open(normalized, "_blank", "noopener,noreferrer");
    return true;
  } catch {
    return false;
  }
}
