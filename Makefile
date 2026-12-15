.PHONY: help bootstrap setup doctor dev fix format lint typecheck test test-database browser release-preflight marketing marketing-approve marketing-check marketing-verify build smoke smoke-runtime hosted-health billing-smoke migration-validate migration-migrate migration-replay contract-generate contract-check go-build go-test go-lint go-fmt go-fmt-check go-check package-check cli-release-dist check release-check clean

GORELEASER_MODULE := github.com/goreleaser/goreleaser/v2@v2.16.0
CLI_VERSION ?= 0.0.0-dev
CLI_COMMIT ?= $(shell git rev-parse --short=12 HEAD 2>/dev/null || printf unknown)
CLI_DATE ?= $(shell date -u +%Y-%m-%dT%H:%M:%SZ)
CLI_LDFLAGS := -X agent-outbox/internal/command.version=$(CLI_VERSION) -X agent-outbox/internal/command.commit=$(CLI_COMMIT) -X agent-outbox/internal/command.date=$(CLI_DATE)

help:
	@printf '%s\n' 'Agent Outbox command surface'
	@printf '%s\n' ''
	@printf '%s\n' 'Commands:'
	@printf '%s\n' '  make bootstrap      Alias for make setup.'
	@printf '%s\n' '  make setup          Install pinned development dependencies.'
	@printf '%s\n' '  make doctor         Check local tools, .env, and provider CLI auth.'
	@printf '%s\n' '  make dev            Start the Next.js local development server.'
	@printf '%s\n' '  make fix            Format files with the pinned formatter.'
	@printf '%s\n' '  make format         Format files with the pinned formatter.'
	@printf '%s\n' '  make lint           Run markdown lint.'
	@printf '%s\n' '  make typecheck      Run TypeScript checks for tooling.'
	@printf '%s\n' '  make test           Run Node tests.'
	@printf '%s\n' '  make test-database  Run serialized database verification; caller supplies'
	@printf '%s\n' '                      AGENT_OUTBOX_ENABLE_DATABASE_TESTS and DATABASE_MIGRATION_URL.'
	@printf '%s\n' '  make browser        Run browser smoke tests.'
	@printf '%s\n' '  make release-preflight VERSION=X.Y.Z  Validate a new release version.'
	@printf '%s\n' '  make marketing      Capture landing-page screenshots for human review.'
	@printf '%s\n' '  make marketing-approve VERSION=X.Y.Z  Record approval of tracked screenshots.'
	@printf '%s\n' '  make marketing-check  Verify screenshot hashes and release attestation.'
	@printf '%s\n' '  make marketing-verify Re-capture and compare without modifying screenshots.'
	@printf '%s\n' '  make build          Build the app with Next.js.'
	@printf '%s\n' '  make smoke          Run structural smoke checks.'
	@printf '%s\n' '  make smoke-runtime  Run provider-backed runtime canary smoke checks.'
	@printf '%s\n' '  make hosted-health  Run hosted health inspection.'
	@printf '%s\n' '  make billing-smoke  Run hosted billing smoke checks.'
	@printf '%s\n' '  make migration-validate Validate Flyway migration history.'
	@printf '%s\n' '  make migration-migrate  Apply pending Flyway migrations.'
	@printf '%s\n' '  make migration-replay   Validate and apply migrations to an empty database.'
	@printf '%s\n' '  make contract-generate Regenerate committed Go system-contract constants with Node.'
	@printf '%s\n' '  make contract-check    Check system-contract consumer and generated-code drift with Node.'
	@printf '%s\n' '  make go-build      Build the Go CLI binary to dist/agent-outbox.'
	@printf '%s\n' '  make go-test       Run Go CLI unit tests.'
	@printf '%s\n' '  make go-lint       Run Go CLI vet checks.'
	@printf '%s\n' '  make go-fmt        Format Go CLI source.'
	@printf '%s\n' '  make go-check      Run Go CLI format/lint/test/build gates.'
	@printf '%s\n' '  make package-check Validate non-publishing CLI release/package artifacts.'
	@printf '%s\n' '  make cli-release-dist RELEASE_TAG=vX.Y.Z  Build tagged CLI release artifacts.'
	@printf '%s\n' '  make check          Run the single local/CI verification gate.'
	@printf '%s\n' '  make release-check  Run the non-deploying release/package gate.'
	@printf '%s\n' '  make clean          Remove bounded reproducible generated artifacts.'

bootstrap: setup

setup:
	corepack install -g --cache-only pnpm@11.25.0
	corepack pnpm install --frozen-lockfile

doctor:
	corepack pnpm run doctor

dev:
	corepack pnpm run dev

fix: format

format:
	corepack pnpm run format

lint:
	corepack pnpm run lint

typecheck:
	corepack pnpm run typecheck

test:
	corepack pnpm run test

test-database:
	corepack pnpm run test:database

browser:
	corepack pnpm run browser

release-preflight:
	@test -n "$(VERSION)" || { echo 'VERSION=X.Y.Z is required' >&2; exit 64; }
	node scripts/release-version.mjs "$(VERSION)"

marketing:
	node scripts/marketing-screenshots.mjs capture

marketing-approve:
	@test -n "$(VERSION)" || { echo 'VERSION=X.Y.Z is required' >&2; exit 64; }
	node scripts/marketing-screenshots.mjs approve "$(VERSION)"

marketing-check:
	node scripts/marketing-screenshots.mjs check

marketing-verify:
	node scripts/marketing-screenshots.mjs verify

build:
	corepack pnpm run build

smoke:
	corepack pnpm run smoke

smoke-runtime:
	corepack pnpm run smoke-runtime

hosted-health:
	corepack pnpm run hosted-health

billing-smoke:
	corepack pnpm run billing-smoke

migration-validate:
	corepack pnpm run migration:validate

migration-migrate:
	corepack pnpm run migration:migrate

migration-replay:
	corepack pnpm run migration:replay

contract-generate:
	corepack pnpm run contract:generate

contract-check:
	corepack pnpm run contract:check

go-build:
	mkdir -p dist
	cd cli && go build -ldflags "$(CLI_LDFLAGS)" -o ../dist/agent-outbox ./cmd/agent-outbox

go-test:
	cd cli && go test ./...

go-lint:
	cd cli && go vet ./...

go-fmt:
	cd cli && gofmt -w $$(find . -name '*.go')

go-fmt-check:
	@test -z "$$(cd cli && gofmt -l .)"

go-check: go-fmt-check go-lint go-test go-build

package-check:
	go run $(GORELEASER_MODULE) check .goreleaser.yaml
	go run $(GORELEASER_MODULE) release --snapshot --clean

cli-release-dist:
	@test -n "$(RELEASE_TAG)" || { echo 'RELEASE_TAG=vX.Y.Z is required' >&2; exit 64; }
	@printf '%s' "$(RELEASE_TAG)" | grep -Eq '^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$$' || { echo 'RELEASE_TAG must be a stable vX.Y.Z tag' >&2; exit 64; }
	@test "$$(git rev-list -n 1 "$(RELEASE_TAG)")" = "$$(git rev-parse HEAD)" || { echo 'RELEASE_TAG must point at HEAD' >&2; exit 64; }
	@for key in APPLE_DEVELOPER_ID_CERT APPLE_DEVELOPER_ID_PASSWORD APPLE_NOTARY_ISSUER_ID APPLE_NOTARY_KEY_ID APPLE_NOTARY_KEY; do \
		printenv "$$key" | grep -q . || { echo "Missing signing credential: $$key" >&2; exit 1; }; \
	done
	go run $(GORELEASER_MODULE) release --clean --skip=publish
	cd cli && go run ./internal/tools/renderformula ../dist/homebrew/Formula/agent-outbox.rb "$(RELEASE_TAG)" ../dist/checksums.txt

check:
	corepack pnpm run check

release-check: check go-check package-check marketing-verify

clean:
	corepack pnpm run clean
