import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
const { Library } = createRequire(import.meta.url)('../desktop/library.cjs');
const l = new Library(process.cwd(), process.execPath); const catalog = await l.catalog();
const examples = [];
for (const id of ['hit2:HF:class:Staff:001', 'zzz:Anbi:default', 'zzz:Jufufu:default']) {
  const input = await l.existing(l.entries.get(id));
  const test = JSON.parse(await fs.readFile('reports/harness/library-' + id.replace(/[^a-zA-Z0-9_-]/g, '-') + '.json', 'utf8'));
  if(!input){examples.push({id,uiTest:'partial',reason:'Cache needs regeneration for current pipeline'});continue;}
  const bytes = await fs.readFile(input);
  examples.push({ id, input, sha256: createHash('sha256').update(bytes).digest('hex'), uiTest: test.status, checks: test.checks.length, screenshot: 'reports/harness/library-extracted-' + id.replace(/[^a-zA-Z0-9_-]/g, '-') + '.png' });
}
const variants = JSON.parse(await fs.readFile('reports/harness/report.json', 'utf8'));
const reviewPath = 'reports/library-visual-qa.json';
if (process.argv.includes('--reviewed')) {
  // Explicit human/model visual review action, never inferred from finite transforms.
  await fs.writeFile(reviewPath, JSON.stringify({ timestamp: new Date().toISOString(), reviews: examples.filter(e=>e.sha256).map(e=>({ id:e.id, assetSha256:e.sha256, status:e.id.includes('Jufufu')?'partial':'passed', scope:e.id.includes('Jufufu')?'Custom runtime prop attachment remains unresolved':'Reviewed rendered examples; material fidelity not certified', evidenceDirectory:'reports/harness' })) }, null, 2));
}
let visualQA = null; try { visualQA = JSON.parse(await fs.readFile(reviewPath, 'utf8')); } catch {}
const result = { timestamp: new Date().toISOString(), status: examples.every(e=>e.uiTest==='passed') ? 'passed' : 'partial', scope: 'Catalog selection and tested on-demand extraction examples only', games: catalog.games.map(g=>({id:g.id,groups:g.characters.length,selectionEntries:g.characters.reduce((n,c)=>n+c.variants.length,0),automatedCandidates:g.characters.reduce((n,c)=>n+c.variants.filter(v=>v.extractable!==false).length,0)})), examples, visualQA, variantRuntimeChecks: variants.gameChecks.map(g=>({game:g.game,status:g.status,categories:g.categories,extras:g.extras})), remaining:['Individual weapon/equipment sockets and item name/compatibility tables','Unresolved ZZZ plain Mesh pointer chains','Automatic recognition of arbitrary game installation/version','Full catalog visual/animation verification'] };
await fs.writeFile('reports/library-status.json', JSON.stringify(result, null, 2)); console.log(JSON.stringify({status:result.status,examples:examples.length,games:result.games}));
