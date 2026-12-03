import { join } from 'node:path'
import { tmpdir } from 'node:os'

export const flyerCacheDir = process.env.FLYER_CACHE_DIR || join(tmpdir(), 'vas-event-flyers-2026')
export const flyerFolderId = '1QMFs67vBo8rY87oARIVSmxZDd1F-j6fJ'
export const maxFlyerBytes = 8 * 1024 * 1024
const standardPrints = ['print-11x15', 'print-a4', 'print-oficio']
export const printFormats = [...standardPrints, 'print-a4-5', 'print-oficio-7',
  'print-a4-5-duplex', 'print-a4-5-duplex-sin-invertir',
  'print-oficio-7-duplex', 'print-oficio-7-duplex-sin-invertir']
export const flyerFilenamePattern = /^(?:flyer-evento-(historia|muro|impresion)-v([3-9]|[1-9]\d{1,4})(?:-p([1-6]))?-[a-f0-9]{32}\.png|flyer-evento-(print-(?:11x15|a4|oficio|(?:a4-5|oficio-7)(?:-duplex(?:-sin-invertir)?)?))-v([3-9]|[1-9]\d{1,4})-[a-f0-9]{32}\.pdf)$/

export function validFlyerCommit(value) {
  if (!value || ![1, 2, 3].includes(value.schema) || !Number.isInteger(value.version) || value.version < 3 || value.version > 99999 ||
      !/^[a-f0-9]{64}$/.test(value.job || '') || !Number.isSafeInteger(value.generatedAt) ||
      !Array.isArray(value.files) || value.files.length < 2 || value.files.length > 27) return false
  if (value.schema === 1 && value.files.length > 12) return false
  const prints = value.schema === 3 ? printFormats : value.schema === 2 ? standardPrints : []
  const keys = new Set()
  for (const file of value.files) {
    const isPrint = prints.includes(file?.format)
    const allowedImages = value.schema === 1 ? ['historia', 'muro'] : ['historia', 'muro', 'impresion']
    if (!file || !(isPrint || allowedImages.includes(file.format)) || !/^[A-Za-z0-9_-]{10,100}$/.test(file.id || '') ||
        !Number.isInteger(file.pages) || file.pages < 1 || file.pages > 6 || !Number.isInteger(file.page) || file.page < 1 || file.page > file.pages ||
        file.name !== `flyer-evento-${file.format}-v${value.version}${!isPrint && file.pages > 1 ? `-p${file.page}` : ''}.${isPrint ? 'pdf' : 'png'}` ||
        (value.schema > 1 && file.mimeType !== (isPrint ? 'application/pdf' : 'image/png')) ||
        !/^[a-f0-9]{32}$/.test(file.md5 || '') || !/^[a-f0-9]{64}$/.test(file.sha256 || '') ||
        !Number.isInteger(file.size) || file.size < 24 || file.size > maxFlyerBytes) return false
    const key = isPrint ? file.format : `${file.format}/${file.page}`
    if (keys.has(key)) return false
    keys.add(key)
  }
  const images = value.files.filter(file => file.format === 'historia' || file.format === 'muro' || file.format === 'impresion')
  const pages = images[0]?.pages
  const formats = value.schema === 1 ? ['historia', 'muro'] : ['historia', 'muro', 'impresion']
  if (!pages || images.length !== pages * formats.length || !images.every(file => file.pages === pages) ||
      !formats.every(format => Array.from({ length: pages }, (_, i) => keys.has(`${format}/${i + 1}`)).every(Boolean))) return false
  if (value.schema === 1) return value.files.length === pages * 2
  return value.files.length === pages * 3 + prints.length && prints.every(format => {
    const file = value.files.find(item => item.format === format)
    return file && file.page === 1 && file.pages === pages && keys.has(format)
  })
}

export function flyerFilename(file) { return file.name.replace(/\.(png|pdf)$/, `-${file.md5}.$1`) }

export function validFlyerManifest(value) {
  return validFlyerCommit(value) && value.files.every(file => file.filename === flyerFilename(file) && flyerFilenamePattern.test(file.filename))
}
