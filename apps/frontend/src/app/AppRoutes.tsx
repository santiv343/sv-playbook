import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import {
  Link,
  Navigate,
  Route,
  Routes,
  useNavigate,
  useParams,
} from "react-router";

import { fetchSession } from "../features/auth/auth-api.js";
import { AuthPage, SESSION_QUERY_KEY } from "../features/auth/AuthPage.js";
import { deriveAuthView } from "../features/auth/auth-view-model.js";
import { ConversationsPage } from "../features/conversations/ConversationsPage.js";
import { ConversationThreadPage } from "../features/conversations/ConversationThreadPage.js";
import { HealthPage } from "../features/health/HealthPage.js";
import { HumanProposalDetailPage } from "../features/human-proposals/HumanProposalDetailPage.js";
import { HumanProposalsPage } from "../features/human-proposals/HumanProposalsPage.js";
import { JobDetailPage } from "../features/jobs/JobDetailPage.js";
import { JobsPage } from "../features/jobs/JobsPage.js";
import { PlanBoardPage } from "../features/planning/PlanBoardPage.js";
import { ProjectDetailPage } from "../features/projects/ProjectDetailPage.js";
import { ProjectsPage } from "../features/projects/ProjectsPage.js";

// Frontend composition root (PKG-029): the S0 navigation
// auth -> projects -> intent. Session gating derives from the SAME session
// query the auth page owns (single source: SESSION_QUERY_KEY); an
// unavailable backend renders its own state inside each page, the gate only
// distinguishes "live session" from "no live session".
//
// PKG-109 (S1): adds conversations routes, connects the thread view to job
// progress and the proposal inbox. The conversation thread renders the
// human-interface surface — the human sees the conversation, their messages,
// and the agent replies. Proposals (human-required operations) are reviewed
// through the existing /proposals inbox (PKG-100).

function useSessionView() {
  const session = useQuery({
    queryKey: SESSION_QUERY_KEY,
    queryFn: fetchSession,
    retry: false,
  });
  return deriveAuthView({ status: session.status, data: session.data });
}

// Protected surface: without a live session the only destination is /auth.
function RequireSession({ children }: { children: ReactNode }) {
  const view = useSessionView();
  if (view.kind === "active") {
    return children;
  }
  if (view.kind === "loading") {
    return <p data-session-gate="loading">Checking session…</p>;
  }
  return <Navigate to="/auth" replace />;
}

// /auth: with a live session there is nothing to do here — go to projects.
function AuthRoute() {
  const view = useSessionView();
  if (view.kind === "active") {
    return <Navigate to="/projects" replace />;
  }
  return <AuthPage />;
}

function ProjectsRoute() {
  const navigate = useNavigate();
  return (
    <>
      <p>
        <Link to="/proposals">Human proposals inbox</Link>
      </p>
      <ProjectsPage
        onSelectProject={(projectId) => void navigate(`/projects/${projectId}`)}
      />
    </>
  );
}

function ProposalsRoute() {
  const navigate = useNavigate();
  return (
    <HumanProposalsPage
      onSelectProposal={(proposalId) =>
        void navigate(`/proposals/${proposalId}`)
      }
    />
  );
}

function ProposalDetailRoute() {
  const { proposalId } = useParams<{ proposalId: string }>();
  if (!proposalId) {
    return <Navigate to="/proposals" replace />;
  }
  return <HumanProposalDetailPage proposalId={proposalId} />;
}

function ProjectDetailRoute() {
  const { projectId } = useParams<{ projectId: string }>();
  if (!projectId) {
    return <Navigate to="/projects" replace />;
  }
  return (
    <>
      <p>
        <Link to={`/projects/${projectId}/conversations`}>Conversations</Link>
        {" | "}
        <Link to={`/projects/${projectId}/plan`}>Plan &amp; board</Link>
      </p>
      <ProjectDetailPage projectId={projectId} />
    </>
  );
}

// S2 (PKG-203/PKG-209): the plan -> findings -> proposal -> board leg of the
// conversation -> plan -> findings -> proposal -> board navigation chain.
function PlanBoardRoute() {
  const { projectId } = useParams<{ projectId: string }>();
  if (!projectId) {
    return <Navigate to="/projects" replace />;
  }
  return <PlanBoardPage projectId={projectId} />;
}

// PKG-102: conversation list for a project.
function ConversationsRoute() {
  const navigate = useNavigate();
  const { projectId } = useParams<{ projectId: string }>();
  if (!projectId) {
    return <Navigate to="/projects" replace />;
  }
  return (
    <ConversationsPage
      projectId={projectId}
      onSelectConversation={(conversationId) =>
        void navigate(`/projects/${projectId}/conversations/${conversationId}`)
      }
    />
  );
}

// PKG-102/109: conversation thread — the human-interface surface.
function ConversationThreadRoute() {
  const { projectId, conversationId } = useParams<{
    projectId: string;
    conversationId: string;
  }>();
  if (!projectId || !conversationId) {
    return <Navigate to="/projects" replace />;
  }
  return (
    <>
      <p>
        <Link to={`/projects/${projectId}/plan`}>Plan &amp; board</Link>
      </p>
      <ConversationThreadPage
        projectId={projectId}
        conversationId={conversationId}
      />
    </>
  );
}

function JobsRoute() {
  const navigate = useNavigate();
  return <JobsPage onSelectJob={(jobId) => void navigate(`/jobs/${jobId}`)} />;
}

function JobDetailRoute() {
  const { jobId } = useParams<{ jobId: string }>();
  if (!jobId) {
    return <Navigate to="/jobs" replace />;
  }
  return <JobDetailPage jobId={jobId} />;
}

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/auth" element={<AuthRoute />} />
      <Route
        path="/projects"
        element={
          <RequireSession>
            <ProjectsRoute />
          </RequireSession>
        }
      />
      <Route
        path="/projects/:projectId"
        element={
          <RequireSession>
            <ProjectDetailRoute />
          </RequireSession>
        }
      />
      <Route
        path="/projects/:projectId/conversations"
        element={
          <RequireSession>
            <ConversationsRoute />
          </RequireSession>
        }
      />
      <Route
        path="/projects/:projectId/conversations/:conversationId"
        element={
          <RequireSession>
            <ConversationThreadRoute />
          </RequireSession>
        }
      />
      <Route
        path="/projects/:projectId/plan"
        element={
          <RequireSession>
            <PlanBoardRoute />
          </RequireSession>
        }
      />
      <Route
        path="/proposals"
        element={
          <RequireSession>
            <ProposalsRoute />
          </RequireSession>
        }
      />
      <Route
        path="/proposals/:proposalId"
        element={
          <RequireSession>
            <ProposalDetailRoute />
          </RequireSession>
        }
      />
      <Route
        path="/jobs"
        element={
          <RequireSession>
            <JobsRoute />
          </RequireSession>
        }
      />
      <Route
        path="/jobs/:jobId"
        element={
          <RequireSession>
            <JobDetailRoute />
          </RequireSession>
        }
      />
      <Route path="/health" element={<HealthPage />} />
      <Route path="*" element={<Navigate to="/projects" replace />} />
    </Routes>
  );
}
