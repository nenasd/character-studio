const addresses={0:10497,1:33071,2:33648};
const normalizedFormats=new Set(['Alpha8','ARGB4444','RGB24','RGBA32','ARGB32','RGB565','RGBA4444','BGRA32','R8','RG16','DXT1','DXT5','DXT1Crunched','DXT5Crunched','BC4','BC5','BC7','ETC_RGB4','ETC2_RGB','ETC2_RGBA1','ETC2_RGBA8','ATC_RGB4','ATC_RGBA8']);
export function unityTextureEvidence(ref){
 const h=ref.header,verified=h?.status==='verified',settings=(verified?h.settings:ref.settings)??{},out={...ref};
 for(const [axis,name] of [['S','U'],['T','V']]){const value=settings['m_Wrap'+name]??settings.m_WrapMode;if(value in addresses)out['wrap'+axis]=addresses[value];}
 const filter=settings.m_FilterMode;if([0,1,2].includes(filter)){out.filterMode=filter;out.magFilter=filter===0?9728:9729;out.minFilter=[9984,9985,9987][filter];}
 if(verified){out.srgb=h.srgb===true;out.colorSpaceVerified=typeof h.srgb==='boolean'&&[0,1].includes(h.colorSpace)&&h.srgb===(h.colorSpace===1);out.colorSpaceEvidence=h.evidence;out.samplerVerified=[settings.m_WrapU,settings.m_WrapV].every(v=>[0,1,2].includes(v))&&[0,1,2].includes(filter)&&settings.m_MipBias===0;out.normalizedColorTransportVerified=normalizedFormats.has(h.format)||/^ASTC_(?:RGB_|RGBA_)?(?:4x4|5x5|6x6|8x8|10x10|12x12)$/.test(h.format??'');}
 return out;
}
