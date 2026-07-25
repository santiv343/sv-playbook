import type { ConversationMessage } from "@sv-playbook/contracts/conversations";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { ConversationThreadView } from "./ConversationThreadView.js";
import type { ComposerState, ThreadState } from "./conversations-view-model.js";

// Component tests for the thread view (PKG-102), server-rendered. The two
// rules under test: provenance is visible and never attributed to the human
// (AC4), and a failed send keeps the draft with a retry action (AC6).

const noop = () => {};

const CONVERSATION_ID = "33333333-3333-4333-8333-333333333333";
const SESSION_ID = "22222222-2222-4222-8222-222222222222";
const CREATED_AT = "2026-07-25T12:00:00.000Z";

const baseMessage = {
  conversationId: CONVERSATION_ID,
  clientMessageId: null,
  contextDigest: null,
  contextSources: [],
  createdAt: CREATED_AT,
};

const MESSAGES: ConversationMessage[] = [
  {
    ...baseMessage,
    id: "44444444-4444-4444-8444-444444444441",
    position: 1,
    kind: "human",
    authorSessionId: SESSION_ID,
    content: "necesito un plan",
  },
  {
    ...baseMessage,
    id: "44444444-4444-4444-8444-444444444442",
    position: 2,
    kind: "agent",
    agentRole: "human-interface",
    agentAttemptId: null,
    content: "propuesta de plan",
    contextDigest: "b".repeat(64),
    contextSources: [{ kind: "project", ref: "p" }],
  },
  {
    ...baseMessage,
    id: "44444444-4444-4444-8444-444444444443",
    position: 3,
    kind: "tool",
    toolName: "bash",
    toolCallId: "call-42",
    content: "exit=0",
  },
];

function render(overrides: {
  thread?: ThreadState;
  composer?: ComposerState;
  sending?: boolean;
}) {
  return renderToStaticMarkup(
    <ConversationThreadView
      conversationTitle="sprint direction"
      thread={
        overrides.thread ?? {
          messages: MESSAGES,
          nextCursor: 3,
          hasMore: false,
        }
      }
      composer={
        overrides.composer ?? {
          draft: "",
          clientMessageId: null,
          status: "idle",
        }
      }
      sending={overrides.sending ?? false}
      loadingOlder={false}
      errorMessage={null}
      onDraftChange={noop}
      onSend={noop}
      onLoadMore={noop}
    />,
  );
}

describe("ConversationThreadView", () => {
  it("renders messages in order with their content", () => {
    const html = render({});
    expect(html).toContain("sprint direction");
    expect(html.indexOf("necesito un plan")).toBeLessThan(
      html.indexOf("propuesta de plan"),
    );
    expect(html.indexOf("propuesta de plan")).toBeLessThan(
      html.indexOf("exit=0"),
    );
    expect(html).toContain('data-message-item="1"');
    expect(html).toContain('data-message-item="3"');
  });

  it("PKG-102-AC4: agent and tool turns are labeled as themselves, never as the human", () => {
    const html = render({});
    expect(html).toContain('data-message-kind="human"');
    expect(html).toContain('data-message-kind="agent"');
    expect(html).toContain('data-message-kind="tool"');
    expect(html).toContain("You");
    expect(html).toContain("Agent · human-interface");
    expect(html).toContain("Tool · bash");
    // The human label appears exactly once — only the human turn.
    expect(html.match(/>You</g)).toHaveLength(1);
  });

  it("shows the context digest of an agent turn when present", () => {
    const html = render({});
    expect(html).toContain("data-context-digest");
    expect(html).toContain("b".repeat(64));
  });

  it("offers load-more only when the server says there is more", () => {
    const withMore = render({
      thread: { messages: MESSAGES, nextCursor: 3, hasMore: true },
    });
    expect(withMore).toContain('data-load-more="true"');
    const complete = render({});
    expect(complete).not.toContain("data-load-more");
  });

  it("PKG-102-AC6: a failed send keeps the draft and offers retry", () => {
    const html = render({
      composer: {
        draft: "no me pierdas ante un corte de red",
        clientMessageId: "client-9",
        status: "failed",
      },
    });
    expect(html).toContain('data-send-failed="true"');
    expect(html).toContain('data-draft-preserved="true"');
    expect(html).toContain('data-send-action="retry"');
    // The draft is still in the composer.
    expect(html).toContain("no me pierdas ante un corte de red");
  });

  it("a clean composer shows send and no failure state", () => {
    const html = render({});
    expect(html).toContain('data-send-action="send"');
    expect(html).not.toContain("data-send-failed");
    expect(html).not.toContain('data-draft-preserved="true"');
  });

  it("disables the composer while sending", () => {
    const html = render({
      sending: true,
      composer: {
        draft: "enviando",
        clientMessageId: "client-1",
        status: "sending",
      },
    });
    expect(html).toContain("disabled");
  });
});
