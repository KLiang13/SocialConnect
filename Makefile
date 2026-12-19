PYTHON ?= uv run --no-project --with "jsonschema>=4,<5" python
.PHONY: spec setup up down migrate test lint build integration contract contract-observed fault fault-dependencies fault-concurrency fault-policy-race e2e benchmark verify seed schema-smoke
spec:
	$(PYTHON) tools/check_spec.py
	$(PYTHON) tools/check_contracts.py
	$(PYTHON) tools/generate_starter.py --check
	$(PYTHON) tools/test_context.py
setup:
	$(PYTHON) tools/setup_env.py
	cd frontend && npm ci
up:
	docker compose up -d --build
migrate:
	docker compose run --rm migrate
schema-smoke:
	$(PYTHON) tools/pg_smoke.py
down:
	docker compose down
test:
	cd backend && go test ./...
lint:
	cd backend && go vet ./...
	cd frontend && npm run typecheck
build:
	docker compose build
e2e:
	$(PYTHON) tools/browser_suite.py

integration: schema-smoke
	$(PYTHON) tools/browser_suite.py --suite http

fault-dependencies:
	$(PYTHON) tools/browser_suite.py --suite fault --only dependencies

fault-concurrency:
	$(PYTHON) tools/browser_suite.py --suite fault --only concurrency

fault-policy-race:
	$(PYTHON) tools/browser_suite.py --suite fault --only policy-race

contract-observed:
	$(PYTHON) tools/browser_suite.py --suite contract

contract:
	$(PYTHON) tools/browser_suite.py --suite contract --strict-statuses

benchmark:
	$(PYTHON) tools/browser_suite.py --suite benchmark

seed:
	$(PYTHON) tools/seed_demo.py --local

verify: spec lint test build integration contract fault

fault:
	$(PYTHON) tools/browser_suite.py --suite fault
	@echo "BLOCKED: full fault coverage still requires upload and GC recovery, outbox crash recovery, and media-inclusive restore."
	@exit 1
