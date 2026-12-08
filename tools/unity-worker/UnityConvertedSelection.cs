using AssetStudio;
static class UnityConvertedSelection {
 public static (int Meshes,int Morphs) Filter(List<ImportedMesh> meshes,List<ImportedMorph> morphs,ISet<string> excluded){
  var kept=meshes.Where(m=>!excluded.Contains(m.Path)).Select(m=>m.Path).ToHashSet();
  if(morphs.Any(m=>!excluded.Contains(m.Path)&&!kept.Contains(m.Path)))throw new InvalidDataException("EXPORTED_MORPH_MESH_MISSING");
  var meshCount=meshes.RemoveAll(m=>excluded.Contains(m.Path));
  var morphCount=morphs.RemoveAll(m=>excluded.Contains(m.Path));
  return(meshCount,morphCount);
 }
}
