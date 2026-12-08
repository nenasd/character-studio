// Engine-neutral visibility facts: discovery alone never authorizes a state switch.
record AppearanceWrite(string Target,bool Enabled);
record AppearanceState(string Id,string Label,AppearanceWrite[] Writes);
record AppearanceWitness(string Kind,string Source,bool ExplicitSemantics);
static class AppearanceStateContracts {
 public static object Compile(string id,AppearanceState[] states,AppearanceWitness witness){
  if(!witness.ExplicitSemantics||string.IsNullOrWhiteSpace(witness.Source))throw new InvalidDataException("APPEARANCE_SWITCH_SEMANTICS_UNVERIFIED");
  if(states.Length<2||states.Length>32||states.Select(s=>s.Id).Distinct().Count()!=states.Length||states.Any(s=>string.IsNullOrWhiteSpace(s.Id)))throw new InvalidDataException("APPEARANCE_STATE_ID_INVALID");
  var first=states[0].Writes.Select(w=>w.Target).ToHashSet(StringComparer.Ordinal);
  if(first.Count==0||first.Count>10000||first.Any(string.IsNullOrWhiteSpace))throw new InvalidDataException("APPEARANCE_TARGETS_INVALID");
  foreach(var state in states)if(state.Writes.Length!=first.Count||!first.SetEquals(state.Writes.Select(w=>w.Target)))throw new InvalidDataException("APPEARANCE_INCOMPLETE_OR_DUPLICATE_WRITES");
  if(states.Select(s=>string.Join('|',s.Writes.OrderBy(w=>w.Target,StringComparer.Ordinal).Select(w=>w.Target+":"+w.Enabled))).Distinct().Count()<2)throw new InvalidDataException("APPEARANCE_NO_VISIBILITY_VARIATION");
  return new{id,label="원본 외형 스타일",initialState=states[0].Id,initialStateBasis="viewer-preview-choice-not-original-runtime",basis=witness.Kind,witness,controlledPaths=first.Order(StringComparer.Ordinal).ToArray(),states=states.Select(s=>new{id=s.Id,label=s.Label,enabledPaths=s.Writes.Where(w=>w.Enabled).Select(w=>w.Target).Order(StringComparer.Ordinal).ToArray()}).ToArray()};
 }
 public static bool QualityOnly(object candidate,IReadOnlySet<string> verifiedQualityTargets){
  var group=System.Text.Json.JsonSerializer.SerializeToElement(candidate);var states=group.GetProperty("states").EnumerateArray().Select(st=>st.GetProperty("enabledPaths").EnumerateArray().Select(p=>p.GetString()!).ToHashSet()).ToArray();var changing=group.GetProperty("controlledPaths").EnumerateArray().Select(p=>p.GetString()!).Where(p=>states.Select(st=>st.Contains(p)).Distinct().Count()>1).ToArray();return changing.Length>0&&changing.All(verifiedQualityTargets.Contains);
 }
 public static bool? ConstantBoolean(IEnumerable<(float Time,float Value,float InSlope,float OutSlope)> samples){
  var keys=samples.ToArray();if(keys.Length==0||keys.Length>10000)return null;
  if(keys.Any(k=>!float.IsFinite(k.Time)||k.Time<0||k.Value is not (0 or 1)||!(k.InSlope==0||float.IsInfinity(k.InSlope))||!(k.OutSlope==0||float.IsInfinity(k.OutSlope))))return null;
  // Nonzero start or changing values require a temporal evaluator, not an appearance preset.
  if(keys[0].Time!=0||keys.Select(k=>k.Value).Distinct().Count()!=1||keys.Zip(keys.Skip(1)).Any(p=>p.First.Time>=p.Second.Time))return null;
  return keys[0].Value==1;
 }
}
