import subprocess,statistics,json,pathlib,hashlib,sys
d=pathlib.Path(sys.argv[1]); cpu=sys.argv[2]
arms={'base':'base','candidate':'candidate'}
result={'baseline':'d7f5c07677977483e14fe58b57d48b415c41c15e','compiler':subprocess.check_output(['g++','--version'],text=True).splitlines()[0],'cpu':int(cpu),'load_before':pathlib.Path('/proc/loadavg').read_text().strip(),'binaries':{a:hashlib.sha256((d/n).read_bytes()).hexdigest() for a,n in arms.items()},'workloads':{}}
for n,mode in [(64,0),(1000,0),(1000,1),(4000,1),(4000,2)]:
 def run(a):
  rows=[s.split() for s in subprocess.check_output(['taskset','-c',cpu,str(d/arms[a]),str(n),str(mode)],text=True).splitlines()]
  assert len(rows)==32
  return {'ms':[float(s[1]) for s in rows],'checksum':[s[2] for s in rows]}
 aa=[run('base') for _ in range(3)]
 pairs=[]
 for i in range(5):
  p={a:run(a) for a in (['base','candidate'] if i%2==0 else ['candidate','base'])}
  assert p['base']['checksum']==p['candidate']['checksum']
  pairs.append(p)
 m=lambda x:statistics.median(x['ms'])
 a=[m(x) for x in aa];b=[m(x['base']) for x in pairs];c=[m(x['candidate']) for x in pairs]
 noise=max(a)-min(a);wins=sum(x-y>noise for x,y in zip(b,c))
 print(n,mode,a,b,c,noise,wins,flush=True)
 result['workloads'][f'{n}/{mode}']={'aa':aa,'pairs':pairs,'noise_ms':noise,'base_ms':statistics.median(b),'candidate_ms':statistics.median(c),'wins':wins}
 (d/'results.json').write_text(json.dumps(result,indent=2)+'\n')
result['load_after']=pathlib.Path('/proc/loadavg').read_text().strip()
(d/'results.json').write_text(json.dumps(result,indent=2)+'\n')
