// Source facts, not a character-specific acceptance cache. No AssetStudio dependency.
record UnityMotionBinding(uint Path, int Type, uint Attribute);
record UnityMotionFact(string Source, string Name, UnityMotionBinding[] Bindings, string[] CurvePaths) {
 public bool Compatible(UnityMotionPathIndex index) => Bindings.Length>0
  ? Bindings.Any(b=>b.Type==4&&index.ArticulatedHash(b.Path))&&Bindings.All(b=>index.UniqueHash(b.Path))
  : CurvePaths.Any(index.ArticulatedPath)&&CurvePaths.All(index.UniquePath);
 public bool Valid()=>Source?.StartsWith("unity:",StringComparison.Ordinal)==true&&Source.Length==70&&Name!=null&&Bindings!=null&&CurvePaths!=null&&Bindings.All(b=>b!=null)&&CurvePaths.All(p=>p!=null);
}
