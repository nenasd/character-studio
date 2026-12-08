const adapters={
  hit2:{engine:'unreal',script:'tools/extract-hit2-entry.cjs',args:(r,out)=>['--entry',r.entry,'--output',out,...(r.classCode?['--class-code',r.classCode]:[]),...(r.hair?['--hair',r.hair]:[])]},
  zzz:{engine:'unity',script:'tools/extract-zzz-entry.mjs',args:(r,out)=>['--character',r.character,'--variant',r.variant??'default','--output',out]}
};
function preparationCommand(recipe,output){
  const adapter=adapters[recipe?.game];if(!adapter){const error=new Error(`추출 어댑터가 등록되지 않은 게임입니다: ${recipe?.game}`);error.code='UNSUPPORTED_GAME_ADAPTER';throw error;}
  const args=adapter.args(recipe,output);if(args.some(v=>typeof v!=='string'||!v))throw new Error('추출 recipe의 원본 식별자와 출력 경로를 확인하세요.');
  return {engine:adapter.engine,script:adapter.script,args:[adapter.script,...args]};
}
module.exports={preparationCommand};
