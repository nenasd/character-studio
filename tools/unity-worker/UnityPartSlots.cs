using System.Text.Json;
using System.Text.Json.Nodes;
using AssetStudio;

record UnityPartSlotOutput(JsonObject[] Groups,Dictionary<Renderer,string> Contexts,int OptionalMeshes);

// Per-slot options from the original Parts tables. Additive and fail-soft: any unverifiable
// step withdraws the optional meshes so the export equals the default-only output.
static class UnityPartSlots {
 public const string Basis="original-parts-table-slot-variants";
 static string Key(AssetStudio.Object obj)=>obj.assetsFile.fileName+"|"+obj.m_PathID;
 static string Exported(Renderer r,Dictionary<string,string> framePaths,Func<Transform,string> sourcePath,ISet<string> exported){
  if(!r.m_GameObject.TryGet(out var go)||!framePaths.TryGetValue(sourcePath(go.m_Transform),out var path)||!exported.Contains(path))throw new InvalidDataException("SOURCE_PART_SLOT_OUTPUT_MISSING: "+Key(r));return path;
 }
 public static UnityPartSlotOutput Prepare(UnityPartPlan plan,Dictionary<string,string> framePaths,Func<Transform,string> sourcePath,ISet<string> exported){
  if(plan.Slots is not {Length:>0} slots||plan.Optional is not {Count:>0} optional)throw new InvalidDataException("SOURCE_PART_SLOT_OPTIONS_ABSENT");
  var contexts=new Dictionary<Renderer,string>(plan.Contexts??new());var groups=new List<JsonObject>();var controlledBySlots=new HashSet<string>(StringComparer.Ordinal);
  foreach(var slot in slots){
   var available=slot.Options.Where(o=>o.Problem==null).ToArray();var paths=new Dictionary<Renderer,string>();
   foreach(var option in available)foreach(var (r,context)in option.Renderers){paths[r]=Exported(r,framePaths,sourcePath,exported);if(context!=null){if(contexts.TryGetValue(r,out var previous)&&previous!=context)throw new InvalidDataException("SOURCE_PART_SLOT_CONTEXT_CONFLICT: "+Key(r));contexts[r]=context;}}
   foreach(var path in paths.Values)if(!controlledBySlots.Add(path))throw new InvalidDataException("SOURCE_PART_SLOT_CONTROLLER_CONFLICT: "+path);
   int extra=0;var states=new JsonArray();
   foreach(var option in available){
    var enabled=option.Renderers.Keys.Select(r=>paths[r]).Distinct().Order(StringComparer.Ordinal).ToArray();
    states.Add(new JsonObject{["id"]=option.VariantId.ToString(),["label"]=option.Default?"기본":"추가 "+(++extra),["default"]=option.Default,["sourceOrder"]=option.Order,["tokens"]=JsonSerializer.SerializeToNode(option.Tokens),["enabledPaths"]=JsonSerializer.SerializeToNode(enabled)});
   }
   var signatures=states.Select(s=>string.Join('|',s!["enabledPaths"]!.AsArray().Select(p=>p!.GetValue<string>()))).ToArray();
   if(signatures.Distinct().Count()!=signatures.Length)throw new InvalidDataException("SOURCE_PART_SLOT_OPTIONS_NOT_DISTINCT: "+slot.SlotId);
   var unavailable=new JsonArray();foreach(var option in slot.Options.Where(o=>o.Problem!=null))unavailable.Add(new JsonObject{["id"]=option.VariantId.ToString(),["label"]=option.Default?"기본":"추가 "+(++extra),["sourceOrder"]=option.Order,["tokens"]=JsonSerializer.SerializeToNode(option.Tokens),["reason"]=option.Problem});
   var initial=available.Single(o=>o.Default).VariantId.ToString();
   groups.Add(new JsonObject{["id"]="source-part-slot-"+slot.SlotId,["label"]="원본 파츠 · 부위 "+slot.Order,["kind"]="source-part-slot",["composition"]="intersection",
    ["initialState"]=initial,["initialStateBasis"]="viewer-preview-choice-not-original-runtime",["defaultState"]=initial,["defaultStateBasis"]="original-parts-table-default-flag",
    ["basis"]=Basis,["witness"]=new JsonObject{["Kind"]=Basis,["Source"]="PartsGroupData:"+slot.SlotId,["ExplicitSemantics"]=true},["slotId"]=slot.SlotId.ToString(),["sourceOrder"]=slot.Order,
    ["controlledPaths"]=JsonSerializer.SerializeToNode(paths.Values.Distinct().Order(StringComparer.Ordinal).ToArray()),["states"]=states,["unavailableStates"]=unavailable});
  }
  int optionalMeshes=optional.Count;return new(groups.ToArray(),contexts,optionalMeshes);
 }
 // Context-tagged option meshes must already be owned by exactly one verified fight/dorm axis.
 public static void Append(string output,UnityPartSlotOutput slots,UnityPartPlan verified,Dictionary<string,string> framePaths,Func<Transform,string> sourcePath){
  var last=JsonSerializer.SerializeToElement(verified.Evidence.Last());
  if(slots.Contexts.Count>0&&(!last.TryGetProperty("state",out var state)||state.GetString()!="resolved-contexts"))throw new InvalidDataException("SOURCE_PART_SLOT_CONTEXT_UNVERIFIED");
  var file=Path.Combine(output,"source-render-contexts.json");var doc=JsonNode.Parse(File.ReadAllText(file))!.AsObject();var groups=doc["groups"] as JsonArray??throw new InvalidDataException("SOURCE_PART_SLOT_CONTRACT_MISSING");
  var existing=groups.OfType<JsonObject>().ToArray();
  foreach(var (r,context)in slots.Contexts){
   if(!r.m_GameObject.TryGet(out var go)||!framePaths.TryGetValue(sourcePath(go.m_Transform),out var path))throw new InvalidDataException("SOURCE_PART_SLOT_OUTPUT_MISSING");
   var axes=existing.Where(g=>(g["controlledPaths"] as JsonArray)?.Any(p=>p?.GetValue<string>()==path)==true).ToArray();
   if(axes.Length!=1||axes[0]["states"] is not JsonArray rows||!rows.OfType<JsonObject>().All(s=>(s["enabledPaths"] as JsonArray)?.Any(p=>p?.GetValue<string>()==path)==(s["id"]?.GetValue<string>()==context)))throw new InvalidDataException("SOURCE_PART_SLOT_CONTEXT_AXIS_UNVERIFIED: "+path);
  }
  if(groups.Count+slots.Groups.Length>16)throw new InvalidDataException("SOURCE_PART_SLOT_GROUP_BUDGET");
  foreach(var group in slots.Groups)groups.Add(group.DeepClone());doc["status"]="resolved";
  // Only the exact component this contract interpreted becomes verified; neighbours stay unresolved.
  var source=JsonSerializer.SerializeToElement(verified.SlotSource);string? cab=source.ValueKind==JsonValueKind.Object&&source.TryGetProperty("componentCab",out var c)?c.GetString():null,pathId=source.ValueKind==JsonValueKind.Object&&source.TryGetProperty("componentPathId",out var p)?p.GetString():null;
  if(cab!=null&&pathId!=null&&doc["discovery"]?["observations"] is JsonArray observations)foreach(var row in observations.OfType<JsonObject>())
   if(row["status"]?.GetValue<string>()=="unresolved"&&row["source"]?["cab"]?.GetValue<string>()==cab&&row["source"]?["pathId"]?.GetValue<string>()==pathId&&row["collection"]?["field"]?.GetValue<string>()=="allReplaceableMeshList"){row["status"]="verified-schema";row["classification"]="appearance-option-list";row["schema"]=Basis;}
  if(doc["discovery"] is JsonObject discovery&&discovery["observations"] is JsonArray observed&&!observed.OfType<JsonObject>().Any(r=>r["status"]?.GetValue<string>()=="unresolved")&&(discovery["omittedObservations"]?.GetValue<int>()??0)==0)discovery["coverage"]="inspected-static-scope";
  File.WriteAllText(file,doc.ToJsonString());
 }
 // Remove optional meshes from the converted model (same filter as other hidden renderers).
 public static int Withdraw(ModelConverter converted,UnityPartPlan plan,Dictionary<string,string> framePaths,Func<Transform,string> sourcePath){
  var paths=new HashSet<string>(StringComparer.Ordinal);foreach(var r in plan.Optional??[])if(r.m_GameObject.TryGet(out var go)&&framePaths.TryGetValue(sourcePath(go.m_Transform),out var path))paths.Add(path);
  return UnityConvertedSelection.Filter(converted.MeshList,converted.MorphList,paths).Meshes;
 }
 public static object Evidence(UnityPartPlan plan,string state,string? reason,int optionalMeshes)=>new{basis=Basis,state,reason,source=plan.SlotSource,optionalMeshes,
  slots=(plan.Slots??[]).Select(s=>new{slotId=s.SlotId,order=s.Order,options=s.Options.Select(o=>new{variantId=o.VariantId,order=o.Order,@default=o.Default,tokens=o.Tokens,renderers=o.Renderers.Count,contextual=o.Renderers.Count(p=>p.Value!=null),problem=o.Problem,nameInferredTokens=o.NameInferredTokens})}).ToArray(),
  originalDefaultSelectionVerified=true,originalRuntimeSelectionVerified=false,combinationRule="independent-slots-no-restriction-found-in-read-tables"};
}
