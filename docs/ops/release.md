# Release

Use this runbook for final hosted release readiness and branch-protection
changes. Keep exact provider ids, secret values, account ids, and private host
values in approved operator-controlled stores, not in this file.

## Pre-Release Gate

Card-time activation has a two-release rollback gate: first deploy the
compatibility release containing migration `V20260930001000` and canonical
card-time read support, while it still rejects non-null submissions. Only then
deploy the activation release, with that compatibility release (or a newer
compatible release) as its captured rollback target. Once non-null `card_time`
records exist, never roll back to earlier code: it cannot verify those records'
fingerprints. Application rollback does not remove the nullable column.

Browser verification builds an optimized, test-only Next.js application into
`.next-browser`, then serves it on loopback through the guarded Node entry
(`scripts/node-server.mjs start`) and a disposable database. The Node ingress
contract is documented in
[the HTTP API](../spec/http-api.md#human-answer-boundary). Compilation finishes
before browser execution; the harness rebuilds before every run. `.next-browser`
must never be deployed; normal builds use `.next` and embed a disabled fixture
gate. Browser-build compilation clears the application database URL to prevent
reads from a developer database during prerendering; only the runtime server
receives the disposable database URL. The test build requires
`AGENT_OUTBOX_BROWSER_BUILD=1`, `APP_ENV=test`, and loopback HTTP base URLs.
Runtime fixture flags cannot enable fixtures in a normal production build.
`tsconfig.browser.json` keeps generated test-build types separate from `.next`.

Browser verification uses one Playwright worker to limit browser memory
pressure. This does not impose a hard memory cap on the build or server. Failed
tests retain traces, screenshots, and error context under `test-results/`;
Release Check uploads these as `release-check-browser-failures-<project>`
artifacts for seven days. Inspect the original failure artifact before rerunning
a failed gate.

Commit a new stable `package.json` version such as `0.1.0` in the release pull
request. Version `0.0.0`, prerelease versions, reused tags, uncommitted
versions, and non-`main` refs fail before deployment. The committed package
version is the single source for the numbered `v<version>` tag and GitHub
Release.

After changing the package version, run `corepack pnpm run docs:generate` and
include the generated documentation changes in the release commit. The OpenAPI
document embeds that version, and its documentation bundle hash changes with it.

Before the first public CLI release, complete these one-time Homebrew
preconditions:

- finish the repository-history review and make `conn-castle/agent-outbox`
  public so unauthenticated Homebrew clients can download GitHub release assets;
- mirror `HOMEBREW_TAP_APP_ID` and `HOMEBREW_TAP_PRIVATE_KEY` from the canonical
  `conn` / `us-east-1` SSM parameters `/conn-castle/homebrew-tap/github-app-id`
  and `/conn-castle/homebrew-tap/github-app-private-key` into repository-level
  GitHub Actions secrets (the publication job has no production environment);
  never create an independent GitHub-only value;
- confirm `conn-castle/homebrew-tap` already has both changes the first Formula
  release depends on. Its guarded auto-merge must accept the one pull request
  that adds `Formula/agent-outbox.rb` and removes `Casks/agent-outbox.rb`, then
  only `Formula/agent-outbox.rb` changes for later bumps. Its
  `tap_migrations.json` must map `agent-outbox` to
  `conn-castle/tap/agent-outbox` so Homebrew can move existing Cask installs.

The release workflow checks every uploaded asset without authentication before
it requests a tap change. A private repository therefore fails explicitly after
the verified app release is finalized and cannot publish an unusable Homebrew
formula.

After the operator chooses the exact next stable version, validate it before
capturing screenshots:

```bash
make release-preflight VERSION=<new-version>
```

The preflight fetches `main` and numbered tags, prints the working-tree package
version, the fetched `main` package version, the latest tag, and the requested
target. The target may equal the package and fetched `main` version so an
unpublished prepared release can be resumed. It rejects a target older than
either package version, not newer than the latest tag, or whose tag already
exists. Comparing against the fetched `main` revision rather than only the
working tree keeps a stale branch from preparing an older version.

Before changing `package.json`, capture the landing-page product screenshots:

```bash
make marketing
```

The command renders every asset in `marketing/screenshots.json` from the
deterministic human-review fixture inside the pinned Linux/amd64 Playwright
container. The fixture renders against a frozen reference time rather than the
wall clock, so identical code produces identical pixels on any capture date. It
writes candidates under `.agent-layer/tmp/marketing-capture/review/` and
compares decoded pixels against the committed baseline. Differences at or below
the capture tolerance (a maximum channel delta of 5 and at most 0.1% of pixels)
are discarded, so they do not create a noisy working-tree diff. Only substantive
differences are copied into `public/` and require human review. After that
review, attest the exact working-tree set and then make the matching
package-version change:

```bash
make marketing-approve VERSION=<new-version>
```

The approval command repeats the fetched-tag preflight and updates only the
manifest's hashes and release version; the regenerated PNGs are already in their
tracked final locations awaiting the release-prep commit. It must run during
release preparation, never from the production release workflow.
`make marketing-check` verifies the package version, manifest attestation, asset
inventory, and hashes without launching a browser. `make marketing-verify`
recaptures into scratch space and fails only when a substantive difference is
found, without modifying committed files. Production preparation repeats the
fast attestation check and fails before certification or deployment if stale.

Run these local gates from the repo root before a production deploy or branch
protection change:

```bash
make check
make browser
make go-check
make package-check
make marketing-check
make marketing-verify
make release-check
corepack pnpm run worker:dry-run
```

When Docker and a disposable Postgres database are available, also run:

```bash
make migration-replay
AGENT_OUTBOX_ENABLE_DATABASE_TESTS=1 DATABASE_MIGRATION_URL='postgresql://postgres:postgres@127.0.0.1:5432/agent_outbox_ci' make test-database
```

For hosted production, use operator-controlled env files:

```bash
AGENT_OUTBOX_RUNTIME_SMOKE_ENV_FILE=<production-smoke-env> make smoke-runtime
AGENT_OUTBOX_HOSTED_HEALTH_ENV_FILE=<production-health-env> make hosted-health
AGENT_OUTBOX_BILLING_SMOKE_ENV_FILE=<production-billing-env> make billing-smoke
```

### Hosted Check Results

These routine hosted checks need no personal login, purchase, production test
account, or manual evidence. `make hosted-health` runs the smoke-safe runtime
probes and `make billing-smoke` verifies hosted billing configuration.
Deterministic paid-flow behavior, including Checkout and Billing Portal session
creation, webhooks, grace state, and paid file transfers, is covered by the
hermetic suites in Release Check.

Read `make hosted-health` and `make billing-smoke` results from the JSON
summary, not the `make` exit status: GNU Make exits `2` for any failing recipe,
so it cannot distinguish a failed check from a missing operator prerequisite.
`corepack pnpm run hosted-health` and `corepack pnpm run billing-smoke` preserve
the script exit code shown below.

- Any check with status `fail` (exit `1`) blocks the release.
- `action_required: true` with no failed check (exit `2`) means a selected
  operator check is missing its prerequisite; that check is unverified until the
  prerequisite is supplied.
- `ok: true` (exit `0`) means every check that ran passed. The `not_run` list
  names what remains untested; report those checks as untested, never as passed.

Operator checks run only when explicitly selected with unquoted values in the
env file: `AGENT_OUTBOX_HOSTED_HEALTH_EVIDENCE_CHECKS` selects hosted-health
evidence markers and `AGENT_OUTBOX_BILLING_SMOKE_AUTHENTICATED=1` selects the
authenticated [billing smoke](#billing-smoke) checks. An evidence marker or
session cookie supplied without its selection fails configuration rather than
being skipped. A numbered release does not require these selections;
[owner acceptance](#owner-acceptance) decides when they are needed.

## CI Gates

`.github/workflows/release-check.yml` is the single verification workflow for
pull requests, pushes to `main`, manual dispatch, and production certification.
It defines five required checks, each once:

- `make check`
- `make go-check`
- `make release-check`
- `make browser`
- `make migration-replay`

The separate `Policy gates` check completes the required PR checks. Do not
require a status check in branch protection until a fresh or recent workflow run
confirms the exact check name is green for the current tree.

Release Check runs the complete `chromium-desktop` and `chromium-mobile`
projects in a two-project matrix on separate GitHub-hosted runners. Each runner
keeps one Playwright worker and builds its own application and disposable
migrated database. Matrix fail-fast is disabled so both projects finish and
retain their diagnostics. The single required `make browser` aggregate always
runs after the matrix and fails unless the matrix result is successful; failed,
cancelled, skipped, or missing coverage cannot certify a release. Local
`make browser` still runs both projects by default. To run one complete project
locally, use `corepack pnpm run browser --project=chromium-desktop` or
`corepack pnpm run browser --project=chromium-mobile`.

The CI matrix must include every project declared in `playwright.config.ts`.
Structural verification checks the matrix against its explicit project names and
fails when a computed or dynamic configuration prevents verifying coverage.

The `make release-check` job needs the `check` and `go-check` jobs. A first-step
guard requires both jobs to succeed. It then builds the OpenNext Cloudflare
Worker and runs it with local Wrangler on loopback. The smoke check requires
HTTP 200 and the contact page heading from Next.js on `GET /contact`. This
credential-free build exercises public Next.js routing before production
migrations. The 0% candidate smoke later exercises the production-configured
Worker, including routes through Clerk middleware.

The job also runs `make package-check marketing-verify`. Those targets and the
two prerequisite jobs cover the canonical Makefile `release-check` targets,
which standalone local `make release-check` continues to run. Production
certification also runs migration replay followed by the database verification
suite.

Release Check cancels superseded PR runs in a group per PR number. Its literal
workflow-specific prefix avoids caller-context collisions, and every non-PR run
gets a run-unique group: pushes to `main`, manual runs, and production
certification are never cancelled or replaced by concurrency. GitHub does not
guarantee group ordering, so a delayed older PR run can cancel a newer head's
run; that head's cancelled required checks fail closed and require a rerun.
Re-running jobs from an older PR run joins the same PR group and cancels the
in-progress run for the current head; this also fails closed and requires a
rerun of the current head. Consolidation and cancellation save compute, without
claiming a critical-path latency reduction.

Policy gates intentionally has no concurrency group. It evaluates approval
labels from its own triggering-event payload, and unordered cancellation could
leave an older label event's evaluation in place of a newer label-removal
evaluation.

`.github/workflows/policy-gates.yml` is a separate required PR workflow, not a
second merge phase. It fails when a pull request exceeds the megachange cap
(more than 30 non-allowlisted files or 1000 non-allowlisted lines), contains
destructive Flyway SQL, or changes the published Privacy Policy, Terms of
Service, or shared legal identity, unless a human applies the matching
human-only label through the GitHub web interface: `megachange-approved`,
`migration-destructive-approved`, or `legal-policy-approved`. Agents must never
apply those labels. Applying a label retriggers only Policy gates.

## Production Deploy

Production release is manual-only through
`.github/workflows/deploy-production.yml` and the protected `production` GitHub
environment. Dispatch it from `main` only:

```bash
gh workflow run deploy-production.yml --ref main
```

The workflow applies one serialized, publicly atomic release sequence. Schema is
forward-only infrastructure state, applied before candidate traffic and never
rolled back automatically. Every candidate migration must be compatible with the
currently live release and the candidate. A proven pre-commit failure may leave
expand migrations, inactive Worker versions, Sentry records, Actions artifacts,
and provider audit records. It may not leave candidate traffic, a published
release, a tag, public release assets, a Homebrew change, or an owned draft. The
numbered version remains reusable. After publication is proven, a failed
anonymous-download or Homebrew distribution check leaves the committed release,
tag, public assets, and any tap pull request in place and must not roll back or
delete them.

1. Validate the dispatch is the exact current `main` SHA, resolve the stable
   version from `package.json`, and require public-repository plus Homebrew tap
   access.
2. Rerun the reusable certification workflow on that SHA: `make check`,
   `make go-check`, `make release-check` (built Worker smoke, package and
   marketing verification), `make browser`, and `make migration-replay` followed
   by database verification.
3. Create or verify an ephemeral local `v<package.json version>` tag on the
   exact candidate, build the four macOS/Linux archives and `checksums.txt` with
   pinned GoReleaser, render `Formula/agent-outbox.rb` from those checksums
   through the project-owned Go renderer, require Ruby syntax and Homebrew style
   checks, and retain those exact files as the certified workflow artifact.
4. Reconcile every GitHub release sharing the proposed tag. Identify drafts by
   release ID, `target_commitish`, draft status, and an exact ownership marker
   (repository, run ID, candidate SHA, release tag, state `prepared` or
   `publishing`, and the prior SHA/version plus candidate Worker version as they
   become known). GitHub may represent a draft whose requested tag does not yet
   exist as an `untagged-*` tag; the exact ownership marker remains the source
   of truth until publication supplies the requested tag explicitly. Create or
   adopt exactly one owned draft, then upload and byte-verify every certified
   CLI archive and `checksums.txt` against that release ID before any production
   mutation. Duplicate, unowned, or conflicting same-tag state stops without
   mutation.
5. Capture the one current 100%-traffic Cloudflare Worker version and its live
   runtime release SHA, then run runtime smoke against that rollback target.
   Compare `wrangler.jsonc` `routes` and `triggers` at that live SHA with the
   candidate and fail if they differ; route or cron changes are a separate
   operator-controlled infrastructure operation, not part of an application
   release. See
   [Apply Worker routes and cron triggers](#apply-worker-routes-and-cron-triggers).
6. Build once, dry-run, and upload the Worker as an inactive version with
   `wrangler versions upload`. Bundle once, inject and upload the matching map
   to Sentry, then upload the same bytes in no-bundle mode; see
   [Sentry Source Maps](services/sentry.md#source-maps). Stamp `--tag` with the
   public `vX.Y.Z` and `--message` with `run <id> release <releaseId> <sha12>`.
   Parse and keep the uploaded version ID. Do not run `wrangler deploy` or the
   experimental trigger deployment command. `wrangler versions list` returns
   only the 10 most recent versions and has no pagination flag; if a candidate
   falls outside that window, identity recovery holds instead of guessing.
7. Validate the durable production Flyway history, apply every pending
   checked-in migration using `DATABASE_MIGRATION_URL` from the protected
   `production` GitHub environment, and validate the resulting history.
8. Create a Cloudflare deployment with the prior version at 100% and the
   candidate at 0%. Smoke the candidate through the production hostname by
   sending `Cloudflare-Workers-Version-Overrides: agent-outbox="<uuid>"` on
   every smoke request, including public pages, negative authentication probes,
   and database/log/scheduled/Sentry canaries. Prove the runtime canary SHA is
   the candidate before other probes and again at the end. HTTP canaries cover
   scheduled-handler logic but do not prove cron routing; service-binding or
   subrequest traffic may not inherit the override unless Cloudflare forwards
   it.
9. Promote the exact candidate version to 100% as a single-version deployment,
   then smoke production without an override.
10. Reverify the owned draft by release ID. Resolve the remote tag immediately
    before publication; it must be absent or still dereference to the candidate.
    Update the owned draft marker from `prepared` to `publishing`, then publish
    by release ID. Entering `publishing` is the conservative point of no
    automatic rollback. Proven GitHub publication of that release ID plus the
    dereferenced tag is the transaction commit point.
11. Download every public release asset without authentication and require byte
    identity with the certified workflow artifact.
12. Use the Homebrew tap GitHub App to open or refresh
    `bump-agent-outbox-vX.Y.Z` with the certified project-rendered
    `Formula/agent-outbox.rb`. The tap's own checks and guarded automation own
    the merge; do not merge the tap pull request manually.

The pipeline deploys only when current production is a single Worker version at
100% traffic that passes runtime smoke (step 5). During a broad production
outage, or a split/gradual rollout, it refuses to deploy; recover with the
manual rollback workflow below rather than this deploy workflow.

CLI packaging, formula rendering, Ruby syntax, and Homebrew style failures stop
the workflow before the protected production job begins. Draft creation, asset
upload/reconciliation, and repository-visibility failures also stop before any
production mutation. An `if: always()` cleanup step runs the same reconciler as
manual reconciliation. After restoring or verifying the previous Worker as a
single 100% deployment, cleanup may delete only the exact-owned `prepared`
draft. It never deletes a `publishing` or published release, never deletes an
orphan tag, and never rolls back a committed publication. Restoration always
collapses to the prior version alone at 100%; prior@100/candidate@0 is not an
acceptable terminal state. If GitHub is unreadable after publish intent, the job
stays red in hold state. Database migrations are not reversed.

Once publication is proven, production and the public GitHub release are one
committed unit. Anonymous-download verification and Homebrew tap automation run
afterward as idempotent distribution checks; their failure never rolls back or
deletes a committed release.

If the publish step cannot prove its final GitHub state, it automatically opens
one additional bounded publication recovery window. A release already proven
committed needs no mutation. Before every recovery publication mutation, it
reruns the full live runtime smoke for the exact candidate SHA (without a
version override) and re-proves the certified CLI asset inventory and bytes. A
successful recovery finishes the deploy job normally, so public CLI verification
and Homebrew distribution continue in the same workflow run. Failed smoke,
ownership or asset mismatches, permanent errors, and exhausted recovery fail the
job; cleanup and signal compensation never gain publication assets or bypass
smoke.

Within the certified artifact's seven-day retention window, choose **Re-run
failed jobs** on the original workflow run. This reuses the exact artifact and
the same run ID so the owned draft can be adopted. If that run already marked
its draft `publishing`, the re-run skips every deploy step from asset upload
through promotion; it never redeploys, reapplies migrations, or rolls back. It
reruns the post-promotion smoke and, only if it passes, re-proves the certified
assets and publishes. Do not re-dispatch the workflow or choose **Re-run all
jobs** for this recovery: a fresh build embeds a new build date and may not be
byte-identical. After artifact expiry, stop and prepare an explicit new-version
release rather than rebuilding under an existing tag.

### Reconcile an abandoned pre-commit release

Use `.github/workflows/reconcile-production-release.yml` for objective,
idempotent manual reconciliation. It shares `production-deploy` concurrency and
the protected `production` environment. Dispatch it from the current `main`:

```bash
gh workflow run reconcile-production-release.yml --ref main \
  -f release_tag=v<version> \
  -f candidate_sha=<full-certified-sha> \
  -f github_release_id=<optional-release-id> \
  -f prior_version_id=<optional-prior-worker-version-id>
```

The reconciler derives candidate SHA, original run ID, release ID, prior
SHA/version, and candidate Worker version from the owned draft marker and
Cloudflare version annotations. If the marker does not yet record a prior
identity, that identity may be derived from observed live state only when every
invariant holds: the draft is exact-owned and `prepared`, the tag is absent,
Cloudflare is readable with exactly one version at 100%, the runtime canary
returns a configured SHA that is not the candidate, and nothing indicates the
candidate is live. Optional workflow inputs are validated against that derived
state; they cannot replace missing identities. It then chooses only among: prove
committed; retry a `publishing` draft by ID when GitHub is readable and the
exact certified CLI asset inventory and bytes can be re-proved immediately
before `draft: false`; restore the previous Worker to 100%, prove that traffic
and the prior runtime SHA, re-read the exact-owned `prepared` draft, confirm the
tag is absent, delete it by ID, and prove it is gone; or hold without mutation.
Publication never sets `draft: false` without that certified-asset proof. Manual
reconciliation does not download the original workflow artifact; without those
exact files it holds rather than publishing GitHub draft bytes. Recover by
choosing **Re-run failed jobs** on the original deploy run so it reuses the
certified artifact. Ambiguous or unprovable ownership, candidate-live or
unreadable provider state, or a prior identity that cannot be proven, stops
loudly. A scheduled detector fails nonzero only for abandoned exact system-owned
markers whose owning GitHub Actions run is missing or terminal. It reports
human-authored, unowned, or malformed drafts as warnings so unrelated drafts do
not keep the schedule red. It excludes queued and in-progress runs so an active
release is not treated as abandoned. It must not join `production-deploy`
concurrency or mutate, because GitHub concurrency keeps only one pending run and
can cancel a queued human release. Its token still holds `contents: write`
because GitHub lists draft releases only to tokens with push access; with
read-only scope the detector sees no drafts and falsely passes. The workflow
contract validates the detector's effective permissions, including job-level
overrides, and limits `run` commands to `make setup` and
`node scripts/production-release.mjs detect-abandoned`.

Do not delete a release draft as part of ordinary implementation or tests, and
never delete one by tag name. An owned draft's marker is the record that
reconciliation and **Re-run failed jobs** recover from. A tag does not identify
one release: GitHub permits several drafts with the same tag name and may list a
draft whose tag does not exist yet under an `untagged-*` tag, so identify a
draft by its release ID. An owned draft that remains after the deploy run's
cleanup step and manual reconciliation is an unresolved release, not an accepted
state: it stays in place until the repository owner decides what to do with it.

The Worker upload and traffic commands fail outside the sanctioned GitHub
Actions workflows. Do not load production credentials locally to bypass them and
do not run mutating Wrangler deploy commands from an operator shell.

### Apply Worker routes and cron triggers

`wrangler versions upload` does not apply `wrangler.jsonc` `routes` or
`triggers`. An application release therefore compares those fields at the live
SHA with the candidate and stops if they differ. Changing custom domains or the
cron schedule is a separate operator-controlled infrastructure operation.

From an operator-controlled environment that maps the production Worker deploy
token into `CLOUDFLARE_API_TOKEN` (never a generic token in repo-local `.env`):

```bash
corepack pnpm exec wrangler triggers deploy \
  --name agent-outbox \
  --dry-run \
  --env-file /dev/null

corepack pnpm exec wrangler triggers deploy \
  --name agent-outbox \
  --env-file /dev/null
```

This Wrangler command is experimental and applies routes/domains and cron
triggers without `wrangler deploy` and without changing Worker traffic. Do not
run it as part of a numbered application release. After it succeeds, dispatch
`deploy-production.yml` so the application release can pass the compare-triggers
gate.

### Immutable releases

After the new flow is validated in production, an operator should enable GitHub
immutable releases in repository settings. Do not change that setting from an
agent session.

Production Flyway migration application follows the same boundary: it runs only
inside `deploy-production.yml`, after the inactive Worker version is uploaded
and before candidate traffic. Never populate a local shell from production SSM
and invoke `migration:migrate` against the durable database.

After the workflow publishes the numbered release, inspect the run and rerun
hosted runtime smoke and hosted health before broader rollout or accepting
provider-only evidence:

```bash
AGENT_OUTBOX_RUNTIME_SMOKE_ENV_FILE=<production-smoke-env> make smoke-runtime
AGENT_OUTBOX_HOSTED_HEALTH_ENV_FILE=<production-health-env> make hosted-health
```

## Homebrew CLI Publication

GoReleaser signs both macOS binaries and waits for Apple notarization before
archiving and checksumming. Configure the [signing secrets](secrets.md) before
the first numbered build. Snapshot checks need no credentials. The project-owned
`cli/internal/tools/renderformula` tool is the single formula template and
derives all four platform checksums from that exact release set. The production
workflow requires Ruby syntax, Homebrew style and audit checks before
deployment, then copies the certified formula into `conn-castle/homebrew-tap`
through a bot-authored pull request. The first Formula PR removes the old Cask
in the same change. Homebrew then moves an existing Cask install on
`brew update` only if that user already trusts the Formula or the tap; the
[README](../../README.md) gives the manual steps. After the tap workflow merges
the pull request, verify from an unauthenticated machine:

```bash
brew install conn-castle/tap/agent-outbox
agent-outbox version
```

The README, public API quickstart, and landing page must advertise this exact
verified Homebrew command. Production preparation creates the numbered GitHub
release as an owned draft and uploads and reconciles every release archive and
`checksums.txt` by release ID before production mutation. The workflow publishes
that draft by ID only after override smoke and 100% promotion prove the
candidate SHA. Keep the product-access statement accurate: both CLI installation
paths and browser-approved caller connection are public.

## Manual CLI Connect Smoke

Use isolated local config files and unique caller names when verifying the two
human-approval transports against production. These checks create caller,
credential, and audit records in the selected production account; they are
provider-wiring smoke checks, not substitutes for the hermetic CLI and browser
test suites.

Verify the loopback browser callback:

```bash
make go-build
mkdir -p .agent-layer/tmp
browser_caller="production-browser-smoke-$(date -u +%Y%m%d%H%M%S)"
browser_config=".agent-layer/tmp/${browser_caller}.json"
dist/agent-outbox --base-url https://app.agent-outbox.dev \
  --config "$browser_config" caller connect "$browser_caller"
dist/agent-outbox --base-url https://app.agent-outbox.dev \
  --config "$browser_config" --caller "$browser_caller" caller status
dist/agent-outbox --base-url https://app.agent-outbox.dev \
  --config "$browser_config" --caller "$browser_caller" \
  caller disconnect --revoke
```

The connect and revoke commands open the production approval page. Approve each
operation while signed in to the intended smoke account. Connect must return
through the loopback callback, store and activate the display-once credential,
and make `caller status` succeed before revocation.

Verify the terminal device-code fallback with a different unique caller name:

```bash
device_caller="production-device-smoke-$(date -u +%Y%m%d%H%M%S)"
device_config=".agent-layer/tmp/${device_caller}.json"
dist/agent-outbox --base-url https://app.agent-outbox.dev \
  --config "$device_config" caller connect "$device_caller" --device-code
dist/agent-outbox --base-url https://app.agent-outbox.dev \
  --config "$device_config" --caller "$device_caller" caller status
dist/agent-outbox --base-url https://app.agent-outbox.dev \
  --config "$device_config" --caller "$device_caller" \
  caller disconnect --revoke --device-code
```

Open the printed production verification URL and enter or confirm its user code
while signed in to the intended smoke account. The CLI must poll through
approval, store and activate the credential, pass `caller status`, and complete
the device-code revocation. Never record the display-once API key in smoke
evidence.

## Billing Smoke

`make billing-smoke` never charges. It is a production/provider wiring check,
not a feature-correctness test: hermetic unit, integration, and browser tests
own billing behavior. The routine run verifies hosted billing configuration and
reports the authenticated session checks and full live completion as `not_run`.

Setting `AGENT_OUTBOX_BILLING_SMOKE_AUTHENTICATED=1` in the billing smoke env
file selects authenticated no-charge checks that verify the deployed app can
reach Clerk-authenticated billing routes and create Stripe-hosted sessions with
live provider configuration. They require a valid Clerk session cookie in
`AGENT_OUTBOX_BILLING_SMOKE_COOKIE` and create hosted Checkout sessions without
completing payment. Billing Portal smoke also requires the smoke account to have
an existing Stripe customer id. A missing cookie, an invalid session, or
`active_stripe_customer_required` is reported as `action_required`, not as a
feature-test failure. When every selected check passes, the summary reports
`ok: true` without a purchase.

The command never runs full live billing completion. That separate operation
requires owner approval for:

- smoke account;
- non-charging mechanism or real charge/refund path;
- expected Stripe customer/subscription/account state afterward;
- cancellation, refund, downgrade, or accepted-persistence steps;
- secret-free evidence to retain.

## Branch Protection

Enable or change `main` branch protection only after:

- local gates and CI gate names are settled;
- hosted smoke, hosted health, and billing smoke are complete or accepted;
- any provider write set is complete and reverified;
- the exact rule is approved by the owner.

Current policy:

- require a pull request before merging;
- require branches to be up to date before merge;
- require status checks `make check`, `make go-check`, `make browser`,
  `make migration-replay`, `make release-check`, and `Policy gates`;
- require conversation resolution;
- block force pushes and branch deletion;
- leave admin enforcement disabled so the owner can override when necessary;
- keep deploy-production manual and protected by the `production` environment,
  which only allows protected branches to deploy.

After enabling, verify the rule with read-only `gh` inspection and record only
the public policy shape in docs.

## Public Legal Gate

Pull requests that change `app/privacy-policy/page.tsx`,
`app/terms-of-service/page.tsx`, or `src/components/legal/LegalDocument.tsx`
fail Policy gates until a human applies `legal-policy-approved` in GitHub.

For every public release, verify:

- `/privacy-policy`, `/terms-of-service`, and `/contact` are publicly reachable;
- the global footer links the public policies, contact path, and PolyForm
  software license;
- sign-up/sign-in and hosted billing surfaces link the Terms and Privacy Policy;
- `/contact` successfully sends support, privacy, security, abuse, copyright,
  and legal messages through the restricted Cloudflare Email Service binding to
  `contact@agent-outbox.dev` in Zoho Mail;
- the public Privacy Policy matches
  [privacy-data-inventory.md](privacy-data-inventory.md), including current
  processors and retention behavior;
- the owner has reviewed the legal identity, U.S.-only market posture,
  subscription/cancellation/refund language, support boundaries, arbitration,
  class waiver, liability cap, and software-license carveout.

## Rollback

For a bad deploy, roll back Cloudflare Worker code/config first when migrations
remain compatible. If the issue is a secret or provider configuration change,
rotate or restore at the source service, update Systems Manager Parameter Store
and the matching GitHub `production` environment secret or variable, then
redeploy through the approved workflow. Do not use raw SQL or dashboard schema
edits for rollback.

The release workflow automatically restores only Worker traffic when a failure
occurs before GitHub publication is proven; it never reverts Flyway schema
history and never deletes a `publishing` or published release. Every production
migration must therefore remain compatible with both the outgoing and incoming
Worker through expand/contract sequencing. After publication, production and the
numbered release remain together. For a problem found after a workflow
completed, inspect recent deployments read-only to identify the Cloudflare
version id for a previously tagged release:

```bash
corepack pnpm exec wrangler deployments list --name agent-outbox --env-file /dev/null
corepack pnpm exec wrangler deployments status --name agent-outbox --env-file /dev/null
```

Dispatch the protected rollback workflow; this is the only approved manual
rollback mutation:

```bash
gh workflow run rollback-production.yml --ref main \
  -f release_tag=v<version> \
  -f worker_version_id=<cloudflare-version-id>
```

The workflow resolves the expected commit from the existing numbered tag, proves
the selected Cloudflare version carries that same release tag, rolls back
through pinned Wrangler in the protected `production` environment, and accepts
the rollback only after runtime smoke confirms that exact SHA is serving. Never
run `wrangler rollback` locally.

After rollback, run hosted runtime smoke and hosted health for additional
provider evidence:

```bash
AGENT_OUTBOX_RUNTIME_SMOKE_ENV_FILE=<production-smoke-env> make smoke-runtime
AGENT_OUTBOX_HOSTED_HEALTH_ENV_FILE=<production-health-env> make hosted-health
```

To redeploy after fixing configuration or code, commit a new stable package
version through a pull request and dispatch a new numbered production release.

## Owner Acceptance

Before a broader launch, the owner must accept:

- which hosted-health operator evidence and authenticated billing smoke checks
  to select, and any that remain `action_required` or `not_run`, including full
  live billing completion;
- Sentry source-map limitation for Next-routed Worker frames (see
  [Sentry Source Maps](services/sentry.md#source-maps));
- final branch-protection and production-environment rules;
- the public legal gate and the exact legal/business commitments listed above.
