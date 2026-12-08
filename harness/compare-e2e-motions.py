from pathlib import Path
import json,hashlib,sys
read=lambda p:json.loads(Path(p).read_text(encoding="utf-8-sig"))
base=Path(read("reports/hit2-e2e/campaign.json")["baseline"])
group=sys.argv[1] if len(sys.argv)>1 else "hit2-indexed-reads-e2e"
new=Path(read(Path("reports")/group/"latest.json")["out"])
def get(out):
 events=[json.loads(x) for x in (out/"ipc-events.jsonl").read_text(encoding="utf-8-sig").splitlines() if x.strip()]
 job=next(e["id"] for e in events if e.get("kind")=="return" and e.get("channel")=="game-import-start" and e.get("operation")=="motions" and e.get("cached")==False)
 folder=Path(".cache/imports/jobs")/job;result=read(folder/"export/result.json");clips=[]
 for file in result["motions"]:
  p=Path(file)
  with p.open("rb") as f:digest=hashlib.file_digest(f,"sha256").hexdigest()
  j=read(p);clips.append({"name":j.get("name"),"source":j.get("source"),"frames":j.get("frames"),"fps":j.get("fps"),"sha256":digest})
 report=read(folder/"result.json");return job,result,clips,report.get("sourceContext")
bjob,bresult,bclips,bcontext=get(base);njob,nresult,nclips,ncontext=get(new)
key=lambda c:(str(c["source"]),str(c["name"]),c["sha256"])
same=sorted(bclips,key=key)==sorted(nclips,key=key)
assert bcontext==ncontext,"Source context differs"
assert same,"Decoded clip content differs"
raw=[]
for x in (Path(".cache/imports/jobs")/njob/"extract.log").read_text(encoding="utf-8-sig").splitlines():
 try:raw.append(json.loads(x))
 except ValueError:pass
r={"status":"passed","baseline":str(base),"candidate":str(new),"baselineJob":bjob,"newJob":njob,"sourceContextEqual":bcontext==ncontext,"decodedClipMultisetByteIdentical":same,"baselineCount":len(bclips),"newCount":len(nclips),"nativeFailures":len(nresult.get("failures",[])),"exportSelectionAudit":next((e for e in raw if e.get("stage")=="motion-export-selection"),None),"clips":nclips,"limits":["One HIT2 original and its configured default motion scope; not all games.","Byte-identical decoded clips do not establish character-specific ownership or visual correctness of every clip.","Existing OS/source caches retained. Whole motion result cache was not reused in compared new worker runs."]}
(new/"motion-comparison.json").write_text(json.dumps(r,ensure_ascii=False,indent=2),encoding="utf-8");print(json.dumps({k:v for k,v in r.items() if k!="clips"},ensure_ascii=True))
