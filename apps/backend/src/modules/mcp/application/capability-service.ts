import { SignJWT, jwtVerify } from "jose";

import {
  capabilityClaimsSchema,
  type CapabilityClaims,
} from "@sv-playbook/contracts/mcp";

// Capability service (PKG-104, contract §5). Mints signed bearer JWTs
// (HS256) carrying the agent's scope and validates them on every MCP
// request. Capabilities are stateless: revocation is derived from grant
// state checked LIVE by AuthorityService.executeOperation — no token table,
// no DB lookup during validation.
//
// The signing key is a deployment secret (environment reference), never
// committed or logged. Rotation increments the key, not a DB migration.
export interface CapabilityService {
  mint(input: {
    role: string;
    projectId: string;
    conversationId: string;
    grantId: string;
    grantVersion: number;
    operationIds: string[];
    expiresAt: Date;
  }): Promise<string>;

  validate(token: string): Promise<CapabilityClaims>;
}

export function createCapabilityService(
  secretKey: Uint8Array,
): CapabilityService {
  return {
    async mint(input) {
      const iat = Math.floor(Date.now() / 1000);
      const exp = Math.floor(input.expiresAt.getTime() / 1000);
      const claims: CapabilityClaims = {
        sub: input.role,
        project_id: input.projectId,
        conversation_id: input.conversationId,
        grant_id: input.grantId,
        grant_version: input.grantVersion,
        operation_ids: [...input.operationIds],
        iat,
        exp,
      };
      return new SignJWT(claims as unknown as Record<string, unknown>)
        .setProtectedHeader({ alg: "HS256" })
        .sign(secretKey);
    },

    async validate(token) {
      const { payload } = await jwtVerify(token, secretKey, {
        algorithms: ["HS256"],
      });
      return capabilityClaimsSchema.parse(payload);
    },
  };
}
