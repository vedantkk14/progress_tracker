import { createClient } from "@supabase/supabase-js";

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;

export function connect() {
  if (!url || !key || !key.startsWith("sb_publishable_")) return null;
  return createClient(url, key, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
  });
}

export type Client = NonNullable<ReturnType<typeof connect>>;
type Result = { error: { message: string } | null; data?: unknown };
export function unwrap<T extends Result>(result: T): NonNullable<T["data"]> {
  if (result.error)
    throw new Error(
      /failed to fetch|networkerror|load failed/i.test(result.error.message)
        ? "Could not reach the server. Check your connection and try again."
        : result.error.message,
    );
  return result.data!;
}

const page = 1000;
/** Reads every row. The API returns at most 1,000 per request, so the query needs a stable order. */
export async function loadAll<Row>(
  query: (
    from: number,
    to: number,
  ) => PromiseLike<{ data: Row[] | null; error: { message: string } | null }>,
) {
  const rows: Row[] = [];
  for (let from = 0; ; from += page) {
    const batch = unwrap(await query(from, from + page - 1));
    rows.push(...batch);
    if (batch.length < page) return rows;
  }
}
