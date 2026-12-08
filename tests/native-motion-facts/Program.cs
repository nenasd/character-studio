int checks=0;void Check(bool value){checks++;if(!value)throw new Exception("Source motion fact contract failed at "+checks);}
var id="unity:"+new string('a',64);var hand=new UnityMotionFact(id,"any source label",[new(2,4,2)],[]);var root=new UnityMotionFact(id,"any placement label",[new(1,4,1)],[]);
var a=new UnityMotionPathIndex(s=>s=="Root"?1u:2u);a.Add("Root","root");a.Add("Hand","hand");a.MarkArticulated("hand");
var b=new UnityMotionPathIndex(_=>3u);b.Add("DifferentJoint","other");b.MarkArticulated("other");Check(hand.Compatible(a));Check(!hand.Compatible(b));Check(!root.Compatible(a));a.Add("OtherHand","ambiguous");Check(!hand.Compatible(a));
var legacy=new UnityMotionFact(id,"legacy",[],["DifferentJoint"]);Check(legacy.Compatible(b));Check(!legacy.Compatible(a));
var folder=Path.Combine(Path.GetTempPath(),"studio-motion-facts-"+Guid.NewGuid().ToString("N"));Directory.CreateDirectory(folder);
try{var source=Path.Combine(folder,"source.bundle");File.WriteAllText(source,"source");var stamp=UnityMotionStamp.Capture(source,42,"CAB-test","parser-1");var store=new UnityMotionFactStore(Path.Combine(folder,"cache"));
 Check(store.Read(stamp)==null);Check(!store.Write(stamp,2,[hand]));Check(store.Read(stamp)==null);Check(store.Write(stamp,1,[hand]));Check(store.Read(stamp)?.Single().Name==hand.Name);Check(store.Read(stamp with{Offset=43})==null);Check(store.Read(stamp with{Parser="parser-2"})==null);Check(!store.Write(stamp,2,[hand,hand]));
 var file=Directory.GetFiles(Path.Combine(folder,"cache")).Single();File.WriteAllText(file,"{broken");Check(store.Read(stamp)==null);Check(store.Write(stamp,1,[hand]));File.AppendAllText(source,"changed");Check(store.Read(stamp)==null);Check(!store.Write(stamp,1,[hand]));
}finally{var resolved=Path.GetFullPath(folder);if(Path.GetDirectoryName(resolved)!=Path.GetFullPath(Path.GetTempPath()).TrimEnd(Path.DirectorySeparatorChar)||!Path.GetFileName(resolved).StartsWith("studio-motion-facts-"))throw new Exception("Unsafe temporary path");Directory.Delete(resolved,true);}
Console.WriteLine("Source motion facts: "+checks+" checks passed");
