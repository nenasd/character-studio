from pathlib import Path
import json,sys,statistics
read=lambda p:json.loads(Path(p).read_text(encoding="utf-8-sig"))
group=sys.argv[1] if len(sys.argv)>1 else "hit2-e2e"
b=Path(sys.argv[2]) if len(sys.argv)>2 else Path(read(Path("reports")/group/"latest.json")["out"]);r=read(b/"report.json")
def lines(name):return [json.loads(x) for x in (b/name).read_text(encoding="utf-8-sig").splitlines() if x.strip()]
events=lines("ipc-events.jsonl");samples=[s for s in lines("system-samples.jsonl") if "processes" in s];stages={s["stage"]:s for s in r["runs"]};timings={}
for prefix in ["first","repeat"]:
 if prefix+"-motion-finished" not in stages:continue
 delta=lambda a,z:round(stages[prefix+"-"+z]["elapsedSeconds"]-stages[prefix+"-"+a]["elapsedSeconds"],3)
 timings[prefix]={"indexSeconds":delta("folder-start","index-ready"),"modelSeconds":delta("model-start","model-ready"),"motionSeconds":delta("motion-start","motion-finished"),"totalSeconds":delta("folder-start","motion-finished")}
jobs=[];native={};raw=[];model={}
for e in events:
 if e.get("kind")!="return" or e.get("channel")!="game-import-start":continue
 d=Path(".cache/imports/jobs")/e["id"];files=[x for x in d.rglob("*") if x.is_file()];row={"id":e["id"],"operation":e.get("operation"),"cached":e.get("cached"),"files":len(files),"finalBytes":sum(x.stat().st_size for x in files)};jobs.append(row)
 if row["operation"]=="export" and (d/"result.json").exists():model=read(d/"result.json")
 if row["operation"]=="motions" and (d/"export/result.json").exists():
  native=read(d/"export/result.json")
  for x in (d/"extract.log").read_text(encoding="utf-8-sig").splitlines():
   try:raw.append(json.loads(x))
   except ValueError:pass
progress=[]
for e in events:
 p=e.get("progress") or {}
 if p.get("stage")=="resolve-motions":progress.append({"time":e["time"],"completed":p.get("completed"),"total":p.get("total")})
drives=[]
for name in ["C","F"]:
 values=[next(d["freeBytes"] for d in s["drives"] if d["name"]==name) for s in samples];drives.append({"name":name,"startFreeBytes":values[0],"endFreeBytes":values[-1],"minimumFreeBytes":min(values),"freeDecreaseBytes":values[0]-values[-1]})
workers=[p for s in samples for p in s["processes"] if p["name"].startswith("CharacterStudio.")]
jobPeaks={}
for s in samples:
 for j in s.get("jobs",[]):
  jbytes=j.get("bytes") or 0
  if jbytes>(jobPeaks.get(j["id"],{}).get("bytes") or -1):jobPeaks[j["id"]]={**j,"time":s["time"]}
resource={"samples":len(samples),"combinedRssObservedPeakBytes":max(sum(p["workingSet"] for p in s["processes"]) for s in samples),"nativeOsHighWaterObservedBytes":max((p["peakWorkingSet"] for p in workers),default=0),"drives":drives,"jobObservedPeaks":jobPeaks,"pagefileMaximumObservedMiB":max((p["currentMiB"] for s in samples for p in s["pagefiles"]),default=0),"memoryWaitEvents":sum(e.get("stage")=="waiting-memory" for e in raw),"memoryReductionEvents":sum(e.get("stage")=="reduce-memory-batch" for e in raw)}
summary={"status":r["status"],"target":r["target"],"version":r["version"],"cacheCondition":r["cacheCondition"],"timings":timings,"clipsFirst":r.get("firstMotionCount"),"clipsRepeat":r.get("repeatMotionCount"),"playback":r.get("playback"),"resources":resource,"jobs":jobs,"modelSourceContext":model.get("sourceContext"),"modelAuditStatus":model.get("manifest",{}).get("componentAudit",{}).get("status"),"nativeKeys":list(native),"nativeCounts":{k:len(v) if isinstance(v,list) else v for k,v in native.items() if k in ["motions","failures","additiveUnsupported","unloadedArchives","skeleton","motionScope","motionLimit"]},"searchPlan":[e for e in raw if e.get("stage")=="motion-search-plan"],"progress":progress,"registryByteIdentical":r.get("registryUnchanged")}
(b/"analysis.json").write_text(json.dumps(summary,ensure_ascii=False,indent=2),encoding="utf-8");print(json.dumps({"status":summary["status"],"timings":timings,"clipsFirst":summary["clipsFirst"],"resources":resource,"nativeCounts":summary["nativeCounts"]},ensure_ascii=True))

from datetime import datetime
parse=lambda s:datetime.fromisoformat(s.replace("Z","+00:00"))
bins=[]
for lo,hi in [(100,10000),(10000,15000),(15000,16000),(16000,17000),(17000,18000),(18000,19000)]:
 x=next((e for e in progress if e["completed"]>=lo),None);y=next((e for e in progress if e["completed"]>=hi),None)
 if x and y:bins.append({"from":x["completed"],"to":y["completed"],"seconds":round((parse(y["time"])-parse(x["time"])).total_seconds(),3)})
summary["progressIntervals"]=bins
(b/"analysis.json").write_text(json.dumps(summary,ensure_ascii=False,indent=2),encoding="utf-8")
md=["# HIT2 실제 앱 완주 실측", "", "2026-11-03 / 앱 "+r["version"]+" / "+r["status"], "", "대상: "+str(r["target"]), "", "정상 배포 앱과 실제 추출기를 사용했다. 폴더 대화상자 응답만 자동화했으며 원본 IPC 결과를 바꾸지 않았다. 등록 폴더·키·라이브러리·기존 캐시를 삭제하지 않았다. 초기 캐시 상태의 실측이 아니다.", "", "| 단계 | 첫 실행 | 동일 입력 재실행 |", "| --- | ---: | ---: |"]
for key,label in [("indexSeconds","폴더 → 목록"),("modelSeconds","모델 열기"),("motionSeconds","모션 조사·변환·연결"),("totalSeconds","폴더 → 모션 준비")]:
 md.append("| "+label+" | "+str(timings.get("first",{}).get(key))+"초 | "+str(timings.get("repeat",{}).get(key))+"초 |")
md.extend(["", "첫 결과 클립 수: "+str(r.get("firstMotionCount"))+" / 재실행: "+str(r.get("repeatMotionCount")), "", "## 조사 속도", "", "진행은 100개마다 기록되고 IPC 조회 시점에 일부 중간 표시는 건너뛸 수 있다. 아래 구간은 실제로 관측된 양 끝의 시각 차이다.", "", "| 진행 구간 | 소요 시간 |", "| --- | ---: |"])
for x in bins:md.append("| "+str(x["from"])+" → "+str(x["to"])+" | "+str(x["seconds"])+"초 |")
md.extend(["", "후보 종류는 candidate-kinds.json에 기록했다. DataTable·WidgetBlueprint 등 모션 외 자료도 후보이며, 현재는 모든 제외되지 않은 export를 실제로 역직렬화한 뒤 UAnimSequence인지 판정한다. 후반 감속과 관련된 구조적 후보지만, 개별 패키지 소요 시간까지 계측하지 않았으므로 특정 클래스별 비용을 확정하지 않는다. 이름만으로 후보를 잘라내는 수정은 하지 않았다.", "", "## 자원", "", "- 앱·작업기 합계 RSS 관측 최고: "+str(round(resource["combinedRssObservedPeakBytes"]/1024**3,3))+"GiB", "- 원본 작업기 OS working-set high-water 관측 최고: "+str(round(resource["nativeOsHighWaterObservedBytes"]/1024**3,3))+"GiB", "- 메모리 대기 이벤트: "+str(resource["memoryWaitEvents"]), "- 메모리 배치 축소 이벤트: "+str(resource["memoryReductionEvents"]), "- 페이지 파일 사용량 관측 최고: "+str(resource["pagefileMaximumObservedMiB"])+"MiB"])
for d in drives:md.append("- "+d["name"]+" 여유 감소: "+str(round(d["freeDecreaseBytes"]/1024**2,2))+"MiB (전체 시스템 관측)")
md.extend(["", "수정된 계측기로 각 작업 폴더의 중간 파일 수·용량도 수집했다. 전체 시계열은 system-samples.jsonl, 작업별 관측 최대 및 최종 크기는 analysis.json을 참조한다. 5초 간격 관측 및 OS high-water이며 모든 순간 최대를 보장하지 않는다.", "", "## 실제 재생", "", json.dumps(r.get("playback"),ensure_ascii=False,indent=2), "", "## 범위와 미완료", "", "재실행이 완성 결과 캐시를 적중했다면 그 시간은 재해석 속도나 알고리즘 개선 배수로 해석하지 않는다. 표본 클립의 시간 진행·픽셀 변화와 캡처를 검증하며 모든 클립의 동작·캐릭터 전용 여부는 별도다. 모델 부품/재질 품질 경고는 유지한다. 실제 장시간 취소·재시도·오래된 결과 거부는 이번 정상 완주와 별도 점검이다. 후보 전체를 처리했다는 것과 모든 게임 모션의 완전성은 다르다.", "", "모델 원본 문맥·해석 실패/미지원 가산 모션 수·캐시 적중 여부는 analysis.json과 원본 result.json에 남긴다. 등록 파일은 폴더 재선택에 따른 updatedAt 변경이 가능하므로 바이트 동일성만으로 삭제 여부를 판정하지 않는다."])
(b/"README.md").write_text("\n".join(md)+"\n",encoding="utf-8")
