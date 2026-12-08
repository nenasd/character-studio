const fs = require('node:fs/promises');
const path = require('node:path');
class ImportRegistry {
  constructor(workspace) { this.folder = path.join(workspace, '.cache/imports'); this.writes = Promise.resolve(); }
  async read(name) {
    try { return JSON.parse(await fs.readFile(path.join(this.folder, name), 'utf8')); }
    catch (error) { if (error.code !== 'ENOENT') throw new Error('등록된 게임 정보 읽기 실패: ' + name); return {}; }
  }
  async all() { return Object.values(await this.read('registered-games.json')); }
  async settings(id) { return (await this.read('roots.private.json'))[id] ?? {}; }
  write(id, summary, settings) {
    this.writes = this.writes.catch(() => {}).then(async () => {
      await fs.mkdir(this.folder, { recursive: true });
      for (const [name, value] of [['registered-games.json', summary], ['roots.private.json', settings]]) {
        const records = await this.read(name);
        if (value === null) delete records[id]; else records[id] = value;
        const file = path.join(this.folder, name); await fs.writeFile(file + '.tmp', JSON.stringify(records, null, 2)); await fs.rename(file + '.tmp', file);
      }
    });
    return this.writes;
  }
}
module.exports = { ImportRegistry };
