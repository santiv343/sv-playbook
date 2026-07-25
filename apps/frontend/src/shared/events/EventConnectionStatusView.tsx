import type { EventConnectionStatus } from "./event-client.js";

// Presentational component for the event stream connection state. Every
// state is visually and semantically distinct; unavailable/degraded are
// never styled or worded as connected (honest availability, REQ-027).
export function EventConnectionStatusView({
  status,
  lastEventSequence,
}: {
  status: EventConnectionStatus;
  lastEventSequence: number;
}) {
  if (status === "connected") {
    return (
      <output data-event-connection-state="connected">
        Live updates connected (sequence {lastEventSequence}).
      </output>
    );
  }
  if (status === "degraded") {
    return (
      <output data-event-connection-state="degraded" role="alert">
        Reconnecting to live updates… Last received sequence{" "}
        {lastEventSequence}; new events resume from there.
      </output>
    );
  }
  if (status === "unavailable") {
    return (
      <output data-event-connection-state="unavailable" role="alert">
        Live updates unavailable. The current state may be stale.
      </output>
    );
  }
  if (status === "closed") {
    return (
      <output data-event-connection-state="closed">
        Live updates stopped.
      </output>
    );
  }
  return (
    <output data-event-connection-state="connecting">
      Connecting to live updates…
    </output>
  );
}
