using System.Text.Json;
using System.Text.Json.Nodes;
// A context-suffixed resource is not complete until a source visibility contract
// actually controls that exported renderer. Never accept all variants switched on.
static class SourcePartContexts {
 public static JsonElement Complete(IReadOnlyDictionary<string,string> required,JsonElement document,AppearanceWitness witness){
  if(required.Count==0)return document;
  if(!witness.ExplicitSemantics||witness.Kind!="verified-resource-schema-context-containers"||required.Values.Any(c=>c is not ("fight" or "dorm")))throw new InvalidDataException("SOURCE_PART_CONTEXT_SCHEMA_UNVERIFIED");
  var doc=JsonNode.Parse(document.GetRawText())!.AsObject();var groups=doc["groups"] as JsonArray??new JsonArray();
  var controlled=groups.OfType<JsonObject>().SelectMany(g=>(g["controlledPaths"] as JsonArray??new JsonArray()).Select(p=>p!.GetValue<string>())).ToHashSet(StringComparer.Ordinal);
  var existingRequired=required.Where(p=>controlled.Contains(p.Key)).ToDictionary(p=>p.Key,p=>p.Value);var conflict=Verify(existingRequired,document);if(conflict!=null)throw new InvalidDataException(conflict);
  var missing=required.Where(p=>!controlled.Contains(p.Key)).ToDictionary(p=>p.Key,p=>p.Value);if(missing.Count==0)return document;
  var axes=groups.OfType<JsonObject>().Where(g=>g["id"]?.GetValue<string>() is "source-context" or "source-part-context"&&g["states"] is JsonArray a&&a.Any(s=>s?["id"]?.GetValue<string>()=="fight")&&a.Any(s=>s?["id"]?.GetValue<string>()=="dorm")).ToArray();
  if(axes.Length>1)throw new InvalidDataException("SOURCE_PART_CONTEXT_AXIS_AMBIGUOUS");var axis=axes.SingleOrDefault();if(axis==null&&groups.OfType<JsonObject>().Any(g=>g["id"]?.GetValue<string>()=="source-part-context"))throw new InvalidDataException("SOURCE_PART_CONTEXT_AXIS_AMBIGUOUS");
  var paths=(axis?["controlledPaths"] as JsonArray??new JsonArray()).Select(p=>p!.GetValue<string>()).Concat(missing.Keys).Distinct().ToArray();
  var states=new List<AppearanceState>();foreach(var (id,label)in new[]{("fight","스타일 1"),("dorm","스타일 2")}){
   var original=(axis?["states"] as JsonArray)?.FirstOrDefault(s=>s?["id"]?.GetValue<string>()==id);var enabled=(original?["enabledPaths"] as JsonArray??new JsonArray()).Select(p=>p!.GetValue<string>()).ToHashSet();
   states.Add(new(id,label,paths.Select(p=>new AppearanceWrite(p,missing.TryGetValue(p,out var context)?context==id:enabled.Contains(p))).ToArray()));
  }
  var compiled=JsonSerializer.SerializeToNode(AppearanceStateContracts.Compile(axis?["id"]?.GetValue<string>()??"source-part-context",states.ToArray(),witness))!.AsObject();
  if(axis!=null)foreach(var property in axis)if(!compiled.ContainsKey(property.Key))compiled[property.Key]=property.Value?.DeepClone();
  compiled["resourceContextEvidence"]=JsonSerializer.SerializeToNode(new{basis=witness.Kind,source=witness.Source,addedTargets=missing});
  if(axis==null)groups.Add(compiled);else groups[groups.IndexOf(axis)]=compiled;doc["groups"]=groups;doc["status"]="resolved";
  var completed=JsonSerializer.SerializeToElement(doc);var error=Verify(required,completed);if(error!=null)throw new InvalidDataException(error);return completed;
 }
 public static string? Verify(IReadOnlyDictionary<string,string> required,JsonElement document){
  if(required.Count==0)return null;
  if(!document.TryGetProperty("status",out var status)||status.GetString()!="resolved"||!document.TryGetProperty("groups",out var groups))return "SOURCE_PART_CONTEXT_CONTRACT_MISSING";
  foreach(var (path,context)in required){
   var controllers=groups.EnumerateArray().Where(g=>g.TryGetProperty("controlledPaths",out var paths)&&paths.EnumerateArray().Any(p=>p.GetString()==path)).ToArray();
   if(controllers.Length!=1)return "SOURCE_PART_CONTEXT_TARGET_UNVERIFIED: "+path;
   if(!controllers[0].TryGetProperty("states",out var states))return "SOURCE_PART_CONTEXT_STATES_MISSING: "+path;
   var rows=states.EnumerateArray().ToArray();if(rows.Length<2||!rows.Any(s=>s.GetProperty("id").GetString()==context))return "SOURCE_PART_CONTEXT_STATE_UNVERIFIED: "+path;
   foreach(var row in rows){bool enabled=row.GetProperty("enabledPaths").EnumerateArray().Any(p=>p.GetString()==path);if(enabled!=(row.GetProperty("id").GetString()==context))return "SOURCE_PART_CONTEXT_VISIBILITY_CONFLICT: "+path;}
  }return null;
 }
}
