// Older workspaces may not have the skills, connectors or channels migrations yet.
export async function optionalContext<T>(query: Promise<T>, fallback: T): Promise<T> {
  try {
    return await query;
  } catch (error) {
    const cause = error instanceof Error ? error.cause ?? error : error;
    if (cause && typeof cause === "object" && "code" in cause && cause.code === "42P01") {
      console.warn("[chat] Optional context unavailable. Check database migrations 0013 and 0014.");
      return fallback;
    }
    throw error;
  }
}
