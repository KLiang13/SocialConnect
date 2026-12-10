#!/usr/bin/env python3
"""Static consistency checks for the specification only (NOT application tests)."""
import csv, json, re, sys, tomllib
from pathlib import Path
from collections import Counter
R=Path(__file__).resolve().parents[1]
errors=[]
def check(ok,msg):
    if not ok: errors.append(msg)
def read(path): return (R/path).read_text(encoding='utf-8')
required=['README.md','AGENTS.md','MASTER_PROMPT.md','docs/01-PRODUCT.md','docs/02-BUSINESS-RULES.md','docs/03-DOMAIN-DATABASE.md','docs/04-ARCHITECTURE.md','docs/05-API.md','docs/06-UI-UX.md','docs/07-SECURITY-OPS.md','docs/08-ACCEPTANCE.md','docs/09-IMPLEMENTATION.md','docs/10-DECISIONS.md','docs/PROGRESS.md','contracts/schema.sql','contracts/routes.tsv','design/erd.mmd','design/architecture.mmd','design/tokens.json','design/feed-reference.html','tools/TOOLCHAIN.md','.codex/config.example.toml']
required += ['docs/11-RELIABILITY.md','docs/12-AUDIT-V2.md','contracts/schema-smoke.sql','contracts/openapi.json','contracts/ws-events.json','contracts/route-coverage.tsv','contracts/ui-actions.tsv','contracts/risk-scenarios.tsv','tools/build_contracts.py','tools/check_contracts.py','tools/check_release.py','tools/preflight.py']
for f in required: check((R/f).is_file(),f'Missing {f}')
required += ['docs/13-DELIVERY-V3.md','tools/context.py','tools/slices.json','tools/test_context.py','tools/generate_starter.py','backend/go.mod','backend/cmd/server/main.go','frontend/package.json','compose.yaml','Makefile','infra/migrate.sh','design/screens-reference.html','design/screen-blueprints.md']
for f in required: check((R/f).is_file(),f'Missing {f}')
if errors:
    print('\n'.join(errors)); sys.exit(1)
product=read('docs/01-PRODUCT.md'); acceptance=read('docs/08-ACCEPTANCE.md'); plan=read('docs/09-IMPLEMENTATION.md'); api=read('docs/05-API.md'); domain=read('docs/03-DOMAIN-DATABASE.md'); sql=read('contracts/schema.sql')
features=set(re.findall(r'^\| (F\d\d) \|',product,re.M)); ac=set(re.findall(r'^\| (AC\d\d) \|',acceptance,re.M)); phases=set(re.findall(r'^\| (P\d) ',plan,re.M));
check(features=={f'F{i:02}' for i in range(1,15)},'Missing/extra feature IDs')
check(ac=={f'AC{i:02}' for i in range(1,35)},'Missing/extra acceptance IDs')
check(phases=={f'P{i}' for i in range(10)},'Missing/extra phases')
adr=re.findall(r'^\| (ADR\d+) \|',read('docs/10-DECISIONS.md'),re.M);check(len(adr)==len(set(adr)),'Duplicate ADR ID')
for f in features: check(f in acceptance,f'Feature {f} has no acceptance trace')
for phase in phases: check(phase in read('docs/PROGRESS.md'),f'{phase} not in progress')
rows=list(csv.DictReader((R/'contracts/routes.tsv').open(encoding='utf-8'),delimiter='\t'))
routekeys=[]
for row in rows:
    check(all(row.get(k) for k in ['method','path','phase','feature','request','response','rule']),f'Incomplete route {row}')
    check(row['method'] in {'GET','POST','PUT','PATCH','DELETE'},f'Invalid verb {row}')
    check(row['path'].startswith('/'),f'Invalid path {row}')
    check(row['phase'] in phases and row['feature'] in features,f'Unknown phase/feature {row}')
    routekeys.append((row['method'], re.sub(r':[A-Za-z][A-Za-z0-9]*',':param',row['path'])))
for k,n in Counter(routekeys).items(): check(n==1,f'Duplicate route {k}')
for f in features-{'F13','F14'}: check(any(r['feature']==f for r in rows),f'{f} no API')
# Validate named request DTOs vs the canonical body dictionary.
dtos=set(re.findall(r'^\| (\w+) \|',api,re.M));
for row in rows:
    if row['method'] in {'POST','PUT','PATCH'} and row['request']!='-': check(row['request'] in dtos,f'Undeclared request DTO {row["request"]}')
tables=re.findall(r'^CREATE TABLE (\w+) \(',sql,re.M); table_set=set(tables)
check(len(table_set)==len(tables),'Duplicate SQL table')
for t in tables: check(re.search(rf'^\| {t} \|',domain,re.M) is not None,f'{t} missing data dictionary')
for ref in re.findall(r'REFERENCES (\w+)\(',sql): check(ref in table_set,f'Unresolved FK table {ref}')
entities=set(re.findall(r'\b[A-Z][A-Z_]+\b',read('design/erd.mmd')))
check({t.upper() for t in tables}<=entities,'ERD omits table(s)')
# Simple delimiter sanity (not a SQL parser or migration execution).
check(sql.count('(')==sql.count(')'),'Unbalanced SQL parentheses')
check(sql.strip().endswith('COMMIT;'),'Schema transaction end missing')
json.loads(read('design/tokens.json'))
config=tomllib.loads(read('.codex/config.example.toml')); check(set(config['mcp_servers'])=={'context7','shadcn','playwright'},'MCP sample mismatch')
for n in ['socialconnect-domain','socialconnect-ui','socialconnect-verify']:
    f=f'.agents/skills/{n}/SKILL.md'; check((R/f).is_file(),f'Missing {n}')
    if (R/f).is_file(): check(f'name: {n}' in read(f),f'Wrong skill metadata {n}')
    check((R/f'.agents/skills/{n}/agents/openai.yaml').is_file(),f'Missing {n} UI metadata')
print(f'Static specification inventory: {len(features)} features, {len(ac)} ACs, {len(phases)} phases, {len(rows)} REST routes, {len(tables)} tables, 3 project skills.')
if errors:
    print('\n'.join('FAIL '+e for e in errors)); sys.exit(1)
print('PASS: file inventory, IDs, route uniqueness/DTO names, table dictionary/FK target names, ERD coverage, JSON/TOML and skill presence.')
print('NOT RUN: SQL execution, application implementation/build, integration, E2E, security and performance; these are Codex gates.')
