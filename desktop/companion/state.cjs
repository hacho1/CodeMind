const sizes = {
  small: { width: 208, height: 214 },
  medium: { width: 242, height: 252 },
  large: { width: 280, height: 294 },
};
const defaultSettings = {
  enabled: false, alwaysOnTop: false, size: "medium", bubble: true, importantOnly: false,
  paused: false, animate: true, reducedMotion: false, position: null, appearance: null,
};
const count = (value) => Number.isSafeInteger(value) ? Math.min(999, Math.max(0, value)) : 0;
const uuid = (value) => typeof value === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
const hash = (value) => typeof value === "string" && /^[0-9a-f]{64}$/.test(value);

function normalSettings(value = {}) {
  const settings = { ...defaultSettings };
  if (!value || typeof value !== "object") return settings;
  for (const key of Object.keys(settings)) {
    if (typeof defaultSettings[key] === "boolean" && typeof value[key] === "boolean") settings[key] = value[key];
  }
  if (typeof value.size === "string" && Object.hasOwn(sizes, value.size)) settings.size = value.size;
  const point = value.position;
  if (point && [point.x, point.y].every((number) => Number.isSafeInteger(number) && Math.abs(number) < 100_000)) {
    settings.position = { x: point.x, y: point.y };
  }
  const skin = value.appearance;
  if (skin && hash(skin.key) && (skin.mode === "image" || skin.mode === "sheet")) {
    settings.appearance = { key: skin.key, mode: skin.mode };
  }
  return settings;
}

function clampBounds(position, area, size) {
  const width = Math.min(size.width, area.width);
  const height = Math.min(size.height, area.height);
  const x = position?.x ?? area.x + area.width - width - 18;
  const y = position?.y ?? area.y + area.height - height - 18;
  return { x: Math.max(area.x, Math.min(x, area.x + area.width - width)),
    y: Math.max(area.y, Math.min(y, area.y + area.height - height)), width, height };
}

function selectState(projectId, facts, now) {
  const contract = facts?.contract;
  const at = Number.isSafeInteger(facts?.at) && facts.at <= now ? facts.at : now;
  const id = uuid(contract?.id) && Number.isSafeInteger(contract.revision) && contract.revision > 0 ? contract.id : null;
  const revision = id ? contract.revision : null;
  const fingerprint = id && hash(contract.fingerprint) ? contract.fingerprint : null;
  const exception = Boolean(fingerprint && contract.exception && !contract.stale);
  const missing = count(contract?.missingTests);
  const fresh = Boolean(facts?.ready && (contract?.stale ? false : fingerprint));
  const describe = (state, reason, view, alerts = 0, arenaId = null) => ({
    state, reason, at, alerts, missing, fresh, exception, projectId, contractId: id, revision, fingerprint, view, arenaId,
  });
  if (!projectId || !facts?.ready) return selectDisconnected(projectId, at, projectId ? "unavailable" : "closed");
  const architecture = count(facts.architecture);
  if (fresh && contract.failed) return describe("violation", contract.boundaryFailed ? "boundary" : "failed", "contracts", count(contract.failed));
  if (architecture) return describe("violation", "architecture", "architecture", architecture);
  if (facts.running) return describe("verifying", "verifying", id ? "verification" : "verify", missing);
  if (contract?.stale) return describe("attention", "stale", "verification", 1);
  if (missing) return describe("attention", "missing-tests", "verification", missing);
  if (exception) return describe("attention", "exception", "verification", 1);
  if (contract?.manual) return describe("attention", "manual", "verification", count(contract.manual));
  if (contract?.status === "draft") return describe("attention", "approval", "contracts", 1);
  if (contract?.status === "approved") return describe("attention", "activation", "contracts", 1);
  if (fresh && uuid(facts.review?.id) && ["waiting", "published"].includes(facts.review.phase)) {
    return describe("reviewing", facts.review.phase === "published" ? "published" : "review-waiting", "arena", 0, facts.review.id);
  }
  if (fresh && contract.verified) return describe("verified", contract.accepted ? "accepted" : "decision", "verification");
  if (facts.task && facts.activity) return describe("working", "activity", "workflow");
  if (id) return describe("attention", "incomplete", "verification", 1);
  return describe("idle", facts.task ? "task" : "idle", facts.task ? "tasks" : "overview");
}

function selectDisconnected(projectId, at, reason) {
  return { state: "disconnected", reason, at, projectId, contractId: null, revision: null, fingerprint: null,
    alerts: 0, missing: 0, fresh: false, exception: false, view: "overview", arenaId: null };
}

function notifications() {
  const recent = new Map();
  let last = null;
  let projectId;
  return (status, settings, now) => {
    if (projectId !== status.projectId) {
      recent.clear();
      last = null;
      projectId = status.projectId;
    }
    const key = JSON.stringify([status.projectId, status.contractId, status.revision, status.reason, status.alerts, status.exception]);
    const changed = key !== last;
    last = key;
    const important = ["violation", "attention"].includes(status.state) || status.reason === "decision" || status.reason === "published";
    if (!changed || settings.paused || settings.importantOnly && !important || now - (recent.get(key)?.at ?? -Infinity) < 20_000) {
      return { show: false, history: [...recent.values()].reverse() };
    }
    recent.delete(key);
    recent.set(key, { state: status.state, reason: status.reason, alerts: status.alerts, exception: status.exception, at: now });
    if (recent.size > 12) recent.delete(recent.keys().next().value);
    return { show: settings.bubble, history: [...recent.values()].reverse() };
  };
}

module.exports = { clampBounds, normalSettings, notifications, selectState, sizes };
