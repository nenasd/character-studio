// Keep terminal events and crash evidence independently of the bounded log tail.
// stdout/stderr can arrive interleaved and split at arbitrary byte boundaries.
const MEMORY = /(?:^|\s)(?:System\.)?OutOfMemoryException(?:\s*:|\s*$)|\bMemoryError(?:\s*:|\s*$)|\bstd::bad_alloc\b|(?:^|\s)out of memory(?:\s|[.!:]|$)/im;
const STACK = /^\s*Stack overflow\.\s*$|\bSystem\.StackOverflowException\s*:/mi;
const GENERIC = new Set(['BACKEND_EXIT_FAILED','EXTRACTION_FAILED','ANIME_STAGE_FAILED','ANIME_MODEL_EXPORT_FAILED','ANIME_MOTION_FAILED','ANIME_READER_HOST_FAILED']);

class WorkerOutput {
  constructor(limit=20000) {
    this.limit=limit;this.tail='';this.pending=new Map();
    this.terminal=null;this.stage=null;this.memory=false;this.stack=false;
  }
  append(data,source='stdout') {
    const text=String(data);this.tail=(this.tail+text).slice(-this.limit);
    const lines=((this.pending.get(source)??'')+text).split(/\r?\n/);
    this.pending.set(source,lines.pop().slice(-65536));
    for(const line of lines)this.line(line);
  }
  line(line) {
    this.memory ||= MEMORY.test(line);this.stack ||= STACK.test(line);
    let event;try{event=JSON.parse(line);}catch{return;}
    if(!event||typeof event!=='object'||Array.isArray(event))return;
    if(typeof event.stage==='string'&&event.stage!=='worker-resources')this.stage=event.stage;
    if(event.status==='failed'||event.status==='completed')this.terminal=event;
  }
  finish(exitCode,signal=null) {
    for(const line of this.pending.values())if(line)this.line(line);
    this.pending.clear();
    const failure=this.terminal?.status==='failed'?this.terminal:null;
    if(exitCode===0&&!signal&&!failure)return null;
    const status=Number.isInteger(failure?.exitCode)?failure.exitCode>>>0:Number.isInteger(exitCode)?exitCode>>>0:null;
    const memory=this.memory||[0xc0000017,0xc000012d].includes(status);
    const stack=this.stack||status===0xc00000fd;
    const runtime=status===0xe0434352;
    const native=[0xc0000005,0xc0000409].includes(status);
    const fallback=stack?'WORKER_STACK_OVERFLOW':memory?'WORKER_MEMORY_PRESSURE':runtime?'WORKER_RUNTIME_CRASH':native?'WORKER_NATIVE_CRASH':signal?'WORKER_TERMINATED':'BACKEND_EXIT_FAILED';
    const code=(!failure?.code||GENERIC.has(failure.code)&&(memory||stack||runtime||native||signal))?fallback:failure.code;
    const messages={
      WORKER_MEMORY_PRESSURE:'추출기가 메모리 한도에 도달했습니다.',
      WORKER_STACK_OVERFLOW:'추출기가 스택 오버플로로 종료됐습니다.',
      WORKER_RUNTIME_CRASH:'추출기 런타임이 예기치 않게 종료됐습니다. 진단 기록을 확인하세요.',
      WORKER_NATIVE_CRASH:'추출기의 네이티브 구성 요소가 충돌했습니다. 진단 기록을 확인하세요.',
      WORKER_TERMINATED:'추출기 프로세스가 종료됐습니다.',
      BACKEND_EXIT_FAILED:'추출기가 실패했습니다. 진단 기록을 확인하세요.',
    };
    return {code,message:typeof failure?.message==='string'?failure.message:messages[code]??messages.BACKEND_EXIT_FAILED,
      workerStage:failure?.workerStage??this.stage,
      ...(failure?.phase?{phase:failure.phase}:{}),exitCode:failure?.exitCode??exitCode,signal:failure?.signal??signal,
      ...(failure?.exceptionCode?{exceptionCode:failure.exceptionCode}:status!==null&&status>=0x80000000?{exceptionCode:'0x'+status.toString(16).padStart(8,'0')}:{})};
  }
}
module.exports={WorkerOutput};
