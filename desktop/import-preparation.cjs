const { prepareMapping, checkMappingNeed, isGeneratedMapping } = require('./auto-mapping.cjs');
const { StaticMappingGenerator } = require('./static-mapping.cjs');
const { selectUnrealVersion, checkChosenVersion } = require('./version-trial.cjs');
const { backendFor } = require('./extractor-backends.cjs');

// Source probing/registration stays with GameImports; this owns Unreal profile preparation.
class ImportPreparation {
  constructor({workspace, executable}, dependencies = {}) {
    this.workspace = workspace;
    this.executable = executable;
    this.dependencies = {prepareMapping, checkMappingNeed, isGeneratedMapping, StaticMappingGenerator, selectUnrealVersion, checkChosenVersion, backendFor, ...dependencies};
  }
  async prepare(root, operation, options, {saveRoot}) {
    // Unreal scan, step 0: decide from package summaries whether a type mapping is needed (worker 'mapping-need').
    // Only 'required' finds/reuses/generates a mapping; 'not-required' keeps the old mapping-free path; 'unknown' never generates.
    // A mapping the user connected manually is always kept. Every failure is fail-soft.
    // Unreal scan, version step: with no version, select one by trial reading; a version not yet saved is checked first.
    // A version is saved only after the scan succeeds (see accept). A rejected choice stops before any work.
    let versionTrial=null,versionSource=null;
    if(operation==='index'&&options.engine==='unreal'){
      const chosen=typeof options.version==='string'&&/^GAME_[A-Za-z0-9_]+$/.test(options.version)?options.version:null,saved=root.settings?.version??null;
      const current=root.credentials.mappingFile??null,manualMapping=current&&!this.dependencies.isGeneratedMapping(this.workspace,current)?current:null;
      const trialOptions={workspace:this.workspace,worker:this.dependencies.backendFor('unreal'),root:root.probe.root,archivePaths:root.probe.sources.filter(s=>/\.(pak|utoc)$/i.test(s.path)).map(s=>s.path),keyFile:root.credentials.keyFile??null,fingerprint:root.probe.fingerprint,family:root.probe.versionInfo?.family?.family,manualMapping,prepareMapping:()=>{this.mappingGenerator??=new this.dependencies.StaticMappingGenerator(this.workspace,this.executable);return this.dependencies.prepareMapping({workspace:this.workspace,root:root.probe.root,current,generate:exe=>this.mappingGenerator.generate(exe),exclude:[this.workspace]});}};
      if(!chosen){versionTrial=await this.dependencies.selectUnrealVersion(trialOptions);if(versionTrial.state==='decided'){options={...options,version:versionTrial.version};versionSource='trial-read';}
        // Provisional (summaries only, no mapping yet): used for this scan, never saved, re-tried once a mapping is connected.
        else if(versionTrial.state==='provisional'){options={...options,version:versionTrial.version};versionSource='trial-summary';}}
      else if(chosen!==saved){
        const check=await this.dependencies.checkChosenVersion({...trialOptions,version:chosen});versionTrial={state:check.state,version:chosen,reason:check.reason??null,evidence:check.evidence};
        if(check.state==='rejected')throw Object.assign(new Error('이 버전으로는 게임 파일을 제대로 읽을 수 없습니다. 다른 버전을 선택해 주세요.'),{code:'UNREAL_VERSION_REJECTED'});
        versionSource=root.probe.versionInfo?.version===chosen?'source-metadata':'user';
      }
    }
    let autoMapping=null;
    if(operation==='index'&&options.engine==='unreal'&&options.autoMapping!==false){
      const current=root.credentials.mappingFile??null;
      if(current&&!this.dependencies.isGeneratedMapping(this.workspace,current))autoMapping={state:'kept-manual',file:current,message:'사용자가 연결한 타입 매핑을 사용합니다.'};
      else{
        const chosen=typeof options.version==='string'&&/^GAME_[A-Za-z0-9_]+$/.test(options.version)?options.version:null;
        const need=await this.dependencies.checkMappingNeed({workspace:this.workspace,worker:this.dependencies.backendFor('unreal'),root:root.probe.root,archivePaths:root.probe.sources.filter(s=>/\.(pak|utoc)$/i.test(s.path)).map(s=>s.path),version:chosen,catalogVersion:chosen?undefined:root.probe.versionInfo?.family?.catalogVersion,keyFile:root.credentials.keyFile??null,fingerprint:root.probe.fingerprint});
        if(need.need==='required'){this.mappingGenerator??=new this.dependencies.StaticMappingGenerator(this.workspace,this.executable);autoMapping=await this.dependencies.prepareMapping({workspace:this.workspace,root:root.probe.root,current,generate:exe=>this.mappingGenerator.generate(exe),exclude:[this.workspace]});autoMapping.message='패키지가 버전 정보 없는 속성을 사용해 타입 매핑이 필요합니다. '+autoMapping.message;}
        else if(need.need==='not-required')autoMapping={state:'not-required',unlink:!!current,message:'패키지에 속성 버전 정보가 있어 타입 매핑이 필요 없습니다.'};
        else autoMapping={state:'need-unknown',file:current??undefined,message:chosen?'타입 매핑 필요 여부를 판정하지 못해(패키지 읽기 실패) 자동 생성하지 않았습니다.':'엔진 버전을 고르면 타입 매핑 필요 여부를 확인합니다. 지금은 자동 생성하지 않았습니다.'};
        autoMapping.need={need:need.need,sampled:need.sampled??0,unversioned:need.unversioned??0,versioned:need.versioned??0,failed:need.failed??0,cached:!!need.cached};
      }
      const nextFile=autoMapping.unlink?undefined:autoMapping.file??current??undefined;
      if(nextFile!==(current??undefined)){const previous=root.credentials,next={...previous};if(nextFile)next.mappingFile=nextFile;else delete next.mappingFile;root.credentials=next;try{await saveRoot();}catch(error){root.credentials=previous;throw error;}root.index=null;root.indexResetReason='타입 매핑 파일 연결이 자동으로 바뀌어 목록이 초기화되었습니다';}
    }
    return {options, versionTrial, versionSource, autoMapping};
  }
}
module.exports = {ImportPreparation};
