using CUE4Parse.UE4.Assets.Exports.Material;
using CUE4Parse.UE4.Assets.Exports.Texture;
using CUE4Parse.UE4.Objects.UObject;

// References, not filename guesses. Child declarations shadow the same
// parameter identity on parents, including explicit null overrides.
sealed record MaterialTextureReference(string Parameter, UTexture? Texture, string DeclaredBy, int Depth, string Association, int Index, string Evidence);
sealed record MaterialTextureGraph(string[] ParentChain, MaterialTextureReference[] Textures, string[] Warnings) {
    public static MaterialTextureGraph Read(UMaterialInterface material) {
        var chain=new List<string>();var references=new Dictionary<string,MaterialTextureReference>(StringComparer.OrdinalIgnoreCase);var warnings=new List<string>();
        var seen=new HashSet<string>(StringComparer.OrdinalIgnoreCase);UMaterialInterface? current=material;int depth=0;
        while(current!=null){
            var path=current.GetPathName();if(!seen.Add(path)){warnings.Add("MATERIAL_PARENT_CYCLE");break;}chain.Add(path);
            void Add(string name,FPackageIndex? pointer,string association="GlobalParameter",int index=0,string evidence="declared-parameter"){
                var key=$"{association}:{(association=="GlobalParameter"?0:index)}:{name}";if(references.ContainsKey(key))return;
                UTexture? texture=null;try{texture=pointer?.Load<UTexture>();}catch{warnings.Add("TEXTURE_REFERENCE_DECODE_FAILED:"+name);}
                references[key]=new(name,texture,path,depth,association,index,evidence);
            }
            if(current is UMaterialInstanceConstant instance)
                foreach(var p in instance.TextureParameterValues)Add(p.Name,p.ParameterValue,p.ParameterInfo?.Association.ToString()??"GlobalParameter",p.ParameterInfo?.Index??0);
            if(current is UMaterial parent)
                foreach(var pointer in parent.Expressions){
                    try{if(pointer.Load() is UMaterialExpressionTextureSampleParameter expression)Add(expression.ParameterName.Text,expression.Texture,evidence:"material-expression");}
                    catch{warnings.Add("MATERIAL_EXPRESSION_DECODE_FAILED");}
                }
            // Cached cooked expression parameters can survive after editor graphs
            // are stripped. Exclude generated PM_* and texture-name aliases.
            var cached=new CMaterialParams2();current.GetParams(cached,EMaterialDepth.TopLayerOnly);
            foreach(var (name,pointer) in cached.Textures){
                if(name.StartsWith("PM_",StringComparison.Ordinal))continue;
                var key="GlobalParameter:0:"+name;if(references.Values.Any(r=>r.Parameter.Equals(name,StringComparison.OrdinalIgnoreCase)))continue;
                try{var texture=pointer.Load<UTexture>();if(texture==null||name.Equals(texture.Name,StringComparison.OrdinalIgnoreCase))continue;references[key]=new(name,texture,path,depth,"GlobalParameter",0,"parsed-parameter");}
                catch{warnings.Add("CACHED_TEXTURE_DECODE_FAILED:"+name);}
            }
            try{current=(current as UMaterialInstance)?.Parent?.Load<UMaterialInterface>();}
            catch{warnings.Add("MATERIAL_PARENT_DECODE_FAILED");break;}
            if(++depth>64){warnings.Add("MATERIAL_PARENT_DEPTH_EXCEEDED");break;}
        }
        return new(chain.ToArray(),references.Values.ToArray(),warnings.Distinct().ToArray());
    }
}
