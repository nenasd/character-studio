// Minimal cooked UE4.26 package: a real FPackageFileSummary (file version 522, legacy -7, versioned properties)
// with empty name/import/export maps. Readers open it as a package; it holds no object, so it is never a model.
// Field order follows UE4.26 FPackageFileSummary serialization as read by CUE4Parse FPackageFileSummary(FArchive).
export function minimalCookedPackage({fileVersionUE4=522,engine=[4,26,2]}={}){
 const parts=[];const i32=v=>{const b=Buffer.alloc(4);b.writeInt32LE(v);parts.push(b);};const u32=v=>{const b=Buffer.alloc(4);b.writeUInt32LE(v>>>0);parts.push(b);};
 const u16=v=>{const b=Buffer.alloc(2);b.writeUInt16LE(v);parts.push(b);};const i64=v=>{const b=Buffer.alloc(8);b.writeBigInt64LE(BigInt(v));parts.push(b);};
 const fstring=s=>{if(!s){i32(0);return;}const b=Buffer.from(s+'\0','latin1');i32(b.length);parts.push(b);};
 const engineVersion=()=>{u16(engine[0]);u16(engine[1]);u16(engine[2]);u32(0);fstring('');};
 const slots=[];const later=()=>{const b=Buffer.alloc(4);parts.push(b);slots.push(b);};// offsets filled with the header end
 u32(0x9e2a83c1);i32(-7);i32(864);i32(fileVersionUE4);i32(0);
 i32(0);// custom versions (optimized format): none
 const totalHeaderSize=Buffer.alloc(4);parts.push(totalHeaderSize);
 fstring('None');// folder name
 u32(0x80000000|0x200);// PKG_FilterEditorOnly | PKG_Cooked; no PKG_UnversionedProperties
 i32(0);later();// names
 i32(0);i32(0);// gatherable text data
 i32(0);later();// exports
 i32(0);later();// imports
 later();// depends
 i32(0);i32(0);// soft package references
 i32(0);// searchable names offset
 i32(0);// thumbnail table offset
 parts.push(Buffer.alloc(16));// package guid
 i32(1);i32(0);i32(0);// one generation: export count, name count
 engineVersion();engineVersion();// saved-by and compatible-with engine versions
 u32(0);i32(0);// compression flags, compressed chunks
 u32(0);// package source
 i32(0);// additional packages to cook
 later();// asset registry data offset
 i64(0);const bulkIndex=parts.length-1;// bulk data start offset
 i32(0);// world tile info offset
 i32(0);// chunk ids
 i32(0);i32(0);// preload dependencies
 const size=parts.reduce((n,b)=>n+b.length,0);
 for(const slot of slots)slot.writeInt32LE(size);totalHeaderSize.writeInt32LE(size);parts[bulkIndex].writeBigInt64LE(BigInt(size));
 return Buffer.concat(parts);
}
