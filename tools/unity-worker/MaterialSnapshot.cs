using System.Reflection;
using System.Text.Json;
using AssetStudio;

static class MaterialSnapshot {
    public static void EnsureMaterials(ModelConverter model,IEnumerable<Material> materials){
        var convert=typeof(ModelConverter).GetMethod("ConvertMaterial",BindingFlags.NonPublic|BindingFlags.Instance,null,new[]{typeof(Material)},null)
            ??throw new InvalidDataException("UPSTREAM_MATERIAL_CONVERTER_CONTRACT_CHANGED");
        foreach(var material in materials)if(!model.MaterialList.Any(m=>m.Name==material.m_Name))convert.Invoke(model,new object[]{material});
    }
    static object Source(AssetStudio.Object obj) => new {cab=obj.assetsFile.fileName,pathId=obj.m_PathID.ToString()};
    public static void Write(ModelConverter model,IEnumerable<Material> materials,string output) {
        // FBX only writes textures referenced by its selected destination
        // slots. Preserve every converter-decoded source texture for our
        // independent material binding, including otherwise unused channels.
        foreach(var texture in model.TextureList){
            if(Path.GetFileName(texture.Name)!=texture.Name)throw new Exception("UNSAFE_EXPORTED_TEXTURE_PATH");
            File.WriteAllBytes(Path.Combine(output,texture.Name),texture.Data);
        }
        var map=new Dictionary<Texture2D,string>();
        var field=model.GetType().GetField("textureNameDictionary",BindingFlags.NonPublic|BindingFlags.Instance);
        if(field?.GetValue(model) is System.Collections.IDictionary dictionary)
            foreach(System.Collections.DictionaryEntry pair in dictionary)if(pair.Key is Texture2D texture&&pair.Value is string file)map[texture]=file;
        var shaderInputs=new Dictionary<Shader,object>();
        var rows=materials.Select(material=>{
            material.m_Shader.TryGet(out var shader);
            if(shader!=null&&!shaderInputs.ContainsKey(shader))shaderInputs[shader]=UnityShaderExport.Write(shader,output);
            var textures=material.m_SavedProperties.m_TexEnvs.Select(pair=>{
                pair.Value.m_Texture.TryGet<Texture2D>(out var texture);
                return new {parameter=pair.Key,source=texture==null?null:Source(texture),file=texture!=null&&map.TryGetValue(texture,out var name)?name:null,
                    scale=new[]{pair.Value.m_Scale.X,pair.Value.m_Scale.Y},offset=new[]{pair.Value.m_Offset.X,pair.Value.m_Offset.Y},
                    width=texture?.m_Width,height=texture?.m_Height,settings=UnityShaderExport.TextureSettings(texture),header=UnityTextureHeader.Read(texture),referencePresent=pair.Value.m_Texture.m_PathID!=0,evidence="serialized-pptr-and-converter-identity"};
            }).ToArray();
            var floats=material.m_SavedProperties.m_Floats.Where(p=>float.IsFinite(p.Value)).ToDictionary(p=>p.Key,p=>p.Value);
            var colors=material.m_SavedProperties.m_Colors.ToDictionary(p=>p.Key,p=>new[]{p.Value.R,p.Value.G,p.Value.B,p.Value.A});
            return new {slot=material.m_Name,source=Source(material),shader=new{name=shader?.m_ParsedForm?.m_Name??shader?.m_Name??"",source=shader==null?null:Source(shader),compiledInput=shader==null?null:shaderInputs[shader]},textures,floats,ints=new Dictionary<string,int>(),colors,keywords=UnityShaderExport.Keywords(material)};
        }).ToArray();
        File.WriteAllText(Path.Combine(output,"unity-material-source.json"),JsonSerializer.Serialize(new{schemaVersion=1,engine="unity",materials=rows,sourceShaderReproduced=false,sceneReproduced=false}));
    }
}
