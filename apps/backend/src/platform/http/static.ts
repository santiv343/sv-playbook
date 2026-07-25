import { createReadStream } from "node:fs";
import { access, stat } from "node:fs/promises";
import { extname, join, normalize, resolve, sep } from "node:path";

import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";

import { PROBLEM_TYPES } from "@sv-playbook/contracts/health";

import { notFoundProblem, sendProblem } from "./problem.js";

// Minimal static file server for the frontend build (same-origin production
// mode, contract §2). The dependency set is fixed by PKG-000 and does not
// include @fastify/static, so this handler covers exactly what the SPA
// needs: assets by extension, index.html fallback for client routes,
// traversal protection.
const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".map": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
  ".woff2": "font/woff2",
};

export interface StaticFrontend {
  readonly available: boolean;
  handle(request: FastifyRequest, reply: FastifyReply): Promise<FastifyReply>;
}

export async function createStaticFrontend(
  distPath: string,
): Promise<StaticFrontend> {
  const root = resolve(distPath);
  let available = false;
  try {
    await access(join(root, "index.html"));
    available = true;
  } catch {
    available = false;
  }

  async function sendFile(
    reply: FastifyReply,
    absolutePath: string,
  ): Promise<FastifyReply> {
    const contentType = CONTENT_TYPES[extname(absolutePath).toLowerCase()];
    if (!contentType) {
      // Never echo the absolute filesystem path into a problem body.
      return sendProblem(reply, {
        type: PROBLEM_TYPES.notFound,
        title: "Not found",
        status: 404,
        observedAt: new Date().toISOString(),
      });
    }
    return reply
      .header("content-type", contentType)
      .send(createReadStream(absolutePath));
  }

  async function handle(
    request: FastifyRequest,
    reply: FastifyReply,
  ): Promise<FastifyReply> {
    if (!available) {
      return sendProblem(reply, {
        ...notFoundProblem(request.url),
        detail: "Frontend build is not available in this deployment.",
      });
    }
    const rawPath = request.url.split("?")[0] ?? "/";
    let decoded: string;
    try {
      decoded = decodeURIComponent(rawPath);
    } catch {
      return sendProblem(reply, notFoundProblem(rawPath));
    }
    const resolved = resolve(root, normalize(decoded).replace(/^([/\\])+/, ""));
    if (resolved !== root && !resolved.startsWith(root + sep)) {
      return sendProblem(reply, notFoundProblem(rawPath));
    }
    const info = await stat(resolved).catch(() => null);
    if (info?.isFile() && CONTENT_TYPES[extname(resolved).toLowerCase()]) {
      return sendFile(reply, resolved);
    }
    // SPA fallback: any non-API GET serves the client shell.
    return sendFile(reply, join(root, "index.html"));
  }

  return { available, handle };
}

export function registerStaticFrontend(
  app: FastifyInstance,
  staticFrontend: StaticFrontend,
): void {
  app.setNotFoundHandler(async (request, reply) => {
    if (request.url.startsWith("/api/")) {
      return sendProblem(reply, notFoundProblem(request.url));
    }
    if (request.method !== "GET" && request.method !== "HEAD") {
      return sendProblem(reply, notFoundProblem(request.url));
    }
    return staticFrontend.handle(request, reply);
  });
}
