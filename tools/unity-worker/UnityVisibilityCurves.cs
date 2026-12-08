using AssetStudio;
// Standard engine semantics, independent of custom MonoBehaviour field names.
static class UnityVisibilityCurves {
 public static AppearanceWrite[]? ClipWrites(AnimationClip clip,Func<FloatCurve,string[]> resolve){
     var curves=clip.m_FloatCurves??[];var vis=curves.Where(c=>(c.classID==ClassIDType.GameObject&&c.attribute=="m_IsActive")||((c.classID==ClassIDType.SkinnedMeshRenderer||c.classID==ClassIDType.MeshRenderer)&&c.attribute=="m_Enabled")).ToArray();if(vis.Length==0)return null;
     // A visibility-only preset cannot silently drop material/morph/pose changes or packed bindings.
     if((clip.m_Events?.Count??0)>0||vis.Length!=curves.Count||(clip.m_PPtrCurves?.Count??0)>0||(clip.m_RotationCurves?.Count??0)>0||(clip.m_CompressedRotationCurves?.Count??0)>0||(clip.m_EulerCurves?.Count??0)>0||(clip.m_PositionCurves?.Count??0)>0||(clip.m_ScaleCurves?.Count??0)>0||(clip.m_ClipBindingConstant?.genericBindings?.Count??0)>0)throw new InvalidDataException("VISIBILITY_CLIP_HAS_OTHER_OR_PACKED_CHANNELS");
  var constraints=new List<(string Key,bool Value,string[] Targets)>();
  foreach(var c in vis){var constant=AppearanceStateContracts.ConstantBoolean((c.curve?.m_Curve??[]).Select(k=>(k.time,k.value,k.inSlope,k.outSlope)));if(constant==null)throw new InvalidDataException("VISIBILITY_TEMPORAL_CURVE_REQUIRES_EVALUATOR");var paths=resolve(c);if(paths.Length==0)throw new InvalidDataException("VISIBILITY_TARGET_HAS_NO_RENDERERS");constraints.Add(((c.path??"")+"|"+c.classID+"|"+c.attribute,constant.Value,paths));}
  if(constraints.Select(c=>c.Key).Distinct().Count()!=constraints.Count)throw new InvalidDataException("VISIBILITY_DUPLICATE_BINDING");
  return constraints.SelectMany(c=>c.Targets.Select(t=>(Target:t,c.Value))).GroupBy(c=>c.Target).Select(g=>new AppearanceWrite(g.Key,g.All(c=>c.Value))).ToArray();
 }
 public static object[] Read(GameObject root,IReadOnlyDictionary<string,string> exported,ISet<string> meshes,List<object> audit){
  var groups=new List<object>();var owners=new Stack<GameObject>();owners.Push(root);var visited=new HashSet<GameObject>();
  string Relative(GameObject node){var parts=new List<string>();var seen=new HashSet<GameObject>();while(node!=root&&seen.Add(node)){parts.Add(node.m_Name);if(node.m_Transform==null||!node.m_Transform.m_Father.TryGet(out var parent)||!parent.m_GameObject.TryGet(out node))throw new InvalidDataException("VISIBILITY_OWNER_OUTSIDE_ROOT");}if(node!=root)throw new InvalidDataException("VISIBILITY_OWNER_CYCLE");parts.Reverse();return string.Join('/',parts);}
  string Original(GameObject n){var parts=new List<string>();var seen=new HashSet<GameObject>();while(seen.Add(n)){parts.Add(n.m_Name);if(n.m_Transform==null||!n.m_Transform.m_Father.TryGet(out var t)||!t.m_GameObject.TryGet(out n)){parts.Reverse();return string.Join('/',parts);}}throw new InvalidDataException("VISIBILITY_PATH_CYCLE");}
  IEnumerable<GameObject> Descendants(GameObject n){var pending=new Stack<GameObject>();var seen=new HashSet<GameObject>();pending.Push(n);while(pending.TryPop(out var g)){if(!seen.Add(g)||seen.Count>10000)throw new InvalidDataException("VISIBILITY_HIERARCHY_BUDGET");yield return g;foreach(var p in g.m_Transform?.m_Children??[])if(p.TryGet(out var t)&&t.m_GameObject.TryGet(out var c))pending.Push(c);}}
  List<AnimationClip> Controller(RuntimeAnimatorController controller,HashSet<RuntimeAnimatorController> seen){if(!seen.Add(controller)||seen.Count>32)throw new InvalidDataException("VISIBILITY_CONTROLLER_CYCLE");if(controller is AnimatorController ac){var clips=new List<AnimationClip>();foreach(var p in ac.m_AnimationClips){if(!p.TryGet(out var c))throw new InvalidDataException("VISIBILITY_CLIP_REFERENCE_UNRESOLVED");clips.Add(c);}return clips;}if(controller is AnimatorOverrideController oc){if(!oc.m_Controller.TryGet(out var parent))throw new InvalidDataException("VISIBILITY_CONTROLLER_REFERENCE_UNRESOLVED");var clips=Controller(parent,seen);foreach(var pair in oc.m_Clips){if(!pair.m_OriginalClip.TryGet(out var original))throw new InvalidDataException("VISIBILITY_OVERRIDE_ORIGINAL_UNRESOLVED");if(pair.m_OverrideClip.m_PathID==0)continue;if(!pair.m_OverrideClip.TryGet(out var replacement))throw new InvalidDataException("VISIBILITY_OVERRIDE_UNRESOLVED");int at=clips.IndexOf(original);if(at<0)throw new InvalidDataException("VISIBILITY_OVERRIDE_NOT_IN_CONTROLLER");clips[at]=replacement;}return clips;}throw new InvalidDataException("VISIBILITY_CONTROLLER_TYPE_UNSUPPORTED");}
  while(owners.TryPop(out var owner)){
   if(!visited.Add(owner)||visited.Count>10000)throw new InvalidDataException("VISIBILITY_OWNER_BUDGET");foreach(var p in owner.m_Transform?.m_Children??[])if(p.TryGet(out var t)&&t.m_GameObject.TryGet(out var n))owners.Push(n);
   var clips=new List<AnimationClip>();string source=Original(owner);
   try{
    if(owner.m_Animator is {} animator&&animator.m_Controller.m_PathID!=0){if(!animator.m_Controller.TryGet(out var controller))throw new InvalidDataException("VISIBILITY_CONTROLLER_REFERENCE_UNRESOLVED");clips.AddRange(Controller(controller,[]));}
    if(owner.m_Animation is {} animation)foreach(var p in animation.m_Animations){if(!p.TryGet(out var clip))throw new InvalidDataException("VISIBILITY_CLIP_REFERENCE_UNRESOLVED");clips.Add(clip);}
    if(clips.Count==0)continue;if(clips.Count>256)throw new InvalidDataException("VISIBILITY_CLIP_BUDGET");
    var states=new List<AppearanceState>();var nodes=Descendants(owner).GroupBy(n=>Relative(n)).ToDictionary(g=>g.Key,g=>g.ToArray());
    foreach(var clip in clips.Distinct()){
     var writes=ClipWrites(clip,c=>{var full=(Relative(owner).Length>0?Relative(owner)+"/":"")+(c.path??"");if(!nodes.TryGetValue(full,out var matches)||matches.Length!=1)throw new InvalidDataException("VISIBILITY_TARGET_MISSING_OR_AMBIGUOUS");var target=matches[0];var renderers=c.classID==ClassIDType.GameObject?Descendants(target).Where(n=>n.m_SkinnedMeshRenderer!=null||n.m_MeshRenderer!=null).ToArray():new[]{target}.Where(n=>c.classID==ClassIDType.SkinnedMeshRenderer?n.m_SkinnedMeshRenderer!=null:n.m_MeshRenderer!=null).ToArray();return renderers.Select(n=>exported.TryGetValue(Original(n),out var p)&&meshes.Contains(p)?p:throw new InvalidDataException("VISIBILITY_RENDERER_NOT_EXPORTED")).ToArray();});if(writes==null)continue;
     states.Add(new AppearanceState(clip.assetsFile.fileName+":"+clip.m_PathID,clip.m_Name,writes));
    }
    if(states.Count==0){audit.Add(new{source,classification="controller",status="inspected",reason="NO_EXPLICIT_VISIBILITY_CURVES"});continue;}
    if(states.Count<2){audit.Add(new{source,classification="visibility-channel",status="unresolved",reason="VISIBILITY_NEEDS_TWO_COMPLETE_CONFIGURATIONS"});continue;}
    if(states.Any(st=>st.Writes.All(w=>!w.Enabled))&&states[0].Writes.Select(w=>w.Target).ToHashSet().SetEquals(meshes))throw new InvalidDataException("VISIBILITY_WHOLE_ACTOR_LIFECYCLE_NOT_STYLE");
    var group=AppearanceStateContracts.Compile("visibility-"+groups.Count,states.ToArray(),new("unity-standard-constant-activation-curves",source,true));groups.Add(group);audit.Add(new{source,classification="appearance-state",status="verified",basis="unity-standard-constant-activation-curves",states=states.Count});
   }catch(InvalidDataException e){audit.Add(new{source,classification="visibility-channel",status="unresolved",reason=e.Message});}
  }
  return groups.ToArray();
 }
}
