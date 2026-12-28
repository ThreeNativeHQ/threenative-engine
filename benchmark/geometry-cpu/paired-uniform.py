import subprocess,statistics,json,pathlib,hashlib,sys
d=pathlib.Path(sys.argv[1]); cpu=sys.argv[2]
result={'baseline':'be4c0dbb82df97e3499d121c1f09a2230550d199','compiler':subprocess.check_output(['g++','--version'],text=True).splitlines()[0],'cpu':int(cpu),'cpu_model':next(s.split(':',1)[1].strip() for s in pathlib.Path('/proc/cpuinfo').read_text().splitlines() if s.startswith('model name')),'load_before':pathlib.Path('/proc/loadavg').read_text().strip(),'binaries':{a:hashlib.sha256((d/a).read_bytes()).hexdigest() for a in ['base','candidate']},'workloads':{}}
for n,rich in [(128,0),(1000,0),(1000,1),(4000,1)]:
 def run(arm):
  rows=[s.split() for s in subprocess.check_output(['taskset','-c',cpu,str(d/arm),str(n),'64',str(rich)],text=True).splitlines()]
  assert len(rows)==64
  return {'ms':[float(s[1]) for s in rows],'checksum':[s[2] for s in rows]}
 aa=[run('base') for _ in range(3)]
 pairs=[]
 for i in range(5):
  order=['base','candidate'] if i%2==0 else ['candidate','base']
  p={arm:run(arm) for arm in order}
  assert p['base']['checksum']==p['candidate']['checksum'];pairs.append(p)
 m=lambda x:statistics.median(x['ms']);a=[m(x) for x in aa];b=[m(x['base']) for x in pairs];c=[m(x['candidate']) for x in pairs]
 noise=max(a)-min(a);wins=sum(x-y>noise for x,y in zip(b,c));print(n,a,b,c,noise,wins,flush=True)
 result['workloads'][f'{n}-{rich}']={'aa':aa,'pairs':pairs,'noise_ms':noise,'base_ms':statistics.median(b),'candidate_ms':statistics.median(c),'wins':wins}
result['load_after']=pathlib.Path('/proc/loadavg').read_text().strip()
(d/'results.json').write_text(json.dumps(result,indent=2)+'\n')
