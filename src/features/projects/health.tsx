import type { Workspace } from "../workspace/data";

export type Health =
  "On Track" | "At Risk" | "Delayed" | "Blocked" | "Completed";
export type ProjectHealth = {
  project_id: string;
  health: Health;
  reasons: string[];
};
export const healthOf = (data: Workspace, project: string) =>
  data.health.find((h) => h.project_id === project);

export function HealthBadge({ row }: { row?: ProjectHealth }) {
  if (!row) return <span className="text-muted">—</span>;
  return (
    <span
      className="health"
      data-health={row.health}
      title={row.reasons.join(". ") || undefined}
    >
      {row.health}
    </span>
  );
}
