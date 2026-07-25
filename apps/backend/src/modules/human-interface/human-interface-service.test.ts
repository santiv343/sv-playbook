import { describe, expect, it } from "vitest";

import type { AuthorityService } from "../authority/application/authority-service.js";
import type { CapabilityService } from "../mcp/application/capability-service.js";
import type {
  AppendMessageResult,
  ConversationsService,
  MessagePage,
} from "../conversations/application/conversations-service.js";
import type { JobEngine, JobRecord } from "../jobs/application/job-engine.js";
import type {
  ProjectSummaryRecord,
  ProjectsService,
  ProjectWithIntent,
} from "../projects/index.js";
import { createHumanInterfaceService } from "./human-interface-service.js";

const SESSION_ID = "session-1";
const PROJECT_ID = "proj-1";
const CONVERSATION_ID = "conv-1";
const CLIENT_MSG_ID = "client-1";
const MSG_CONTENT = "list my projects";

const CREATED_PROJECT: ProjectWithIntent = {
  project: {
    id: PROJECT_ID,
    name: "test-project",
    createdAt: new Date(),
    activeIntentVersion: 1,
  },
  intent: {
    projectId: PROJECT_ID,
    version: 1,
    parentVersion: null,
    authorSessionId: SESSION_ID,
    digest: "a".repeat(64),
    reason: "created",
    payload: { goal: "test" },
    createdAt: new Date(),
  },
};

function fakeConversationsService(): ConversationsService {
  return {
    createConversation: async () => ({
      ok: false,
      reason: "invalid-input" as const,
    }),
    listConversations: async () => [],
    getConversation: async () => null,
    appendHumanMessage: async () =>
      ({
        ok: true,
        message: {
          id: "msg-1",
          conversationId: CONVERSATION_ID,
          position: 1,
          kind: "human",
          authorSessionId: SESSION_ID,
          agentRole: null,
          agentAttemptId: null,
          toolName: null,
          toolCallId: null,
          clientMessageId: CLIENT_MSG_ID,
          content: MSG_CONTENT,
          contextDigest: null,
          contextSources: [],
          createdAt: new Date(),
        },
        deduplicated: false,
      }) as AppendMessageResult,
    appendAgentMessage: async () =>
      ({ ok: false, reason: "not-found" as const }) as AppendMessageResult,
    appendToolMessage: async () =>
      ({ ok: false, reason: "not-found" as const }) as AppendMessageResult,
    listMessages: async () =>
      ({
        messages: [],
        nextCursor: null,
        hasMore: false,
      }) as MessagePage,
  };
}

function fakeJobsService(): JobEngine {
  return {
    createJob: async () => ({
      ok: true,
      job: {
        id: "job-1",
        kind: "human-interface-turn",
        status: "pending",
        version: 1,
        input: {},
        result: null,
        detail: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      } as JobRecord,
    }),
    getJob: async () => null,
    getJobWithSteps: async () => null,
    listJobs: async () => [],
    listJobEvents: async () => [],
    claimNextStep: async () => null,
    executeClaimedStep: async () => ({ outcome: "succeeded" }),
    heartbeatStep: async () => false,
    recoverExpiredLeases: async () => 0,
    cancelJob: async () => ({ ok: true }),
  } satisfies JobEngine;
}

function fakeAuthorityService(): AuthorityService {
  return {
    createGrant: async () => ({
      ok: true,
      grant: {
        id: "grant-1",
        humanSessionId: SESSION_ID,
        projectId: PROJECT_ID,
        conversationId: CONVERSATION_ID,
        role: "human-interface",
        operationIds: ["projects.list", "projects.intent.get"],
        version: 1,
        createdAt: new Date(),
        expiresAt: new Date(Date.now() + 600_000),
        revokedAt: null,
      },
    }),
    revokeGrant: async () => ({
      ok: true,
      grant: {
        id: "grant-1",
        humanSessionId: SESSION_ID,
        projectId: PROJECT_ID,
        conversationId: CONVERSATION_ID,
        role: "human-interface",
        operationIds: ["projects.list"],
        version: 2,
        createdAt: new Date(),
        expiresAt: new Date(),
        revokedAt: new Date(),
      },
    }),
    executeOperation: async () => ({ ok: false, reason: "not-found" }),
    listProposals: async () => [],
    getProposalDetail: async () => ({ ok: false, reason: "not-found" }),
    confirmProposal: async () => ({ ok: false, reason: "not-found" }),
    rejectProposal: async () => ({ ok: false, reason: "not-found" }),
  };
}

function fakeCapabilityService(): CapabilityService {
  return {
    mint: async () => "signed-capability-token",
    validate: async () => {
      throw new Error("not exercised");
    },
  };
}

function fakeProjectsService(): ProjectsService {
  const summary: ProjectSummaryRecord = {
    ...CREATED_PROJECT.project,
    activeIntentDigest: CREATED_PROJECT.intent.digest,
  };
  return {
    createProject: async () => CREATED_PROJECT,
    listProjects: async () => [summary],
    resumeProject: async () => CREATED_PROJECT,
    getIntent: async () => CREATED_PROJECT.intent,
    amendIntent: async () => {
      throw new Error("not exercised");
    },
  };
}

describe("sendHumanInterfaceTurn", () => {
  it("appends the human message, creates a grant, mints capability, creates the job", async () => {
    const service = createHumanInterfaceService({
      conversations: fakeConversationsService(),
      jobs: fakeJobsService(),
      authority: fakeAuthorityService(),
      capabilityService: fakeCapabilityService(),
      projects: fakeProjectsService(),
    });

    const result = await service.sendHumanInterfaceTurn({
      projectId: PROJECT_ID,
      conversationId: CONVERSATION_ID,
      humanSessionId: SESSION_ID,
      messageContent: MSG_CONTENT,
      clientMessageId: CLIENT_MSG_ID,
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.jobId).toBeTruthy();
      expect(result.messageId).toBeTruthy();
      expect(result.grantId).toBe("grant-1");
    }
  });

  it("fails when append message fails", async () => {
    const conv = fakeConversationsService();
    conv.appendHumanMessage = async () =>
      ({ ok: false, reason: "not-found" as const }) as AppendMessageResult;
    const service = createHumanInterfaceService({
      conversations: conv,
      jobs: fakeJobsService(),
      authority: fakeAuthorityService(),
      capabilityService: fakeCapabilityService(),
      projects: fakeProjectsService(),
    });

    const result = await service.sendHumanInterfaceTurn({
      projectId: PROJECT_ID,
      conversationId: CONVERSATION_ID,
      humanSessionId: SESSION_ID,
      messageContent: MSG_CONTENT,
      clientMessageId: CLIENT_MSG_ID,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toContain("append-message");
    }
  });

  it("fails when the project is not found", async () => {
    const projects: ProjectsService = {
      ...fakeProjectsService(),
      resumeProject: async () => null,
    };
    const service = createHumanInterfaceService({
      conversations: fakeConversationsService(),
      jobs: fakeJobsService(),
      authority: fakeAuthorityService(),
      capabilityService: fakeCapabilityService(),
      projects,
    });

    const result = await service.sendHumanInterfaceTurn({
      projectId: "nonexistent",
      conversationId: CONVERSATION_ID,
      humanSessionId: SESSION_ID,
      messageContent: MSG_CONTENT,
      clientMessageId: CLIENT_MSG_ID,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("project-not-found");
    }
  });

  it("fails when grant creation fails", async () => {
    const authority = fakeAuthorityService();
    authority.createGrant = async () => ({
      ok: false,
      reason: "operation-not-delegable",
      operationId: "projects.intent.amend",
    });
    const service = createHumanInterfaceService({
      conversations: fakeConversationsService(),
      jobs: fakeJobsService(),
      authority,
      capabilityService: fakeCapabilityService(),
      projects: fakeProjectsService(),
    });

    const result = await service.sendHumanInterfaceTurn({
      projectId: PROJECT_ID,
      conversationId: CONVERSATION_ID,
      humanSessionId: SESSION_ID,
      messageContent: MSG_CONTENT,
      clientMessageId: CLIENT_MSG_ID,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toContain("create-grant");
    }
  });

  it("fails when job creation fails", async () => {
    const jobs = fakeJobsService();
    jobs.createJob = async () => ({
      ok: false,
      reason: "unknown-effect-kind",
      kind: "agent-turn-v1",
    });
    const service = createHumanInterfaceService({
      conversations: fakeConversationsService(),
      jobs,
      authority: fakeAuthorityService(),
      capabilityService: fakeCapabilityService(),
      projects: fakeProjectsService(),
    });

    const result = await service.sendHumanInterfaceTurn({
      projectId: PROJECT_ID,
      conversationId: CONVERSATION_ID,
      humanSessionId: SESSION_ID,
      messageContent: MSG_CONTENT,
      clientMessageId: CLIENT_MSG_ID,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toContain("create-job");
    }
  });
});
