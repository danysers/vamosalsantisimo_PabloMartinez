"""Render approved bases with one aligned slot per active panel sponsor."""
import hashlib
import json
import math
import re
import unicodedata
import warnings
from io import BytesIO
from pathlib import Path

from PIL import Image, ImageChops, ImageOps
from reportlab.lib.units import inch, mm
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen.canvas import Canvas

Image.MAX_IMAGE_PIXELS = 20_000_000
warnings.simplefilter('error', Image.DecompressionBombWarning)
TEMPLATES = Path(__file__).resolve().parent / 'templates'
MANIFEST = TEMPLATES / 'plantillas.json'
PINS = TEMPLATES / 'protected-sha256.json'
PRINT_TEMPLATE = 'evento-v2-impresion.png'
WORKSHOP_BACK = 'flyer-taller-reverso.png'
WORKSHOP_BACK_SHA256 = '4e083f2f0739a21714fd1d76f52c13092757184183b7c583cb75901d74248ba7'
MAX_PANEL_SPONSORS = 80
MAX_PDF_BYTES = 8 * 1024 * 1024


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
    """Build the standard and compact print editions of the same white artwork."""
    card_w, card_h = 110 * mm, 150 * mm
    specs = {
        'print-11x15': (card_w, card_h, [(0, 0)]),
        'print-a4': (297 * mm, 210 * mm, [(38.5 * mm, 30 * mm), (148.5 * mm, 30 * mm)]),
        'print-oficio': (14 * inch, 8.5 * inch,
                         [(12.8 * mm, 32.95 * mm), (122.8 * mm, 32.95 * mm), (232.8 * mm, 32.95 * mm)]),
    }
    results = []

    def save(fmt, render):
        name = f'flyer-evento-{fmt}-v{version}.pdf'
        path = output_dir / name
        render(path, False)
        if path.stat().st_size > MAX_PDF_BYTES:
            render(path, True)
        if path.stat().st_size > MAX_PDF_BYTES:
            raise ValueError('Print PDF exceeds the publication limit')
        results.append({'name': name, 'format': fmt, 'page': 1, 'pages': len(images),
                        'mime': 'application/pdf', 'sha256': digest(path), 'size': path.stat().st_size})

    for fmt, (page_w, page_h, positions) in specs.items():
        save(fmt, lambda path, compact: write_print_pdf(
            path, images, (page_w, page_h), (card_w, card_h), positions, compact=compact))
    back = pinned_image(WORKSHOP_BACK, {WORKSHOP_BACK: WORKSHOP_BACK_SHA256}, (1080, 1920)).convert('RGB')
    for fmt, width, height, sideways, upright in (
        ('print-a4-5', 210, 297, 3, 2), ('print-oficio-7', 215.9, 355.6, 4, 3),
    ):
        for suffix, duplex in (('', None), ('-duplex', 'long-edge'), ('-duplex-sin-invertir', 'same')):
            save(fmt + suffix, lambda path, compact: write_compact_pdf(
                path, images, back, (width, height), sideways, upright, duplex, compact=compact))
    return results


def pdf_image(source, compact):
    if not compact:
        return ImageReader(source)
    data = BytesIO()
    source.save(data, 'JPEG', quality=95, subsampling=0, optimize=True)
    data.seek(0)
    return ImageReader(data)


def compact_placements(sheet, sideways, upright):
    width, height = sheet
    x = (width - 113 - 85) / 2
    y = (height - max(sideways * 85, upright * 113)) / 2
    return ([(x, y + i * 85, 113, 85, 90) for i in range(sideways)] +
            [(x + 113, y + i * 113, 85, 113, 0) for i in range(upright)])


def write_compact_pdf(path, images, back, sheet, sideways, upright, duplex, *, compact):
    width, height = sheet
    pdf = Canvas(str(path), pagesize=(width * mm, height * mm), pageCompression=1, invariant=1)
    pdf.setTitle(path.stem)
    pdf.setViewerPreference('PrintScaling', 'None')
    if duplex == 'long-edge':
        pdf.setViewerPreference('Duplex', 'DuplexFlipLongEdge')
    front_positions = compact_placements(sheet, sideways, upright)
    back_positions = [(width - x - w, y, w, h, (-angle) % 360)
                      for x, y, w, h, angle in front_positions] if duplex == 'long-edge' else front_positions
    reverse = pdf_image(back, False) if duplex else None

    def side(art, placements):
        art_w = 113 * 9 / 16
        pdf.setStrokeGray(170 / 255)
        pdf.setLineWidth(.24)
        for x, top, w, h, angle in placements:
            y = height - top - h
            pdf.saveState()
            pdf.translate(x * mm, y * mm)
            if angle == 90:
                pdf.translate(0, 85 * mm)
                pdf.rotate(-90)
            elif angle == 270:
                pdf.translate(113 * mm, 0)
                pdf.rotate(90)
            pdf.drawImage(art, (85 - art_w) / 2 * mm, 0, art_w * mm, 113 * mm)
            pdf.restoreState()
            pdf.rect(x * mm, y * mm, w * mm, h * mm)
        pdf.showPage()

    for source in images:
        side(pdf_image(source, compact), front_positions)
        if reverse:
            side(reverse, back_positions)
    pdf.save()


def write_print_pdf(path, images, page_size, card_size, positions, *, compact=False):
    pdf = Canvas(str(path), pagesize=page_size, pageCompression=1, invariant=1)
    pdf.setTitle(path.stem)
    pdf.setViewerPreference('PrintScaling', 'None')
    card_w, card_h = card_size
    for source in images:
        # Reuse a single opaque, native-resolution bitmap for each copy of the flyer.
        # Very long editions can use high-quality JPEG to fit the publication limit.
        image = pdf_image(source, compact)
        art_w = card_h * source.width / source.height
        for x, top in positions:
            y = page_size[1] - top - card_h
            pdf.drawImage(image, x + (card_w - art_w) / 2, y, art_w, card_h)
            if len(positions) > 1:
                draw_crop_marks(pdf, x, y, card_w, card_h)
        pdf.showPage()
    pdf.save()


def draw_crop_marks(pdf, x, y, width, height):
    gap, reach = 1.5 * mm, 4.5 * mm
    pdf.setLineWidth(.24)
    pdf.setStrokeGray(174 / 255)
    pdf.rect(x, y, width, height)
    pdf.setStrokeGray(46 / 255)
    for edge_x, outward_x in ((x, -1), (x + width, 1)):
        for edge_y, outward_y in ((y, -1), (y + height, 1)):
            pdf.line(edge_x + outward_x * gap, edge_y, edge_x + outward_x * reach, edge_y)
            pdf.line(edge_x, edge_y + outward_y * gap, edge_x, edge_y + outward_y * reach)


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
