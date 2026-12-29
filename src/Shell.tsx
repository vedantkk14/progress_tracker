import { useEffect, useState } from "react";
import {
  useLocation,
  useNavigate,
  NavLink,
  Routes,
  Route,
  Navigate,
} from "react-router";

import {
  LayoutDashboard,
  FolderKanban,
  SquareCheckBig,
  Activity as Pulse,
  Users,
  ChartNoAxesColumn,
  Search,
  Plus,
  Bell,
  ChevronDown,
  Sun,
  Moon,
  Layers,
} from "lucide-react";
import { Button, Menu, Item, Modal } from "./components/ui";
import { Dashboard } from "./features/dashboard";
import { Reports } from "./features/reports";
import { MemberPage } from "./features/team/profile";
import { Notifications } from "./features/notifications";
import { GlobalSearch } from "./features/search";
import { Settings } from "./features/settings";
import { ErrorBoundary } from "./components/State";
import { Activity } from "./features/activity";
import { LogForm, type LogTarget } from "./features/activity/LogForm";
import { Team, Avatar, EditProfile } from "./features/team";
import type { WorkLog } from "./features/activity/service";
import { setTimeZone, type Status } from "./features/tasks/model";
import type { Context } from "./features/workspace";
import type { Selection, Workspace } from "./features/workspace/data";
import { Directory } from "./features/projects/directory";
import { ProjectDetails } from "./features/projects/details";
import { ProjectEditor } from "./features/projects/forms";
import { projectService } from "./features/projects/service";
import { TaskPanel } from "./features/tasks/panel";
import { MyWork } from "./features/tasks/views";
const routes = [
  { label: "Dashboard", path: "/", icon: LayoutDashboard },
  { label: "Projects", path: "/projects", icon: FolderKanban },
  { label: "My Work", path: "/my-work", icon: SquareCheckBig },
  { label: "Activity", path: "/activity", icon: Pulse },
  { label: "Team", path: "/team", icon: Users },
  { label: "Reports", path: "/reports", icon: ChartNoAxesColumn },
];
export function Shell(
  props: Context & {
    data: Workspace;
    unread: number;
    refresh: () => Promise<void>;
  },
) {
  const { data, client, user, profile, unread, refresh } = props;
  const membership = props.selected;
  const { pathname } = useLocation();
  const manager = membership.role !== "member";
  const w = membership.workspace_id;
  // Set before any child formats a date.
  setTimeZone(membership.workspaces?.timezone);
  const [panel, setPanel] = useState<
    | Selection
    | { type: "Log"; target: LogTarget }
    | "Profile"
    | "Search"
    | "New task"
    | "New project"
    | "Notifications"
    | null
  >(null);
  const [dark, setDark] = useState(() => localStorage.theme === "dark");
  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    localStorage.theme = dark ? "dark" : "light";
  }, [dark]);
  useEffect(() => {
    function keyboard(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPanel("Search");
      }
    }
    window.addEventListener("keydown", keyboard);
    return () => window.removeEventListener("keydown", keyboard);
  }, []);
  const navigate = useNavigate();
  const [initial, setInitial] = useState<{
    project?: string;
    feature?: string;
    propose?: Status;
  }>({});
  const close = () => {
    setPanel(null);
    setInitial({});
  };
  const openTask = (id: string, propose?: Status) => {
    setInitial({ propose });
    setPanel({ type: "Task", id });
  };
  const open = (s: Selection) => {
    if (s.type === "Project") {
      close();
      navigate("/projects/" + s.id);
    } else openTask(s.id);
  };
  const newTask = (project?: string, feature?: string) => {
    setInitial({ project, feature });
    setPanel("New task");
  };
  const openLog = (target: LogTarget) => {
    setInitial({});
    setPanel({ type: "Log", target });
  };
  const hasProjects = data.projects.some((p) => p.status !== "Archived");
  const log =
    typeof panel === "object" && panel?.type === "Log" ? panel.target : null;
  const selected =
    typeof panel === "object" && panel?.type !== "Log" ? panel : null;
  const task =
    selected?.type === "Task"
      ? data.tasks.find((t) => t.id === selected.id)
      : null;
  const activity = {
    data,
    client,
    workspace: w,
    user: user.id,
    openTask,
    edit: (entry: WorkLog) => openLog({ entry }),
  };
  const pages = [
    <Dashboard
      {...{ data, client, open }}
      workspace={w}
      activity={<Activity {...activity} preview />}
    />,
    <Directory
      data={data}
      client={client}
      create={manager ? () => setPanel("New project") : undefined}
    />,
    <MyWork {...{ data, user: user.id, manager, openTask, newTask }} />,
    <Activity {...activity} />,
    <Team {...props} />,
    <Reports {...{ client, data, openTask }} workspace={w} />,
  ];
  return (
    <>
      <header>
        <div className="wrap flex items-center gap-6">
          <NavLink to="/" className="brand">
            <span>
              <Layers size={20} />
            </span>
            WorkSync
          </NavLink>
          <nav>
            {routes.map(({ label, path, icon: Icon }) => (
              <NavLink key={path} to={path}>
                <Icon />
                {label}
              </NavLink>
            ))}
          </nav>
          <div className="flex gap-2 items-center ml-auto">
            <Button
              variant="ghost"
              aria-label="Search"
              onClick={() => setPanel("Search")}
            >
              <Search />
              <kbd>Ctrl K</kbd>
            </Button>
            <Menu
              trigger={
                <Button variant="primary" aria-label="Quick Create">
                  <Plus />
                  <span className="create">Quick Create</span>
                </Button>
              }
            >
              <Item onSelect={() => openLog({})}>Log work</Item>
              <Item onSelect={() => openLog({ unplanned: true })}>
                Log unplanned work
              </Item>
              {manager && hasProjects && (
                <Item onSelect={() => newTask()}>New task</Item>
              )}
              {manager && (
                <Item onSelect={() => setPanel("New project")}>
                  New project
                </Item>
              )}
            </Menu>
            <Button
              variant="ghost"
              aria-label={
                "Notifications" + (unread ? ` (${unread} unread)` : "")
              }
              className="relative"
              onClick={() => setPanel("Notifications")}
            >
              <Bell />
              {unread > 0 && (
                <span className="unread">{unread > 99 ? "99+" : unread}</span>
              )}
            </Button>
            <Menu
              trigger={
                <Button variant="ghost" aria-label="Profile">
                  <Avatar client={client} profile={profile} />
                  <ChevronDown size={14} />
                </Button>
              }
            >
              <div className="p-3 font-medium max-w-64 break-words">
                {profile.display_name}
                <p className="text-muted text-xs">
                  {membership.workspaces?.name} · {membership.role}
                </p>
              </div>
              <Item onSelect={() => setPanel("Profile")}>Edit profile</Item>
              <Item onSelect={() => navigate("/settings")}>
                Workspace settings
              </Item>
              {props.choices
                .filter((m) => m.workspace_id !== w)
                .map((m) => (
                  <Item
                    key={m.workspace_id}
                    onSelect={() => props.switchTo(m.workspace_id)}
                  >
                    Switch to {m.workspaces?.name}
                  </Item>
                ))}
              <Item onSelect={props.logout}>Sign out</Item>
              <Item onSelect={() => setDark(!dark)}>
                {dark ? <Sun /> : <Moon />}
                {dark ? "Light" : "Dark"} mode
              </Item>
            </Menu>
          </div>
        </div>
      </header>
      <main className="wrap">
        <ErrorBoundary reset={pathname}>
          <Routes>
            {routes.map(({ path, label }, i) => (
              <Route
                key={path}
                path={path}
                element={
                  <>
                    <div className="flex items-center justify-between mb-5">
                      <h1>{label}</h1>
                      {i === 0 && (
                        <span className="text-muted">
                          {new Date().toLocaleDateString("en-US", {
                            timeZone: membership.workspaces?.timezone,
                            weekday: "long",
                            month: "long",
                            day: "numeric",
                            year: "numeric",
                          })}
                        </span>
                      )}
                    </div>
                    {pages[i]}
                  </>
                }
              />
            ))}
            <Route
              path="/settings"
              element={
                <>
                  <h1 className="mb-5">Workspace settings</h1>
                  <Settings {...props} />
                </>
              }
            />
            <Route
              path="/team/:memberId"
              element={
                <MemberPage
                  {...{ client, data, openTask }}
                  workspace={w}
                  weekend={membership.workspaces?.weekend ?? [0, 6]}
                />
              }
            />
            <Route
              path="/projects/:projectId/:tab?"
              element={
                <ProjectDetails
                  {...props}
                  openTask={openTask}
                  propose={openTask}
                  newTask={newTask}
                />
              }
            />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </ErrorBoundary>
      </main>
      {(task || panel === "New task") && (
        <TaskPanel
          key={task?.id ?? "new"}
          {...initial}
          {...{
            client,
            workspace: w,
            data,
            user: user.id,
            manager,
            refresh,
            close,
            open: openTask,
            logWork: (taskId: string) => openLog({ taskId }),
          }}
          task={task ?? undefined}
        />
      )}
      {log && (
        <LogForm
          {...{ client, data, refresh, close }}
          workspace={w}
          user={user.id}
          target={log}
        />
      )}
      {panel === "Profile" && <EditProfile {...props} close={close} />}
      {panel === "New project" && manager && (
        <ProjectEditor
          members={data.members}
          close={close}
          save={async (fields, people) => {
            const id = await projectService(client, w).saveProject(
              null,
              fields,
              people,
            );
            await refresh();
            navigate("/projects/" + id);
          }}
        />
      )}
      {panel &&
        panel !== "Profile" &&
        panel !== "New project" &&
        panel !== "New task" &&
        !task &&
        !log && (
          <Modal
            title={selected ? "Task unavailable" : String(panel)}
            close={close}
            sheet={!!selected || panel === "Notifications"}
          >
            {panel === "Notifications" && (
              <Notifications
                {...{ client, data, unread, refresh, openTask }}
                workspace={w}
                openSettings={() => {
                  close();
                  navigate("/settings");
                }}
              />
            )}
            {panel === "Search" && (
              <GlobalSearch
                {...{ client, data, close, openTask }}
                workspace={w}
                pages={[
                  ...routes,
                  { label: "Workspace settings", path: "/settings" },
                ]}
              />
            )}
            {selected && (
              <p className="text-muted">
                This task no longer exists, or you no longer have access to it.
              </p>
            )}
          </Modal>
        )}
    </>
  );
}
