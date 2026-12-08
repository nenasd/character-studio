"""Copy and hash an integration baseline. Never mutates source/settings/releases."""
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import shutil

root = Path(__file__).resolve().parents[1]
stamp = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')
destination = root / 'backups' / 'unified-import' / stamp
destination.mkdir(parents=True, exist_ok=False)
version = json.loads((root / 'package.json').read_text(encoding='utf-8'))['version']
skip = {'bin', 'obj', '__pycache__', 'node_modules', '.git'}
files = set()
for directory in ['src', 'desktop', 'tools', 'tests', 'harness', 'docs', 'dist', 'fixtures', f'release/{version}']:
    base = root / directory
    if not base.exists():
        continue
    for p in base.rglob('*'):
        relative = p.relative_to(base)
        if not p.is_file() or p.is_symlink() or any(x in skip for x in relative.parts):
            continue
        # Compiled release files are retained, source trees omit build outputs.
        files.add(p)
for p in root.iterdir():
    if p.is_file() and p.suffix.lower() in {'.json', '.md', '.cmd', '.js', '.mjs', '.cjs', '.html', '.yml'}:
        files.add(p)
for name in ['.cache/imports/registered-games.json', '.cache/imports/roots.private.json', 'library/location.json']:
    if (root / name).is_file():
        files.add(root / name)

def digest(p):
    h = hashlib.sha256()
    with p.open('rb') as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b''):
            h.update(chunk)
    return h.hexdigest()

required = sum(p.stat().st_size for p in files)
if shutil.disk_usage(root).free < required + 1024**3:
    raise RuntimeError('Insufficient free space for a verified baseline copy')
records = []
for p in sorted(files):
    if not p.resolve().is_relative_to(root):
        raise RuntimeError('Baseline target escapes workspace')
    rel = p.relative_to(root)
    target = destination / rel
    target.parent.mkdir(parents=True, exist_ok=True)
    before = digest(p)
    shutil.copy2(p, target)
    if digest(target) != before or digest(p) != before:
        raise RuntimeError('Source changed or baseline copy verification failed: ' + str(rel))
    records.append({'path': rel.as_posix(), 'bytes': target.stat().st_size, 'sha256': before})
manifest = {'schemaVersion': 1, 'status': 'verified', 'createdUtc': stamp,
            'version': version, 'scope': 'Sources, documents, active release/dist, launchers and local configuration; no game assets or extraction cache copied',
            'privateConfigurationIncluded': True, 'files': records}
(destination / 'baseline.private.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding='utf-8')
print(json.dumps({'status': manifest['status'], 'backup': str(destination), 'files': len(records), 'bytes': required, 'version': version}))
