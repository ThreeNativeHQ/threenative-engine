import pathlib,struct,json,sys,hashlib
p=pathlib.Path(sys.argv[1]); b=p.read_bytes()
magic,ver,total,n,kind=struct.unpack_from('<5I',b)
assert magic==0x46546c67 and ver==2 and total==len(b) and kind==0x4e4f534a
j=json.loads(b[20:20+n])
length,tag=struct.unpack_from('<II',b,20+n)
assert tag==0x004e4942
data=memoryview(b)[28+n:28+n+length]
size={'SCALAR':1,'VEC2':2,'VEC3':3,'VEC4':4,'MAT4':16,'MAT3':9,'MAT2':4}
bytes_of={5120:1,5121:1,5122:2,5123:2,5125:4,5126:4}
rows=[]
for a in j['accessors']:
 if 'bufferView' not in a or a.get('sparse'):continue
 v=j['bufferViews'][a['bufferView']]
 if 'extensions' in v or v['buffer']!=0:continue
 count=a['count'];item=bytes_of[a['componentType']]*size[a['type']]
 stride=v.get('byteStride',item)
 start=v.get('byteOffset',0)+a.get('byteOffset',0)
 if count==0:continue
 end=start+(count-1)*stride+item
 assert end<=len(data) and end<=v.get('byteOffset',0)+v['byteLength']
 if stride!=item:rows.append((item,stride,count,bytes(data[start:end])))
with open(sys.argv[2],'wb') as f:
 f.write(struct.pack('<I',len(rows)))
 for item,stride,count,b in rows:
  f.write(struct.pack('<IIII',item,stride,count,len(b)));f.write(b)
print(p,hashlib.sha256(p.read_bytes()).hexdigest(),len(rows),sum(x[0]*x[2] for x in rows),[(x[0],x[1],x[2]) for x in rows])
