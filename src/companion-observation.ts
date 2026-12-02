import type { Arena } from "./arena.ts";
import type { Contracts } from "./contracts.ts";
import { architectureReport } from "./inspection.ts";
import { agentActivity } from "./state.ts";
import type { Verification } from "./verification.ts";
import type { Workspace } from "./workspace.ts";

const refreshInterval = 7_000;
const activityWindow = 24_000;

export function companionObserver(workspace: Workspace, contracts: Contracts, verification: Verification, arena: Arena) {
  let cache: { key: string; at: number; value: ReturnType<Verification["companionStatus"]> | null; architecture: number } | undefined;
  return (guardianRunning: boolean, guardianBaselineAt?: string) => {
    const at = Date.now();
    const status = workspace.status;
    const index = workspace.current;
    if (status.state !== "ready" || !index) return { ready: false, at };
    const store = contracts.store;
    const head = contracts.list({ limit: 1, activeOnly: true }).items[0] ??
      contracts.list({ limit: 12 }).items.find(({ status }) => status !== "cancelled");
    const key = JSON.stringify([status.revision, status.freshness?.generation, head?.id, head?.version, guardianBaselineAt]);
    if (!cache || cache.key !== key || at - cache.at >= refreshInterval) {
      let value = null;
      try {
        if (head && head.status !== "draft") value = verification.companionStatus(head.id, head.revision, index);
      } catch { return { ready: false, at }; }
      const observed = guardianBaselineAt ? architectureReport(workspace, { limit: 1 }, index) : null;
      const architecture = observed?.compared && !observed.policyChanged ? observed.added.total : 0;
      if (workspace.status.state !== "ready" || workspace.status.revision !== status.revision ||
        workspace.status.freshness?.generation !== status.freshness?.generation) return { ready: false, at };
      cache = { key, at, value, architecture };
    }
    const { value, architecture } = cache;
    const inProgress = store.list("task", { filter: "in_progress", limit: 1 }).total > 0;
    const task = inProgress || store.list("task", { filter: "active", limit: 1 }).total > 0;
    const recent = (time?: string) => {
      const elapsed = at - Date.parse(time ?? "");
      return elapsed >= 0 && elapsed <= activityWindow;
    };
    const activity = inProgress && (recent(workspace.changes.at(-1)?.at) || agentActivity(workspace.root).calls.some((call) => call.status === "ok" && recent(call.at)));
    const review = value?.stamp.fingerprint && !value.stale && !value.running ? arena.companionStatus(value.stamp) : null;
    return { ready: true, at, task, activity, architecture, review,
      running: guardianRunning || Boolean(value?.running),
      contract: head ? { id: head.id, revision: head.revision, status: head.status, fingerprint: value?.stamp.fingerprint ?? null,
        reportId: value?.stamp.reportId ?? null, stale: value?.stale ?? false, failed: value?.failed ?? 0,
        boundaryFailed: value?.boundaryFailed ?? false, missingTests: value?.missingTests ?? 0, manual: value?.manual ?? 0,
        verified: value?.verified ?? false, accepted: value?.accepted ?? false, exception: value?.exception ?? false } : null };
  };
}
