#!/usr/bin/env python3
"""Verify signed-package rejection with disposable generated files. No install occurs."""
import argparse,json,pathlib,subprocess,tempfile,zipfile
p=argparse.ArgumentParser();p.add_argument('pursae',type=pathlib.Path);p.add_argument('package',type=pathlib.Path);p.add_argument('pub',type=pathlib.Path);a=p.parse_args()

def run(*argv): return subprocess.run([str(a.pursae.resolve()),'plugin',*map(str,argv)],capture_output=True,text=True)
def verified(key,pkg,want,label):
    r=run('verify','-pub',key,pkg)
    assert (r.returncode==0)==want,(label,r.stdout,r.stderr)
    print(json.dumps({'check':label,'ok':True,'exit':r.returncode,'first_line':(r.stdout+r.stderr).splitlines()[0]}))
with tempfile.TemporaryDirectory(prefix='pursae-signature-test-') as directory:
 d=pathlib.Path(directory)
 verified(a.pub,a.package,True,'signed original')
 assert run('keygen','-out',d/'wrong').returncode==0
 verified(d/'wrong.pub',a.package,False,'unrelated public key')
 (d/'corrupt.zip').write_bytes(a.package.read_bytes()[:120])
 verified(a.pub,d/'corrupt.zip',False,'corrupt archive')
 with zipfile.ZipFile(a.package) as z:
  for scenario,target in [('signature flip','signature'),('asset tamper','assets/js/admin.js'),('wasm tamper','plugin.wasm'),('missing manifest','plugin.json')]:
   result=d/(scenario+'.zip')
   with zipfile.ZipFile(result,'w',zipfile.ZIP_DEFLATED) as out:
    for name in z.namelist():
     raw=z.read(name)
     if name==target:
      if scenario=='missing manifest': continue
      if scenario=='signature flip':raw=(b'A' if raw[:1]!=b'A' else b'B')+raw[1:]
      else:raw=raw+b'x'
     out.writestr(name,raw)
   verified(a.pub,result,False,scenario)
