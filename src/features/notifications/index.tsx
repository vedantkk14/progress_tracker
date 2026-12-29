import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  AlarmClock,
  Ban,
  CalendarDays,
  CircleCheck,
  Clock,
  Eye,
  Hourglass,
  RotateCcw,
  UserPlus,
  type LucideIcon,
} from "lucide-react";
import { QueryState } from "../../components/State";
import { Button } from "../../components/ui";
import { unwrap, type Client } from "../../lib/supabase";
import { nameOf } from "../contributions";
import { when } from "../tasks/model";
import type { Workspace } from "../workspace/data";

type Notification = {
  id: number;
  actor_id: string | null;
  task_id: string | null;
  kind: string;
  detail: string;
  read_at: string | null;
  created_at: string;
};
const icons: [RegExp, LucideIcon][] = [
  [/^(Overdue|Due soon)/, AlarmClock],
  [/blocked/i, Ban],
  [/^No progress/, Hourglass],
  [/^Review pending/, Clock],
  [/^Review/, Eye],
  [/^(Changes|Reopened)/, RotateCcw],
  [/^(Approved|Points)/, CircleCheck],
  [/^Leave/, CalendarDays],
];
const urgent = /^(Overdue|Task blocked|Waiting on blocked task|No progress)$/;

export function Notifications({
  client,
  workspace,
  data,
  unread,
  refresh,
  openTask,
  openSettings,
}: {
  client: Client;
  workspace: string;
  data: Workspace;
  unread: number;
  refresh: () => Promise<void>;
  openTask: (id: string) => void;
  openSettings: () => void;
}) {
  const [limit, setLimit] = useState(30);
  const [error, setError] = useState("");
  const query = useQuery({
    queryKey: ["workspace", workspace, "notifications", limit],
    placeholderData: (previous: Notification[] | undefined) => previous,
    queryFn: async () =>
      unwrap(
        await client
          .from("notifications")
          .select("id,actor_id,task_id,kind,detail,read_at,created_at")
          .eq("workspace_id", workspace)
          .order("id", { ascending: false })
          .limit(limit)
          .returns<Notification[]>(),
      ),
  });
  const read = async (entry: number | null) => {
    setError("");
    try {
      unwrap(await client.rpc("read_notifications", { w: workspace, entry }));
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Please try again.");
    }
  };
  return (
    <>
      <div className="flex items-center justify-between mb-3">
        <span className="text-muted text-sm">
          {unread ? unread + " unread" : "You’re up to date"}
        </span>
        <Button disabled={!unread} onClick={() => read(null)}>
          Mark all as read
        </Button>
      </div>
      {error && (
        <p role="alert" className="mb-3 text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
      <QueryState
        query={query}
        className="py-4"
        empty="Assignments, reviews and deadline alerts appear here."
      />
      <div className="-mx-6 max-sm:-mx-4">
        {query.data?.map((n) => {
          const task = data.tasks.find((t) => t.id === n.task_id);
          const Icon = icons.find(([kind]) => kind.test(n.kind))?.[1];
          const Shown = Icon ?? UserPlus;
          return (
            <button
              key={n.id}
              className="row !items-start text-[13px]"
              data-unread={!n.read_at}
              onClick={() => {
                if (!n.read_at) void read(n.id);
                if (task) openTask(task.id);
                else if (!n.task_id) openSettings();
              }}
            >
              <Shown
                className={
                  "mt-0.5 " +
                  (urgent.test(n.kind)
                    ? "text-red-600 dark:text-red-400"
                    : "text-muted")
                }
              />
              <span className="min-w-0 flex-1">
                <span className="block font-medium">
                  {n.kind}
                  {n.actor_id && (
                    <span className="text-muted font-normal">
                      {" "}
                      · {nameOf(data, n.actor_id)}
                    </span>
                  )}
                </span>
                {task && (
                  <span className="block text-accent">
                    {task.task_code} · {task.name}
                  </span>
                )}
                {n.detail && (
                  <span className="line-clamp-2 text-muted">{n.detail}</span>
                )}
                <span className="text-xs text-muted">{when(n.created_at)}</span>
              </span>
              {!n.read_at && (
                <span
                  className="mt-1.5 size-2 shrink-0 rounded-full bg-accent"
                  role="img"
                  aria-label="Unread"
                />
              )}
            </button>
          );
        })}
      </div>
      {query.data?.length === limit && (
        <Button className="mt-4" onClick={() => setLimit(limit + 30)}>
          Load older
        </Button>
      )}
    </>
  );
}
