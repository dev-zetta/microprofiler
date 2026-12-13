// SPDX-License-Identifier: MIT
import { bestClockAlignment, type ClockSyncSample } from "../clock-sync.ts";
import {
  PROFILE_IPC_VERSION,
  PROFILE_RETENTION_MS,
  PROFILE_TIMEOUT_MS,
  type ProfileRequest,
  type ProfileResponse,
  profileNowUs,
} from "../lane.ts";
import { mergeProfileCapture } from "../profiler.ts";
import { connectProfilerWorker, type ProfilerWorkerConnection } from "../transport.ts";
import type {
  ProfilerCaptureMetadata,
  ProfilerContextSnapshot,
  ProfilerEvent,
  ProfilerSnapshot,
} from "../types.ts";

export type ProfileSaveResult =
  | { readonly ok: true; readonly files?: { readonly html: string; readonly trace: string } }
  | { readonly ok: false; readonly message: string };

export interface MicroProfilerBridge<TRemoteLane extends string = "host" | "authority"> {
  readonly profileLocal: (request: ProfileRequest) => ProfileResponse;
  readonly profileRemote?: (
    target: TRemoteLane,
    request: ProfileRequest,
  ) => Promise<ProfileResponse>;
  readonly saveProfile?: (snapshot: ProfilerSnapshot) => Promise<ProfileSaveResult>;
  readonly profileRefreshTiming?: (ms: number) => void;
}

export interface MicroProfilerCaptureOptions<TRemoteLane extends string = "host" | "authority"> {
  readonly localLaneId?: string;
  readonly remoteLanes?: readonly TRemoteLane[];
  readonly reconnectLanes?: readonly TRemoteLane[];
  readonly lateRecoveryLanes?: readonly TRemoteLane[];
  readonly maxWorkers?: number;
  readonly timeoutMs?: number;
  readonly retentionMs?: number;
  readonly metadata?: ProfilerCaptureMetadata;
}

export class MicroProfilerCaptureClient<TRemoteLane extends string = "host" | "authority"> {
  readonly session = crypto.randomUUID();
  readonly desktop: MicroProfilerBridge<TRemoteLane>;
  readonly #localLaneId: string;
  readonly #remoteLanes: readonly TRemoteLane[];
  readonly #reconnectLanes: ReadonlySet<TRemoteLane>;
  readonly #lateRecoveryLanes: ReadonlySet<TRemoteLane>;
  readonly #maxWorkers: number;
  readonly #timeoutMs: number;
  readonly #retentionMs: number;
  readonly #metadata: ProfilerCaptureMetadata;
  #sequence = 0;
  #startedUs = profileNowUs();
  #active = true;
  #attached: Set<string>;
  #expected: string[];
  #fragments = new Map<
    string,
    { context: ProfilerContextSnapshot; events: Map<number, ProfilerEvent>; lastUs: number }
  >();
  #frozen?: ProfilerSnapshot;
  #workers = new Map<string, ProfilerWorkerConnection>();

  constructor(
    desktop: MicroProfilerBridge<TRemoteLane>,
    options: MicroProfilerCaptureOptions<TRemoteLane> = {},
  ) {
    this.desktop = desktop;
    this.#localLaneId = options.localLaneId ?? "renderer";
    const defaultRemotes = (
      desktop.profileRemote ? ["authority", "host"] : []
    ) as unknown as readonly TRemoteLane[];
    this.#remoteLanes = options.remoteLanes ?? defaultRemotes;
    this.#reconnectLanes = new Set(
      options.reconnectLanes ??
        (this.#remoteLanes.filter((lane) => lane === "authority") as TRemoteLane[]),
    );
    this.#lateRecoveryLanes = new Set(
      options.lateRecoveryLanes ??
        (this.#remoteLanes.filter((lane) => lane === "authority") as TRemoteLane[]),
    );
    this.#maxWorkers = options.maxWorkers ?? 8;
    this.#timeoutMs = options.timeoutMs ?? PROFILE_TIMEOUT_MS;
    this.#retentionMs = options.retentionMs ?? PROFILE_RETENTION_MS;
    this.#metadata = options.metadata ?? {};
    this.#attached = new Set<string>([this.#localLaneId]);
    this.#expected = [this.#localLaneId, ...this.#remoteLanes];
  }

  refreshTiming(ms: number): void {
    this.desktop.profileRefreshTiming?.(ms);
  }

  /** Attach a Web Worker lane via dedicated MessagePort transport. */
  async attachWorker(id: string, worker: Worker): Promise<void> {
    if (
      !this.#active ||
      this.#workers.has(id) ||
      this.#expected.includes(id) ||
      this.#workers.size >= this.#maxWorkers
    ) {
      throw new Error("Invalid profiler worker lane");
    }
    const connection = connectProfilerWorker(id, worker, this.session, {
      timeoutMs: this.#timeoutMs,
      autoSynchronize: false,
    });
    this.#workers.set(id, connection);
    this.#expected.push(id);
    try {
      await connection.synchronize();
      if (this.#active) await connection.control("live");
    } catch {
      connection.close();
      this.#workers.delete(id);
    }
  }

  async #bounded<T>(result: Promise<T>): Promise<T | undefined> {
    let timer: ReturnType<typeof setTimeout> | number | undefined;
    try {
      return await Promise.race([
        result.catch(() => undefined),
        new Promise<undefined>((resolve) => {
          timer = globalThis.setTimeout(resolve, this.#timeoutMs);
        }),
      ]);
    } finally {
      if (timer !== undefined) globalThis.clearTimeout(timer as number);
    }
  }

  async #request(
    lane: string,
    action: ProfileRequest["action"],
    fields: Pick<ProfileRequest, "fromUs" | "offsetUs" | "uncertaintyUs"> = {},
  ): Promise<ProfileResponse | undefined> {
    const request: ProfileRequest = {
      version: PROFILE_IPC_VERSION,
      session: this.session,
      requestId: ++this.#sequence,
      action,
      ...fields,
    };
    let reply: ProfileResponse | undefined;
    if (lane === this.#localLaneId) {
      reply = this.desktop.profileLocal(request);
    } else if (this.desktop.profileRemote) {
      reply = await this.#bounded(
        this.desktop.profileRemote(lane as TRemoteLane, request),
      );
    }
    return reply?.status === "ok" &&
      reply.session === this.session &&
      reply.requestId === request.requestId
      ? reply
      : undefined;
  }

  async #attach(lane: TRemoteLane): Promise<void> {
    if (!this.desktop.profileRemote) return;
    const samples: ClockSyncSample[] = [];
    for (let index = 0; index < 3 && this.#active; index += 1) {
      const clientSendUs = profileNowUs();
      const reply = await this.#request(lane, "clock");
      if (!reply || reply.nowUs === undefined) break;
      samples.push({
        clientSendUs,
        clientReceiveUs: profileNowUs(),
        remoteReceiveUs: reply.nowUs,
        remoteSendUs: reply.nowUs,
      });
    }
    const clock = bestClockAlignment(samples);
    if (!this.#active || !clock) return;
    if (
      await this.#request(lane, "start", {
        offsetUs: clock.offsetUs,
        uncertaintyUs: clock.uncertaintyUs,
      })
    ) {
      this.#attached.add(lane);
    }
  }

  async start(): Promise<void> {
    await Promise.all([
      this.#request(this.#localLaneId, "start"),
      ...this.#remoteLanes.map((lane) => this.#attach(lane)),
    ]);
  }

  async clear(): Promise<void> {
    const allLanes = [this.#localLaneId, ...this.#remoteLanes];
    this.#fragments.clear();
    this.#frozen = undefined;
    this.#startedUs = profileNowUs();
    await Promise.all([
      ...allLanes.map((lane) => this.#request(lane, "clear")),
      ...[...this.#workers.values()].map((connection) =>
        this.#bounded(connection.control("clear")),
      ),
    ]);
  }

  async resume(): Promise<void> {
    const allLanes = [this.#localLaneId, ...this.#remoteLanes];
    this.#frozen = undefined;
    await Promise.all([
      ...allLanes.map((lane) => this.#request(lane, "resume")),
      ...[...this.#workers.values()].map((connection) =>
        this.#bounded(connection.control("resume")),
      ),
    ]);
  }

  async close(): Promise<void> {
    const allLanes = [this.#localLaneId, ...this.#remoteLanes];
    this.#active = false;
    this.#fragments.clear();
    this.#frozen = undefined;
    for (const worker of this.#workers.values()) worker.close();
    this.#workers.clear();
    await Promise.all(allLanes.map((lane) => this.#request(lane, "stop")));
  }

  async snapshot(freeze = false, reason = "manual"): Promise<ProfilerSnapshot> {
    if (this.#frozen) return this.#frozen;
    const nowUs = profileNowUs();
    if (!freeze) {
      for (const lane of this.#reconnectLanes) {
        if (!this.#attached.has(lane)) await this.#attach(lane);
      }
    }
    const read = (lane: string) => {
      const cached = this.#fragments.get(lane);
      return !freeze && cached && cached.lastUs >= nowUs - this.#retentionMs * 1_000
        ? { fromUs: cached.lastUs - 250_000 }
        : {};
    };
    const allLanes = [this.#localLaneId, ...this.#remoteLanes];
    const replies = await Promise.all([
      ...allLanes.map(async (lane) => {
        const fragment = (await this.#request(lane, freeze ? "pause" : "snapshot", read(lane)))
          ?.snapshot;
        return fragment ? [fragment] : [];
      }),
      ...[...this.#workers].map(
        async ([id, worker]) =>
          (await this.#bounded(
            (async () => {
              if (freeze) await worker.control("pause");
              return worker.snapshot(read(id));
            })(),
          )) ?? [],
      ),
    ]);
    const contexts = replies.flat().map((context) => {
      if (freeze) return context;
      const id = context.context.id;
      const events = this.#fragments.get(id)?.events ?? new Map<number, ProfilerEvent>();
      for (const event of context.events) events.set(event.sequence, event);
      const oldestUs = nowUs - this.#retentionMs * 1_000;
      for (const [sequence, event] of events) {
        if (event.timestampUs + (event.kind === "span" ? event.durationUs : 0) < oldestUs) {
          events.delete(sequence);
        }
      }
      while (events.size > context.retainedCapacity) {
        events.delete(events.keys().next().value!);
      }
      const lastUs = Math.max(context.captureEndUs ?? 0, this.#fragments.get(id)?.lastUs ?? 0);
      this.#fragments.set(id, { context, events, lastUs });
      return {
        ...context,
        events: [...events.values()],
        captureStartUs: undefined,
        captureEndUs: undefined,
      };
    });
    const snapshot = mergeProfileCapture(
      this.session,
      this.#startedUs,
      freeze,
      contexts,
      this.#expected,
      freeze ? reason : "live",
      this.#metadata,
    );
    if (freeze) this.#frozen = snapshot;
    return snapshot;
  }

  async exportSnapshot(): Promise<ProfilerSnapshot> {
    const frozen = await this.snapshot(true, "export");
    const allLanes = [this.#localLaneId, ...this.#remoteLanes];
    const missing = allLanes.filter((lane) => frozen.incompleteContexts.includes(lane));
    if (!missing.length) return frozen;
    const recovered = await Promise.all(
      missing.map(async (lane) => {
        const deadline = performance.now() + 2_000;
        do {
          const reply = await this.#request(lane, "snapshot");
          if (reply?.paused === true && reply.snapshot) return [reply.snapshot];
          if (!this.#lateRecoveryLanes.has(lane as TRemoteLane)) break;
          await new Promise((resolve) => setTimeout(resolve, 100));
        } while (this.#active && performance.now() < deadline);
        return [];
      }),
    );
    if (!recovered.some((rows) => rows.length > 0)) return frozen;
    this.#frozen = mergeProfileCapture(
      this.session,
      this.#startedUs,
      true,
      [...frozen.contexts, ...recovered.flat()],
      this.#expected,
      String(frozen.metadata.captureReason ?? "export"),
      this.#metadata,
    );
    return this.#frozen;
  }
}

export { MicroProfilerCaptureClient as MicroProfilerCapture };
