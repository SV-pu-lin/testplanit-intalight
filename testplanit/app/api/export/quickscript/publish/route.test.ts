import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockGetServerAuthSession,
  mockUserHasProjectAccess,
  mockUserCanPublishCase,
  mockGetQuickScriptReadiness,
} = vi.hoisted(() => ({
  mockGetServerAuthSession: vi.fn(),
  mockUserHasProjectAccess: vi.fn(),
  mockUserCanPublishCase: vi.fn(),
  mockGetQuickScriptReadiness: vi.fn(),
}));

vi.mock("~/server/auth", () => ({
  getServerAuthSession: mockGetServerAuthSession,
}));
vi.mock("~/lib/services/projectAccess", () => ({
  userHasProjectAccess: mockUserHasProjectAccess,
}));
vi.mock("~/lib/services/casePublishPermission", () => ({
  userCanPublishCase: mockUserCanPublishCase,
}));
vi.mock("~/lib/services/quickscript-generation", () => ({
  getQuickScriptReadiness: mockGetQuickScriptReadiness,
}));

import { POST } from "./route";

function req(body: unknown): NextRequest {
  return new NextRequest(
    new URL("http://localhost/api/export/quickscript/publish"),
    {
      method: "POST",
      body: JSON.stringify(body),
      headers: { "content-type": "application/json" },
    }
  );
}

const body = {
  projectId: 4,
  caseId: 3363,
  templateId: 52,
  code: "test('[3363]', () => {})",
  generatedBy: "ai" as const,
  contextFiles: [],
};

const originalEnv = { ...process.env };

beforeEach(() => {
  vi.clearAllMocks();
  process.env.CASEBOT_URL = "http://case-bot:3022";
  process.env.CASEBOT_TOKEN = "t".repeat(64);
  mockGetServerAuthSession.mockResolvedValue({
    user: { id: "u1", email: "qa@example.com", access: "ADMIN" },
  });
  mockUserHasProjectAccess.mockResolvedValue(true);
  mockUserCanPublishCase.mockResolvedValue(true);
  mockGetQuickScriptReadiness.mockResolvedValue({
    quickScriptEnabled: true,
    hasActiveLlm: true,
    hasCodeContext: true,
  });
});

afterEach(() => {
  process.env = { ...originalEnv };
  vi.unstubAllGlobals();
});

describe("POST /api/export/quickscript/publish", () => {
  it("401 when unauthenticated", async () => {
    mockGetServerAuthSession.mockResolvedValue(null);
    const response = await POST(req(body));
    expect(response.status).toBe(401);
  });

  it("404 when the user lacks project access", async () => {
    mockUserHasProjectAccess.mockResolvedValue(false);
    const response = await POST(req(body));
    expect(response.status).toBe(404);
  });

  it("403 when canPublishCase is false", async () => {
    mockUserCanPublishCase.mockResolvedValue(false);
    const response = await POST(req(body));
    expect(response.status).toBe(403);
    expect((await response.json()).error.code).toBe("casebot_forbidden");
  });

  it("403 when QuickScript is disabled", async () => {
    mockGetQuickScriptReadiness.mockResolvedValue({
      quickScriptEnabled: false,
      hasActiveLlm: true,
      hasCodeContext: false,
    });
    const response = await POST(req(body));
    expect(response.status).toBe(403);
  });

  it("422 when the preview is truncated", async () => {
    const response = await POST(req({ ...body, truncated: true }));
    expect(response.status).toBe(422);
    expect(mockUserCanPublishCase).not.toHaveBeenCalled();
  });

  it("503 when the service is not configured", async () => {
    delete process.env.CASEBOT_URL;
    const response = await POST(req(body));
    expect(response.status).toBe(503);
  });

  it("200 returns the case-bot payload and passes the actor", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        ok: true,
        caseId: "OCT-WEB-3363",
        prUrl: "https://example/pr/1",
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const response = await POST(req(body));
    expect(response.status).toBe(200);
    expect((await response.json()).prUrl).toBe("https://example/pr/1");
    expect(fetchMock).toHaveBeenCalledWith(
      "http://case-bot:3022/publish",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          Authorization: `Bearer ${"t".repeat(64)}`,
        }),
      })
    );
    const sent = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(sent).toMatchObject({
      projectId: 4,
      caseId: 3363,
      generatedBy: "ai",
      actor: "qa@example.com",
    });
  });

  it("409 maps to a conflict", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 409,
        json: async () => ({
          error: { code: "casebot_publish_busy", message: "busy" },
        }),
      })
    );
    const response = await POST(req(body));
    expect(response.status).toBe(409);
    expect((await response.json()).error.code).toBe("casebot_publish_busy");
  });

  it("502 when the service is unreachable", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("ECONNREFUSED")));
    const response = await POST(req(body));
    expect(response.status).toBe(502);
    expect((await response.json()).error.code).toBe("casebot_unreachable");
  });
});
