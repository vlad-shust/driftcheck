// src/lib/auth/identity.ts
//
// Identity helpers — wrap the signed-cookie session over a DB lookup so
// callers receive a real `User` row (not just a uid). Deps are injectable
// so tests can substitute mocks without `vi.mock`-ing the DB module.
//
// Phase 1 assumption: one workspace per paying user. `getWorkspaceForUser`
// picks the most-recently-created non-deleted workspace. Multi-workspace
// UX is V1.5.

import { and, desc, eq, isNull } from "drizzle-orm";
import { getDb, type Db } from "@/lib/db/client";
import { users, workspaces, type User, type Workspace } from "@/lib/db/schema";
import type { UserId } from "@/lib/types/brand";
import { readSessionCookie } from "./session";

export class UnauthorizedError extends Error {
  constructor(message = "unauthorized") {
    super(message);
    this.name = "UnauthorizedError";
  }
}

export interface IdentityDeps {
  db?: Db;
  readSession?: () => Promise<{ userId: UserId } | null>;
}

export async function getCurrentUser(
  deps: IdentityDeps = {},
): Promise<User | null> {
  const session = await (deps.readSession ?? readSessionCookie)();
  if (!session) return null;
  const db = deps.db ?? getDb();
  const rows = await db
    .select()
    .from(users)
    .where(eq(users.id, session.userId))
    .limit(1);
  return rows[0] ?? null;
}

export async function requireUser(deps: IdentityDeps = {}): Promise<User> {
  const u = await getCurrentUser(deps);
  if (!u) throw new UnauthorizedError();
  return u;
}

export async function getWorkspaceForUser(
  userId: UserId,
  deps: { db?: Db } = {},
): Promise<Workspace | null> {
  const db = deps.db ?? getDb();
  const rows = await db
    .select()
    .from(workspaces)
    .where(and(eq(workspaces.ownerUserId, userId), isNull(workspaces.deletedAt)))
    .orderBy(desc(workspaces.createdAt))
    .limit(1);
  return rows[0] ?? null;
}
