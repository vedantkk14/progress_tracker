import { unwrap, type Client } from "../../lib/supabase";
import { addDays } from "../reports/service";
import { dayStart, type Task } from "../tasks/model";

export const categories = [
  "Bug fix",
  "Deployment",
  "Client meeting",
  "Code review",
  "Integration issue",
  "Additional work",
] as const;
export const activityTypes = [
  "Work logs",
  "Unplanned work",
  "Task creation",
  "Assignment",
  "Progress",
  "Deadline",
  "Blockers",
  "Comments",
  "Review submission",
  "Status",
  "Task edits",
  "Checklist",
  "Attachments",
  "Dependencies",
];
export type LogFields = {
  work_date: string;
  category: string | null;
  completed_work: string;
  updated_progress: number;
  minutes: number | null;
  blockers: string;
  tomorrow_plan: string;
  github_url: string | null;
  screenshot_path: string | null;
};
export type WorkLog = LogFields & {
  id: string;
  project_id: string;
  task_id: string;
  author_id: string;
  previous_progress: number;
  created_at: string;
  updated_at: string;
  version: number;
};
export type Event = {
  id: string;
  project_id: string;
  task_id: string;
  actor_id: string | null;
  created_at: string;
  action: string;
  types: string[];
  before_data: Record<string, unknown> | null;
  after_data: Record<string, unknown>;
  log_id: string | null;
};
export type Filters = {
  member: string;
  project: string;
  date: string;
  type: string;
};
export const emptyFilters: Filters = {
  member: "",
  project: "",
  date: "",
  type: "",
};
const bucket = "work-screenshots";

export async function loadFeed(
  client: Client,
  w: string,
  filters: Filters,
  limit: number,
) {
  let query = client
    .from("team_activity")
    .select(
      "id,project_id,task_id,actor_id,created_at,action,types,before_data,after_data,log_id",
    )
    .eq("workspace_id", w);
  if (filters.member) query = query.eq("actor_id", filters.member);
  if (filters.project) query = query.eq("project_id", filters.project);
  if (filters.type) query = query.contains("types", [filters.type]);
  if (filters.date) {
    query = query
      .gte("created_at", dayStart(filters.date).toISOString())
      .lt("created_at", dayStart(addDays(filters.date, 1)).toISOString());
  }
  return unwrap(
    await query
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(limit)
      .returns<Event[]>(),
  );
}
export async function loadSummaries(
  client: Client,
  w: string,
  filters: Filters,
) {
  let query = client.from("work_logs").select("*").eq("workspace_id", w);
  if (filters.member) query = query.eq("author_id", filters.member);
  if (filters.project) query = query.eq("project_id", filters.project);
  if (filters.date) query = query.eq("work_date", filters.date);
  if (filters.type === "Unplanned work")
    query = query.not("category", "is", null);
  const rows: WorkLog[] = [];
  for (let offset = 0; ; offset += 500) {
    const batch = unwrap(
      await query
        .order("work_date", { ascending: false })
        .order("created_at", { ascending: false })
        .order("id")
        .range(offset, offset + 499)
        .returns<WorkLog[]>(),
    );
    rows.push(...batch);
    if (batch.length < 500) return rows;
  }
}
export async function loadRevisions(client: Client, w: string, log: string) {
  return unwrap(
    await client
      .from("work_log_history")
      .select("after_data")
      .eq("workspace_id", w)
      .eq("log_id", log)
      .order("version", { ascending: false })
      .returns<{ after_data: WorkLog }[]>(),
  ).map((r) => r.after_data);
}

export async function submitLog(
  client: Client,
  w: string,
  user: string,
  project: string,
  task: Task | undefined,
  entry: WorkLog | undefined,
  fields: LogFields,
  reviewer: string | null,
  request: string,
  file?: File,
) {
  const storage = client.storage.from(bucket);
  if (file?.size) {
    if (
      !["image/png", "image/jpeg", "image/webp"].includes(file.type) ||
      file.size > 5242880
    )
      throw new Error("Choose a PNG, JPEG or WebP screenshot up to 5 MB.");
    const path = [w, user, crypto.randomUUID()].join("/");
    unwrap(
      await storage.upload(path, file, {
        upsert: false,
        contentType: file.type,
      }),
    );
    fields.screenshot_path = path;
  }
  const result = await client.rpc("log_work", {
    w,
    project,
    task: task?.id ?? null,
    entry: entry?.id ?? null,
    request_id: request,
    details: { ...fields, reviewer_id: reviewer },
    expected_revision: task?.revision ?? null,
    expected_version: entry?.version ?? null,
  });
  if (result.error) {
    if (file?.size && fields.screenshot_path)
      await storage.remove([fields.screenshot_path]);
    throw new Error(result.error.message);
  }
  return unwrap(result);
}

export async function downloadScreenshot(client: Client, path: string) {
  const blob = unwrap(await client.storage.from(bucket).download(path));
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download =
    "work-screenshot." +
    (({ "image/jpeg": "jpg", "image/webp": "webp" } as Record<string, string>)[
      blob.type
    ] ?? "png");
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
