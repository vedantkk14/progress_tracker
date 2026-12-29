import { useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown, Plus, Search } from "lucide-react";
import { Button } from "../../components/ui";
import { priorities } from "../projects/service";
import {
  statuses,
  types,
  isArchived,
  isClosed,
  isOverdue,
  isParticipant,
  personName,
  today,
  waitingFor,
  type Task,
  type TaskContext,
} from "./model";

export function TaskBadge({ task }: { task: Pick<Task, "status"> }) {
  return (
    <span className="task-status" data-status={task.status}>
      {task.status}
    </span>
  );
}
export function Deadline({ task }: { task: Task }) {
  return (
    <span
      className={
        isOverdue(task)
          ? "text-red-600 dark:text-red-400 font-medium"
          : "text-muted"
      }
    >
      {task.deadline ?? "—"}
      {isOverdue(task) && " · Overdue"}
    </span>
  );
}
export function TaskTable({
  data,
  tasks,
  openTask,
  create,
  showProjects = false,
}: Pick<TaskContext, "data" | "openTask"> & {
  tasks: Task[];
  create?: () => void;
  showProjects?: boolean;
}) {
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [priority, setPriority] = useState("");
  const [assignee, setAssignee] = useState("");
  const [type, setType] = useState("");
  const [project, setProject] = useState("");
  const [sort, setSort] = useState({ key: "deadline", ascending: true });
  const columns: {
    key: string;
    label: string;
    value: (t: Task) => string | number;
    render?: (t: Task) => ReactNode;
  }[] = [
    {
      key: "title",
      label: "Task",
      value: (t) => t.name,
      render: (t) => (
        <button
          className="flex gap-2 items-center font-medium hover:text-accent"
          onClick={() => openTask(t.id)}
        >
          <span className="text-xs text-muted">{t.task_code}</span>
          <span className="truncate max-w-60">{t.name}</span>
          {waitingFor(t, data).length > 0 && (
            <span className="text-xs text-muted">Waiting</span>
          )}
        </button>
      ),
    },
    ...(showProjects
      ? [
          {
            key: "project",
            label: "Project",
            value: (t: Task) =>
              data.projects.find((p) => p.id === t.project_id)?.name ?? "—",
          },
        ]
      : []),
    {
      key: "status",
      label: "Status",
      value: (t) => statuses.indexOf(t.status),
      render: (t) => <TaskBadge task={t} />,
    },
    {
      key: "assignee",
      label: "Assignee",
      value: (t) => personName(data, t.assignee_id),
    },
    {
      key: "priority",
      label: "Priority",
      value: (t) => priorities.indexOf(t.priority),
      render: (t) => t.priority,
    },
    { key: "type", label: "Type", value: (t) => t.task_type },
    {
      key: "progress",
      label: "Progress",
      value: (t) => t.progress,
      render: (t) => t.progress + "%",
    },
    {
      key: "deadline",
      label: "Deadline",
      value: (t) => t.deadline ?? "9999-12-31",
      render: (t) => <Deadline task={t} />,
    },
  ];
  const filter = (
    label: string,
    value: string,
    set: (s: string) => void,
    values: readonly string[],
  ) => (
    <select
      aria-label={"Filter by " + label.toLowerCase()}
      value={value}
      onChange={(e) => set(e.target.value)}
    >
      <option value="">Any {label.toLowerCase()}</option>
      {values.map((s) => (
        <option key={s}>{s}</option>
      ))}
    </select>
  );
  const selected = columns.find((c) => c.key === sort.key)!;
  const filtered = tasks
    .filter(
      (t) =>
        (!project || project === t.project_id) &&
        (!status || status === t.status) &&
        (!type || type === t.task_type) &&
        (!priority || priority === t.priority) &&
        (!assignee || assignee === t.assignee_id) &&
        [t.name, t.task_code, t.description].some((s) =>
          s.toLowerCase().includes(search.trim().toLowerCase()),
        ),
    )
    .sort((a, b) => {
      const left = selected.value(a),
        right = selected.value(b);
      const difference =
        typeof left === "number" && typeof right === "number"
          ? left - right
          : String(left).localeCompare(String(right));
      return sort.ascending ? difference : -difference;
    });
  return (
    <>
      <div className="project-toolbar task-filters">
        <div className="relative flex-1 min-w-44">
          <Search className="absolute left-3 top-2.5 text-muted" />
          <input
            className="!pl-9"
            placeholder="Search tasks"
            aria-label="Search tasks"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        {filter("Status", status, setStatus, statuses)}
        {filter("Priority", priority, setPriority, priorities)}
        {filter("Type", type, setType, types)}
        {showProjects && (
          <select
            aria-label="Filter by project"
            value={project}
            onChange={(e) => setProject(e.target.value)}
          >
            <option value="">Any project</option>
            {data.projects
              .filter((p) => p.status !== "Archived")
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
          </select>
        )}
        <select
          aria-label="Filter by assignee"
          value={assignee}
          onChange={(e) => setAssignee(e.target.value)}
        >
          <option value="">Any assignee</option>
          {data.members
            .filter((m) => tasks.some((t) => t.assignee_id === m.user_id))
            .map((m) => (
              <option key={m.user_id} value={m.user_id}>
                {m.profiles.display_name}
              </option>
            ))}
        </select>
        {create && (
          <Button variant="primary" onClick={create}>
            <Plus />
            New task
          </Button>
        )}
      </div>
      <section className="overflow-auto">
        <table>
          <thead>
            <tr>
              {columns.map((c) => {
                const active = c.key === sort.key;
                return (
                  <th
                    key={c.key}
                    aria-sort={
                      active
                        ? sort.ascending
                          ? "ascending"
                          : "descending"
                        : "none"
                    }
                  >
                    <button
                      className="flex items-center gap-1"
                      onClick={() =>
                        setSort({
                          key: c.key,
                          ascending: !active || !sort.ascending,
                        })
                      }
                    >
                      {c.label}
                      {active ? (
                        sort.ascending ? (
                          <ArrowUp />
                        ) : (
                          <ArrowDown />
                        )
                      ) : (
                        <ArrowUpDown />
                      )}
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {filtered.map((t) => (
              <tr key={t.id}>
                {columns.map((c) => (
                  <td key={c.key}>{c.render ? c.render(t) : c.value(t)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {!filtered.length && (
          <p className="text-muted p-5">
            {tasks.length ? "No tasks match these filters." : "No tasks yet."}
          </p>
        )}
      </section>
    </>
  );
}

export function MyWork({
  data,
  user,
  manager,
  newTask,
  openTask,
}: TaskContext) {
  const day = today();
  const tasks = data.tasks.filter((t) => !isArchived(t, data));
  const assigned = tasks.filter((t) => isParticipant(t, user));
  const open = assigned.filter((t) => !isClosed(t) && t.status !== "In Review");
  const groups = [
    {
      label: "Today",
      tasks: open.filter((t) => t.deadline === day || t.start_date === day),
    },
    {
      label: "Upcoming deadlines",
      tasks: open.filter((t) => t.deadline && t.deadline > day),
    },
    { label: "Overdue", tasks: open.filter(isOverdue) },
    {
      label: "Blocked",
      tasks: open.filter(
        (t) => t.status === "Blocked" || waitingFor(t, data).length > 0,
      ),
    },
    {
      label: "Pending reviews",
      tasks: tasks.filter(
        (t) =>
          t.status === "In Review" &&
          (isParticipant(t, user) || t.reviewer_id === user),
      ),
    },
    { label: "Completed", tasks: assigned.filter((t) => t.done) },
    {
      label: "All my tasks",
      tasks: tasks.filter(
        (t) =>
          isParticipant(t, user) ||
          (t.reviewer_id === user && t.status === "In Review"),
      ),
    },
  ];
  const [selected, setSelected] = useState("All my tasks");
  const group = groups.find((g) => g.label === selected)!;
  return (
    <>
      <div className="work-groups">
        {groups.map((g) => (
          <button
            key={g.label}
            aria-pressed={g === group}
            onClick={() => setSelected(g.label)}
          >
            {g.label}
            <span>{g.tasks.length}</span>
          </button>
        ))}
      </div>
      <TaskTable
        showProjects
        key={selected}
        data={data}
        tasks={group.tasks}
        openTask={openTask}
        create={
          manager && data.projects.some((p) => p.status !== "Archived")
            ? () => newTask()
            : undefined
        }
      />
    </>
  );
}
