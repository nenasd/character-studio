"""Normalize upstream XML without losing 64-bit object identifiers."""
import json
import pathlib
import sys
import xml.etree.ElementTree as ET

def read_index(directory):
    entries = []
    for file in sorted(pathlib.Path(directory).rglob('*.xml')):
        tree = ET.parse(file)
        for asset in tree.findall('.//Asset'):
            row = {child.tag.lower(): child.text or '' for child in asset}
            entries.append({'name': row.get('name', ''), 'type': row.get('type', ''),
                            'pathId': row.get('pathid', ''), 'source': row.get('source', ''),
                            'container': row.get('container', ''), 'stage': 'indexed'})
    return {'backend': 'assetstudiomod', 'entries': entries}

if __name__ == '__main__':
    pathlib.Path(sys.argv[2]).write_text(json.dumps(read_index(sys.argv[1]), ensure_ascii=False), encoding='utf-8')
