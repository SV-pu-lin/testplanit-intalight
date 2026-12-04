import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockResolveRole, mockFindFirst } = vi.hoisted(() => ({
  mockResolveRole: vi.fn(),
  mockFindFirst: vi.fn(),
}));

vi.mock("~/lib/services/effectiveRole", () => ({
  resolveEffectiveProjectRoleId: mockResolveRole,
}));
vi.mock("~/lib/db", () => ({
  baseDb: { rolePermission: { findFirst: mockFindFirst } },
}));

import { userCanPublishCase } from "./casePublishPermission";

beforeEach(() => {
  vi.clearAllMocks();
  mockResolveRole.mockResolvedValue(7);
  mockFindFirst.mockResolvedValue({ canApprove: true });
});

describe("userCanPublishCase", () => {
  it("ADMIN passes without a role lookup", async () => {
    await expect(userCanPublishCase("u1", 5, "ADMIN")).resolves.toBe(true);
    expect(mockResolveRole).not.toHaveBeenCalled();
  });

  it("NO_ACCESS / unresolved role denies even PROJECTADMIN", async () => {
    mockResolveRole.mockResolvedValue(null);
    await expect(userCanPublishCase("u1", 5, "PROJECTADMIN")).resolves.toBe(false);
    expect(mockFindFirst).not.toHaveBeenCalled();
  });

  it("PROJECTADMIN passes after a resolved role", async () => {
    await expect(userCanPublishCase("u1", 5, "PROJECTADMIN")).resolves.toBe(true);
    expect(mockFindFirst).not.toHaveBeenCalled();
  });

  it("requires TestCaseRepository.canApprove", async () => {
    mockFindFirst.mockResolvedValue({ canApprove: false });
    await expect(userCanPublishCase("u1", 5, "USER")).resolves.toBe(false);
    expect(mockFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { roleId: 7, area: "TestCaseRepository" } })
    );
  });
});
