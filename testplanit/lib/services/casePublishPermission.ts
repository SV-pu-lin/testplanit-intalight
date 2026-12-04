import { ApplicationArea } from "~/zenstack/models";
import { baseDb } from "~/lib/db";
import { resolveEffectiveProjectRoleId } from "~/lib/services/effectiveRole";

/**
 * P0 `canPublishCase`: who may push a QuickScript preview to the QA repo.
 *
 * Implemented on top of the existing `TestCaseRepository.canApprove` bit so the
 * permission ships without a schema migration. ADMIN / PROJECTADMIN still pass
 * through the same ladder as other project writes; an explicit NO_ACCESS row
 * denies even PROJECTADMIN, matching `userCanAddEditAreas`.
 */
export async function userCanPublishCase(
  userId: string,
  projectId: number,
  userAccess?: string | null
): Promise<boolean> {
  if (userAccess === "ADMIN") return true;

  const roleId = await resolveEffectiveProjectRoleId(userId, projectId, baseDb);
  if (roleId == null) return false;
  if (userAccess === "PROJECTADMIN") return true;

  const row = await baseDb.rolePermission.findFirst({
    where: { roleId, area: ApplicationArea.TestCaseRepository },
    select: { canApprove: true },
  });
  return row?.canApprove === true;
}
