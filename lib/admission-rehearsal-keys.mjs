import { createHash, createHmac } from 'node:crypto'

export function rehearsalName(value) {
  return value.normalize('NFD').replace(/\p{Mark}/gu, '').toLowerCase().replace(/[^\p{Letter}\p{Number}]+/gu, ' ').trim()
}

export function rehearsalDocument(value) {
  const normalized = value.toUpperCase().replace(/[.\s-]/g, '')
  return /^[A-Z0-9]{5,20}$/.test(normalized) && /\d/.test(normalized) ? normalized : null
}

export function rehearsalDocumentHash(document, eventSlug) {
  const key = process.env.WORKSHOP_CHECKOUT_TOKEN_KEY
  if (!key || key.length < 32) throw new Error('Missing rehearsal document key')
  return createHmac('sha256', key).update(`admission-rehearsal:v1:${eventSlug}:${document}`).digest('hex')
}

export function rehearsalQrHash(value) {
  return createHash('sha256').update(value).digest('hex')
}
