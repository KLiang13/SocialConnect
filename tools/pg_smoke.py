#!/usr/bin/env python3
"""Run baseline twice and SQL constraints in a uniquely named disposable Compose project.
Requires Docker Compose and generated local .env. Never targets existing application data.
Only removes volumes created by this random project in finally. No external deployment.
"""
import secrets,subprocess,sys
from pathlib import Path
R=Path(__file__).resolve().parents[1]
if not (R/'.env').is_file():sys.exit('BLOCKED: run python tools/setup_env.py first')
project='scsmoke'+secrets.token_hex(8)
base=['docker','compose','-p',project,'-f',str(R/'compose.yaml'),'--env-file',str(R/'.env')]
def run(*args,**kw):return subprocess.run(base+list(args),cwd=R,check=True,**kw)
try:
    run('up','-d','--wait','postgres')
    run('run','--rm','--no-deps','migrate');run('run','--rm','--no-deps','migrate')
    with (R/'contracts/schema-smoke.sql').open('rb') as f:
        run('exec','-T','postgres','psql','-X','-U','socialconnect','-d','socialconnect','-v','ON_ERROR_STOP=1','-f','-',stdin=f)
    print('PASS disposable PostgreSQL baseline migration repeat and constraint smoke; NOT full integration or AC01.')
finally:
    # Compose file declares only project-scoped named volumes; no explicit external names.
    subprocess.run(base+['down','-v','--remove-orphans'],cwd=R,check=True)
