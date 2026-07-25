import type { FastifyInstance } from "fastify";

import type { Environment } from "./platform/config/environment.js";
import type { InstanceConfigResult } from "./platform/config/instance.js";
import {
  buildHttpServer,
  type ReadinessProbes,
} from "./platform/http/server.js";

// Composition root for the health foundation slice (PKG-010). main.ts wires
// real configuration and probes; tests inject fakes through the same deps.
export interface AppDeps {
  environment: Environment;
  configResult: InstanceConfigResult;
  probes: ReadinessProbes;
  onShutdown: Array<() => Promise<void>>;
}

export interface BuiltApp {
  app: FastifyInstance;
  shutdown(): Promise<void>;
}

interface WorkerHandle {
  stop(): void;
}

// Placeholder for the single Postgres job worker loop (contract §12); the
// real worker arrives with the job engine package. It owns no behavior; it
// exists so graceful shutdown already closes "HTTP, worker, DB pool" as one
// invariant shape.
function startWorkerPlaceholder(): WorkerHandle {
  const timer = setInterval(() => {}, 60_000);
  timer.unref();
  return {
    stop: () => {
      clearInterval(timer);
    },
  };
}

export async function buildApp(deps: AppDeps): Promise<BuiltApp> {
  const app = await buildHttpServer(deps);
  const worker = startWorkerPlaceholder();

  let closed = false;
  async function shutdown(): Promise<void> {
    if (closed) return;
    closed = true;
    worker.stop();
    await app.close();
    for (const hook of deps.onShutdown) {
      await hook();
    }
  }

  return { app, shutdown };
}
