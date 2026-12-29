import { useState } from "react";
import { Link } from "react-router";
import { FolderKanban, LayoutGrid, List, Plus, Search } from "lucide-react";
import { Button } from "../../components/ui";
import { Avatar } from "../team";
import { PointsProgress } from "../contributions";
import type { Client } from "../../lib/supabase";
import type { Workspace, Member } from "../workspace/data";
import { HealthBadge, healthOf } from "./health";
import { priorities, statuses, type Project } from "./service";

export function ProjectStatus({ project }: { project: Project }) {
  return (
    <span className="project-status" data-status={project.status}>
      {project.status}
    </span>
  );
}
export function ProjectTeam({
  client,
  members,
}: {
  client: Client;
  members: Member[];
}) {
  return (
    <div className="flex -space-x-1.5">
      {members.slice(0, 4).map((m) => (
        <Avatar key={m.user_id} client={client} profile={m.profiles} />
      ))}
      {members.length > 4 && (
        <span className="avatar bg-soft">+{members.length - 4}</span>
      )}
    </div>
  );
}
export function Directory({
  data,
  client,
  create,
}: {
  data: Workspace;
  client: Client;
  create?: () => void;
}) {
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [priority, setPriority] = useState("");
  const [person, setPerson] = useState("");
  const [grid, setGrid] = useState(() => localStorage.projectView === "grid");
  const visible = data.projects.filter(
    (p) =>
      [p.name, p.client, p.code, p.description].some((text) =>
        text.toLowerCase().includes(search.trim().toLowerCase()),
      ) &&
      (status ? p.status === status : p.status !== "Archived") &&
      (!priority || p.priority === priority) &&
      (!person || p.project_members.some((m) => m.user_id === person)),
  );
  const setView = (value: boolean) => {
    setGrid(value);
    localStorage.projectView = value ? "grid" : "table";
  };
  const rows = visible.map((p) => {
    const people = data.members.filter((m) =>
      p.project_members.some((row) => row.user_id === m.user_id),
    );
    const lead = people.find((m) => m.user_id === p.lead_id)?.profiles
      .display_name;
    const progress = (
      <PointsProgress
        row={data.progress.find(
          (r) => r.level === "project" && r.project_id === p.id,
        )}
      />
    );
    const team = <ProjectTeam client={client} members={people} />;
    const title = (
      <div className="flex items-center gap-3 min-w-0">
        <span className="p-2 rounded-lg bg-soft text-accent">
          <FolderKanban />
        </span>
        <div className="min-w-0">
          <div className="font-semibold truncate" title={p.name}>
            {p.name}
          </div>
          <div className="text-xs text-muted truncate">
            {p.code}
            {p.client ? " · " + p.client : ""}
          </div>
        </div>
      </div>
    );
    const health = <HealthBadge row={healthOf(data, p.id)} />;
    const path = "/projects/" + p.id;
    return grid ? (
      <Link className="project-card" key={p.id} to={path}>
        <div className="flex items-center justify-between gap-3">
          {title}
          <ProjectStatus project={p} />
        </div>
        <p className="text-muted line-clamp-2 text-sm my-3">
          {p.description || "No description"}
        </p>
        <div className="flex items-center justify-between text-xs text-muted mb-3">
          {health}
          <span>{p.priority} priority</span>
          <span>{p.deadline || "No deadline"}</span>
        </div>
        <div className="flex items-center justify-between gap-2">
          {progress}
          {team}
        </div>
      </Link>
    ) : (
      <tr key={p.id}>
        <td>
          <Link className="block max-w-72 hover:text-accent" to={path}>
            {title}
          </Link>
        </td>
        <td>
          <ProjectStatus project={p} />
        </td>
        <td>{health}</td>
        <td>{p.priority}</td>
        <td>{lead || "Unassigned"}</td>
        <td>{p.deadline || "—"}</td>
        <td>{progress}</td>
        <td>{team}</td>
      </tr>
    );
  });
  return (
    <>
      <div className="project-toolbar">
        <div className="relative flex-1 min-w-48">
          <Search className="absolute left-3 top-2.5 text-muted" />
          <input
            className="!pl-9"
            aria-label="Search projects"
            placeholder="Search projects"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <select
          aria-label="Filter by status"
          value={status}
          onChange={(e) => setStatus(e.target.value)}
        >
          <option value="">All current</option>
          {statuses.map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
        <select
          aria-label="Filter by priority"
          value={priority}
          onChange={(e) => setPriority(e.target.value)}
        >
          <option value="">Any priority</option>
          {priorities.map((p) => (
            <option key={p}>{p}</option>
          ))}
        </select>
        <select
          aria-label="Filter by member"
          value={person}
          onChange={(e) => setPerson(e.target.value)}
        >
          <option value="">Any member</option>
          {data.members.map((m) => (
            <option key={m.user_id} value={m.user_id}>
              {m.profiles.display_name}
            </option>
          ))}
        </select>
        <div className="flex gap-1">
          <Button
            variant="ghost"
            aria-label="Table view"
            aria-pressed={!grid}
            onClick={() => setView(false)}
          >
            <List />
          </Button>
          <Button
            variant="ghost"
            aria-label="Grid view"
            aria-pressed={grid}
            onClick={() => setView(true)}
          >
            <LayoutGrid />
          </Button>
        </div>
        {create && (
          <Button variant="primary" onClick={create}>
            <Plus />
            New project
          </Button>
        )}
      </div>
      {!rows.length ? (
        <section className="p-6 text-muted">
          {data.projects.length
            ? "No projects match these filters."
            : "No projects yet."}
        </section>
      ) : grid ? (
        <div className="project-grid">{rows}</div>
      ) : (
        <section className="overflow-auto">
          <table>
            <thead>
              <tr>
                <th>Project</th>
                <th>Status</th>
                <th>Health</th>
                <th>Priority</th>
                <th>Lead</th>
                <th>Deadline</th>
                <th>Progress</th>
                <th>Members</th>
              </tr>
            </thead>
            <tbody>{rows}</tbody>
          </table>
        </section>
      )}
    </>
  );
}
