#!/usr/bin/env python3
"""Create local random development configuration once, never overwrite or print secrets."""
import os,secrets
from pathlib import Path
p=Path(__file__).resolve().parents[1]/'.env'
try:fd=os.open(p,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
except FileExistsError:print('.env already exists; preserved.');raise SystemExit(0)
with os.fdopen(fd,'w') as f:
 for k in ('POSTGRES_PASSWORD','MINIO_ACCESS_KEY','MINIO_SECRET_KEY','SESSION_HMAC_KEY'):f.write(k+'='+secrets.token_hex(32 if k!='MINIO_ACCESS_KEY' else 12)+'\n')
print('Created local .env with random secrets. Values not printed.')
