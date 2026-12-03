"""One serialized sync per timer tick. No listening ports or public AI endpoint."""
import fcntl
import hashlib
import json
import os
import re
import subprocess
import time
import urllib.parse
import urllib.request
import uuid
from pathlib import Path
from compose import MANIFEST, MAX_PANEL_SPONSORS, MAX_PDF_BYTES, PINS, WORKSHOP_BACK, digest, read_manifest, sponsor_slug
from hermes_runtime import resolve_hermes_runtime

ROOT = Path(__file__).resolve().parent
STATE = Path(os.environ.get('FLYER_STATE_DIR', '/var/lib/vas-flyers'))
PANEL_ORIGIN = 'https://paneltaller2026.vamosalsantisimo.com'
DESTINATION = '1QMFs67vBo8rY87oARIVSmxZDd1F-j6fJ'
PRINT_DESTINATION = '1ZcDdIh78B01zLN1aozl64rwUlJagEtC-'
PRINT_FORMATS = ('print-11x15', 'print-a4', 'print-oficio', 'print-a4-5', 'print-oficio-7',
                 'print-a4-5-duplex', 'print-a4-5-duplex-sin-invertir',
                 'print-oficio-7-duplex', 'print-oficio-7-duplex-sin-invertir')
OWNERS = {'danysers@gmail.com', 'vamosalsantisimof@gmail.com'}
API = 'https://www.googleapis.com/drive/v3/files'
MAX_IMAGE = 4 * 1024 * 1024
EXTENSIONS = {'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp'}


def atomic(path, value):
    temporary = path.with_suffix('.tmp')
    temporary.write_text(json.dumps(value, ensure_ascii=False))
    temporary.chmod(0o600)
    temporary.replace(path)


def request(url, token=None, data=None, headers=None, limit=8 * 1024 * 1024, method=None):
    h = dict(headers or {})
    h.setdefault('User-Agent', 'VamosAlSantisimo-Flyers/2.0')
    if token:
        h['Authorization'] = 'Bearer ' + token
    with urllib.request.urlopen(urllib.request.Request(url, data=data, headers=h, method=method), timeout=40) as response:
        body = response.read(limit + 1)
        if len(body) > limit:
            raise ValueError('Drive response exceeds size limit')
        return body


def token():
    body = urllib.parse.urlencode({'client_id': os.environ['DRIVE_OAUTH_CLIENT_ID'],
                                  'client_secret': os.environ['DRIVE_OAUTH_CLIENT_SECRET'],
                                  'refresh_token': os.environ['DRIVE_OAUTH_REFRESH_TOKEN'],
                                  'grant_type': 'refresh_token'}).encode()
    return json.loads(request('https://oauth2.googleapis.com/token', data=body))['access_token']


def trusted(file):
    return any(o.get('emailAddress', '').lower() in OWNERS for o in file.get('owners', []))


def listing(folder, access, *, trusted_only=True):
    metadata = json.loads(request(f'{API}/{folder}?fields=id,mimeType,trashed,owners(emailAddress)', access))
    if metadata.get('id') != folder or metadata.get('trashed') or metadata.get('mimeType') != 'application/vnd.google-apps.folder' or not trusted(metadata):
        raise ValueError('Drive folder identity/owner mismatch')
    files, page = [], None
    for _ in range(10):
        params = {'q': f"'{folder}' in parents and trashed = false", 'pageSize': '100',
                  'fields': 'nextPageToken,files(id,name,mimeType,size,md5Checksum,createdTime,owners(emailAddress),appProperties)'}
        if page:
            params['pageToken'] = page
        result = json.loads(request(API + '?' + urllib.parse.urlencode(params), access))
        files += result['files']
        if len(files) > 1000:
            raise ValueError('Drive folder exceeds limit')
        page = result.get('nextPageToken')
        if not page:
            break
    else:
        raise ValueError('Drive folder pagination exceeds limit')
    return [file for file in files if trusted(file)] if trusted_only else files


def valid_logo(file):
    return (re.fullmatch(r'[A-Za-z0-9_-]{10,100}', file.get('id', '')) and
            file.get('mimeType') in EXTENSIONS and re.fullmatch(r'[a-f0-9]{32}', file.get('md5Checksum', '')) and
            0 < int(file.get('size', 0)) <= MAX_IMAGE)


def panel_sponsors():
    payload = json.loads(request(PANEL_ORIGIN + '/api/public/sponsors', limit=64 * 1024))
    if payload.get('available') is not True or not isinstance(payload.get('sponsors'), list) or len(payload['sponsors']) > MAX_PANEL_SPONSORS:
        raise ValueError('Panel sponsor feed unavailable or invalid')
    result = []
    for file in payload['sponsors']:
        if not valid_logo(file):
            raise ValueError('Invalid panel sponsor metadata')
        extension = EXTENSIONS[file['mimeType']]
        expected = f"/api/public/sponsors/media/{file['id']}-{file['md5Checksum']}.{extension}"
        if file.get('source') != expected:
            raise ValueError('Panel sponsor source mismatch')
        result.append({key: file[key] for key in
                       ('id', 'name', 'mimeType', 'size', 'md5Checksum', 'source', 'sortOrder', 'displayOrder', 'legacyKey')
                       if key in file})
    return result


def ordered_sponsors(source, manifest, saved):
    def identity(file):
        return file.get('orderKey', file['id'])

    def position(file):
        value = file.get('sortOrder', file.get('displayOrder'))
        return value if type(value) is int else float('inf')

    unique = {}
    for file in sorted(source, key=lambda item: (position(item), item['id'])):
        previous = unique.setdefault(identity(file), file)
        if previous['id'] == file['id'] and previous['md5Checksum'] != file['md5Checksum']:
            raise ValueError('Conflicting panel entries for one sponsor')
    default = {entry['id']: i for i, entry in enumerate(manifest['defaultOrder'])}
    seen = set(saved)
    additions = sorted((file for fid, file in unique.items() if fid not in seen),
                       key=lambda file: (default.get(sponsor_slug(file.get('name', '')), len(default)), identity(file)))
    history = saved + [identity(file) for file in additions]
    ranks = {fid: i for i, fid in enumerate(history)}
    return sorted(unique.values(), key=lambda file: (position(file), ranks[identity(file)])), history


def approved_tile(file, manifest):
    if file.get('legacyTile'):
        return file['legacyTile']
    approved = manifest['approvedPanelLogos'].get(file['id'])
    if approved and file['md5Checksum'] == approved['md5']:
        return approved['tile']
    return None


def with_approved_legacy(source, manifest):
    """Only grandfathered kit brands supplement a healthy panel response."""
    existing = set(manifest['approvedLegacyTiles'])
    active_names = set()
    named = []
    for file in source:
        key = file.get('legacyKey')
        slug = key if isinstance(key, str) and key in existing else sponsor_slug(file.get('name', ''))
        if slug in existing:
            active_names.add(slug)
            file = {**file, 'orderKey': 'legacy-' + slug}
        named.append(file)
    for entry in manifest['defaultOrder']:
        slug = entry['id']
        if slug in existing and slug not in active_names:
            path = MANIFEST.parent / 'logos-referencia' / 'historia' / f'{slug}.png'
            named.append({'id': 'legacy-' + slug, 'name': entry['name'], 'legacyTile': slug,
                          'md5Checksum': hashlib.md5(path.read_bytes()).hexdigest()})
    return named


def upload(name, data, mime, properties, access, *, folder=DESTINATION, file_id=None):
    boundary = 'vas-' + uuid.uuid4().hex
    fields = {'name': name, 'mimeType': mime, 'appProperties': properties}
    if file_id is None:
        fields['parents'] = [folder]
    metadata = json.dumps(fields).encode()
    body = (f'--{boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n'.encode() + metadata +
            f'\r\n--{boundary}\r\nContent-Type: {mime}\r\n\r\n'.encode() + data + f'\r\n--{boundary}--\r\n'.encode())
    path = '/' + urllib.parse.quote(file_id, safe='') if file_id else ''
    result = json.loads(request(f'https://www.googleapis.com/upload/drive/v3/files{path}?uploadType=multipart&fields=id,name,size,md5Checksum,appProperties',
                                access, body, {'Content-Type': f'multipart/related; boundary={boundary}'},
                                method='PATCH' if file_id else 'POST'))
    if (not re.fullmatch(r'[A-Za-z0-9_-]{10,100}', result.get('id', '')) or
            (file_id and result['id'] != file_id) or result.get('name') != name or
            int(result.get('size', 0)) != len(data) or result.get('md5Checksum') != hashlib.md5(data).hexdigest()):
        raise ValueError('Drive upload checksum mismatch')
    return result


def mirror_prints(state, access):
    # Read the already-committed web edition; failures here can be retried without rendering again.
    commit_id = state['commit']
    if not re.fullmatch(r'[A-Za-z0-9_-]{10,100}', commit_id):
        raise ValueError('Invalid print commit ID')
    commit = json.loads(request(f'{API}/{commit_id}?alt=media', access, limit=32 * 1024))
    pdfs = [f for f in commit['files'] if f.get('mimeType') == 'application/pdf']
    prints = {f['format']: f for f in pdfs}
    if (commit.get('schema') != 3 or commit.get('version') != state.get('version') or
            len(pdfs) != len(PRINT_FORMATS) or set(prints) != set(PRINT_FORMATS)):
        raise ValueError('Invalid print commit')

    names = {fmt: f'flyer-evento-{fmt}.pdf' for fmt in PRINT_FORMATS}

    def managed(file, fmt):
        return (trusted(file) and file.get('name') == names[fmt] and file.get('mimeType') == 'application/pdf' and
                file.get('appProperties', {}).get('vasType') == 'event-print-current' and
                file.get('appProperties', {}).get('vasFormat') == fmt and
                re.fullmatch(r'[A-Za-z0-9_-]{10,100}', file.get('id', '')))

    existing = listing(PRINT_DESTINATION, access, trusted_only=False)
    if any(f.get('name') == name and not managed(f, fmt) for fmt, name in names.items() for f in existing):
        raise ValueError('An unmanaged file already uses a reserved print filename')
    current = {}
    for fmt, artifact in prints.items():
        candidates = sorted((f for f in existing if managed(f, fmt)), key=lambda f: (f.get('createdTime', ''), f['id']))
        previous = candidates[0] if candidates else None
        if previous and previous.get('md5Checksum') == artifact['md5'] and int(previous.get('size', 0)) == artifact['size']:
            current[fmt] = previous['id']
            continue
        if not re.fullmatch(r'[A-Za-z0-9_-]{10,100}', artifact['id']):
            raise ValueError('Invalid print file ID')
        data = request(f'{API}/{artifact["id"]}?alt=media', access, limit=MAX_PDF_BYTES)
        if (not data.startswith(b'%PDF-') or len(data) != artifact['size'] or
                hashlib.sha256(data).hexdigest() != artifact['sha256'] or hashlib.md5(data).hexdigest() != artifact['md5']):
            raise ValueError('Print download checksum mismatch')
        item = upload(names[fmt], data, 'application/pdf', {'vasType': 'event-print-current', 'vasFormat': fmt},
                      access, folder=PRINT_DESTINATION, file_id=previous['id'] if previous else None)
        current[fmt] = item['id']

    verified = listing(PRINT_DESTINATION, access)
    if not all(any(managed(f, fmt) and f['id'] == current[fmt] and f.get('md5Checksum') == artifact['md5']
                       and int(f.get('size', 0)) == artifact['size'] for f in verified) for fmt, artifact in prints.items()):
        raise ValueError('Print folder verification incomplete')
    # Only our own tagged duplicates may be trashed, after all nine replacements are verified.
    for f in verified:
        fmt = f.get('appProperties', {}).get('vasFormat')
        if fmt in current and managed(f, fmt) and f['id'] != current[fmt]:
            result = json.loads(request(f'{API}/{f["id"]}?fields=id,trashed', access, b'{"trashed":true}',
                                        {'Content-Type': 'application/json'}, method='PATCH'))
            if result.get('id') != f['id'] or result.get('trashed') is not True:
                raise ValueError('Drive did not confirm duplicate cleanup')
    state['printMirrored'] = commit_id


def run():
    STATE.mkdir(parents=True, exist_ok=True, mode=0o700)
    with (STATE / 'worker.lock').open('w') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        memory = dict((line.split(':')[0], int(line.split()[1])) for line in Path('/proc/meminfo').read_text().splitlines() if line.startswith(('MemTotal:', 'MemAvailable:')))
        if memory['MemAvailable'] / memory['MemTotal'] < 0.15:
            print('Flyers deferred: host memory high', flush=True)
            return
        manifest = read_manifest()
        mode = os.environ.get('FLYER_FIRST_PAGE_MODE', manifest['firstPageMode'])
        if mode not in ('auto', 'three'):
            raise ValueError('Unsupported first-page layout mode')
        order_path = STATE / 'sponsor-order.json'
        history = json.loads(order_path.read_text()) if order_path.exists() else []
        source, order = ordered_sponsors(with_approved_legacy(panel_sponsors(), manifest), manifest, history)
        if order != history:
            atomic(order_path, order)
        revision = hashlib.sha256(json.dumps({
            'manifest': digest(MANIFEST), 'templates': digest(PINS),
            'printArtwork': digest(MANIFEST.parent / WORKSHOP_BACK), 'compositor': digest(ROOT / 'compose.py'),
            'renderRevision': manifest['renderRevision'], 'mode': mode,
            'logos': [[f['id'], f['md5Checksum'], approved_tile(f, manifest),
                       manifest['backgrounds'].get(sponsor_slug(f.get('name', '')), 'white')] for f in source],
        }, sort_keys=True).encode()).hexdigest()
        state_path = STATE / 'state.json'
        state = json.loads(state_path.read_text()) if state_path.exists() else {}
        if state.get('published') == revision:
            if state.get('printMirrored') != state['commit']:
                mirror_prints(state, token())
                atomic(state_path, state)
            return
        # A reversion to an older sponsor set is a NEW version, not a rollback.
        # Pending id survives retries/crashes; previous commit distinguishes transitions.
        pending = state.get('pending', {})
        job_id = pending.get('id') if pending.get('revision') == revision else hashlib.sha256((revision + state.get('commit', 'initial')).encode()).hexdigest()
        atomic(state_path, {**state, 'pending': {'id': job_id, 'revision': revision}})
        access = token()
        destination = listing(DESTINATION, access)
        committed = next((f for f in destination if f.get('appProperties', {}).get('vasJob') == job_id and f.get('appProperties', {}).get('vasType') == 'event-commit'), None)
        if committed:
            completed = {'published': revision, 'commit': committed['id'], 'version': int(committed['appProperties']['vasVersion'])}
            atomic(state_path, completed)
            mirror_prints(completed, access)
            atomic(state_path, completed)
            return
        job_dir = STATE / 'jobs' / job_id
        job_dir.mkdir(parents=True, exist_ok=True, mode=0o700)
        job_path = job_dir / 'job.json'
        if not job_path.exists():
            versions = [2]
            for file in destination:
                name = file.get('name', '').lower()
                if ('evento' in name or file.get('appProperties', {}).get('vasType', '').startswith('event-')):
                    match = re.search(r'v(\d+)', name)
                    if match:
                        versions.append(int(match[1]))
            atomic(job_path, {'id': job_id, 'version': max(versions) + 1, 'logos': []})
        job = json.loads(job_path.read_text())
        paths = []
        logo_cache = STATE / 'logos'
        logo_cache.mkdir(exist_ok=True, mode=0o700)
        for file in source:
            if file.get('legacyTile'):
                tile = file['legacyTile']
                path = MANIFEST.parent / 'logos-referencia' / 'historia' / f'{tile}.png'
                paths.append({'path': str(path), 'name': file['name'], 'reference': tile})
                continue
            # Share immutable originals between versions instead of copying every
            # accumulated logo into every job (quadratic disk growth).
            path = logo_cache / (file['id'] + '-' + file['md5Checksum'] + '.' + EXTENSIONS[file['mimeType']])
            valid_cached = path.exists() and path.stat().st_size == int(file['size']) and hashlib.md5(path.read_bytes()).hexdigest() == file['md5Checksum']
            if not valid_cached:
                data = request(PANEL_ORIGIN + file['source'], limit=MAX_IMAGE)
                if len(data) != int(file['size']) or hashlib.md5(data).hexdigest() != file['md5Checksum']:
                    raise ValueError('Sponsor download checksum mismatch')
                path.write_bytes(data)
            paths.append({'path': str(path), 'name': file.get('name', ''), 'reference': approved_tile(file, manifest)})
        job['logos'] = paths
        job['layoutMode'] = mode
        atomic(job_path, job)
        if not (job_dir / 'rendered.json').exists():
            # Exactly one bounded Hermes session per changed sponsor set; retry on next timer tick.
            python, hermes_env = resolve_hermes_runtime()
            result = subprocess.run([python, str(ROOT / 'hermes_job.py'), str(job_path)],
                                    env=hermes_env, capture_output=True, text=True, timeout=300)
            # Private diagnostic file, no attendee data. Never copy model/raw auth output to public logs.
            (job_dir / 'hermes.log').write_text(result.stdout + result.stderr)
            (job_dir / 'hermes.log').chmod(0o600)
            if result.returncode:
                raise RuntimeError('Hermes job failed; see private job log')
        rendered = json.loads((job_dir / 'rendered.json').read_text())
        files = []
        for artifact in rendered:
            data = (job_dir / 'output' / artifact['name']).read_bytes()
            if hashlib.sha256(data).hexdigest() != artifact['sha256']:
                raise ValueError('Rendered artifact changed')
            properties = {'vasType': 'event-flyer', 'vasJob': job_id, 'vasVersion': str(job['version']),
                          'vasFormat': artifact['format'], 'vasPage': str(artifact['page'])}
            existing = next((f for f in destination if f.get('appProperties') == properties and f.get('md5Checksum') == hashlib.md5(data).hexdigest()), None)
            uploaded = existing or upload(artifact['name'], data, artifact.get('mime', 'image/png'), properties, access)
            files.append({'id': uploaded['id'], 'name': artifact['name'], 'format': artifact['format'],
                          'page': artifact['page'], 'pages': artifact['pages'], 'size': len(data),
                          'mimeType': artifact.get('mime', 'image/png'),
                          'md5': hashlib.md5(data).hexdigest(), 'sha256': artifact['sha256']})
            if 'templateMode' in artifact:
                files[-1].update(templateMode=artifact['templateMode'], templateSha256=artifact['templateSha256'])
        # Commit is uploaded last: the web never selects a half-uploaded pair.
        access = token()
        commit = {'schema': 3, 'version': job['version'], 'job': job_id, 'generatedAt': int(time.time()),
                  'renderRevision': manifest['renderRevision'], 'files': files}
        uploaded = upload(f'flyers-evento-publicados-v{job["version"]}.json', json.dumps(commit).encode(), 'application/json',
                          {'vasType': 'event-commit', 'vasJob': job_id, 'vasVersion': str(job['version'])}, access)
        completed = {'published': revision, 'version': job['version'], 'commit': uploaded['id']}
        atomic(state_path, completed)
        mirror_prints(completed, access)
        atomic(state_path, completed)
        print(f'Published event flyers V{job["version"]}: {len(files)} files, protected pixels verified', flush=True)


if __name__ == '__main__':
    try:
        run()
    except Exception as error:
        # HTTP errors include status, never request headers/tokens. Other errors use a bounded message.
        print(f'Flyer sync paused: {type(error).__name__}: {str(error)[:180]}', flush=True)
        raise SystemExit(1)
