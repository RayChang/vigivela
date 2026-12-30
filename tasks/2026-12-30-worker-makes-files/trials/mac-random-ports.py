# Can the whole stretch the system gives random ports from (49152-65535) be named, but for the ports in use? In one rule or in many, how large may it get?
import subprocess,re,os,tempfile,time,random
code='''
import socket,sys
for p in map(int,sys.stdin.read().split()):
    for f,h in ((socket.AF_INET,"127.0.0.1"),(socket.AF_INET6,"::1")):
        c=socket.socket(f); c.settimeout(1)
        try: c.connect((h,p)); print(p,1)
        except PermissionError: print(p,0)
        except OSError: print(p,1)
        c.close()
ok=0
for i in range(200):
    try: s=socket.socket(); s.bind(("127.0.0.1",0)); s.listen(); c=socket.socket(); c.settimeout(1); c.connect(s.getsockname()); ok+=1; c.close(); s.close()
    except OSError: pass
print("own",ok)
'''
py="/Library/Developer/CommandLineTools/usr/bin/python3"; tmp=tempfile.mkdtemp(dir=os.path.expanduser("~/.cache/vigivela-tests/parity"))
used={int(p) for p in re.findall(r":(\d+)$",subprocess.run(["/usr/sbin/lsof","-nP","-iTCP","-sTCP:LISTEN","-Fn"],capture_output=True,text=True).stdout,re.M)}
base='(version 1)(allow default)(deny signal)(deny network*)(allow network-bind (local ip "localhost:*"))(allow network-inbound (local ip "localhost:*"))'
def go(n,per):
    yes=[p for p in range(65536-n,65536) if p not in used]; f=f"{tmp}/{n}-{per}.sb"
    open(f,"w").write(base+'\n'.join('(allow network-outbound '+' '.join(f'(remote ip "localhost:{p}")' for p in yes[i:i+per])+')' for i in range(0,len(yes),per)))
    ask=sorted(used)+random.Random(3).sample(range(1024,49000),300); t=time.time()
    r=subprocess.run(["/usr/bin/sandbox-exec","-f",f,py,"-c",code],input=' '.join(map(str,ask)),capture_output=True,text=True); got=[l.split() for l in r.stdout.splitlines()]
    print(f"{n:6} ports, {per:5} a rule: {'COMPILES' if r.returncode==0 else r.stderr.strip()[:70]} {time.time()-t:.2f} s; not named {sum(1 for p,k in got if p!='own')} asked, {sum(1 for p,k in got if p!='own' and k=='1')} let through; own random {next((k for p,k in got if p=='own'),'-')}/200",flush=True); return r.returncode==0
for per in (1,250,1000):
    for n in (2000,3000,4000,6000,8000,16384):
        if not go(n,per): break
subprocess.run(["mv",tmp,os.path.expanduser("~/.Trash/")])
