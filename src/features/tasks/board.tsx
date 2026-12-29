import { useState } from "react";
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  KeyboardSensor,
  useSensor,
  useSensors,
  useDroppable,
  useDraggable,
  pointerWithin,
  closestCenter,
  type DragEndEvent,
} from "@dnd-kit/core";
import { GripVertical, Plus } from "lucide-react";
import { Button } from "../../components/ui";
import type { Client } from "../../lib/supabase";
import { Deadline, TaskBadge } from "./views";
import {
  allowedMoves,
  personName,
  statuses,
  waitingFor,
  type Status,
  type Task,
  type TaskContext,
} from "./model";
import { taskService } from "./service";

type BoardProps = TaskContext & {
  client: Client;
  workspace: string;
  tasks: Task[];
  project: string;
  refresh: () => Promise<void>;
  propose: (id: string, status: Status) => void;
  archived: boolean;
};

function Card({
  task,
  context,
  overlay = false,
}: {
  task: Task;
  context: TaskContext;
  overlay?: boolean;
}) {
  const { data, manager, user, openTask } = context;
  const disabled =
    overlay || allowedMoves(task, data, user, manager).length === 0;
  const { setNodeRef, attributes, listeners, isDragging } = useDraggable({
    id: task.id,
    disabled,
  });
  const waiting = waitingFor(task, data);
  return (
    <article
      className="task-card"
      ref={setNodeRef}
      onPointerDown={(e) => listeners?.onPointerDown?.(e)}
      style={{ opacity: isDragging && !overlay ? 0.4 : 1 }}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-muted break-all">{task.task_code}</span>
        {!disabled && (
          <button
            className="drag-handle"
            aria-label={"Move " + task.task_code}
            {...attributes}
            onKeyDown={(e) => listeners?.onKeyDown?.(e)}
          >
            <GripVertical />
          </button>
        )}
      </div>
      <button
        className="text-left font-medium mt-1 mb-3 hover:text-accent"
        onClick={() => openTask(task.id)}
      >
        {task.name}
      </button>
      <div className="flex gap-2 flex-wrap items-center text-xs text-muted">
        <span>{task.priority}</span>
        <span>{task.points} pts</span>
        <span className="ml-auto">{task.progress}%</span>
      </div>
      <div className="bar mt-1 w-full">
        <div style={{ width: task.progress + "%" }} />
      </div>
      <div className="flex flex-wrap gap-2 justify-between mt-3 text-xs">
        <span className="text-muted">{personName(data, task.assignee_id)}</span>
        <Deadline task={task} />
      </div>
      {waiting.length > 0 && (
        <p className="text-xs text-muted mt-2">
          Waiting on {waiting.length} dependencies
        </p>
      )}
      {task.blocker_reason && (
        <p className="text-xs text-red-600 dark:text-red-400 mt-2 line-clamp-2">
          {task.blocker_reason}
        </p>
      )}
    </article>
  );
}

function Column({
  status,
  context,
  active,
}: {
  status: Status;
  context: BoardProps;
  active?: Task;
}) {
  const tasks = context.tasks.filter((t) => t.status === status);
  const allowed =
    active &&
    allowedMoves(active, context.data, context.user, context.manager).includes(
      status,
    );
  const { setNodeRef, isOver } = useDroppable({
    id: status,
    disabled: !allowed && status !== active?.status,
  });
  return (
    <section
      className="task-column"
      ref={setNodeRef}
      data-target={allowed && isOver}
    >
      <div className="flex gap-2 items-center mb-3">
        <TaskBadge task={{ status }} />
        <span className="text-xs text-muted">{tasks.length}</span>
      </div>
      {tasks.map((t) => (
        <Card key={t.id} task={t} context={context} />
      ))}
    </section>
  );
}
export function Board(props: BoardProps) {
  const {
    tasks,
    user,
    manager,
    data,
    client,
    workspace,
    refresh,
    propose,
    project,
    newTask,
    archived,
  } = props;
  const [drag, setDrag] = useState<string>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const active = tasks.find((t) => t.id === drag);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: (event, { context }) => {
        const direction =
          event.code === "ArrowRight" ? 1 : event.code === "ArrowLeft" ? -1 : 0;
        if (!direction || !context.collisionRect) return;
        const columns = context.droppableContainers.getEnabled();
        const next =
          columns[
            columns.findIndex((c) => c.id === context.over?.id) + direction
          ];
        const rect = next && context.droppableRects.get(next.id);
        if (rect)
          return {
            x: rect.left + (rect.width - context.collisionRect.width) / 2,
            y: rect.top + 10,
          };
      },
    }),
  );
  const drop = async ({ active, over }: DragEndEvent) => {
    setDrag(undefined);
    const task = tasks.find((t) => t.id === active.id);
    const status = over?.id as Status | undefined;
    if (
      !task ||
      !status ||
      busy ||
      !allowedMoves(task, data, user, manager).includes(status)
    )
      return;
    // Blocking needs a reason and cancelling needs a confirmation.
    if (status === "Blocked" || status === "Cancelled") {
      propose(task.id, status);
      return;
    }
    setBusy(true);
    try {
      await taskService(client, workspace).move(task, status);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not move the task.");
    } finally {
      await refresh();
      setBusy(false);
    }
  };
  return (
    <>
      <div className="flex items-center gap-3 justify-between mb-4">
        <span className="text-muted text-sm">{tasks.length} tasks</span>
        {manager && !archived && (
          <Button variant="primary" onClick={() => newTask(project)}>
            <Plus />
            New task
          </Button>
        )}
      </div>
      {error && (
        <p role="alert" className="mb-3 text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
      <DndContext
        sensors={sensors}
        collisionDetection={(args) =>
          args.pointerCoordinates ? pointerWithin(args) : closestCenter(args)
        }
        onDragStart={(e) => {
          setError("");
          setDrag(String(e.active.id));
        }}
        onDragCancel={() => setDrag(undefined)}
        onDragEnd={drop}
      >
        <div className="kanban">
          {statuses.map((status) => (
            <Column
              key={status}
              status={status}
              context={props}
              active={active}
            />
          ))}
        </div>
        <DragOverlay>
          {active && <Card task={active} context={props} overlay />}
        </DragOverlay>
      </DndContext>
    </>
  );
}
