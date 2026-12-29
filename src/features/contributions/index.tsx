import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "../../components/ui";
import { Form } from "../../components/Form";
import { QueryState } from "../../components/State";
import { Avatar } from "../team";
import type { Client } from "../../lib/supabase";
import type { Workspace } from "../workspace/data";
import { isArchived, isParticipant, when, type Task } from "../tasks/model";
import {
  contributionService,
  currentShares,
  loadContributions,
  suggestShares,
  type ProgressRow,
  type Share,
  type TaskRecord,
} from "./service";

export const nameOf = (data: Workspace, id: string | null) =>
  id
    ? (data.members.find((m) => m.user_id === id)?.profiles.display_name ??
      "Former member")
    : "System";

export function PointsProgress({ row }: { row?: ProgressRow }) {
  if (!row) return <span className="text-xs text-muted">No planned work</span>;
  return (
    <div className="flex items-center gap-2 text-xs text-muted">
      <div className="bar">
        <div style={{ width: row.percent + "%" }} />
      </div>
      {row.percent}% · {row.accepted}/{row.planned} pts
    </div>
  );
}

function Shares({
  data,
  people,
  initial,
  total,
}: {
  data: Workspace;
  people: string[];
  initial: Share[];
  total: number;
}) {
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(initial.map((s) => [s.user_id, String(s.points)])),
  );
  const sum =
    people.reduce((n, id) => n + Math.round(Number(values[id] || 0) * 100), 0) /
    100;
  return (
    <fieldset>
      <legend className="font-medium mb-2">Distribute {total} points</legend>
      <div className="task-fields">
        {people.map((id) => (
          <label key={id}>
            {nameOf(data, id)}
            <input
              name={"share:" + id}
              type="number"
              min={0}
              max={total}
              step={0.01}
              value={values[id] ?? ""}
              placeholder="0"
              onChange={(e) => setValues({ ...values, [id]: e.target.value })}
            />
          </label>
        ))}
      </div>
      <p
        className={
          "text-sm mt-2 " +
          (sum === total ? "text-muted" : "text-red-600 dark:text-red-400")
        }
      >
        {sum} of {total} points distributed
      </p>
    </fieldset>
  );
}
function readShares(form: FormData, total: number): Share[] {
  const shares = [...form]
    .filter(([key, value]) => key.startsWith("share:") && Number(value) > 0)
    .map(([key, value]) => ({
      user_id: key.slice("share:".length),
      points: Number(value),
    }));
  const cents = shares.reduce((n, s) => n + Math.round(s.points * 100), 0);
  if (cents !== total * 100)
    throw new Error("Distribute exactly " + total + " points.");
  return shares;
}
function Note({
  label,
  name = "note",
  required = true,
  max = 2000,
}: {
  label: string;
  name?: string;
  required?: boolean;
  max?: number;
}) {
  return (
    <label>
      {label}
      <textarea name={name} rows={2} maxLength={max} required={required} />
    </label>
  );
}

type Action =
  "Approve" | "Request changes" | "Reassign" | "Reopen" | "Correct points";
/** Review, reassignment, reopening and correction controls for one task. */
export function TaskActions({
  client,
  workspace,
  data,
  user,
  manager,
  task,
  record,
  refresh,
}: {
  client: Client;
  workspace: string;
  data: Workspace;
  user: string;
  manager: boolean;
  task: Task;
  record?: TaskRecord;
  refresh: () => Promise<void>;
}) {
  const [selected, setSelected] = useState<Action>();
  if (!record || isArchived(task, data)) return null;
  const service = contributionService(client, workspace);
  const approval = record.reviews.find(
    (r) => r.decision === "Approved" && !r.revoked_at,
  );
  // The server repeats these checks and decides.
  const reviewer = manager || task.reviewer_id === user;
  const worked =
    isParticipant(task, user) ||
    record.authors.includes(user) ||
    record.awards.some((a) => a.user_id === user) ||
    record.reassignments.some(
      (r) => r.previous_assignee === user && r.previous_progress > 0,
    );
  const actions: Action[] = [];
  if (task.status === "In Review" && reviewer) {
    if (!worked) actions.push("Approve");
    actions.push("Request changes");
  }
  if (approval && reviewer && !worked) actions.push("Correct points");
  if (task.done && manager) actions.push("Reopen");
  if (
    manager &&
    ["Backlog", "To Do", "In Progress", "Blocked"].includes(task.status)
  )
    actions.push("Reassign");
  if (!actions.length) return null;
  const action = selected && actions.includes(selected) ? selected : undefined;
  const people = [
    ...new Set([
      task.assignee_id,
      ...record.reassignments.map((r) => r.previous_assignee),
      ...task.task_contributors.map((c) => c.user_id),
      ...record.authors,
      ...record.awards.map((a) => a.user_id),
    ]),
  ].filter((id) => id !== user);
  const candidates = data.members.filter(
    (m) =>
      m.active &&
      m.user_id !== task.assignee_id &&
      m.user_id !== task.reviewer_id &&
      data.projects
        .find((p) => p.id === task.project_id)
        ?.project_members.some((p) => p.user_id === m.user_id),
  );
  const text = (form: FormData, key = "note") =>
    String(form.get(key) ?? "").trim();
  const submit = async (form: FormData) => {
    if (action === "Approve")
      await service.approve(task, readShares(form, task.points), text(form));
    if (action === "Request changes")
      await service.requestChanges(task, text(form));
    if (action === "Correct points" && approval)
      await service.correct(
        task,
        readShares(form, approval.points!),
        text(form),
        Math.max(
          ...record.awards
            .filter((a) => a.review_id === approval.id)
            .map((a) => a.id),
        ),
      );
    if (action === "Reopen") await service.reopen(task, text(form));
    if (action === "Reassign")
      await service.reassign(task, {
        person: text(form, "person"),
        note: text(form),
        work_done: text(form, "done"),
        work_left: text(form, "left"),
      });
    setSelected(undefined);
    await refresh();
  };
  return (
    <div className="mt-3">
      <div className="flex gap-2 flex-wrap">
        {actions.map((a) => (
          <Button
            key={a}
            variant={a === "Approve" && !action ? "primary" : "default"}
            aria-expanded={a === action}
            onClick={() => setSelected(a === action ? undefined : a)}
          >
            {a}
          </Button>
        ))}
      </div>
      {task.status === "In Review" && reviewer && worked && (
        <p className="text-muted text-sm mt-2">
          You worked on this task, so another member must approve it.
        </p>
      )}
      {action && (
        <div className="border rounded-lg p-3 mt-3">
          <Form
            key={action + task.revision}
            label={
              {
                Approve: "Approve and award points",
                "Request changes": "Send back",
                Reassign: "Reassign task",
                Reopen: "Reopen task",
                "Correct points": "Save correction",
              }[action]
            }
            submit={submit}
          >
            {action === "Approve" && (
              <>
                <Shares
                  data={data}
                  people={people}
                  total={task.points}
                  initial={suggestShares(
                    task.points,
                    task.assignee_id,
                    record.reassignments,
                  ).filter((s) => s.user_id !== user)}
                />
                {record.reassignments.length > 0 && (
                  <p className="text-xs text-muted">
                    Suggested from progress at each handover. Adjust it to match
                    the work done.
                  </p>
                )}
                <Note label="Comment (optional)" required={false} />
              </>
            )}
            {action === "Request changes" && <Note label="Changes needed" />}
            {action === "Correct points" && approval && (
              <>
                <Shares
                  data={data}
                  people={people}
                  total={approval.points!}
                  initial={currentShares(record.awards, approval.id)}
                />
                <Note label="Reason for correction" />
              </>
            )}
            {action === "Reopen" && (
              <>
                <p>
                  Reopening reverses the points awarded for this task. They can
                  be awarded again after another review.
                </p>
                <Note label="Reason for reopening" />
              </>
            )}
            {action === "Reassign" && (
              <>
                <label>
                  New assignee
                  <select name="person" required defaultValue="">
                    <option value="">Choose a member</option>
                    {candidates.map((m) => (
                      <option key={m.user_id} value={m.user_id}>
                        {m.profiles.display_name}
                      </option>
                    ))}
                  </select>
                </label>
                {task.reviewer_id && (
                  <p className="text-xs text-muted">
                    {nameOf(data, task.reviewer_id)} reviews this task. Edit the
                    task to choose another reviewer before assigning it to them.
                  </p>
                )}
                <Note label="Reason" />
                <Note
                  label={`Completed work (${task.progress}% done)`}
                  name="done"
                  required={task.progress > 0}
                  max={5000}
                />
                <Note label="Remaining work" name="left" max={5000} />
              </>
            )}
          </Form>
        </div>
      )}
    </div>
  );
}

export function TaskContributions({
  data,
  task,
  record,
}: {
  data: Workspace;
  task: Task;
  record: TaskRecord;
}) {
  const approval = record.reviews.find(
    (r) => r.decision === "Approved" && !r.revoked_at,
  );
  const owners = [
    record.reassignments[0]?.previous_assignee ?? task.assignee_id,
    ...record.reassignments.map((r) => r.new_assignee),
  ];
  return (
    <>
      <h2 className="mb-2">Accepted points</h2>
      {approval ? (
        currentShares(record.awards, approval.id).map((s) => (
          <div className="row" key={s.user_id}>
            {nameOf(data, s.user_id)}
            <strong className="ml-auto">{s.points} pts</strong>
          </div>
        ))
      ) : (
        <p className="text-muted">
          {task.done
            ? "This task was completed without a review, so it has no accepted points. A manager can reopen it."
            : `Worth ${task.points} points once approved.`}
        </p>
      )}
      <h2 className="mt-5 mb-2">Ownership</h2>
      <p className="text-sm">
        {owners.map((id) => nameOf(data, id)).join(" → ")}
      </p>
      {record.reassignments.map((r) => (
        <div className="border-b py-3 text-sm" key={r.id}>
          <strong>
            {nameOf(data, r.previous_assignee)} → {nameOf(data, r.new_assignee)}
          </strong>
          <p className="text-xs text-muted my-1">
            {nameOf(data, r.actor_id)} · {when(r.created_at)} · at{" "}
            {r.previous_progress}% · original deadline{" "}
            {r.original_deadline ?? "—"}
          </p>
          <p className="whitespace-pre-wrap">{r.reason}</p>
          {r.completed_work && (
            <p className="whitespace-pre-wrap">
              <strong>Completed</strong> {r.completed_work}
            </p>
          )}
          {r.remaining_work && (
            <p className="whitespace-pre-wrap">
              <strong>Remaining</strong> {r.remaining_work}
            </p>
          )}
        </div>
      ))}
      <h2 className="mt-5 mb-2">Reviews</h2>
      {!record.reviews.length && <p className="text-muted">No reviews yet.</p>}
      {record.reviews.map((r) => (
        <div className="border-b py-3 text-sm" key={r.id}>
          <strong>
            {r.decision}
            {r.points && ` · ${r.points} pts`}
            {r.revoked_at && " · reversed"}
          </strong>
          <p className="text-xs text-muted my-1">
            {nameOf(data, r.reviewer_id)} · {when(r.created_at)}
          </p>
          <p className="whitespace-pre-wrap">{r.comment}</p>
        </div>
      ))}
      {record.awards.length > 0 && (
        <>
          <h2 className="mt-5 mb-2">Points history</h2>
          {record.awards.map((a) => (
            <div className="border-b py-3 text-sm" key={a.id}>
              <strong>
                {a.kind} · {nameOf(data, a.user_id)} · {a.points > 0 && "+"}
                {a.points}
              </strong>
              <p className="text-xs text-muted my-1">
                {nameOf(data, a.actor_id)} · {when(a.created_at)}
              </p>
              <p className="whitespace-pre-wrap">{a.reason}</p>
            </div>
          ))}
        </>
      )}
    </>
  );
}

export function ContributionReport({
  client,
  workspace,
  data,
  project = null,
}: {
  client: Client;
  workspace: string;
  data: Workspace;
  project?: string | null;
}) {
  const query = useQuery({
    queryKey: ["workspace", workspace, "contributions", project],
    queryFn: () => loadContributions(client, workspace, project),
  });
  return (
    <section>
      <div className="heading">
        <h2>Accepted contributions</h2>
      </div>
      <QueryState
        query={query}
        className="px-5 pb-5"
        empty="No project members yet."
      />
      {!!query.data?.length && (
        <div className="overflow-auto">
          <table>
            <thead>
              <tr>
                <th>Member</th>
                <th>Contribution</th>
                <th>Accepted</th>
                <th>Planned</th>
                <th>Unplanned</th>
                <th>Remaining</th>
                <th>On time</th>
                <th>Taken over</th>
              </tr>
            </thead>
            <tbody>
              {query.data.map((c) => {
                const member = data.members.find(
                  (m) => m.user_id === c.user_id,
                );
                return (
                  <tr key={c.user_id}>
                    <td>
                      <div className="flex items-center gap-2 font-medium">
                        {member && (
                          <Avatar client={client} profile={member.profiles} />
                        )}
                        {nameOf(data, c.user_id)}
                      </div>
                    </td>
                    <td>
                      <div className="flex items-center gap-2">
                        <div className="bar">
                          <div style={{ width: c.share + "%" }} />
                        </div>
                        {c.share}%
                      </div>
                    </td>
                    <td>{c.accepted} pts</td>
                    <td>{c.planned}</td>
                    <td>{c.unplanned}</td>
                    <td>{c.remaining} pts</td>
                    <td>
                      {c.with_deadline
                        ? `${Math.round((100 * c.on_time) / c.with_deadline)}% (${c.on_time}/${c.with_deadline})`
                        : "—"}
                    </td>
                    <td>{c.taken_over}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
