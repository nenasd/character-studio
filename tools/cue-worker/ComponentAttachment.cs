record AttachmentStep(string Id,float[] Translation,float[] Rotation,float[] Scale);
record Attachment(string Kind, string? Bone, float[]? Translation, float[]? Rotation, float[]? Scale,string? ParentInstance=null,string? InstanceId=null,AttachmentStep[]? Chain=null);

static class ComponentAttachmentPlan {
 public static void Validate(string primary,IEnumerable<Attachment> links){
  var all=new Dictionary<string,Attachment>();foreach(var link in links){if(string.IsNullOrEmpty(link.InstanceId)||link.InstanceId==primary||!all.TryAdd(link.InstanceId,link))throw new Exception("COMPONENT_INSTANCE_ID_INVALID");}
  var complete=new HashSet<string>{primary};var visiting=new HashSet<string>();
  void Visit(string id){if(complete.Contains(id))return;if(!all.TryGetValue(id,out var link))throw new Exception("COMPONENT_PARENT_MISSING");if(!visiting.Add(id))throw new Exception("COMPONENT_PARENT_CYCLE");if(string.IsNullOrEmpty(link.ParentInstance))throw new Exception("COMPONENT_PARENT_MISSING");Visit(link.ParentInstance);visiting.Remove(id);complete.Add(id);}
  foreach(var id in all.Keys)Visit(id);
 }
}
