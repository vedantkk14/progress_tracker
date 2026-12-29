import { useState } from "react";
import { Form, NameField } from "../../components/Form";
import { Button } from "../../components/ui";
import { priorities } from "../projects/service";
import type { Workspace } from "../workspace/data";
import {
  types,
  complexities,
  complexityPoints,
  type Complexity,
  type Task,
  type TaskFields,
} from "./model";

type Props = {
  data: Workspace;
  user: string;
  task?: Task;
  project?: string;
  feature?: string;
  save: (
    fields: TaskFields,
    contributors: string[],
    dependencies: string[],
  ) => Promise<void>;
  cancel: () => void;
};
function Options({
  name,
  label,
  values,
  initial,
}: {
  name: string;
  label: string;
  values: readonly string[];
  initial: string;
}) {
  return (
    <label>
      {label}
      <select name={name} defaultValue={initial}>
        {values.map((value) => (
          <option key={value}>{value}</option>
        ))}
      </select>
    </label>
  );
}
function Choices({
  label,
  name,
  items,
  selected,
}: {
  label: string;
  name: string;
  items: { id: string; name: string }[];
  selected: string[];
}) {
  return (
    <fieldset>
      <legend className="font-medium mb-1">{label}</legend>
      <div className="border rounded-lg overflow-auto max-h-36">
        {items.map((i) => (
          <label
            className="flex gap-2 items-center px-3 py-2 hover:bg-soft"
            key={i.id}
          >
            <input
              type="checkbox"
              name={name}
              value={i.id}
              defaultChecked={selected.includes(i.id)}
            />
            {i.name}
          </label>
        ))}
        {!items.length && (
          <p className="text-muted p-3">No available options</p>
        )}
      </div>
    </fieldset>
  );
}
export function TaskEditor({
  data,
  user,
  task,
  project,
  feature,
  save,
  cancel,
}: Props) {
  const projects = data.projects.filter((p) => p.status !== "Archived");
  const [projectId, setProject] = useState(
    task?.project_id ?? project ?? projects[0]?.id,
  );
  const selected = projects.find((p) => p.id === projectId);
  const [moduleId, setModule] = useState(
    task?.module_id ??
      data.features.find((f) => f.id === feature)?.module_id ??
      "",
  );
  const [featureId, setFeature] = useState(task?.feature_id ?? feature ?? "");
  const modules = data.modules.filter((m) => m.project_id === projectId);
  const features = data.features.filter((f) => f.module_id === moduleId);
  const people = data.members.filter(
    (m) =>
      selected?.project_members.some((p) => p.user_id === m.user_id) &&
      (m.active ||
        m.user_id === task?.assignee_id ||
        m.user_id === task?.reviewer_id ||
        task?.task_contributors.some((c) => c.user_id === m.user_id)),
  );
  const dependencies = data.tasks.filter(
    (t) =>
      t.project_id === projectId &&
      t.id !== task?.id &&
      t.status !== "Cancelled",
  );
  const [assignee, setAssignee] = useState(
    task?.assignee_id ?? (people.some((m) => m.user_id === user) ? user : ""),
  );
  const [reviewer, setReviewer] = useState(task?.reviewer_id ?? "");
  const [complexity, setComplexity] = useState<Complexity>(
    task?.complexity ?? "Medium",
  );
  const [start, setStart] = useState(task?.start_date ?? "");
  if (!selected) return <p>Choose an active project first.</p>;
  const options = people.map((m) => (
    <option key={m.user_id} value={m.user_id}>
      {m.profiles.display_name}
      {!m.active && " (inactive)"}
    </option>
  ));
  return (
    <Form
      label={task ? "Save task" : "Create"}
      submit={async (form) => {
        const value = (key: string) => String(form.get(key) ?? "").trim();
        const contributors = form.getAll("contributors").map(String);
        if (
          assignee === reviewer ||
          contributors.includes(assignee) ||
          contributors.includes(reviewer)
        )
          throw new Error("Select a different person for each role.");
        await save(
          {
            name: value("name"),
            project_id: selected.id,
            description: value("description"),
            module_id: moduleId || null,
            feature_id: featureId || null,
            assignee_id: assignee,
            reviewer_id: reviewer || null,
            priority: value("priority") as TaskFields["priority"],
            task_type: value("type") as TaskFields["task_type"],
            complexity,
            start_date: start || null,
            deadline: value("deadline") || null,
            progress: Number(value("progress")),
            status: task?.status ?? (value("status") as TaskFields["status"]),
            blocker_reason: value("blocker") || null,
            github_url: value("github") || null,
          },
          contributors,
          form.getAll("dependencies").map(String),
        );
      }}
    >
      <NameField label="Task title" value={task?.name} />
      <label>
        Description
        <textarea
          name="description"
          maxLength={10000}
          rows={4}
          defaultValue={task?.description}
        />
      </label>
      <div className="task-fields">
        <label>
          Project
          <select
            disabled={!!task}
            value={projectId}
            onChange={(e) => {
              const id = e.target.value;
              setProject(id);
              setModule("");
              setFeature("");
              setReviewer("");
              setAssignee(
                projects
                  .find((p) => p.id === id)
                  ?.project_members.some((p) => p.user_id === user)
                  ? user
                  : "",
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
        {!task && (
          <Options
            name="status"
            label="Initial status"
            values={["Backlog", "To Do"]}
            initial="To Do"
          />
        )}
        <label>
          Module
          <select
            value={moduleId}
            onChange={(e) => {
              setModule(e.target.value);
              setFeature("");
            }}
          >
            <option value="">None</option>
            {modules.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Feature
          <select
            disabled={!moduleId}
            value={featureId}
            onChange={(e) => setFeature(e.target.value)}
          >
            <option value="">None</option>
            {features.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Assignee
          <select
            required
            disabled={!!task}
            value={assignee}
            onChange={(e) => setAssignee(e.target.value)}
          >
            <option value="">Choose a member</option>
            {options}
          </select>
        </label>
        <label>
          Reviewer
          <select
            value={reviewer}
            onChange={(e) => setReviewer(e.target.value)}
          >
            <option value="">Unassigned</option>
            {options}
          </select>
        </label>
      </div>
      {!people.length && (
        <p className="text-muted">
          Add project members before assigning this task.
        </p>
      )}
      <Choices
        key={"people" + projectId}
        label="Contributors"
        name="contributors"
        items={people.map((m) => ({
          id: m.user_id,
          name: m.profiles.display_name,
        }))}
        selected={task?.task_contributors.map((c) => c.user_id) ?? []}
      />
      <div className="task-fields">
        <Options
          name="priority"
          label="Priority"
          values={priorities}
          initial={task?.priority ?? "Medium"}
        />
        <Options
          name="type"
          label="Task type"
          values={types}
          initial={task?.task_type ?? "Task"}
        />
        <label>
          Complexity
          <select
            value={complexity}
            onChange={(e) => setComplexity(e.target.value as Complexity)}
          >
            {complexities.map((c) => (
              <option key={c} value={c}>
                {c} · {complexityPoints[c]} pts
              </option>
            ))}
          </select>
        </label>
        <label>
          Start date
          <input
            name="start"
            type="date"
            value={start}
            onChange={(e) => setStart(e.target.value)}
          />
        </label>
        <label>
          Current deadline
          <input
            name="deadline"
            type="date"
            min={start || undefined}
            defaultValue={task?.deadline ?? ""}
          />
        </label>
        <label>
          Progress (%)
          <input
            name="progress"
            type="number"
            min={0}
            max={100}
            step={1}
            required
            defaultValue={task?.progress ?? 0}
          />
        </label>
        {task && (
          <div>
            Original deadline
            <p className="text-muted mt-3">{task.original_deadline ?? "—"}</p>
          </div>
        )}
      </div>
      {task?.status === "Blocked" && (
        <label>
          Blocker reason
          <textarea
            required
            name="blocker"
            maxLength={2000}
            defaultValue={task.blocker_reason ?? ""}
          />
        </label>
      )}
      <Choices
        key={"dependencies" + projectId}
        label="Dependencies"
        name="dependencies"
        items={dependencies.map((t) => ({
          id: t.id,
          name: t.task_code + " · " + t.name,
        }))}
        selected={task?.task_dependencies.map((d) => d.depends_on) ?? []}
      />
      <label>
        GitHub reference
        <input
          name="github"
          type="url"
          maxLength={500}
          placeholder="https://github.com/team/repo/pull/123"
          defaultValue={task?.github_url ?? ""}
        />
      </label>
      {task && (
        <Button type="button" onClick={cancel}>
          Cancel editing
        </Button>
      )}
    </Form>
  );
}
