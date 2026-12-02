"""Render approved bases with one aligned slot per active panel sponsor."""
import hashlib
import json
import math
import re
import unicodedata
import warnings
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageOps

Image.MAX_IMAGE_PIXELS = 20_000_000
warnings.simplefilter('error', Image.DecompressionBombWarning)
TEMPLATES = Path(__file__).resolve().parent / 'templates'
MANIFEST = TEMPLATES / 'plantillas.json'
PINS = TEMPLATES / 'protected-sha256.json'
PRINT_TEMPLATE = 'evento-v2-impresion.png'
MAX_PANEL_SPONSORS = 80


def digest(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def sponsor_slug(name):
    normalized = unicodedata.normalize('NFKD', name.casefold()).encode('ascii', 'ignore').decode()
    slug = re.sub(r'[^a-z0-9]+', '-', normalized).strip('-')
    return {'paseo-alma-verde': 'alma-verde', 'cabildo-casual-bar': 'cabildo',
            'las-kalas-rental-suites': 'las-kalas'}.get(slug, slug)


def read_manifest():
    return json.loads(MANIFEST.read_text(encoding='utf-8'))


def load_logo(path):
    with Image.open(path) as source:
        if source.format not in ('PNG', 'JPEG', 'WEBP') or getattr(source, 'n_frames', 1) != 1:
            raise ValueError('Only static PNG/JPEG/WebP logos are supported')
        if source.width < 1 or source.height < 1 or source.width * source.height > Image.MAX_IMAGE_PIXELS:
            raise ValueError('Sponsor dimensions exceed limit')
        image = ImageOps.exif_transpose(source).convert('RGBA')
        image.thumbnail((106, 70), Image.Resampling.LANCZOS)
        return image


def page_grid(manifest, count, mode='auto'):
    if mode not in ('auto', 'three') or not 0 <= count <= manifest['threeRowMax']:
        raise ValueError('Invalid layout request')
    if mode == 'three' or count > manifest['twoRowMax']:
        return 3, max(manifest['threeRowMinColumns'], math.ceil(count / 3))
    return 2, manifest['variants']['historia-2']['columns']


def layout(count, variant, columns, gap):
    w, h = variant['tile']
    rows = variant['rows']
    if count > len(rows) * columns:
        raise ValueError('Sponsor grid is too small')
    start = (variant['size'][0] - columns * w - (columns - 1) * gap) // 2
    return [(start + (i % columns) * (w + gap), rows[i // columns], w, h) for i in range(count)]


def assert_protected(base, result, boxes):
    if result.size != base.size:
        raise ValueError('Artwork size changed')
    diff = ImageChops.difference(base, result.convert(base.mode))
    for x, y, w, h in boxes:
        diff.paste((0,) * len(base.getbands()), (x, y, x + w, y + h))
    if diff.getbbox(alpha_only=False) is not None:
        raise ValueError('Protected artwork changed; publication refused')


def pinned_image(relative, pins, size=None):
    path = TEMPLATES / relative
    if digest(path) != pins[relative]:
        raise ValueError(f'Approved template or tile checksum changed: {relative}')
    with Image.open(path) as image:
        if size and image.size != tuple(size):
            raise ValueError('Approved artwork dimensions changed')
        return image.convert('RGBA')


def print_base(pins):
    base = pinned_image(PRINT_TEMPLATE, pins, (1080, 1920))
    # The old white base contains a large Mila logo. Only replace that rectangle
    # with the same white background; the new grid includes the active logo once.
    for y in range(1580, 1681):
        base.paste(base.getpixel((30, y)), (342, y, 738, y + 1))
    return base


def print_pages(images, output_dir, version):
    """Build exact 11x15 cm print cards, 2-up A4, and 3-up Oficio PDFs."""
    dpi = 300
    mm = dpi / 25.4
    card_w, card_h = round(110 * mm), round(150 * mm)
    art_w, art_h = round(card_h * 9 / 16), card_h
    specs = {
        'print-11x15': (110 * mm, 150 * mm, [(0, 0)]),
        'print-a4': (297 * mm, 210 * mm, [(38.5 * mm, 30 * mm), (148.5 * mm, 30 * mm)]),
        'print-oficio': (14 * dpi, 8.5 * dpi,
                         [(12.8 * mm, 32.95 * mm), (122.8 * mm, 32.95 * mm), (232.8 * mm, 32.95 * mm)]),
    }
    results = []
    for fmt, (page_w, page_h, positions) in specs.items():
        rendered = []
        for source in images:
            page = Image.new('RGB', (round(page_w), round(page_h)), 'white')
            for x, y in positions:
                x, y = round(x), round(y)
                art = source.resize((art_w, art_h), Image.Resampling.LANCZOS)
                page.paste(art, (x + (card_w - art_w) // 2, y))
                if len(positions) > 1:
                    draw = ImageDraw.Draw(page)
                    gap, length = round(1.5 * mm), round(3 * mm)
                    draw.rectangle((x, y, x + card_w - 1, y + card_h - 1), outline=(174, 174, 174), width=1)
                    for xx, direction in ((x, -1), (x + card_w - 1, 1)):
                        for yy, vertical in ((y, -1), (y + card_h - 1, 1)):
                            draw.line((xx + direction * gap, yy, xx + direction * (gap + length), yy), fill=(46, 46, 46), width=1)
                            draw.line((xx, yy + vertical * gap, xx, yy + vertical * (gap + length)), fill=(46, 46, 46), width=1)
            rendered.append(page)
        name = f'flyer-evento-{fmt}-v{version}.pdf'
        path = output_dir / name
        rendered[0].save(path, format='PDF', resolution=dpi, save_all=True, append_images=rendered[1:])
        results.append({'name': name, 'format': fmt, 'page': 1, 'pages': len(rendered),
                        'mime': 'application/pdf', 'sha256': digest(path), 'size': path.stat().st_size})
    return results


def compose(logos, output, version, mode=None):
    manifest = read_manifest()
    if not isinstance(version, int) or not 3 <= version <= 99999 or len(logos) > MAX_PANEL_SPONSORS + len(manifest['approvedLegacyTiles']):
        raise ValueError('Invalid composition request')
    pins = json.loads(PINS.read_text(encoding='utf-8'))
    mode = mode or manifest['firstPageMode']
    allowed_tiles = {entry['id'] for entry in manifest['defaultOrder']}
    logo_images = [(item, load_logo(item['path'])) for item in logos]
    output = Path(output)
    output.mkdir(parents=True, exist_ok=True)
    files = []
    capacity = manifest['threeRowMax']
    pages = max(1, math.ceil(len(logo_images) / capacity))
    page_images = []
    for page in range(pages):
        group = logo_images[page * capacity:(page + 1) * capacity]
        rows, columns = page_grid(manifest, len(group), mode if page == 0 else 'auto')
        for kind in ('historia', 'muro', 'impresion'):
            variant = manifest['variants'][f'{"historia" if kind == "impresion" else kind}-{rows}']
            template = PRINT_TEMPLATE if kind == 'impresion' else variant['template']
            if kind != 'impresion' and variant['sha256'] != pins[template]:
                raise ValueError('Template pins disagree')
            base = print_base(pins) if kind == 'impresion' else pinned_image(template, pins, variant['size'])
            result = base.copy()
            boxes = layout(len(group), variant, columns, manifest['horizontalGap'])
            for (item, logo), (x, y, w, h) in zip(group, boxes):
                ref = item.get('reference')
                if ref and kind != 'impresion':
                    if ref not in allowed_tiles:
                        raise ValueError('Unknown approved sponsor tile')
                    tile = pinned_image(f'logos-referencia/{kind}/{ref}.png', pins, (w, h))
                else:
                    background = manifest['backgrounds'].get(sponsor_slug(item.get('name', '')), 'white')
                    tile = Image.new('RGBA', (w, h), background)
                    contained = ImageOps.contain(logo, (w, h), Image.Resampling.LANCZOS)
                    tile.alpha_composite(contained, ((w-contained.width)//2, (h-contained.height)//2))
                result.alpha_composite(tile, (x, y))
            assert_protected(base, result, boxes)
            suffix = f'-p{page+1}' if pages > 1 else ''
            filename = f'flyer-evento-{kind}-v{version}{suffix}.png'
            path = output / filename
            result.save(path, format='PNG', optimize=True)
            with Image.open(path) as saved:
                assert_protected(base, saved, boxes)
            files.append({'name': filename, 'format': kind, 'page': page + 1,
                          'pages': pages, 'sha256': digest(path), 'size': path.stat().st_size,
                          'templateMode': f'{rows}-rows', 'templateSha256': pins[template]})
            if kind == 'impresion':
                page_images.append(result.convert('RGB'))
    # Public print PDFs are deterministic derivatives of the approved white flyer.
    files.extend(print_pages(page_images, output, version))
    return files


if __name__ == '__main__':
    import sys
    job_path = Path(sys.argv[1]).resolve()
    job = json.loads(job_path.read_text(encoding='utf-8'))
    result = compose(job['logos'], job_path.parent / 'output', job['version'], job.get('layoutMode'))
    (job_path.parent / 'rendered.json').write_text(json.dumps(result))
