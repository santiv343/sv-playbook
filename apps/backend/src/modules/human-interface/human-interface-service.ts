import {
  AGENT_TURN_KIND,
  type RunSpec,
} from "@sv-playbook/contracts/agent-execution";

import type {
  AuthorityService,
  CreateGrantResult,
} from "../authority/application/authority-service.js";
import type { CapabilityService } from "../mcp/application/capability-service.js";
import type { ConversationsService } from "../conversations/application/conversations-service.js";
import type { JobEngine } from "../jobs/application/job-engine.js";
import type { ProjectsService } from "../projects/index.js";
import { compileContextPack } from "./context-compiler.js";
import {
  HUMAN_INTERFACE_DELEGABLE_OPERATIONS,
  HUMAN_INTERFACE_ROLE,
} from "./human-interface-config.js";

const CAPABILITY_EXPIRY_MS = 600_000; // 10 minutes

export type SendTurnResult =
  | {
      readonly ok: true;
      readonly jobId: string;
      readonly messageId: string;
      readonly grantId: string;
    }
  | { readonly ok: false; readonly reason: string };

export interface HumanInterfaceService {
  sendHumanInterfaceTurn(input: {
    projectId: string;
    conversationId: string;
    humanSessionId: string;
    messageContent: string;
    clientMessageId: string;
  }): Promise<SendTurnResult>;
}

export interface HumanInterfaceServiceDeps {
  readonly conversations: ConversationsService;
  readonly jobs: JobEngine;
  readonly authority: AuthorityService;
  readonly capabilityService: CapabilityService;
  readonly projects: ProjectsService;
  readonly defaultCapabilityExpiryMs?: number;
}

export function createHumanInterfaceService(
  deps: HumanInterfaceServiceDeps,
): HumanInterfaceService {
  const expiryMs = deps.defaultCapabilityExpiryMs ?? CAPABILITY_EXPIRY_MS;

  return {
    async sendHumanInterfaceTurn(input) {
      // 1. Append the human message to the conversation
      const appendResult = await deps.conversations.appendHumanMessage({
        projectId: input.projectId,
        conversationId: input.conversationId,
        authorSessionId: input.humanSessionId,
        clientMessageId: input.clientMessageId,
        content: input.messageContent,
      });
      if (!appendResult.ok) {
        return { ok: false, reason: `append-message:${appendResult.reason}` };
      }

      // 2. Get the project and active intent for context compilation
      const project = await deps.projects.resumeProject(input.projectId);
      if (!project) {
        return { ok: false, reason: "project-not-found" };
      }
      const intent = await deps.projects.getIntent(input.projectId);
      const contextIntent = intent
        ? {
            version: intent.version,
            digest: intent.digest,
            payload: intent.payload,
          }
        : null;

      // 3. Get recent messages for context (skip the one we just appended)
      const page = await deps.conversations.listMessages(
        input.projectId,
        input.conversationId,
        { limit: 10 },
      );
      const recentMessages = page
        ? page.messages.map((m) => ({ kind: m.kind, content: m.content }))
        : [];

      // 4. Compile context pack with real digest
      const { digest } = compileContextPack({
        projectId: input.projectId,
        projectName: project.project.name,
        intent: contextIntent,
        role: HUMAN_INTERFACE_ROLE,
        delegableOperations: HUMAN_INTERFACE_DELEGABLE_OPERATIONS,
        conversationId: input.conversationId,
        recentMessages,
      });

      // 5. Create delegation grant for human-interface role
      const expiresAt = new Date(Date.now() + expiryMs);
      const grantResult: CreateGrantResult = await deps.authority.createGrant({
        humanSessionId: input.humanSessionId,
        projectId: input.projectId,
        conversationId: input.conversationId,
        role: HUMAN_INTERFACE_ROLE,
        operationIds: [...HUMAN_INTERFACE_DELEGABLE_OPERATIONS],
        expiresAt,
      });
      if (!grantResult.ok) {
        return {
          ok: false,
          reason: `create-grant:${grantResult.reason}`,
        };
      }

      // 6. Mint a signed capability from the grant
      const capability = await deps.capabilityService.mint({
        role: HUMAN_INTERFACE_ROLE,
        projectId: input.projectId,
        conversationId: input.conversationId,
        grantId: grantResult.grant.id,
        grantVersion: grantResult.grant.version,
        operationIds: [...HUMAN_INTERFACE_DELEGABLE_OPERATIONS],
        expiresAt,
      });

      // 7. Create the agent-turn job with RunSpec
      const runSpec: RunSpec = {
        project: input.projectId,
        conversation: input.conversationId,
        role: HUMAN_INTERFACE_ROLE,
        contextDigest: digest,
        providerProfile: "opencode-v1",
        allowedCapabilities: [capability],
      };

      const createJobResult = await deps.jobs.createJob({
        kind: "human-interface-turn",
        input: { conversationId: input.conversationId },
        steps: [{ kind: AGENT_TURN_KIND, input: runSpec }],
      });
      if (!createJobResult.ok) {
        return { ok: false, reason: `create-job:${createJobResult.reason}` };
      }

      return {
        ok: true,
        jobId: createJobResult.job.id,
        messageId: appendResult.message.id,
        grantId: grantResult.grant.id,
      };
    },
  };
}
