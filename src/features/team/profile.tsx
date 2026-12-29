import { useState, type KeyboardEvent } from "react";
import { Link, useParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft } from "lucide-react";
import { QueryState } from "../../components/State";
import type { Client } from "../../lib/supabase";
import { nameOf } from "../contributions";
import {
  addDays,
  calendarKey,
  formatDay,
  hours,
  loadCalendar,
  loadMember,
  loadWork,
  longDay,
  onTime,
  type DayEntry,
  type MemberProfile,
} from "../reports/service";
import type { Workspace } from "../workspace/data";
import { Avatar } from ".";

type Props = {
  client: Client;
  workspace: string;
  data: Workspace;
  weekend: number[];
  openTask: (id: string) => void;
};
const level = (count: number) =>
  count === 0 ? 0 : count <= 2 ? 1 : count <= 4 ? 2 : count <= 7 ? 3 : 4;
const updates = (n: number) => n + (n === 1 ? " update" : " updates");
const weekday = (day: string) => new Date(day + "T00:00:00Z").getUTCDay();

export function Heatmap({
  profile,
  holidays,
  weekend,
  selected,
  select,
}: {
  profile: MemberProfile;
  holidays: Map<string, string>;
  weekend: number[];
  selected?: string;
  select: (day: string) => void;
}) {
  const end = profile.today;
  const year = addDays(end, -364);
  const first = addDays(year, -weekday(year));
  const days: string[] = [];
  for (let day = first; day <= end; day = addDays(day, 1)) days.push(day);
  const total = days.reduce((n, d) => n + (profile.days[d] ?? 0), 0);
  // One tab stop for the whole grid. Arrow keys move between dates.
  const focus = selected ?? end;
  const move = (event: KeyboardEvent, day: string) => {
    const step = { ArrowUp: -1, ArrowDown: 1, ArrowLeft: -7, ArrowRight: 7 }[
      event.key
    ];
    if (!step) return;
    event.preventDefault();
    const next = addDays(day, step);
    if (next < first || next > end) return;
    select(next);
    event.currentTarget.parentElement
      ?.querySelector<HTMLElement>(`[data-day="${next}"]`)
      ?.focus();
  };
  return (
    <>
      <div
        className="overflow-x-auto pb-2 px-1"
        ref={(el) => {
          // Show the most recent weeks first on narrow screens.
          if (el && !el.dataset.ready) {
            el.scrollLeft = el.scrollWidth;
            el.dataset.ready = "yes";
          }
        }}
      >
        <div
          className="heatmap"
          role="group"
          aria-label="Contributions in the last 12 months"
        >
          {["", "", "Mon", "", "Wed", "", "Fri", ""].map((label, i) => (
            <span key={"w" + i} aria-hidden>
              {label}
            </span>
          ))}
          {days.map((day, i) => {
            const count = profile.days[day] ?? 0;
            const off =
              holidays.get(day) ??
              (profile.leave.includes(day)
                ? "Leave"
                : weekend.includes(weekday(day))
                  ? "Weekend"
                  : undefined);
            const month =
              i % 7 === 0 &&
              i > 0 &&
              day.slice(0, 7) !== addDays(day, -7).slice(0, 7);
            const text = `${formatDay(day, { weekday: "short", day: "numeric", month: "short", year: "numeric" })}: ${count ? updates(count) : "no activity"}${off ? " · " + off : ""}`;
            return [
              i % 7 === 0 && (
                <span key={"m" + day} aria-hidden>
                  {month && formatDay(day, { month: "short" })}
                </span>
              ),
              <button
                key={day}
                className="heat"
                data-day={day}
                data-level={level(count)}
                data-off={!!off}
                aria-label={text}
                title={text}
                aria-pressed={day === selected}
                tabIndex={day === focus ? 0 : -1}
                onClick={() => select(day)}
                onKeyDown={(e) => move(e, day)}
              />,
            ];
          })}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted mt-2">
        <span>{updates(total)} in the last 12 months</span>
        <span className="flex items-center gap-1">
          <span className="heat" data-off="true" data-level="0" /> Weekend,
          holiday or leave
        </span>
        <span className="flex items-center gap-1 ml-auto">
          Less
          {[0, 1, 2, 3, 4].map((l) => (
            <span key={l} className="heat" data-level={l} />
          ))}
          More
        </span>
      </div>
    </>
  );
}

function WorkList({
  entries,
  data,
  openTask,
  dated = false,
}: Pick<Props, "data" | "openTask"> & {
  entries: DayEntry[];
  dated?: boolean;
}) {
  return entries.map((e, i) => {
    const task = data.tasks.find((t) => t.id === e.task_id);
    return (
      <div key={i} className="activity-entry !py-3 text-[13px]">
        <div className="flex flex-wrap items-center gap-x-2">
          <strong>{e.kind}</strong>
          {task && (
            <button
              className="text-accent text-left"
              onClick={() => openTask(task.id)}
            >
              {task.task_code} · {task.name}
            </button>
          )}
          <span className="ml-auto text-xs text-muted">
            {e.minutes ? hours(e.minutes) + " h" : ""}
            {e.minutes && dated ? " · " : ""}
            {dated && formatDay(e.day)}
          </span>
        </div>
        {e.detail && (
          <p className="mt-1 whitespace-pre-wrap line-clamp-3">{e.detail}</p>
        )}
      </div>
    );
  });
}

export function MemberPage(props: Props) {
  const { memberId = "" } = useParams();
  return <Profile key={memberId} {...props} id={memberId} />;
}
function Profile({
  client,
  workspace,
  data,
  weekend,
  openTask,
  id,
}: Props & { id: string }) {
  const [day, setDay] = useState<string>();
  const member = data.members.find((m) => m.user_id === id);
  const key = ["workspace", workspace, "member", id];
  const query = useQuery({
    queryKey: key,
    queryFn: () => loadMember(client, workspace, id),
    enabled: !!member,
  });
  const calendar = useQuery({
    queryKey: calendarKey(workspace),
    queryFn: () => loadCalendar(client, workspace),
  });
  const recent = useQuery({
    queryKey: [...key, "recent"],
    queryFn: () => loadWork(client, workspace, id),
    enabled: !!member,
  });
  const detail = useQuery({
    queryKey: [...key, "day", day],
    queryFn: () => loadWork(client, workspace, id, day),
    enabled: !!member && !!day,
  });
  const back = (
    <Link
      to="/team"
      className="no-print flex items-center gap-1 text-muted text-sm mb-3 hover:text-accent"
    >
      <ChevronLeft />
      Team
    </Link>
  );
  if (!member)
    return (
      <>
        {back}
        <section className="p-5">
          <h2>Member unavailable</h2>
        </section>
      </>
    );
  const p = query.data;
  const c = p?.contribution;
  const rate = c ? onTime(c) : null;
  const days = (n: number) => n + (n === 1 ? " day" : " days");
  const stats: [string, string | number][] = p
    ? [
        ["Current streak", days(p.streaks.current_streak)],
        ["Longest streak", days(p.streaks.longest_streak)],
        ["Active working days", p.streaks.working_days],
        ["Logged hours", hours(c?.minutes ?? 0)],
        ["Contribution points", c?.accepted ?? 0],
        ["Contribution share", (c?.share ?? 0) + "%"],
        ["Tasks assigned", p.tasks.assigned],
        ["Tasks completed", p.tasks.completed],
        ["Bugs resolved", p.tasks.bugs],
        ["Features contributed to", p.features],
        ["On-time completion", rate === null ? "—" : rate + "%"],
        [
          "Taken over / transferred",
          `${c?.taken_over ?? 0} / ${c?.transferred ?? 0}`,
        ],
      ]
    : [];
  return (
    <>
      {back}
      <div className="flex items-center gap-3 mb-5">
        <Avatar client={client} profile={member.profiles} />
        <h1>{nameOf(data, id)}</h1>
        <span className="text-muted capitalize">
          {member.role}
          {!member.active && " · Inactive"}
        </span>
      </div>
      <QueryState query={query} className="" />
      {p && (
        <div className="stack">
          <section>
            <dl className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-x-4 gap-y-5 p-5">
              {stats.map(([label, value]) => (
                <div key={label}>
                  <dt className="text-xs text-muted">{label}</dt>
                  <dd className="mt-1 text-lg font-semibold">{value}</dd>
                </div>
              ))}
            </dl>
          </section>
          <section className="p-5">
            <h2 className="mb-4">Contributions</h2>
            <Heatmap
              profile={p}
              weekend={weekend}
              holidays={
                new Map(calendar.data?.holidays.map((h) => [h.day, h.name]))
              }
              selected={day}
              select={setDay}
            />
            {day && (
              <div className="border rounded-lg mt-4" aria-live="polite">
                <h3 className="font-medium px-5 py-3">{longDay(day)}</h3>
                <QueryState
                  query={detail}
                  className="px-5 pb-4"
                  empty="No work recorded on this day."
                />
                {detail.data && (
                  <WorkList {...{ data, openTask }} entries={detail.data} />
                )}
              </div>
            )}
          </section>
          <section>
            <div className="heading">
              <h2>Recent work</h2>
            </div>
            <QueryState
              query={recent}
              className="px-5 pb-5"
              empty="No work recorded yet."
            />
            {recent.data && (
              <WorkList {...{ data, openTask }} entries={recent.data} dated />
            )}
          </section>
        </div>
      )}
    </>
  );
}
