# Deploying Generation Services + the Marketplace

Written 2026-12-03 for the uncommitted work in both repos: the site (`okie-aco-site`) and the
bot (`okie-aco-mirror`). Allow 45 minutes. Pick a quiet time, not during a drop, because the bot
restarts.

**The order matters: Discord and secrets → migrations → site push → bot push.**
- The site's CI refuses to deploy while prod has unapplied migrations, so they go first.
- The new bot calls `/api/bot/tick` every 5 minutes, which only the new site has. That's why the
  bot goes last.

| What ships | Where |
| --- | --- |
| Generation services: a request form on the Profiles page, plus the `/dashboard/services` queue for the Services role | site |
| Marketplace: `/dashboard/marketplace`, with a **Selling** tab for the Team role | site |
| Marketplace and generation fees on the dashboard's Charges list and `/admin/charges` | site |
| Privacy page update (dated 3 December 2026) | site |
| 5 migrations, all additive | site |
| Syncs the Services and Team roles to the site; ticks the site every 5 min (last-call posts, order-email reads, 14-day card erasure) | bot |
| New Cloud Run secrets: `DISCORD_MARKETPLACE_WEBHOOK_URL` (new) and `DISCORD_BOT_TOKEN` (already exists; it's the bot's) | Cloud Run |

---

## 0. Before you start

- [x] Typecheck, lint and tests pass locally. Checked 2026-12-03: 1123 of 1123 tests, 0 lint errors.
- [ ] Nothing is dropping right now.
- [ ] Open PowerShell in `F:\Code\okie-aco-site` and make sure gcloud is on your personal account:

```powershell
gcloud config configurations activate okie
```

```powershell
gcloud config list
```

`account` must be your personal account and `project` must be `okie-aco`. If it shows the work
account, switch with `gcloud config set account <your personal account>`.

## 1. Discord: the #marketplace channel and its webhook

1. Create a text channel **#marketplace** that members can read. Only the bot posts there.
2. Open Channel settings → Integrations → Webhooks → **New Webhook**. Name it `Okie ACO` and use
   the logo as its avatar.
3. Press **Copy Webhook URL** and keep it for step 3a. Don't paste it anywhere else.

## 2. Back up the database

```powershell
gcloud sql backups create --instance=okie-pg --project=okie-aco --description="before gen-services-marketplace"
```

When it finishes (a minute or two), this should show it as `SUCCESSFUL`:

```powershell
gcloud sql backups list --instance=okie-pg --project=okie-aco --limit=1
```

## 3. Secrets

**3a.** Store the webhook. Paste the lines below as one block; the URL is prompted for, so it
stays out of your shell history:

```powershell
$hook = Read-Host "Paste the #marketplace webhook URL"
$file = New-TemporaryFile
[IO.File]::WriteAllText($file.FullName, $hook.Trim())
gcloud secrets create DISCORD_MARKETPLACE_WEBHOOK_URL --project=okie-aco --replication-policy=automatic --data-file="$($file.FullName)"
Remove-Item $file; Remove-Variable hook, file
```

If it says the secret already exists (for example, `setup.sh secrets` made an empty one), run the
same block with `gcloud secrets versions add DISCORD_MARKETPLACE_WEBHOOK_URL --project=okie-aco --data-file=...`
in place of the `create` line.

**3b.** Check that the bot token secret has a version. The bot already reads it at every start.

```powershell
gcloud secrets versions list DISCORD_BOT_TOKEN --project=okie-aco --limit=1
```

You should see one `enabled` version.

**3c.** Hand both secrets to the site. `--update-secrets` merges, so every other setting on the
service stays as it is.

```powershell
gcloud run services update okie-aco-site --project=okie-aco --region=us-central1 --update-secrets="DISCORD_MARKETPLACE_WEBHOOK_URL=DISCORD_MARKETPLACE_WEBHOOK_URL:latest,DISCORD_BOT_TOKEN=DISCORD_BOT_TOKEN:latest"
```

- This rolls a new revision of the code that's already live; the old code ignores the two
  secrets.
- If the command fails, the old revision keeps serving. A failure usually means a secret has no
  version.
- The runtime account (`okie-run@`) already has project-wide secret access, so no permission
  grant is needed.

> ⚠️ **Don't use `infra/setup.sh deploy` for this.** Its `--set-secrets` and `--set-env-vars`
> replace the whole service config. That would wipe `AUTH_URL`, `ADMIN_DISCORD_IDS`, the Discord
> ids and the other values you set by hand.

## 4. Apply the migrations to prod

**Terminal 1:** start the proxy and leave it running until "ready for new connections":

```powershell
& "F:\Cloud SQL Proxy\cloud-sql-proxy.exe" --gcloud-auth okie-aco:us-central1:okie-pg --port 5433
```

`--gcloud-auth` is required on this PC; without it the proxy exits with a 403.

**Terminal 2**, in `F:\Code\okie-aco-site`. First point this session at prod through the proxy.
Nothing is written to `.env`.

```powershell
$env:DATABASE_URL = (gcloud secrets versions access latest --secret=DATABASE_URL --project=okie-aco) -replace '@localhost/okie\?host=[^&]*', '@127.0.0.1:5433/okie' -replace '&connection_limit=\d+', ''
```

```powershell
npx prisma migrate status
```

It should list exactly these five as not yet applied:

1. `20261203200227_gen_services_marketplace`
2. `20261203233000_market_order_tracking`
3. `20261204050000_market_listing_set`
4. `20261204060000_market_claim_buyer_paid`
5. `20261204070000_market_claim_live_listing`

If `20261201120000_raffle_pas_fee` is listed too, that's fine: it's applied first. Anything else
listed, or a schema drift warning, means **stop** and send me the output.

Apply them, check, and clear the variable:

```powershell
npx prisma migrate deploy
```

```powershell
npx prisma migrate status
```

```powershell
Remove-Item Env:DATABASE_URL
```

The second `status` should say **Database schema is up to date!**

Then **press Ctrl+C in terminal 1** to stop the proxy. While it runs, anything that reads a
`5433` URL from `.env` (dev server, tests) is talking to prod.

The live site keeps working while this happens. The migrations only add things: new tables,
columns, enum values and one index.

## 5. Ship the site

1. In GitHub Desktop, open `okie-aco-site`. You should see 15 modified files plus the new ones:
   the 5 migration folders, the marketplace/services/staff code, tests, and `scripts/demo-data.ts`.
2. **Untick `docs/`.** This repo is public, and the guides and this runbook don't belong in it.
3. Commit to `main`, with a message like *Add Generation Services and the Marketplace*. Then
   **Push origin**.
4. Watch <https://github.com/CarterDennis98/okie-aco-site/actions>. The **Deploy site** run goes
   test → migrations → deploy and takes about 10–15 min. Its last step checks
   `https://okie-aco.com/api/health`.
   - **"Cloud SQL has unapplied migrations"**: step 4 didn't finish. Redo it, then press
     **Re-run failed jobs**.
   - **The test job fails**: nothing was deployed. The old code runs fine against the new
     schema. Send me the log.

## 6. Check the site

Signed in on okie-aco.com:

- [ ] The dashboard nav has **Marketplace**, and the Profiles page has **Generation services** at the
  bottom.
- [ ] As admin, or with the Services role: **Services** is in the dashboard nav, and it opens the queue.
- [ ] As admin, or with the Team role: the Marketplace has a **Selling** tab.
- [ ] Save your payment info. It's the same info on the Selling tab and the Services page.
- [ ] If you'll sell, connect your inboxes (up to ten). **Connect** tests the login, **Update tracking**
  does the first real read for orders, and **Fetch orders** looks for new wins to list.
- [ ] Optional end-to-end test: list one win with a far deadline and check that #marketplace got the
  post. Then press **Take down** and delete the post.

For other people, the Services and Team roles reach the site when the new bot starts (step 7) or
when they next sign in.

## 7. Ship the bot

Not during a drop: the restart misses a few seconds of mirroring.

1. In GitHub Desktop, open `okie-aco-mirror`. There are 3 modified files (`src/config.js`,
   `src/events/ready.js`, `src/mirror/runnerRoles.js`) and 2 new ones (`src/mirror/siteTick.js`,
   `src/mirror/siteTick.test.js`).
2. Commit, with a message like *Sync staff roles and tick the site every 5 minutes*, then **Push**.
3. Watch <https://github.com/CarterDennis98/okie-aco-mirror/actions>. The deploy job should finish
   with `service : active`.
4. The first tick lands a minute after the bot is up, then one every 5 minutes. To see them:

```powershell
gcloud logging read 'resource.type="cloud_run_revision" AND resource.labels.service_name="okie-aco-site" AND httpRequest.requestUrl:"/api/bot/tick"' --project=okie-aco --freshness=15m --limit=5 --format="table(timestamp,httpRequest.status)"
```

You should see status `200`. A `401` means the bot's `BOT_INGEST_TOKEN` doesn't match the site's.

The bot needs no new settings: it reuses `SITE_API_URL` and `BOT_INGEST_TOKEN`, and the role ids
are in its code.

## 8. Tell people

- [ ] **Privacy update.** The privacy page promises that changes are announced in Discord. Here's a
  draft:

  > 📄 We've updated the privacy page (3 Dec) for two new features. **Generation services**: we
  > keep your request, any Target logins made for you are encrypted, and the site never asks for
  > your Apple ID. **Marketplace**: claiming a win shares the checkout details you pick with that
  > one seller until it's ordered. Sellers' Target and Pokémon Center order emails are read to
  > track orders. Full details: https://okie-aco.com/privacy

- [ ] **Member guide.** Post `docs/guides/Okie-ACO-Member-Guide.pdf` for members.
- [ ] **Team guide.** Share `docs/guides/Okie-ACO-Team-Guide.pdf` with the Team and Services roles.
- [ ] **Team setup.** Each seller and staffer saves their payment info, and each seller connects
  the inboxes their wins and order emails land in.

---

## If something goes wrong

**Site.** Move traffic back to the revision that was serving before your push. That's the
revision step 3c made, not the one CI just deployed.

```powershell
gcloud run revisions list --service=okie-aco-site --project=okie-aco --region=us-central1 --limit=5
```

```powershell
gcloud run services update-traffic okie-aco-site --project=okie-aco --region=us-central1 --to-revisions=REVISION_NAME=100
```

Leave the migrations alone: the old code doesn't mind them. To go forward again, run the same
command with `--to-latest` in place of `--to-revisions=...`.

**Bot.** Revert the commit in GitHub Desktop and push. CI redeploys the old code.

**Database.** The step 2 backup is a last resort only: restoring it overwrites everything written
since.

## Don't

- Don't run `infra/setup.sh deploy` or `infra/deploy-bot.sh` by hand. CI deploys both.
- Don't run `scripts/demo-data.ts` against prod. Its guard refuses anything but a local database
  anyway.
- Don't leave the Cloud SQL proxy running.
