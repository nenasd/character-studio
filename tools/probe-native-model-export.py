"""Protected selected model conversion probe; not app/model acceptance."""
import json,os,subprocess,sys
from pathlib import Path
import unity_bridge as bridge

def main():
    request_file=Path(sys.argv[1]).resolve();request=json.loads(request_file.read_text(encoding='utf-8-sig'))
    if request.get('operation')!='verify-model-conversion':raise ValueError('NATIVE_MODEL_PROBE_OPERATION_INVALID')
    output=Path(request['output']).resolve();plan_file=Path(request['sourcePlanFile']).resolve();root=Path(request['root']).resolve()
    if not output.is_relative_to(request_file.parent) or not plan_file.is_relative_to(request_file.parent):raise ValueError('NATIVE_MODEL_PROBE_ESCAPES_JOB')
    plan=json.loads(plan_file.read_text(encoding='utf-8-sig'));actor=request['actor']
    if any(not Path(s['path']).resolve().is_relative_to(root) for s in plan['sources']):raise ValueError('NATIVE_MODEL_PROBE_SOURCE_ESCAPES_ROOT')
    if not any(r['name']==actor['cab'] and r['offset']==actor['offset'] and Path(r['source']).resolve()==Path(actor['source']).resolve() for r in plan['cabs']):raise ValueError('NATIVE_MODEL_PROBE_ACTOR_NOT_IN_PLAN')
    output.mkdir(parents=True,exist_ok=True)
    config={'files':[s['path'] for s in plan['sources']],'sourcePlan':plan,'readerProfile':'ZZZ','animatorName':actor['name'],
        'animatorPathID':actor['pathId'],'animatorCab':actor['cab'],'animatorSource':actor['source'],'animatorSourceOffset':actor['offset'],
        'includeMotions':False,'format':'gltf','output':str(output)}
    config_file=output/'config.json';config_file.write_text(json.dumps(config,ensure_ascii=False,indent=2),encoding='utf-8')
    env={**os.environ,'PYTHONDONTWRITEBYTECODE':'1','TEMP':str(output),'TMP':str(output),'TMPDIR':str(output)}
    print(json.dumps({'stage':'native-model-conversion','sourceCabs':len(plan['cabs']),'motionBodiesRequested':False}),flush=True)
    log_file=output/'conversion.log'
    with log_file.open('w',encoding='utf-8') as log:
        result=subprocess.run([sys.executable,str(bridge.ROOT/'tools/export-unity.py'),'--config',str(config_file)],env=env,stdout=log,stderr=subprocess.STDOUT)
    report_file=output/'export-report.json'
    report=json.loads(report_file.read_text(encoding='utf-8')) if report_file.is_file() else None
    proof={'scope':'protected original model conversion only; no selected appearance, UI, material render, motion or package acceptance',
        'exitCode':result.returncode,'report':report,'assemblyVerified':False}
    (output/'probe-result.json').write_text(json.dumps(proof,ensure_ascii=False,indent=2),encoding='utf-8')
    print(json.dumps({'stage':'native-model-conversion-finished','exitCode':result.returncode,'meshes':report.get('meshes') if report else None,'log':str(log_file),'assemblyVerified':False}),flush=True)
    if result.returncode:
        with log_file.open('rb') as log:
            log.seek(max(0,log_file.stat().st_size-4096));print(log.read().decode('utf-8',errors='replace'),flush=True)
    return result.returncode

if __name__=='__main__':
    try:sys.exit(main())
    except Exception as error:
        print(json.dumps({'status':'failed','code':'NATIVE_MODEL_PROBE_FAILED','message':str(error)}),flush=True);sys.exit(1)
