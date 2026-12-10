#!/usr/bin/env python3
"""Read-only, scoped views of canonical specs. No external dependencies or network."""
import argparse,csv,json,re,sys
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
def load(name): return json.loads((ROOT/name).read_text(encoding='utf-8'))
def table(name):
    with (ROOT/'contracts'/name).open(encoding='utf-8',newline='') as f: return list(csv.DictReader(f,delimiter='\t'))
def text(name): return (ROOT/name).read_text(encoding='utf-8')
def route_key(r): return r['method']+' '+r['path']
def api_path(p): return p if p in ('/healthz','/readyz') else ('' if p.startswith('/api/v1/') else '/api/v1')+re.sub(r':(\w+)',r'{\1}',p)
def expand_ids(prefix, values):
    out=[]
    for v in values:
        if isinstance(v,int): out.append(f'{prefix}{v:02}')
        else:
            a,b=map(int,v.split('-'));out.extend(f'{prefix}{i:02}' for i in range(a,b+1))
    return set(out)
def selected(s, routes):
    return [r for r in routes if r['phase']==s['phase'] and (not s.get('features') or r['feature'] in s['features']) and (not s.get('include') or route_key(r) in s['include']) and route_key(r) not in s.get('exclude',[])]
def contract(keys,api):
    paths={}
    for m,p in keys:
        p=api_path(p);paths.setdefault(p,{})[m.lower()]=api['paths'][p][m.lower()]
    out={k:api[k] for k in ('openapi','info','servers')};out['paths']=paths;out['components']={}
    def scan(o):
        if isinstance(o,dict):
            if '$ref' in o:
                ref=o['$ref']; parts=ref.split('/')
                if len(parts)!=4 or parts[:2]!=['#','components']: raise ValueError('Unsupported ref '+ref)
                section,name=parts[2:];dest=out['components'].setdefault(section,{})
                if name not in dest: dest[name]=api['components'][section][name];scan(dest[name])
            for k,v in o.items():
                if k=='security':
                    for item in v:
                        for name in item:out['components'].setdefault('securitySchemes',{})[name]=api['components']['securitySchemes'][name]
                elif k!='$ref':scan(v)
        elif isinstance(o,list):
            for v in o:scan(v)
    scan(paths);return out
def sections(doc, ids):
    chunks=re.split(r'(?m)^(?=#{2,3} )',text(doc));return '\n'.join(c.strip() for c in chunks if any(c.startswith(i) for i in ids))
def schema_view(names):
    sql=text('contracts/schema.sql'); result=[]
    for stmt in re.split(r'(?m)^(?=CREATE (?:TABLE|(?:UNIQUE )?INDEX|EXTENSION)|ALTER TABLE|COMMIT;)',sql):
        match=re.match(r'CREATE TABLE (\w+)|ALTER TABLE (\w+)|CREATE (?:UNIQUE )?INDEX \w+ ON (\w+)',stmt)
        if match and next(x for x in match.groups() if x) in names:result.append(stmt.strip())
    return '\n\n'.join(result)
def print_rows(rows):
    if not rows: print('(none)');return
    print('\t'.join(rows[0]));print('\n'.join('\t'.join(row.values()) for row in rows))
def main():
    ap=argparse.ArgumentParser(description=__doc__);g=ap.add_mutually_exclusive_group(required=True);g.add_argument('--list',action='store_true');g.add_argument('--slice');g.add_argument('--phase');g.add_argument('--route',nargs=2,metavar=('METHOD','PATH'));ap.add_argument('--view',choices=['summary','rules','api','schema','ui','test','reliability'],default='summary');args=ap.parse_args()
    slices=load('tools/slices.json');routes=table('routes.tsv');api=load('contracts/openapi.json')
    if args.list:
        for s in slices:print(f"{s['id']:4} {len(selected(s,routes)):3} routes | {s['title']} | after {', '.join(s['after']) or '-'}")
        return
    if args.route:
        m,p=args.route;print(json.dumps(contract([(m.upper(),p)],api),ensure_ascii=False,separators=(',',':')));return
    group=[s for s in slices if s['id']==args.slice or s['phase']==args.phase]
    if not group:ap.error('Unknown slice/phase; use --list')
    subset=[r for r in routes if any(r in selected(s,routes) for s in group)]
    ac=set().union(*(expand_ids('AC',s['ac']) for s in group));ui=set().union(*(expand_ids('UI',s['ui']) for s in group));risk=set().union(*(expand_ids('R',s['risk']) for s in group))
    rules=set().union(*(set(s['rules']) for s in group));tables=set().union(*(set(s['tables']) for s in group))
    if args.view=='api':
        keys=[(r['method'],r['path']) for r in subset];
        if any(s['id']=='P0' for s in group):keys.extend([('GET','/healthz'),('GET','/readyz')])
        print(json.dumps(contract(keys,api),ensure_ascii=False,separators=(',',':')));return
    if args.view=='summary':
        for s in group:print(f"{s['id']} — {s['title']}\n{s['task']}\nDependencies: {', '.join(s['after']) or 'none'}")
        print(f"Route ownership ({len(subset)}):",', '.join(route_key(r) for r in subset));print('AC (target/relevant regression; not PASS):',','.join(sorted(ac)));print('Load only needed views: rules, schema, api, ui, test, reliability. Cross-domain dependencies may require other canonical sections.');return
    print('# Scoped excerpt; canonical files govern; no inference that omitted rules are optional.')
    if args.view=='rules':
        print(sections('docs/02-BUSINESS-RULES.md',[f'## BR{i:02}' for i in rules]+['## Permission matrix','### BR10','### BR11','## BR12']))
        print('\nRequired guard/replay protocol: docs/11 §§1–2. Read other affected domains before changing visibility.')
    elif args.view=='schema':
        print('# Not executable migration. FK targets may be outside excerpt; full source contracts/schema.sql.');print(schema_view(tables));print('Read docs/03 cross-row invariants and docs/11 before transactions.')
    elif args.view=='ui':
        print_rows([r for r in table('ui-actions.tsv') if r['id'] in ui]);print('Canonical: docs/06-UI-UX.md, design/tokens.json; use only relevant screenshots/HTML. Cross-feature UI groups may span slices.')
    elif args.view=='test':
        print('\n'.join(l for l in text('docs/08-ACCEPTANCE.md').splitlines() if any(l.startswith('| '+a+' |') for a in ac)));print_rows([r for r in table('route-coverage.tsv') if route_key(r) in {route_key(x) for x in subset}]);print_rows([r for r in table('risk-scenarios.tsv') if r['id'] in risk]);print('Read fixtures/negative assertions/final commands in docs/08; cross-slice AC stays incomplete until every assertion passes.')
    elif args.view=='reliability':print(text('docs/11-RELIABILITY.md'))
if __name__=='__main__':
    try:main()
    except (KeyError,ValueError) as e:sys.exit(f'Invalid selector or contract: {e}')
