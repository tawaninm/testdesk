import type { Pool } from "pg";
import type { components, operations } from "../../../shared/api.ts";
import { ConflictError, ForbiddenError, NotFoundError } from "../errors.ts";
import {
  createProjectWithOwner,
  deleteMember,
  findActiveProjectById,
  findMembersForRemovalCheck,
  findProjectMembership,
  findUserByEmailIgnoreCase,
  insertMember,
  listProjectMembers,
  listUserProjects,
  lockProjectRow,
  softDeleteProject,
  withTransaction,
  type Role,
} from "../repositories/projectRepository.ts";
import { OPEN_BUG_STATUSES } from "./bugStatus.ts";
import { isUniqueViolation, toIsoString } from "../rows.ts";

export type Project = components["schemas"]["Project"];
export type ProjectInput = components["schemas"]["ProjectInput"];
export type ProjectSummary = components["schemas"]["ProjectSummary"];
export type Member = components["schemas"]["Member"];
export type AddMemberInput = operations["addMember"]["requestBody"]["content"]["application/json"];

export interface ProjectMembership {
  projectId: string;
  role: Role;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function isValidUuid(value: string): boolean {
  return UUID_RE.test(value);
}

/**
 * Checks whether `userId` is a member of an active (non-deleted) project.
 * Non-UUID projectIds return null immediately without hitting Postgres.
 */
export async function checkProjectMembership(
  pool: Pool,
  projectId: string,
  userId: string,
): Promise<ProjectMembership | null> {
  if (!isValidUuid(projectId)) {
    return null;
  }

  const role = await findProjectMembership(pool, projectId, userId);
  if (!role) {
    return null;
  }

  return { projectId, role };
}

export async function createProject(
  pool: Pool,
  userId: string,
  input: ProjectInput,
): Promise<Project> {
  const row = await createProjectWithOwner(pool, {
    name: input.name,
    description: input.description ?? "",
    createdBy: userId,
  });

  return {
    id: row.id,
    name: row.name,
    description: row.description,
    myRole: "owner",
    createdAt: toIsoString(row.createdAt),
  };
}

export async function listProjects(
  pool: Pool,
  userId: string,
  onlyProjectId?: string,
): Promise<ProjectSummary[]> {
  const rows = await listUserProjects(pool, userId, OPEN_BUG_STATUSES, onlyProjectId);
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    description: row.description,
    myRole: row.myRole,
    createdAt: toIsoString(row.createdAt),
    openBugs: Number(row.openBugs),
    lastRunAt: row.lastRunAt === null ? null : toIsoString(row.lastRunAt),
  }));
}

export async function getProject(
  pool: Pool,
  projectId: string,
  myRole: Role,
): Promise<Project> {
  const row = await findActiveProjectById(pool, projectId);
  if (!row) {
    throw new NotFoundError();
  }

  return {
    id: row.id,
    name: row.name,
    description: row.description,
    myRole,
    createdAt: toIsoString(row.createdAt),
  };
}

export async function deleteProject(pool: Pool, projectId: string): Promise<void> {
  const deleted = await softDeleteProject(pool, projectId);
  if (!deleted) {
    throw new NotFoundError();
  }
}

export async function listMembers(pool: Pool, projectId: string): Promise<Member[]> {
  return listProjectMembers(pool, projectId);
}

const alreadyMember = () => new ConflictError("already_member", "User is already a member of this project");

export async function addMember(
  pool: Pool,
  projectId: string,
  input: AddMemberInput,
): Promise<Member> {
  const user = await findUserByEmailIgnoreCase(pool, input.email);
  if (!user) {
    throw new NotFoundError();
  }
  if (!user.emailVerified) { // never reaches the insert, also when the membership is being removed at this moment
    if (await findProjectMembership(pool, projectId, user.id)) throw alreadyMember();
    throw new ConflictError("email_not_verified", "This person has not verified their email yet");
  }

  const role: Role = input.role ?? "member";
  try {
    await insertMember(pool, projectId, user.id, role);
  } catch (err) {
    if (isUniqueViolation(err)) {
      throw alreadyMember();
    }
    throw err;
  }

  return {
    userId: user.id,
    email: user.email,
    displayName: user.displayName,
    role,
  };
}

/**
 * Removes a member under a row-level lock on the project so concurrent removals
 * cannot leave a project with zero owners.
 */
export async function removeMember(
  pool: Pool,
  projectId: string,
  requesterId: string,
  targetUserId: string,
): Promise<void> {
  if (!isValidUuid(targetUserId)) {
    throw new NotFoundError();
  }

  await withTransaction(pool, async (client) => {
    const project = await lockProjectRow(client, projectId);
    if (!project || project.deletedAt !== null) {
      throw new NotFoundError();
    }

    const members = await findMembersForRemovalCheck(client, projectId, requesterId, targetUserId);
    const requester = members.find((m) => m.userId === requesterId);
    if (!requester) {
      throw new NotFoundError();
    }
    if (requester.role !== "owner") {
      throw new ForbiddenError("forbidden", "Owner role required");
    }

    const target = members.find((m) => m.userId === targetUserId);
    if (!target) {
      throw new NotFoundError();
    }

    if (target.role === "owner") {
      const ownerCount = members.filter((m) => m.role === "owner").length;
      if (ownerCount <= 1) {
        throw new ConflictError("last_owner", "Cannot remove the last owner of a project");
      }
    }

    await deleteMember(client, projectId, targetUserId);
  });
}
