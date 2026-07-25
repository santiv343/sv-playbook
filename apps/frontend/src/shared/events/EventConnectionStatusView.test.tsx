import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { EventConnectionStatusView } from "./EventConnectionStatusView.js";

describe("EventConnectionStatusView", () => {
  it("renders the connected state with the last sequence", () => {
    const html = renderToStaticMarkup(
      <EventConnectionStatusView status="connected" lastEventSequence={42} />,
    );
    expect(html).toContain('data-event-connection-state="connected"');
    expect(html).toContain("42");
  });

  it("PKG-022-AC4: renders degraded distinctly while reconnecting", () => {
    const html = renderToStaticMarkup(
      <EventConnectionStatusView status="degraded" lastEventSequence={7} />,
    );
    expect(html).toContain('data-event-connection-state="degraded"');
    expect(html).toContain("Reconnecting");
    expect(html).not.toContain('data-event-connection-state="connected"');
  });

  it("renders unavailable distinctly and never as connected", () => {
    const html = renderToStaticMarkup(
      <EventConnectionStatusView status="unavailable" lastEventSequence={7} />,
    );
    expect(html).toContain('data-event-connection-state="unavailable"');
    expect(html).not.toContain('data-event-connection-state="connected"');
  });

  it("renders connecting distinctly", () => {
    const html = renderToStaticMarkup(
      <EventConnectionStatusView status="connecting" lastEventSequence={0} />,
    );
    expect(html).toContain('data-event-connection-state="connecting"');
  });
});
