using System.Text.Json;
using AssetStudio;
static class UnityVertexAttributes {
 public static void Write(IEnumerable<ImportedMesh> meshes,string output){
  using var memory=new MemoryStream();using var writer=new BinaryWriter(memory);var rows=new List<object>();
  foreach(var mesh in meshes){if(!mesh.hasUV.Skip(1).Any(p=>p))continue;var vertices=mesh.VertexList;var indices=mesh.SubmeshList.SelectMany(s=>s.FaceList.SelectMany(f=>f.VertexIndices.Select(i=>checked((int)(i+s.BaseVertex))))).ToArray();
   long bytes=checked((long)vertices.Count*(3+2*mesh.hasUV.Count(p=>p))*4+indices.LongLength*4);if(memory.Length+bytes>128*1024*1024)throw new InvalidDataException("SOURCE_VERTEX_ATTRIBUTE_BYTE_BUDGET");
   long positions=memory.Position;foreach(var v in vertices){writer.Write(v.Vertex.X);writer.Write(v.Vertex.Y);writer.Write(v.Vertex.Z);}long triangles=memory.Position;foreach(var i in indices){if(i<0||i>=vertices.Count)throw new InvalidDataException("SOURCE_VERTEX_INDEX_INVALID");writer.Write(i);}
   var uvs=new List<object>();for(int channel=0;channel<mesh.hasUV.Length;channel++){if(!mesh.hasUV[channel])continue;long offset=memory.Position;foreach(var v in vertices){var uv=v.UV[channel];if(uv==null||uv.Length<2||!float.IsFinite(uv[0])||!float.IsFinite(uv[1]))throw new InvalidDataException("SOURCE_UV_INVALID");writer.Write(uv[0]);writer.Write(uv[1]);}uvs.Add(new{channel,offset,count=vertices.Count});}
   rows.Add(new{path=mesh.Path,vertices=vertices.Count,triangleVertices=indices.Length,positionOffset=positions,indexOffset=triangles,uvs});
  }
  File.WriteAllBytes(Path.Combine(output,"source-vertex-attributes.bin"),memory.ToArray());File.WriteAllText(Path.Combine(output,"source-mesh-attributes.json"),JsonSerializer.Serialize(new{schemaVersion=1,basis="pinned-imported-control-points-and-original-triangle-order",uvConvention="fbx-source-before-gltf-v-reflection",buffer=new{file="source-vertex-attributes.bin",byteLength=memory.Length},meshes=rows}));
 }
}
