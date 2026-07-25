import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { ProjectIntentView } from "./ProjectIntentView.js";
import { resumeProject, submitAmendment } from "./projects-api.js";
import { PROJECTS_QUERY_KEY } from "./ProjectsPage.js";
import {
  applyAmendResult,
  createIntentEditorState,
  expectedVersionFor,
  payloadFromDraft,
  rebaseIntentEditor,
  type IntentEditorState,
} from "./projects-view-model.js";

// Project detail page (PKG-021): resume the project and edit its intent.
// The editor state (draft + conflict) is local React state; a conflict only
// ADDS the conflict panel — the draft survives until the human explicitly
// retries or rebases (AC5). PKG-029 wires the route and hands projectId.

export interface ProjectDetailPageProps {
  readonly projectId: string;
}

export function ProjectDetailPage({ projectId }: ProjectDetailPageProps) {
  const queryClient = useQueryClient();
  const [editor, setEditor] = useState<IntentEditorState | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const resumed = useQuery({
    queryKey: ["projects", "detail", projectId],
    queryFn: () => resumeProject(projectId),
    retry: false,
  });

  const intent =
    resumed.data && resumed.data.ok ? resumed.data.intent : undefined;
  useEffect(() => {
    // Initialize once per resumed intent; never clobber an in-flight draft
    // with a refetch of the same version.
    if (intent) {
      setEditor((current) =>
        current === null || current.base.digest === intent.digest
          ? (current ?? createIntentEditorState(intent))
          : current,
      );
    }
  }, [intent]);

  const amend = useMutation({
    mutationFn: (state: IntentEditorState) =>
      submitAmendment(projectId, {
        expectedVersion: expectedVersionFor(state),
        payload: payloadFromDraft(state.draft),
        reason: state.reason,
      }),
    onSuccess: (result) => {
      setEditor((current) =>
        current ? applyAmendResult(current, result) : current,
      );
      if (result.ok) {
        setErrorMessage(null);
        void queryClient.invalidateQueries({ queryKey: PROJECTS_QUERY_KEY });
      } else if (result.reason === "conflict") {
        setErrorMessage(null);
      } else {
        setErrorMessage(
          result.reason === "unauthenticated"
            ? "A human session is required to amend the intent."
            : "Could not amend the intent.",
        );
      }
    },
  });

  if (resumed.status === "pending") {
    return <p data-project-detail-state="loading">Loading project…</p>;
  }
  if (resumed.status === "error" || !resumed.data) {
    return (
      <p data-project-detail-state="unavailable" role="alert">
        The project is unavailable right now.
      </p>
    );
  }
  if (!resumed.data.ok) {
    return (
      <p data-project-detail-state={resumed.data.reason} role="alert">
        {resumed.data.reason === "not-found"
          ? "This project does not exist."
          : resumed.data.reason === "unauthenticated"
            ? "A human session is required to see this project."
            : "The project is unavailable right now."}
      </p>
    );
  }
  if (!editor) {
    return <p data-project-detail-state="loading">Loading project…</p>;
  }

  return (
    <ProjectIntentView
      projectName={resumed.data.project.name}
      state={editor}
      pending={amend.isPending}
      errorMessage={errorMessage}
      onDraftChange={(draft) =>
        setEditor((current) => (current ? { ...current, draft } : current))
      }
      onReasonChange={(reason) =>
        setEditor((current) => (current ? { ...current, reason } : current))
      }
      onAmend={() => {
        if (editor && editor.reason.trim().length > 0) {
          amend.mutate(editor);
        }
      }}
      onRebase={() =>
        setEditor((current) =>
          current ? rebaseIntentEditor(current) : current,
        )
      }
    />
  );
}
