using System.Collections;
// Distance-tier selection is stronger evidence than a bare Level/Renderers shape.
static class AppearanceQualityEvidence {
 public static bool IsDistanceTable(IDictionary? owner,IList rows){
  if(owner==null||rows.Count<2||rows.Count>32)return false;var levels=new List<int>();var distances=new List<double>();
  foreach(var value in rows){if(value is not IDictionary row||row["Renderers"] is not IList||!int.TryParse(Convert.ToString(row["Level"]),out int level)||level<0||!double.TryParse(Convert.ToString(row["Distance"],System.Globalization.CultureInfo.InvariantCulture),System.Globalization.NumberStyles.Float,System.Globalization.CultureInfo.InvariantCulture,out double distance)||!double.IsFinite(distance)||distance<0)return false;levels.Add(level);distances.Add(distance);}
  if(levels.Distinct().Count()!=levels.Count||distances.Zip(distances.Skip(1)).Any(pair=>pair.First>=pair.Second))return false;
  foreach(DictionaryEntry field in owner){if(ReferenceEquals(field.Value,rows)||field.Value is not IList allowed||allowed.Count!=levels.Count)continue;var declared=new List<int>();foreach(var value in allowed){if(value is not (byte or short or ushort or int or uint or long)||!int.TryParse(Convert.ToString(value),out int number)){declared.Clear();break;}declared.Add(number);}if(declared.Count==levels.Count&&declared.Distinct().Count()==declared.Count&&declared.ToHashSet().SetEquals(levels))return true;}
  return false;
 }
}
