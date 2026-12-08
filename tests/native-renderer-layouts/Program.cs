using System.Runtime.CompilerServices;
using System.Text.Json;
using AssetStudio;
using AObject=AssetStudio.Object;
var count=0;
void Check(bool value,string message){if(!value)throw new Exception(message);count++;}
T Empty<T>() where T:class => (T)RuntimeHelpers.GetUninitializedObject(typeof(T));
Renderer Fixture(JsonElement fixture,bool truncate=false,bool missingMaterial=false,string? version=null){
 var data=Convert.FromBase64String(fixture.GetProperty("base64").GetString()!);if(truncate)data=data[..^1];
 var file=Empty<SerializedFile>();file.version=new UnityVersion(version??fixture.GetProperty("version").GetString()!);file.fileName="synthetic.assets";file.fullName="synthetic.assets";file.header=new SerializedFileHeader{m_Version=(SerializedFileFormatVersion)22};file.m_TargetPlatform=BuildTarget.StandaloneWindows64;file.ObjectsDic=new();file.m_Externals=new();
 foreach(var id in new[]{1,101,201,202,301,302}){AObject obj=id==1?Empty<GameObject>():id==101?Empty<Mesh>():id is 201 or 202?Empty<Material>():Empty<Transform>();obj.m_PathID=id;obj.assetsFile=file;if(!missingMaterial||id!=202)file.ObjectsDic[id]=obj;}
 var cid=fixture.GetProperty("classId").GetInt32();Renderer r=cid==137?Empty<SkinnedMeshRenderer>():Empty<MeshRenderer>();r.m_PathID=10;r.classID=cid;r.type=(ClassIDType)cid;r.version=file.version;r.assetsFile=file;r.byteSize=(uint)data.Length;r.m_Materials=new();
 r.reader=new ObjectReader(new EndianBinaryReader(new MemoryStream(data),EndianType.LittleEndian),file,new ObjectInfo{m_PathID=10,byteStart=0,byteSize=(uint)data.Length,classID=cid});
 if(r is SkinnedMeshRenderer sk){sk.m_Mesh=new PPtr<Mesh>{AssetsFile=file};sk.m_Bones=new();sk.m_BlendShapeWeights=Array.Empty<float>();}return r;
}
var fixtures=JsonDocument.Parse(File.ReadAllText("tests/fixtures/unity-renderer-layouts.json")).RootElement.GetProperty("fixtures").EnumerateArray().ToArray();
foreach(var f in fixtures){var r=Fixture(f);var rows=UnityRendererLayout.Apply(new AObject[]{r});if(r.version.Major<6000){Check(rows.Length==0,"Legacy layout must not be overridden");continue;}
 Check(UnityRendererLayout.Error(r)==null,"Modern schema parse failed");Check(r.m_Materials.Count==2&&r.m_Materials[1].m_PathID==202,"Original material slot order lost");Check(UnityRendererLayout.Flag(r,"m_Enabled") is false,"Original activation flag lost");if(r is SkinnedMeshRenderer s){Check(s.m_Mesh.m_PathID==101,"Wrong mesh identity");Check(s.m_Bones.Count==2&&s.m_Bones[1].m_PathID==302,"Wrong bone references");Check(s.m_BlendShapeWeights.Single()==0.25f,"Wrong blend shape weights");}
 var truncated=Fixture(f,truncate:true);UnityRendererLayout.Apply(new AObject[]{truncated});Check(UnityRendererLayout.Error(truncated)!=null,"Truncated layout accepted");
 var missing=Fixture(f,missingMaterial:true);UnityRendererLayout.Apply(new AObject[]{missing});Check(UnityRendererLayout.Error(missing)=="SOURCE_MATERIAL_REFERENCE_UNRESOLVED","Missing material accepted");Check(missing.m_Materials.Count==0,"Failed resolution partially committed");
}
var future=Fixture(fixtures.Last(),version:"6000.5.0f1");UnityRendererLayout.Apply(new AObject[]{future});Check(UnityRendererLayout.Error(future)=="RENDERER_SCHEMA_VERSION_UNSUPPORTED","Unknown future schema guessed");
// Original hierarchy connectivity, including hair-only bones, without relying on names.
var bodyRenderer=(SkinnedMeshRenderer)Fixture(fixtures.Last());var scopeFile=bodyRenderer.assetsFile;var nextId=500L;
PPtr<T> Pointer<T>(T obj)where T:AObject=>new(){AssetsFile=scopeFile,m_PathID=obj.m_PathID};
GameObject Node(string name,GameObject? parent=null){var g=Empty<GameObject>();g.m_Name=name;g.assetsFile=scopeFile;g.m_PathID=nextId++;var t=Empty<Transform>();t.assetsFile=scopeFile;t.m_PathID=nextId++;g.m_Transform=t;t.m_GameObject=Pointer(g);t.m_Children=new();t.m_Father=parent==null?new PPtr<Transform>{AssetsFile=scopeFile}:Pointer(parent.m_Transform);if(parent!=null)parent.m_Transform.m_Children.Add(Pointer(t));scopeFile.ObjectsDic[g.m_PathID]=g;scopeFile.ObjectsDic[t.m_PathID]=t;return g;}
var owner=Node("opaque-owner");var rigRoot=Node("rig",owner);var head=Node("joint",rigRoot);var body=Node("arbitrary-mesh",owner);var hair=Node("arbitrary-mesh",owner);var hairTip=Node("joint",head);
body.m_SkinnedMeshRenderer=bodyRenderer;bodyRenderer.m_Bones=new(){Pointer(rigRoot.m_Transform),Pointer(head.m_Transform)};
var hairRenderer=Empty<SkinnedMeshRenderer>();hairRenderer.assetsFile=scopeFile;hairRenderer.m_PathID=nextId++;hairRenderer.m_Bones=new(){Pointer(hairTip.m_Transform)};hairRenderer.m_Mesh=new PPtr<Mesh>{AssetsFile=scopeFile,m_PathID=101};hair.m_SkinnedMeshRenderer=hairRenderer;
Check(ReferenceEquals(UnityAssemblyScope.Find(body,new()),owner),"Hair-only descendant bones should assemble through original shared ancestors");
var unrelated=Node("arbitrary-mesh",owner);var otherRig=Node("rig",owner);var unrelatedRenderer=Empty<SkinnedMeshRenderer>();unrelatedRenderer.assetsFile=scopeFile;unrelatedRenderer.m_PathID=nextId++;unrelatedRenderer.m_Bones=new(){Pointer(otherRig.m_Transform)};unrelatedRenderer.m_Mesh=new PPtr<Mesh>{AssetsFile=scopeFile,m_PathID=101};unrelated.m_SkinnedMeshRenderer=unrelatedRenderer;
Check(ReferenceEquals(UnityAssemblyScope.Find(body,new()),body),"An unrelated rig under the same scene parent must not be auto-assembled");
Check(ReferenceEquals(UnityAssemblyScope.Find(head,new()),head),"A non-skinned selection must retain its scope");
var quality=UnityQualitySelection.Plan(new[]{new UnityQualityCandidate("a","body","high",1000),new UnityQualityCandidate("b","body","mobile",100),new UnityQualityCandidate("c","hair","high",500),new UnityQualityCandidate("d","hair","mobile",90),new UnityQualityCandidate("e","independent","mobile",50)},new[]{"mobile","high"});
Check(quality.SetEquals(new[]{"b","d"}),"Source marker groups must keep detailed geometry and independent single-level parts");
var tied=UnityQualitySelection.Plan(new[]{new UnityQualityCandidate("a","f","first",10),new UnityQualityCandidate("b","f","second",10)},new[]{"first","second"});Check(tied.SetEquals(new[]{"b"}),"Equal geometry uses original marker order deterministically");
bool ambiguous=false;try{UnityQualitySelection.Plan(new[]{new UnityQualityCandidate("a","f","x",10),new UnityQualityCandidate("b","f","x",10),new UnityQualityCandidate("c","f","y",10)},new[]{"x","y"});}catch(InvalidDataException){ambiguous=true;}Check(ambiguous,"Ambiguous original quality members must fail instead of choosing a first mesh");
// Null source slots are not unresolved non-null pointers.
var referenceRenderer=Fixture(fixtures.Last());var referenceFile=referenceRenderer.assetsFile;referenceFile.ObjectsDic[10]=referenceRenderer;
System.Collections.IDictionary Ref(long id)=>new System.Collections.Hashtable{{"m_FileID",0},{"m_PathID",id}};
Check(UnityRendererContracts.QualityReference(Ref(0),referenceFile)==null,"Explicit null quality slot must be empty");
Check(ReferenceEquals(UnityRendererContracts.QualityReference(Ref(10),referenceFile),referenceRenderer),"Original quality identity must resolve");
var missingQuality=false;try{UnityRendererContracts.QualityReference(Ref(99999),referenceFile);}catch(InvalidDataException){missingQuality=true;}Check(missingQuality,"Non-null missing quality reference must still fail");
var slot=Empty<SkinnedMeshRenderer>();slot.assetsFile=referenceFile;slot.m_Mesh=new PPtr<Mesh>{AssetsFile=referenceFile};slot.m_Bones=new();slot.m_BlendShapeWeights=[];slot.m_Materials=new(){new PPtr<Material>{AssetsFile=referenceFile}};
Check(UnityRendererContracts.EmptySlot(slot,false),"An original empty renderer has no authored drawable payload");
Check(!UnityRendererContracts.EmptySlot(slot,true),"A declared source path is required even when original mesh is null");
slot.m_Bones.Add(new PPtr<Transform>{AssetsFile=referenceFile,m_PathID=301});Check(!UnityRendererContracts.EmptySlot(slot,false),"Bone payload cannot be discarded as empty");slot.m_Bones.Clear();
slot.m_BlendShapeWeights=new[]{1f};Check(!UnityRendererContracts.EmptySlot(slot,false),"Morph payload cannot be discarded as empty");slot.m_BlendShapeWeights=[];
slot.m_BlendShapeWeights=null!;Check(UnityRendererContracts.EmptySlot(slot,false),"Legacy absence of morph data is an empty morph list");slot.m_BlendShapeWeights=[];
slot.m_Materials[0].m_PathID=201;Check(!UnityRendererContracts.EmptySlot(slot,false),"Assigned source material cannot be discarded as empty");slot.m_Materials[0].m_PathID=0;
slot.m_Mesh.m_PathID=99999;Check(!UnityRendererContracts.EmptySlot(slot,false),"Non-null unresolved mesh cannot be discarded as empty");
var frameRoot=new ImportedFrame{Name="arbitrary-root",LocalScale=Vector3.One};var frameA=new ImportedFrame{Name="marker",LocalScale=Vector3.One};var frameB=new ImportedFrame{Name="marker",LocalScale=Vector3.One};frameRoot.AddChild(frameA);frameRoot.AddChild(frameB);
var originalFrames=new Dictionary<ImportedFrame,string>{{frameA,frameA.Path},{frameB,frameB.Path}};var stableIds=new Dictionary<ImportedFrame,string>{{frameA,"id-A"},{frameB,"id-B"}};
var referencedDuplicate=false;try{UnityFrameIdentity.Disambiguate(originalFrames,new HashSet<string>{frameA.Path},stableIds);}catch(InvalidDataException){referencedDuplicate=true;}Check(referencedDuplicate&&frameA.Name=="marker"&&frameB.Name=="marker","Referenced duplicate paths must reject atomically");
var aliases=UnityFrameIdentity.Disambiguate(originalFrames,new HashSet<string>(),stableIds);Check(aliases.Length==2&&frameA.Path!=frameB.Path,"Unreferenced helper objects must preserve separate original identities");Check(frameA.Parent==frameRoot&&frameB.Parent==frameRoot&&frameA.LocalScale==Vector3.One,"Identity aliases must preserve hierarchy and TRS");
var keptMesh=new ImportedMesh{Path="root/visible"};var hiddenMesh=new ImportedMesh{Path="root/hidden"};var keptMorph=new ImportedMorph{Path="root/visible"};var hiddenMorph=new ImportedMorph{Path="root/hidden"};
var selectedMeshes=new List<ImportedMesh>{keptMesh,hiddenMesh};var selectedMorphs=new List<ImportedMorph>{keptMorph,hiddenMorph};var removed=UnityConvertedSelection.Filter(selectedMeshes,selectedMorphs,new HashSet<string>{"root/hidden"});
Check(removed.Meshes==1&&removed.Morphs==1&&selectedMeshes.Single()==keptMesh&&selectedMorphs.Single()==keptMorph,"Authored excluded geometry and its morphs must be filtered together");
var invalidMorphs=new List<ImportedMorph>{new(){Path="root/absent"}};var missingMorphRejected=false;try{UnityConvertedSelection.Filter(selectedMeshes,invalidMorphs,new HashSet<string>());}catch(InvalidDataException){missingMorphRejected=true;}Check(missingMorphRejected&&invalidMorphs.Count==1&&selectedMeshes.Single()==keptMesh,"Unexplained orphan morph must fail atomically");
Console.WriteLine(JsonSerializer.Serialize(new{status="passed",checks=count,scope="Independent synthetic renderer metadata, original slots/bones, truncation, missing references, legacy preservation and unsupported future rejection"}));
