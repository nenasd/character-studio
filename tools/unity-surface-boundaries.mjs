// Register-independent, bounded source-calculation contracts. No asset names.
export function normalizedInputRange(e,depth=0){
 if(!e||depth>32)return null;if(e.kind==='constant')return Number.isFinite(e.value)?[e.value,e.value]:null;
 if(e.kind==='swizzle'&&e.a?.kind==='texture'&&e.a.ref.normalizedColorTransportVerified===true)return [0,1];
 if(e.kind==='select'){const a=normalizedInputRange(e.a,depth+1),b=normalizedInputRange(e.b,depth+1);return a&&b?[Math.min(a[0],b[0]),Math.max(a[1],b[1])]:null;}
 if(e.kind==='multiply'){const a=normalizedInputRange(e.a,depth+1),b=normalizedInputRange(e.b,depth+1);if(!a||!b)return null;const values=[a[0]*b[0],a[0]*b[1],a[1]*b[0],a[1]*b[1]];return [Math.min(...values),Math.max(...values)];}return null;
}
export function scaledDielectricComplement(args,dielectric,metal){
 const scalar=s=>s?.match(/^([ro]\d+)\.([xyzw])\2*$/)?.slice(1).join('.');
 const d=normalizedInputRange(dielectric),m=normalizedInputRange(metal);
 return !!args[1]?.startsWith('-')&&!!scalar(args[3])&&scalar(args[1].slice(1))===scalar(args[3])&&!!d&&d[0]>=0&&d[1]>0&&d[1]<=.08&&!!m&&m[0]>=0&&m[1]<=1;
}
export function affineUv(e){
 if(e?.kind==='shader-uv')return{component:e.component,scale:1,offset:0};
 if(!e)return null;
 if(e.kind==='add'){const a=affineUv(e.a),b=affineUv(e.b);if(a&&e.b?.kind==='constant')return{...a,offset:a.offset+e.b.value};if(b&&e.a?.kind==='constant')return{...b,offset:b.offset+e.a.value};}
 if(e.kind==='multiply'){const a=affineUv(e.a),b=affineUv(e.b);if(a&&e.b?.kind==='constant')return{...a,scale:a.scale*e.b.value,offset:a.offset*e.b.value};if(b&&e.a?.kind==='constant')return{...b,scale:b.scale*e.a.value,offset:b.offset*e.a.value};}
 return null;
}
const scalar=arg=>arg?.match(/^([ro]\d+)\.([xyzw])\2*$/)?.slice(1).join('.');
const instruction=line=>{const [op,...tail]=line.trim().split(/\s+/);return{op,args:tail.join(' ').split(/,(?![^()]*\))/).map(s=>s.trim())};};
export function directGgxBoundary(lines,row){
 if(row<4||row+1>=lines.length)return false;
 const [base,square,product,denominator,divide,finish]=lines.slice(row-4,row+2).map(instruction);
 const h=scalar(base.args[2]),alpha=scalar(square.args[0]),tmp=scalar(product.args[0]),den=scalar(denominator.args[0]);
 return base.op==='mad'&&base.args[1]?.startsWith('-')&&scalar(base.args[1].slice(1))===h&&base.args[3]==='l(1.000000)'&&
 square.op==='mul'&&scalar(square.args[1])===scalar(square.args[2])&&!!alpha&&
 product.op==='mul'&&[scalar(product.args[1]),scalar(product.args[2])].sort().join('|')===[h,alpha].sort().join('|')&&
 denominator.op==='mad'&&scalar(denominator.args[1])===tmp&&scalar(denominator.args[2])===tmp&&scalar(denominator.args[3])===scalar(base.args[0])&&
 divide.op==='div'&&scalar(divide.args[1])===alpha&&scalar(divide.args[2])===den&&
 finish.op==='mul'&&scalar(finish.args[1])===scalar(divide.args[0])&&scalar(finish.args[2])===scalar(divide.args[0]);
}
