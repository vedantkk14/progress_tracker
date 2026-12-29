import type { ReactNode } from "react";
import { Link, useSearchParams } from "react-router";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Download, Printer } from "lucide-react";
import {
  ChartCard,
  Columns,
  DataTable,
  Ranked,
  type Column,
} from "../../components/charts";
import { Button } from "../../components/ui";
import { QueryState } from "../../components/State";
import { HealthBadge, healthOf } from "../projects/health";
import type { Client } from "../../lib/supabase";
import { nameOf } from "../contributions";
import { DeadlineBadge } from "../dashboard";
import { today } from "../tasks/model";
import type { Workspace } from "../workspace/data";
import {
  addDays,
  daysBetween,
  downloadCsv,
  formatDay,
  hours,
  loadReport,
  onTime,
  type Grain,
  type Report,
  type ReportFilters,
} from "./service";

type Props = {
  client: Client;
  workspace: string;
  data: Workspace;
  openTask: (id: string) => void;
};
const tabs = [
  "Contributions",
  "Projects",
  "Summary",
  "Deadlines",
  "Reassignments",
  "Unplanned work",
] as const;
const round = (n: number) => Math.round(n * 100) / 100;
const total = <T,>(rows: T[], pick: (row: T) => number) =>
  round(rows.reduce((n, row) => n + pick(row), 0));
const fullDate = (day: string) =>
  formatDay(day, { day: "numeric", month: "short", year: "numeric" });

/** One definition drives both the table on screen and its CSV file. */
function Section<T>({
  title,
  file,
  columns,
  rows,
  empty,
}: {
  title: string;
  file: string;
  columns: Column<T>[];
  rows: T[];
  empty?: string;
}) {
  return (
    <section>
      <div className="heading">
        <h2>{title}</h2>
        <Button
          disabled={!rows.length}
          onClick={() =>
            downloadCsv(
              file,
              columns.map((c) => c.label),
              rows.map((row) => columns.map((c) => c.value(row))),
            )
          }
        >
          <Download />
          CSV
        </Button>
      </div>
      <DataTable columns={columns} rows={rows} empty={empty} />
    </section>
  );
}
function Totals({ items }: { items: [string, string | number][] }) {
  return (
    <section>
      <dl className="flex flex-wrap gap-x-10 gap-y-3 p-5">
        {items.map(([label, value]) => (
          <div key={label}>
            <dt className="text-xs text-muted">{label}</dt>
            <dd className="mt-1 text-lg font-semibold">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

export function Reports({ client, workspace, data, openTask }: Props) {
  const [params, setParams] = useSearchParams();
  const now = today();
  const valid = (key: string, fallback: string) => {
    const value = params.get(key) ?? "";
    return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : fallback;
  };
  const filters: ReportFilters = {
    from: valid("from", addDays(now, -29)),
    to: valid("to", now),
    project: params.get("project") ?? "",
    member: params.get("member") ?? "",
    grain: (["day", "week", "month"].find((g) => g === params.get("grain")) ??
      "day") as Grain,
  };
  const tab = tabs.find((t) => t === params.get("tab")) ?? "Contributions";
  const set = (changes: Record<string, string>) => {
    // The router's own copy lags behind when two filters change in quick succession.
    const next = new URLSearchParams(window.location.search);
    for (const [key, value] of Object.entries(changes))
      if (value) next.set(key, value);
      else next.delete(key);
    setParams(next, { replace: true });
  };
  const ordered = filters.from <= filters.to;
  const query = useQuery({
    queryKey: ["workspace", workspace, "report", filters],
    queryFn: () => loadReport(client, workspace, filters),
    placeholderData: keepPreviousData,
    enabled: ordered,
  });
  const presets: Record<string, string> = {
    "Last 7 days": addDays(now, -6),
    "Last 30 days": addDays(now, -29),
    "Last 90 days": addDays(now, -89),
    "This month": now.slice(0, 8) + "01",
    "Last 12 months": addDays(now, -364),
  };
  const preset =
    filters.to === now
      ? Object.keys(presets).find((k) => presets[k] === filters.from)
      : undefined;
  const project = data.projects.find((p) => p.id === filters.project);
  const scope = [
    fullDate(filters.from) + " – " + fullDate(filters.to),
    project?.name ?? "All projects",
    filters.member ? nameOf(data, filters.member) : "All members",
  ].join(" · ");
  const file = (name: string) =>
    ["worksync", name, filters.from, filters.to].join("-");
  return (
    <>
      <div className="project-toolbar">
        <select
          aria-label="Date range"
          value={preset ?? ""}
          onChange={(e) =>
            e.target.value && set({ from: presets[e.target.value], to: now })
          }
        >
          <option value="">Custom range</option>
          {Object.keys(presets).map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
        <input
          aria-label="From"
          type="date"
          className="max-w-40"
          value={filters.from}
          max={filters.to}
          onChange={(e) => e.target.value && set({ from: e.target.value })}
        />
        <input
          aria-label="To"
          type="date"
          className="max-w-40"
          value={filters.to}
          min={filters.from}
          onChange={(e) => e.target.value && set({ to: e.target.value })}
        />
        <select
          aria-label="Filter by project"
          value={filters.project}
          onChange={(e) => set({ project: e.target.value })}
        >
          <option value="">All projects</option>
          {data.projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <select
          aria-label="Filter by member"
          value={filters.member}
          onChange={(e) => set({ member: e.target.value })}
        >
          <option value="">All members</option>
          {data.members.map((m) => (
            <option key={m.user_id} value={m.user_id}>
              {m.profiles.display_name}
            </option>
          ))}
        </select>
        <Button className="sm:ml-auto" onClick={() => window.print()}>
          <Printer />
          Print
        </Button>
      </div>
      <div className="print-only mb-4">
        <h2>{tab} report</h2>
        <p>{scope}</p>
      </div>
      <div className="work-groups">
        {tabs.map((t) => (
          <button
            key={t}
            aria-pressed={t === tab}
            onClick={() => set({ tab: t })}
          >
            {t}
          </button>
        ))}
      </div>
      {!ordered && <p role="alert">Choose an end date after the start date.</p>}
      {ordered && <QueryState query={query} className="" />}
      {query.data && ordered && !query.error && (
        <div
          className="stack"
          aria-busy={query.isPlaceholderData}
          style={{ opacity: query.isPlaceholderData ? 0.6 : 1 }}
        >
          <Body
            {...{ data, openTask, filters, tab, file, set }}
            report={query.data}
          />
        </div>
      )}
    </>
  );
}

function Body({
  report,
  data,
  openTask,
  filters,
  tab,
  file,
  set,
}: Pick<Props, "data" | "openTask"> & {
  report: Report;
  filters: ReportFilters;
  tab: (typeof tabs)[number];
  file: (name: string) => string;
  set: (changes: Record<string, string>) => void;
}): ReactNode {
  const projectName = (id: string) =>
    data.projects.find((p) => p.id === id)?.name ?? "—";
  const person = (id: string) => (
    <Link className="font-medium hover:text-accent" to={"/team/" + id}>
      {nameOf(data, id)}
    </Link>
  );
  const taskColumns = <
    T extends { task_code: string; name: string; project_id: string },
  >(
    id: (row: T) => string,
  ): Column<T>[] => [
    {
      label: "Code",
      value: (r) => r.task_code,
    },
    {
      label: "Task",
      value: (r) => r.name,
      render: (r) => (
        <button
          className="block max-w-64 truncate text-left font-medium"
          onClick={() => openTask(id(r))}
        >
          {r.name}
        </button>
      ),
    },
    { label: "Project", value: (r) => projectName(r.project_id) },
  ];

  if (tab === "Contributions") {
    const team = report.members;
    const average = team.length
      ? round(total(team, (c) => c.accepted) / team.length)
      : 0;
    const rows = team.filter(
      (c) => !filters.member || c.user_id === filters.member,
    );
    const summed = {
      on_time: total(rows, (c) => c.on_time),
      with_deadline: total(rows, (c) => c.with_deadline),
    };
    const rate = onTime(summed);
    const chart = rows
      .filter((c) => c.accepted > 0)
      .map((c) => ({ ...c, name: nameOf(data, c.user_id) }));
    const series = [
      { key: "planned", label: "Planned", color: "var(--series-1)" },
      { key: "unplanned", label: "Unplanned", color: "var(--series-2)" },
    ];
    return (
      <>
        <Totals
          items={[
            ["Accepted points", total(rows, (c) => c.accepted)],
            ["Team average", average + " pts"],
            ["Tasks completed", total(rows, (c) => c.completed)],
            ["On time", rate === null ? "—" : rate + "%"],
            ["Logged hours", hours(total(rows, (c) => c.minutes))],
          ]}
        />
        <ChartCard
          title="Accepted points by member"
          rows={chart}
          legend={series}
          columns={[
            { label: "Member", value: (r) => r.name },
            { label: "Planned", value: (r) => r.planned },
            { label: "Unplanned", value: (r) => r.unplanned },
          ]}
          empty={chart.length ? undefined : "No points accepted in this range."}
        >
          <Ranked data={chart} label="name" unit=" pts" series={series} />
        </ChartCard>
        <Section
          title="Individual and team comparison"
          file={file("contributions")}
          rows={rows}
          columns={[
            {
              label: "Member",
              value: (r) => nameOf(data, r.user_id),
              render: (r) => person(r.user_id),
            },
            { label: "Points", value: (r) => r.accepted },
            {
              label: "Share %",
              value: (r) => r.share,
            },
            {
              label: "vs average",
              value: (r) => round(r.accepted - average),
              render: (r) => {
                const gap = round(r.accepted - average);
                return (gap > 0 ? "+" : "") + gap;
              },
            },
            { label: "Planned", value: (r) => r.planned },
            { label: "Unplanned", value: (r) => r.unplanned },
            { label: "Completed", value: (r) => r.completed },
            { label: "On time %", value: (r) => onTime(r) },
            { label: "Hours", value: (r) => hours(r.minutes) },
            { label: "Taken over", value: (r) => r.taken_over },
            { label: "Transferred", value: (r) => r.transferred },
          ]}
        />
      </>
    );
  }
  if (tab === "Projects") {
    const workload = report.members
      .filter(
        (c) =>
          c.remaining > 0 && (!filters.member || c.user_id === filters.member),
      )
      .map((c) => ({
        name: nameOf(data, c.user_id),
        remaining: c.remaining,
      }))
      .sort((a, b) => b.remaining - a.remaining);
    return (
      <>
        <p className="text-xs text-muted">
          Progress and remaining work are current. The date range does not
          change them.
        </p>
        <ChartCard
          title="Workload distribution"
          rows={workload}
          columns={[
            { label: "Member", value: (r) => r.name },
            { label: "Remaining points", value: (r) => r.remaining },
          ]}
          empty={workload.length ? undefined : "No outstanding work."}
        >
          <Ranked
            data={workload}
            label="name"
            unit=" pts"
            series={[
              {
                key: "remaining",
                label: "Remaining",
                color: "var(--series-7)",
              },
            ]}
          />
        </ChartCard>
        <Section
          title="Project progress"
          file={file("projects")}
          rows={report.projects}
          columns={[
            {
              label: "Project",
              value: (r) => r.name,
              render: (r) => (
                <Link
                  className="font-medium hover:text-accent"
                  to={"/projects/" + r.id}
                >
                  {r.name}
                </Link>
              ),
            },
            { label: "Status", value: (r) => r.status },
            {
              label: "Health",
              value: (r) => healthOf(data, r.id)?.health ?? null,
              render: (r) => <HealthBadge row={healthOf(data, r.id)} />,
            },
            { label: "Progress %", value: (r) => r.percent },
            { label: "Accepted points", value: (r) => r.accepted },
            { label: "Planned points", value: (r) => r.planned },
            { label: "Open tasks", value: (r) => r.open_tasks },
            { label: "Overdue", value: (r) => r.overdue },
            { label: "Remaining points", value: (r) => r.remaining },
            {
              label: "Deadline",
              value: (r) => r.deadline,
              render: (r) => (
                <DeadlineBadge
                  date={r.deadline}
                  done={["Completed", "Archived"].includes(r.status)}
                />
              ),
            },
          ]}
        />
      </>
    );
  }
  if (tab === "Summary") {
    const label = (day: string) =>
      filters.grain === "month"
        ? formatDay(day, { month: "short", year: "numeric" })
        : (filters.grain === "week" ? "Week of " : "") + formatDay(day);
    const rows = report.summary.map((r) => ({ ...r, label: label(r.period) }));
    const title = { day: "Daily", week: "Weekly", month: "Monthly" }[
      filters.grain
    ];
    return (
      <>
        <div className="flex gap-2 no-print">
          {(["day", "week", "month"] as const).map((g) => (
            <Button
              key={g}
              aria-pressed={filters.grain === g}
              variant={filters.grain === g ? "primary" : "default"}
              onClick={() => set({ grain: g })}
            >
              {{ day: "Daily", week: "Weekly", month: "Monthly" }[g]}
            </Button>
          ))}
        </div>
        <ChartCard
          title={title + " activity"}
          rows={rows}
          columns={[
            { label: "Period", value: (r) => r.label },
            { label: "Updates", value: (r) => r.items },
          ]}
          empty={
            rows.some((r) => r.items) ? undefined : "No activity in this range."
          }
        >
          <Columns
            data={rows}
            label="label"
            series={[
              { key: "items", label: "Updates", color: "var(--series-7)" },
            ]}
          />
        </ChartCard>
        <Section
          title={title + " summary"}
          file={file(title.toLowerCase() + "-summary")}
          rows={[...rows]
            .reverse()
            .filter((r) => r.items || r.completed || r.points)}
          empty="No activity in this range."
          columns={[
            {
              label: "Period",
              value: (r) => r.period,
              render: (r) => r.label,
            },
            { label: "Updates", value: (r) => r.items },
            { label: "Work logs", value: (r) => r.logs },
            { label: "Hours", value: (r) => hours(r.minutes) },
            { label: "Active members", value: (r) => r.people },
            { label: "Tasks completed", value: (r) => r.completed },
            { label: "Points accepted", value: (r) => r.points },
          ]}
        />
      </>
    );
  }
  if (tab === "Deadlines") {
    const count = (result: string) =>
      report.deadlines.filter((d) => d.result === result).length;
    return (
      <>
        <Totals
          items={(["On time", "Late", "Overdue", "Upcoming"] as const).map(
            (r) => [r, count(r)],
          )}
        />
        <Section
          title="Tasks due in this range"
          file={file("deadlines")}
          rows={report.deadlines}
          columns={[
            ...taskColumns<Report["deadlines"][number]>((r) => r.id),
            {
              label: "Assignee",
              value: (r) => nameOf(data, r.assignee_id),
              render: (r) => person(r.assignee_id),
            },
            { label: "Original", value: (r) => r.original_deadline },
            { label: "Deadline", value: (r) => r.deadline },
            {
              label: "Days extended",
              value: (r) =>
                r.original_deadline
                  ? daysBetween(r.original_deadline, r.deadline)
                  : 0,
            },
            { label: "Submitted", value: (r) => r.finished },
            {
              label: "Result",
              value: (r) => r.result,
              render: (r) => (
                <span
                  className={
                    r.result === "Late" || r.result === "Overdue"
                      ? "text-red-600 dark:text-red-400 font-medium"
                      : ""
                  }
                >
                  {r.result}
                </span>
              ),
            },
          ]}
        />
      </>
    );
  }
  if (tab === "Reassignments")
    return (
      <Section
        title="Reassigned tasks"
        file={file("reassignments")}
        rows={report.reassignments}
        empty="No tasks were reassigned in this range."
        columns={[
          { label: "Date", value: (r) => r.day },
          ...taskColumns<Report["reassignments"][number]>((r) => r.task_id),
          {
            label: "From",
            value: (r) => nameOf(data, r.previous_assignee),
            render: (r) => person(r.previous_assignee),
          },
          {
            label: "To",
            value: (r) => nameOf(data, r.new_assignee),
            render: (r) => person(r.new_assignee),
          },
          { label: "Progress %", value: (r) => r.previous_progress },
          {
            label: "Reason",
            value: (r) => r.reason,
            render: (r) => (
              <span className="block max-w-72 whitespace-normal">
                {r.reason}
              </span>
            ),
          },
        ]}
      />
    );
  return (
    <>
      <Totals
        items={[
          ["Unplanned tasks", report.unplanned.length],
          ["Points accepted", total(report.unplanned, (r) => r.accepted)],
          ["Logged hours", hours(total(report.unplanned, (r) => r.minutes))],
        ]}
      />
      <Section
        title="Unplanned work"
        file={file("unplanned")}
        rows={report.unplanned}
        empty="No unplanned work in this range."
        columns={[
          { label: "Date", value: (r) => r.day },
          ...taskColumns<Report["unplanned"][number]>((r) => r.id),
          { label: "Type", value: (r) => r.category },
          {
            label: "Member",
            value: (r) => nameOf(data, r.author_id),
            render: (r) => person(r.author_id),
          },
          { label: "Status", value: (r) => r.status },
          { label: "Hours", value: (r) => hours(r.minutes) },
          { label: "Points", value: (r) => r.accepted },
        ]}
      />
    </>
  );
}
