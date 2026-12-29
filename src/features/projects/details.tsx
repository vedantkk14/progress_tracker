import { useState } from "react";
import { Link, NavLink, useParams, Navigate } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, Pencil, Archive, ArchiveRestore } from "lucide-react";
import { Button, Modal } from "../../components/ui";
import { Form } from "../../components/Form";
import { TrendChart } from "../dashboard";
import { Avatar } from "../team";
import type { Context } from "../workspace";
import type { Workspace } from "../workspace/data";
import { Board } from "../tasks/board";
import { when, type Status } from "../tasks/model";
import { QueryState } from "../../components/State";
import { HealthBadge, healthOf } from "./health";
import { TaskTable } from "../tasks/views";
import { Hierarchy } from "./hierarchy";
import { ProjectEditor } from "./forms";
import { ContributionReport, PointsProgress } from "../contributions";
import { ProjectStatus } from "./directory";
import { loadActivity, projectService } from "./service";

const tabs = [
  "Overview",
  "Board",
  "Tasks",
  "Modules",
  "Members",
  "Activity",
  "Analytics",
  "Settings",
];
type Props = Context & {
  data: Workspace;
  refresh: () => Promise<void>;
  openTask: (id: string) => void;
  newTask: (project?: string, feature?: string) => void;
  propose: (id: string, status: Status) => void;
};
export function ProjectDetails(props: Props) {
  const { projectId, tab = "overview" } = useParams();
  const project = props.data.projects.find((p) => p.id === projectId);
  if (!project)
    return (
      <section className="p-5">
        <h2>Project unavailable</h2>
        <Link className="text-accent" to="/projects">
          Back to projects
        </Link>
      </section>
    );
  if (!tabs.some((t) => t.toLowerCase() === tab))
    return <Navigate to={"/projects/" + project.id} replace />;
  return <Details key={project.id} {...props} id={project.id} tab={tab} />;
}

function Details({
  client,
  data,
  id,
  tab,
  selected,
  refresh,
  openTask,
  newTask,
  propose,
  user,
}: Props & { id: string; tab: string }) {
  const [panel, setPanel] = useState<"edit" | "archive" | null>(null);
  const close = () => setPanel(null);
  const project = data.projects.find((p) => p.id === id)!;
  const w = selected.workspace_id;
  const health = healthOf(data, id);
  const manager = selected.role !== "member";
  const archived = project.status === "Archived";
  const manage = manager && !archived;
  const service = projectService(client, w);
  const members = data.members.filter((m) =>
    project.project_members.some((a) => a.user_id === m.user_id),
  );
  const modules = data.modules.filter((m) => m.project_id === id);
  const features = data.features.filter((f) => f.project_id === id);
  const tasks = data.tasks.filter((t) => t.project_id === id);
  const done = tasks.filter((t) => t.done).length;
  const lead = members.find((m) => m.user_id === project.lead_id);
  const activity = useQuery({
    queryKey: ["workspace", w, "activity", id],
    queryFn: () => loadActivity(client, w, id),
    enabled: tab === "activity",
  });
  const edit = manage && (
    <Button onClick={() => setPanel("edit")}>
      <Pencil />
      Edit project
    </Button>
  );
  const info = [
    ["Client", project.client],
    ["Lead", lead?.profiles.display_name],
    ["Start date", project.start_date],
    ["Deadline", project.deadline],
    ["Priority", project.priority],
    ["Members", members.length],
  ];
  const summary = (
    <section className="p-5">
      <h2>Project information</h2>
      <p className="mt-3 mb-5 whitespace-pre-wrap text-muted">
        {project.description || "No description"}
      </p>
      <dl className="grid grid-cols-2 gap-5">
        {info.map(([label, value]) => (
          <div key={label}>
            <dt className="text-muted text-xs">{label}</dt>
            <dd className="mt-1 font-medium">{value || "—"}</dd>
          </div>
        ))}
      </dl>
      {project.github_url && (
        <a
          className="inline-block mt-5 text-accent break-all"
          href={project.github_url}
          target="_blank"
          rel="noreferrer"
        >
          {project.github_url}
        </a>
      )}
    </section>
  );
  const stats = (
    <section>
      <div className="heading">
        <h2>Progress</h2>
        <PointsProgress
          row={data.progress.find(
            (r) => r.level === "project" && r.project_id === id,
          )}
        />
      </div>
      <div className="row">
        Modules <span className="ml-auto">{modules.length}</span>
      </div>
      <div className="row">
        Features <span className="ml-auto">{features.length}</span>
      </div>
      <div className="row">
        Open tasks{" "}
        <span className="ml-auto">
          {tasks.filter((t) => !t.done && t.status !== "Cancelled").length}
        </span>
      </div>
      <div className="row">
        Completed tasks <span className="ml-auto">{done}</span>
      </div>
    </section>
  );
  return (
    <>
      <Link
        to="/projects"
        className="flex items-center gap-1 text-muted text-sm mb-3 hover:text-accent"
      >
        <ChevronLeft />
        Projects
      </Link>
      <div className="flex items-center gap-3 flex-wrap mb-4">
        <h1 className="break-words min-w-0">{project.name}</h1>
        <span className="text-muted break-all">{project.code}</span>
        <ProjectStatus project={project} />
        {health && <HealthBadge row={health} />}
        <div className="ml-auto">{edit}</div>
      </div>
      {!!health?.reasons.length && (
        <p className="-mt-2 mb-4 text-[13px] text-muted">
          {health.reasons.join(" · ")}
        </p>
      )}
      <nav className="project-tabs" aria-label="Project sections">
        {tabs.map((t) => (
          <NavLink
            key={t}
            end
            to={"/projects/" + id + "/" + t.toLowerCase()}
            className={() => (tab === t.toLowerCase() ? "active" : "")}
          >
            {t}
          </NavLink>
        ))}
      </nav>
      {tab === "overview" && (
        <div className="project-columns">
          {summary}
          {stats}
        </div>
      )}
      {tab === "tasks" && (
        <TaskTable
          {...{ data, tasks, openTask }}
          create={manage ? () => newTask(id) : undefined}
        />
      )}
      {tab === "board" && (
        <Board
          {...{
            tasks,
            project: id,
            data,
            client,
            workspace: w,
            user: user.id,
            manager,
            openTask,
            newTask,
            propose,
            refresh,
            archived,
          }}
        />
      )}
      {tab === "modules" && (
        <Hierarchy
          {...{
            client,
            project: id,
            modules,
            features,
            tasks,
            progress: data.progress,
            members,
            manage,
            service,
            refresh,
            openTask,
            newTask,
          }}
        />
      )}
      {tab === "members" && (
        <section>
          <div className="heading">
            <h2>Project members · {members.length}</h2>
            {manage && (
              <Button onClick={() => setPanel("edit")}>Manage members</Button>
            )}
          </div>
          {!members.length && (
            <p className="px-5 pb-5 text-muted">No members assigned.</p>
          )}
          {members.map((m) => (
            <div className="row" key={m.user_id}>
              <Avatar client={client} profile={m.profiles} />
              {m.profiles.display_name}
              <span className="ml-auto text-muted">
                {m.user_id === project.lead_id ? "Lead" : "Member"}
                {!m.active && " · Inactive"}
              </span>
            </div>
          ))}
        </section>
      )}
      {tab === "activity" && (
        <section>
          <div className="heading">
            <h2>Project activity</h2>
          </div>
          <QueryState
            query={activity}
            className="px-5 pb-5"
            empty="No activity yet."
          />
          {activity.data?.map((event) => (
            <div key={event.id} className="row flex-wrap">
              <strong>{event.action}</strong> {event.subject}
              <span className="ml-auto text-xs text-muted">
                {
                  data.members.find((m) => m.user_id === event.actor_id)
                    ?.profiles.display_name
                }{" "}
                · {when(event.created_at)}
              </span>
            </div>
          ))}
        </section>
      )}
      {tab === "analytics" && (
        <>
          {stats}
          <ContributionReport
            {...{ client, data }}
            workspace={w}
            project={id}
          />
          <div className="mt-5">
            <TrendChart {...{ client, data }} workspace={w} project={id} />
          </div>
        </>
      )}
      {tab === "settings" && (
        <>
          <section className="p-5">
            <h2 className="mb-3">Project settings</h2>
            <p className="text-muted mb-4">
              {archived
                ? "This project is archived. Restore it to resume editing."
                : manager
                  ? "Edit project information, priority and membership, or archive the project."
                  : "Only workspace managers can change project settings."}
            </p>
            {manager && (
              <Button onClick={() => setPanel("archive")}>
                {archived ? <ArchiveRestore /> : <Archive />}
                {archived ? "Restore project" : "Archive project"}
              </Button>
            )}
          </section>
          {summary}
        </>
      )}
      {panel === "edit" && manage && (
        <ProjectEditor
          project={project}
          members={data.members}
          close={close}
          save={async (fields, people) => {
            await service.saveProject(id, fields, people);
            await refresh();
          }}
        />
      )}
      {panel === "archive" && manager && (
        <Modal
          title={archived ? "Restore project" : "Archive project"}
          close={close}
        >
          <p className="mb-4">
            {archived
              ? "Restore the previous project status?"
              : "Archive this project and make its modules, features and tasks read-only?"}
          </p>
          <Form
            label={archived ? "Restore" : "Archive"}
            submit={async () => {
              await service.archive(project);
              await refresh();
              close();
            }}
          />
        </Modal>
      )}
    </>
  );
}
