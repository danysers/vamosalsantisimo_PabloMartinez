import hashlib
import re
import tempfile
import unittest
from pathlib import Path

from PIL import Image
from compose import MAX_PDF_BYTES, TEMPLATES, assert_protected, compose, layout, load_logo, page_grid, print_pages, read_manifest


class CompositionTest(unittest.TestCase):
    def setUp(self):
        self.manifest = read_manifest()
        self.logos = [{'path': TEMPLATES / 'logos-referencia' / 'historia' / f'{entry["id"]}.png',
                       'name': entry['name'], 'reference': entry['id']}
                      for entry in self.manifest['defaultOrder']]
        self.extra = {'path': TEMPLATES / 'assets/alma.png', 'name': 'Marca nueva'}

    def assert_render(self, logos, directory, mode='auto'):
        files = compose(logos, directory, 99, mode)
        pages = max(1, (len(logos) + 26) // 27)
        self.assertEqual(len(files), pages * 3 + 9)
        for artifact in files:
            self.assertLessEqual(artifact['size'], 8 * 1024 * 1024)
            if artifact['format'].startswith('print-'):
                self.assertEqual(artifact['pages'], pages)
                pdf = (Path(directory) / artifact['name']).read_bytes()
                self.assertTrue(pdf.startswith(b'%PDF-'))
                duplex = '-duplex' in artifact['format']
                self.assertEqual(len(re.findall(rb'/Type /Page\b', pdf)), pages * (2 if duplex else 1))
                self.assertEqual(re.findall(rb'/Subtype /Image\s+/Type /XObject\s+/Width (\d+)', pdf), [b'1080'] * (pages + duplex))
                self.assertIn(b'/PrintScaling /None', pdf)
                self.assertEqual(b'/Duplex /DuplexFlipLongEdge' in pdf, artifact['format'].endswith('-duplex'))
                self.assertNotIn(b'/DCTDecode', pdf)
                self.assertNotIn(b'/SMask', pdf)
                continue
            if artifact['format'] == 'impresion':
                continue
            count = len(logos[(artifact['page'] - 1) * 27:artifact['page'] * 27])
            rows, columns = page_grid(self.manifest, count, mode if artifact['page'] == 1 else 'auto')
            variant = self.manifest['variants'][f'{artifact["format"]}-{rows}']
            self.assertEqual(artifact['templateSha256'], variant['sha256'])
            self.assertEqual(artifact['templateMode'], f'{rows}-rows')
            boxes = layout(count, variant, columns, 8)
            with Image.open(TEMPLATES / variant['template']) as base, Image.open(Path(directory) / artifact['name']) as final:
                base = base.convert('RGBA')
                self.assertEqual(final.size, tuple(variant['size']))
                assert_protected(base, final, boxes)
                if count == 17 and artifact['page'] == 1:
                    pixels = hashlib.sha256(final.convert('RGBA').tobytes()).hexdigest()
                    self.assertEqual(pixels, variant['referencePixelSha256'])
                for x, y, w, h in boxes:
                    self.assertNotEqual(final.crop((x, y, x+w, y+h)).tobytes(), base.crop((x, y, x+w, y+h)).tobytes())
        return files

    def test_approved_reference_pixels_in_both_modes(self):
        with tempfile.TemporaryDirectory() as directory:
            self.assert_render(self.logos, directory)
            self.assert_render(self.logos, directory, 'three')

    def test_capacity_transitions_and_pagination(self):
        with tempfile.TemporaryDirectory() as directory:
            for count in (18, 19, 27, 28):
                with self.subTest(count=count):
                    self.assert_render(self.logos + [self.extra] * (count - 17), directory)

    def test_long_print_editions_stay_within_publication_limit(self):
        with Image.open(TEMPLATES / 'evento-v2-impresion.png') as template, tempfile.TemporaryDirectory() as directory:
            pages = [template.convert('RGB') for _ in range(4)]
            for i, page in enumerate(pages):
                page.putpixel((i, 0), (0, 0, 0))
            for artifact in print_pages(pages, Path(directory), 99):
                self.assertLessEqual(artifact['size'], MAX_PDF_BYTES)
                self.assertEqual(artifact['pages'], 4)
                pdf = (Path(directory) / artifact['name']).read_bytes()
                self.assertEqual(re.findall(rb'/Subtype /Image\s+/Type /XObject\s+/Width (\d+)', pdf),
                                 [b'1080'] * (4 + ('-duplex' in artifact['format'])))

    def test_exact_alignment_at_the_18_and_19_boundaries(self):
        expected = {'historia': (1679, 1736, 70), 'muro': (1186, 1226, 60)}
        for kind, (second, third, height) in expected.items():
            variants = self.manifest['variants']
            self.assertEqual(layout(18, variants[f'{kind}-2'], 9, 8)[-1], (943, second, 106, height))
            boxes = layout(19, variants[f'{kind}-3'], 7, 8)
            self.assertEqual([boxes[i][0] for i in (0, 7, 14)], [145] * 3)
            self.assertEqual(boxes[-1], (601, third, 106, height))
        for count, columns in ((19, 7), (21, 7), (22, 8), (24, 8), (25, 9), (27, 9)):
            self.assertEqual(page_grid(self.manifest, count), (3, columns))

    def test_rejects_non_raster_and_invalid_versions(self):
        with self.assertRaises(Exception):
            load_logo(TEMPLATES / 'Flyer-final-editable.svg')
        with self.assertRaises(ValueError):
            compose([], '.', 2)
