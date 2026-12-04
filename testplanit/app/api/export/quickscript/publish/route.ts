import { NextRequest, NextResponse } from "next/server";
import { z } from "zod/v4";
import { getServerAuthSession } from "~/server/auth";
import { userHasProjectAccess } from "~/lib/services/projectAccess";
import { userCanPublishCase } from "~/lib/services/casePublishPermission";
import { getQuickScriptReadiness } from "~/lib/services/quickscript-generation";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

const MAX_CODE_CHARS = 256_000;

const bodySchema = z.object({
  projectId: z.number().int().positive(),
  caseId: z.number().int().positive(),
  templateId: z.number().int().positive().optional(),
  code: z.string().min(1).max(MAX_CODE_CHARS),
  generatedBy: z.literal("ai"),
  truncated: z.boolean().optional(),
  contextFiles: z.array(z.string()).max(500).optional(),
});

function failure(status: number, code: string, message: string) {
  return NextResponse.json({ error: { code, message } }, { status });
}

export async function POST(request: NextRequest) {
  const session = await getServerAuthSession();
  if (!session?.user?.id) {
    return failure(401, "unauthorized", "Unauthorized");
  }

  let body: z.infer<typeof bodySchema>;
  try {
    body = bodySchema.parse(await request.json());
  } catch {
    return failure(400, "casebot_request_invalid", "Invalid request body");
  }
  if (body.truncated === true) {
    return failure(422, "casebot_quickscript_truncated", "Generated script was truncated");
  }

  const hasAccess = await userHasProjectAccess(
    { id: session.user.id, access: session.user.access },
    body.projectId
  );
  if (!hasAccess) {
    return failure(404, "casebot_project_not_found", "Project not found or access denied");
  }

  if (!(await userCanPublishCase(session.user.id, body.projectId, session.user.access))) {
    return failure(403, "casebot_forbidden", "No publish permission for this project");
  }

  const readiness = await getQuickScriptReadiness(body.projectId);
  if (!readiness.quickScriptEnabled) {
    return failure(403, "casebot_quickscript_disabled", "QuickScript is not enabled for this project");
  }

  const baseUrl = String(process.env.CASEBOT_URL || "").replace(/\/+$/, "");
  const token = String(process.env.CASEBOT_TOKEN || "");
  if (!baseUrl || !token) {
    return failure(503, "casebot_config_missing", "case-bot service is not configured");
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30_000);
  try {
    const response = await fetch(`${baseUrl}/publish`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        projectId: body.projectId,
        caseId: body.caseId,
        templateId: body.templateId,
        code: body.code,
        generatedBy: body.generatedBy,
        truncated: false,
        contextFiles: body.contextFiles ?? [],
        actor: session.user.email ?? session.user.id,
      }),
      signal: controller.signal,
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok) {
      const code = payload?.error?.code || `casebot_http_${response.status}`;
      const message = payload?.error?.message || `case-bot HTTP ${response.status}`;
      const status = response.status === 409 || response.status === 422 ? response.status : 502;
      return failure(status, code, message);
    }
    return NextResponse.json({ ok: true, ...payload });
  } catch (error) {
    if (controller.signal.aborted) {
      return failure(504, "casebot_timeout", "case-bot request timed out");
    }
    return failure(502, "casebot_unreachable", "case-bot service is unreachable");
  } finally {
    clearTimeout(timeout);
  }
}
