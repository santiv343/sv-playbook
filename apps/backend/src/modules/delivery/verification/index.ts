// Public surface of the delivery/verification module (PKG-301).
export type {
  VerificationPort,
  VerificationRunInput,
  VerificationRunResult,
} from "./application/verification-port.js";
export { createNodeVerificationAdapter } from "./infrastructure/node-verification-adapter.js";
