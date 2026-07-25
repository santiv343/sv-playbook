import { buildApp, buildAppModules } from "./app.js";
import { loadEnvironment } from "./platform/config/environment.js";
import { loadInstanceConfig } from "./platform/config/instance.js";
import {
  checkDatabaseReachable,
  createDatabase,
  destroyDatabase,
} from "./platform/postgres/connection.js";
import { getMigrationStatus } from "./platform/postgres/migrator.js";

// Process entrypoint. Startup validates environment and instance config; an
// invalid instance config does not kill the process — the server starts in
// degraded mode so /api/health/live keeps answering and /api/health/ready
// reports config-invalid (PKG-010-AC7).
async function main(): Promise<void> {
  const env = loadEnvironment(process.env);
  if (!env.ok) {
    console.error(
      JSON.stringify({ ok: false, stage: "environment", issues: env.issues }),
    );
    process.exit(1);
  }

  const configResult = await loadInstanceConfig(env.environment.configPath);
  const db = createDatabase(env.environment.databaseUrl);
  const modules = buildAppModules(db, {
    bootstrapToken: env.environment.bootstrapToken,
    allowedOrigins: env.environment.allowedOrigins,
    secureCookies: env.environment.secureCookies,
    sessionTtlMs: env.environment.sessionTtlMs,
    mcpSigningKey: env.environment.mcpSigningKey,
  });

  const { app, shutdown } = await buildApp({
    environment: env.environment,
    configResult,
    probes: {
      databaseReachable: () => checkDatabaseReachable(db),
      migrationStatus: () => getMigrationStatus(db),
    },
    onShutdown: [() => destroyDatabase(db)],
    modules,
  });

  if (!configResult.ok) {
    app.log.error(
      { issues: configResult.issues },
      "instance config invalid; starting degraded (readiness blocked)",
    );
  }

  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => {
      app.log.info({ signal }, "shutting down");
      void shutdown().then(
        () => process.exit(0),
        (error: unknown) => {
          app.log.error({ err: error }, "shutdown failed");
          process.exit(1);
        },
      );
    });
  }

  await app.listen({
    host: env.environment.host,
    port: env.environment.port,
  });
}

await main();
