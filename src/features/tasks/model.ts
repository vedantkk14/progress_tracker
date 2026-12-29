import type { Priority } from "../projects/service";
import type { Workspace } from "../workspace/data";

export const statuses = [
  "Backlog",
  "To Do",
  "In Progress",
  "Blocked",
  "In Review",
  "Completed",
  "Cancelled",
] as const;
export const types = [
  "Task",
  "Bug",
  "Feature",
  "Improvement",
  "Research",
] as const;
/** Matches the generated points column on public.tasks. */
export const complexityPoints = {
  "Very Easy": 1,
  Easy: 2,
  Medium: 3,
  Hard: 5,
  "Very Hard": 8,
  Large: 13,
} as const;
export type Complexity = keyof typeof complexityPoints;
export const complexities = Object.keys(complexityPoints) as Complexity[];
export type Status = (typeof statuses)[number];
export type TaskFields = {
  name: string;
  description: string;
  project_id: string;
  module_id: string | null;
  feature_id: string | null;
  assignee_id: string;
  reviewer_id: string | null;
  priority: Priority;
  task_type: (typeof types)[number];
  complexity: Complexity;
  start_date: string | null;
  deadline: string | null;
  progress: number;
  status: Status;
  blocker_reason: string | null;
  github_url: string | null;
};
export type Task = TaskFields & {
  id: string;
  task_code: string;
  points: number;
  revision: number;
  original_deadline: string | null;
  done: boolean;
  created_at: string;
  completed_at: string | null;
  task_contributors: { user_id: string }[];
  task_dependencies: { depends_on: string }[];
  task_checklist: { checked: boolean }[];
};
export type TaskContext = {
  data: Workspace;
  user: string;
  manager: boolean;
  openTask: (id: string) => void;
  newTask: (project?: string, feature?: string) => void;
};
export const isClosed = (task: Task) =>
  task.status === "Completed" || task.status === "Cancelled";
export const isEditable = (task: Task) =>
  !isClosed(task) && task.status !== "In Review";
export const isParticipant = (task: Task, id: string) =>
  task.assignee_id === id ||
  task.task_contributors.some((p) => p.user_id === id);
export const isArchived = (task: Task, data: Workspace) =>
  data.projects.some(
    (p) => p.id === task.project_id && p.status === "Archived",
  );
export const personName = (data: Workspace, id: string | null) =>
  data.members.find((m) => m.user_id === id)?.profiles.display_name ??
  "Unassigned";
let zone: string | undefined;
/** Deadlines and dates follow the workspace timezone, not the browser's. */
export function setTimeZone(value: string | undefined) {
  zone = value;
}
export function today() {
  // The Swedish locale formats dates as YYYY-MM-DD.
  return new Date().toLocaleDateString("sv-SE", { timeZone: zone });
}
/** A timestamp as a date in the workspace timezone. */
export const dayOf = (time: string | Date) =>
  new Date(time).toLocaleDateString("sv-SE", { timeZone: zone });
export const when = (time: string) =>
  new Date(time).toLocaleString(undefined, {
    timeZone: zone,
    dateStyle: "medium",
    timeStyle: "short",
  });
export const clock = (time: string) =>
  new Date(time).toLocaleTimeString(undefined, {
    timeZone: zone,
    hour: "2-digit",
    minute: "2-digit",
  });
/** The moment a date begins in the workspace timezone. */
export function dayStart(day: string) {
  const midnight = Date.parse(day + "T00:00:00Z");
  const offset = (at: number) =>
    Date.parse(
      new Date(at)
        .toLocaleString("sv-SE", { timeZone: zone })
        .replace(" ", "T") + "Z",
    ) - at;
  // The second pass corrects dates on which the clocks change.
  return new Date(midnight - offset(midnight - offset(midnight)));
}
export const isOverdue = (task: Task) =>
  !isClosed(task) && !!task.deadline && task.deadline < today();
export const waitingFor = (task: Task, data: Workspace) =>
  task.task_dependencies.filter(
    (d) => !data.tasks.find((t) => t.id === d.depends_on)?.done,
  );
export function allowedMoves(
  task: Task,
  data: Workspace,
  user: string,
  manager: boolean,
) {
  const moves: Status[] = [];
  if (isArchived(task, data) || task.done) return moves;
  if (task.status === "Cancelled")
    return manager ? ["Backlog" as const] : moves;
  if (
    manager &&
    !data.tasks.some((t) =>
      t.task_dependencies.some((d) => d.depends_on === task.id),
    )
  )
    moves.push("Cancelled");
  // Review decisions need a comment or a point distribution, so they live in the task panel.
  if (task.status === "In Review") return moves;
  if (!manager && task.assignee_id !== user) return moves;
  const ready = waitingFor(task, data).length === 0;
  if (task.status === "Backlog") moves.push("To Do");
  if (task.status === "To Do") moves.push("Backlog", "Blocked");
  if (task.status === "In Progress") moves.push("To Do", "Blocked");
  if (task.status === "Blocked") moves.push("To Do");
  if (ready && (task.status === "To Do" || task.status === "Blocked"))
    moves.push("In Progress");
  if (
    ready &&
    task.status === "In Progress" &&
    task.assignee_id === user &&
    task.reviewer_id &&
    data.members.some((m) => m.user_id === task.reviewer_id && m.active) &&
    task.task_checklist.every((i) => i.checked)
  )
    moves.push("In Review");
  return moves;
}
