import subprocess,statistics,json,pathlib,hashlib,sys
d=pathlib.Path(sys.argv[1])
result={'baseline':'e696191a4578849f8780e1472fe31a3a30de9d84','compiler':subprocess.check_output(['g++','--version'],text=True).splitlines()[0],'cpu':int(sys.argv[2]),'cpu_model':next(s.split(':',1)[1].strip() for s in pathlib.Path('/proc/cpuinfo').read_text().splitlines() if s.startswith('model name')),'repeats':16,'ticks_per_measurement':100,'binaries':{a:hashlib.sha256((d/a).read_bytes()).hexdigest() for a in ['cull-base2','cull-candidate2']},'workloads':{}}
for n,mode in [(1000,'all'),(4000,'all'),(16000,'all'),(4000,'sphere'),(4000,'box'),(4000,'point')]:
 def run(arm):
  rows=[s.split() for s in subprocess.check_output(['taskset','-c',sys.argv[2],str(d/arm),str(n),'16',mode],text=True).splitlines()]
  return {'ms':[float(s[1]) for s in rows],'checksum':[s[2] for s in rows]}
 aa=[run('cull-base2') for _ in range(3)]
 pairs=[]
 for i in range(5):
  order=['cull-base2','cull-candidate2'] if i%2==0 else ['cull-candidate2','cull-base2']
  p={arm:run(arm) for arm in order}
  assert p['cull-base2']['checksum']==p['cull-candidate2']['checksum'];pairs.append(p)
 m=lambda x:statistics.median(x['ms']);a=[m(x) for x in aa];b=[m(x['cull-base2']) for x in pairs];c=[m(x['cull-candidate2']) for x in pairs]
 noise=max(a)-min(a);wins=sum(x-y>noise for x,y in zip(b,c));print(n,mode,a,b,c,noise,wins,flush=True)
 result['workloads'][f'{n}-{mode}']={'aa':aa,'pairs':pairs,'noise_ms':noise,'base_ms':statistics.median(b),'candidate_ms':statistics.median(c),'wins':wins}
(d/'cull-results.json').write_text(json.dumps(result,indent=2))
