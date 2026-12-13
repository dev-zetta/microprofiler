// SPDX-License-Identifier: MIT
import { redactProfilerFields } from "./logger.ts";
import { createProfiler, type Profiler } from "./profiler.ts";
import type {
  ProfilerContext,
  ProfilerContextSnapshot,
  ProfilerLogLevel,
  ProfilerSnapshot,
} from "./types.ts";

export const PROFILE_IPC_VERSION = 1;
export const PROFILE_RETENTION_MS = 30_000;
export const PROFILE_CAPACITY = 65_536;
export const PROFILE_TIMEOUT_MS = 500;
export const PROFILE_REFRESH_MS = 250;

export type ProfileAction =
  | "clock"
  | "start"
  | "pause"
  | "resume"
  | "clear"
  | "snapshot"
  | "stop";

export interface ProfileRequest {
  version: typeof PROFILE_IPC_VERSION;
  action: ProfileAction;
  session: string;
  requestId: number;
  offsetUs?: number;
  uncertaintyUs?: number;
  fromUs?: number;
}

export interface ProfileResponse {
  version: typeof PROFILE_IPC_VERSION;
  session: string;
  requestId: number;
  status: "ok" | "unavailable";
  nowUs?: number;
  paused?: boolean;
  snapshot?: ProfilerContextSnapshot;
}

export const profileNowUs = (): number => (performance.timeOrigin + performance.now()) * 1_000;

const VALID_ACTIONS: readonly string[] = [
  "clock",
  "start",
  "pause",
  "resume",
  "clear",
  "snapshot",
  "stop",
];

export function readProfileRequest(value: unknown): ProfileRequest | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const request = value as ProfileRequest;
  if (
    request.version !== PROFILE_IPC_VERSION ||
    !VALID_ACTIONS.includes(request.action) ||
    typeof request.session !== "string" ||
    !/^[a-zA-Z0-9-]{1,64}$/.test(request.session) ||
    !Number.isSafeInteger(request.requestId) ||
    request.requestId < 1
  ) {
    return null;
  }
  const allowed = ["version", "action", "session", "requestId"];
  if (request.action === "start") {
    allowed.push("offsetUs", "uncertaintyUs");
    if (
      request.offsetUs !== undefined &&
      (!Number.isFinite(request.offsetUs) || Math.abs(request.offsetUs) > 60_000_000)
    ) {
      return null;
    }
    if (
      request.uncertaintyUs !== undefined &&
      (!Number.isFinite(request.uncertaintyUs) || request.uncertaintyUs < 0)
    ) {
      return null;
    }
  }
  if (request.action === "snapshot") {
    allowed.push("fromUs");
    if (request.fromUs !== undefined && !Number.isFinite(request.fromUs)) return null;
  }
  return Object.keys(request).every((key) => allowed.includes(key)) ? request : null;
}

export function isProfileExport(
  value: unknown,
  maxContexts = 16,
  maxEventsPerContext = PROFILE_CAPACITY,
): value is ProfilerSnapshot {
  const snapshot = value as ProfilerSnapshot | null;
  return (
    !!snapshot &&
    snapshot.schemaVersion === 1 &&
    snapshot.paused === true &&
    typeof snapshot.sessionId === "string" &&
    /^[a-zA-Z0-9-]{1,64}$/.test(snapshot.sessionId) &&
    Number.isFinite(snapshot.captureStartUs) &&
    Number.isFinite(snapshot.captureEndUs) &&
    Array.isArray(snapshot.contexts) &&
    snapshot.contexts.length <= maxContexts &&
    Array.isArray(snapshot.incompleteContexts) &&
    snapshot.incompleteContexts.length <= maxContexts &&
    snapshot.contexts.every(
      (context) =>
        context &&
        Array.isArray(context.events) &&
        context.events.length <= maxEventsPerContext,
    )
  );
}

export type ProfileLaneFields = Readonly<Record<string, number | boolean | string>>;
export type ProfileLaneSpan = readonly [Profiler, number];
export type ProfileLaneContext = Omit<ProfilerContext, "clockOffsetUs" | "clockUncertaintyUs">;

/**
 * Lazy, zero-overhead-when-inactive recorder bound to one process or worker lane.
 * Inactive lanes do not allocate ring buffers, take timestamps, or retain gameplay objects.
 */
export class ProfileLane {
  #recorder?: Profiler;
  #recording = false;
  #captureBoundary = 0;
  #sequence = 0;
  #frameId?: number;
  readonly context: ProfileLaneContext;
  readonly capacity: number;

  constructor(context: ProfileLaneContext, capacity = PROFILE_CAPACITY) {
    this.context = context;
    this.capacity = capacity;
  }

  get recording(): boolean {
    return this.#recording;
  }

  get session(): string | undefined {
    return this.#recorder?.sessionId;
  }

  request(request: ProfileRequest): ProfileResponse {
    const reply: ProfileResponse = {
      version: PROFILE_IPC_VERSION,
      requestId: request.requestId,
      session: request.session,
      status: "ok",
    };
    if (request.action === "clock") return { ...reply, nowUs: profileNowUs() };
    if (request.action === "start") {
      if (this.session !== request.session) {
        this.#recorder = createProfiler({
          context: {
            ...this.context,
            clockOffsetUs: request.offsetUs,
            clockUncertaintyUs: request.uncertaintyUs,
          },
          sessionId: request.session,
          capacity: this.capacity,
          retentionMs: PROFILE_RETENTION_MS,
        });
        this.#sequence = 0;
        this.#frameId = undefined;
        this.#recording = true;
      }
      return reply;
    }
    const recorder = this.#recorder;
    if (!recorder || recorder.sessionId !== request.session) {
      return { ...reply, status: "unavailable" };
    }
    switch (request.action) {
      case "pause":
        recorder.pause();
        this.#frameId = undefined;
        this.#captureBoundary += 1;
        this.#recording = false;
        return { ...reply, paused: true, snapshot: recorder.contextSnapshot() };
      case "resume":
        recorder.resume();
        this.#recording = true;
        break;
      case "clear":
        recorder.clear();
        this.#frameId = undefined;
        this.#captureBoundary += 1;
        break;
      case "snapshot":
        return {
          ...reply,
          paused: !this.#recording,
          snapshot: recorder.contextSnapshot({ fromUs: request.fromUs }),
        };
      case "stop":
        this.#recording = false;
        this.#recorder = undefined;
        this.#frameId = undefined;
        break;
    }
    return reply;
  }

  begin(category: string, name: string): ProfileLaneSpan | undefined {
    if (!this.#recording) return undefined;
    const recorder = this.#recorder!;
    return [recorder, recorder.begin(category, name, undefined, this.#frameId)];
  }

  end(span: ProfileLaneSpan | undefined): void {
    if (span && this.#recorder === span[0]) span[0].end(span[1]);
  }

  startFrame(): number | undefined {
    if (!this.#recording) return undefined;
    this.#frameId = ++this.#sequence;
    this.#recorder!.markFrame(this.#frameId, "start");
    return this.#frameId;
  }

  endFrame(frameId: number | undefined): void {
    if (frameId === undefined || frameId !== this.#frameId) return;
    if (this.#recording) this.#recorder!.markFrame(frameId, "end");
    this.#frameId = undefined;
  }

  isCurrentFrame(frameId: number | undefined): boolean {
    return this.#recording && frameId !== undefined && frameId === this.#frameId;
  }

  counter(category: string, name: string, value: number, unit: string): void {
    if (this.#recording && Number.isFinite(value)) {
      this.#recorder!.counter(category, name, value, unit, undefined, this.#frameId);
    }
  }

  startElapsed(): readonly [Profiler, number, number] | undefined {
    if (!this.#recording) return undefined;
    return [this.#recorder!, performance.now(), this.#captureBoundary];
  }

  endElapsed(
    start: readonly [Profiler, number, number] | undefined,
    category: string,
    name: string,
  ): void {
    if (
      start &&
      this.#recording &&
      start[0] === this.#recorder &&
      start[2] === this.#captureBoundary
    ) {
      this.counter(category, name, performance.now() - start[1], "ms");
    }
  }

  flow(
    phase: "start" | "end",
    scriptEpoch: number,
    revision: number,
    category = "snapshot",
    name = "Authority snapshot",
  ): void {
    if (
      this.#recording &&
      Number.isSafeInteger(scriptEpoch) &&
      Number.isSafeInteger(revision)
    ) {
      this.#recorder!.flow(
        phase,
        `${scriptEpoch}:${revision}`,
        category,
        name,
        undefined,
        this.#frameId,
      );
    }
  }

  log(level: ProfilerLogLevel, name: string, fields: ProfileLaneFields = {}): void {
    if (!this.#recording) return;
    const bounded = Object.fromEntries(
      Object.entries(fields)
        .slice(0, 12)
        .map(([key, value]) => [
          key.slice(0, 48),
          typeof value === "string" ? value.slice(0, 160) : value,
        ]),
    );
    this.#recorder!.log(level, name, redactProfilerFields(bounded));
  }
}
