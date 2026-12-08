using System.Collections;
using AssetStudio;
using System.Text.Json;
record UnityPartPlan(Dictionary<Renderer,bool> Activation,object[] Evidence,Dictionary<Renderer,string>? Contexts=null,UnityPartSlotPlan[]? Slots=null,HashSet<Renderer>? Optional=null,string? SlotProblem=null,object? SlotSource=null);
// One original slot option. Renderers map to their verified context (null = always with the option).
record UnityPartOption(long VariantId,long Order,bool Default,string[] Tokens,Dictionary<Renderer,string?> Renderers,string? Problem,string[]? NameInferredTokens=null);
record UnityPartSlotPlan(long SlotId,long Order,UnityPartOption[] Options);
static class UnityRuntimeParts {
 public static UnityPartPlan VerifyContexts(UnityPartPlan plan,Dictionary<string,string> paths,Func<Transform,string> sourcePath,object contract,string output){
  if(plan.Contexts?.Count is not >0)return plan;
  var required=new Dictionary<string,string>();string? reason=null;
  foreach(var (renderer,context)in plan.Contexts){if(!renderer.m_GameObject.TryGet(out var go)||!paths.TryGetValue(sourcePath(go.m_Transform),out var path)){reason="SOURCE_PART_CONTEXT_OUTPUT_MISSING";break;}if(required.TryGetValue(path,out var previous)&&previous!=context){reason="SOURCE_PART_CONTEXT_OUTPUT_CONFLICT";break;}required[path]=context;}
  if(reason==null)try{var completed=SourcePartContexts.Complete(required,JsonSerializer.SerializeToElement(contract),new("verified-resource-schema-context-containers",string.Join(';',plan.Contexts.Select(p=>Key(p.Key)+":"+p.Value)),true));reason=SourcePartContexts.Verify(required,completed);if(reason==null)File.WriteAllText(Path.Combine(output,"source-render-contexts.json"),completed.GetRawText());}
  catch(Exception e)when(e is InvalidDataException or IOException or InvalidOperationException or ArgumentException){reason=e.Message;}
  var evidence=new{basis="selected-resource-context-and-original-visibility-contract",required,state=reason==null?"resolved-contexts":"unresolved",reason};
  return plan with{Evidence=[..plan.Evidence,evidence]};
 }
 static IEnumerable<GameObject> Nodes(GameObject root){yield return root;foreach(var p in root.m_Transform?.m_Children??[])if(p.TryGet(out var t)&&t.m_GameObject.TryGet(out var child))foreach(var go in Nodes(child))yield return go;}
 static IEnumerable<(GameObject Owner,Renderer Renderer)> Renderers(GameObject root)=>Nodes(root).SelectMany(go=>new Renderer?[]{go.m_SkinnedMeshRenderer,go.m_MeshRenderer}.Where(r=>r!=null).Select(r=>(go,r!)));
 static string Key(AssetStudio.Object obj)=>obj.assetsFile.fileName+"|"+obj.m_PathID;
 static string[] Materials(Renderer r)=>r.m_Materials.Select(p=>p.TryGet(out var m)?Key(m):"unresolved:"+p.m_FileID+"|"+p.m_PathID).ToArray();
 static string VerifyTargetSkin(Renderer descriptor,Renderer target,string name,IReadOnlyDictionary<Renderer,string> paths){
  if(descriptor is not SkinnedMeshRenderer source||target is not SkinnedMeshRenderer skin)return "original-static-renderer-slot";
  if(!skin.m_Mesh.TryGet(out var mesh))throw new InvalidDataException("SOURCE_RESOURCE_TARGET_MESH_MISSING: "+name);mesh.ProcessData();
  if(skin.m_Bones.Count==0||mesh.m_BindPose.Length!=skin.m_Bones.Count||skin.m_Bones.Any(p=>!p.TryGet(out _)))throw new InvalidDataException("SOURCE_RESOURCE_TARGET_SKIN_UNVERIFIED: "+name);
  // The referenced object is a detached resource descriptor, not the rig being imported.
  // Keep the actor slot's ORIGINAL mesh/bones. Never transfer a template's empty bone array.
  if(source.m_Mesh.m_PathID!=0){if(!source.m_Mesh.TryGet(out var declared)||Key(declared)!=Key(mesh))throw new InvalidDataException("SOURCE_RESOURCE_MESH_IDENTITY_CONFLICT: "+name);return "original-direct-mesh-reference-and-existing-actor-skin";}
  if(!paths.TryGetValue(target,out var path)||Path.GetFileNameWithoutExtension(path.Replace('\\','/'))!=name)throw new InvalidDataException("SOURCE_RESOURCE_MESH_PATH_UNVERIFIED: "+name);
  return "serialized-model-mesh-path-and-existing-actor-skin";
 }
 public static UnityPartPlan Build(GameObject root,string sourceRoot,ISet<Renderer>? excludedQuality=null){
  var evidence=new List<object>();var activation=new Dictionary<Renderer,bool>();var contexts=new Dictionary<Renderer,string>();
  var slotPlans=new List<UnityPartSlotPlan>();var optional=new HashSet<Renderer>();string? slotProblem=null;object? slotSource=null;
  foreach(var componentOwner in Nodes(root))foreach(var p in componentOwner.m_Components)if(p.TryGet(out var c)&&c is MonoBehaviour mb&&mb.serializedType?.m_Type?.m_Nodes.Count>0){
   foreach(var row in UnityPathBindings.Records(mb.ToType())){
    if(!row.Contains("allReplaceableMeshList")||!row.Contains("_ResourceIdList")||row["allReplaceableMeshList"] is not IList candidates||row["_ResourceIdList"] is not IList selected||candidates.Count==0)continue;
    var groups=new List<GameObject>();var refs=new List<object>();string? error=null;
    foreach(var item in candidates){
     if(item is not IDictionary link||!link.Contains("m_FileID")||!link.Contains("m_PathID")){error="INVALID_RESOURCE_GROUP_REFERENCE";continue;}
     var ptr=new PPtr<GameObject>{AssetsFile=mb.assetsFile,m_FileID=Convert.ToInt32(link["m_FileID"]),m_PathID=Convert.ToInt64(link["m_PathID"])};
     bool resolved=ptr.TryGet(out var target);refs.Add(new{fileId=ptr.m_FileID,pathId=ptr.m_PathID.ToString(),resolved,name=resolved?target.m_Name:null});if(resolved)groups.Add(target);else error="RESOURCE_GROUP_REFERENCE_UNRESOLVED";
    }
    SourcePartRecipe? recipe=null;SourceResourceGroupChoice[]? groupChoices=null;
    try{
     if(error!=null)throw new InvalidDataException(error);
     if(selected.Count>0)throw new InvalidDataException("SERIALIZED_NONDEFAULT_RESOURCE_IDS_REQUIRE_MAPPING");
     var sourceBindings=UnityPathBindings.Collect(root).ToDictionary(b=>(Renderer)b.Renderer,b=>b.AssetPath);var sourcePaths=sourceBindings.Values.ToArray();recipe=SourceResourceTables.Resolve(sourceRoot,root.m_Name,sourcePaths);
     groupChoices=SourceResourceGroups.Select(recipe,groups.Select(g=>new SourceResourceGroup(Key(g),g.m_Name)));var chosen=groupChoices.ToDictionary(g=>g.GroupId,StringComparer.Ordinal);
     var targets=Renderers(root).GroupBy(r=>r.Owner.m_Name).ToDictionary(g=>g.Key,g=>g.ToArray(),StringComparer.Ordinal);var staged=new Dictionary<Renderer,bool>();var stagedContexts=new Dictionary<Renderer,string>();var bindings=new List<object>();
     foreach(var group in groups.Distinct()){
      bool enabled=chosen.TryGetValue(Key(group),out var choice);int linked=0;
      foreach(var (owner,renderer) in Renderers(group)){
       if(!targets.TryGetValue(owner.m_Name,out var matches)){if(enabled)throw new InvalidDataException("SOURCE_RESOURCE_RENDERER_NOT_FOUND: "+owner.m_Name);continue;}
       if(matches.Length!=1)throw new InvalidDataException("SOURCE_RESOURCE_RENDERER_AMBIGUOUS: "+owner.m_Name);
       var target=matches[0].Renderer;
       if(excludedQuality?.Contains(target)==true){bindings.Add(new{group=Key(group),renderer=Key(target),transformName=owner.m_Name,enabled=false,basis="excluded-by-original-quality-selection"});continue;}
       if(renderer.type!=target.type||!Materials(renderer).SequenceEqual(Materials(target)))throw new InvalidDataException("SOURCE_RESOURCE_MATERIAL_BINDING_MISMATCH: "+owner.m_Name);
       var skinBasis=VerifyTargetSkin(renderer,target,owner.m_Name,sourceBindings);
       staged[target]=staged.GetValueOrDefault(target)||enabled;linked++;
       if(enabled&&choice?.Context is {} context){if(stagedContexts.TryGetValue(target,out var previousContext)&&previousContext!=context)throw new InvalidDataException("SOURCE_RESOURCE_CONTEXT_CONFLICT: "+owner.m_Name);stagedContexts[target]=context;}
       bindings.Add(new{group=Key(group),templateRenderer=Key(renderer),renderer=Key(target),transformName=owner.m_Name,enabled,context=choice?.Context,skinBasis,basis="original-resource-group-child-and-unique-model-renderer-with-matching-material-skin-layout"});
      }
      if(enabled&&linked==0)throw new InvalidDataException("SOURCE_RESOURCE_GROUP_HAS_NO_RENDERERS: "+group.m_Name);
     }
     foreach(var (renderer,enabled) in staged)if(activation.TryGetValue(renderer,out var previous)&&previous!=enabled)throw new InvalidDataException("SOURCE_RESOURCE_CONTROLLER_CONFLICT: "+Key(renderer));
     foreach(var (renderer,context) in stagedContexts)if(contexts.TryGetValue(renderer,out var previous)&&previous!=context)throw new InvalidDataException("SOURCE_RESOURCE_CONTEXT_CONFLICT: "+Key(renderer));
     foreach(var (renderer,enabled) in staged)activation[renderer]=enabled;
     foreach(var (renderer,context) in stagedContexts)contexts[renderer]=context;
     try{var built=Options(recipe,groups,targets,excludedQuality,sourceBindings,staged,stagedContexts);slotPlans.AddRange(built);slotSource=new{componentCab=mb.assetsFile.fileName,componentPathId=mb.m_PathID.ToString(),recipe.Model,recipe.ModelIds,recipe.Files};
      foreach(var slot in built)foreach(var option in slot.Options.Where(o=>!o.Default&&o.Problem==null))foreach(var r in option.Renderers.Keys)if(!staged.GetValueOrDefault(r))optional.Add(r);}
     catch(Exception slotError)when(slotError is InvalidDataException or IOException or FormatException or OverflowException or ArgumentException or KeyNotFoundException){slotProblem=slotError.Message;slotPlans.Clear();optional.Clear();}
     // Name-prefix inference (after an exact miss) is recorded as such and never as original proof.
     var inferred=groupChoices.Where(g=>g.Basis==SourceResourceGroups.InferredBasis).Select(g=>new{token=g.Token,group=g.GroupId,context=g.Context}).ToArray();var resolvedTokens=groupChoices.Select(g=>g.Token).ToHashSet(StringComparer.Ordinal);var coveredTokens=recipe.Choices.SelectMany(c=>c.Tokens).Distinct(StringComparer.Ordinal).Where(t=>!resolvedTokens.Contains(t)).ToArray();bool nameInferred=inferred.Length>0||coveredTokens.Length>0;
     evidence.Add(new{basis="original-default-resource-table-and-prefab-references",componentOwner=Key(componentOwner),componentCab=mb.assetsFile.fileName,componentPathId=mb.m_PathID.ToString(),field="allReplaceableMeshList",references=refs,recipe,groupChoices,bindings,state="resolved-defaults",selectionBasis=nameInferred?"original-table-with-name-prefix-inference":"original-table-exact",nameInference=nameInferred?new{rule=SourceResourceGroups.InferredBasis,inferredGroups=inferred,tokensCoveredByLongerOriginalKeys=coveredTokens,originalRuleVerified=false}:null,originalDefaultSelectionVerified=!nameInferred,originalRuntimeSelectionVerified=false});
    }catch(Exception ex)when(ex is InvalidDataException or IOException or FormatException or OverflowException or ArgumentException or IndexOutOfRangeException or UnauthorizedAccessException){
     evidence.Add(new{basis="serialized-replaceable-resource-list",componentOwner=Key(componentOwner),componentCab=mb.assetsFile.fileName,componentPathId=mb.m_PathID.ToString(),field="allReplaceableMeshList",references=refs,recipe,groupChoices,selectedResourceIds=selected.Cast<object>().ToArray(),state="unresolved",reason=ex.Message,originalDefaultSelectionVerified=false,originalRuntimeSelectionVerified=false});
    }
   }
  }
  // A second replaceable controller makes per-slot ownership ambiguous: keep defaults only.
  if(evidence.Count>1&&slotPlans.Count>0){slotProblem="SOURCE_PART_SLOT_CONTROLLER_AMBIGUOUS";slotPlans.Clear();optional.Clear();}
  return new(activation,evidence.ToArray(),contexts,slotPlans.Count>0?slotPlans.ToArray():null,optional.Count>0?optional:null,slotProblem,slotSource);
 }
 static UnityPartSlotPlan[] Options(SourcePartRecipe recipe,List<GameObject> groups,Dictionary<string,(GameObject Owner,Renderer Renderer)[]> targets,ISet<Renderer>? excludedQuality,Dictionary<Renderer,string> sourceBindings,Dictionary<Renderer,bool> staged,Dictionary<Renderer,string> stagedContexts){
  if(recipe.Slots is not {Length:>0} slots||!recipe.ResourceUniverseComplete)return [];
  var byId=groups.DistinctBy(Key).ToDictionary(Key,StringComparer.Ordinal);var named=byId.Values.Select(g=>new SourceResourceGroup(Key(g),g.m_Name)).ToArray();
  var result=new List<UnityPartSlotPlan>();var owner=new Dictionary<Renderer,long>();var defaults=new Dictionary<Renderer,string?>();
  foreach(var slot in slots.OrderBy(s=>s.Order).ThenBy(s=>s.SlotId)){
   var options=new List<UnityPartOption>();
   foreach(var variant in slot.Variants.OrderBy(v=>v.Order).ThenBy(v=>v.VariantId)){
    var map=new Dictionary<Renderer,string?>();string? problem=variant.Problem;var inferredTokens=new SortedSet<string>(StringComparer.Ordinal);
    if(problem==null)try{
     foreach(var member in SourceResourceGroups.Select(recipe,named,variant.Tokens)){
      var group=byId[member.GroupId];int linked=0;if(member.Basis==SourceResourceGroups.InferredBasis)inferredTokens.Add(member.Token);
      foreach(var (child,renderer) in Renderers(group)){
       if(!targets.TryGetValue(child.m_Name,out var matches))throw new InvalidDataException("SOURCE_RESOURCE_RENDERER_NOT_FOUND: "+child.m_Name);
       if(matches.Length!=1)throw new InvalidDataException("SOURCE_RESOURCE_RENDERER_AMBIGUOUS: "+child.m_Name);
       var target=matches[0].Renderer;if(excludedQuality?.Contains(target)==true)continue;
       if(renderer.type!=target.type||!Materials(renderer).SequenceEqual(Materials(target)))throw new InvalidDataException("SOURCE_RESOURCE_MATERIAL_BINDING_MISMATCH: "+child.m_Name);
       VerifyTargetSkin(renderer,target,child.m_Name,sourceBindings);
       if(map.TryGetValue(target,out var previous)&&previous!=member.Context)throw new InvalidDataException("SOURCE_RESOURCE_CONTEXT_CONFLICT: "+child.m_Name);
       map[target]=member.Context;linked++;
      }
      if(linked==0)throw new InvalidDataException("SOURCE_RESOURCE_GROUP_HAS_NO_RENDERERS: "+group.m_Name);
     }
     // Options of one slot may share a renderer; different slots may not (their choices are independent).
     foreach(var r in map.Keys)if(owner.TryGetValue(r,out var other)&&other!=slot.SlotId)throw new InvalidDataException("SOURCE_PART_SLOT_RENDERER_SHARED: "+Key(r));
    }catch(Exception e)when(e is InvalidDataException or FormatException or OverflowException or ArgumentException or KeyNotFoundException){problem=e.Message;map.Clear();}
    if(variant.Default&&problem!=null)throw new InvalidDataException("SOURCE_PART_SLOT_DEFAULT_UNVERIFIED: "+problem);
    if(problem==null)foreach(var r in map.Keys)owner[r]=slot.SlotId;
    if(variant.Default)foreach(var (r,c)in map)defaults[r]=c;
    options.Add(new(variant.VariantId,variant.Order,variant.Default,variant.Tokens,map,problem,problem==null&&inferredTokens.Count>0?inferredTokens.ToArray():null));
   }
   if(options.Count(o=>o.Default)!=1)throw new InvalidDataException("SOURCE_PART_SLOT_DEFAULT_AMBIGUOUS: "+slot.SlotId);
   result.Add(new(slot.SlotId,slot.Order,options.ToArray()));
  }
  // Table defaults must reproduce exactly the already verified default activation and contexts.
  var enabled=staged.Where(p=>p.Value).Select(p=>p.Key).ToHashSet();
  if(!enabled.SetEquals(defaults.Keys)||defaults.Any(p=>p.Value!=(stagedContexts.TryGetValue(p.Key,out var c)?c:null)))throw new InvalidDataException("SOURCE_PART_SLOT_DEFAULT_MISMATCH");
  return result.Where(s=>s.Options.Count(o=>o.Problem==null)>=2).ToArray();
 }
}
