using System.Text.Json;
int count=0;void Check(bool v){if(!v)throw new Exception("Resource group contract failed at "+count);count++;}
SourcePartRecipe Recipe(string[] selected,string[]? all=null,bool complete=true)=>new("protobuf-modular-resource-graph-v3",[1],"entity_abc",[new(1,2,[],selected)],[],all??selected,complete);
SourceResourceGroup Group(string id,string tail)=>new(id,"c_entity_abc_slg_"+tail);
void Fails(Action action,string code){try{action();throw new Exception("Expected "+code);}catch(InvalidDataException e){Check(e.Message.Contains(code));}}
var plan=SourceResourceGroups.Select(Recipe(["upper"]),[Group("a","upper"),Group("b","upper_Fight"),Group("c","upper_Dorm")]);Check(plan.Length==3);Check(plan.Count(p=>p.Context==null)==1);Check(plan.Single(p=>p.GroupId=="b").Context=="fight");
Check(SourceResourceGroups.Select(Recipe(["upper"]),[Group("only","upper_Fight")]).Length==1);
Fails(()=>SourceResourceGroups.Select(Recipe(["upper"]),[Group("a","upper_Fight"),Group("b","upper_Fight")]),"CONTEXT_AMBIGUOUS");
Fails(()=>SourceResourceGroups.Select(Recipe(["upper"]),[new("a","c_another_slg_upper")]),"NOT_FOUND");
Fails(()=>SourceResourceGroups.Select(Recipe(["coat"],["coat","top_coat"]),[Group("a","top_coat")]),"NOT_FOUND");
Fails(()=>SourceResourceGroups.Select(Recipe(["upper"],complete:false),[Group("a","upper_Fight")]),"UNIVERSE_INCOMPLETE");
// An unknown suffix is never a context; after the exact miss it is only a recorded name-prefix inference.
{var p=SourceResourceGroups.Select(Recipe(["upper"]),[Group("a","upper_Preview")]);Check(p.Length==1&&p[0].Context==null&&p[0].Basis==SourceResourceGroups.InferredBasis);}
Fails(()=>SourceResourceGroups.Select(Recipe(["upper"],complete:false),[Group("a","upper_Preview")]),"NOT_FOUND");
// Table keys without an exact container (original Parts* schema): exact rows stay original, misses are inferred only within their own key.
{var all=new[]{"P1_cloth","P1_cloth1","P1_cloth2_trans","P1_hip","P1_hip1","P1_hip2","P2_cloth","P2_cloth1","P2_hip","P2_hip2"};
 var groups=new[]{Group("c1","P1_cloth1"),Group("c2","P1_cloth2_trans"),Group("h1","P1_hip1"),Group("h2","P1_hip2_trans"),Group("h2f","P1_hip2_trans_Fight"),Group("q1","P2_cloth1"),Group("q2","P2_hip2")};
 var p1=SourceResourceGroups.Select(Recipe(["P1_cloth","P1_cloth1","P1_cloth2_trans","P1_hip","P1_hip1","P1_hip2"],all),groups);
 Check(p1.Length==5);Check(p1.All(c=>!c.GroupId.StartsWith("q")));Check(p1.Where(c=>c.Basis==SourceResourceGroups.InferredBasis).Select(c=>c.GroupId).Order().SequenceEqual(["h2","h2f"]));
 Check(p1.Single(c=>c.GroupId=="h2f").Context=="fight"&&p1.Single(c=>c.GroupId=="h2").Token=="P1_hip2");Check(p1.Single(c=>c.GroupId=="c1").Basis=="original-exact-resource-container");
 var p2=SourceResourceGroups.Select(Recipe(["P1_cloth"],all),groups,["P2_cloth","P2_cloth1","P2_hip","P2_hip2"]);Check(p2.Select(c=>c.GroupId).Order().SequenceEqual(["q1","q2"])&&p2.All(c=>c.Basis=="original-exact-resource-container"));
 // A container owned by another option's longer key is never borrowed.
 Fails(()=>SourceResourceGroups.Select(Recipe(["P1_hip"],["P1_hip","P1_hip2"]),[Group("h2","P1_hip2_trans")]),"NOT_FOUND");
 // Two inferred containers in one context stay ambiguous; an exact hit disables inference.
 Fails(()=>SourceResourceGroups.Select(Recipe(["P1_hip2"]),[Group("a","P1_hip2_trans"),Group("b","P1_hip2_alt")]),"CONTEXT_AMBIGUOUS");
 {var e=SourceResourceGroups.Select(Recipe(["P1_hip2"]),[Group("a","P1_hip2"),Group("b","P1_hip2_trans")]);Check(e.Length==1&&e[0].GroupId=="a");}
 // Prefix must end at '_' or a digit; other names stay unresolved.
 Fails(()=>SourceResourceGroups.Select(Recipe(["P1_hip"]),[Group("a","P1_hipster")]),"NOT_FOUND");}
Check(SourceResourceGroups.Select(Recipe(["upper"],complete:false),[Group("a","upper")]).Length==1);
// A non-default option resolves with the same exact/context rules and never borrows another option's longer key.
{var all=Recipe(["P1_upper"],["P1_upper","P2_upper","P2_upper_trans"]);var option=SourceResourceGroups.Select(all,[Group("a","P1_upper"),Group("b","P2_upper"),Group("c","P2_upper_Fight"),Group("d","P2_upper_trans")],["P2_upper"]);Check(option.Length==2&&option.All(o=>o.Token=="P2_upper")&&option.Single(o=>o.GroupId=="c").Context=="fight");
 Check(SourceResourceGroups.Select(all,[Group("a","P1_upper"),Group("b","P2_upper")]).Single().GroupId=="a");Fails(()=>SourceResourceGroups.Select(all,[Group("a","P1_upper")],["P2_upper"]),"NOT_FOUND");}
var required=new Dictionary<string,string>{{"part","fight"}};
JsonElement Contract(bool fight,bool dorm)=>JsonSerializer.SerializeToElement(new{status="resolved",groups=new[]{new{controlledPaths=new[]{"part"},states=new[]{new{id="fight",enabledPaths=fight?new[]{"part"}:Array.Empty<string>()},new{id="dorm",enabledPaths=dorm?new[]{"part"}:Array.Empty<string>()}}}}});
Check(SourcePartContexts.Verify(required,Contract(true,false))==null);Check(SourcePartContexts.Verify(required,Contract(true,true))!=null);Check(SourcePartContexts.Verify(required,Contract(false,true))!=null);Check(SourcePartContexts.Verify(required,JsonSerializer.SerializeToElement(new{status="unresolved"}))!=null);
var witness=new AppearanceWitness("verified-resource-schema-context-containers","original-table-and-renderer-ids",true);var completed=SourcePartContexts.Complete(required,JsonSerializer.SerializeToElement(new{status="no-contract",groups=Array.Empty<object>()}),witness);Check(SourcePartContexts.Verify(required,completed)==null);
var expanded=new Dictionary<string,string>(required){{"other","dorm"}};completed=SourcePartContexts.Complete(expanded,completed,witness);Check(completed.GetProperty("groups").GetArrayLength()==1);Check(SourcePartContexts.Verify(expanded,completed)==null);
Fails(()=>SourcePartContexts.Complete(required,Contract(false,true),witness),"VISIBILITY_CONFLICT");Fails(()=>SourcePartContexts.Complete(required,completed,witness with{ExplicitSemantics=false}),"SCHEMA_UNVERIFIED");
Console.WriteLine("Resource groups and source contexts: "+count+" checks passed");
