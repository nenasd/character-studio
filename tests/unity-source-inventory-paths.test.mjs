// Regression: Unity input snapshots recorded their rows file by absolute path. Caches moved to a new worker folder kept
// the old folder's path (v15 -> v16), and the index failed with ENOENT once the old folder was cleaned (SAMURAI MAIDEN).
// A reused snapshot must always point at this worker folder's rows file for the same token.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const source = fs.readFileSync(path.resolve(import.meta.dirname, '../tools/unity-worker/UnitySourceInventory.cs'), 'utf8');

test('a reused input snapshot is rebound to the local rows file before its shard is used', () => {
  const rows = source.indexOf('rowsFile=Path.Combine(cache,token+".jsonl")');
  const rebind = source.indexOf('snapshot=snapshot with{Shard=snapshot.Shard with{Path=rowsFile}}');
  const exists = source.indexOf('File.Exists(snapshotFile)&&File.Exists(rowsFile)');
  const used = source.indexOf('shards.Add(snapshot.Shard)');
  assert.ok(rows > 0 && exists > rows, 'the cached rows file of this token must exist before reuse');
  assert.ok(rebind > exists, 'snapshot path rebound after the existence check');
  assert.ok(used > rebind, 'shard used only after rebinding');
});
