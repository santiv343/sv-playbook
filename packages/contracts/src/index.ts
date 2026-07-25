// Shared typed contracts between backend and frontend.
// Feature contracts live in `src/<feature>/`, owned by the feature package
// that created them (see PACKAGE-GUIDE "Contracts y composition"); this root
// re-exports them (slice integration package, PKG-029). No domain contract
// is authored here.
export * from "./agent-execution/index.js";
export * from "./auth/index.js";
export * from "./authority/index.js";
export * from "./conversations/index.js";
export * from "./events/index.js";
export * from "./health/index.js";
export * from "./jobs/index.js";
export * from "./mcp/index.js";
export * from "./operations/index.js";
export * from "./projects/index.js";
