import sys,pathlib,hashlib,subprocess,statistics,json
d=pathlib.Path(sys.argv[1]);cpu=sys.argv[2]
out={'baseline':'3bc485fbf609bb6e184cd91209fb6c7f9e0df500','compiler':subprocess.check_output(['g++','--version'],text=True).splitlines()[0],'cpu':int(cpu),'binaries':{a:hashlib.sha256((d/a).read_bytes()).hexdigest() for a in ['base','candidate']},'workloads':{}}
for n,mode in [(64,0),(1000,0),(1000,1),(4000,1),(4000,2),(4000,3),(4000,4),(4000,5),(4000,6)]:
 def run(a):
  rows=[s.split() for s in subprocess.check_output(['taskset','-c',cpu,str(d/a),str(n),str(mode)],text=True).splitlines()]
  assert len(rows)==32
  return {'ms':[float(x[0]) for x in rows],'hash':[x[1] for x in rows]}
 med=lambda a:statistics.median(a['ms'])
 aa=[run('base') for _ in range(3)];pairs=[]
 for i in range(5):
  p={a:run(a) for a in (['base','candidate'] if i%2==0 else ['candidate','base'])}
  assert p['base']['hash']==p['candidate']['hash'];pairs.append(p)
 noise=max(map(med,aa))-min(map(med,aa));b=[med(p['base']) for p in pairs];c=[med(p['candidate']) for p in pairs]
 wins=sum(x-y>noise for x,y in zip(b,c));print(n,mode,statistics.median(b),statistics.median(c),noise,wins,flush=True)
 out['workloads'][f'{n}/{mode}']={'aa':aa,'pairs':pairs,'noise':noise,'base':statistics.median(b),'candidate':statistics.median(c),'wins':wins}
(d/'results.json').write_text(json.dumps(out,indent=2)+'\n')
