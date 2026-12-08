"""Shared selected-source planning for model and optional motion requests."""
import json
from pathlib import Path
import unity_bridge as bridge
from worker_runtime import run_worker_script

def run_adapter_script(script,args):
    return run_worker_script(bridge.ROOT/'tools'/script,args)

def prepare_actor_plan(req,request_file,out):
    root=Path(req['root']).resolve();out=Path(out).resolve();selected=req['selection']
    if not out.is_relative_to(request_file.parent):raise ValueError('ANIME_OUTPUT_ESCAPES_JOB')
    if selected.get('type')!='Animator' or not selected.get('cab'):raise ValueError('ANIME_ORIGINAL_ANIMATOR_REQUIRED')
    source=Path(selected['sourceInput']).resolve()
    if not source.is_relative_to(root):raise ValueError('ANIME_SOURCE_ESCAPES_ROOT')
    data_roots=[p for p in source.parents if p.is_relative_to(root) and
                (p/'StreamingAssets/res_version').is_file() and (p/'Persistent/res_version_persist').is_file()]
    if len(data_roots)!=1:raise ValueError('ANIME_RESOURCE_MANIFEST_ROOT_NOT_UNIQUE')
    out.mkdir(parents=True,exist_ok=True);plan_file=out/'native-source-plan.json'
    planning={'operation':'verify-actor-plan','catalog':req['sourceIndexFile'],'data_root':str(data_roots[0]),
              'actor_source':str(source),'actor_offset':selected['sourceOffset'],'actor_cab':selected['cab'],
              'actor_path_id':selected['pathId'],'out':str(plan_file),'expected_fingerprint':req['fingerprint'],
              'model_only':req.get('operation')=='export'}
    planning_file=out/'plan-request.json';planning_file.write_text(json.dumps(planning),encoding='utf-8')
    print(json.dumps({'stage':'original-appearance-plan'}),flush=True)
    run_adapter_script('build-anime-source-plan.py',['--request',str(planning_file)])
    return plan_file,json.loads(plan_file.read_text(encoding='utf-8')),selected,source
