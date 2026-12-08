using System.Text.Json;
using Newtonsoft.Json.Linq;
using CUE4Parse.UE4.Assets.Exports;
using CUE4Parse.UE4.Assets.Exports.Material;
using CUE4Parse.UE4.Objects.Engine;
using CUE4Parse.UE4.Assets.Objects;

sealed record MaterialValue(string Name, object? Value, string Source, int Depth, string Association, int Index, string Evidence);
sealed record MaterialNode(string Op, Dictionary<string,JsonElement> Properties, string Source);
sealed record MaterialUV(string Source,string TextureName,int TexCoord,float SamplingScale);
sealed record MaterialStateGraph(Dictionary<string,MaterialValue> RenderState, MaterialValue[] Parameters, Dictionary<string,JsonElement> Inputs, Dictionary<string,MaterialNode> Nodes, MaterialUV[] TextureCoordinates, string[] Warnings, object? SubsurfaceProfile=null) {
    static JsonElement Json(object? value){using var document=JsonDocument.Parse(Newtonsoft.Json.JsonConvert.SerializeObject(value));return document.RootElement.Clone();}
    public static MaterialStateGraph Read(UMaterialInterface material){
        var parameters=new Dictionary<string,MaterialValue>(StringComparer.OrdinalIgnoreCase);var render=new Dictionary<string,MaterialValue>();var inputs=new Dictionary<string,JsonElement>();var nodes=new Dictionary<string,MaterialNode>();var warnings=new List<string>();var seen=new HashSet<string>();
        var coordinates=new List<MaterialUV>();UMaterialInterface? current=material;int depth=0;object? profile=null;bool profileRead=false;
        void Parameter(string name,object? value,string source,string association="GlobalParameter",int index=0,string evidence="declared-parameter"){
            var key=$"{association}:{(association=="GlobalParameter"?0:index)}:{name}";
            parameters.TryAdd(key,new(name,value,source,depth,association,index,evidence));
        }
        void State(string name,object? value,string source,string evidence)=>render.TryAdd(name,new(name,value,source,depth,"GlobalParameter",0,evidence));
        while(current!=null&&depth<=64){
            var source=current.GetPathName();if(!seen.Add(source)){warnings.Add("MATERIAL_PARENT_CYCLE");break;}
            if(!profileRead&&(current is UMaterial||current.GetOrDefault<bool>("bOverrideSubsurfaceProfile"))){
                var property=current.Properties.FirstOrDefault(p=>p.Name.Text=="SubsurfaceProfile");
                if(property!=null){profileRead=true;try{if(property.Tag?.GenericValue is CUE4Parse.UE4.Objects.UObject.FPackageIndex pointer&&pointer.Load() is {} original){var settings=original.Properties.FirstOrDefault(p=>p.Name.Text=="Settings")?.Tag?.GenericValue;if(settings is FScriptStruct wrapper)settings=wrapper.StructType;profile=new{source=original.GetPathName(),declaredBy=source,settings=Json(settings),evidence="source-profile-reference"};}}catch{warnings.Add("SUBSURFACE_PROFILE_DECODE_FAILED");}}
            }
            coordinates.AddRange(current.TextureStreamingData.Select(t=>new MaterialUV(source,t.TextureName.Text,t.UVChannelIndex,t.SamplingScale)));
            if(current is UMaterialInstanceConstant instance){
                foreach(var p in instance.ScalarParameterValues)Parameter(p.Name,p.ParameterValue,source,p.ParameterInfo?.Association.ToString()??"GlobalParameter",p.ParameterInfo?.Index??0);
                foreach(var p in instance.VectorParameterValues){var c=p.ParameterValue;Parameter(p.Name,c is null?null:new[]{c.Value.R,c.Value.G,c.Value.B,c.Value.A},source,p.ParameterInfo?.Association.ToString()??"GlobalParameter",p.ParameterInfo?.Index??0);}
            }
            var overrides=current.Properties.FirstOrDefault(p=>p.Name.Text=="BasePropertyOverrides")?.Tag?.GenericValue;
            if(overrides!=null){
                var raw=JObject.FromObject(overrides);
                foreach(var (target,names,flag) in new[]{("blendMode",new[]{"BlendMode"},"bOverride_BlendMode"),("twoSided",new[]{"TwoSided","bTwoSided"},"bOverride_TwoSided"),("alphaCutoff",new[]{"OpacityMaskClipValue"},"bOverride_OpacityMaskClipValue"),("shadingModel",new[]{"ShadingModel"},"bOverride_ShadingModel")}){
                    if(raw[flag]?.Type==JTokenType.Boolean&&raw[flag]!.Value<bool>()==false)continue;
                    foreach(var name in names)if(raw[name] is {} value){State(target,Json(value),source,"serialized-property-override");break;}
                }
            }
            if(current is UMaterial parent){
                State("blendMode",parent.BlendMode.ToString(),source,"source-property");State("twoSided",parent.TwoSided,source,"source-property");State("alphaCutoff",parent.OpacityMaskClipValue,source,"source-property");State("shadingModel",parent.ShadingModel.ToString(),source,"source-property");
                State("useMaterialAttributes",parent.GetOrDefault<bool>("bUseMaterialAttributes"),source,"source-property");
                foreach(var property in parent.Properties){
                    var raw=property.Tag?.GenericValue;
                    if(raw is FScriptStruct wrapper)raw=wrapper.StructType;
                    if(raw is FExpressionInput input)inputs[property.Name.Text]=Json(input);
                }
                var expressions=new List<UObject>();
                if(parent.Owner!=null){foreach(var lazy in parent.Owner.ExportsLazy){try{var o=lazy.Value;if(o.ExportType.Contains("MaterialExpression"))expressions.Add(o);}catch{warnings.Add("EXPRESSION_EXPORT_DECODE_FAILED");}}}
                else foreach(var pointer in parent.Expressions){try{if(pointer.Load() is {} o)expressions.Add(o);}catch{warnings.Add("EXPRESSION_EXPORT_DECODE_FAILED");}}
                foreach(var expression in expressions){
                    if(expression==null)continue;
                    var props=expression.Properties.Where(p=>p.Name.Text!="Material").GroupBy(p=>p.Name.Text).ToDictionary(g=>g.Key,g=>Json(g.Last().Tag?.GenericValue));
                    if(!nodes.TryAdd(expression.Name,new(expression.ExportType,props,source))){nodes[expression.Name]=new("Ambiguous",new(),source);warnings.Add("AMBIGUOUS_EXPRESSION_NAME:"+expression.Name);}
                    if(expression is UMaterialExpressionScalarParameter scalar)Parameter(scalar.ParameterName.Text,scalar.DefaultValue,source,evidence:"expression-default");
                    if(expression is UMaterialExpressionVectorParameter vector){var c=vector.DefaultValue;Parameter(vector.ParameterName.Text,new[]{c.R,c.G,c.B,c.A},source,evidence:"expression-default");}
                }
            }
            try{current=(current as UMaterialInstance)?.Parent?.Load<UMaterialInterface>();}catch{warnings.Add("MATERIAL_PARENT_DECODE_FAILED");break;}depth++;
        }
        return new(render,parameters.Values.ToArray(),inputs,nodes,coordinates.ToArray(),warnings.Distinct().ToArray(),profile);
    }
}
