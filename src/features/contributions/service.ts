import { loadAll, unwrap, type Client } from "../../lib/supabase";
import type { Task } from "../tasks/model";

export type ProgressRow = {
  level: "project" | "module" | "feature";
  project_id: string;
  module_id: string | null;
  feature_id: string | null;
  planned: number;
  accepted: number;
  percent: number;
};
export type Contribution = {
  user_id: string;
  accepted: number;
  planned: number;
  unplanned: number;
  share: number;
  remaining: number;
  completed: number;
  on_time: number;
  with_deadline: number;
  taken_over: number;
  transferred: number;
  minutes: number;
};
export type Share = { user_id: string; points: number };
export type Reassignment = {
  id: number;
  previous_assignee: string;
  new_assignee: string;
  actor_id: string | null;
  reason: string;
  previous_progress: number;
  completed_work: string;
  remaining_work: string;
  original_deadline: string | null;
  created_at: string;
};
export type Review = {
  id: string;
  reviewer_id: string;
  decision: "Approved" | "Changes requested" | "Reopened";
  comment: string;
  points: number | null;
  revoked_at: string | null;
  created_at: string;
};
export type Award = {
  id: number;
  review_id: string;
  user_id: string;
  points: number;
  kind: "Award" | "Correction" | "Reversal";
  reason: string;
  actor_id: string;
  created_at: string;
};
export type TaskRecord = {
  reassignments: Reassignment[];
  reviews: Review[];
  awards: Award[];
  authors: string[];
};

export const loadProgress = (client: Client, w: string) =>
  loadAll((from, to) =>
    client
      .from("progress_totals")
      .select("level,project_id,module_id,feature_id,planned,accepted,percent")
      .eq("workspace_id", w)
      .order("project_id")
      .order("level")
      .order("module_id")
      .order("feature_id")
      .range(from, to)
      .returns<ProgressRow[]>(),
  );
export async function loadContributions(
  client: Client,
  w: string,
  project: string | null,
): Promise<Contribution[]> {
  return unwrap(await client.rpc("contribution_report", { w, project }));
}

export function contributionService(client: Client, w: string) {
  const rows = (table: string, columns: string, task: string) =>
    client
      .from(table)
      .select(columns)
      .eq("workspace_id", w)
      .eq("task_id", task);
  const call = async (name: string, args: Record<string, unknown>) => {
    unwrap(await client.rpc(name, { w, ...args }));
  };
  return {
    async record(task: string): Promise<TaskRecord> {
      const [reassignments, reviews, awards, logs] = await Promise.all([
        rows(
          "task_reassignments",
          "id,previous_assignee,new_assignee,actor_id,reason,previous_progress,completed_work,remaining_work,original_deadline,created_at",
          task,
        )
          .order("id")
          .returns<Reassignment[]>(),
        rows(
          "task_reviews",
          "id,reviewer_id,decision,comment,points,revoked_at,created_at",
          task,
        )
          .order("created_at")
          .returns<Review[]>(),
        rows(
          "point_awards",
          "id,review_id,user_id,points,kind,reason,actor_id,created_at",
          task,
        )
          .order("id")
          .returns<Award[]>(),
        rows("work_logs", "author_id", task).returns<{ author_id: string }[]>(),
      ]);
      return {
        reassignments: unwrap(reassignments),
        reviews: unwrap(reviews),
        awards: unwrap(awards),
        authors: unwrap(logs).map((l) => l.author_id),
      };
    },
    approve: (task: Task, shares: Share[], note: string) =>
      call("approve_task", {
        task: task.id,
        shares,
        note,
        expected_revision: task.revision,
      }),
    requestChanges: (task: Task, note: string) =>
      call("request_changes", {
        task: task.id,
        note,
        expected_revision: task.revision,
      }),
    correct: (task: Task, shares: Share[], note: string, entry: number) =>
      call("correct_points", {
        task: task.id,
        shares,
        note,
        expected_entry: entry,
      }),
    reopen: (task: Task, note: string) =>
      call("reopen_task", {
        task: task.id,
        note,
        expected_revision: task.revision,
      }),
    reassign: (
      task: Task,
      fields: {
        person: string;
        note: string;
        work_done: string;
        work_left: string;
      },
    ) =>
      call("reassign_task", {
        task: task.id,
        ...fields,
        expected_revision: task.revision,
      }),
  };
}

/** Sums the ledger entries that belong to one approval. */
export function currentShares(awards: Award[], review: string): Share[] {
  const totals = new Map<string, number>();
  for (const award of awards)
    if (award.review_id === review)
      totals.set(
        award.user_id,
        (totals.get(award.user_id) ?? 0) + Math.round(award.points * 100),
      );
  return [...totals]
    .filter(([, points]) => points > 0)
    .map(([user_id, points]) => ({ user_id, points: points / 100 }));
}

/**
 * A starting point for the reviewer: each owner gets the progress made before
 * they handed the task over, and the current assignee gets the rest.
 */
export function suggestShares(
  points: number,
  assignee: string,
  reassignments: Pick<
    Reassignment,
    "previous_assignee" | "previous_progress"
  >[],
): Share[] {
  const cents = new Map<string, number>();
  let reached = 0;
  let left = points * 100;
  for (const move of reassignments) {
    const gained = Math.max(0, move.previous_progress - reached);
    reached = Math.max(reached, move.previous_progress);
    // One percent of a point is one hundredth, so this is always whole.
    const earned = gained * points;
    cents.set(
      move.previous_assignee,
      (cents.get(move.previous_assignee) ?? 0) + earned,
    );
    left -= earned;
  }
  cents.set(assignee, (cents.get(assignee) ?? 0) + left);
  return [...cents]
    .filter(([, value]) => value > 0)
    .map(([user_id, value]) => ({ user_id, points: value / 100 }));
}
