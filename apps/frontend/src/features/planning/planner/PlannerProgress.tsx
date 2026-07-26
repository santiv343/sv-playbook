// Planner progress/result component (PKG-201). Autocontained — PKG-209
// registers the route. Shows planning job status and provides a button to
// request planning.

import { useCallback, useEffect, useState } from "react";

import type { RequestPlanningInput, PlannerJobStatus } from "./planner-api.js";
import { requestPlanning, fetchPlannerJobStatus } from "./planner-api.js";

export interface PlannerProgressProps {
  readonly projectId: string;
  readonly intentVersion: number;
  readonly intentDigest: string;
  readonly onPlannerComplete?: (jobId: string) => void;
}

type Phase = "idle" | "requesting" | "running" | "completed" | "failed";

export function PlannerProgress({
  projectId,
  intentVersion,
  intentDigest,
  onPlannerComplete,
}: PlannerProgressProps) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [jobId, setJobId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pollCount, setPollCount] = useState(0);

  const handleStartPlanning = useCallback(async () => {
    setPhase("requesting");
    setError(null);
    try {
      const input: RequestPlanningInput = {
        projectId,
        intentVersion,
        intentDigest,
      };
      const response = await requestPlanning(input);
      setJobId(response.jobId);
      setPhase("running");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setPhase("failed");
    }
  }, [projectId, intentVersion, intentDigest]);

  // Poll job status while running
  useEffect(() => {
    if (phase !== "running" || !jobId) return;

    const interval = setInterval(async () => {
      try {
        const status: PlannerJobStatus = await fetchPlannerJobStatus(jobId);
        if (status.status === "succeeded") {
          setPhase("completed");
          onPlannerComplete?.(jobId);
          clearInterval(interval);
        } else if (
          status.status === "failed" ||
          status.status === "cancelled"
        ) {
          setError(status.detail ?? `Job ${status.status}`);
          setPhase("failed");
          clearInterval(interval);
        } else {
          setPollCount((c) => c + 1);
        }
      } catch {
        clearInterval(interval);
      }
    }, 2000);
    return () => clearInterval(interval);
  }, [phase, jobId, onPlannerComplete]);

  return (
    <div className="planner-progress" data-planner-phase={phase}>
      {phase === "idle" && (
        <button
          className="planner-start-button"
          data-planner-start
          onClick={handleStartPlanning}
        >
          Start Planning
        </button>
      )}

      {phase === "requesting" && (
        <div className="planner-status" data-planner-status="requesting">
          Requesting planning...
        </div>
      )}

      {phase === "running" && (
        <div className="planner-status" data-planner-status="running">
          <span data-planner-job-id>{jobId}</span>
          <span data-planner-polls>Polled {pollCount}x</span>
        </div>
      )}

      {phase === "completed" && (
        <div className="planner-status" data-planner-status="completed">
          Planning completed
          {jobId && <span data-planner-job-id-label>Job: {jobId}</span>}
        </div>
      )}

      {phase === "failed" && (
        <div className="planner-status" data-planner-status="failed">
          <span data-planner-error>{error}</span>
          <button
            className="planner-retry-button"
            data-planner-retry
            onClick={handleStartPlanning}
          >
            Retry
          </button>
        </div>
      )}
    </div>
  );
}
