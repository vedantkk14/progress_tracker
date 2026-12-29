import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Download, NotebookPen, Pencil, Trash2 } from "lucide-react";
import { Button, Modal } from "../../components/ui";
import { Form } from "../../components/Form";
import { QueryState } from "../../components/State";
import type { Client } from "../../lib/supabase";
import type { Workspace } from "../workspace/data";
import { TaskEditor } from "./editor";
import { taskService } from "./service";
import { TaskActions, TaskContributions } from "../contributions";
import { contributionService } from "../contributions/service";
import {
  allowedMoves,
  isArchived,
  isEditable,
  isParticipant,
  isOverdue,
  personName,
  waitingFor,
  when,
  type Task,
  type Status,
} from "./model";

type Props = {
  client: Client;
  workspace: string;
  data: Workspace;
  user: string;
  manager: boolean;
  refresh: () => Promise<void>;
  task?: Task;
  project?: string;
  feature?: string;
  close: () => void;
  open: (id: string) => void;
  logWork: (taskId: string) => void;
  propose?: Status;
};
const sections = [
  "Details",
  "Checklist",
  "Comments",
  "Files",
  "Contributions",
  "History",
];
export function TaskPanel(props: Props) {
  const { client, workspace, data, task, manager, close, open, refresh } =
    props;
  const [editing, setEditing] = useState(!task);
  const service = taskService(client, workspace);
  const editable =
    task && manager && isEditable(task) && !isArchived(task, data);
  return (
    <Modal title={task ? task.task_code : "New task"} close={close} sheet>
      {editing && (!task || editable) ? (
        <TaskEditor
          {...props}
          cancel={() => setEditing(false)}
          save={async (fields, contributors, dependencies) => {
            const id = await service.save(
              task,
              fields,
              contributors,
              dependencies,
            );
            await refresh();
            if (task) setEditing(false);
            else open(id);
          }}
        />
      ) : (
        task && (
          <TaskDetails
            {...props}
            task={task}
            edit={editable ? () => setEditing(true) : undefined}
          />
        )
      )}
    </Modal>
  );
}

function TaskDetails({
  client,
  workspace,
  data,
  user,
  manager,
  refresh,
  task,
  edit,
  open,
  logWork,
  propose,
}: Props & { task: Task; edit?: () => void }) {
  const [tab, setTab] = useState("Details");
  const [target, setTarget] = useState<Status | undefined>(propose);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const service = taskService(client, workspace);
  const query = useQuery({
    queryKey: ["workspace", workspace, "task", task.id],
    queryFn: () => service.details(task.id),
  });
  const details = query.data;
  const record = useQuery({
    queryKey: ["workspace", workspace, "task", task.id, "contributions"],
    queryFn: () => contributionService(client, workspace).record(task.id),
  });
  const archived = isArchived(task, data);
  const canWrite =
    !archived && isEditable(task) && (manager || isParticipant(task, user));
  const canComment =
    !archived &&
    (manager || isParticipant(task, user) || task.reviewer_id === user);
  const moves = allowedMoves(task, data, user, manager);
  const pending = waitingFor(task, data);
  const module = data.modules.find((m) => m.id === task.module_id);
  const feature = data.features.find((f) => f.id === task.feature_id);
  const project = data.projects.find((p) => p.id === task.project_id);
  const run = async (action: () => Promise<void>) => {
    if (busy) return;
    setError("");
    setBusy(true);
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save this change.");
    } finally {
      await refresh();
      setBusy(false);
    }
  };
  const move = async (status: Status, reason = "") => {
    await service.move(task, status, reason);
    setTarget(undefined);
  };
  const info = [
    ["Assignee", personName(data, task.assignee_id)],
    ["Reviewer", personName(data, task.reviewer_id)],
    [
      "Contributors",
      task.task_contributors
        .map((c) => personName(data, c.user_id))
        .join(", ") || "None",
    ],
    ["Priority", task.priority],
    ["Type", task.task_type],
    ["Complexity", task.complexity],
    ["Points", task.points],
    ["Start date", task.start_date],
    ["Original deadline", task.original_deadline],
    ["Current deadline", task.deadline],
  ];
  return (
    <>
      <p className="text-xs text-muted">
        {[project?.name, module?.name, feature?.name]
          .filter(Boolean)
          .join(" / ")}
      </p>
      <div className="flex items-start gap-3 mt-2">
        <h2 className="flex-1 text-xl">{task.name}</h2>
        {!archived && isEditable(task) && isParticipant(task, user) && (
          <Button onClick={() => logWork(task.id)}>
            <NotebookPen />
            Log work
          </Button>
        )}
        {edit && (
          <Button onClick={edit}>
            <Pencil />
            Edit
          </Button>
        )}
      </div>
      <div className="flex gap-2 items-center flex-wrap my-4">
        <span className="task-status" data-status={task.status}>
          {task.status}
        </span>
        {isOverdue(task) && (
          <span className="text-red-600 dark:text-red-400 text-xs font-medium">
            Overdue
          </span>
        )}
        {pending.length > 0 && (
          <span className="text-muted text-xs">
            Waiting on {pending.length} dependencies
          </span>
        )}
        {moves.length > 0 && (
          <select
            className="ml-auto"
            disabled={busy}
            aria-label="Change status"
            value=""
            onChange={(e) => {
              const status = e.target.value as Status;
              if (status === "Blocked" || status === "Cancelled")
                setTarget(status);
              else void run(() => move(status));
            }}
          >
            <option value="">Change status</option>
            {moves.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        )}
      </div>
      {target && moves.includes(target) && (
        <div className="border rounded-lg p-3 mb-4">
          <Form
            label={target === "Blocked" ? "Block task" : "Cancel task"}
            submit={async (form) => {
              await move(target, String(form.get("reason") ?? "").trim());
              await refresh();
            }}
          >
            {target === "Blocked" ? (
              <label>
                Blocker reason
                <textarea name="reason" required rows={2} maxLength={2000} />
              </label>
            ) : (
              <p>Cancel this task? A manager can reopen it in Backlog.</p>
            )}
            <Button type="button" onClick={() => setTarget(undefined)}>
              Go back
            </Button>
          </Form>
        </div>
      )}
      {task.blocker_reason && (
        <p className="mb-3 text-red-600 dark:text-red-400 whitespace-pre-wrap">
          {task.blocker_reason}
        </p>
      )}
      {task.status === "In Progress" &&
        task.assignee_id === user &&
        !archived &&
        (moves.includes("In Review") ? (
          <Button
            disabled={busy}
            variant="primary"
            onClick={() => run(() => move("In Review"))}
          >
            Submit for review
          </Button>
        ) : (
          <p className="text-muted text-sm">
            {!task.reviewer_id ||
            !data.members.some(
              (m) => m.user_id === task.reviewer_id && m.active,
            )
              ? "Assign an active reviewer before submitting."
              : "Finish the checklist and resolve dependencies before submitting."}
          </p>
        ))}
      {task.status === "In Review" && (
        <p className="text-muted text-sm">
          Awaiting review by {personName(data, task.reviewer_id)} or a manager.
          Worth {task.points} points once approved.
        </p>
      )}
      <TaskActions
        {...{ client, workspace, data, user, manager, task, refresh }}
        record={record.data}
      />
      {error && (
        <p role="alert" className="text-red-600 dark:text-red-400 mt-3">
          {error}
        </p>
      )}
      <div className="task-tabs">
        {sections.map((s) => (
          <button key={s} aria-pressed={tab === s} onClick={() => setTab(s)}>
            {s}
          </button>
        ))}
      </div>
      {tab === "Details" && (
        <>
          <p className="whitespace-pre-wrap mb-5">
            {task.description || "No description"}
          </p>
          <div className="flex items-center gap-3 mb-5">
            <div className="bar flex-1">
              <div style={{ width: task.progress + "%" }} />
            </div>
            <strong>{task.progress}%</strong>
          </div>
          {task.assignee_id === user &&
            canWrite &&
            task.status !== "Backlog" && (
              <Form
                label="Update progress"
                submit={async (form) => {
                  await service.progress(task, Number(form.get("progress")));
                  await refresh();
                }}
              >
                <label>
                  Progress (%)
                  <input
                    name="progress"
                    type="number"
                    min={0}
                    max={100}
                    required
                    defaultValue={task.progress}
                    key={task.revision}
                  />
                </label>
              </Form>
            )}
          <dl className="task-fields my-5">
            {info.map(([label, value]) => (
              <div key={label}>
                <dt className="text-xs text-muted">{label}</dt>
                <dd className="font-medium mt-1">{value ?? "—"}</dd>
              </div>
            ))}
          </dl>
          {task.github_url && (
            <a
              className="text-accent break-all"
              target="_blank"
              rel="noreferrer"
              href={task.github_url}
            >
              {task.github_url}
            </a>
          )}
          <h2 className="mt-5 mb-2">Dependencies</h2>
          {task.task_dependencies.map((d) => {
            const dep = data.tasks.find((t) => t.id === d.depends_on);
            return (
              dep && (
                <button
                  className="row"
                  key={dep.id}
                  onClick={() => open(dep.id)}
                >
                  {dep.task_code} · {dep.name}
                  <span className="ml-auto text-muted">{dep.status}</span>
                </button>
              )
            );
          })}
          {!task.task_dependencies.length && (
            <p className="text-muted">No dependencies</p>
          )}
        </>
      )}
      {tab === "Contributions" && (
        <>
          <QueryState query={record} className="py-3" />
          {record.data && (
            <TaskContributions data={data} task={task} record={record.data} />
          )}
        </>
      )}
      {tab !== "Details" && tab !== "Contributions" && (
        <QueryState query={query} className="py-3" />
      )}
      {tab === "Checklist" && details && (
        <>
          <p className="text-muted mb-3">
            {details.checklist.filter((c) => c.checked).length} of{" "}
            {details.checklist.length} complete
          </p>
          {details.checklist.map((item) => (
            <div className="row" key={item.id}>
              <label className="flex items-center gap-3 flex-1">
                <input
                  type="checkbox"
                  checked={item.checked}
                  disabled={!canWrite || busy}
                  onChange={() => run(() => service.toggleItem(task, item))}
                />
                {item.label}
              </label>
              {canWrite && (
                <Button
                  variant="ghost"
                  aria-label={"Remove " + item.label}
                  disabled={busy}
                  onClick={() => run(() => service.removeItem(task, item.id))}
                >
                  <Trash2 />
                </Button>
              )}
            </div>
          ))}
          {canWrite && (
            <TextEntry
              label="Add item"
              field="Checklist item"
              max={300}
              submit={async (text) => {
                await service.addItem(task, text);
                await refresh();
              }}
            />
          )}
        </>
      )}
      {tab === "Comments" && details && (
        <>
          {details.comments.map((c) => (
            <div key={c.id} className="py-3 border-b">
              <strong>{personName(data, c.author_id)}</strong>
              <span className="ml-2 text-xs text-muted">
                {when(c.created_at)}
              </span>
              <p className="mt-2 whitespace-pre-wrap">{c.body}</p>
            </div>
          ))}
          {!details.comments.length && (
            <p className="text-muted">No comments yet.</p>
          )}
          {canComment && (
            <TextEntry
              label="Post comment"
              field="Comment"
              max={5000}
              submit={async (text) => {
                await service.comment(task, text);
                await refresh();
              }}
            />
          )}
        </>
      )}
      {tab === "Files" && details && (
        <>
          {details.attachments.map((file) => (
            <div className="row" key={file.id}>
              <span className="flex-1">{file.filename}</span>
              <Button
                aria-label={"Download " + file.filename}
                variant="ghost"
                onClick={() => run(() => service.download(file))}
              >
                <Download />
              </Button>
              {canWrite && file.uploader_id === user && (
                <Button
                  variant="ghost"
                  aria-label={"Remove " + file.filename}
                  onClick={() => run(() => service.detach(file))}
                >
                  <Trash2 />
                </Button>
              )}
            </div>
          ))}
          {!details.attachments.length && (
            <p className="text-muted">No attachments yet.</p>
          )}
          {canWrite && (
            <div className="mt-4">
              <Form
                label="Upload file"
                submit={async (form) => {
                  const file = form.get("file") as File;
                  await service.upload(task, user, file);
                  await refresh();
                }}
              >
                <label>
                  Attachment
                  <input type="file" required name="file" />
                </label>
                <p className="text-xs text-muted">Private file · Up to 10 MB</p>
              </Form>
            </div>
          )}
        </>
      )}
      {tab === "History" &&
        details &&
        details.history.map((event) => {
          const row = event.after_data ?? event.before_data;
          const changes =
            event.before_data && event.after_data
              ? Object.keys(event.after_data).filter(
                  (k) =>
                    !["updated_at", "revision"].includes(k) &&
                    event.after_data?.[k] !== event.before_data?.[k],
                )
              : [];
          const display = (key: string, value: unknown) =>
            key.endsWith("_id") && ["assignee_id", "reviewer_id"].includes(key)
              ? personName(data, String(value))
              : String(value ?? "—");
          return (
            <div className="border-b py-3" key={event.id}>
              <strong>{event.action}</strong>
              <p className="text-xs text-muted my-1">
                {event.actor_id ? personName(data, event.actor_id) : "System"} ·{" "}
                {when(event.created_at)}
              </p>
              {changes.map((key) => (
                <p key={key} className="text-sm">
                  {key.replaceAll("_", " ")} ·{" "}
                  {display(key, event.before_data?.[key])} →{" "}
                  {display(key, event.after_data?.[key])}
                </p>
              ))}
              {!changes.length && row && (
                <p className="text-sm">
                  {String(
                    row.label ??
                      row.filename ??
                      row.body ??
                      row.name ??
                      (row.user_id
                        ? personName(data, String(row.user_id))
                        : data.tasks.find((t) => t.id === row.depends_on)
                            ?.task_code) ??
                      "",
                  )}
                </p>
              )}
            </div>
          );
        })}
    </>
  );
}

function TextEntry({
  field,
  label,
  submit,
  max,
}: {
  field: string;
  label: string;
  submit: (value: string) => Promise<void>;
  max: number;
}) {
  const [key, setKey] = useState(0);
  return (
    <div className="mt-4">
      <Form
        key={key}
        label={label}
        submit={async (form) => {
          const text = String(form.get("text")).trim();
          if (!text) throw new Error("Enter a value.");
          await submit(text);
          setKey(key + 1);
        }}
      >
        <label>
          {field}
          <textarea
            name="text"
            required
            rows={max > 300 ? 3 : 1}
            maxLength={max}
          />
        </label>
      </Form>
    </div>
  );
}
