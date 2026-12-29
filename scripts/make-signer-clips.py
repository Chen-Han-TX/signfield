"""Makes the sample signer's clips: idle, then a sentence, then idle again. Spends real credits.
Usage: python3 scripts/make-signer-clips.py public/clips/signer/signer.json [name ...]
Needs public/clips/signer/idle.mp4 (640x480, same avatar and backdrop), recorded from a live session."""
import json,subprocess,sys,os,time
D=os.path.dirname(os.path.abspath(__file__)); spec=json.load(open(sys.argv[1])); out=os.path.dirname(sys.argv[1]); W=os.path.join(D,'..','.cache','s'); os.makedirs(W,exist_ok=True)
def api(m,p,b=None):
    for _ in range(6):
        r=subprocess.run([D+'/api.sh',m,p]+([json.dumps(b)] if b else []),capture_output=True,text=True)
        try: return json.loads(r.stdout)
        except Exception: time.sleep(2)
    raise SystemExit('api failed')
names=sys.argv[2:] or list(spec['clips'])
if names==['--fresh']: names+=list(spec['clips'])
# A clip made before is used again, so a second run costs nothing.
seen={}; after=''
for _ in range(5):
    page=api('GET','/sign/generations?limit=100'+after)
    for g in page['data']:
        if g['status']=='completed' and g['avatar']==spec['avatar'] and g.get('background_color')==spec['background']: seen.setdefault(' '.join(x['text'] for x in g['segments']),g['id'])
    if not page.get('has_more'): break
    after='&after='+page['last_id']
fresh='--fresh' in names
if fresh: names.remove('--fresh')
jobs={k:(not fresh and seen.get(spec['clips'][k])) or api('POST','/sign/generations',{'model':'slg.3.md','avatar':spec['avatar'],'background':'solid','background_color':spec['background'],'input':{'text':spec['clips'][k]}})['id'] for k in names}
for k,i in jobs.items():
    while True:
        j=api('GET','/sign/generations/'+i)
        if j['status'] in('completed','failed'): break
        time.sleep(2)
    raw=f'{W}/{k}.mp4'
    if os.path.exists(raw): os.remove(raw)
    for _ in range(12):
        if subprocess.run(['curl','-sS','-m','60','-C','-','-o',raw,api('GET','/sign/generations/'+i)['output']['url']],capture_output=True).returncode==0: break
        time.sleep(1)
    d=j['output']['duration_sec']
    # The live avatar stands 32 px further right and 10 px higher than the rendered one. Line them up.
    # The rendered clip stops on the last sign. Hold it for a moment, or that sign is lost in the fade.
    HOLD=0.35; fit=f"fps=30,scale=640:-2,pad=672:ih:32:0:color=0x{spec['background'][1:]},crop=640:480:0:31,format=yuv420p,setsar=1,tpad=stop_mode=clone:stop_duration={HOLD},settb=1/30"
    f=(f"[0:v]fps=30,format=yuv420p,setsar=1,trim=0:0.9,setpts=PTS-STARTPTS,settb=1/30[a];[1:v]{fit}[b];[0:v]fps=30,format=yuv420p,setsar=1,trim=0:1.6,setpts=PTS-STARTPTS,settb=1/30[c];"
       f"[a][b]xfade=duration=0.2:offset=0.7[x];[x][c]xfade=duration=0.2:offset={0.7+d+HOLD-0.22:.3f}[v]")
    subprocess.run(['ffmpeg','-v','error','-y','-i',f'{out}/idle.mp4','-i',raw,'-filter_complex',f,'-map','[v]','-c:v','libx264','-crf','19','-preset','slow','-pix_fmt','yuv420p','-movflags','+faststart',f'{out}/{k}.mp4'],check=True)
    os.remove(raw); print(k,round(d,2),'s signed',flush=True)
