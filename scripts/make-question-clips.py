"""Pre-record the questions a site already knows, so they play at once and cost nothing per visitor.
Spends real credits. Usage: python3 scripts/make-question-clips.py public/clips/questions.json
Output: one MP4 per question, double height (colour on top, alpha below), the same layout as a live transparent session."""
import json,subprocess,sys,os,time
D=os.path.dirname(os.path.abspath(__file__)); spec=json.load(open(sys.argv[1])); out=os.path.dirname(sys.argv[1]); W=os.path.join(D,'..','.cache','q'); os.makedirs(W,exist_ok=True)
def api(m,p,b=None):
    for _ in range(5):
        r=subprocess.run([D+'/api.sh',m,p]+([json.dumps(b)] if b else []),capture_output=True,text=True)
        try: return json.loads(r.stdout)
        except Exception: time.sleep(2)
    raise SystemExit('api failed')
only=sys.argv[2:]
jobs={k:api('POST','/sign/generations',{'model':'slg.3.md','avatar':spec['avatar'],'background':'transparent','input':{'text':t}})['id'] for k,t in spec['clips'].items() if not only or k in only}
for k,i in jobs.items():
    while True:
        j=api('GET','/sign/generations/'+i)
        if j['status'] in('completed','failed'): break
        time.sleep(2)
    if j['status']=='failed': print(k,j['error']); continue
    mov=f'{W}/{k}.mov'
    if os.path.exists(mov): os.remove(mov)
    for _ in range(12):
        r=subprocess.run(['curl','-sS','-m','180','-C','-','-o',mov,api('GET','/sign/generations/'+i)['output']['url']])
        if r.returncode==0: break
        time.sleep(1)
    subprocess.run(['ffmpeg','-v','error','-y','-i',mov,'-filter_complex','[0:v]fps=30,format=yuva444p,split[a][b];[b]alphaextract,format=yuv420p[m];[a]format=yuv420p[c];[c][m]vstack','-c:v','libx264','-crf','20','-preset','slow','-pix_fmt','yuv420p','-movflags','+faststart',f'{out}/{k}.mp4'],check=True)
    print(k,j['usage'],os.path.getsize(mov)//1024,'KB mov ->',os.path.getsize(f'{out}/{k}.mp4')//1024,'KB',flush=True)
    os.remove(mov)
