#!/usr/bin/env python3
"""Read-only tool readiness. Does not install, start services or expose secrets."""
import shutil, subprocess, sys, json
from pathlib import Path
specs={'python3':['python3','--version'],'git':['git','--version'],'node':['node','--version'],'npm':['npm','--version'],'go':['go','version'],'docker':['docker','--version'],'compose':['docker','compose','version']}
result={}
for key,cmd in specs.items():
    if not shutil.which(cmd[0]): result[key]={'status':'MISSING'}; continue
    try:
        p=subprocess.run(cmd,capture_output=True,text=True,timeout=5)
        result[key]={'status':'AVAILABLE' if p.returncode==0 else 'BLOCKED','version':(p.stdout or p.stderr).strip()[:200],'exitCode':p.returncode}
    except (OSError,subprocess.TimeoutExpired): result[key]={'status':'BLOCKED'}
print(json.dumps(result,indent=2))
print('Readiness only: confirm Docker daemon, registry/network, writable repo, browser, real DB and ports in P0. Missing tools = BLOCKED, not test PASS.')
sys.exit(0 if all(v['status']=='AVAILABLE' for v in result.values()) else 1)
