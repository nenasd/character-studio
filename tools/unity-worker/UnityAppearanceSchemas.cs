using System.Collections;
record UnityAppearanceFieldState(string Id,string Label,string[] Fields);
record UnityAppearanceSchema(string Id,UnityAppearanceFieldState[] States);
// Verified serialized schema adapters are separate from name-independent discovery.
static class UnityAppearanceSchemas {
 static readonly UnityAppearanceSchema[] Registry=[new("serialized-context-transform-lists",[new("fight","전투",["FightNodes","FightNodes_M0"]),new("dorm","숙소",["DormNodes","DormNodes_M0"])])];
 public static IEnumerable<UnityAppearanceSchema> Match(IDictionary row)=>Registry.Where(schema=>schema.States.SelectMany(s=>s.Fields).All(field=>row.Contains(field)&&row[field] is IList));
}
