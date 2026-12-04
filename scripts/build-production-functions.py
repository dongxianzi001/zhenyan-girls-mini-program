"""Build versioned production entry points while retaining the current V2 handlers."""

import argparse
import hashlib
import json
from pathlib import Path, PurePosixPath
from zipfile import ZIP_DEFLATED, ZipFile


ROOT = Path(__file__).resolve().parents[1]
ENVIRONMENT = 'cloud1-d0gg4j781065160fc'
WORKERS = {'v3EconomyWorker', 'v3MonthlyWorker', 'v3WeeklyWorker'}


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def read_json(path):
    return json.loads(path.read_text(encoding='utf-8-sig'))


def verified_zip(path, expected):
    if digest(path) != expected:
        raise ValueError(f'{path.name}: source fingerprint mismatch')
    return ZipFile(path)


def copy_entries(source, output, prefix):
    names = source.namelist()
    if len(set(names)) != len(names) or source.testzip() is not None:
        raise ValueError('Source archive contains invalid entries')
    for name in names:
        path = PurePosixPath(name)
        if path.is_absolute() or '..' in path.parts or '\\' in name:
            raise ValueError(f'Unexpected archive member {name}')
        output.writestr(prefix + name, source.read(name))


def verify_formal_source(source, function):
    base = ROOT / 'cloudfunctions' / function
    names = set(source.namelist())
    expected = {'index.js', 'package.json'}
    expected.update(p.relative_to(base).as_posix() for p in base.glob('*.js'))
    expected.update(p.relative_to(base).as_posix() for p in (base / '_shared').rglob('*.js'))
    if (base / 'config.json').is_file():
        expected.add('config.json')
    if names - expected and (function != 'orderApi' or not all(n.startswith('legacy-order-api/') for n in names - expected)):
        raise ValueError(f'{function}: unexpected extra source files')
    for name in expected:
        if name not in names or source.read(name) != (base / name).read_bytes():
            raise ValueError(f'{function}/{name}: candidate differs from the worktree')


def build(args):
    formal_manifest = read_json(args.formal_manifest)
    if formal_manifest['environment'] != ENVIRONMENT or formal_manifest['upload'] or formal_manifest['cashWithdrawals']:
        raise ValueError('Expected an offline production candidate with withdrawals closed')
    rollback = {r['function']: r['sha256'] for r in read_json(args.backup / 'SHA256-VERIFIED.json')}
    scoped = {r['function']: r for r in read_json(args.scoped / 'MANIFEST.json')['functions']}
    entry = (ROOT / 'scripts/production-function-entry.js').read_bytes()
    result = []
    for item in formal_manifest['functions']:
        name = item['function']
        target = args.output / f'{name}.zip'
        if target.exists():
            raise FileExistsError(target)
        path = Path(item['zip'])
        with verified_zip(path, item['sha256']) as formal:
            verify_formal_source(formal, name)
            if name in WORKERS:
                with target.open('xb') as output:
                    output.write(path.read_bytes())
                legacy_sha = None
            else:
                legacy_path = args.backup / target.name
                legacy_sha = rollback[name]
                if name in scoped:
                    if scoped[name]['backupSha256'] != legacy_sha:
                        raise ValueError(f'{name}: scoped backup does not match the rollback source')
                    legacy_path = args.scoped / target.name
                    legacy_sha = scoped[name]['sha256']
                with verified_zip(legacy_path, legacy_sha) as legacy, ZipFile(target, 'x', compression=ZIP_DEFLATED) as output:
                    output.writestr('index.js', entry)
                    output.writestr('package.json', formal.read('package.json'))
                    if 'config.json' in formal.namelist():
                        output.writestr('config.json', formal.read('config.json'))
                    copy_entries(formal, output, 'formal/')
                    copy_entries(legacy, output, 'legacy/')
        with ZipFile(target) as checked:
            if checked.testzip() is not None:
                raise ValueError(f'{name}: generated archive failed CRC verification')
        result.append({'function': name, 'sha256': digest(target), 'formalSha256': item['sha256'],
                       'legacySha256': legacy_sha, 'rollbackSha256': rollback.get(name)})
    with (args.output / 'MANIFEST.json').open('x', encoding='utf-8') as manifest:
        json.dump({'stage': 'candidate-only', 'environment': ENVIRONMENT, 'withdrawalsReleased': False, 'functions': result}, manifest, indent=2)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--formal-manifest', type=Path, required=True)
    parser.add_argument('--backup', type=Path, required=True)
    parser.add_argument('--scoped', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    build(parser.parse_args())
