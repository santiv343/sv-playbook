import { appEventSchema, type AppEvent } from "@sv-playbook/contracts/events";

// Resumable application event stream client (PKG-022). Fetch-based (native
// EventSource cannot send headers, which the session authorizer may need and
// which fixed backoff requires) with:
// - reconnect with exponential backoff (capped), resuming from the durable
//   sequence via Last-Event-ID;
// - client-side dedup by sequence (the server resumes from the cursor, but a
//   replayed boundary event is still filtered);
// - an honest connection status: `degraded` while reconnecting,
//   `unavailable` when unauthorized or out of attempts — never reported as
//   connected/success;
// - keepalive comments are consumed and ignored: they never count as product
//   progress (lastEventSequence/lastEventAt only move on real events).
export type EventConnectionStatus =
  | "connecting"
  | "connected"
  | "degraded"
  | "unavailable"
  | "closed";

export interface EventStreamBackoff {
  readonly initialMs: number;
  readonly maxMs: number;
  readonly maxAttempts: number;
}

export interface EventStreamClientOptions {
  readonly url: string;
  readonly fetchFn?: typeof fetch;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly backoff?: EventStreamBackoff;
  readonly onEvent?: (event: AppEvent) => void;
  readonly onStatusChange?: (status: EventConnectionStatus) => void;
}

export interface EventStreamClient {
  start(): void;
  stop(): Promise<void>;
  readonly status: EventConnectionStatus;
  readonly lastEventSequence: number;
  readonly lastEventAt: number | null;
  readonly duplicateCount: number;
}

const DEFAULT_BACKOFF: EventStreamBackoff = {
  initialMs: 1000,
  maxMs: 30_000,
  maxAttempts: 8,
};

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function createEventStreamClient(
  options: EventStreamClientOptions,
): EventStreamClient {
  const fetchFn: typeof fetch =
    options.fetchFn ?? ((input, init) => fetch(input, init));
  const sleep = options.sleep ?? defaultSleep;
  const backoff = options.backoff ?? DEFAULT_BACKOFF;

  let currentStatus: EventConnectionStatus = "connecting";
  let lastSequence = 0;
  let lastEventAtValue: number | null = null;
  let duplicates = 0;
  let failures = 0;
  let stopped = false;
  let abortController: AbortController | null = null;
  let runPromise: Promise<void> | null = null;

  function setStatus(status: EventConnectionStatus): void {
    if (status === currentStatus) return;
    currentStatus = status;
    options.onStatusChange?.(status);
  }

  function dispatchBlock(block: string): void {
    if (block.startsWith(":")) return; // keepalive comment: never progress
    let data = "";
    for (const line of block.split("\n")) {
      if (line.startsWith("data: ")) {
        data += (data.length > 0 ? "\n" : "") + line.slice(6);
      }
    }
    if (data.length === 0) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(data);
    } catch {
      return; // malformed frame: ignore, the stream continues
    }
    const result = appEventSchema.safeParse(parsed);
    if (!result.success) return;
    const event = result.data;
    if (event.sequence <= lastSequence) {
      duplicates += 1;
      return;
    }
    lastSequence = event.sequence;
    lastEventAtValue = Date.now();
    failures = 0; // real product progress resets the reconnect backoff
    options.onEvent?.(event);
  }

  async function consumeStream(
    body: ReadableStream<Uint8Array>,
    signal: AbortSignal,
  ): Promise<void> {
    const reader = body.getReader();
    const decoder = new TextDecoder();
    // Race every read against the abort signal: stop() must resolve even
    // when the underlying transport ignores the signal.
    const aborted = new Promise<"aborted">((resolve) => {
      if (signal.aborted) resolve("aborted");
      signal.addEventListener("abort", () => resolve("aborted"), {
        once: true,
      });
    });
    let buffer = "";
    try {
      for (;;) {
        const result = await Promise.race([reader.read(), aborted]);
        if (result === "aborted") {
          await reader.cancel().catch(() => {});
          return;
        }
        const { done, value } = result;
        if (done) return;
        buffer += decoder.decode(value, { stream: true });
        let index: number;
        while ((index = buffer.indexOf("\n\n")) >= 0) {
          const block = buffer.slice(0, index);
          buffer = buffer.slice(index + 2);
          dispatchBlock(block);
        }
      }
    } finally {
      reader.releaseLock();
    }
  }

  function isAbort(error: unknown): boolean {
    return error instanceof DOMException && error.name === "AbortError";
  }

  async function run(): Promise<void> {
    while (!stopped) {
      abortController = new AbortController();
      try {
        const headers: Record<string, string> = {};
        if (lastSequence > 0) {
          headers["Last-Event-ID"] = String(lastSequence);
        }
        const response = await fetchFn(options.url, {
          headers,
          signal: abortController.signal,
        });
        if (response.status === 401 || response.status === 403) {
          // Authority failure is terminal: reconnecting cannot fix it.
          setStatus("unavailable");
          return;
        }
        if (!response.ok || response.body === null) {
          throw new Error(`event stream request failed: ${response.status}`);
        }
        setStatus("connected");
        await consumeStream(response.body, abortController.signal);
        if (stopped) break;
        // A clean stream end is still a disconnect: the contract is a
        // long-lived stream, so we reconnect from the durable cursor.
        throw new Error("event stream ended");
      } catch (error) {
        if (stopped || isAbort(error)) break;
        failures += 1;
        if (failures > backoff.maxAttempts) {
          setStatus("unavailable");
          return;
        }
        setStatus("degraded");
        const delay = Math.min(
          backoff.initialMs * 2 ** (failures - 1),
          backoff.maxMs,
        );
        await sleep(delay);
      }
    }
    if (stopped) setStatus("closed");
  }

  return {
    start() {
      if (runPromise !== null) return;
      setStatus("connecting");
      runPromise = run();
    },
    async stop() {
      stopped = true;
      abortController?.abort();
      await runPromise?.catch(() => {});
      setStatus("closed");
    },
    get status() {
      return currentStatus;
    },
    get lastEventSequence() {
      return lastSequence;
    },
    get lastEventAt() {
      return lastEventAtValue;
    },
    get duplicateCount() {
      return duplicates;
    },
  };
}
