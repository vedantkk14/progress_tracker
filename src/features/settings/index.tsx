import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { Form, NameField } from "../../components/Form";
import { QueryState } from "../../components/State";
import { Button, Modal } from "../../components/ui";
import { unwrap } from "../../lib/supabase";
import { nameOf } from "../contributions";
import {
  calendarKey,
  formatDay,
  loadCalendar,
  type Leave,
} from "../reports/service";
import { today } from "../tasks/model";
import type { Context } from "../workspace";
import type { Workspace } from "../workspace/data";

// Monday first. The numbers match PostgreSQL, where Sunday is 0.
const week: [number, string][] = [
  [1, "Monday"],
  [2, "Tuesday"],
  [3, "Wednesday"],
  [4, "Thursday"],
  [5, "Friday"],
  [6, "Saturday"],
  [0, "Sunday"],
];
const date = (day: string) =>
  formatDay(day, {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
const range = (l: Leave) =>
  date(l.start_date) +
  (l.end_date !== l.start_date ? " – " + date(l.end_date) : "");

export function Settings({
  client,
  selected,
  data,
  user,
  refresh,
  reloadAccount,
}: Context & { data: Workspace; refresh: () => Promise<void> }) {
  const [panel, setPanel] = useState<"holiday" | "leave">();
  const [past, setPast] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  const w = selected.workspace_id;
  const owner = selected.role === "owner";
  const manager = selected.role !== "member";
  const timezone = selected.workspaces?.timezone ?? "Asia/Kolkata";
  const weekend = selected.workspaces?.weekend ?? [0, 6];
  const query = useQuery({
    queryKey: calendarKey(w),
    queryFn: () => loadCalendar(client, w),
  });
  const close = () => setPanel(undefined);
  const run = async (
    action: PromiseLike<{ error: { message: string } | null }>,
  ) => {
    setError("");
    setBusy(true);
    try {
      unwrap(await action);
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Please try again.");
    } finally {
      setBusy(false);
    }
  };
  const decide = (leave: Leave, approve: boolean) =>
    run(client.rpc("decide_leave", { w, leave: leave.id, approve }));
  const zones = [
    ...new Set([
      timezone,
      "Asia/Kolkata",
      ...Intl.supportedValuesOf("timeZone"),
    ]),
  ];
  const day = today();
  const holidays = query.data?.holidays ?? [];
  const nextHolidays = holidays.filter((h) => h.day >= day).reverse();
  const requests = query.data?.leave ?? [];
  const current = requests
    .filter(
      (l) =>
        l.status === "Pending" ||
        (l.status === "Approved" && l.end_date >= day),
    )
    .sort(
      (a, b) =>
        Number(b.status === "Pending") - Number(a.status === "Pending") ||
        a.start_date.localeCompare(b.start_date),
    );
  const older = requests.filter((l) => !current.includes(l));
  const holidayRow = (h: { day: string; name: string }) => (
    <div className="row flex-wrap text-[13px]" key={h.day}>
      <strong>{h.name}</strong>
      <span className="text-muted">{date(h.day)}</span>
      {manager && (
        <Button
          className="ml-auto"
          variant="ghost"
          disabled={busy}
          aria-label={"Remove " + h.name}
          onClick={() =>
            run(
              client
                .from("holidays")
                .delete()
                .eq("workspace_id", w)
                .eq("day", h.day),
            )
          }
        >
          <Trash2 />
        </Button>
      )}
    </div>
  );
  const leaveRow = (l: Leave) => (
    <div className="row flex-wrap text-[13px]" key={l.id}>
      <strong>{nameOf(data, l.user_id)}</strong>
      <span className="text-muted">
        {range(l)}
        {l.reason && " · " + l.reason}
      </span>
      <span className="ml-auto project-status" data-status={l.status}>
        {l.status}
      </span>
      {manager && (l.user_id !== user.id || owner) && (
        <>
          {l.status !== "Approved" && (
            <Button disabled={busy} onClick={() => decide(l, true)}>
              Approve
            </Button>
          )}
          {l.status !== "Declined" && (
            <Button disabled={busy} onClick={() => decide(l, false)}>
              Decline
            </Button>
          )}
        </>
      )}
      {l.user_id === user.id && l.status === "Pending" && (
        <Button
          variant="ghost"
          disabled={busy}
          onClick={() =>
            run(client.from("leave_requests").delete().eq("id", l.id))
          }
        >
          Withdraw
        </Button>
      )}
    </div>
  );
  return (
    <div className="stack max-w-3xl">
      <section className="p-5">
        <h2 className="mb-4">Workspace</h2>
        {owner ? (
          <Form
            label="Save settings"
            submit={async (form) => {
              setSaved(false);
              const working = form.getAll("working").map(Number);
              if (!working.length)
                throw new Error("Choose at least one working day.");
              unwrap(
                await client
                  .from("workspaces")
                  .update({
                    name: String(form.get("name")).trim(),
                    timezone: form.get("timezone"),
                    weekend: week
                      .map(([d]) => d)
                      .filter((d) => !working.includes(d))
                      .sort(),
                  })
                  .eq("id", w)
                  .select("id")
                  .single(),
              );
              await reloadAccount();
              await refresh();
              setSaved(true);
            }}
          >
            <div className="task-fields">
              <NameField
                label="Workspace name"
                value={selected.workspaces?.name}
              />
              <label>
                Timezone
                <select name="timezone" defaultValue={timezone}>
                  {zones.map((z) => (
                    <option key={z}>{z}</option>
                  ))}
                </select>
              </label>
            </div>
            <fieldset>
              <legend className="font-medium mb-2">Working days</legend>
              <div className="flex flex-wrap gap-x-5 gap-y-2">
                {week.map(([d, name]) => (
                  <label key={d} className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      name="working"
                      value={d}
                      defaultChecked={!weekend.includes(d)}
                    />
                    {name}
                  </label>
                ))}
              </div>
            </fieldset>
            <p className="text-xs text-muted">
              Streaks and alerts skip non-working days, holidays and approved
              leave. Changes also apply to past streaks and daily totals.
            </p>
            {saved && <p role="status">Settings saved.</p>}
          </Form>
        ) : (
          <dl className="task-fields">
            {[
              ["Workspace name", selected.workspaces?.name],
              ["Timezone", timezone],
              [
                "Working days",
                week
                  .filter(([d]) => !weekend.includes(d))
                  .map(([, name]) => name)
                  .join(", "),
              ],
            ].map(([label, value]) => (
              <div key={label}>
                <dt className="text-xs text-muted">{label}</dt>
                <dd className="mt-1 font-medium">{value}</dd>
              </div>
            ))}
          </dl>
        )}
      </section>
      {error && (
        <p role="alert" className="text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
      <section>
        <div className="heading flex-wrap">
          <h2>Leave</h2>
          <Button onClick={() => setPanel("leave")}>
            <Plus />
            Request leave
          </Button>
        </div>
        <QueryState query={query} className="px-5 pb-5" />
        {query.data && !current.length && (
          <p className="px-5 pb-5 text-muted">No pending or upcoming leave.</p>
        )}
        {current.map(leaveRow)}
      </section>
      <section>
        <div className="heading flex-wrap">
          <h2>Holidays</h2>
          {manager && (
            <Button onClick={() => setPanel("holiday")}>
              <Plus />
              Add holiday
            </Button>
          )}
        </div>
        <QueryState query={query} className="px-5 pb-5" />
        {query.data && !nextHolidays.length && (
          <p className="px-5 pb-5 text-muted">No upcoming holidays.</p>
        )}
        {nextHolidays.map(holidayRow)}
      </section>
      {(older.length > 0 || holidays.length > nextHolidays.length) && (
        <div>
          <Button aria-expanded={past} onClick={() => setPast(!past)}>
            {past ? "Hide" : "Show"} past entries
          </Button>
          {past && (
            <section className="mt-4">
              {older.map(leaveRow)}
              {holidays.filter((h) => h.day < day).map(holidayRow)}
            </section>
          )}
        </div>
      )}
      {panel === "holiday" && (
        <Modal title="Add holiday" close={close}>
          <Form
            label="Add holiday"
            submit={async (form) => {
              const result = await client.from("holidays").insert({
                workspace_id: w,
                day: form.get("day"),
                name: String(form.get("name")).trim(),
              });
              if (result.error?.code === "23505")
                throw new Error("This date already has a holiday.");
              unwrap(result);
              await refresh();
              close();
            }}
          >
            <label>
              Holiday name
              <input name="name" required maxLength={80} pattern=".*\S.*" />
            </label>
            <label>
              Date
              <input name="day" type="date" required defaultValue={day} />
            </label>
          </Form>
        </Modal>
      )}
      {panel === "leave" && (
        <Modal title="Request leave" close={close}>
          <Form
            label="Send request"
            submit={async (form) => {
              const start = String(form.get("start"));
              const end = String(form.get("end"));
              if (end < start)
                throw new Error("The last day must be on or after the first.");
              if (
                requests.some(
                  (l) =>
                    l.user_id === user.id &&
                    l.status !== "Declined" &&
                    l.start_date <= end &&
                    l.end_date >= start,
                )
              )
                throw new Error(
                  "You already have leave on some of these days.",
                );
              const result = await client.from("leave_requests").insert({
                workspace_id: w,
                start_date: start,
                end_date: end,
                reason: String(form.get("reason")).trim(),
              });
              if (result.error?.code === "23514")
                throw new Error("Request up to one year of leave at a time.");
              unwrap(result);
              await refresh();
              close();
            }}
          >
            <div className="task-fields">
              <label>
                First day
                <input name="start" type="date" required defaultValue={day} />
              </label>
              <label>
                Last day
                <input name="end" type="date" required defaultValue={day} />
              </label>
            </div>
            <label>
              Reason (optional)
              <textarea name="reason" rows={2} maxLength={500} />
            </label>
            <p className="text-xs text-muted">
              Only you and workspace managers can see the reason. Colleagues can
              see approved dates in your profile.
            </p>
          </Form>
        </Modal>
      )}
    </div>
  );
}
