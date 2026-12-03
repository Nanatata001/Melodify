from pathlib import Path
import zipfile

root = Path(__file__).resolve().parent.parent
output = root / 'Melodify-home-dev-20261127.zip'
folders = ['app', 'worker', 'web', 'mobile', 'profiles', 'scripts', 'docs', 'eval']
excluded = {'.git', '.data', 'node_modules', '.venv', '.expo', '.vscode', '.claude', '__pycache__', '.pytest_cache', '.cache', 'dist', 'build', 'reports', 'clips', '__test'}
paths = []
for folder in folders:
    for path in (root / folder).rglob('*'):
        if not path.is_file():
            continue
        relative = path.relative_to(root)
        if any(part in excluded or part.endswith('.egg-info') for part in relative.parts):
            continue
        if path.name in {'.env', 'Thumbs.db', '.DS_Store'} or (path.name.startswith('.env.') and path.name != '.env.example'):
            continue
        if path.suffix.lower() in {'.pyc', '.pyo', '.log'}:
            continue
        paths.append(path)
for name in ['.gitignore', 'README.md', 'HOME-SETUP-TH.md', 'setup-home-pc.bat', 'start-melodify.bat', 'skills-lock.json']:
    path = root / name
    if path.is_file():
        paths.append(path)
with zipfile.ZipFile(output, 'w', zipfile.ZIP_DEFLATED, compresslevel=6, allowZip64=True) as archive:
    for path in paths:
        archive.write(path, 'Melodify/' + path.relative_to(root).as_posix())
with zipfile.ZipFile(output) as archive:
    bad = archive.testzip()
    names = set(archive.namelist())
    required = ['HOME-SETUP-TH.md', 'setup-home-pc.bat', 'app/src/state/persistence.ts', 'app/package-lock.json', 'worker/.env.example', 'scripts/setup-home-pc.ps1']
    missing = [name for name in required if 'Melodify/' + name not in names]
    if bad or missing:
        raise RuntimeError(f'Archive check failed: {bad=}, {missing=}')
    print(f'{output}\n{len(names)} files, {output.stat().st_size} bytes, integrity OK')
