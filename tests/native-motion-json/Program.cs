using System.Text.Json;
var folder=Path.Combine(Path.GetTempPath(),"studio-motion-json-"+Guid.NewGuid().ToString("N"));Directory.CreateDirectory(folder);
try{var options=new JsonSerializerOptions{PropertyNamingPolicy=JsonNamingPolicy.CamelCase,Encoder=System.Text.Encodings.Web.JavaScriptEncoder.Create(System.Text.Unicode.UnicodeRanges.All)};
 var header=new{name="모션",source="source.anim",skeleton="source.rig",frames=2,fps=29.97f};
 var tracks=new[]{new{bone="손",translations=new[]{new[]{0f,.5f,-1f},new[]{1f,2f,3f}},rotations=new[]{new[]{0f,0f,0f,1f},new[]{.1f,.2f,.3f,.4f}},scales=new[]{new[]{1f,1f,1f},new[]{2f,2f,2f}}}};
 var old=JsonSerializer.Serialize(new{header.name,header.source,header.skeleton,header.frames,header.fps,tracks},options);var file=Path.Combine(folder,"motion.json");MotionSequenceWriter.Write(file,header,tracks,options);if(File.ReadAllText(file)!=old)throw new Exception("Motion channel or metadata bytes changed");
 IEnumerable<object> Failing(){yield return tracks[0];throw new InvalidDataException("injected");}
 try{MotionSequenceWriter.Write(file,header,Failing(),options);throw new Exception("Expected failure");}catch(InvalidDataException){}
 if(File.ReadAllText(file)!=old||Directory.GetFiles(folder,"*.tmp").Length!=0)throw new Exception("Failed track replaced completed output or leaked temp");
 Console.WriteLine("Streamed motion JSON: exact legacy bytes and atomic-failure checks passed");
}finally{var resolved=Path.GetFullPath(folder);if(Path.GetDirectoryName(resolved)!=Path.GetFullPath(Path.GetTempPath()).TrimEnd(Path.DirectorySeparatorChar)||!Path.GetFileName(resolved).StartsWith("studio-motion-json-"))throw new Exception("Unsafe temporary path");Directory.Delete(resolved,true);}
