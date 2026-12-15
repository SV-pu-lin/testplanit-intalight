import { getCurrentTenantId } from "@/lib/multiTenantDb";
import { baseDb } from "@/lib/db";
import { getServerSession } from "next-auth/next";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod/v4";
import { authorizeProjectAdminForProject } from "~/lib/integrations/importAuthorization";
import { getRepoCacheQueue } from "~/lib/queues";
import { enqueueRepoJob } from "~/lib/services/impact/repoJobs";
import { authOptions } from "~/server/auth";

interface RouteParams {
  params: Promise<{ id: string }>;
}

const bodySchema = z.object({
  projectConfigId: z.coerce.number().int().positive(),
});

/**
 * POST /api/code-repositories/[id]/refresh-cache
 * This endpoint kicks off a code-repository cache refresh (file listings +
 * contents). The actual fetch runs in the repo-cache worker so a
 * rate-limited provider can't time out (or HTML-error) the HTTP request —
 * the UI polls the config's cacheStatus for completion.
 */
export async function POST(req: NextRequest, { params }: RouteParams) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    // params.id is the repository id (for URL consistency); the config is the unit of work.
    await params;

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json(
        { error: "Invalid request body" },
        { status: 400 }
      );
    }
    const parsed = bodySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "projectConfigId is required" },
        { status: 400 }
      );
    }
    const { projectConfigId: configId } = parsed.data;

    const config = await baseDb.projectCodeRepositoryConfig.findUnique({
      where: { id: configId },
      select: { id: true, cacheEnabled: true, projectId: true },
    });

    if (!config) {
      return NextResponse.json(
        { error: "Configuration not found" },
        { status: 404 }
      );
    }

    // Project-admin gate on the config's own project — the same authority
    // the QuickScript settings page and the config's write policy key off.
    const auth = await authorizeProjectAdminForProject(
      session,
      config.projectId
    );
    if (!auth.ok) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    if (!config.cacheEnabled) {
      return NextResponse.json(
        { error: "File caching is disabled for this project" },
        { status: 400 }
      );
    }

    const queue = getRepoCacheQueue();
    if (!queue) {
      return NextResponse.json(
        {
          error:
            "Background job queue is not available. Ensure the repo-cache worker is running.",
        },
        { status: 503 }
      );
    }

    const tenantId = getCurrentTenantId();

    // One refresh per config+tenant at a time: a click while one is queued
    // or running joins it. `pending` marks the request; the queue-backed
    // status resolver reports it as queued until the worker picks it up.
    const { jobId } = await enqueueRepoJob(queue, {
      kind: "refresh-cache",
      configId,
      tenantId,
      beforeAdd: async () => {
        await baseDb.projectCodeRepositoryConfig.update({
          where: { id: configId },
          data: { cacheStatus: "pending", cacheError: null },
        });
      },
    });

    return NextResponse.json({ queued: true, jobId });
  } catch (err: unknown) {
    console.error("[POST refresh-cache]:", err);
    const message =
      err instanceof Error ? err.message : "Internal server error";
    return NextResponse.json(
      { success: false, error: message },
      { status: 500 }
    );
  }
}
