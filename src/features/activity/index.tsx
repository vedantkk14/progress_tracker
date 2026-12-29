import { useState } from "react";
import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Download, History, Pencil } from "lucide-react";
import { Button, Modal } from "../../components/ui";
import { Avatar } from "../team";
import { clock, dayOf, personName, today, when } from "../tasks/model";
import { addDays, formatDay } from "../reports/service";
import { QueryState } from "../../components/State";
import type { Workspace } from "../workspace/data";
import type { Client } from "../../lib/supabase";
import {
  activityTypes,
  emptyFilters,
  loadFeed,
  loadSummaries,
  loadRevisions,
  downloadScreenshot,
  type Event,
  type Filters,
  type WorkLog,
} from "./service";

type Props = {
  data: Workspace;
  client: Client;
  workspace: string;
  user: string;
  openTask: (id: string) => void;
  edit: (entry: WorkLog) => void;
  preview?: boolean;
};
function dayLabel(date: string) {
  if (date === today()) return "Today";
  if (date === addDays(today(), -1)) return "Yesterday";
  return formatDay(date, { day: "numeric", month: "long", year: "numeric" });
}
function group<T>(rows: T[], key: (item: T) => string) {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const id = key(row);
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id)!.push(row);
  }
  return [...groups];
}
function LogBody({ log, client }: { log: WorkLog; client: Client }) {
  const [error, setError] = useState("");
  return (
    <div className="mt-2 space-y-1">
      <p className="whitespace-pre-wrap">{log.completed_work}</p>
      <p className="text-xs text-muted">
        {log.category && log.category + " · "}
        {log.previous_progress}% → {log.updated_progress}%
        {log.minutes ? " · " + log.minutes + " min" : ""}
      </p>
      {log.blockers && (
        <p className="whitespace-pre-wrap">
          <strong>Blockers</strong> {log.blockers}
        </p>
      )}
      {log.tomorrow_plan && (
        <p className="whitespace-pre-wrap">
          <strong>Tomorrow</strong> {log.tomorrow_plan}
        </p>
      )}
      <div className="flex gap-3 items-center">
        {log.github_url && (
          <a
            className="text-accent"
            href={log.github_url}
            target="_blank"
            rel="noreferrer"
          >
            GitHub
          </a>
        )}
        {log.screenshot_path && (
          <Button
            variant="ghost"
            onClick={async () => {
              try {
                await downloadScreenshot(client, log.screenshot_path!);
              } catch {
                setError("Could not download screenshot.");
              }
            }}
          >
            <Download />
            Screenshot
          </Button>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
function EventBody({ event, data }: { event: Event; data: Workspace }) {
  const before = event.before_data;
  const after = event.after_data;
  const changes = before
    ? Object.keys(after).filter(
        (k) =>
          !["revision", "updated_at"].includes(k) && before[k] !== after[k],
      )
    : [];
  const display = (field: string, value: unknown) => {
    if (
      field === "assignee_id" ||
      field === "reviewer_id" ||
      field === "user_id"
    )
      return personName(data, String(value));
    if (field === "feature_id")
      return data.features.find((f) => f.id === value)?.name ?? "—";
    if (field === "module_id")
      return data.modules.find((m) => m.id === value)?.name ?? "—";
    return String(value ?? "—") + (field === "progress" ? "%" : "");
  };
  if (event.action === "Created")
    return (
      <p className="text-muted text-sm">
        Assigned to {personName(data, String(after.assignee_id))}
      </p>
    );
  if (changes.length)
    return (
      <div className="text-sm mt-1">
        {changes.map((k) => (
          <p key={k}>
            {k.replace(/_id$/, "").replaceAll("_", " ")} ·{" "}
            {display(k, before?.[k])} → {display(k, after[k])}
          </p>
        ))}
      </div>
    );
  const row = after ?? before;
  return (
    <p className="mt-1 whitespace-pre-wrap">
      {String(
        row?.body ??
          row?.label ??
          row?.filename ??
          (row?.user_id
            ? personName(data, String(row.user_id))
            : data.tasks.find((t) => t.id === row?.depends_on)?.task_code) ??
          "",
      )}
    </p>
  );
}
function Author({
  client,
  data,
  id,
}: {
  client: Client;
  data: Workspace;
  id: string | null;
}) {
  const member = data.members.find((m) => m.user_id === id);
  return (
    <div className="flex gap-2 items-center">
      {member && <Avatar client={client} profile={member.profiles} />}
      <strong>
        {member?.profiles.display_name ?? (id ? "Former member" : "System")}
      </strong>
    </div>
  );
}
function Revisions({
  client,
  workspace,
  id,
  close,
}: Pick<Props, "client" | "workspace"> & { id: string; close: () => void }) {
  const query = useQuery({
    queryKey: ["workspace", workspace, "log", id],
    queryFn: () => loadRevisions(client, workspace, id),
  });
  return (
    <Modal title="Work log history" close={close} sheet>
      <QueryState query={query} className="py-3" />
      {query.data?.map((log) => (
        <div key={log.version} className="border-b py-4">
          <strong>
            {log.version === 1 ? "Created" : "Edited"} · {when(log.updated_at)}
          </strong>
          <p className="text-xs text-muted">Work date {log.work_date}</p>
          <LogBody log={log} client={client} />
        </div>
      ))}
    </Modal>
  );
}
export function Activity({
  data,
  client,
  workspace,
  user,
  openTask,
  edit,
  preview = false,
}: Props) {
  const [filters, setFilters] = useState(emptyFilters);
  const [summaries, setSummaries] = useState(false);
  const [limit, setLimit] = useState(preview ? 5 : 50);
  const [history, setHistory] = useState<string>();
  const filter = (key: keyof Filters, value: string) => {
    setFilters({ ...filters, [key]: value });
    setLimit(50);
  };
  const feed = useQuery({
    queryKey: ["workspace", workspace, "feed", filters, limit],
    queryFn: () => loadFeed(client, workspace, filters, limit),
    enabled: !summaries,
  });
  const logs = useQuery({
    queryKey: ["workspace", workspace, "summaries", filters],
    queryFn: () => loadSummaries(client, workspace, filters),
    enabled: summaries,
  });
  const query = summaries ? logs : feed;
  const taskLink = (id: string) => {
    const task = data.tasks.find((t) => t.id === id);
    return (
      task && (
        <button
          className="text-accent text-left font-medium"
          onClick={() => openTask(id)}
        >
          {task.task_code} · {task.name}
        </button>
      )
    );
  };
  const tools = (log: WorkLog) => (
    <div className="flex gap-2">
      {log.version > 1 && (
        <Button variant="ghost" onClick={() => setHistory(log.id)}>
          <History />
          History
        </Button>
      )}
      {log.author_id === user &&
        data.projects.some(
          (p) => p.id === log.project_id && p.status !== "Archived",
        ) && (
          <Button variant="ghost" onClick={() => edit(log)}>
            <Pencil />
            Edit
          </Button>
        )}
    </div>
  );
  return (
    <>
      {!preview && (
        <>
          <div className="work-groups">
            <button
              aria-pressed={!summaries}
              onClick={() => {
                setSummaries(false);
                filter("type", "");
              }}
            >
              Team activity
            </button>
            <button
              aria-pressed={summaries}
              onClick={() => {
                setSummaries(true);
                filter("type", "");
              }}
            >
              Daily summaries
            </button>
          </div>
          <div className="project-toolbar">
            <select
              aria-label="Filter by member"
              value={filters.member}
              onChange={(e) => filter("member", e.target.value)}
            >
              <option value="">All members</option>
              {data.members.map((m) => (
                <option key={m.user_id} value={m.user_id}>
                  {m.profiles.display_name}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter by project"
              value={filters.project}
              onChange={(e) => filter("project", e.target.value)}
            >
              <option value="">All projects</option>
              {data.projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter by activity type"
              value={filters.type}
              onChange={(e) => filter("type", e.target.value)}
            >
              <option value="">All activity</option>
              {(summaries ? ["Unplanned work"] : activityTypes).map((type) => (
                <option key={type}>{type}</option>
              ))}
            </select>
            <input
              type="date"
              className="max-w-44"
              aria-label={summaries ? "Work date" : "Activity date"}
              value={filters.date}
              onChange={(e) => filter("date", e.target.value)}
            />
            <Button
              onClick={() => {
                setFilters(emptyFilters);
                setLimit(50);
              }}
            >
              Clear filters
            </Button>
          </div>
        </>
      )}
      <section>
        {preview && (
          <div className="heading">
            <h2>Recent activity</h2>
            <Link to="/activity">
              View all <ArrowRight />
            </Link>
          </div>
        )}
        <QueryState
          query={query}
          empty={
            Object.values(filters).some(Boolean)
              ? "No activity matches these filters."
              : "No activity yet."
          }
        />
        {!summaries &&
          group(feed.data ?? [], (e) => dayOf(e.created_at)).map(
            ([date, events]) => (
              <div key={date}>
                {!preview && (
                  <h2 className="px-5 py-3 bg-soft">{dayLabel(date)}</h2>
                )}
                {events.map((event) => {
                  const log = event.log_id
                    ? (event.after_data as WorkLog)
                    : null;
                  const project = data.projects.find(
                    (p) => p.id === event.project_id,
                  );
                  return (
                    <div className="activity-entry" key={event.id}>
                      <div className="flex flex-wrap items-center gap-2">
                        <Author
                          client={client}
                          data={data}
                          id={event.actor_id}
                        />
                        <span className="text-muted">{event.action}</span>
                        <span className="ml-auto text-xs text-muted">
                          {clock(event.created_at)}
                        </span>
                      </div>
                      <div className="mt-1">
                        {taskLink(event.task_id)}
                        {!preview && (
                          <span className="ml-2 text-xs text-muted">
                            {project?.name}
                          </span>
                        )}
                      </div>
                      {!preview &&
                        (log ? (
                          <>
                            <p className="text-xs text-muted mt-1">
                              Work date {log.work_date}
                            </p>
                            <LogBody log={log} client={client} />
                            {log.version > 1 && (
                              <Button
                                variant="ghost"
                                onClick={() => setHistory(log.id)}
                              >
                                <History />
                                History
                              </Button>
                            )}
                          </>
                        ) : (
                          <EventBody event={event} data={data} />
                        ))}
                    </div>
                  );
                })}
              </div>
            ),
          )}
        {!preview && !summaries && feed.data?.length === limit && (
          <Button className="m-4" onClick={() => setLimit(limit + 50)}>
            Load older activity
          </Button>
        )}
        {summaries &&
          group(logs.data ?? [], (l) => l.work_date).map(([date, day]) => (
            <div key={date}>
              <h2 className="px-5 py-3 bg-soft">{dayLabel(date)}</h2>
              {group(day, (l) => l.author_id).map(([author, entries]) => {
                const minutes = entries.reduce(
                  (n, l) => n + (l.minutes ?? 0),
                  0,
                );
                return (
                  <div className="activity-entry" key={author}>
                    <div className="flex items-center gap-3 flex-wrap">
                      <Author client={client} data={data} id={author} />
                      <span className="text-muted text-xs">
                        {entries.length} entries
                        {minutes > 0 ? " · " + minutes + " min logged" : ""}
                      </span>
                    </div>
                    {entries.map((log) => (
                      <div className="ml-3 mt-3 border-l pl-4" key={log.id}>
                        <div className="flex items-center justify-between flex-wrap gap-2">
                          {taskLink(log.task_id)}
                          {tools(log)}
                        </div>
                        <div className="text-xs text-muted">
                          {
                            data.projects.find((p) => p.id === log.project_id)
                              ?.name
                          }{" "}
                          · Logged {when(log.created_at)}
                        </div>
                        <LogBody log={log} client={client} />
                      </div>
                    ))}
                  </div>
                );
              })}
            </div>
          ))}
      </section>
      {history && (
        <Revisions
          id={history}
          client={client}
          workspace={workspace}
          close={() => setHistory(undefined)}
        />
      )}
    </>
  );
}
