# Deploying WorkSync

WorkSync is a static site on Cloudflare Pages that talks directly to a Supabase project. There is no server to run, and both services have a free plan that is enough for a small team.

You need a Supabase account, a Cloudflare account, Node 22.22 or later, and an SMTP account for sign-up emails (see step 2).

## 1. Create the database

1. Create a project at [supabase.com](https://supabase.com/dashboard). Choose the region closest to your team and save the database password.
2. Apply the ten files in [supabase/migrations](supabase/migrations) in filename order, using one of these methods.

**SQL Editor:** Open each file, paste its contents into a new query and run it. Every file is one transaction, so a failed file changes nothing.

**Supabase CLI:** Run these commands from the project folder:

```bash
npx supabase init
npx supabase link --project-ref YOUR_PROJECT_REF
npx supabase db push
```

Stay with the method you start with. The CLI does not know about files that were run in the SQL Editor and would try to apply them again.

The migrations create the tables, permissions, functions and three private storage buckets: `avatars`, `task-files` and `work-screenshots`. Do not run anything from `supabase/tests` on a Supabase project.

## 2. Set up sign-in

In **Authentication**:

1. Keep email and password sign-in and email confirmation turned on.
2. Set **Site URL** to the address of your site, such as `https://worksync.pages.dev`. You can come back to this after step 3.
3. Add these **Redirect URLs**, and the same three on `http://localhost:5173` if you develop locally:
   - `https://worksync.pages.dev/`
   - `https://worksync.pages.dev/invite`
   - `https://worksync.pages.dev/reset-password`
4. Add your SMTP provider under **SMTP Settings**. Without it, Supabase sends email **only to members of your Supabase organization's team, two messages an hour**, so invited colleagues cannot confirm their accounts. With your own SMTP provider the starting limit is 30 an hour. ([Supabase: custom SMTP](https://supabase.com/docs/guides/auth/auth-smtp))

Keep the default confirmation and recovery links in the email templates.

## 3. Publish the site

Copy the **Project URL** and the **publishable key** (`sb_publishable_…`) from the Supabase project's API settings. Never use a secret or `service_role` key: anything given to the site is public.

### From a Git repository

1. Push the project to GitHub or GitLab. `.gitignore` already excludes local passwords and environment files.
2. In Cloudflare, create a **Pages** project from the repository.
3. Use these build settings:

| Setting                         | Value                |
| ------------------------------- | -------------------- |
| Build command                   | `npm run build`      |
| Output directory                | `dist`               |
| `VITE_SUPABASE_URL`             | Your project URL     |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Your publishable key |

The Node version comes from `.node-version`. The two variables are read during the build, so deploy again after changing them.

### Without a Git repository

Copy `.env.example` to `.env.local`, fill in the two values, then run:

```bash
npm ci
npm run build
npx wrangler pages deploy dist --project-name worksync
```

### After the first deployment

1. Set the Supabase Site URL and Redirect URLs to the real address.
2. Create the first account, confirm the email and create the workspace. The person who creates it is its owner.
3. Open `/reports` directly and reload it, to confirm that page addresses work.
4. Send one invitation to a colleague, to confirm that email arrives.

Preview deployments use the same variables, so they connect to your live database unless you set different values for the Preview environment.

## Page addresses and headers

- **Routing:** Cloudflare Pages serves `index.html` for any unknown address when the site has no `404.html` at the top level. WorkSync relies on this, so do not add a top-level `404.html` or a `/* /index.html 200` redirect. ([Cloudflare: serving pages](https://developers.cloudflare.com/pages/configuration/serving-pages/))
- **Missing files:** [public/assets/404.html](public/assets/404.html) makes an outdated script address return a 404 instead of the app's page.
- **Security headers:** [public/_headers](public/_headers) allows connections only to `https://*.supabase.co`. If you use a custom Supabase domain, add it to `connect-src`.

On another host, route unknown addresses to `index.html` and copy the same headers.

## Free plan limits

| Service          | Limit                                          | What it means here                                                                                       |
| ---------------- | ---------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Supabase         | 500 MB database                                | Mostly text, so this lasts a small team a long time                                                      |
| Supabase         | 5 GB of downloads a month                      | WorkSync checks for changes every 30 seconds with a tiny request and reloads data when something changed |
| Supabase         | Paused after about a week of low activity      | Restore it from the dashboard. Long holidays can trigger this                                            |
| Supabase         | No automatic backups                           | Follow the backup steps below                                                                            |
| Cloudflare Pages | 500 builds a month, 25 MB a file, 20,000 files | Far above what this site uses                                                                            |

Limits can change: see [Supabase pricing](https://supabase.com/pricing) and [Pages limits](https://developers.cloudflare.com/pages/platform/limits/). Task files (10 MB each) and screenshots (5 MB each) are the most likely to use up storage and downloads.

No scheduled jobs are needed. Deadline and no-progress alerts are created when any member has WorkSync open, at most every 15 minutes, so nobody receives them while the whole team is away.

## Updating

1. Back up the database.
2. Apply any new migration files, in order.
3. Deploy the site.

Apply migrations first, because the new site may need them. To undo a site release, use **Rollback** on the Pages deployment. Database changes are not undone by a rollback.

## Backup

Take a backup every week and before each update. You need the [Supabase CLI](https://supabase.com/docs/guides/local-development/cli/getting-started) and Docker. Get the connection string from **Connect** in the Supabase dashboard, and use the **Session pooler** string if your network has no IPv6.

```bash
npx supabase db dump --remote="CONNECTION_STRING" -f data.sql --use-copy --data-only -x "storage.buckets" -x "storage.buckets_vectors" -x "storage.vector_indexes"
```

Keep `data.sql` together with a copy of `supabase/migrations` from the same version. It contains accounts, password hashes and all workspace data, so store it encrypted and never commit it.

The database backup does **not** include uploaded files. Copy them separately:

```bash
npx supabase storage cp -r ss:///avatars backup/avatars
npx supabase storage cp -r ss:///task-files backup/task-files
npx supabase storage cp -r ss:///work-screenshots backup/work-screenshots
```

If the CLI asks for it, add `--experimental`. Also write down the sign-in, SMTP and API settings, which are not in either backup.

## Restore

Restore into a **new, empty** Supabase project, never over one in use.

1. Apply the migrations, as in step 1. This recreates the permissions, the sign-up trigger, and the storage buckets and their rules, which a data backup does not contain.
2. Load the data with `psql`:

```bash
psql --single-transaction --variable ON_ERROR_STOP=1 --command "SET session_replication_role = replica" --file data.sql --dbname "NEW_CONNECTION_STRING"
```

3. Link the CLI to the new project and upload each folder, for example `npx supabase storage cp -r backup/avatars ss:///avatars`. Check that a few files open in the app. The paths inside each bucket must match the originals.
4. Repeat step 2 of this guide for the sign-in settings.
5. Change the two variables in Cloudflare Pages and deploy again. Everyone has to sign in again with their existing password.

Practise this once before you depend on it. More detail: [Supabase backup and restore](https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore).

## Troubleshooting

| Problem                                    | Likely cause                                                                |
| ------------------------------------------ | --------------------------------------------------------------------------- |
| The page only says “Connect Supabase”      | The two variables were missing during the build. Add them and deploy again  |
| No confirmation email                      | SMTP is not set up, or its limit was reached                                |
| Email link opens the wrong site            | Site URL or Redirect URLs do not match the site address                     |
| "Could not reach the server" on every page | The Supabase project is paused, or its address is not allowed in `_headers` |
| "Could not find the function…"             | A migration has not been applied                                            |
