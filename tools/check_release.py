#!/usr/bin/env python3
"""Fail-closed release evidence inventory. Does not prove test assertions or replace independent review."""
import csv,json,sys
from pathlib import Path
R=Path(__file__).resolve().parents[1]; C=R/'contracts'; E=R/'artifacts/verification'
errors=[]
def require(cond,msg):
 if not cond:errors.append(msg)
def load_tsv(path,fields=None):
 try:
  with path.open(encoding='utf-8') as f:
   reader=csv.DictReader(f,delimiter='\t');rows=list(reader)
   if fields:require(reader.fieldnames==fields,f'Invalid headers: {path.relative_to(R)}')
   return rows
 except (OSError,ValueError) as exc:errors.append(f'Missing/unreadable {path.relative_to(R)}: {type(exc).__name__}');return []
def evidence(value,context):
 if not isinstance(value,str) or not value.startswith('artifacts/verification/') or Path(value).is_absolute():errors.append(f'{context}: invalid evidence path');return
 p=(R/value).resolve()
 try:p.relative_to(E.resolve())
 except ValueError:errors.append(f'{context}: evidence escapes directory');return
 require(p.is_file() and p.stat().st_size>0 if p.is_file() else False,f'{context}: evidence missing/empty: {value}')
def validate(name,expected,keyfields):
 rows=load_tsv(E/name,keyfields+['status','evidence']);seen=set()
 for row in rows:
  key=tuple(row.get(k,'') for k in keyfields)
  require(key not in seen,f'{name}: duplicate {key}');seen.add(key)
  require(row.get('status')=='PASS',f'{name}: {key} not PASS ({row.get("status")})')
  evidence(row.get('evidence'),f'{name} {key}')
 require(seen==expected,f'{name}: missing {sorted(expected-seen)}; extra {sorted(seen-expected)}')
 print(f'{name}: {len(seen)}/{len(expected)} distinct entries')
validate('route-results.tsv',{(r['method'],r['path']) for r in load_tsv(C/'routes.tsv')},['method','path'])
validate('ui-results.tsv',{(r['id'],) for r in load_tsv(C/'ui-actions.tsv')},['id'])
validate('ac-results.tsv',{(f'AC{i:02}',) for i in range(1,35)},['id'])
validate('risk-results.tsv',{(r['id'],) for r in load_tsv(C/'risk-scenarios.tsv')},['id'])
try:
 release=json.loads((E/'release.json').read_text()); require(isinstance(release,dict),'release.json must be an object')
 commands=release.get('commands',{}); expected={'setup','up','seed','lint','test','integration','contract','fault','e2e','benchmark','verify','clean-room'}
 require(isinstance(commands,dict),'commands must be object')
 if isinstance(commands,dict):
  require(expected<=commands.keys(),f'Missing required commands: {sorted(expected-commands.keys())}')
  for k in sorted(expected&commands.keys()):
   d=commands[k]; require(isinstance(d,dict),f'{k}: invalid entry')
   if isinstance(d,dict):require(type(d.get('exitCode')) is int and d['exitCode']==0,f'{k}: command failed');evidence(d.get('evidence'),k)
 require(release.get('unresolvedSevereBugs')==[],'Unresolved severe bugs or missing declaration')
 require(isinstance(release.get('knownLimitations'),list),'knownLimitations must be explicit list')
except (OSError,ValueError,AttributeError) as exc:errors.append(f'release.json missing/invalid: {type(exc).__name__}')
evidence('artifacts/verification/REPORT.md','release report')
if errors:
 print('RELEASE BLOCKED/FAIL:')
 for e in errors:print('- '+e)
 sys.exit(1)
print('PASS: release evidence inventory complete; independent review must confirm tests really executed and relevant assertions passed. Not a guarantee of bug-free software.')
