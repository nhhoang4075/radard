/**
 * Password reset links live in Better Auth's `verification` table as `reset-password:<token>` with the user id as the value.
 * A user keeps at most one live link: making a new one, or finishing a reset, removes the others.
 */
import { type Database, verification } from "@radard/db";
import { and, eq, like } from "drizzle-orm";

type Executor = Pick<Database, "delete">;

export async function dropResetLinks(db: Executor, userId: string): Promise<void> {
  await db
    .delete(verification)
    .where(and(like(verification.identifier, "reset-password:%"), eq(verification.value, userId)));
}
