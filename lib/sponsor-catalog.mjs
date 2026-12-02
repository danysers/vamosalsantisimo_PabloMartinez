import { sponsorNameKey } from './sponsor-links.mjs'

export const originalSponsors = [
  { key: 'mila-club', name: 'Mila Club', image: '/2026/sponsors/mila-blanco-sobre-negro.png', href: 'https://www.instagram.com/milaclub.ar/' },
  { key: 'alma-verde', name: 'Paseo Alma Verde', image: '/2026/sponsors/alma-verde.png', href: 'https://www.instagram.com/paseoalmaverde/' },
  { key: 'cabildo', name: 'Cabildo Casual Bar', image: '/2026/sponsors/cabildo.png', href: 'https://www.instagram.com/cabildocasualbar/' },
  { key: 'las-kalas', name: 'Las Kalas Rental Suites', image: '/2026/sponsors/las-kalas.png', href: null },
  { key: 'jose-motos', name: 'José Motos', image: '/2026/sponsors/legacy-jose-motos.jpg', href: null, id: '1DhXZC15-OFRCK3FeWS0RmaDlSo2Qw43a' },
  { key: 'malcom', name: 'MALCOM', image: '/2026/sponsors/legacy-sponsors-2025.png', href: null, id: '1Uh5ORcCo6u3gF_MAUfvgyTpQZXIaP0am' },
]

export function matchOriginalSponsor(brandName, legacyKey) {
  const name = sponsorNameKey(brandName)
  return originalSponsors.find(entry => entry.key === legacyKey || sponsorNameKey(entry.name) === name ||
    (entry.key === 'malcom' && name === 'logos sponsors 2025'))
}

export function sponsorMediaFilename(id, checksum, mimeType) {
  const extension = mimeType === 'image/png' ? 'png' : mimeType === 'image/jpeg' ? 'jpg' : 'webp'
  return `${id}-${checksum}.${extension}`
}
