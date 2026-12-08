import json,sys,tempfile,unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'tools'))
from anime_request_plan import run_adapter_script


class AdapterFailureTests(unittest.TestCase):
    def test_source_plan_error_reaches_parent_instead_of_generic_stage_error(self):
        with tempfile.TemporaryDirectory() as tmp:
            job=Path(tmp);request=job/'plan-request.json'
            request.write_text(json.dumps({'operation':'invalid'}),encoding='utf-8')
            with self.assertRaisesRegex(ValueError,'ACTOR_PLAN_OPERATION_INVALID') as caught:
                run_adapter_script('build-anime-source-plan.py',['--request',str(request)])
            self.assertEqual(caught.exception.code,'ANIME_SOURCE_PLAN_FAILED')


if __name__=='__main__':unittest.main()
