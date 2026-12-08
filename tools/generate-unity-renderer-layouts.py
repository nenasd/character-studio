"""Generate bundled renderer layouts from the pinned UnityPy TPK; no runtime network lookup."""
import hashlib,json,pathlib
import UnityPy
from UnityPy.helpers.Tpk import get_typetree,generate_node
if UnityPy.__version__!='1.25.4': raise RuntimeError('Expected UnityPy 1.25.4; review schema changes before updating')
root=pathlib.Path(__file__).resolve().parents[1]
tpk=pathlib.Path(UnityPy.__file__).parent/'resources/lzma.tpk'
rows=[]
for class_id in [23,137]:
 for version,entry in get_typetree().ClassInformation[class_id]:
  if entry is None or version.major<2023: continue
  full=f'{version.major}.{version.minor}.{version.build}{version.type_str}{version.type_number}'
  node=generate_node(entry);nodes=[]
  def visit(n,depth=0):
   nodes.append(dict(type=n.m_Type,name=n.m_Name,level=depth,byteSize=n.m_ByteSize,index=len(nodes),version=n.m_Version,metaFlag=n.m_MetaFlag))
   for child in n.m_Children:visit(child,depth+1)
  visit(node)
  rows.append(dict(classId=class_id,since=full,nodes=nodes))
output=dict(schemaVersion=1,source='UnityPy 1.25.4 bundled AssetRipper-derived TPK release layouts',sourceUrl='https://github.com/K0lb3/UnityPy',tpkSha256=hashlib.sha256(tpk.read_bytes()).hexdigest(),applyFrom='6000.0.0f1',applyBefore='6000.5.0a1',layouts=rows)
(root/'tools/unity-worker/Data/renderer-layouts.json').write_text(json.dumps(output,separators=(',',':')),encoding='utf-8')
print('Generated',len(rows),'versioned renderer layouts')
