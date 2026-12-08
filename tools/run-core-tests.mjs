import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
const child=spawn(process.execPath,['--test','--test-reporter=tap','tests/rig.test.mjs'],{stdio:['ignore','pipe','pipe']});let output='';
child.stdout.on('data',data=>{output+=data;process.stdout.write(data);});child.stderr.on('data',data=>process.stderr.write(data));
const code=await new Promise(resolve=>child.on('exit',resolve));
const number=label=>Number(output.match(new RegExp(`# ${label} (\\d+)`))?.[1]??0);
await fs.mkdir('reports',{recursive:true});await fs.writeFile('reports/core-tests.json',JSON.stringify({timestamp:new Date().toISOString(),status:code===0?'passed':'failed',tests:number('tests'),passed:number('pass'),failed:number('fail')},null,2));
process.exitCode=code??1;
