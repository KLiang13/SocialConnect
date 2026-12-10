#!/usr/bin/env python3
"""Static contract QA: exact route/trace coverage, refs, schema grammar, examples and deterministic generation. Not runtime HTTP tests."""
import csv,json,re,sys,subprocess,hashlib
from pathlib import Path
from collections import Counter
R=Path(__file__).resolve().parents[1]; C=R/'contracts'
def table(n):return list(csv.DictReader((C/n).open(encoding='utf-8'),delimiter='\t'))
def check(condition,msg):
    if not condition: raise AssertionError(msg)
api=json.loads((C/'openapi.json').read_text()); ws=json.loads((C/'ws-events.json').read_text()); routes=table('routes.tsv'); cov=table('route-coverage.tsv'); ui=table('ui-actions.tsv'); risk=table('risk-scenarios.tsv')
expected={(x['method'],'/api/v1'+re.sub(r':(\w+)',r'{\1}',x['path'])) for x in routes}|{('GET','/healthz'),('GET','/readyz')}
actual={(verb.upper(),path) for path,ops in api['paths'].items() for verb in ops}
check(expected==actual,f'Route difference: {expected^actual}')
check(len(routes)==len(cov)==len({(x['method'],x['path']) for x in cov}),'Coverage duplication or size mismatch')
check({(x['method'],x['path']) for x in routes}=={(x['method'],x['path']) for x in cov},'Coverage route mismatch')
ac={f'AC{i:02}' for i in range(1,35)}
for row in cov:check(set(row['acceptance'].split(','))<=ac and 'AC32' in row['acceptance'],f'Bad AC mapping {row}')
for rows in [ui,risk]:
 check(len(rows)==len({x['id'] for x in rows}),'Duplicate UI/risk ID')
 for row in rows: check(set(row['acceptance'].split(','))<=ac,f'Unknown AC {row}')
# Verify UI endpoint strings reference actual routes (other entries are explicit non-API controls).
manifest={(x['method'],x['path']) for x in routes}
for row in ui:
 for meth,path in re.findall(r'\b(GET|POST|PUT|PATCH|DELETE) (/[^;\s]+)',row['api_or_behavior']):check((meth,path) in manifest,f'UI action {row["id"]}: unknown {meth} {path}')
for row in cov:
 p='/api/v1'+re.sub(r':(\w+)',r'{\1}',row['path']); op=api['paths'][p][row['method'].lower()]; params=op['parameters']; declared={x['name'] for x in params if x['in']=='path'}
 check(declared==set(re.findall(r'\{(\w+)\}',p)),f'Path params mismatch {p}')
 headers={x['name'] for x in params if x['in']=='header' and x.get('required')}
 check((row['retry']=='ledger')==('Idempotency-Key' in headers),f'Ledger mismatch {p}')
 if row['method']!='GET': check({'Origin','X-CSRF-Token'}<=headers,f'Missing CSRF/Origin {p}')
 if '204' in op['responses']:check('content' not in op['responses']['204'],f'204 has body {p}')
ops=[o['operationId'] for p in api['paths'].values() for o in p.values()];check(len(ops)==len(set(ops)),'Duplicate operationId')
def walk(v,root):
 if isinstance(v,dict):
  for k,x in v.items():
   if k=='$ref':
    check(x.startswith('#/'),f'External ref {x}');t=root
    for part in x[2:].split('/'): check(part in t,f'Broken ref {x}');t=t[part]
   else:walk(x,root)
 elif isinstance(v,list):
  for x in v:walk(x,root)
walk(api,api);walk(ws,ws)
# Use Draft 2020-12 meta-schema and representative negative/positive examples when installed.
try:
 from jsonschema import Draft202012Validator, FormatChecker
 from referencing import Registry, Resource
 for name,s in api['components']['schemas'].items():Draft202012Validator.check_schema(s)
 for path in api['paths'].values():
  for op in path.values():
   for x in op.get('parameters',[]):Draft202012Validator.check_schema(x['schema'])
   for response in op['responses'].values():
    if '$ref' in response: response=api['components']['responses'][response['$ref'].rsplit('/',1)[1]]
    for x in response.get('content',{}).values():Draft202012Validator.check_schema(x['schema'])
 Draft202012Validator.check_schema(ws)
 root={'$id':'urn:socialconnect:openapi-schemas','components':api['components']}
 reg=Registry().with_resource(root['$id'],Resource.from_contents({'$schema':'https://json-schema.org/draft/2020-12/schema',**root}))
 def valid(n,x):return Draft202012Validator({'$ref':root['$id']+'#/components/schemas/'+n},registry=reg,format_checker=FormatChecker()).is_valid(x)
 uid='00000000-0000-4000-8000-000000000001'; stamp='2026-12-07T00:00:00Z'
 check(valid('Signup',{'email':'a@example.test','username':'alice','displayName':'Alice','password':'Password1234'}),'Valid signup rejected')
 check(not valid('Signup',{'email':'a@example.test','username':'alice','displayName':'Alice','password':'Password1234','role':'admin'}),'Role mass assignment permitted')
 check(not valid('ProfilePatch',{'role':'admin'}),'Profile mass assignment permitted')
 check(not valid('GroupChatCreate',{'title':'test','memberIds':[uid,uid]}),'Duplicate members allowed')
 check(not valid('ReactionSet',{'kind':'bad'}),'Invalid reaction allowed')
 check(not valid('ReadCursor',{'seq':42}),'Numeric int64 seq allowed')
 wv=Draft202012Validator(ws,format_checker=FormatChecker());check(wv.is_valid({'type':'message.created','eventId':uid,'at':stamp,'data':{'conversationId':uid,'seq':'1'}}),'Valid WS event rejected')
 check(not wv.is_valid({'type':'access.changed','eventId':uid,'at':stamp,'data':{'userId':uid}}),'Access event leaks target ID')
 check(not wv.is_valid({'type':'message.created','eventId':uid,'at':stamp,'data':{'conversationId':uid,'seq':'1','body':'private'}}),'WS permits content payload')
 print('PASS JSON Schema grammar + positive/negative sample validation')
except ImportError:
 print('BLOCKED JSON Schema grammar/examples: install jsonschema 4.x in approved environment; basic structural checks still run');sys.exit(2)
# Rebuild deterministic and detect drift; restore original if mismatch rather than silently rewriting.
files=[C/'openapi.json',C/'route-coverage.tsv',C/'ws-events.json']; before=[p.read_bytes() for p in files]
p=subprocess.run([sys.executable,str(R/'tools/build_contracts.py')],capture_output=True,text=True)
after=[p.read_bytes() for p in files]
if before!=after:
 for path,data in zip(files,before):path.write_bytes(data)
 raise AssertionError('Generated contract drift; review and deliberately regenerate')
check(p.returncode==0,'Generator failed')
print(f'PASS {len(routes)} REST routes + 2 health, {len(api["components"]["schemas"])} schemas, {len(ui)} UI action categories, {len(risk)} fault/race scenarios; exact route coverage, references, CSRF/ledger headers, generator determinism.')
print('NOT RUN actual OpenAPI HTTP conformance, PostgreSQL, full application, security/performance or release checks.')
