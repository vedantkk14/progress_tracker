import { chromium } from "playwright";
import { createServer } from "vite";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const server = await createServer({
  server: { host: "127.0.0.1", port: 5180, strictPort: true },
  define: {
    "import.meta.env.VITE_SUPABASE_URL": JSON.stringify(
      "https://test.supabase.co",
    ),
    "import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY": JSON.stringify(
      "sb_publishable_test",
    ),
  },
});
await server.listen();
const { suggestShares, currentShares } = await server.ssrLoadModule(
  "/src/features/contributions/service.ts",
);
const handover = (previous_assignee, previous_progress) => ({
  previous_assignee,
  previous_progress,
});
assert.deepEqual(suggestShares(5, "a", []), [{ user_id: "a", points: 5 }]);
assert.deepEqual(
  suggestShares(13, "a", [handover("a", 33), handover("b", 60)]),
  [
    { user_id: "a", points: 9.49 },
    { user_id: "b", points: 3.51 },
  ],
);
// Lowered progress never produces a negative share.
assert.deepEqual(
  suggestShares(2, "c", [handover("a", 100), handover("b", 20)]),
  [{ user_id: "a", points: 2 }],
);
assert.deepEqual(
  currentShares(
    [
      { review_id: "r", user_id: "a", points: 3.33 },
      { review_id: "r", user_id: "b", points: 1.67 },
      { review_id: "r", user_id: "b", points: -1.67 },
      { review_id: "old", user_id: "a", points: 5 },
    ],
    "r",
  ),
  [{ user_id: "a", points: 3.33 }],
);
const { toCsv, addDays } = await server.ssrLoadModule(
  "/src/features/reports/service.ts",
);
assert.equal(
  toCsv(
    ["Task", "Points"],
    [
      ['=SUM(A1), "x"', -5],
      ["Naïve\nline", null],
    ],
  ),
  'Task,Points\r\n"\'=SUM(A1), ""x""",-5\r\n"Naïve\nline",',
);
assert.equal(addDays("2028-02-28", 2), "2028-03-01");
const browser = await chromium.launch({ channel: "chrome" });
const page = await browser.newPage();
try {
  page.on("console", (m) => {
    if (m.type() === "error") console.log(m.text());
  });
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const user = {
    id: "00000000-0000-0000-0000-000000000001",
    email: "owner@example.org",
    aud: "authenticated",
    role: "authenticated",
  };
  const session = {
    user,
    access_token: "test-access",
    refresh_token: "test-refresh",
    expires_in: 3600,
    token_type: "bearer",
  };
  const profile = { id: user.id, display_name: "Owner", avatar_path: null };
  const member = {
    user_id: "00000000-0000-0000-0000-000000000002",
    role: "member",
    active: true,
    profiles: { display_name: "Jamie", avatar_path: null },
  };
  const token = "a".repeat(64);
  let workspace = null;
  const projects = [];
  const modules = [];
  const features = [];
  const tasks = [];
  const checklist = [];
  const comments = [];
  const attachments = [];
  const history = [];
  const reviews = [];
  const awards = [];
  const reassignments = [];
  const logs = [];
  const logHistory = [];
  const activity = [];
  const logRequests = [];
  const holidays = [];
  const leave = [];
  const reportRequests = [];
  const notices = [];
  const day = new Date().toLocaleDateString("en-CA", {
    timeZone: "Asia/Kolkata",
  });
  const contributions = () =>
    awards.map(({ user_id, points }) => ({
      user_id,
      accepted: points,
      planned: points,
      unplanned: 0,
      share: points * 20,
      remaining: 3,
      completed: 1,
      on_time: 1,
      with_deadline: 1,
      taken_over: 1,
      transferred: 0,
      minutes: 90,
    }));
  let invited = false;
  let reset = false;
  let upload = false;
  await page.route("https://test.supabase.co/**", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname;
    const body = () => req.postDataJSON();
    let json = {};
    if (path.endsWith("/token")) json = session;
    else if (path.endsWith("/recover")) reset = true;
    else if (path.endsWith("/user")) json = user;
    else if (path.endsWith("/profiles")) {
      if (req.method() === "PATCH") Object.assign(profile, body());
      json = profile;
    } else if (path.endsWith("/workspace_members")) {
      json = url.searchParams.has("user_id")
        ? workspace
          ? [workspace]
          : []
        : [
            {
              user_id: user.id,
              role: workspace?.role ?? "owner",
              active: true,
              profiles: profile,
            },
            member,
          ];
    } else if (path.endsWith("/create_workspace")) {
      workspace = {
        workspace_id: "workspace",
        role: "owner",
        active: true,
        workspaces: {
          name: body().workspace_name,
          timezone: "Asia/Kolkata",
          weekend: [0, 6],
        },
      };
      json = workspace.workspace_id;
    } else if (path.endsWith("/save_project")) {
      const { details, people } = body();
      const project = {
        id: "project",
        ...details,
        project_members: [
          ...new Set([...people, details.lead_id].filter(Boolean)),
        ].map((user_id) => ({ user_id })),
      };
      projects[0] = project;
      json = project.id;
    } else if (path.endsWith("/projects")) {
      if (req.method() === "PATCH") {
        projects[0].previous_status = projects[0].status;
        projects[0].status = body().status;
        json = projects[0];
      } else json = projects;
    } else if (path.endsWith("/modules")) {
      if (req.method() === "POST") modules.push({ id: "module", ...body() });
      if (req.method() === "PATCH") Object.assign(modules[0], body());
      json = req.method() === "GET" ? modules : modules[0];
    } else if (path.endsWith("/save_feature")) {
      const { details, people, project } = body();
      features[0] = {
        id: "feature",
        project_id: project,
        ...details,
        feature_members: people.map((user_id) => ({ user_id })),
      };
      json = features[0].id;
    } else if (path.endsWith("/features")) {
      json = features;
    } else if (path.endsWith("/save_task")) {
      const { details, task, contributors, dependencies } = body();
      const saved = {
        id: task ?? "task",
        task_code: "ERP-001",
        created_at: new Date().toISOString(),
        done: false,
        original_deadline: details.deadline,
        points: 5,
        revision: 1,
        task_checklist: checklist,
        ...tasks[0],
        ...details,
        task_contributors: contributors.map((user_id) => ({ user_id })),
        task_dependencies: dependencies.map((depends_on) => ({ depends_on })),
      };
      tasks[0] = saved;
      json = saved.id;
    } else if (path.endsWith("/move_task")) {
      const before_data = { ...tasks[0] };
      tasks[0].status = body().next_status;
      tasks[0].revision++;
      history.push({
        id: history.length,
        action: "Status changed",
        actor_id: user.id,
        created_at: new Date().toISOString(),
        before_data,
        after_data: { ...tasks[0] },
      });
    } else if (path.endsWith("/reassign_task")) {
      const { person, note, work_done, work_left } = body();
      reassignments.push({
        id: reassignments.length + 1,
        previous_assignee: tasks[0].assignee_id,
        new_assignee: person,
        actor_id: user.id,
        reason: note,
        previous_progress: tasks[0].progress,
        completed_work: work_done,
        remaining_work: work_left,
        original_deadline: tasks[0].original_deadline,
        created_at: new Date().toISOString(),
      });
      tasks[0].assignee_id = person;
      tasks[0].revision++;
    } else if (path.endsWith("/request_changes")) {
      reviews.push({
        id: "changes",
        reviewer_id: user.id,
        decision: "Changes requested",
        comment: body().note,
        points: null,
        revoked_at: null,
        created_at: new Date().toISOString(),
      });
      tasks[0].status = "In Progress";
      tasks[0].revision++;
    } else if (path.endsWith("/approve_task")) {
      reviews.push({
        id: "approval",
        reviewer_id: user.id,
        decision: "Approved",
        comment: body().note,
        points: tasks[0].points,
        revoked_at: null,
        created_at: new Date().toISOString(),
      });
      for (const share of body().shares)
        awards.push({
          id: awards.length + 1,
          review_id: "approval",
          ...share,
          kind: "Award",
          reason: "",
          actor_id: user.id,
          created_at: new Date().toISOString(),
        });
      Object.assign(tasks[0], { status: "Completed", done: true });
      tasks[0].revision++;
    } else if (path.endsWith("/reopen_task")) {
      reviews.at(-1).revoked_at = new Date().toISOString();
      Object.assign(tasks[0], { status: "In Progress", done: false });
      tasks[0].revision++;
    } else if (path.endsWith("/task_reviews")) json = reviews;
    else if (path.endsWith("/point_awards")) json = awards;
    else if (path.endsWith("/task_reassignments")) json = reassignments;
    else if (path.endsWith("/workspace_pulse"))
      json = {
        version: JSON.stringify([projects, modules, features, tasks, member]),
        unread: notices.filter((n) => !n.read_at).length,
      };
    else if (path.endsWith("/project_health"))
      json = projects.map((p) => ({
        project_id: p.id,
        health: "At Risk",
        reasons: ["1 task is overdue"],
      }));
    else if (path.endsWith("/read_notifications")) {
      for (const n of notices)
        if (body().entry === null || body().entry === n.id)
          n.read_at = new Date().toISOString();
    } else if (path.endsWith("/notifications")) json = notices;
    else if (path.endsWith("/progress_totals")) {
      const accepted = tasks[0]?.done ? 5 : 0;
      json = tasks.length
        ? ["project", "module", "feature"].map((level) => ({
            level,
            project_id: "project",
            module_id: level === "project" ? null : "module",
            feature_id: level === "feature" ? "feature" : null,
            planned: 10,
            accepted,
            percent: accepted * 10,
          }))
        : [];
    } else if (path.endsWith("/contribution_report")) {
      json = contributions();
    } else if (path.endsWith("/dashboard_report")) {
      json = {
        today: day,
        metrics: {
          projects: 1,
          completed: 12,
          pending: 7,
          overdue: 3,
          blocked: 2,
          reviews: 4,
        },
        team: [
          {
            user_id: user.id,
            items: 2,
            logs: 2,
            tasks: 1,
            minutes: 45,
            on_leave: false,
            latest: tasks.length
              ? { task_id: "task", kind: "Work log", detail: "", at: day }
              : null,
          },
          {
            user_id: member.user_id,
            items: 0,
            logs: 0,
            tasks: 0,
            minutes: 0,
            on_leave: true,
            latest: null,
          },
        ],
        week: [-6, -5, -4, -3, -2, -1, 0].map((n) => ({
          day: addDays(day, n),
          logs: 1,
          reviews: 0,
          updates: 2,
        })),
      };
    } else if (path.endsWith("/progress_history")) {
      json = [-14, -7, 0].map((n) => ({
        day: addDays(body().to_day, n),
        project_id: "project",
        planned: 10,
        accepted: 5,
      }));
    } else if (path.endsWith("/member_profile")) {
      json = {
        today: day,
        streaks: { current_streak: 4, longest_streak: 9, working_days: 31 },
        contribution:
          contributions().find((c) => c.user_id === body().person) ?? null,
        tasks: { assigned: 6, completed: 5, bugs: 2 },
        features: 3,
        days: { [day]: 1, [addDays(day, -7)]: 5 },
        leave: [],
      };
    } else if (path.endsWith("/workspace_report")) {
      reportRequests.push(body());
      json = {
        today: day,
        members: contributions(),
        projects: [
          {
            id: "project",
            name: "Ambitions ERP",
            status: "Active",
            deadline: null,
            planned: 10,
            accepted: 5,
            percent: 50,
            open_tasks: 1,
            overdue: 1,
            remaining: 5,
          },
        ],
        summary: [
          {
            period: body().from_day,
            items: 3,
            logs: 2,
            minutes: 45,
            people: 1,
            completed: 1,
            points: 5,
          },
        ],
        deadlines: [
          {
            id: "task",
            task_code: "ERP-001",
            name: "Registration API",
            project_id: "project",
            assignee_id: user.id,
            status: "In Progress",
            original_deadline: "2025-01-01",
            deadline: "2025-01-03",
            finished: null,
            result: "Overdue",
          },
        ],
        reassignments: [
          {
            id: 1,
            task_id: "task",
            task_code: "ERP-001",
            name: "Registration API",
            project_id: "project",
            previous_assignee: user.id,
            new_assignee: member.user_id,
            reason: "=On leave, back Monday",
            previous_progress: 40,
            day,
          },
        ],
        unplanned: [
          {
            id: "unplanned",
            task_code: "ERP-002",
            name: "Deployment",
            project_id: "project",
            author_id: user.id,
            category: "Deployment",
            day,
            minutes: 30,
            status: "In Review",
            accepted: 0,
          },
        ],
      };
    } else if (path.endsWith("/member_activity")) {
      const only = url.searchParams.get("day")?.slice(3);
      json = [
        [day, "Built the form"],
        [addDays(day, -7), "Older work"],
      ]
        .filter(([d]) => !only || d === only)
        .map(([d, detail]) => ({
          kind: "Work log",
          ref: d,
          task_id: "task",
          detail,
          minutes: 90,
          day: d,
          created_at: d + "T06:00:00Z",
        }));
    } else if (path.endsWith("/holidays")) {
      if (req.method() === "POST") holidays.push(body());
      if (req.method() === "DELETE") holidays.length = 0;
      json = holidays;
    } else if (path.endsWith("/leave_requests")) {
      if (req.method() === "POST")
        leave.push({
          id: "leave-" + (leave.length + 1),
          user_id: user.id,
          status: "Pending",
          ...body(),
        });
      json = leave;
    } else if (path.endsWith("/decide_leave")) {
      leave.find((l) => l.id === body().leave).status = body().approve
        ? "Approved"
        : "Declined";
    } else if (path.endsWith("/workspaces") && req.method() === "PATCH") {
      Object.assign(workspace.workspaces, body());
      json = { id: "workspace" };
    } else if (path.endsWith("/log_work")) {
      const sent = body();
      const { reviewer_id, ...fields } = sent.details;
      logRequests.push(sent);
      const now = new Date().toISOString();
      let log = logs.find((l) => l.id === sent.entry);
      const before_data = log ? { ...log } : null;
      if (log) {
        assert.equal(sent.expected_version, log.version);
        Object.assign(log, fields, {
          version: log.version + 1,
          updated_at: now,
        });
      } else {
        let task = tasks.find((t) => t.id === sent.task);
        if (fields.category) {
          assert.equal(sent.task, null);
          task = {
            ...tasks[0],
            id: "unplanned",
            task_code: "ERP-002",
            name: fields.category + " – " + fields.completed_work,
            status: "In Review",
            assignee_id: user.id,
            reviewer_id,
            module_id: null,
            feature_id: null,
            progress: 0,
            revision: 1,
            created_at: now,
            task_contributors: [],
            task_dependencies: [],
            task_checklist: [],
          };
          tasks.push(task);
        } else assert.equal(sent.expected_revision, task.revision);
        log = {
          id: "log-" + (logs.length + 1),
          project_id: sent.project,
          task_id: task.id,
          author_id: user.id,
          previous_progress: task.progress,
          version: 1,
          created_at: now,
          updated_at: now,
          ...fields,
        };
        logs.push(log);
      }
      const task = tasks.find((t) => t.id === log.task_id);
      if (task.progress !== log.updated_progress) {
        task.progress = log.updated_progress;
        if (!log.category) task.revision++;
      }
      logHistory.unshift({ log_id: log.id, after_data: { ...log } });
      activity.unshift({
        id: "log-" + log.id + "-" + log.version,
        project_id: log.project_id,
        task_id: log.task_id,
        actor_id: user.id,
        created_at: now,
        action:
          log.version > 1
            ? "Work log edited"
            : log.category
              ? "Unplanned work submitted"
              : "Work logged",
        types: ["Work logs"],
        before_data,
        after_data: { ...log },
        log_id: log.id,
      });
      json = log.id;
    } else if (path.endsWith("/work_logs")) {
      const task = url.searchParams.get("task_id");
      json = logs.filter((l) => !task || task === "eq." + l.task_id);
    } else if (path.endsWith("/work_log_history")) {
      json = logHistory.filter(
        (h) => url.searchParams.get("log_id") === "eq." + h.log_id,
      );
    } else if (path.endsWith("/team_activity")) {
      json = activity.slice(0, Number(url.searchParams.get("limit")));
    } else if (path.endsWith("/task_checklist")) {
      if (req.method() === "POST")
        checklist.push({ id: "item", checked: false, ...body() });
      if (req.method() === "PATCH") Object.assign(checklist[0], body());
      json = req.method() === "PATCH" ? checklist[0] : checklist;
    } else if (path.endsWith("/task_comments")) {
      if (req.method() === "POST")
        comments.push({
          id: "comment",
          created_at: new Date().toISOString(),
          author_id: user.id,
          ...body(),
        });
      json = comments;
    } else if (path.endsWith("/register_attachment")) {
      attachments.push({
        id: "file",
        filename: body().file_name,
        path: body().object_path,
        uploader_id: user.id,
      });
      json = "file";
    } else if (path.endsWith("/task_attachments")) json = attachments;
    else if (path.endsWith("/task_history")) json = history;
    else if (path.endsWith("/tasks")) {
      json = tasks;
    } else if (path.endsWith("/manage_member")) member.active = body().enabled;
    else if (path.endsWith("/create_invitation")) json = token;
    else if (path.endsWith("/accept_invitation")) {
      assert.equal(body().secret, token);
      invited = true;
      json = workspace.workspace_id;
    } else if (path.includes("/storage/v1/object/sign/"))
      json = { signedURL: "/object/sign/avatars/photo?token=test" };
    else if (path.includes("/storage/v1/object/avatars/")) upload = true;
    else if (path.includes("/rest/v1/")) json = [];
    await route.fulfill({
      json,
      headers: { "access-control-allow-origin": "*" },
    });
  });
  const base = "http://127.0.0.1:5180";
  const click = (label) =>
    page.getByText(label, { exact: true }).first().click();
  const heading = (label) =>
    page.getByRole("heading", { name: label, exact: true }).waitFor();
  const login = async () => {
    await page.getByLabel("Email").fill(user.email);
    await page.getByLabel("Password").fill("testpassword");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
  };
  await page.goto(base + "/team");
  await heading("Sign in");
  await click("Forgot password?");
  await page.getByLabel("Email").fill(user.email);
  await click("Send reset link");
  await page.getByRole("status").waitFor();
  assert.ok(reset);
  await click("Back to sign in");
  await login();
  await heading("Create a workspace");
  await page.getByLabel("Workspace name").fill("Studio");
  await click("Create workspace");
  await heading("Dashboard");
  await page.reload();
  await heading("Dashboard");
  await page.getByLabel("Quick Create").click();
  await click("New project");
  await page.getByLabel("Project name").fill("Ambitions ERP");
  await page.getByLabel("Code").fill("ERP");
  await page.getByLabel("Project lead").selectOption(user.id);
  await page.getByRole("checkbox", { name: "Jamie" }).check();
  await page.getByLabel("Status").selectOption("Active");
  await click("Create");
  await heading("Ambitions ERP");
  await click("Modules");
  await click("New module");
  await page.getByLabel("Module name").fill("HRMS");
  await click("Create module");
  await click("Feature");
  await page.getByLabel("Feature name").fill("Employee Management");
  await page.getByLabel("Acceptance criteria").fill("Valid registration");
  await page.getByRole("checkbox", { name: "Jamie" }).check();
  await click("Create feature");
  await page.getByText("Valid registration").waitFor();
  assert.equal(features[0].feature_members[0].user_id, member.user_id);
  await page.getByLabel("Edit Employee Management").click();
  await page.getByLabel("Priority").selectOption("High");
  await click("Save feature");
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  assert.equal(features[0].priority, "High");
  await click("Members");
  await page.getByText("Jamie").waitFor();
  await click("Edit project");
  await page.getByLabel("Client").fill("Client A");
  await click("Save project");
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  assert.equal(projects[0].client, "Client A");
  await click("Settings");
  await click("Archive project");
  await click("Archive");
  await page.getByText("Restore project", { exact: true }).waitFor();
  await page.locator("header").getByText("Projects").click();
  await page.getByLabel("Filter by status").selectOption("Archived");
  await page.getByLabel("Filter by priority").selectOption("Medium");
  await page.getByLabel("Filter by member").selectOption(member.user_id);
  await page.getByLabel("Search projects").fill("ERP");
  await page.getByLabel("Table view").click();
  await page.getByRole("table").getByText("Ambitions ERP").waitFor();
  await page.getByLabel("Grid view").click();
  await click("Ambitions ERP");
  await click("Settings");
  await click("Restore project");
  await click("Restore");
  await page.getByText("Archive project", { exact: true }).waitFor();
  assert.equal(projects[0].status, "Active");
  await page.getByLabel("Quick Create").click();
  await click("New task");
  await page.getByLabel("Task title").fill("Registration API");
  await page
    .getByRole("combobox", { name: "Module", exact: true })
    .selectOption("module");
  await page
    .getByRole("combobox", { name: "Feature", exact: true })
    .selectOption("feature");
  await page.getByLabel("Reviewer").selectOption(member.user_id);
  await page.getByLabel("Current deadline").fill("2025-01-01");
  await page.getByLabel("Complexity").selectOption("Hard");
  await click("Create");
  await heading("ERP-001");
  assert.equal(tasks[0].complexity, "Hard");
  assert.equal(tasks[0].feature_id, "feature");
  await click("Checklist");
  await page.getByLabel("Checklist item").fill("Tests");
  await click("Add item");
  await page.getByRole("checkbox", { name: "Tests" }).click();
  await page.getByText("1 of 1 complete").waitFor();
  await click("Comments");
  await page
    .getByRole("textbox", { name: "Comment", exact: true })
    .fill("Ready for QA");
  await click("Post comment");
  await page.getByText("Ready for QA").waitFor();
  await click("Files");
  await page.locator("input[type=file]").setInputFiles({
    name: "test.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("test"),
  });
  await click("Upload file");
  await page.getByText("test.txt").waitFor();
  await page.keyboard.press("Escape");
  await click("Board");
  await page.getByText("Registration API").waitFor();
  const from = await page.getByLabel("Move ERP-001").boundingBox();
  const to = await page.locator(".task-column").nth(2).boundingBox();
  await page.mouse.move(from.x + 10, from.y + 10);
  await page.mouse.down();
  await page.mouse.move(to.x + 80, to.y + 120, { steps: 20 });
  await page.mouse.up();
  await page
    .locator(".task-column")
    .nth(2)
    .getByText("Registration API")
    .waitFor();
  assert.equal(tasks[0].status, "In Progress");
  await page.setViewportSize({ width: 375, height: 812 });
  for (const tab of ["Tasks", "Activity", "Analytics", "Overview", "Modules"]) {
    await page
      .getByRole("navigation", { name: "Project sections" })
      .getByText(tab)
      .click();
    assert.equal(await page.evaluate(() => document.body.scrollWidth), 375);
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  await click("My Work");
  await page.getByRole("button", { name: /Overdue/ }).click();
  await page.getByLabel("Search tasks").fill("ERP-001");
  await page.getByLabel("Filter by status").selectOption("In Progress");
  await page.getByRole("button", { name: "Priority", exact: true }).click();
  await page.getByRole("button", { name: /Registration API/ }).click();
  await click("Submit for review");
  await page.getByText(/Awaiting review/).waitFor();
  await click("History");
  await page.getByText("Status changed").first().waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: /Pending reviews/ }).click();
  await page.getByText("Registration API").waitFor();
  assert.equal(tasks[0].status, "In Review");
  assert.equal(tasks[0].done, false);
  // The assignee is a manager here, but cannot approve their own work.
  await page.getByRole("button", { name: /Registration API/ }).click();
  await page.getByText(/another member must approve it/).waitFor();
  assert.equal(
    await page.getByRole("button", { name: "Approve", exact: true }).count(),
    0,
  );
  await click("Request changes");
  await page.getByLabel("Changes needed").fill("Add validation");
  Object.assign(tasks[0], { progress: 40, reviewer_id: null });
  await click("Send back");
  await page
    .locator(".sheet .task-status", { hasText: "In Progress" })
    .waitFor();
  await click("Reassign");
  await page.getByLabel("New assignee").selectOption(member.user_id);
  await page.getByLabel("Reason").fill("On leave");
  await page.getByLabel(/Completed work/).fill("Schema");
  await page.getByLabel("Remaining work").fill("Endpoints");
  await click("Reassign task");
  await click("Contributions");
  await page.getByText("Owner → Jamie").first().waitFor();
  await page.getByText("On leave").waitFor();
  assert.equal(reassignments[0].remaining_work, "Endpoints");
  await page.keyboard.press("Escape");
  // Hand the first stage to someone else so the owner can review the result.
  const former = "00000000-0000-0000-0000-000000000009";
  reassignments[0].previous_assignee = former;
  Object.assign(tasks[0], { status: "In Review", progress: 100 });
  await page.goto(base + "/projects/project/tasks");
  await page.getByRole("button", { name: /Registration API/ }).click();
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  const own = page.getByLabel("Jamie", { exact: true });
  assert.equal(await own.inputValue(), "3");
  assert.equal(await page.getByLabel("Former member").inputValue(), "2");
  await own.fill("2.5");
  await page.getByText("4.5 of 5 points distributed").waitFor();
  await click("Approve and award points");
  await page.getByRole("alert").waitFor();
  assert.equal(awards.length, 0);
  await page.getByLabel("Former member").fill("2.5");
  if (process.env.SHOTS)
    await page.screenshot({ path: process.env.SHOTS + "/approve.png" });
  await click("Approve and award points");
  await page.locator(".sheet .task-status", { hasText: "Completed" }).waitFor();
  assert.deepEqual(
    awards.map((a) => a.points),
    [2.5, 2.5],
  );
  await click("Contributions");
  await page.getByText("Approved · 5 pts").waitFor();
  if (process.env.SHOTS)
    await page.screenshot({ path: process.env.SHOTS + "/record.png" });
  await page.keyboard.press("Escape");
  await page.goto(base + "/projects/project/analytics");
  await page.getByText("50% · 5/10 pts").waitFor();
  await page.getByRole("cell", { name: "2.5 pts" }).first().waitFor();
  if (process.env.SHOTS)
    await page.screenshot({ path: process.env.SHOTS + "/analytics.png" });
  await page.setViewportSize({ width: 375, height: 812 });
  for (const path of [
    "/projects/project/analytics",
    "/reports",
    "/projects/project/modules",
  ]) {
    await page.goto(base + path);
    await page.getByRole("navigation").first().waitFor();
    assert.equal(await page.evaluate(() => document.body.scrollWidth), 375);
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(base + "/projects/project/tasks");
  await page.getByRole("button", { name: /Registration API/ }).click();
  await click("Reopen");
  await page.getByLabel("Reason for reopening").fill("Regression");
  await click("Reopen task");
  await page
    .locator(".sheet .task-status", { hasText: "In Progress" })
    .waitFor();
  assert.ok(reviews.at(-1).revoked_at);
  await page.keyboard.press("Escape");

  // Work logs are open to ordinary members, without the manager actions.
  workspace.role = "member";
  Object.assign(tasks[0], { assignee_id: user.id, progress: 40 });
  await page.goto(base + "/projects/project/tasks");
  await page.getByRole("button", { name: /Registration API/ }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Log work", exact: true })
    .click();
  await heading("Quick Log Work");
  assert.equal(await page.getByLabel("Related task").inputValue(), "task");
  await page.getByLabel("Work completed today").fill("Added validation");
  await page.getByLabel("Updated progress (%)").fill("60");
  await page.getByLabel("Blockers").fill("Staging access");
  await page.getByRole("button", { name: "Add time and evidence" }).click();
  await page.getByLabel("Time spent (minutes)").fill("45");
  if (process.env.SHOTS)
    await page.screenshot({ path: process.env.SHOTS + "/log.png" });
  await page.getByRole("button", { name: "Log work", exact: true }).click();
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  assert.equal(logRequests.length, 1);
  assert.equal(logRequests[0].task, "task");
  assert.equal(logRequests[0].details.category, null);
  assert.equal(logRequests[0].details.minutes, 45);
  assert.equal(tasks[0].progress, 60);

  await page.getByLabel("Quick Create").click();
  await page.getByRole("menuitem", { name: "Log work", exact: true }).waitFor();
  assert.equal(await page.getByRole("menuitem", { name: /^New/ }).count(), 0);
  await click("Log unplanned work");
  await heading("Log Unplanned Work");
  await page.getByLabel("Work type").selectOption("Deployment");
  await page.getByLabel("Reviewer").selectOption(member.user_id);
  await page.getByLabel("Work completed today").fill("Released hotfix");
  if (process.env.SHOTS)
    await page.screenshot({ path: process.env.SHOTS + "/unplanned.png" });
  await click("Submit for review");
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  assert.equal(logRequests[1].task, null);
  assert.equal(logRequests[1].project, "project");
  assert.equal(logRequests[1].details.category, "Deployment");
  assert.equal(logRequests[1].details.reviewer_id, member.user_id);
  assert.equal(tasks[1].status, "In Review");

  await page.goto(base + "/");
  await page.getByText("Unplanned work submitted").waitFor();
  await page.getByText("Work logged", { exact: true }).waitFor();
  notices.push(
    {
      id: 2,
      actor_id: null,
      task_id: "task",
      kind: "Overdue",
      detail: "Due 1 Jan 2025",
      read_at: null,
      created_at: new Date().toISOString(),
    },
    {
      id: 1,
      actor_id: member.user_id,
      task_id: null,
      kind: "Leave approved",
      detail: "",
      read_at: null,
      created_at: new Date().toISOString(),
    },
  );
  await page.reload();
  await page.getByLabel("Notifications (2 unread)").click();
  await page.getByText("2 unread", { exact: true }).waitFor();
  await page.getByRole("button", { name: /Overdue/ }).click();
  await heading("ERP-001");
  await page.keyboard.press("Escape");
  await page.getByLabel("Notifications (1 unread)").click();
  await click("Mark all as read");
  await page.getByText("You’re up to date").waitFor();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+k");
  const search = page.getByRole("combobox", { name: "Search the workspace" });
  await search.fill("activity");
  await page
    .getByRole("option", { name: /Activity/ })
    .first()
    .waitFor();
  await page.keyboard.press("Enter");
  await heading("Activity");
  await page.getByText("Released hotfix", { exact: true }).waitFor();
  await page.getByText("40% → 60% · 45 min").waitFor();
  await click("Daily summaries");
  await page
    .locator(".activity-entry .border-l", { hasText: "Added validation" })
    .getByRole("button", { name: "Edit" })
    .click();
  await heading("Edit work log");
  await page
    .getByLabel("Work completed today")
    .fill("Added validation and tests");
  await page.getByLabel("Updated progress (%)").fill("70");
  await click("Save changes");
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  await page.getByText("Added validation and tests").waitFor();
  assert.equal(logRequests[2].entry, "log-1");
  assert.equal(tasks[0].progress, 70);
  if (process.env.SHOTS)
    await page.screenshot({ path: process.env.SHOTS + "/summaries.png" });
  await page.getByRole("button", { name: "History" }).click();
  await page
    .getByRole("dialog")
    .getByText(/^Created/)
    .waitFor();
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 375, height: 812 });
  assert.equal(await page.evaluate(() => document.body.scrollWidth), 375);
  await page.setViewportSize({ width: 1280, height: 720 });
  workspace.role = "owner";
  await page.goto(base + "/");
  await heading("Dashboard");

  // Dashboard figures come from the server, not from the loaded task list.
  for (const [label, value] of [
    ["Active projects", "1"],
    ["Completed", "12"],
    ["Pending", "7"],
    ["Overdue", "3"],
    ["Blocked", "2"],
    ["Pending reviews", "4"],
  ])
    await page
      .locator(".metrics section", { hasText: label + value })
      .first()
      .waitFor();
  await page.getByText("On leave", { exact: true }).waitFor();
  for (const title of [
    "Project progress trend",
    "Weekly activity",
    "Contribution distribution",
    "Remaining workload",
    "Project progress",
    "Upcoming deadlines",
    "Recent activity",
  ])
    await heading(title);
  assert.ok((await page.locator(".recharts-surface").count()) >= 4);

  await page.goto(base + "/team");
  await page.getByRole("link", { name: /Jamie/ }).click();
  await heading("Jamie");
  for (const [label, value] of [
    ["Current streak", "4 days"],
    ["Longest streak", "9 days"],
    ["Active working days", "31"],
    ["Bugs resolved", "2"],
    ["Features contributed to", "3"],
    ["Contribution points", "2.5"],
    ["On-time completion", "100%"],
  ])
    await page
      .locator("dl > div", { hasText: label })
      .getByText(value, { exact: true })
      .waitFor();
  const dates = await page.locator(".heatmap .heat").count();
  assert.ok(dates >= 365 && dates <= 371);
  await page.locator(`[data-day="${day}"]`).click();
  const detail = page.locator("[aria-live=polite]");
  await detail.getByText("Built the form").waitFor();
  await page.keyboard.press("ArrowLeft");
  await detail.getByText("Older work").waitFor();
  assert.equal(await detail.getByText("Built the form").count(), 0);
  await page.keyboard.press("ArrowUp");
  await detail.getByText("No work recorded on this day.").waitFor();

  await page.goto(base + "/reports");
  await heading("Individual and team comparison");
  await page.getByLabel("Date range").selectOption("Last 7 days");
  await page.getByLabel("Filter by project").selectOption("project");
  await page.getByLabel("Filter by member").selectOption(user.id);
  await click("Summary");
  await click("Monthly");
  await heading("Monthly summary");
  await page.locator(".stack[aria-busy=false]").waitFor();
  assert.deepEqual(reportRequests.at(-1), {
    w: "workspace",
    from_day: addDays(day, -6),
    to_day: day,
    project: "project",
    person: user.id,
    grain: "month",
  });
  await click("Deadlines");
  await page.locator("td", { hasText: "Overdue" }).waitFor();
  await click("Unplanned work");
  await page.locator("td", { hasText: "ERP-002" }).waitFor();
  await click("Reassignments");
  const waiting = page.waitForEvent("download");
  await page.getByRole("button", { name: "CSV", exact: true }).click();
  const download = await waiting;
  assert.equal(
    download.suggestedFilename(),
    `worksync-reassignments-${addDays(day, -6)}-${day}.csv`,
  );
  assert.equal(
    await readFile(await download.path(), "utf8"),
    "\ufeffDate,Code,Task,Project,From,To,Progress %,Reason\r\n" +
      `${day},ERP-001,Registration API,Ambitions ERP,Owner,Jamie,40,"'=On leave, back Monday"`,
  );
  await page.emulateMedia({ media: "print" });
  await heading("Reassignments report");
  assert.equal(await page.locator("header").isVisible(), false);
  assert.equal(await page.getByLabel("Date range").isVisible(), false);
  await page.emulateMedia({ media: null });

  await page.goto(base + "/projects");
  await page.locator(".health", { hasText: "At Risk" }).waitFor();
  await page.goto(base + "/settings");
  await heading("Holidays");
  await click("Add holiday");
  await page.getByLabel("Holiday name").fill("Founders Day");
  await page.getByRole("dialog").getByText("Add holiday").last().click();
  await page.getByLabel("Remove Founders Day").waitFor();
  assert.equal(holidays[0].day, day);
  await page.getByLabel("Remove Founders Day").click();
  await page.getByLabel("Remove Founders Day").waitFor({ state: "detached" });
  await click("Request leave");
  await page.getByLabel("First day").fill("2027-01-05");
  await page.getByLabel("Last day").fill("2027-01-04");
  await click("Send request");
  await page.getByRole("dialog").getByRole("alert").waitFor();
  assert.equal(leave.length, 0);
  await page.getByLabel("Last day").fill("2027-01-06");
  await click("Send request");
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await page.getByText("Approved", { exact: true }).waitFor();
  assert.equal(leave[0].status, "Approved");
  await page.getByRole("checkbox", { name: "Saturday" }).check();
  await page.getByRole("checkbox", { name: "Friday" }).uncheck();
  await click("Save settings");
  await page.getByText("Settings saved.").waitFor();
  assert.deepEqual(workspace.workspaces.weekend, [0, 5]);
  await click("Team");
  await heading("Team");
  await click("Invite member");
  await page.getByLabel("Email").fill("jamie@example.org");
  await click("Generate link");
  const link = await page.getByLabel("Invitation link").inputValue();
  assert.equal(link, base + "/invite#token=" + token);
  await page.keyboard.press("Escape");
  await click("Manage");
  await page.getByLabel("Status").selectOption("no");
  await click("Save changes");
  await page.getByText("Inactive", { exact: true }).waitFor();
  await page.getByLabel("Profile", { exact: true }).click();
  await click("Edit profile");
  await page.getByLabel("Display name").fill("Alex");
  await page.locator("input[type=file]").setInputFiles({
    name: "photo.png",
    mimeType: "image/png",
    buffer: Buffer.from("test"),
  });
  await click("Save profile");
  await page.getByText("Alex", { exact: true }).waitFor();
  assert.ok(upload);
  await page.getByLabel("Profile", { exact: true }).click();
  await click("Sign out");
  await heading("Sign in");
  await page.goto(link);
  await login();
  await heading("Join workspace");
  assert.equal(new URL(page.url()).hash, "");
  await click("Accept invitation");
  await heading("Dashboard");
  assert.ok(invited);
  await page.goto(
    base +
      "/reset-password#access_token=test&refresh_token=refresh&expires_in=3600&token_type=bearer&type=recovery",
  );
  await heading("Set a new password");
  await page.reload();
  await page.getByLabel("New password").fill("updatedpassword");
  await click("Update password");
  await heading("Dashboard");
  await page.setViewportSize({ width: 375, height: 812 });
  assert.equal(await page.evaluate(() => document.body.scrollWidth), 375);
  assert.deepEqual(errors, []);
  console.log(
    "Auth, workspace, project hierarchy, task management, contributions, work logs, dashboard, profiles, reports, notifications, search, settings, team, avatar and recovery checks passed.",
  );
} catch (error) {
  console.error(await page.locator("body").innerText());
  throw error;
} finally {
  await browser.close();
  await server.close();
}
