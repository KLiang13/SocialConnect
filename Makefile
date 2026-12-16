PYTHON ?= python3
.PHONY: spec setup up down migrate test lint build integration contract fault fault-dependencies e2e benchmark verify seed schema-smoke
spec:
	$(PYTHON) tools/check_spec.py
	$(PYTHON) tools/check_contracts.py
	$(PYTHON) tools/generate_starter.py --check
	$(PYTHON) tools/test_context.py
setup:
	$(PYTHON) tools/setup_env.py
	@echo "P0: verify candidate versions and advisories; create package-lock.json with approved dependencies."
	@test -f frontend/package-lock.json || (echo "BLOCKED: no verified frontend lockfile yet"; exit 1)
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
	@echo "Starter unit tests only; not release coverage."
lint:
	cd backend && go vet ./...
	cd frontend && npm run typecheck
build:
	docker compose build
# Fail closed, to be replaced by real commands (docs/08 and 11).
e2e:
	$(PYTHON) tools/browser_suite.py

integration: schema-smoke
	$(PYTHON) tools/browser_suite.py --suite http

fault-dependencies:
	$(PYTHON) tools/browser_suite.py --suite fault

verify: spec lint test build integration fault-dependencies contract fault

contract fault benchmark seed:
	@echo "BLOCKED: $@ not implemented in starter; complete actual tests/command before release."
	@exit 1
