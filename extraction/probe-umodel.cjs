const fs=require('fs'),path=require('path'),cp=require('child_process');
const key=JSON.parse(fs.readFileSync(path.join(__dirname,'local/keys.json'),'utf8'))[0].key;
fs.writeFileSync(path.join(__dirname,'local/aes.txt'),'0x'+key+'\n');
const supplied=process.argv.slice(2);
const args=['-path=F:/HIT2/X/Content/Paks','-game=ue4.25','-aes=@'+path.join(__dirname,'local/aes.txt'),...(supplied.length?supplied:['-list','*PC/HF/Class/Bow/002/*'])];
const result=cp.spawnSync(path.join(__dirname,'tools/umodel_addi/umodel_64.exe'),args,{encoding:'utf8',timeout:90000,cwd:__dirname,env:{...process.env,TEMP:path.join(__dirname,'local/tmp'),TMP:path.join(__dirname,'local/tmp')}});
const output=(result.stdout||'')+(result.stderr||'');const label=supplied.includes('-export')?'export':supplied.join(' ').includes('AnimSequence')?'animations':'list';fs.writeFileSync(path.join(__dirname,'../reports/extraction/umodel-'+label+'.log'),output.replaceAll(key,'[REDACTED]'));
console.log(JSON.stringify({status:result.status,error:result.error?.message,output:output.slice(-7000).replaceAll(key,'[REDACTED]')}));
