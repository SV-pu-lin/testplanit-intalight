import type { Queue } from "bullmq";
import type { Session } from "next-auth";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, type Mock, vi } from "vitest";

vi.mock("next-auth/next", () => ({
  getServerSession: vi.fn(),
}));

vi.mock("~/server/auth", () => ({
  authOptions: {},
}));

vi.mock("@/lib/multiTenantDb", () => ({
  getCurrentTenantId: vi.fn(),
}));

const { db } = vi.hoisted(() => ({
  db: {
    projectCodeRepositoryConfig: { findUnique: vi.fn(), update: vi.fn() },
  },
}));
vi.mock("@/lib/db", () => ({ baseDb: db }));

vi.mock("~/lib/queues", () => ({
  getRepoCacheQueue: vi.fn(),
}));

vi.mock("~/lib/integrations/importAuthorization", () => ({
  authorizeProjectAdminForProject: vi.fn(),
}));

import { getCurrentTenantId } from "@/lib/multiTenantDb";
import { getServerSession } from "next-auth/next";
import { authorizeProjectAdminForProject } from "~/lib/integrations/importAuthorization";
import { JOB_REFRESH_SINGLE_REPO_CACHE } from "~/lib/queueNames";
import { getRepoCacheQueue } from "~/lib/queues";
import { POST } from "./route";

// A project admin whose global access is USER (effective role carries
// Settings canAddEdit) — the case the old access-level check rejected.
const session = {
  user: { id: "user-1", access: "USER" },
  expires: "2099-01-01T00:00:00.000Z",
} satisfies Session;

interface QueueMock {
  getJob: Mock;
  add: Mock;
}

function request(body: unknown) {
  return new NextRequest(
    "http://localhost/api/code-repositories/8/refresh-cache",
    {
      method: "POST",
      body: typeof body === "string" ? body : JSON.stringify(body),
      headers: { "Content-Type": "application/json" },
    }
  );
}

function makeParams() {
  return { params: Promise.resolve({ id: "8" }) };
}

function makeQueue(existing: Record<string, unknown> | null = null): QueueMock {
  return {
    getJob: vi.fn().mockResolvedValue(existing),
    add: vi.fn().mockResolvedValue({ id: "refresh-cache-9" }),
  };
}

function asQueue(queue: QueueMock): Queue {
  // Only getJob/add are reached through enqueueRepoJob; the rest of the
  // BullMQ Queue surface is irrelevant to this route.
  return queue as unknown as Queue;
}

describe("POST /api/code-repositories/[id]/refresh-cache", () => {
  let queue: QueueMock;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => {});
    queue = makeQueue();
    vi.mocked(getServerSession).mockResolvedValue(session);
    vi.mocked(getCurrentTenantId).mockReturnValue(undefined);
    vi.mocked(getRepoCacheQueue).mockReturnValue(asQueue(queue));
    vi.mocked(authorizeProjectAdminForProject).mockResolvedValue({
      ok: true,
      status: 200,
      projectId: 5,
    });
    db.projectCodeRepositoryConfig.findUnique.mockResolvedValue({
      id: 9,
      cacheEnabled: true,
      projectId: 5,
    });
    db.projectCodeRepositoryConfig.update.mockResolvedValue({});
  });

  it("returns 401 without a session", async () => {
    vi.mocked(getServerSession).mockResolvedValue(null);

    const res = await POST(request({ projectConfigId: 9 }), makeParams());

    expect(res.status).toBe(401);
  });

  it("returns 403 for a user who is not a project admin of the config's project", async () => {
    vi.mocked(authorizeProjectAdminForProject).mockResolvedValue({
      ok: false,
      status: 403,
      error: "Forbidden",
    });

    const res = await POST(request({ projectConfigId: 9 }), makeParams());

    expect(res.status).toBe(403);
    expect(authorizeProjectAdminForProject).toHaveBeenCalledWith(session, 5);
    expect(queue.add).not.toHaveBeenCalled();
  });

  it("returns 400 without a config id or with a malformed body", async () => {
    expect((await POST(request({}), makeParams())).status).toBe(400);
    expect((await POST(request("{nope"), makeParams())).status).toBe(400);
  });

  it("returns 404 when the config does not exist", async () => {
    db.projectCodeRepositoryConfig.findUnique.mockResolvedValue(null);

    const res = await POST(request({ projectConfigId: 9 }), makeParams());

    expect(res.status).toBe(404);
  });

  it("returns 400 when caching is disabled for the config", async () => {
    db.projectCodeRepositoryConfig.findUnique.mockResolvedValue({
      id: 9,
      cacheEnabled: false,
      projectId: 5,
    });

    const res = await POST(request({ projectConfigId: 9 }), makeParams());

    expect(res.status).toBe(400);
    expect(queue.add).not.toHaveBeenCalled();
  });

  it("returns 503 when the queue is unavailable", async () => {
    vi.mocked(getRepoCacheQueue).mockReturnValue(null);

    const res = await POST(request({ projectConfigId: 9 }), makeParams());

    expect(res.status).toBe(503);
  });

  it("queues the refresh for a project admin whose global access is USER", async () => {
    vi.mocked(getCurrentTenantId).mockReturnValue("tenant-a");
    queue.add.mockResolvedValue({ id: "refresh-cache-tenant-a-9" });

    const res = await POST(request({ projectConfigId: "9" }), makeParams());

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      queued: true,
      jobId: "refresh-cache-tenant-a-9",
    });
    expect(authorizeProjectAdminForProject).toHaveBeenCalledWith(session, 5);
    expect(db.projectCodeRepositoryConfig.update).toHaveBeenCalledWith({
      where: { id: 9 },
      data: { cacheStatus: "pending", cacheError: null },
    });
    expect(queue.add).toHaveBeenCalledWith(
      JOB_REFRESH_SINGLE_REPO_CACHE,
      { configId: 9, tenantId: "tenant-a" },
      { jobId: "refresh-cache-tenant-a-9" }
    );
  });

  it("joins a refresh already queued for the same config instead of adding another", async () => {
    queue = makeQueue({
      id: "refresh-cache-9",
      getState: vi.fn().mockResolvedValue("waiting"),
      remove: vi.fn(),
    });
    vi.mocked(getRepoCacheQueue).mockReturnValue(asQueue(queue));

    const res = await POST(request({ projectConfigId: 9 }), makeParams());

    expect(await res.json()).toEqual({ queued: true, jobId: "refresh-cache-9" });
    expect(queue.add).not.toHaveBeenCalled();
    expect(db.projectCodeRepositoryConfig.update).not.toHaveBeenCalled();
  });
});
