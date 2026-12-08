record SourceResourceGroup(string Id,string Name);
record SourceResourceGroupChoice(string GroupId,string Token,string? Context,string Basis);
// Adapter for the verified Parts* table + replaceable-container schema. Other
// layouts keep the prior exact-only rule; these are not global name heuristics.
static class SourceResourceGroups {
 public const string InferredBasis="inferred-name-prefix-after-original-exact-miss";
 public static SourceResourceGroupChoice[] Select(SourcePartRecipe recipe,IEnumerable<SourceResourceGroup> sourceGroups)=>Select(recipe,sourceGroups,recipe.Choices.SelectMany(c=>c.Tokens));
 // Same exact/context rules for any one option's table tokens (non-default slot variants).
 public static SourceResourceGroupChoice[] Select(SourcePartRecipe recipe,IEnumerable<SourceResourceGroup> sourceGroups,IEnumerable<string> tokens){
  var groups=sourceGroups.DistinctBy(g=>g.Id).ToArray();var selected=tokens.Distinct(StringComparer.Ordinal).ToHashSet(StringComparer.Ordinal);
  var universe=(recipe.ResourceTokens??recipe.Choices.SelectMany(c=>c.Tokens).Distinct(StringComparer.Ordinal).ToArray()).OrderByDescending(t=>t.Length).ThenBy(t=>t,StringComparer.Ordinal).ToArray();var result=new List<SourceResourceGroupChoice>();bool schema=recipe.Profile=="protobuf-modular-resource-graph-v3";
  string? Tail(SourceResourceGroup group){if(schema)foreach(var prefix in new[]{"c_"+recipe.Model+"_slg_","c_"+recipe.Model+"_"})if(group.Name.StartsWith(prefix,StringComparison.Ordinal))return group.Name[prefix.Length..];return null;}
  foreach(var group in groups){
   string? tail=Tail(group);
   if(schema&&group.Name.StartsWith("c_",StringComparison.Ordinal)&&tail==null)continue;
   foreach(var token in universe){
    string? context=null;bool matches=tail!=null?tail==token:group.Name.EndsWith("_"+token,StringComparison.Ordinal);
    if(tail!=null&&!matches)foreach(var state in new[]{("Fight","fight"),("Dorm","dorm")})if(tail==token+"_"+state.Item1){matches=true;context=state.Item2;break;}
    if(!matches)continue;
    // Resolve against every owned key first, including unselected longer keys.
    if(selected.Contains(token)){
     if(context!=null&&!recipe.ResourceUniverseComplete)throw new InvalidDataException("SOURCE_CONTEXT_RESOURCE_UNIVERSE_INCOMPLETE: "+token);
     result.Add(new(group.Id,token,context,context==null?"original-exact-resource-container":"verified-resource-schema-context-container"));
    }break;
   }
  }
  // Second stage, only after the original exact rule missed a table key: a container whose
  // name extends that key (next char '_' or digit) is inferred to belong to it. The longest
  // original key a container extends owns it, so another option's key is never borrowed.
  // Requires the complete key universe; inferred rows keep their own basis (not original proof).
  var covered=new HashSet<string>(StringComparer.Ordinal);
  var missing=selected.Where(t=>!result.Any(r=>r.Token==t)).OrderByDescending(t=>t.Length).ThenBy(t=>t,StringComparer.Ordinal).ToArray();
  if(schema&&recipe.ResourceUniverseComplete&&missing.Length>0){
   static bool Extends(string name,string key)=>name.Length>key.Length&&name.StartsWith(key,StringComparison.Ordinal)&&(name[key.Length]=='_'||char.IsDigit(name[key.Length]));
   var named=new List<(SourceResourceGroup Group,string Base,string? Context)>();
   foreach(var group in groups){var tail=Tail(group);if(tail==null)continue;string? context=null;var bare=tail;foreach(var state in new[]{("_Fight","fight"),("_Dorm","dorm")})if(tail.EndsWith(state.Item1,StringComparison.Ordinal)&&tail.Length>state.Item1.Length){bare=tail[..^state.Item1.Length];context=state.Item2;break;}named.Add((group,bare,context));}
   var claimed=result.Select(r=>r.GroupId).ToHashSet(StringComparer.Ordinal);
   foreach(var token in missing){
    bool linked=false;
    foreach(var item in named){
     if(!Extends(item.Base,token))continue;
     var owner=universe.First(t=>item.Base==t||Extends(item.Base,t));
     if(owner!=token){if(selected.Contains(owner))linked=true;continue;}
     if(!claimed.Add(item.Group.Id))continue;
     result.Add(new(item.Group.Id,token,item.Context,InferredBasis));linked=true;
    }
    if(linked&&!result.Any(r=>r.Token==token))covered.Add(token);
   }
  }
  foreach(var token in selected){if(covered.Contains(token))continue;var family=result.Where(r=>r.Token==token).ToArray();if(family.Length==0)throw new InvalidDataException("SOURCE_RESOURCE_GROUP_NOT_FOUND: "+token);if(family.GroupBy(r=>r.Context??"always").Any(g=>g.Count()!=1))throw new InvalidDataException("SOURCE_RESOURCE_GROUP_CONTEXT_AMBIGUOUS: "+token);}
  return result.ToArray();
 }
}
