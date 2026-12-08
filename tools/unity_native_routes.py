"""Bounded view of the observed asset/bundle/block routing table layout.

Schema v2 uses 44-byte bundle records. The extra two u32 fields are retained
without assigning semantics. Trailing sections are not claimed to be decoded.
No game names, filesystem priorities or character rules live in this reader.
"""
import struct
from collections import deque


def decode_native_route_table(data):
    """Accept one fully bounded known layout, never a guessed record width."""
    matches=[]
    for stride in (36,44):
        try:table=NativeRouteTable(data,bundle_stride=stride)
        except ValueError:continue
        if table.tail_bytes==0:matches.append(table)
    if len(matches)!=1:raise ValueError('NATIVE_ROUTE_SCHEMA_NOT_UNIQUE: '+str(len(matches)))
    return matches[0]


class NativeRouteTable:
    def __init__(self,data,*,bundle_stride=44):
        if bundle_stride not in [36,44]:raise ValueError('ROUTE_SCHEMA_UNSUPPORTED')
        self.data=memoryview(data);self.bundle_stride=bundle_stride;at=0
        def array(stride):
            nonlocal at
            if at+4>len(self.data):raise ValueError('ROUTE_ARRAY_COUNT_TRUNCATED')
            count=struct.unpack_from('<i',self.data,at)[0];at+=4
            if count<0 or count>(len(self.data)-at)//stride:raise ValueError('ROUTE_ARRAY_SIZE_INVALID')
            start=at;at+=count*stride;return start,count
        if len(self.data)<4:raise ValueError('ROUTE_NAME_TRUNCATED')
        size=struct.unpack_from('<i',self.data,0)[0]
        if size<0 or size>4096 or size+4>len(self.data):raise ValueError('ROUTE_NAME_INVALID')
        self.name=bytes(self.data[4:4+size]).decode('utf-8',errors='strict');at=(4+size+3)&~3
        self.assets,self.asset_count=array(12)
        self.bundles,self.bundle_count=array(bundle_stride)
        self.blocks,self.block_count=array(9);at=(at+3)&~3
        self.children,self.child_count=array(4)
        self.tail_offset=at;self.tail_bytes=len(self.data)-at
        self.auxiliary=None;self.auxiliary_count=0
        if bundle_stride==44 and self.tail_bytes>=4:
            count=struct.unpack_from('<i',self.data,at)[0]
            if count>=0 and 4+count*4==self.tail_bytes:
                self.auxiliary=at+4;self.auxiliary_count=count;self.tail_offset=len(self.data);self.tail_bytes=0
        for index,hash_value in struct.iter_unpack('<Iq',self.data[self.assets:self.assets+self.asset_count*12]):
            if index>=self.bundle_count:raise ValueError('ROUTE_ASSET_BUNDLE_OUT_OF_RANGE')
        for i in range(self.bundle_count):
            raw=self._bundle(i)
            if raw[0]>=self.block_count:raise ValueError('ROUTE_BUNDLE_BLOCK_OUT_OF_RANGE')
            if not 0<=raw[4]<=raw[5]<=self.child_count:raise ValueError('ROUTE_BUNDLE_CHILD_RANGE_INVALID')
            if self.auxiliary is not None:
                start,end=struct.unpack_from('<II',self.data,self.bundles+i*bundle_stride+32)
                if not 0<=start<=end<=self.auxiliary_count:raise ValueError('ROUTE_AUXILIARY_RANGE_INVALID')
        for (index,) in struct.iter_unpack('<I',self.data[self.children:self.children+self.child_count*4]):
            if index>=self.bundle_count:raise ValueError('ROUTE_CHILD_BUNDLE_OUT_OF_RANGE')
        if self.auxiliary is not None:
            for (index,) in struct.iter_unpack('<I',self.data[self.auxiliary:self.auxiliary+self.auxiliary_count*4]):
                if index>=self.bundle_count:raise ValueError('ROUTE_AUXILIARY_BUNDLE_OUT_OF_RANGE')

    def _bundle(self,index):
        if type(index) is not int or not 0<=index<self.bundle_count:raise ValueError('ROUTE_BUNDLE_INDEX_INVALID')
        at=self.bundles+index*self.bundle_stride
        # blockIndex, bundleHashName, bundleHash, offset, childStart, childEnd
        return struct.unpack_from('<IQQIII',self.data,at)

    def bundle(self,index):
        block,name,digest,offset,start,end=self._bundle(index);at=self.bundles+index*self.bundle_stride
        block_name,location=struct.unpack_from('<QB',self.data,self.blocks+block*9)
        unknown=list(struct.unpack_from('<II',self.data,at+32)) if self.bundle_stride==44 else []
        return {'index':index,'blockIndex':block,'blockHashName':str(block_name),'location':location,
            'bundleHashName':str(name),'bundleHash':str(digest),'offset':str(offset),
            'fileSize':struct.unpack_from('<I',self.data,at+self.bundle_stride-4)[0],
            'uninterpretedFields':unknown,
            'auxiliaryIndices':[struct.unpack_from('<I',self.data,self.auxiliary+i*4)[0] for i in range(*unknown)] if self.auxiliary is not None else None,
            'children':[struct.unpack_from('<I',self.data,self.children+i*4)[0] for i in range(start,end)]}

    def routes(self,hashes):
        wanted={int(v)&((1<<64)-1) for v in hashes};found=[]
        for index,hash_value in struct.iter_unpack('<Iq',self.data[self.assets:self.assets+self.asset_count*12]):
            key=hash_value&((1<<64)-1)
            if key in wanted:found.append({'pathHash':str(key),'bundle':self.bundle(index)})
        return found

    def named_bundles(self,names):
        wanted={str(v) for v in names}
        return [self.bundle(i) for i in range(self.bundle_count) if str(self._bundle(i)[1]) in wanted]

    def closure(self,index):
        pending=deque([index]);seen=set();rows=[]
        while pending:
            current=pending.popleft()
            if current in seen:continue
            seen.add(current);row=self.bundle(current)
            if self.auxiliary is None and any(row['uninterpretedFields']):raise ValueError('ROUTE_AUXILIARY_ARRAY_NOT_DECODED')
            auxiliary=set(row['auxiliaryIndices'] or [])
            if not auxiliary.issubset(row['children']):raise ValueError('ROUTE_AUXILIARY_ROLE_REQUIRES_INTERPRETATION')
            rows.append(row);pending.extend(row['children'])
        return rows

    def evidence(self):
        return {'name':self.name,'bundleStride':self.bundle_stride,'assetCount':self.asset_count,'bundleCount':self.bundle_count,
            'blockCount':self.block_count,'childIndexCount':self.child_count,'auxiliaryIndexCount':self.auxiliary_count,'unparsedTailBytes':self.tail_bytes,
            'tailHeadHex':bytes(self.data[self.tail_offset:self.tail_offset+64]).hex(),
            'referenceRangesVerified':True,'allBytesAccountedFor':self.tail_bytes==0,'fullSchemaVerified':False,
            'unresolvedSemantics':['location','auxiliary-index-role','bundle-hash-content-verification']}
