import { z } from "zod";

export const AGENT_TURN_KIND = "agent-turn-v1" as const;

export const runSpecSchema = z
  .object({
    project: z.string().min(1),
    conversation: z.string().min(1),
    role: z.string().min(1),
    contextDigest: z.string().regex(/^[0-9a-f]{64}$/),
    providerProfile: z.string().min(1),
    allowedCapabilities: z.array(z.string()).default([]),
  })
  .strict();

export type RunSpec = z.infer<typeof runSpecSchema>;

export const agentTurnReceiptSchema = z
  .object({
    providerSessionId: z.string().min(1),
    providerTurnId: z.string().min(1),
    contextDigest: z.string().regex(/^[0-9a-f]{64}$/),
    structuredOutput: z.unknown(),
  })
  .strict();

export type AgentTurnReceipt = z.infer<typeof agentTurnReceiptSchema>;
