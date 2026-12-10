#!/usr/bin/env python3
"""Derive migration, CSS design tokens, and route inventory from canonical files."""
import argparse,csv,json,re,sys
from pathlib import Path
R=Path(__file__).resolve().parents[1]
parser=argparse.ArgumentParser();parser.add_argument('--check',action='store_true');args=parser.parse_args()
sql=(R/'contracts/schema.sql').read_text();assert sql.count('\nBEGIN;')==1 and sql.count('\nCOMMIT;')==1
sql=sql.replace('\nBEGIN;','\n').replace('\nCOMMIT;','\n')
# Migration runner owns the atomic transaction and checksum ledger; no nested commits.
sql='-- Generated from contracts/schema.sql. Do not edit independently.\n'+sql
j=json.loads((R/'design/tokens.json').read_text());lines=['/* Generated from design/tokens.json. */']
for theme,sel in [('light',':root'),('dark','[data-theme="dark"]')]:
 lines.append(sel+' {')
 for k,v in j['theme'][theme].items():lines.append('  --sc-'+re.sub(r'([A-Z])',lambda m:'-'+m[1].lower(),k)+': '+v+';')
 if theme=='light':
  for k,v in j['layout'].items():lines.append('  --sc-'+re.sub(r'([A-Z])',lambda m:'-'+m[1].lower(),k)+': '+str(v)+'px;')
  for k,v in j['radius'].items():lines.append('  --sc-radius-'+k+': '+str(v)+'px;')
  lines.append('  --sc-font: '+j['font']['family']+';')
 lines.append('}')
with (R/'contracts/routes.tsv').open() as f:routes=list(csv.DictReader(f,delimiter='\t'))
route_inventory='// Generated from contracts/routes.tsv. Inventory only, not implemented handlers.\nexport const routeInventory = '+json.dumps([{k:x[k] for k in ('method','path','phase','feature')} for x in routes],ensure_ascii=False,separators=(',',':'))+' as const;\n'
outputs={'backend/migrations/000001_baseline.sql':sql,'frontend/app/tokens.generated.css':'\n'.join(lines)+'\n','frontend/lib/api/routes.generated.ts':route_inventory}
failed=False
for name,content in outputs.items():
 p=R/name
 if args.check:
  if not p.is_file() or p.read_text()!=content: print('DRIFT:',name);failed=True
 else:p.parent.mkdir(parents=True,exist_ok=True);p.write_text(content,encoding='utf-8')
if failed:sys.exit(1)
print('PASS generated starter artifacts match canonical SQL, design tokens and route inventory')
