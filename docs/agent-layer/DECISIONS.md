# Decisions

Note: This is an agent-layer memory file. It is primarily for agent use.

## Purpose
Record otherwise-lost rationale that materially constrains future work. Current architecture belongs in repository documentation; enforceable behavior belongs in code, tests, schemas, or configuration. Add an entry only when its future-guiding rationale cannot be recovered from those canonical sources. Importance alone does not justify duplicating a decision; omit routine choices and standard best practices.

## Format
- Keep entries brief and durable (avoid restating obvious defaults).
- Keep the oldest decisions near the top and add new entries at the bottom.
- Insert entries under `<!-- ENTRIES START -->`.
- Line 1 starts with `- Decision YYYY-MM-DD <id>:` and a short title.
- Lines 2–4 are indented by **4 spaces** and use `Key: Value`.
- Keep **exactly one blank line** between entries.
- If a decision is superseded, replace the old entry with the new one. Fold the old entry's tradeoff context into the new entry's `Reason` field when it is still valuable, then remove the old entry.
- Periodically consolidate: remove entries that are now self-evident from the codebase (the decision is embodied in code, tests, or docs and a reader would learn it without the log). When removing, verify the tradeoff information is not uniquely preserved in the log.

### Entry template
```text
- Decision YYYY-MM-DD short-slug: Short title
    Decision: <what was chosen>
    Reason: <why it was chosen>
    Tradeoffs: <what is gained and what is lost>
```

## Decision Log

<!-- ENTRIES START -->
- Decision 2026-06-30 worker-scheduled-wrapper: Use a Worker wrapper for cron events
    Decision: `wrangler.jsonc` points at `worker/entry.mjs`, which delegates HTTP traffic to OpenNext's generated `.open-next/worker.js` and owns the Worker `scheduled` handler.
    Reason: The OpenNext Cloudflare template generates a `fetch` entrypoint but no project-owned `scheduled` export, while hosted cleanup will need a durable Worker cron hook.
    Tradeoffs: The wrapper adds one maintained file around generated output, but preserves OpenNext HTTP behavior and makes cron handling durable and testable.

- Decision 2026-06-30 app-ci-platform-split: Keep platform verification out of app CI
    Decision: `make check` and app tests verify the Next.js app only; Cloudflare/OpenNext/Wrangler verification belongs in later deployment/release work.
    Reason: App CI should fail for app defects, not deployment adapter installation, local Worker emulation, or Cloudflare credential/tooling issues.
    Tradeoffs: Platform regressions require a separate release/ops check, but normal development and CI stay provider-credential-free and platform-independent.

- Decision 2026-06-30 self-hosted-paid-profile-limits: Reuse paid limits profile for self-hosted mode
    Decision: Self-hosted/non-hosted operation maps to the hosted paid limits profile without Stripe billing state instead of adding a separate self-hosted limits surface.
    Reason: Self-hosting is a byproduct of the public repository, not a product goal, and a dedicated self-hosting limits model would add confusing code paths before real need exists.
    Tradeoffs: Self-hosted defaults inherit paid-tier storage/runtime behavior rather than removing product caps entirely, but the codebase stays simpler and hosted behavior remains canonical.

- Decision 2026-06-30 host-agnostic-flyway-migrations: Use Flyway for Postgres migrations
    Decision: `db/migrations/` is the canonical schema source and Flyway runs hand-authored PostgreSQL SQL against normal Postgres URLs; provider CLIs are not migration authorities.
    Reason: The schema must run on raw Postgres containers, Supabase, Neon, Aurora, and similar providers without binding migration history to one host.
    Tradeoffs: This adds a Dockerized Flyway tool boundary, but gives provider portability, checksum validation, and raw Postgres CI replay.

- Decision 2026-07-02 caller-connect-control-plane-lifecycle: Use standards-timed display-once connect codes with bounded transient state
    Decision: Browser setup codes and device/user codes expire after 10 minutes; device polling uses a 5-second interval; setup/device/user codes are stored only as keyed HMAC-SHA256 digests; connect start, poll, and exchange routes are DB-rate-limited at 30 per trusted client IP per UTC minute; connect approvals are limited at 30 per account per UTC minute; cleanup prunes terminal and long-expired setup rows after 7 days, preserves rotate pending replacement setup rows, and reclaims connect callers that never activated and have no audit/input/output history after the same 7-day window.
    Reason: RFC 6749 recommends short-lived single-use authorization codes with a 10-minute maximum, RFC 8628 defines device-code `expires_in` plus a 5-second default poll interval, and abandoned connect metadata needs bounded retention without deleting activated or audit-meaningful caller identity.
    Tradeoffs: Setup remains simple and standards-aligned, and abandoned setup/caller metadata is bounded; a lost display-once credential response still requires a new human-approved connect/rotate flow rather than replaying plaintext secret material.

- Decision 2026-07-02 caller-rotate-two-phase-activation: Activate replacement keys only after local storage succeeds
    Decision: Human-approved rotate exchange creates a `pending_activation` replacement key that cannot authenticate data-plane requests; the old active key is revoked only after the CLI stores the replacement locally and calls rotate activate, while rotate abort expires the pending key and leaves the old key active.
    Reason: Rotation must recover from local secure-storage failure without locking out the caller, and a stolen active caller key must not be sufficient to rotate or revoke credentials.
    Tradeoffs: Rotation has one extra activation round trip, but avoids both premature old-key revocation and pending-key data-plane access.

- Decision 2026-07-02 caller-connect-two-phase-activation: Activate connect keys only after local storage succeeds
    Decision: Human-approved connect exchange (browser exchange and device poll) returns a `pending_activation` display-once key plus `setup_request_id` in the response body; `connect/activate` marks the key active only after the CLI stores it locally, and `connect/abort` expires the pending key so no active hosted key is stranded. Mirrors `caller-rotate-two-phase-activation`.
    Reason: Connect must recover from local secure-storage failure without stranding an active, unrecoverable hosted credential; the exchange body carries `setup_request_id` (unlike rotate) because the connect device flow has no separate exchange step to return it.
    Tradeoffs: Connect gains failure-safe activation at the cost of one extra activation round trip and a pending key that cannot access the data plane until it is activated.

- Decision 2026-07-03 connect-deny-preview-unscoped: Connect deny/preview is bearer-capability, not account-scoped
    Decision: Connect setup-request deny/preview (`denySetupRequestStatement`, `getConnect*ApprovalPreview` in src/server/caller-connect.ts) is authorized by possession of the unguessable UUIDv4 approval link, not by account ownership; rotate/revoke deny/preview stay account-scoped (`EXISTS (... callers WHERE caller.account_id = ...)`).
    Reason: A new connect request has no owning account until approved, so authority follows possession of the link (device-flow bearer-capability norm), whereas rotate/revoke act on an existing account-owned caller.
    Tradeoffs: Bounded exposure of an unclaimed ~10-minute request identified by a UUIDv4, in exchange for not forcing premature account ownership onto connect; the connect-vs-rotate/revoke asymmetry is intentional, not a missing scope check.

- Decision 2026-07-04 hosted-security-fail-closed-cloudflare-ip: Fail closed and trust Cloudflare client IPs
    Decision: Hosted production protected routes fail closed when Clerk configuration is incomplete, except explicit test fixture bypasses; connect, rotate, and revoke per-IP rate limits trust only `CF-Connecting-IP`, and missing trusted IP fails loud instead of falling back to `X-Forwarded-For`.
    Reason: Agent Outbox's hosted path is Cloudflare/OpenNext, so the security boundary should use Cloudflare's client-IP header and avoid accepting spoofable generic proxy headers or silently exposing protected routes during auth misconfiguration.
    Tradeoffs: This is the smallest safe hosted policy and is easy to test, but non-Cloudflare self-hosters need an explicit future proxy policy before relying on forwarded headers.

- Decision 2026-07-04 caller-runtime-throttles-paid-monthly-disabled: Keep paid monthly quota disabled while enforcing data-plane bursts
    Decision: Hosted paid and self-hosted profiles keep the monthly caller API request quota disabled, while input send/replace, input delete, and raw output file downloads use per-account UTC-minute runtime throttles across all profiles.
    Reason: Paid/self-hosted callers should not hit monthly cleanup-blocking request caps, but burst protection still needs to cover data-plane writes, cleanup deletes, and raw byte downloads.
    Tradeoffs: Paid/self-hosted accounts can make unlimited monthly caller API requests, but bursty traffic is still denied temporarily by operation-specific minute windows.

- Decision 2026-07-06 stripe-setup-key-not-runtime: Keep Stripe setup and runtime keys separate
    Decision: Use a setup-only live Stripe key for creating products, prices, Customer Portal configuration, and webhook endpoints; do not store that key as the app's production `STRIPE_SECRET_KEY`.
    Reason: Setup credentials need broader resource-management permissions than production checkout and portal requests, so reusing one key would unnecessarily widen runtime authority.
    Tradeoffs: Operators must manage separate setup and runtime credentials, but the production Worker keeps narrower Stripe permissions.

- Decision 2026-07-07 client-events-narrow-signal-scope: Keep client events allowlisted with explicit producers and server-derived categories
    Decision: Browser code emits client, hydration, and named GitHub sign-in launch failures; canonical human server-action outcomes emit human-action and file-upload failures. The server derives categories from the allowlisted name, distinguishes `browser` from `server_action`, and permits one low-trust GitHub launch capture attempt per Worker isolate per minute across all names. `ui_state_inconsistent` remains allowlisted but unwired.
    Reason: GitHub launch failures can resolve without throwing and need an operator-visible group, but the public endpoint is forgeable; canonical name mapping prevents client-controlled routing, and a time-bounded global limiter prevents attacker-selected names from permanently suppressing one operation or creating an unlimited Sentry and error-alert ingest path.
    Tradeoffs: Further launch failures within the minute remain warning logs and do not increment Sentry; a forged event can briefly suppress capture in one isolate, but later genuine failures become eligible again.

- Decision 2026-08-29 publicly-atomic-release: Fail pre-commit releases without user-visible residue
    Decision: Production releases are one publicly atomic transaction identified by GitHub release ID. Certify the exact `main` SHA; create or adopt one owned draft; byte-verify CLI assets against that ID; upload an inactive Worker version; apply forward-only migrations; smoke the candidate at 0% through `Cloudflare-Workers-Version-Overrides` on the production hostname; promote it; mark the draft `publishing`; then publish by release ID. Publication, including reconcile retry of a `publishing` draft, re-proves certified CLI inventory and bytes immediately before `draft: false`. Artifact-less reconciliation holds rather than publishing GitHub draft bytes; recover with Re-run failed jobs on the original deploy so it reuses the certified artifact. Proven publication plus the numbered tag is the commit point. A proven pre-commit failure restores the previous Worker to 100% and deletes only that run's owned `prepared` draft. A `publishing` or published release is never automatically deleted or rolled back. Manual reconciliation under `production-deploy` is the mutating recovery path; scheduled detection is non-mutating.
    Reason: GitHub permits multiple drafts with the same tag name, so tag lookup is not a unique identity. `wrangler deploy` cannot stage a 0% candidate, while versions upload plus version overrides can smoke through the production hostname without preview URLs. The 2026-08-28 repair-oriented saga left unowned drafts, used tag-oriented lookup, and retained ambiguous outcomes for a separate repair publisher; that failed in run `33196586800` and left orphan draft `378670392` beside the later published `v0.2.7`.
    Tradeoffs: Inactive Worker versions, compatible expand migrations, Sentry records, Actions artifacts, and provider audit residue may remain after a pre-commit failure, but users never see candidate traffic, a tag, a published release, public assets, a Homebrew change, or an owned draft, and the numbered version stays reusable. Hold state after a lost publish requires an operator, and route/cron changes are blocked from the application release.

- Decision 2026-07-11 privileged-migration-owner-runtime-role-split: Keep migration ownership privileged and runtime access restricted
    Decision: `DATABASE_MIGRATION_URL` uses a superuser or `BYPASSRLS` migration owner; application traffic uses the separate non-superuser, non-`BYPASSRLS` `agent_outbox_app` role.
    Reason: Security-definer bootstrap and maintenance functions operate over forced-Row-Level-Security tables, while the runtime boundary must remain least-privileged; PostgreSQL 17 creator/admin membership with `set_option=false` is baseline ownership metadata, not test leakage.
    Tradeoffs: Local migration/database tests require a privileged disposable connection matching CI, but runtime credentials cannot bypass Row-Level Security and tests fail loudly when the roles are conflated.

- Decision 2026-08-12 database-parity-runs-full-root-suite: Discover every root test file in database parity checks
    Decision: The canonical `make test-database` command runs every `tests/*.test.mjs` file serially in local, CI, and release-check database environments.
    Reason: A new database-gated root test must automatically receive migrated-Postgres coverage; one Make target keeps the local and workflow boundary identical.
    Tradeoffs: Migration-replay jobs repeat credential-free coverage and run new root tests serially, but cannot silently omit database-gated tests or drift from the canonical command.

- Decision 2026-08-14 perimeter-source-license: Permit internal commercial use while prohibiting competing products
    Decision: License Agent Outbox source under PolyForm Perimeter License 1.0.1, allowing internal use and modification, including commercial internal operations, while prohibiting providing others a product that competes with Agent Outbox, including a competing hosted service.
    Reason: Nick selected this boundary so individuals and companies can adapt Agent Outbox for their own operations without enabling competing products or hosted services.
    Tradeoffs: Commercial internal operation is allowed, but the source license cannot be used to provide others a competing product; access to hosted free and paid services remains governed by the Terms and plan limits.

- Decision 2026-08-20 human-only-pr-policy-gates: Enforce human-only PR labels without a merge-CI phase
    Decision: Policy gates run in a dedicated PR workflow for megachange, destructive migrations, and public legal-policy changes. Agents must never apply `megachange-approved`, `migration-destructive-approved`, or `legal-policy-approved`. There is no `ready-for-merge` label or second merge-CI phase.
    Reason: Ordinary PR CI already covers the full verification surface, so a label-gated merge phase would add delay without a faster inner loop. Human-only labels still need a required check that fails until a person applies them in GitHub.
    Tradeoffs: Applying an approval label retriggers only Policy gates, not the heavier CI jobs; a real-user-journey certification gate is deferred until that harness exists.

- Decision 2026-08-21 public-website-app-subdomain: Keep marketing on the apex and the app on the app subdomain
    Decision: `https://agent-outbox.dev` is the public landing/docs origin. `https://app.agent-outbox.dev` remains the human app and caller API origin. Do not serve the app under `/app` on the apex.
    Reason: The landing page must be the googled root URL, while the caller API, CLI default, Clerk session cookies, and existing production origin already use the app subdomain.
    Tradeoffs: One Worker still serves both hostnames, so host redirects and nav links have to stay aligned; this avoids a breaking API origin change and keeps auth cookies off the marketing site.

- Decision 2026-08-22 release-marketing-screenshot-attestation: Recapture and approve landing screenshots before every version bump
    Decision: `marketing/screenshots.json` is the canonical inventory for landing-page product screenshots and records the release version, capture route and viewport, and approved SHA-256. Release preparation first fetches numbered tags and rejects a target older than the package or fetched `main` version, not newer than the latest tag, or whose tag exists. Equality with the package and `main` version is allowed so an unpublished prepared release can be resumed. It then regenerates candidate images from the deterministic human-review fixture using a pinned Linux/amd64 Playwright container. A pixel tolerance gate discards insignificant raster drift and copies only substantive candidates into `public/` for review. Only comparison evidence is temporary. Release verification recaptures and compares without modifying committed files, while production preparation fails fast on a stale version or substantive pixel difference.
    Reason: Real product screenshots are release material and substantive changes must be intentionally reviewed, but rasterizer drift must not manufacture meaningless binary changes. The gate allows a maximum channel delta of 5 across at most 0.1% of pixels, while the pinned rasterizer keeps local Apple Silicon and Linux CI evidence comparable.
    Tradeoffs: Screenshot verification adds a Docker-backed Playwright capture to release certification and an explicit human checkpoint when substantive differences occur; insignificant PNG drift is intentionally not preserved in the release diff.

- Decision 2026-08-25 ssm-canonical-secret-authority: Make SSM the canonical project secret store
    Decision: AWS Systems Manager Parameter Store under the Agent Outbox prefixes is authoritative for all managed, recoverable secrets and environment-owned provider configuration. Provider-issued values are written to SSM before downstream GitHub, Cloudflare, or service-native runtime copies; approved local operator tooling may inject narrow non-mutating SSM sets directly into child processes using AWS SSO profile `conn` without plaintext caches. Production migration credentials are available only to the protected GitHub Actions release path.
    Reason: Recovery-only mirrors allow runtime and deployment stores to drift while leaving operators uncertain which copy is correct; a readable canonical store makes rotation, restoration, and local diagnostics deterministic.
    Tradeoffs: Normal deploys retain downstream copies and do not depend on AWS availability, so rotations must update SSM first and then reconcile every consumer; display-once caller API keys remain intentionally unrecoverable and are rotated instead.

- Decision 2026-08-28 cli-owner-only-credential-file: Store CLI caller credentials in one owner-only file
    Decision: Store display-once caller API keys in `credentials.json` beside the selected CLI config, written atomically with mode `0600` inside an owner-only default config directory. Do not use an operating-system keyring, generate a separate encryption key, or retain migration and compatibility code for the unreleased keyring-backed format. `AGENT_OUTBOX_API_KEY` remains an explicit environment/secret-manager override.
    Reason: A self-encrypted file still requires a reliably stored master key, while desktop keyring behavior varies across Linux distributions, display servers, SSH sessions, containers, and macOS environments. A single protected file has no runtime service dependency and gives every supported installation the same observable behavior.
    Tradeoffs: The credential is protected by filesystem ownership and permissions rather than encryption at rest; users who require an external secret manager can inject the key through the environment. This pre-user cutover intentionally does not recover or migrate credentials written by development builds.

- Decision 2026-09-22 concise-node-test-output: Keep the full Node spec log and a short stdout summary
    Decision: `make test` and `make test-database` create one unpruned spec log and a sibling `.stderr` sidecar under `.agent-layer/tmp/node-test-logs/`, then `exec` `node --test` with spec-to-file, a small stdout reporter, and bash `tee` of the root process stderr. The dot reporter is not used. `NO_COLOR` and `FORCE_COLOR` are left as they are.
    Reason: On Node 24.18.0, dot drops test diagnostics and test stdout/stderr, while spec keeps them and also prints every passing name. Root-process stderr is not a test event, so it never reaches the spec file. The `NO_COLOR` warning comes from Agent Layer plus the Grok command wrapper, not from this repo.
    Tradeoffs: Stdout omits passing names. An interrupted spec file can miss Node's final summary. The stderr sidecar stays separate so it cannot interleave with the spec writer. The launcher is bash because dash cannot tee stderr while keeping `exec`. Logs are not pruned. If either file cannot be created, the shell exits before starting Node.

- Decision 2026-09-30 card-time-rollout: Prepare readable event timestamps before activation
    Decision: Deploy card-time compatibility support before enabling non-null submissions in a later release. Once non-null records exist, rollback must target the compatibility release or newer.
    Reason: Earlier code cannot verify fingerprints containing card_time. Null values stay omitted from fingerprints to preserve historical hashes while canonical responses return explicit null.
    Tradeoffs: Two releases preserve readable input/output records during rollback without a feature flag. The compatibility release rejects non-null submissions and clears stored card_time on full replacement.

- Decision 2026-10-08 single-verification-workflow: Share verification across PRs, main, and production certification
    Decision: Use one workflow so every verification lane runs once and production certification is exercised before merge.
    Reason: Fully agentic development still needs packaging, workflow, and provider-parity regressions caught before merge; consolidating the certification workflow preserves that feedback while reducing duplicate runner work.
    Tradeoffs: The make release-check job waits on check/go-check, and pushes to main now also run package and marketing verification.

- Decision 2026-10-17 opennext-map-no-patches: Accept intermediate Next-routed frames until upstream supports maps
    Decision: The owner rejects maintaining dependency patches, loader or resolve hooks, overrides, forks, or bundler reimplementation to recover OpenNext's missing server map.
    Reason: Avoid ongoing upstream maintenance for source-map recovery.
    Tradeoffs: Next-routed frames stop at handler.mjs until a supported upstream option exists.

- Decision 2026-11-16 review-sync-authoritative-state: Order review pages and mutation responses by one database clock; retry by audit lookup
    Decision: Mutation responses return each item's row with an `asOf` token; the review page carries its own. The newer source wins per item. Retries reuse a client `mutationId` and are recognized through existing audit events (`input_answered` by correlation id, `output_undone` by output id). No idempotency table and no schema change.
    Reason: The previous client guessed revisions and inferred outcomes from which rows a refreshed page contained, which produced fifteen fix commits in ten weeks. Tokens come from the database clock because app-server clocks differ across isolates, and a row's revision cannot order an item that is absent from a page. Page tokens use `transaction_timestamp()`, and response tokens use `clock_timestamp()` read before the rows in a transaction begun after the commit, so a token never claims more than its snapshot saw. Audit lookup follows the existing acknowledgement idempotency (`duplicateAcknowledgementLookupStatement`); audit metadata was not usable because it is a numeric allowlist.
    Tradeoffs: Each mutation request costs one extra read transaction. A retry that arrives after its answer was undone is rejected as stale rather than reported as the original success. A backwards step of the database clock could briefly order a page wrongly; the next refresh corrects it. Both tokens are lower bounds: when another session's change commits between a response's token and its rows, a page loaded in that gap is shown over the response's newer row until the refresh that follows the mutation.

- Decision 2026-11-16 undo-stack-no-toasts: Keep undo in chrome as a stack and keep the toast layer deleted
    Decision: No toast surfaces (Sonner was removed 2026-09-04). One Undo control in the application bar reverses the most recent answer action and then offers the one before it; bulk answers are one step. Failures restore the affected row and show a dismissible application-bar alert.
    Reason: A stacked overlay sat on the review action rail, especially on phones. The earlier single last-action slot, filled only when the server confirmed an answer and cleared by bulk answers, repeatedly undid the wrong thing or nothing; the owner required standard multi-step undo.
    Tradeoffs: The stack is page state and is lost on reload, where History remains the fallback. There is no redo and no overlay listing past actions.

- Decision 2026-12-14 predeploy-signed-homebrew-formula: Certify a project-rendered Formula of signed binaries before production deployment
    Decision: Keep pinned GoReleaser as the archive/checksum builder and macOS signer, render the Formula deterministically through `cli/internal/tools/renderformula`, and require exact release packaging plus Ruby and Homebrew style and audit validation before the protected production deploy. Pass the same workflow artifact to post-deploy GitHub Release upload and guarded tap publication. Do not return to a Cask or to unsigned macOS binaries.
    Reason: The CLI must keep macOS privacy permissions across updates and must never need downloaded-software approval after an update, including SSH and agent launches, without stripping quarantine. That needs one stable Developer ID identity and a Homebrew package type that is not quarantined; Casks are. Pre-deploy certification stays because the first public CLI release exposed transient Go module downloads while rebuilding CLI artifacts and GoReleaser Homebrew output incompatible with the tap's style rules. Post-deploy upload and tap failures are retried through **Re-run failed jobs** on the original workflow run so they reuse its certified artifact; a fresh dispatch is not byte-identical because the binary embeds its build date.
    Tradeoffs: Numbered builds need Apple signing credentials and wait on notarization before deployment. Release certification keeps one artifact-transfer boundary and a Homebrew setup step. GitHub upload, anonymous download, and tap-service failures remain recoverable from the original run only during the certified artifact's seven-day retention window; recovery after expiry requires a new numbered release.
