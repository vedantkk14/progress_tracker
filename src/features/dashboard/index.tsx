import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import {
  AlarmClock,
  ArrowRight,
  Ban,
  CircleCheck,
  Clock,
  Eye,
  FolderKanban,
  SquareCheckBig,
} from "lucide-react";
import {
  ChartCard,
  Columns,
  Donut,
  PercentLine,
  Ranked,
} from "../../components/charts";
import { QueryState } from "../../components/State";
import { HealthBadge, healthOf } from "../projects/health";
import type { Client } from "../../lib/supabase";
import { nameOf, PointsProgress } from "../contributions";
import { loadContributions, type Contribution } from "../contributions/service";
import {
  addDays,
  daysBetween,
  formatDay,
  hours,
  loadDashboard,
  loadTrend,
  type Dashboard as Data,
} from "../reports/service";
import { isArchived, isClosed, today } from "../tasks/model";
import { Avatar } from "../team";
import type { Selection, Workspace } from "../workspace/data";

type Props = {
  data: Workspace;
  client: Client;
  workspace: string;
  open: (s: Selection) => void;
};

/** Relative wording plus an icon, so urgency never depends on color alone. */
export function DeadlineBadge({
  date,
  done = false,
}: {
  date: string | null;
  done?: boolean;
}) {
  if (!date) return <span className="text-muted">No deadline</span>;
  const left = daysBetween(today(), date);
  if (done || left > 7)
    return <span className="text-muted">{formatDay(date)}</span>;
  const text =
    left < 0
      ? `${-left}d overdue`
      : left === 0
        ? "Due today"
        : left === 1
          ? "Due tomorrow"
          : `Due in ${left}d`;
  return (
    <span
      title={date}
      className={
        "inline-flex items-center gap-1 font-medium " +
        (left < 0
          ? "text-red-600 dark:text-red-400"
          : left <= 2
            ? "text-amber-700 dark:text-amber-400"
            : "text-ink")
      }
    >
      {left < 0 ? <AlarmClock /> : <Clock />}
      {text}
    </span>
  );
}

function Metrics({ metrics }: { metrics?: Data["metrics"] }) {
  const tiles = [
    { key: "projects", label: "Active projects", Icon: FolderKanban },
    { key: "completed", label: "Completed", Icon: CircleCheck },
    { key: "pending", label: "Pending", Icon: SquareCheckBig },
    { key: "overdue", label: "Overdue", Icon: AlarmClock },
    { key: "blocked", label: "Blocked", Icon: Ban },
    { key: "reviews", label: "Pending reviews", Icon: Eye },
  ] as const;
  return (
    <div className="metrics">
      {tiles.map(({ key, label, Icon }) => {
        const value = metrics?.[key];
        const alert = !!value && (key === "overdue" || key === "blocked");
        return (
          <section key={key} className="p-4">
            <div className="flex gap-2 items-center text-[13px] font-medium text-muted">
              <Icon className={alert ? "text-red-600 dark:text-red-400" : ""} />
              {label}
            </div>
            <strong className="block mt-2 text-2xl tracking-tight">
              {value ?? "–"}
            </strong>
          </section>
        );
      })}
    </div>
  );
}

function TeamToday({
  data,
  client,
  team,
  open,
}: Omit<Props, "workspace"> & { team?: Data["team"] }) {
  return (
    <section>
      <div className="heading">
        <h2>Today’s team activity</h2>
        <Link to="/activity">
          View all <ArrowRight />
        </Link>
      </div>
      <div className="overflow-auto compact">
        <table>
          <thead>
            <tr>
              <th>Member</th>
              <th>Latest work</th>
              <th>Updates</th>
              <th>Tasks</th>
              <th>Hours</th>
            </tr>
          </thead>
          <tbody>
            {!team && (
              <tr>
                <td colSpan={5} className="text-muted">
                  Loading…
                </td>
              </tr>
            )}
            {team?.map((row) => {
              const member = data.members.find(
                (m) => m.user_id === row.user_id,
              );
              const task = data.tasks.find((t) => t.id === row.latest?.task_id);
              return (
                <tr key={row.user_id}>
                  <td>
                    <Link
                      className="flex items-center gap-2 font-medium hover:text-accent"
                      to={"/team/" + row.user_id}
                    >
                      {member && (
                        <Avatar client={client} profile={member.profiles} />
                      )}
                      {nameOf(data, row.user_id)}
                    </Link>
                  </td>
                  <td>
                    {row.latest && task ? (
                      <button
                        className="block max-w-72 truncate text-left"
                        title={row.latest.detail}
                        onClick={() => open({ type: "Task", id: task.id })}
                      >
                        <span className="text-muted">{task.task_code}</span>{" "}
                        {row.latest.detail || row.latest.kind}
                      </button>
                    ) : (
                      <span className="text-muted">
                        {row.on_leave ? "On leave" : "No activity yet"}
                      </span>
                    )}
                  </td>
                  <td className="numeric">{row.items}</td>
                  <td className="numeric">{row.tasks}</td>
                  <td className="numeric">{hours(row.minutes)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Upcoming({ data, open }: Pick<Props, "data" | "open">) {
  const limit = addDays(today(), 14);
  const items = [
    ...data.tasks
      .filter((t) => !isClosed(t) && !isArchived(t, data))
      .map((t) => ({
        type: "Task" as const,
        id: t.id,
        name: t.name,
        note: t.task_code + " · " + nameOf(data, t.assignee_id),
        deadline: t.deadline,
      })),
    ...data.projects
      .filter((p) => !["Archived", "Completed"].includes(p.status))
      .map((p) => ({
        type: "Project" as const,
        id: p.id,
        name: p.name,
        note: "Project",
        deadline: p.deadline,
      })),
  ]
    .filter((i) => i.deadline && i.deadline >= today() && i.deadline <= limit)
    .sort((a, b) => a.deadline!.localeCompare(b.deadline!));
  return (
    <section>
      <div className="heading">
        <h2>Upcoming deadlines</h2>
        <span className="text-xs text-muted">Next 14 days</span>
      </div>
      {!items.length && (
        <p className="px-5 pb-5 text-muted">Nothing due soon.</p>
      )}
      {items.slice(0, 6).map((i) => (
        <button
          key={i.id}
          className="row !py-2.5 text-[13px]"
          onClick={() => open(i)}
        >
          <span className="min-w-0">
            <span className="block truncate font-medium">{i.name}</span>
            <span className="text-xs text-muted">{i.note}</span>
          </span>
          <span className="ml-auto shrink-0">
            <DeadlineBadge date={i.deadline} />
          </span>
        </button>
      ))}
      {items.length > 6 && (
        <p className="row !py-2.5 text-xs text-muted">
          {items.length - 6} more in the next 14 days
        </p>
      )}
    </section>
  );
}

function ProjectOverview({ data, open }: Pick<Props, "data" | "open">) {
  const projects = data.projects
    .filter((p) => p.status !== "Archived")
    .sort((a, b) => (a.deadline ?? "9999").localeCompare(b.deadline ?? "9999"));
  return (
    <section>
      <div className="heading">
        <h2>Project progress</h2>
        <Link to="/projects">
          View all <ArrowRight />
        </Link>
      </div>
      {!projects.length ? (
        <p className="px-5 pb-5 text-muted">No projects yet.</p>
      ) : (
        <div className="overflow-auto compact">
          <table>
            <thead>
              <tr>
                <th>Project</th>
                <th>Health</th>
                <th>Progress</th>
                <th>Open tasks</th>
                <th>Deadline</th>
              </tr>
            </thead>
            <tbody>
              {projects.slice(0, 6).map((p) => (
                <tr key={p.id}>
                  <td>
                    <button
                      className="font-medium"
                      onClick={() => open({ type: "Project", id: p.id })}
                    >
                      {p.name}
                    </button>
                  </td>
                  <td>
                    <HealthBadge row={healthOf(data, p.id)} />
                  </td>
                  <td>
                    <PointsProgress
                      row={data.progress.find(
                        (r) => r.level === "project" && r.project_id === p.id,
                      )}
                    />
                  </td>
                  <td className="numeric">
                    {
                      data.tasks.filter(
                        (t) => t.project_id === p.id && !isClosed(t),
                      ).length
                    }
                  </td>
                  <td>
                    <DeadlineBadge
                      date={p.deadline}
                      done={p.status === "Completed"}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/** Weekly progress for one project, or for all current projects together. */
export function TrendChart({
  data,
  client,
  workspace,
  project,
}: Omit<Props, "open"> & { project?: string }) {
  const [selected, setSelected] = useState(project ?? "");
  const day = today();
  const query = useQuery({
    queryKey: ["workspace", workspace, "trend", project ?? "", day],
    queryFn: () => loadTrend(client, workspace, project ?? null, day),
  });
  const current = data.projects.filter(
    (p) => p.status !== "Archived" || p.id === project,
  );
  const totals = new Map<string, { planned: number; accepted: number }>();
  for (const p of query.data ?? [])
    if (
      selected
        ? p.project_id === selected
        : current.some((c) => c.id === p.project_id)
    ) {
      const sum = totals.get(p.day) ?? { planned: 0, accepted: 0 };
      sum.planned += p.planned;
      sum.accepted += p.accepted;
      totals.set(p.day, sum);
    }
  const rows = [...totals].map(([date, t]) => ({
    date: formatDay(date),
    percent: Math.round((1000 * t.accepted) / t.planned) / 10,
    accepted: Math.round(t.accepted * 100) / 100,
    planned: t.planned,
  }));
  return (
    <ChartCard
      title="Project progress trend"
      rows={rows}
      columns={[
        { label: "Week ending", value: (r) => r.date },
        {
          label: "Progress",
          value: (r) => r.percent,
          render: (r) => r.percent + "%",
        },
        { label: "Accepted points", value: (r) => r.accepted },
        { label: "Planned points", value: (r) => r.planned },
      ]}
      control={
        !project && (
          <select
            aria-label="Trend project"
            className="max-w-44 text-[13px]"
            value={selected}
            onChange={(e) => setSelected(e.target.value)}
          >
            <option value="">All projects</option>
            {current.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        )
      }
      empty={chartState(query, rows.length > 0, "No planned tasks yet.")}
    >
      <PercentLine data={rows} label="date" />
    </ChartCard>
  );
}

export function chartState(
  query: { isPending: boolean; error: Error | null },
  hasData: boolean,
  empty: string,
) {
  if (query.error) return query.error.message;
  if (query.isPending) return "Loading…";
  return hasData ? undefined : empty;
}

const weekSeries = [
  { key: "logs", label: "Work logs", color: "var(--series-1)" },
  { key: "updates", label: "Task updates", color: "var(--series-2)" },
  { key: "reviews", label: "Reviews", color: "var(--series-3)" },
];

/** Colors follow join order, so a change in ranking never repaints a person. */
export function donutSlices(rows: Contribution[], data: Workspace) {
  const earned = rows.filter((c) => c.accepted > 0);
  const shown = earned.length > 6 ? earned.slice(0, 5) : earned;
  const order = (id: string) => {
    const i = data.members.findIndex((m) => m.user_id === id);
    return i < 0 ? data.members.length : i;
  };
  const slices = [...shown]
    .sort(
      (a, b) =>
        order(a.user_id) - order(b.user_id) ||
        a.user_id.localeCompare(b.user_id),
    )
    .map((c, i) => ({
      name: nameOf(data, c.user_id),
      value: c.accepted,
      share: c.share,
      color: `var(--series-${i + 1})`,
    }));
  const rest = earned.slice(shown.length);
  if (rest.length) {
    const sum = (key: "accepted" | "share") =>
      Math.round(rest.reduce((n, c) => n + c[key], 0) * 100) / 100;
    slices.push({
      name: `${rest.length} others`,
      value: sum("accepted"),
      share: sum("share"),
      color: "var(--other)",
    });
  }
  return slices;
}

export function Dashboard(props: Props & { activity: ReactNode }) {
  const { data, client, workspace, open, activity } = props;
  const dashboard = useQuery({
    queryKey: ["workspace", workspace, "dashboard"],
    queryFn: () => loadDashboard(client, workspace),
  });
  const contributions = useQuery({
    queryKey: ["workspace", workspace, "contributions", null],
    queryFn: () => loadContributions(client, workspace, null),
  });
  const week = (dashboard.data?.week ?? []).map((d) => ({
    ...d,
    label: formatDay(d.day, { weekday: "short", day: "numeric" }),
  }));
  const slices = donutSlices(contributions.data ?? [], data);
  const workload = (contributions.data ?? [])
    .filter((c) => c.remaining > 0)
    .sort((a, b) => b.remaining - a.remaining)
    .map((c) => ({ name: nameOf(data, c.user_id), remaining: c.remaining }));
  return (
    <>
      {dashboard.error && <QueryState query={dashboard} className="mb-4" />}
      <Metrics metrics={dashboard.data?.metrics} />
      <div className="split items-start">
        <div className="stack">
          <TeamToday {...{ data, client, open }} team={dashboard.data?.team} />
          <ProjectOverview data={data} open={open} />
        </div>
        <Upcoming data={data} open={open} />
      </div>
      <div className="chart-grid">
        <TrendChart {...{ data, client, workspace }} />
        <ChartCard
          title="Weekly activity"
          rows={week}
          columns={[
            { label: "Day", value: (r) => r.label },
            ...weekSeries.map((s) => ({
              label: s.label,
              value: (r: (typeof week)[number]) =>
                r[s.key as "logs" | "updates" | "reviews"],
            })),
          ]}
          legend={weekSeries}
          empty={chartState(
            dashboard,
            week.some((d) => d.logs + d.updates + d.reviews > 0),
            "No activity in the last 7 days.",
          )}
        >
          <Columns data={week} label="label" series={weekSeries} />
        </ChartCard>
        <ChartCard
          title="Contribution distribution"
          rows={slices}
          columns={[
            { label: "Member", value: (r) => r.name },
            { label: "Accepted points", value: (r) => r.value },
            {
              label: "Share",
              value: (r) => r.share,
              render: (r) => r.share + "%",
            },
          ]}
          empty={chartState(
            contributions,
            slices.length > 0,
            "No points accepted yet.",
          )}
        >
          <Donut
            data={slices}
            total={
              Math.round(slices.reduce((n, s) => n + s.value, 0) * 100) / 100
            }
            caption="points"
          />
        </ChartCard>
        <ChartCard
          title="Remaining workload"
          rows={workload}
          columns={[
            { label: "Member", value: (r) => r.name },
            { label: "Points", value: (r) => r.remaining },
          ]}
          empty={chartState(
            contributions,
            workload.length > 0,
            "No outstanding work.",
          )}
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
      </div>
      <div className="mt-5">{activity}</div>
    </>
  );
}
