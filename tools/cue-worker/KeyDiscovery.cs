using System.Text.Json;
using CUE4Parse.Encryption.Aes;
using CUE4Parse.UE4.Objects.Core.Misc;
using CUE4Parse.UE4.VirtualFileSystem;

record KeyCandidate(int Id,string Source,long Offset,string Method,string Key);
record KeyMatch(int CandidateId,string Source,long Offset,string Method,string Guid,int OpenedArchives);
record KeyDiscoveryReport(string Status,int CandidatesTested,int VerifiedCandidates,int OpenedArchives,int RemainingEncryptedArchives,KeyMatch[] Matches,string? ValidatedKeyFile,string Limitations);
static class KeyDiscovery {
    public static KeyDiscoveryReport Run(DiagnosticFileProvider provider,string candidatesFile,string output,Action<object> emit,JsonSerializerOptions json){
        var matches=new List<KeyMatch>();int tested=0,opened=0;
        var samples=new Dictionary<IAesVfsReader,byte[]>();
        foreach(var reader in provider.UnloadedVfs.Where(r=>r.IsEncrypted&&r.HasDirectoryIndex&&r.CustomEncryption is null))try{samples[reader]=reader.MountPointCheckBytes();}catch{}
        if(samples.Count==0)return new("not-applicable",0,0,0,provider.UnloadedVfs.Count(r=>r.IsEncrypted),[],null,"정적으로 검증할 암호화 디렉터리가 없습니다. 이미 열린 파일 또는 헤더·커스텀 암호화 상태를 확인하세요.");
        foreach(var line in File.ReadLines(candidatesFile)){
            var c=JsonSerializer.Deserialize<KeyCandidate>(line,new JsonSerializerOptions{PropertyNameCaseInsensitive=true});if(c is null)continue;
            var targets=provider.UnloadedVfs.Where(r=>samples.ContainsKey(r)).GroupBy(r=>r.EncryptionKeyGuid).ToArray();if(targets.Length==0)break;
            FAesKey key;try{key=new FAesKey(c.Key);}catch{continue;}tested++;
            foreach(var group in targets){
                bool plausible=false;foreach(var reader in group){try{if(AbstractVfsReader.IsValidIndex(samples[reader].Decrypt(key))){plausible=true;break;}}catch{}}
                if(!plausible)continue;
                var count=provider.SubmitKey(group.Key,key);if(count<=0)continue;
                opened+=count;matches.Add(new(c.Id,c.Source,c.Offset,c.Method,group.Key.ToString(),count));
                emit(new{stage="key-candidate-validated",candidateId=c.Id,source=c.Source,method=c.Method,openedArchives=count});
            }
            if(tested%100==0)emit(new{stage="key-candidate-validation",candidatesTested=tested,openedArchives=opened});
        }
        string? keyFile=null;
        if(opened>0){
            // Preserve all keys that actually mounted directories, including earlier supplied keys.
            var keys=provider.MountedVfs.Where(r=>r.IsEncrypted&&r.AesKey is not null).Select(r=>new{guid=r.EncryptionKeyGuid.ToString(),key=r.AesKey!.KeyString}).DistinctBy(r=>(r.guid,r.key)).ToArray();
            keyFile=Path.Combine(output,"validated-keys.private.json");File.WriteAllText(keyFile,JsonSerializer.Serialize(keys,json));
        }
        var remaining=provider.UnloadedVfs.Count(r=>r.IsEncrypted);
        return new(opened>0?remaining>0?"partial":"verified":"not-found",tested,matches.Select(m=>m.CandidateId).Distinct().Count(),opened,remaining,matches.ToArray(),keyFile,"설치 파일의 정적 패턴 탐색입니다. 런타임 생성·서버 전달·분할 또는 난독화된 키와 커스텀 암호화는 추가 분석이 필요할 수 있습니다. 키 후보만으로 성공 처리하지 않고 실제 디렉터리 마운트를 확인합니다.");
    }
}
