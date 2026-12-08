/** Shared source-evidence policy. A verified subset is not complete game/runtime appearance. */
export const requiredChecks = Object.freeze(['geometry', 'identity', 'skeleton', 'parts', 'materials', 'textures']);
export function assessAssembly(input) {
  if(!input || !Array.isArray(input.checks))throw Error('Assembly evidence checks must be an array');
  const seen=new Set();
  for(const row of input.checks){
    if(!row || !requiredChecks.includes(row.id) || seen.has(row.id))throw Error('Unknown or duplicate assembly check: '+row?.id);
    if(row.evidence!==undefined&&!Array.isArray(row.evidence))throw Error('Assembly evidence must be an array: '+row.id);
    seen.add(row.id);
  }
  const checks = requiredChecks.map(id => {
    const row = input.checks?.find(c => c.id === id);
    const state = row?.state ?? 'unknown';
    if (!['verified', 'missing', 'ambiguous', 'unknown', 'not-required', 'failed'].includes(state)) throw Error('Invalid check state: '+id);
    const evidence = (row?.evidence ?? []).filter(x => typeof x === 'string' && x.trim());
    // Neither a claimed pass nor a claimed exemption is evidence by itself.
    return {id, state:['verified','not-required'].includes(state)&&!evidence.length?'unknown':state,evidence};
  });
  const geometry = checks.find(c => c.id === 'geometry');
  const diagnosticState = ['missing','failed'].includes(geometry.state) ? 'failed'
    : checks.some(c => ['missing','ambiguous','failed'].includes(c.state)) ? 'partial'
    : checks.some(c => c.state === 'unknown') ? 'unverified' : 'verified';
  const status=diagnosticState==='verified'?'verified':'failed';
  return {schemaVersion:2,scope:'source-assembly-evidence-only',status,diagnosticState,assemblyVerified:status==='verified',checks,
    motions:input.motions??'not-assessed',viewerVerified:input.viewerVerified===true,originalGameAppearanceVerified:false};
}

/** Validate optional persisted evidence before a viewer installs any candidate.
 * This checks the contract and derived verdict; it is not a new source proof.
 */
export function validateSourceAssemblySummary(value){
  if(value===undefined)return null;
  if(!value||value.version!==1||typeof value.modelRequested!=='boolean')throw Error('Unsupported source assembly summary');
  if(!value.modelRequested){if(value.assembly!==null)throw Error('Motion-only summary cannot claim model acceptance');return value;}
  const assembly=value.assembly;
  if(!assembly||assembly.schemaVersion!==2||assembly.scope!=='source-assembly-evidence-only'||assembly.checks?.length!==requiredChecks.length)throw Error('Invalid source assembly evidence contract');
  const derived=assessAssembly(assembly);
  for(const key of ['status','diagnosticState','assemblyVerified'])if(assembly[key]!==derived[key])throw Error('Source assembly verdict disagrees with its evidence: '+key);
  for(const row of derived.checks)if(assembly.checks.find(c=>c.id===row.id)?.state!==row.state)throw Error('Source assembly check lacks its claimed evidence: '+row.id);
  return value;
}

/** Combine freshly computed draw evidence with source obligations. A new
 * successful decode cannot erase a source missing/ambiguous relationship.
 */
export function assessCandidateAssembly(summary,geometry){
  validateSourceAssemblySummary(summary);
  if(!geometry||geometry.version!==1||geometry.scope!=='decoded-visible-draw-geometry'||geometry.status!=='verified'||!Number.isSafeInteger(geometry.triangles)||geometry.triangles<=0)throw Error('Missing actual candidate geometry evidence');
  if(summary?.modelRequested===false)throw Error('Cannot assess a model from motion-only evidence');
  const checks=requiredChecks.map(id=>{
    const original=summary?.assembly?.checks.find(c=>c.id===id);
    const row=original?{...original,evidence:[...original.evidence]}:{id,state:'unknown',evidence:[]};
    if(id==='geometry'&&row.state==='unknown'){
      row.state='verified';row.evidence.push('Actual decoded draw ranges, triangle indices, referenced positions and world transforms are finite and valid; source identity and skin deformation are assessed separately');
    }
    return row;
  });
  return {...assessAssembly({checks,motions:summary?.assembly?.motions,viewerVerified:false}),
    conversionGeometryVerified:true,sourceDiscoveryComplete:summary?.completeAppearanceVerified===true};
}
