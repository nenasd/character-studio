import contextlib,ctypes,io,json,os,sys,tempfile,unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'tools'))
from worker_runtime import run_worker_script,configure_worker_errors,failure_event


class WorkerRuntimeTests(unittest.TestCase):
    def run_script(self,body):
        with tempfile.TemporaryDirectory() as tmp:
            script=Path(tmp)/'fixture.py';script.write_text(body,encoding='utf-8')
            with contextlib.redirect_stdout(io.StringIO()):return run_worker_script(script,[])

    def test_memory_exception_and_child_exit_are_preserved(self):
        with self.assertRaises(ValueError) as caught:self.run_script("import sys\nprint('System.OutOfMemoryException: fixture')\nsys.exit(1)")
        error=caught.exception
        self.assertEqual(error.code,'WORKER_MEMORY_PRESSURE');self.assertEqual(error.details['exitCode'],1)
        self.assertEqual(failure_event(error,'GENERIC')['exitCode'],1)

    def test_explicit_failure_with_exit_zero_is_not_success(self):
        with self.assertRaises(ValueError) as caught:self.run_script("print('{\"status\":\"failed\",\"code\":\"SOURCE_MISSING\",\"message\":\"missing\"}')")
        self.assertEqual(caught.exception.code,'SOURCE_MISSING')

    def test_filename_is_not_memory_pressure_and_success_finishes(self):
        with self.assertRaises(ValueError) as caught:self.run_script("import sys\nprint('Reading System.OutOfMemoryException filename')\nsys.exit(1)")
        self.assertEqual(caught.exception.code,'ANIME_STAGE_FAILED')
        self.run_script("print('{\"status\":\"completed\"}')")

    @unittest.skipUnless(os.name=='nt','Windows worker policy')
    def test_error_mode_is_inherited_by_real_child(self):
        configure_worker_errors()
        self.assertEqual(ctypes.WinDLL('kernel32').GetErrorMode()&3,3)
        self.run_script("import ctypes\nassert ctypes.WinDLL('kernel32').GetErrorMode()&3==3")


if __name__=='__main__':unittest.main()
