// The complete workflow on the production build, a real PostgREST and a real database.
// Only Supabase Auth and the stored file contents are simulated. Set POSTGREST to the PostgREST program.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { chromium } from "playwright";
import { build } from "vite";
import {
  copyData,
  createDatabase,
  dropDatabases,
  migrate,
  psql,
} from "./support.mjs";

const program = process.env.POSTGREST;
if (!program || !existsSync(program))
  throw new Error("Set POSTGREST to the path of the PostgREST program.");
const api = "https://test.supabase.co";
const sitePort = 5182;
const restPort = 5183;
const base = "http://127.0.0.1:" + sitePort;
const shots = process.env.SHOTS;
const secret = randomBytes(32).toString("hex");
const out = mkdtempSync(join(tmpdir(), "worksync-"));
let rest, site, browser;

// Follows the Cloudflare Pages rules: files first, then the nearest 404.html, then the app.
function serve() {
  const rules = [];
  for (const line of readFileSync(join(out, "_headers"), "utf8").split(/\r?\n/))
    if (/^\S/.test(line)) rules.push([line.trim().replace("*", ""), []]);
    else if (line.trim())
      rules
        .at(-1)[1]
        .push([
          line.trim().split(": ")[0],
          line.trim().slice(line.trim().indexOf(": ") + 2),
        ]);
  const types = {
    ".html": "text/html",
    ".js": "text/javascript",
    ".css": "text/css",
    ".woff2": "font/woff2",
    ".woff": "font/woff",
  };
  return createServer((req, res) => {
    const path = new URL(req.url, base).pathname;
    let file = join(out, path);
    let status = 200;
    if (path === "/" || !existsSync(file)) {
      const missing = path.startsWith("/assets/");
      file = join(out, missing ? "assets/404.html" : "index.html");
      if (missing) status = 404;
    }
    for (const [prefix, headers] of rules)
      if (path.startsWith(prefix))
        for (const [name, value] of headers) res.setHeader(name, value);
    res.setHeader("Content-Type", types[extname(file)] ?? "text/plain");
    res.writeHead(status).end(readFileSync(file));
  }).listen(sitePort, "127.0.0.1");
}

const encode = (value) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");
function session(user) {
  const expires_at = Math.floor(Date.now() / 1000) + 3600;
  const body =
    encode({ alg: "HS256", typ: "JWT" }) +
    "." +
    encode({ sub: user.id, role: "authenticated", exp: expires_at });
  const signature = createHmac("sha256", secret)
    .update(body)
    .digest("base64url");
  return {
    access_token: body + "." + signature,
    refresh_token: user.id,
    token_type: "bearer",
    expires_in: 3600,
    expires_at,
    user,
  };
}

try {
  let database;
  await Promise.all([
    (async () => {
      database = await createDatabase("workflow");
      await migrate(database);
    })(),
    build({
      logLevel: "error",
      build: { outDir: out, emptyOutDir: true },
      define: {
        "import.meta.env.VITE_SUPABASE_URL": JSON.stringify(api),
        "import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY": JSON.stringify(
          "sb_publishable_test",
        ),
      },
    }),
  ]);
  site = serve();
  const { PGHOST, PGPORT, PGUSER, PGPASSWORD } = process.env;
  rest = spawn(program, [], {
    stdio: ["ignore", "ignore", "pipe"],
    env: {
      ...process.env,
      PGRST_DB_URI: `postgres://${PGUSER}:${encodeURIComponent(PGPASSWORD ?? "")}@${PGHOST}:${PGPORT}/${database}`,
      PGRST_DB_SCHEMAS: "public",
      PGRST_DB_ANON_ROLE: "anon",
      PGRST_DB_MAX_ROWS: "1000",
      PGRST_JWT_SECRET: secret,
      PGRST_SERVER_HOST: "127.0.0.1",
      PGRST_SERVER_PORT: String(restPort),
    },
  });
  let restLog = "";
  rest.stderr.on("data", (d) => (restLog += d));
  for (let i = 0; !/Schema cache loaded/.test(restLog); i++) {
    if (i > 100) throw new Error("PostgREST did not start.\n" + restLog);
    await new Promise((r) => setTimeout(r, 100));
  }

  const users = new Map();
  const files = new Map();
  const sql = (text) => psql(database, "-c", text);
  // Runs storage changes with the caller's own rights, so the bucket policies decide.
  const asUser = (id, text) =>
    sql(
      `begin; set local role authenticated; set local "request.jwt.claim.sub"='${id}'; ${text}; commit;`,
    );
  async function backend(route) {
    const req = route.request();
    const url = new URL(req.url());
    const headers = req.headers();
    const cors = {
      "access-control-allow-origin": "*",
      "access-control-expose-headers": "*",
    };
    const reply = (status, json) =>
      route.fulfill({ status, json, headers: cors });
    const token = headers.authorization?.split(".")[1];
    const caller = token
      ? JSON.parse(Buffer.from(token, "base64url")).sub
      : null;
    if (url.pathname.startsWith("/rest/v1/")) {
      const response = await fetch(
        `http://127.0.0.1:${restPort}${url.pathname.slice(8)}${url.search}`,
        {
          method: req.method(),
          headers: Object.fromEntries(
            [
              "authorization",
              "accept",
              "content-type",
              "prefer",
              "accept-profile",
              "content-profile",
            ]
              .filter((h) => headers[h])
              .map((h) => [h, headers[h]]),
          ),
          body: req.postDataBuffer() ?? undefined,
        },
      );
      return route.fulfill({
        status: response.status,
        headers: {
          ...cors,
          "content-type":
            response.headers.get("content-type") ?? "application/json",
        },
        body: Buffer.from(await response.arrayBuffer()),
      });
    }
    if (url.pathname.endsWith("/signup")) {
      const { email, password } = req.postDataJSON();
      const user = {
        id: randomUUID(),
        email,
        aud: "authenticated",
        role: "authenticated",
        identities: [{}],
      };
      users.set(email, { user, password });
      await sql(
        `insert into auth.users(id,email) values('${user.id}','${email}')`,
      );
      return reply(200, user);
    }
    if (url.pathname.endsWith("/token")) {
      const { email, password } = req.postDataJSON();
      const found = users.get(email);
      return found?.password === password
        ? reply(200, session(found.user))
        : reply(400, {
            error_code: "invalid_credentials",
            msg: "Invalid login credentials",
          });
    }
    if (url.pathname.endsWith("/logout")) return reply(204, {});
    if (url.pathname.startsWith("/storage/v1/object/")) {
      const [bucket, ...rest] = url.pathname
        .slice("/storage/v1/object/".length)
        .split("/");
      try {
        if (req.method() === "POST") {
          const name = rest.join("/");
          await asUser(
            caller,
            `insert into storage.objects(bucket_id,name) values('${bucket}','${name}')`,
          );
          files.set(bucket + "/" + name, "stored");
          return reply(200, { Key: name, Id: randomUUID() });
        }
        if (req.method() === "GET") {
          const name = rest.join("/").replace(/^authenticated\//, "");
          const seen = await asUser(
            caller,
            `select name from storage.objects where bucket_id='${bucket}' and name='${name}'`,
          );
          return seen
            ? route.fulfill({ body: "stored", headers: cors })
            : reply(400, { message: "Object not found" });
        }
      } catch (error) {
        return reply(403, { message: String(error.stderr ?? error) });
      }
    }
    return reply(404, { message: "Not simulated: " + url.pathname });
  }

  browser = await chromium.launch({ channel: "chrome" });
  const problems = [];
  // Requests that the test expects the server to refuse.
  let refusals = 0;
  async function person(name) {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 860 },
      acceptDownloads: true,
    });
    await context.route(api + "/**", backend);
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    page.on("pageerror", (e) => problems.push(`${name}: ${e.message}`));
    page.on("console", (m) => {
      if (!["error", "warning"].includes(m.type())) return;
      if (/status of 4\d\d/.test(m.text()) && refusals > 0) refusals--;
      else problems.push(`${name}: ${m.text()}`);
    });
    const email = name.toLowerCase() + "@example.org";
    const button = (label, scope = page) =>
      scope.getByRole("button", { name: label, exact: true }).first();
    const p = {
      page,
      email,
      button,
      click: (label) => button(label).click(),
      heading: (label) =>
        page.getByRole("heading", { name: label, exact: true }).waitFor(),
      closed: () => page.getByRole("dialog").waitFor({ state: "hidden" }),
      async signIn() {
        await page.getByLabel("Email").fill(email);
        await page.getByLabel("Password").fill("correct horse");
        await p.click("Sign in");
      },
      async signUp(start) {
        await page.goto(base + start);
        await page.getByRole("link", { name: "Create account" }).click();
        await p.heading("Create account");
        await page.getByLabel("Email").fill(email);
        await page.getByLabel("Password").fill("correct horse");
        await p.click("Create account");
        await page.getByText("Check your inbox to confirm").waitFor();
        await sql(
          `update auth.users set email_confirmed_at=now() where email='${email}'; update public.profiles set display_name='${name}' where id=(select id from auth.users where email='${email}')`,
        );
        await p.click("Back to sign in");
        await p.signIn();
      },
      async unread(count) {
        await page.reload();
        await page
          .getByLabel(
            count ? `Notifications (${count} unread)` : "Notifications",
            { exact: true },
          )
          .waitFor();
      },
      async openTask(code) {
        await page.goto(base + "/my-work");
        await page.getByRole("button", { name: new RegExp(code) }).click();
        await p.heading(code);
      },
      status: (value) =>
        page.locator(".sheet .task-status", { hasText: value }).waitFor(),
      shot: async (file) =>
        shots &&
        page.screenshot({ path: join(shots, file + ".png"), fullPage: true }),
      /** Calls the API directly with this person's session, as an attacker would. */
      request: (path, options) =>
        fetch(`http://127.0.0.1:${restPort}/${path}`, {
          ...options,
          headers: {
            authorization:
              "Bearer " + session(users.get(email).user).access_token,
            "content-type": "application/json",
            ...options?.headers,
          },
        }),
      get id() {
        return users.get(email).user.id;
      },
    };
    return p;
  }
  const step = (text) => console.log("· " + text);

  step("Sign up, create a workspace and set the working calendar");
  const asha = await person("Asha");
  await asha.signUp("/");
  await asha.heading("Create a workspace");
  await asha.page.getByLabel("Workspace name").fill("Studio");
  await asha.click("Create workspace");
  await asha.heading("Dashboard");
  await asha.page.getByText("No projects yet.").waitFor();
  await asha.shot("empty-dashboard");
  await asha.page.goto(base + "/settings");
  await asha.page.getByLabel("Workspace name").fill("Studio One");
  await asha.click("Save settings");
  await asha.page.getByText("Settings saved.").waitFor();
  await asha.click("Add holiday");
  await asha.page.getByLabel("Holiday name").fill("Republic Day");
  await asha.page.getByRole("dialog").getByLabel("Date").fill("2099-01-26");
  await asha.button("Add holiday", asha.page.getByRole("dialog")).click();
  await asha.page.getByText("Republic Day").waitFor();

  step("Invite two members");
  const join_ = async (name) => {
    await asha.page.goto(base + "/team");
    await asha.click("Invite member");
    await asha.page
      .getByLabel("Email")
      .fill(name.toLowerCase() + "@example.org");
    await asha.click("Generate link");
    const link = await asha.page.getByLabel("Invitation link").inputValue();
    const p = await person(name);
    await p.signUp(new URL(link).pathname + new URL(link).hash);
    await p.heading("Join workspace");
    await p.click("Accept invitation");
    await p.heading("Dashboard");
    return p;
  };
  const ben = await join_("Ben");
  const chitra = await join_("Chitra");

  step("Create a project, module, feature and dependent tasks");
  const { page } = asha;
  await page.goto(base + "/projects");
  await asha.click("New project");
  await page.getByLabel("Project name").fill("Staff portal");
  await page.getByLabel("Code").fill("ERP");
  await page.getByLabel("Project lead").selectOption(asha.id);
  await page.getByRole("checkbox", { name: "Ben" }).check();
  await page.getByRole("checkbox", { name: "Chitra" }).check();
  await page.getByRole("dialog").getByLabel("Status").selectOption("Active");
  await asha.click("Create");
  await asha.heading("Staff portal");
  const project = new URL(page.url()).pathname.split("/")[2];
  await page.getByRole("link", { name: "Modules" }).click();
  await asha.click("New module");
  await page.getByLabel("Module name").fill("HRMS");
  await asha.click("Create module");
  await asha.click("Feature");
  await page.getByLabel("Feature name").fill("Registration");
  await asha.click("Create feature");
  await asha.closed();
  const today = await sql("select (now() at time zone 'Asia/Kolkata')::date");
  const create = async (title, fields, dependency) => {
    await page.getByLabel("Quick Create").click();
    await page.getByRole("menuitem", { name: "New task" }).click();
    await page.getByLabel("Task title").fill(title);
    for (const [label, value] of Object.entries(fields))
      await page
        .getByRole("combobox", { name: label, exact: true })
        .selectOption(value);
    await page.getByLabel("Current deadline").fill(today);
    if (dependency)
      await page
        .getByRole("checkbox", { name: new RegExp(dependency) })
        .check();
    await asha.click("Create");
    await page.getByRole("button", { name: "Edit", exact: true }).waitFor();
    await page.keyboard.press("Escape");
  };
  await create("Registration API", {
    Module: { label: "HRMS" },
    Feature: { label: "Registration" },
    Assignee: ben.id,
    Reviewer: chitra.id,
    Complexity: "Hard",
  });
  await create(
    "Registration form",
    { Assignee: chitra.id, Reviewer: asha.id, Complexity: "Easy" },
    "ERP-001",
  );

  step("Work on the task: notification, checklist, file, log, block");
  await ben.unread(1);
  await ben.page.getByLabel(/^Notifications/).click();
  await ben.page.getByText("Assigned to you").waitFor();
  await ben.shot("notifications");
  await ben.page.getByRole("button", { name: /Assigned to you/ }).click();
  await ben.heading("ERP-001");
  await ben.page.getByLabel("Change status").selectOption("In Progress");
  await ben.status("In Progress");
  await ben.click("Checklist");
  await ben.page.getByLabel("Checklist item").fill("Validation");
  await ben.click("Add item");
  await ben.page.getByRole("checkbox", { name: "Validation" }).click();
  await ben.page.getByText("1 of 1 complete").waitFor();
  await ben.click("Files");
  await ben.page.locator("input[type=file]").setInputFiles({
    name: "schema.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("schema"),
  });
  await ben.click("Upload file");
  const saving = ben.page.waitForEvent("download");
  await ben.page.getByLabel("Download schema.txt").click();
  assert.equal((await saving).suggestedFilename(), "schema.txt");
  await ben.page.getByRole("button", { name: "Log work" }).click();
  await ben.page
    .getByLabel("Work completed today")
    .fill("Built the xylophone endpoint");
  await ben.page.getByLabel("Updated progress (%)").fill("60");
  await ben.click("Add time and evidence");
  await ben.page.getByLabel("Time spent (minutes)").fill("90");
  await ben.page.locator("input[name=screenshot]").setInputFiles({
    name: "shot.png",
    mimeType: "image/png",
    buffer: Buffer.from("png"),
  });
  await ben.button("Log work", ben.page.getByRole("dialog")).click();
  await ben.closed();
  await ben.unread(0);
  await ben.openTask("ERP-001");
  await ben.page.getByLabel("Change status").selectOption("Blocked");
  await ben.page.getByLabel("Blocker reason").fill("No staging access");
  await ben.click("Block task");
  await ben.status("Blocked");
  await page.goto(base + "/projects");
  await page.locator(".health", { hasText: "Blocked" }).waitFor();
  await asha.shot("projects");
  // Chitra waits for the blocked task: assignment, reviewer role aside, plus the alerts.
  await chitra.page.reload();
  await chitra.page.getByLabel(/^Notifications \(/).click();
  await chitra.page.getByText("Waiting on blocked task").waitFor();
  await ben.page.getByLabel("Change status").selectOption("In Progress");
  await ben.status("In Progress");

  step("Reassign at 60%, then submit");
  await page.goto(base + `/projects/${project}/tasks`);
  await page.getByRole("button", { name: /Registration API/ }).click();
  await asha.click("Reassign");
  await page.getByLabel("New assignee").selectOption(asha.id);
  await page.getByLabel("Reason").fill("Ben moves to billing");
  await page.getByLabel(/Completed work/).fill("Endpoint");
  await page.getByLabel("Remaining work").fill("Tests");
  await asha.click("Reassign task");
  await asha.click("Submit for review");
  await asha.status("In Review");
  // A manager who did the work still cannot approve it, in the app or through the API.
  await page.getByText(/another member must approve it/).waitFor();
  const [taskId, revision] = (
    await sql("select id,revision from public.tasks where task_code='ERP-001'")
  ).split("|");
  const approve = (p) =>
    p.request("rpc/approve_task", {
      method: "POST",
      body: JSON.stringify({
        w: workspace,
        task: taskId,
        shares: [{ user_id: ben.id, points: 5 }],
        note: "",
        expected_revision: Number(revision),
      }),
    });
  const workspace = await sql("select id from public.workspaces");
  assert.match(await (await approve(asha)).text(), /You worked on this task/);
  assert.match(await (await approve(ben)).text(), /Only the assigned reviewer/);

  step("Return for changes, resubmit and approve with a split");
  await chitra.page.goto(base + "/my-work");
  await chitra.page.getByRole("button", { name: /Pending reviews/ }).click();
  await chitra.page.getByRole("button", { name: /ERP-001/ }).click();
  await chitra.click("Request changes");
  await chitra.page.getByLabel("Changes needed").fill("Cover empty names");
  await chitra.click("Send back");
  await chitra.status("In Progress");
  await asha.openTask("ERP-001");
  await asha.click("Submit for review");
  await asha.status("In Review");
  await chitra.openTask("ERP-001");
  await chitra.click("Approve");
  assert.equal(await chitra.page.getByLabel("Ben").inputValue(), "3");
  assert.equal(await chitra.page.getByLabel("Asha").inputValue(), "2");
  await chitra.click("Approve and award points");
  await chitra.status("Completed");

  step("Unplanned work earns points without changing project progress");
  await ben.page.goto(base + "/");
  await ben.page.getByLabel("Quick Create").click();
  await ben.page.getByRole("menuitem", { name: "Log unplanned work" }).click();
  await ben.page.getByLabel("Reviewer").selectOption(asha.id);
  await ben.page.getByLabel("Work completed today").fill("Production hotfix");
  await ben.click("Submit for review");
  await ben.closed();
  await page.goto(base + `/projects/${project}/tasks`);
  await page.getByRole("button", { name: /Production hotfix/ }).click();
  await asha.click("Approve");
  await asha.click("Approve and award points");
  await asha.status("Completed");
  await ben.page.reload();
  await ben.page.getByLabel(/^Notifications \(/).click();
  for (const text of [
    "Reassigned from you",
    "You earned 3 of 5 points",
    "You earned 3 of 3 points",
  ])
    await ben.page.getByText(text).waitFor();
  await ben.click("Mark all as read");
  await ben.page.getByText("You’re up to date").waitFor();
  await ben.page.keyboard.press("Escape");
  await ben.button("Notifications").waitFor();

  step("Reports agree with the approvals");
  await page.goto(base + "/reports");
  await asha.heading("Individual and team comparison");
  const row = async (name) =>
    (
      await page
        .locator("tr", { has: page.getByRole("link", { name, exact: true }) })
        .locator("td")
        .allInnerTexts()
    ).map((t) => t.trim());
  // Member, points, share, vs average, planned, unplanned, completed, on time, hours, taken over, transferred.
  assert.deepEqual(await row("Ben"), [
    "Ben",
    "6",
    "75",
    "+3.33",
    "3",
    "3",
    "1",
    "—",
    "1.5",
    "0",
    "1",
  ]);
  assert.deepEqual(await row("Asha"), [
    "Asha",
    "2",
    "25",
    "-0.67",
    "2",
    "0",
    "1",
    "100",
    "0",
    "1",
    "0",
  ]);
  const saved = page.waitForEvent("download");
  await asha.click("CSV");
  const csv = await readFile(await (await saved).path(), "utf8");
  assert.match(csv, /Ben,6,75,3\.33,3,3,1,,1\.5,0,1/);
  for (const [tab, text] of [
    ["Projects", "71.4"],
    ["Summary", "Points accepted"],
    ["Deadlines", "On time"],
    ["Reassignments", "Ben moves to billing"],
    ["Unplanned work", "Production hotfix"],
  ]) {
    await asha.click(tab);
    await page.locator("table", { hasText: text }).last().waitFor();
    await asha.shot("report-" + tab);
  }
  await page.goto(base + `/projects/${project}/analytics`);
  await page.getByText("71.4% · 5/7 pts").first().waitFor();

  step("Search from the keyboard");
  await page.keyboard.press("Control+k");
  const search = page.getByRole("combobox", { name: "Search the workspace" });
  await search.fill("xylophone");
  await page.getByRole("option", { name: /xylophone endpoint/ }).waitFor();
  await asha.shot("search");
  await page.keyboard.press("Enter");
  await asha.heading("ERP-001");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+k");
  await search.fill("chit");
  await page.getByRole("option", { name: /Chitra/ }).waitFor();
  await page.keyboard.press("Enter");
  await asha.heading("Chitra");
  await page.keyboard.press("Control+k");
  await search.fill("100%_nothing");
  await page.getByText(/Nothing matches/).waitFor();
  await page.keyboard.press("Escape");

  step("Request and approve leave");
  await ben.page.goto(base + "/settings");
  assert.equal(await ben.button("Save settings").count(), 0);
  await ben.click("Request leave");
  await ben.page.getByLabel("First day").fill("2099-02-02");
  await ben.page.getByLabel("Last day").fill("2099-02-03");
  await ben.click("Send request");
  await ben.closed();
  await page.goto(base + "/settings");
  await asha.click("Approve");
  await page.locator('[data-status="Approved"]').waitFor();
  await asha.shot("settings");
  await ben.unread(1);
  await ben.page.getByLabel(/^Notifications/).click();
  await ben.page.getByText("Leave approved").waitFor();

  step("Members and outsiders cannot go around the workflow");
  const blocked = async (p, path, options) => {
    const response = await p.request(path, options);
    assert.ok(
      response.status >= 400,
      `${path} answered ${response.status}: ${await response.text()}`,
    );
  };
  const patch = (body) => ({ method: "PATCH", body: JSON.stringify(body) });
  const post = (body) => ({ method: "POST", body: JSON.stringify(body) });
  await blocked(ben, "tasks?id=eq." + taskId, patch({ complexity: "Large" }));
  await blocked(ben, "tasks?id=eq." + taskId, patch({ points: 13 }));
  await blocked(ben, "point_awards", post({ user_id: ben.id, points: 5 }));
  await blocked(ben, "point_awards", { method: "DELETE" });
  await blocked(ben, "notifications", post({ user_id: asha.id, kind: "x" }));
  await blocked(
    ben,
    "workspace_members?user_id=eq." + ben.id,
    patch({ role: "owner" }),
  );
  await blocked(
    ben,
    "rpc/manage_member",
    post({ w: workspace, person: chitra.id, new_role: "admin", enabled: true }),
  );
  await blocked(
    ben,
    "holidays",
    post({ workspace_id: workspace, day: today, name: "x" }),
  );
  await ben.request("workspaces?id=eq." + workspace, patch({ name: "Taken" }));
  assert.equal(await sql("select name from public.workspaces"), "Studio One");
  const outsider = await person("Mallory");
  await outsider.signUp("/");
  await outsider.heading("Create a workspace");
  for (const table of [
    "tasks",
    "projects",
    "work_logs",
    "notifications?select=id",
    "task_comments",
    "point_awards",
    "leave_requests",
    "holidays",
    "workspace_members",
    "project_health",
    "member_activity",
    "team_activity",
    "progress_totals",
    "task_attachments",
  ])
    assert.equal(await (await outsider.request(table)).text(), "[]", table);
  const anonymous = await fetch(`http://127.0.0.1:${restPort}/tasks`);
  assert.equal(anonymous.status, 401);

  step("Every screen at phone, tablet and laptop widths");
  const paths = [
    "/",
    "/projects",
    "/my-work",
    "/activity",
    "/team",
    "/team/" + ben.id,
    "/reports",
    "/reports?tab=Summary",
    "/settings",
    ...[
      "overview",
      "board",
      "tasks",
      "modules",
      "members",
      "activity",
      "analytics",
      "settings",
    ].map((t) => `/projects/${project}/${t}`),
  ];
  for (const width of [375, 768, 1024])
    for (const path of paths) {
      await page.setViewportSize({ width, height: 812 });
      await page.goto(base + path);
      await page.locator("h1").waitFor();
      await page.waitForLoadState("networkidle");
      const size = await page.evaluate(
        () => document.documentElement.scrollWidth,
      );
      assert.ok(size <= width, `${path} is ${size}px wide at ${width}px`);
      if (path === "/" || path === "/settings" || path.startsWith("/team/"))
        await asha.shot(`w${width}-${path.split("/")[1] || "dashboard"}`);
    }
  await page.setViewportSize({ width: 1280, height: 860 });

  step("Links survive sign-in, and hosting rules behave");
  await page.goto(base + "/");
  await page.getByLabel("Profile", { exact: true }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await asha.heading("Sign in");
  await page.goto(base + "/reports?tab=Deadlines");
  await asha.signIn();
  await page
    .locator('button[aria-pressed="true"]', { hasText: "Deadlines" })
    .waitFor();
  const missing = await fetch(base + "/assets/old.js");
  assert.equal(missing.status, 404);
  assert.match(
    (await fetch(base + "/team")).headers.get("content-security-policy"),
    /frame-ancestors 'none'/,
  );

  step("Offline and deactivated accounts");
  await page.goto(base + "/");
  await asha.heading("Dashboard");
  refusals = 1000;
  await page.route(api + "/**", (route) => route.abort());
  await page.evaluate(() =>
    window.dispatchEvent(new Event("visibilitychange")),
  );
  await page.getByText("Connection lost.").waitFor({ timeout: 45000 });
  await asha.heading("Dashboard");
  await page.unroute(api + "/**");
  await page.goto(base + "/team");
  await page
    .locator("tr", { hasText: "Ben" })
    .getByRole("button", { name: "Manage" })
    .click();
  await page.getByRole("dialog").getByLabel("Status").selectOption("no");
  await asha.click("Save changes");
  await page.getByText("Inactive", { exact: true }).waitFor();
  assert.equal(await (await ben.request("tasks")).text(), "[]");
  // Returning to the tab checks access at once. An open tab checks every 30 seconds.
  await ben.page.evaluate(() =>
    window.dispatchEvent(new Event("visibilitychange")),
  );
  await ben.heading("No active workspace");

  step("Restore a backup into a new project");
  const restored = await createDatabase("restored");
  await migrate(restored);
  await copyData(database, restored);
  const contents = (name) =>
    psql(
      name,
      "-c",
      "select c.oid::regclass, (xpath('/row/n/text()', query_to_xml(format('select count(*) n from %s', c.oid::regclass), false, true, '')))[1] from pg_class c where c.relkind='r' and c.relnamespace::regnamespace::text in ('public','auth','storage','worksync_private') order by 1::text",
      "-c",
      "select md5(string_agg(t::text, ';' order by t.id)) from public.tasks t",
      "-c",
      "select user_id, sum(points) from public.point_awards group by 1 order by 1",
    );
  assert.equal(await contents(restored), await contents(database));
  await psql(restored, "-f", "supabase/tests/security.sql");

  const unexpected = problems.filter((p) => !/ERR_FAILED/.test(p));
  assert.deepEqual(unexpected, []);
  console.log("Complete workflow passed.");
} catch (error) {
  for (const context of browser?.contexts() ?? [])
    for (const page of context.pages())
      console.error(
        `--- ${page.url()}\n` +
          (
            await page
              .locator("body")
              .innerText()
              .catch(() => "")
          ).slice(0, 1500),
      );
  console.error(error.stderr || error);
  process.exitCode = 1;
} finally {
  await browser?.close();
  site?.close();
  rest?.kill();
  await dropDatabases();
  rmSync(out, { recursive: true, force: true });
}
