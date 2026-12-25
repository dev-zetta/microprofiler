// SPDX-License-Identifier: MIT
import type { Profiler } from "./profiler.ts";
import type { SupportTraceLease } from "./types.ts";

export const SUPPORT_TRACE_MAX_LEASE_MS = 10_000;
export const SUPPORT_TRACE_LEASE_HISTORY_LIMIT = 256;

export type SupportTraceTimer = ReturnType<typeof setTimeout> | number;

export interface SupportTraceLeaseOptions {
  readonly now?: () => number;
  readonly schedule?: (callback: () => void, milliseconds: number) => SupportTraceTimer;
  readonly cancel?: (timer: SupportTraceTimer) => void;
}

export interface SupportTraceLeaseController {
  start(lease: unknown): boolean;
  stop(leaseId: unknown): boolean;
  current(): SupportTraceLease | null;
  dispose(): void;
}

export function isSupportTraceLeaseId(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{32,64}$/.test(value);
}

export function isSupportTraceLease(value: unknown, now = Date.now()): value is SupportTraceLease {
  if (!value || typeof value !== "object" || Array.isArray(value) || !Number.isFinite(now)) {
    return false;
  }
  const lease = value as Record<string, unknown>;
  return (
    Object.keys(lease).length === 2 &&
    Object.hasOwn(lease, "leaseId") &&
    Object.hasOwn(lease, "expiresAtEpochMs") &&
    isSupportTraceLeaseId(lease.leaseId) &&
    typeof lease.expiresAtEpochMs === "number" &&
    Number.isSafeInteger(lease.expiresAtEpochMs) &&
    lease.expiresAtEpochMs > now &&
    lease.expiresAtEpochMs - now <= SUPPORT_TRACE_MAX_LEASE_MS
  );
}

/** One owner in the actual profiled thread. It never clears data or infers another thread's state. */
export function createSupportTraceLeaseController(
  profiler: Profiler,
  options: SupportTraceLeaseOptions = {},
): SupportTraceLeaseController {
  const now = options.now ?? Date.now;
  const schedule: (callback: () => void, milliseconds: number) => SupportTraceTimer =
    options.schedule ?? setTimeout;
  const cancel: (timer: SupportTraceTimer) => void =
    options.cancel ?? ((timer) => clearTimeout(timer as ReturnType<typeof setTimeout>));
  const used = new Set<string>();
  let disposed = false;
  let active: {
    lease: SupportTraceLease;
    prior: { enabled: boolean; paused: boolean };
    timer: SupportTraceTimer | null;
  } | null = null;
  const restore = () => {
    const previous = active;
    if (!previous) return;
    active = null;
    if (previous.timer !== null) cancel(previous.timer);
    profiler.setEnabled(previous.prior.enabled);
    if (previous.prior.paused) profiler.pause();
    else profiler.resume();
  };
  const expire = () => {
    if (active && now() >= active.lease.expiresAtEpochMs) restore();
  };
  return {
    start(value) {
      if (disposed) return false;
      expire();
      if (!isSupportTraceLease(value, now())) return false;
      if (active) {
        return (
          active.lease.leaseId === value.leaseId &&
          active.lease.expiresAtEpochMs === value.expiresAtEpochMs
        );
      }
      if (used.has(value.leaseId) || used.size >= SUPPORT_TRACE_LEASE_HISTORY_LIMIT) return false;
      const state = profiler.state();
      const owned = {
        lease: Object.freeze({ ...value }),
        prior: { enabled: state.enabled, paused: state.paused },
        timer: null as SupportTraceTimer | null,
      };
      used.add(value.leaseId);
      active = owned;
      try {
        profiler.setEnabled(true);
        profiler.resume();
        owned.timer = schedule(() => {
          if (active === owned) restore();
        }, value.expiresAtEpochMs - now());
      } catch {
        restore();
        return false;
      }
      return active === owned;
    },
    stop(leaseId) {
      if (disposed || !isSupportTraceLeaseId(leaseId)) return false;
      expire();
      if (!active) return used.has(leaseId);
      if (active.lease.leaseId !== leaseId) return false;
      restore();
      return true;
    },
    current() {
      expire();
      return active?.lease ?? null;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      restore();
    },
  };
}
