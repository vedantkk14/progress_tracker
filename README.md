# WorkSync

WorkSync tracks a team's projects, daily work, reviews and contributions. It is a React site that uses Supabase for accounts, data and files, and it runs on free plans.

## Run it locally

You need Node 22.22 or later and a Supabase project.

1. Set up Supabase with steps 1 and 2 of [DEPLOYMENT.md](DEPLOYMENT.md). It covers the ten SQL files, sign-in settings and email. If some SQL files are already applied, run only the later ones.
2. Copy `.env.example` to `.env.local` and enter the project URL and the **publishable** key. Both are visible to anyone who opens the site, so never use a secret or `service_role` key.
3. Run `npm ci`, then `npm run dev`, and open `http://localhost:5173`.

Publishing to Cloudflare Pages, backups and restores are also in [DEPLOYMENT.md](DEPLOYMENT.md).

## First use

Create an account, confirm the email, and create a workspace. In Team, generate an invitation and share the link privately. The recipient signs in with the confirmed email on the invitation and accepts it. If confirmation opens in a different browser, reopen the invitation. Links work once for seven days. Revoke a pending link to issue a replacement.

Owners can change workspace settings and manage admins and members. Admins manage members. Both can create and rename projects, assign tasks, and update their status. Members can view shared projects and update the status of their assigned tasks. Deactivation blocks database access immediately. An open page notices within about 30 seconds. Files that were already downloaded stay on that device.

## Projects

Create a project in Projects or Quick Create. Codes are unique within the workspace. The lead automatically joins the project. Feature and task assignees must be project members. Reassign their work before removing a member.

Use Settings to archive a project. Archived projects are read-only and appear under the Archived status filter. Restoring a project returns it to its previous status.

The upgrade gives existing projects a unique code and Active status. Existing tasks retain their assignments and completion history under a General module and General feature. Their assignees become project members.

## Tasks

Owners and admins can create tasks in Quick Create or the project’s Board and Tasks tabs. A task can belong directly to a project, to a module, or to a feature within a module. Each task keeps its generated code even if the project code changes. Existing open tasks become To Do. Existing completed tasks retain their completion timestamps. The first deadline is preserved when the current deadline changes.

The assignee can move work from To Do to In Progress and submit it for review once all dependencies are completed, the checklist is finished, and an active reviewer is assigned. The reviewer or a manager can return it with a comment describing the changes. A manual block requires a reason. Managers can cancel tasks with no dependents and reopen them in Backlog.

The private `task-files` bucket accepts files up to 10 MB. Only managers, assignees, contributors and reviewers can download them. The uploader can remove files while the task is editable.

## Work logs

Every active member can log work in a project they belong to. Entries appear on the Activity page as a live team feed and as daily summaries.

- **Task work:** Choose Log work in Quick Create or on an open task you are assigned to or contribute to. Record what you completed, and optionally blockers, tomorrow's plan, time spent, a GitHub link and a screenshot. If you are the assignee, the updated progress also updates the task.
- **Unplanned work:** Choose Log unplanned work in Quick Create for bug fixes, deployments, meetings and other work without a task. Pick a work type and a reviewer from the project. This creates a task that is already In Review. Once approved, its points are counted separately as unplanned in contribution reports.
- **Edits:** Authors can edit their entries from Daily summaries on the Activity page. Earlier versions stay in the entry's history. The linked task and work type cannot change, and progress is read-only once a newer update exists.

Screenshots must be PNG, JPEG or WebP, up to 5 MB. Workspace members can view all entries and their screenshots.

## Contributions

Complexity sets a task's points: Very Easy 1, Easy 2, Medium 3, Hard 5, Very Hard 8, Large 13. Nobody can enter points directly.

- **Approval:** The assigned reviewer or a manager approves submitted work and distributes its points, to two decimal places. The shares must equal the task's points. Anyone who worked on the task (assignee, contributor, work log author, or a previous owner with recorded progress) cannot approve it.
- **Reassignment:** Managers reassign open work from the task panel with a reason and the completed and remaining work. Previous owners stay eligible for points. The approval form suggests a split based on progress at each handover.
- **Corrections:** The reviewer or a manager who did not work on the task can redistribute approved points with a reason.
- **Reopening:** Managers can reopen completed work. This reverses its points until it is approved again.

Awards, corrections and reversals are separate ledger entries that cannot be edited or deleted.

| Measure                              | Definition                                                                                                     |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| Contribution %                       | A person's accepted points / all accepted points                                                               |
| Project, module and feature progress | Accepted points / points of planned tasks that are not cancelled                                               |
| Remaining workload                   | Points of assigned tasks that are not completed or cancelled                                                   |
| On time                              | Approved tasks submitted by their current deadline, in the workspace timezone / approved tasks with a deadline |
| Taken over / transferred             | Distinct tasks received / handed over through reassignment                                                     |

Unplanned work, created from a work log, counts toward contribution but not progress.

`202612290008_contributions.sql` maps Low to Easy, Medium to Medium and High to Hard, then replaces manually entered points with the points for that complexity. Previous values stay in each task's history. Tasks completed before this upgrade have no accepted points. To score one, reopen it, then submit and approve it.

## Dashboard, profiles and reports

All figures and charts are calculated in PostgreSQL from saved tasks, work logs, reviews and point awards.

- **Dashboard:** Shows current totals, today's team activity, deadlines, project progress and four charts. Each chart has a button that shows its data as a table. The progress trend covers the last 12 weeks.
- **Member profiles:** Select a name in Team. Click a date in the 12-month heatmap, or move with the arrow keys, to see that day's work.
- **Reports:** Filter by project, member and dates, up to three years. The filters are kept in the page address, so a report can be bookmarked or shared with another member. Each table exports to CSV. Print produces a version without navigation or filters, which can be saved as a PDF.

### Work streaks

A day is active when the person logged work, updated a task or reviewed one. Signing in does not count. The streak is the number of active days since the last break. A working day without activity breaks it. Weekends, holidays and approved leave do not, and work done on them still counts. Today does not break a streak until it is over.

Set the working calendar in Workspace settings, in the profile menu. The timezone is Asia/Kolkata and the weekend is Saturday and Sunday unless the owner changes them. Changes also apply to past streaks and daily totals. Owners and admins add holidays and decide leave requests. Admins cannot decide their own. Only the person and workspace managers can see the reason for leave.

## Notifications and alerts

The bell shows the number of unread notifications. Selecting one marks it as read and opens its task. Nobody is notified about their own action.

| Notification                                                                                                  | Who receives it              |
| ------------------------------------------------------------------------------------------------------------- | ---------------------------- |
| Assignment, reassignment, review request, changes requested, approval, points, reopening, leave decision      | The person it concerns       |
| Due soon: two or fewer scheduled working days left                                                            | Assignee                     |
| Overdue                                                                                                       | Assignee and project lead    |
| No progress: three full scheduled working days without a log, or a status, progress, checklist or file change | Assignee and project lead    |
| Review pending: one scheduled working day                                                                     | Reviewer                     |
| Task blocked                                                                                                  | Project lead                 |
| Waiting on blocked task                                                                                       | Assignee of the waiting task |

Scheduled working days exclude the weekend, holidays and the person's approved leave. Alerts cover projects in Planning or Active. They are checked at most every 15 minutes while any member has WorkSync open, and are not sent by email. Read notifications are deleted after 90 days.

## Project health

| Health    | Rule, checked in this order                                                              |
| --------- | ---------------------------------------------------------------------------------------- |
| Completed | The project's status is Completed                                                        |
| Blocked   | Every open task is blocked or waiting for another task                                   |
| Delayed   | The project deadline has passed                                                          |
| At Risk   | A task is overdue or blocked, or progress is more than 20 points behind the time elapsed |
| On Track  | None of the above                                                                        |

When every task is approved, the project is On Track with a reminder to mark it as completed. The project overview lists the reasons.

## Search

Press Ctrl+K (or Cmd+K) to find projects, modules, features, tasks, people and pages. From three characters, it also searches work logs and comments. Use the arrow keys and Enter to open a result.

## Checks

| Command                 | What it checks                                                                                                 |
| ----------------------- | -------------------------------------------------------------------------------------------------------------- |
| `npm run lint`          | Code rules                                                                                                     |
| `npm run build`         | TypeScript and the production build                                                                            |
| `npm test`              | The interface in Chrome, with simulated Supabase responses                                                     |
| `npm run test:db`       | Migrations, calculations and permissions in PostgreSQL                                                         |
| `npm run test:workflow` | The production build with a real API and database, from creating a workspace to reports and restoring a backup |

The last two need the PostgreSQL command-line tools and a **local** PostgreSQL server with pgcrypto. Set `PGHOST`, `PGPORT`, `PGUSER` and `PGPASSWORD`. They create and remove their own temporary databases and refuse to run against Supabase. The user must be able to create databases and roles. `npm run test:workflow` also needs `POSTGREST` set to the path of the [PostgREST](https://github.com/PostgREST/postgrest/releases) program. It simulates only Supabase Auth and the contents of uploaded files.
#   p r o g r e s s _ t r a c k e r  
 