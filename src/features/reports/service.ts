import { unwrap, type Client } from "../../lib/supabase";
import type { Contribution } from "../contributions/service";

export type Dashboard = {
  today: string;
  metrics: {
    projects: number;
    completed: number;
    pending: number;
    overdue: number;
    blocked: number;
    reviews: number;
  };
  team: {
    user_id: string;
    items: number;
    logs: number;
    tasks: number;
    minutes: number;
    on_leave: boolean;
    latest: {
      task_id: string;
      kind: string;
      detail: string;
      at: string;
    } | null;
  }[];
  week: { day: string; logs: number; reviews: number; updates: number }[];
};
export type TrendPoint = {
  day: string;
  project_id: string;
  planned: number;
  accepted: number;
};
export type MemberProfile = {
  today: string;
  streaks: {
    current_streak: number;
    longest_streak: number;
    working_days: number;
  };
  contribution: Contribution | null;
  tasks: { assigned: number; completed: number; bugs: number };
  features: number;
  days: Record<string, number>;
  leave: string[];
};
export type DayEntry = {
  kind: string;
  ref: string;
  task_id: string;
  detail: string;
  minutes: number | null;
  day: string;
  created_at: string;
};
export type Grain = "day" | "week" | "month";
export type Report = {
  today: string;
  members: Contribution[];
  projects: {
    id: string;
    name: string;
    status: string;
    deadline: string | null;
    planned: number;
    accepted: number;
    percent: number | null;
    open_tasks: number;
    overdue: number;
    remaining: number;
  }[];
  summary: {
    period: string;
    items: number;
    logs: number;
    minutes: number;
    people: number;
    completed: number;
    points: number;
  }[];
  deadlines: {
    id: string;
    task_code: string;
    name: string;
    project_id: string;
    assignee_id: string;
    status: string;
    original_deadline: string | null;
    deadline: string;
    finished: string | null;
    result: "On time" | "Late" | "Overdue" | "Upcoming";
  }[];
  reassignments: {
    id: number;
    task_id: string;
    task_code: string;
    name: string;
    project_id: string;
    previous_assignee: string;
    new_assignee: string;
    reason: string;
    previous_progress: number;
    day: string;
  }[];
  unplanned: {
    id: string;
    task_code: string;
    name: string;
    project_id: string;
    author_id: string;
    category: string;
    day: string;
    minutes: number;
    status: string;
    accepted: number;
  }[];
};
export type ReportFilters = {
  from: string;
  to: string;
  project: string;
  member: string;
  grain: Grain;
};
export type Holiday = { day: string; name: string };
export type Leave = {
  id: string;
  user_id: string;
  start_date: string;
  end_date: string;
  reason: string;
  status: "Pending" | "Approved" | "Declined";
};

/** Date arithmetic on YYYY-MM-DD strings, independent of the browser timezone. */
export function addDays(day: string, count: number) {
  const date = new Date(day + "T00:00:00Z");
  date.setUTCDate(date.getUTCDate() + count);
  return date.toISOString().slice(0, 10);
}
export const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(to) - Date.parse(from)) / 86400000);
export const formatDay = (
  day: string,
  options: Intl.DateTimeFormatOptions = { day: "numeric", month: "short" },
) =>
  new Date(day + "T00:00:00Z").toLocaleDateString("en-GB", {
    ...options,
    timeZone: "UTC",
  });
export const longDay = (day: string) =>
  formatDay(day, {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
export const hours = (minutes: number) => Math.round(minutes / 6) / 10;
export const onTime = (c: Pick<Contribution, "on_time" | "with_deadline">) =>
  c.with_deadline ? Math.round((100 * c.on_time) / c.with_deadline) : null;

export async function loadDashboard(
  client: Client,
  w: string,
): Promise<Dashboard> {
  return unwrap(await client.rpc("dashboard_report", { w }));
}
export async function loadTrend(
  client: Client,
  w: string,
  project: string | null,
  to_day: string,
): Promise<TrendPoint[]> {
  return unwrap(
    await client.rpc("progress_history", {
      w,
      project,
      from_day: addDays(to_day, -84),
      to_day,
      step: 7,
    }),
  );
}
export async function loadMember(
  client: Client,
  w: string,
  person: string,
): Promise<MemberProfile> {
  return unwrap(await client.rpc("member_profile", { w, person }));
}
export async function loadReport(
  client: Client,
  w: string,
  f: ReportFilters,
): Promise<Report> {
  return unwrap(
    await client.rpc("workspace_report", {
      w,
      from_day: f.from,
      to_day: f.to,
      project: f.project || null,
      person: f.member || null,
      grain: f.grain,
    }),
  );
}
/** Work on one day, or the most recent work when no day is given. */
export async function loadWork(
  client: Client,
  w: string,
  person: string,
  day?: string,
) {
  let query = client
    .from("member_activity")
    .select("kind,ref,task_id,detail,minutes,day,created_at")
    .eq("workspace_id", w)
    .eq("user_id", person);
  if (day) query = query.eq("day", day);
  return unwrap(
    await query
      .order("day", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(day ? 200 : 10)
      .returns<DayEntry[]>(),
  );
}
export async function loadCalendar(client: Client, w: string) {
  const [holidays, leave] = await Promise.all([
    client
      .from("holidays")
      .select("day,name")
      .eq("workspace_id", w)
      .order("day", { ascending: false })
      .returns<Holiday[]>(),
    client
      .from("leave_requests")
      .select("id,user_id,start_date,end_date,reason,status")
      .eq("workspace_id", w)
      .order("start_date", { ascending: false })
      .limit(200)
      .returns<Leave[]>(),
  ]);
  return { holidays: unwrap(holidays), leave: unwrap(leave) };
}
export const calendarKey = (w: string) => ["workspace", w, "calendar"];

type Cell = string | number | null;
export function toCsv(header: string[], rows: Cell[][]) {
  const cell = (value: Cell) => {
    let text = String(value ?? "");
    // Spreadsheets run text that starts like a formula. Numbers are safe as they are.
    if (typeof value === "string" && /^[=+\-@\t\r]/.test(text))
      text = "'" + text;
    return /[",\r\n]/.test(text)
      ? '"' + text.replaceAll('"', '""') + '"'
      : text;
  };
  return [header, ...rows].map((row) => row.map(cell).join(",")).join("\r\n");
}
export function downloadCsv(name: string, header: string[], rows: Cell[][]) {
  // The byte order mark makes Excel read the file as UTF-8.
  const url = URL.createObjectURL(
    new Blob(["\ufeff" + toCsv(header, rows)], {
      type: "text/csv;charset=utf-8",
    }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = name + ".csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
