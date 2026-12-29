"""Round trip: text -> avatar clip -> recognizer. Spends real credits.
Measures how well the recognizer reads Sign-Speak's OWN avatar. It says nothing about people.
Usage: python3 scripts/roundtrip.py sentences.json out.json"""
import json, subprocess, sys, time, os
D=os.path.dirname(os.path.abspath(__file__))
def api(m,p,b=None):
    for _ in range(4):
        r=subprocess.run([D+'/api.sh',m,p]+([json.dumps(b)] if b else []),capture_output=True,text=True)
        try: return json.loads(r.stdout)
        except Exception: time.sleep(2)
    raise SystemExit('api failed '+p+r.stderr)
def wait(p):
    for _ in range(90):
        j=api('GET',p)
        if j.get('status') in('completed','failed','canceled'): return j
        time.sleep(2)
    return j
S=json.load(open(sys.argv[1])); out=[]
gens=[(s,{'id':s['gen']} if s.get('gen') else api('POST','/sign/generations',{'model':'slg.3.md','avatar':s.get('avatar','v2-subject-1'),'input':{'text':s['text']}})) for s in S]
trs=[]
for s,g in gens:
    j=wait('/sign/generations/'+g['id'])
    if j['status']!='completed': print('gen failed',s,j.get('error')); continue
    t=api('POST','/sign/translations',{'model':s.get('model','iris.5.glance'),'input':{'url':j['output']['url']}})
    if 'error' in t and t['error']: print(s,t); continue
    trs.append((s,j,t))
for s,j,t in trs:
    r=wait('/sign/translations/'+t['id'])
    row={'signed':s['text'],'read':r.get('text'),'confidence':r.get('confidence'),'seconds':j['output']['duration_sec'],'gen':j['id']}
    out.append(row); print(json.dumps(row),r.get('error') or '',flush=True)
json.dump(out,open(sys.argv[2],'w'),indent=1)
