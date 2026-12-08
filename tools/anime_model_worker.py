"""Original model export adapter using ordinary import request/result shapes.

Invoked by the protected host; planning and conversion children run sequentially
inside its job. Does not publish a charpack or decide viewer acceptance.
"""
import json,os,subprocess,sys
from pathlib import Path
import unity_bridge as bridge
from anime_request_plan import prepare_actor_plan,run_adapter_script
from worker_runtime import failure_event


def emit(row):print(json.dumps(row,ensure_ascii=True),flush=True)


def main():
    request_file=Path(sys.argv[1]).resolve();req=json.loads(request_file.read_text(encoding='utf-8-sig'))
    if req.get('operation')!='export' or req.get('backend')!='animestudio':raise ValueError('ANIME_EXPORT_REQUEST_INVALID')
    if req.get('includeMotions') is not False:raise ValueError('ANIME_MODEL_EXPORT_REQUIRES_DEFERRED_MOTIONS')
    out=Path(req['output']).resolve()
    plan_file,plan,selected,source=prepare_actor_plan(req,request_file,out)
    # The plan's actor identity is authoritative: it may be the routed copy of
    # the selected CAB (see actorCopyResolution), and only that copy is loaded.
    actor_source,actor_offset,actor_cab,actor_path_id=plan['selectedActor']['identity']
    config={'files':[s['path'] for s in plan['sources']],'sourcePlan':plan,'readerProfile':'ZZZ',
            'animatorPathID':actor_path_id,'animatorCab':actor_cab,'animatorSource':str(actor_source),
            'animatorSourceOffset':actor_offset,'animatorName':plan['selectedActor']['name'],
            'includeMotions':False,'format':'gltf','output':str(out)}
    config_file=out/'converter-request.json';config_file.write_text(json.dumps(config),encoding='utf-8')
    emit({'stage':'original-model-conversion','cabs':len(plan['cabs'])})
    run_adapter_script('export-unity.py',['--config',str(config_file)])
    report=json.loads((out/'export-report.json').read_text(encoding='utf-8'))
    if report['status']!='exported-needs-viewer-verification' or report['componentAudit']['status']!='pass':raise ValueError('ANIME_SOURCE_COMPONENT_AUDIT_FAILED')
    result={'backend':'animestudio','model':report['output'],'motions':[], 'meshes':report['meshes'],
            'materials':report['materials'],'textures':report['textures'],
            'rendererRefs':[{'name':r['rendererName'],'path':r['rendererPath'],'meshName':(r.get('mesh') or {}).get('name'),
                             'referencePresent':True,'resolved':bool(r.get('mesh')) and not r.get('unresolvedMaterialSlots') and not r.get('unresolvedBoneSlots'),
                             'included':not r.get('excluded',False),'active':None,'sourceEvidence':r} for r in report['componentAudit']['expected']],
            'componentAudit':report['componentAudit'],'sourceSelection':report['sourceSelection'],'motionsDeferred':True,
            'geometryExported':True,'assemblyVerified':False,'nativeSourcePlanFile':str(plan_file)}
    (out/'result.json').write_text(json.dumps(result),encoding='utf-8')
    emit({'status':'completed','stage':'original-model-conversion','meshes':result['meshes'],'assemblyVerified':False})


if __name__=='__main__':
    try:main()
    except Exception as error:
        emit(failure_event(error,'ANIME_MODEL_EXPORT_FAILED'));sys.exit(1)
