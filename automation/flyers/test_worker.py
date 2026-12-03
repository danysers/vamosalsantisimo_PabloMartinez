import hashlib
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch


@unittest.skipUnless(sys.platform == 'linux', 'Oracle worker uses Linux flock and meminfo')
class WorkerTest(unittest.TestCase):
    def test_print_mirror_updates_in_place_and_only_trashes_managed_duplicates(self):
        import worker
        payload = b'%PDF-1.4\nprint fixture'
        md5 = hashlib.md5(payload).hexdigest()
        sha = hashlib.sha256(payload).hexdigest()
        commit = {'schema': 3, 'version': 22, 'files': [
            {'id': f'archive_file_{i}', 'mimeType': 'application/pdf', 'format': fmt,
             'md5': md5, 'sha256': sha, 'size': len(payload)} for i, fmt in enumerate(worker.PRINT_FORMATS)]}
        fmt0 = worker.PRINT_FORMATS[0]
        owner = {'owners': [{'emailAddress': next(iter(worker.OWNERS))}]}
        first = {'name': f'flyer-evento-{fmt0}.pdf', 'id': 'original_stable_id', 'mimeType': 'application/pdf',
                 'createdTime': 'a', 'appProperties': {'vasType': 'event-print-current', 'vasFormat': fmt0}, **owner}
        duplicate = {**first, 'id': 'duplicate_managed', 'createdTime': 'b'}
        unrelated = {'id': 'unrelated_item', 'name': 'otro.pdf', 'mimeType': 'application/pdf', **owner}
        files = [first, duplicate, unrelated]
        uploads, trash = [], []
        state = {'version': 22, 'commit': 'the_commit_id'}

        def request(url, *_args, method=None, **_kwargs):
            if 'the_commit_id' in url:
                return json.dumps(commit).encode()
            if method == 'PATCH':
                trash.append(url)
                files.remove(duplicate)
                return json.dumps({'id': duplicate['id'], 'trashed': True}).encode()
            return payload

        def upload(name, data, mime, properties, access, *, folder, file_id):
            self.assertEqual(folder, worker.PRINT_DESTINATION)
            uploads.append((name, file_id))
            item = next((f for f in files if f['id'] == file_id), None)
            if item is None:
                item = {'id': f'current_pdf_{len(uploads)}', **owner}
                files.append(item)
            item.update(name=name, mimeType=mime, appProperties=properties, md5Checksum=md5, size=len(data))
            return item

        with patch.object(worker, 'request', side_effect=request), patch.object(worker, 'upload', side_effect=upload), \
             patch.object(worker, 'listing', side_effect=lambda *args, **kwargs: list(files)):
            worker.mirror_prints(state, 'test')
            worker.mirror_prints(state, 'test')
        self.assertEqual(state['printMirrored'], state['commit'])
        self.assertEqual(len(uploads), len(worker.PRINT_FORMATS), 'retry must not create another set')
        self.assertEqual(uploads[0][1], first['id'])
        self.assertEqual(len(trash), 1)
        self.assertIn(duplicate['id'], trash[0])
        self.assertIn(unrelated, files)

    def test_changes_retries_and_reverting_sponsors_get_monotonic_versions(self):
        import worker
        from compose import compose, TEMPLATES
        with tempfile.TemporaryDirectory() as directory:
            source, destination, calls = [], [], []
            fail_once = [False]
            logo = (TEMPLATES / 'assets/alma.png').read_bytes()
            def upload(name, data, mime, properties, access):
                if fail_once[0] and properties['vasType'] == 'event-flyer' and properties['vasFormat'] == 'muro':
                    fail_once[0] = False
                    raise RuntimeError('Simulated interrupted second upload')
                item = {'id': 'drive_file_' + str(len(destination)), 'name': name, 'mimeType': mime,
                        'size': len(data), 'md5Checksum': hashlib.md5(data).hexdigest(), 'appProperties': properties}
                destination.append(item)
                return item
            def hermes(command, **kwargs):
                job_path = Path(command[-1]); job = json.loads(job_path.read_text())
                calls.append(job['version'])
                result = compose(job['logos'], job_path.parent / 'output', job['version'])
                (job_path.parent / 'rendered.json').write_text(json.dumps(result))
                return type('Result', (), {'returncode': 0, 'stdout': '', 'stderr': ''})()
            with patch.object(worker, 'STATE', Path(directory)), patch.object(worker, 'token', return_value='test'), \
                 patch.object(worker, 'panel_sponsors', side_effect=lambda: source), \
                 patch.object(worker, 'listing', return_value=destination), patch.object(worker, 'mirror_prints',
                     side_effect=lambda state, _token: state.update(printMirrored=state['commit'])), \
                 patch.object(worker, 'request', return_value=logo), patch.object(worker, 'upload', side_effect=upload), \
                 patch.object(worker, 'resolve_hermes_runtime', return_value=('/test/hermes-python', {})), \
                 patch.object(worker.subprocess, 'run', side_effect=hermes):
                worker.run(); worker.run()
                self.assertEqual(calls, [3], 'unchanged sponsor list must not call Hermes again')
                checksum = hashlib.md5(logo).hexdigest()
                source.append({'id': 'sponsor_file_123', 'mimeType': 'image/png', 'size': len(logo),
                               'md5Checksum': checksum, 'source': f'/api/public/sponsors/media/sponsor_file_123-{checksum}.png'})
                fail_once[0] = True
                with self.assertRaises(RuntimeError):
                    worker.run()
                worker.run()
                self.assertEqual(calls, [3, 4], 'retry reuses render receipt and reserved version')
                v4 = [file for file in destination if file['appProperties'].get('vasVersion') == '4']
                flyers = [file for file in v4 if file['appProperties'].get('vasType') == 'event-flyer']
                commits = [file for file in v4 if file['appProperties'].get('vasType') == 'event-commit']
                formats = [(file['appProperties']['vasFormat'], file['appProperties']['vasPage']) for file in flyers]
                self.assertEqual(len(flyers), 12, 'retry must not duplicate the 3 PNGs and 9 printable PDFs')
                self.assertEqual(len(set(formats)), 12, 'each format/page pair must be uploaded only once')
                self.assertEqual(len(commits), 1, 'the version must have exactly one final commit marker')
                source.clear()
                worker.run()
                self.assertEqual(calls, [3, 4, 5], 'removing sponsor and restoring old list creates a new version')

    def test_panel_feed_is_bounded_and_does_not_use_drive_for_source(self):
        import worker
        logo = {'id': 'sponsor_file_123', 'mimeType': 'image/png', 'size': 100,
                'md5Checksum': 'a' * 32, 'source': '/api/public/sponsors/media/sponsor_file_123-' + 'a' * 32 + '.png'}
        with patch.object(worker, 'request', return_value=json.dumps({'available': True, 'sponsors': [logo]}).encode()) as fetch:
            self.assertEqual(worker.panel_sponsors(), [logo])
            self.assertEqual(fetch.call_args.args[0], worker.PANEL_ORIGIN + '/api/public/sponsors')
        with patch.object(worker, 'request', return_value=json.dumps({'available': True, 'sponsors': [{**logo, 'source': 'https://evil.example/logo'}]}).encode()):
            with self.assertRaises(ValueError): worker.panel_sponsors()
        with patch.object(worker, 'request', return_value=json.dumps({'available': True, 'sponsors': [{**logo, 'legacyTile': '../bad'}]}).encode()):
            self.assertEqual(worker.panel_sponsors(), [logo])

    def test_default_order_active_replacement_and_new_slots(self):
        import worker
        manifest = worker.read_manifest()
        loly = {'id': 'panel-loly', 'name': 'Loly Love', 'md5Checksum': 'a' * 32}
        source, history = worker.ordered_sponsors(worker.with_approved_legacy([loly, loly], manifest), manifest, [])
        self.assertEqual([f['name'] for f in source][:4], ['Loly Love', 'Alma Verde', 'Cabildo', 'Mila Club'])
        self.assertEqual(len(source), 7)
        replacement = {'id': 'panel-alma', 'name': 'Alma Verde Paseo', 'legacyKey': 'alma-verde', 'md5Checksum': 'b' * 32}
        new = {'id': 'panel-new', 'name': 'Aardvark', 'md5Checksum': 'c' * 32}
        source, updated = worker.ordered_sponsors(worker.with_approved_legacy([new, replacement, loly], manifest), manifest, history)
        self.assertEqual(source[1]['id'], replacement['id'])
        self.assertIsNone(worker.approved_tile(source[1], manifest))
        self.assertEqual(source[-1]['id'], new['id'])
        self.assertEqual(updated[:-1], history)
        source, _ = worker.ordered_sponsors([{**new, 'sortOrder': 1}, {**loly, 'sortOrder': 2}], manifest, updated)
        self.assertEqual([f['id'] for f in source], [new['id'], loly['id']])


if __name__ == '__main__':
    unittest.main()
