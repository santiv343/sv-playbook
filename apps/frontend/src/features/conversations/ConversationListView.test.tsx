import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { ConversationListView } from "./ConversationListView.js";
import type { ConversationsViewModel } from "./conversations-view-model.js";

// Component tests for the conversation list view (PKG-102), server-rendered
// like the projects feature: every state is distinct, never rendered as data.

const noop = () => {};

const CONVERSATION = {
  id: "33333333-3333-4333-8333-333333333333",
  projectId: "11111111-1111-4111-8111-111111111111",
  title: "sprint direction",
  createdBySessionId: "22222222-2222-4222-8222-222222222222",
  createdAt: "2026-07-25T12:00:00.000Z",
  messageCount: 4,
  lastMessageAt: "2026-07-25T12:30:00.000Z",
};

function render(view: ConversationsViewModel) {
  return renderToStaticMarkup(
    <ConversationListView
      view={view}
      pending={false}
      errorMessage={null}
      onCreate={noop}
      onSelect={noop}
    />,
  );
}

describe("ConversationListView", () => {
  it("renders loading, unavailable, unauthenticated and empty as distinct states", () => {
    expect(render({ kind: "loading" })).toContain(
      'data-conversations-state="loading"',
    );
    expect(render({ kind: "unavailable" })).toContain('role="alert"');
    expect(render({ kind: "unauthenticated" })).toContain(
      'data-conversations-state="unauthenticated"',
    );
    const empty = render({ kind: "empty" });
    expect(empty).toContain('data-conversations-state="empty"');
    expect(empty).toContain("No conversations yet");
  });

  it("renders conversations with title and message count", () => {
    const html = render({ kind: "ready", conversations: [CONVERSATION] });
    expect(html).toContain('data-conversations-state="ready"');
    expect(html).toContain(`data-conversation-item="${CONVERSATION.id}"`);
    expect(html).toContain("sprint direction");
    expect(html).toContain("4");
  });

  it("always offers the create form", () => {
    const html = render({ kind: "empty" });
    expect(html).toContain('data-conversation-create="true"');
  });
});
