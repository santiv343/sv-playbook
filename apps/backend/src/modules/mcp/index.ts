// Public surface of the MCP module (PKG-104, contract §15). The slice
// integration package wires these into the composition root: create the
// capability service with the server signing key, derive the MCP plugin
// from the shared registry and authority service, and register it on the
// app under /mcp.
export { createCapabilityService } from "./application/capability-service.js";
export type { CapabilityService } from "./application/capability-service.js";
export { createMcpService } from "./application/mcp-service.js";
export type { McpService } from "./application/mcp-service.js";
export { deriveMcpTools } from "./application/mcp-tool-catalog.js";
export type { McpTool } from "./application/mcp-tool-catalog.js";
export { createMcpPlugin } from "./interface/mcp-plugin.js";
export type { McpPluginDeps } from "./interface/mcp-plugin.js";
