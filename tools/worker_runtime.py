"""Noninteractive worker children and bounded, structured failure propagation."""
import ctypes,json,os,re,subprocess,sys

MEMORY=re.compile(r'(?:^|\s)(?:System\.)?OutOfMemoryException(?:\s*:|\s*$)|\bMemoryError(?:\s*:|\s*$)|\bstd::bad_alloc\b|(?:^|\s)out of memory(?:\s|[.!:]|$)',re.I)


def configure_worker_errors():
    if os.name!='nt':return
    kernel=ctypes.WinDLL('kernel32',use_last_error=True)
    kernel.GetErrorMode.restype=ctypes.c_uint
    kernel.SetErrorMode.argtypes=[ctypes.c_uint]
    kernel.SetErrorMode(kernel.GetErrorMode()|0x1|0x2)
    kernel.WerSetFlags.argtypes=[ctypes.c_uint];kernel.WerSetFlags.restype=ctypes.c_long
    status=kernel.WerSetFlags(0x20)
    if status<0:raise OSError(status,'Worker error reporting could not be configured')


def failure_event(error,default_code):
    memory=isinstance(error,MemoryError) or 'outofmemory' in type(error).__name__.lower()
    return {'status':'failed','code':'WORKER_MEMORY_PRESSURE' if memory else getattr(error,'code',default_code),
            'message':str(error),**getattr(error,'details',{})}


def run_worker_script(script,args):
    configure_worker_errors()
    options={'stdout':subprocess.PIPE,'stderr':subprocess.STDOUT,'text':True,'encoding':'utf-8','errors':'replace'}
    if os.name=='nt':options['creationflags']=subprocess.CREATE_NO_WINDOW
    terminal=None;pressure=False;stage=None
    with subprocess.Popen([sys.executable,str(script),*args],**options) as child:
        with child.stdout:
            for line in child.stdout:
                print(line,end='',flush=True)
                pressure |= bool(MEMORY.search(line.rstrip()))
                try:row=json.loads(line)
                except ValueError:continue
                if not isinstance(row,dict):continue
                if row.get('stage') and row['stage']!='worker-resources':stage=row['stage']
                if row.get('status') in ('failed','completed'):terminal=row
        code=child.wait()
    failure=terminal if terminal and terminal.get('status')=='failed' else None
    if code==0 and not failure:return
    status=code&0xffffffff
    pressure |= status in (0xc0000017,0xc000012d)
    fallback='WORKER_MEMORY_PRESSURE' if pressure else 'WORKER_RUNTIME_CRASH' if status==0xe0434352 else 'WORKER_NATIVE_CRASH' if status in (0xc0000005,0xc0000409) else 'ANIME_STAGE_FAILED'
    error=ValueError(failure.get('message') if failure else 'Worker failed: '+os.path.basename(script))
    error.code='WORKER_MEMORY_PRESSURE' if pressure else failure.get('code',fallback) if failure else fallback
    error.details={'exitCode':code,'workerStage':(failure or {}).get('workerStage',stage)}
    if status>=0x80000000:error.details['exceptionCode']='0x'+format(status,'08x')
    raise error
