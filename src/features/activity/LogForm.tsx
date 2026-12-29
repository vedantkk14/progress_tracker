import { useState } from "react";
import { Form } from "../../components/Form";
import { Button, Modal } from "../../components/ui";
import { isArchived, isEditable, isParticipant, today } from "../tasks/model";
import type { Workspace } from "../workspace/data";
import type { Client } from "../../lib/supabase";
import { categories, submitLog, type WorkLog } from "./service";

export type LogTarget = {
  unplanned?: boolean;
  entry?: WorkLog;
  taskId?: string;
};
export function LogForm({
  client,
  workspace,
  user,
  data,
  refresh,
  close,
  target,
}: {
  client: Client;
  workspace: string;
  user: string;
  data: Workspace;
  refresh: () => Promise<void>;
  close: () => void;
  target: LogTarget;
}) {
  const { entry } = target;
  const unplanned = target.unplanned || !!entry?.category;
  const [request] = useState(() => crypto.randomUUID());
  const tasks = data.tasks.filter(
    (t) => !isArchived(t, data) && isEditable(t) && isParticipant(t, user),
  );
  const projects = data.projects.filter(
    (p) =>
      p.status !== "Archived" &&
      p.project_members.some((m) => m.user_id === user),
  );
  const initial =
    data.tasks.find((t) => t.id === (entry?.task_id ?? target.taskId)) ??
    tasks[0];
  const [projectId, setProject] = useState(
    entry?.project_id ??
      (unplanned ? projects[0]?.id : initial?.project_id) ??
      projects[0]?.id,
  );
  const [taskId, setTask] = useState(entry?.task_id ?? initial?.id);
  const task = data.tasks.find((t) => t.id === taskId);
  const project = projects.find((p) => p.id === projectId);
  const reviewers = data.members.filter(
    (m) =>
      m.active &&
      m.user_id !== user &&
      project?.project_members.some((p) => p.user_id === m.user_id),
  );
  const [progress, setProgress] = useState(
    entry?.updated_progress ?? task?.progress ?? 0,
  );
  const previous = entry?.previous_progress ?? task?.progress ?? 0;
  const canProgress =
    task &&
    task.assignee_id === user &&
    isEditable(task) &&
    task.status !== "Backlog" &&
    !unplanned &&
    (!entry || entry.updated_progress === task.progress);
  const [extra, setExtra] = useState(
    !!entry &&
      (!!entry.github_url || !!entry.screenshot_path || !!entry.minutes),
  );
  const title = entry
    ? "Edit work log"
    : unplanned
      ? "Log Unplanned Work"
      : "Quick Log Work";
  const chooseTask = (id: string) => {
    setTask(id);
    setProgress(data.tasks.find((t) => t.id === id)?.progress ?? 0);
  };
  const ready =
    !!project && (entry || unplanned ? entry || reviewers.length > 0 : !!task);
  return (
    <Modal title={title} close={close} sheet>
      {!projects.length ? (
        <p className="text-muted">Join a project before logging work.</p>
      ) : (
        <Form
          label={
            entry
              ? "Save changes"
              : unplanned
                ? "Submit for review"
                : "Log work"
          }
          submit={async (form) => {
            const value = (key: string) => String(form.get(key) ?? "").trim();
            if (!ready)
              throw new Error(
                unplanned
                  ? "Choose an active reviewer."
                  : "Choose a task or log unplanned work.",
              );
            const file = form.get("screenshot") as File | null;
            await submitLog(
              client,
              workspace,
              user,
              projectId,
              unplanned && !entry ? undefined : task,
              entry,
              {
                work_date: value("date"),
                category:
                  entry?.category ?? (unplanned ? value("category") : null),
                completed_work: value("work"),
                updated_progress: unplanned ? 100 : progress,
                minutes: value("minutes") ? Number(value("minutes")) : null,
                blockers: value("blockers"),
                tomorrow_plan: value("plan"),
                github_url: value("github") || null,
                screenshot_path: entry?.screenshot_path ?? null,
              },
              value("reviewer") || null,
              request,
              file ?? undefined,
            );
            await refresh();
            close();
          }}
        >
          <div className="task-fields">
            <label>
              Date
              <input
                name="date"
                required
                type="date"
                max={today()}
                defaultValue={entry?.work_date ?? today()}
              />
            </label>
            <label>
              Project
              <select
                disabled={!!entry}
                value={projectId}
                onChange={(e) => {
                  setProject(e.target.value);
                  chooseTask(
                    tasks.find((t) => t.project_id === e.target.value)?.id ??
                      "",
                  );
                }}
              >
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {unplanned ? (
            <div className="task-fields">
              <label>
                Work type
                <select
                  name="category"
                  disabled={!!entry}
                  defaultValue={entry?.category ?? categories[0]}
                >
                  {categories.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </label>
              {!entry && (
                <label>
                  Reviewer
                  <select
                    required
                    name="reviewer"
                    key={projectId}
                    defaultValue={
                      reviewers.find((m) => m.user_id === project?.lead_id)
                        ?.user_id ??
                      reviewers[0]?.user_id ??
                      ""
                    }
                  >
                    <option value="">Choose a reviewer</option>
                    {reviewers.map((m) => (
                      <option key={m.user_id} value={m.user_id}>
                        {m.profiles.display_name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
          ) : (
            <label>
              Related task
              <select
                required
                disabled={!!entry}
                value={taskId ?? ""}
                onChange={(e) => chooseTask(e.target.value)}
              >
                <option value="">Choose a task</option>
                {(entry && task
                  ? [task]
                  : tasks.filter((t) => t.project_id === projectId)
                ).map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.task_code} · {t.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {!ready && (
            <p className="text-muted text-sm">
              {unplanned
                ? "Add another active project member to review this work."
                : "No open tasks assigned to you in this project. Choose another project or log unplanned work."}
            </p>
          )}
          <label>
            Work completed today
            <textarea
              name="work"
              autoFocus
              required
              rows={3}
              maxLength={5000}
              placeholder="What did you accomplish?"
              defaultValue={entry?.completed_work}
            />
          </label>
          {!unplanned && task && (
            <div className="task-fields">
              <div>
                Previous progress
                <strong className="block mt-3">{previous}%</strong>
              </div>
              <label>
                Updated progress (%)
                <input
                  type="number"
                  disabled={!canProgress}
                  required
                  min={0}
                  max={100}
                  value={progress}
                  onChange={(e) => setProgress(e.target.valueAsNumber)}
                />
              </label>
            </div>
          )}
          {!unplanned && task && !canProgress && (
            <p className="text-muted text-xs">
              Progress is read-only for this entry.
            </p>
          )}
          <label>
            Blockers
            <textarea
              name="blockers"
              rows={1}
              placeholder="None"
              maxLength={2000}
              defaultValue={entry?.blockers}
            />
          </label>
          <label>
            Tomorrow’s plan
            <textarea
              name="plan"
              rows={1}
              placeholder="Next steps"
              maxLength={2000}
              defaultValue={entry?.tomorrow_plan}
            />
          </label>
          <Button
            type="button"
            variant="ghost"
            className="justify-start text-muted"
            aria-expanded={extra}
            onClick={() => setExtra(!extra)}
          >
            {extra ? "Hide" : "Add"} time and evidence
          </Button>
          <div hidden={!extra} className="space-y-3">
            <label>
              Time spent (minutes)
              <input
                name="minutes"
                type="number"
                min={1}
                max={1440}
                defaultValue={entry?.minutes ?? ""}
              />
            </label>
            <label>
              GitHub link
              <input
                type="url"
                name="github"
                maxLength={500}
                placeholder="https://github.com/…"
                defaultValue={entry?.github_url ?? ""}
              />
            </label>
            {entry?.screenshot_path ? (
              <p className="text-muted">Screenshot attached</p>
            ) : (
              <label>
                Screenshot
                <input
                  name="screenshot"
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                />
              </label>
            )}
          </div>
        </Form>
      )}
    </Modal>
  );
}
