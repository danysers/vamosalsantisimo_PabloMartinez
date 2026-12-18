'use client'

import { Camera, Check, Search } from 'lucide-react'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import type { RehearsalAttendee } from '../../../lib/admission-rehearsal'
import styles from './rehearsal.module.css'

type Attendee = RehearsalAttendee & { eligible?: boolean }
async function send(body: object, live: boolean) {
  const response = await fetch(live ? '/api/admin/ingreso' : '/api/admin/ingreso-prueba', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })
  const payload: { error?: string; attendees?: Attendee[]; attendee?: Attendee } = await response.json()
  if (!response.ok) throw new Error(payload.error || 'No pudimos completar la acción.')
  return payload
}

export default function AdmissionRehearsal({ live = false }: { live?: boolean }) {
  const [query, setQuery] = useState('')
  const [matches, setMatches] = useState<Attendee[]>([])
  const [selected, setSelected] = useState<Attendee | null>(null)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [camera, setCamera] = useState(false)
  const video = useRef<HTMLVideoElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const result = useRef<HTMLHeadingElement>(null)
  const cameraButton = useRef<HTMLButtonElement>(null)
  const scanner = useRef<{ stop: () => void } | null>(null)
  const generation = useRef(0)
  const pending = useRef(false)

  useEffect(() => () => { generation.current++; scanner.current?.stop() }, [])
  useEffect(() => { if (selected || matches.length) result.current?.focus() }, [selected, matches])

  function stopCamera() {
    generation.current++
    scanner.current?.stop()
    scanner.current = null
    setCamera(false)
  }

  function clearResult() {
    setSelected(null)
    setMatches([])
    setMessage('')
  }

  async function runLookup(lookup: { action: 'scan'; qr: string } | { action: 'search'; query: string }) {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    stopCamera()
    clearResult()
    try {
      const { attendees = [] } = await send(lookup, live)
      if (attendees.length === 1) setSelected(attendees[0])
      else if (attendees.length > 1) setMatches(attendees)
      else if (lookup.action === 'scan') {
        setMessage('QR sin coincidencia. Buscá por nombre, apellido o DNI.')
        search.current?.focus()
      } else setMessage('No encontramos coincidencias. Revisá el nombre o probá con el DNI.')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'No pudimos buscar. Volvé a intentar.')
    } finally { pending.current = false; setBusy(false) }
  }

  async function openCamera() {
    if (pending.current || camera || !video.current) return
    clearResult()
    setCamera(true)
    const attempt = ++generation.current
    try {
      const { BrowserQRCodeReader } = await import('@zxing/browser')
      if (generation.current !== attempt || !video.current) return
      const controls = await new BrowserQRCodeReader().decodeFromConstraints({ video: { facingMode: { ideal: 'environment' } }, audio: false }, video.current,
        (code, _error, activeScanner) => {
          if (code && generation.current === attempt) {
            activeScanner.stop()
            void runLookup({ action: 'scan', qr: code.getText() })
          }
        })
      if (generation.current === attempt) scanner.current = controls
      else controls.stop()
    } catch {
      if (generation.current === attempt) {
        stopCamera()
        setMessage('No pudimos abrir la cámara. Habilitá el permiso o probá con la búsqueda.')
        search.current?.focus()
      }
    }
  }

  function onSearch(event: FormEvent) {
    event.preventDefault()
    const value = query.trim()
    if (value.length < 2) return
    if (live && /^(?:VAS1\.|VASR1\.)/.test(value)) void runLookup({ action: 'scan', qr: value })
    else void runLookup({ action: 'search', query: value })
  }

  async function markPresent() {
    if (!selected || selected.present || selected.eligible === false || pending.current) return
    pending.current = true
    setBusy(true)
    setMessage('')
    try {
      const { attendee } = await send({ action: 'present', id: selected.id }, live)
      if (attendee) setSelected(attendee)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'No pudimos guardar. Volvé a intentar.')
    } finally { pending.current = false; setBusy(false) }
  }

  function nextPerson() {
    clearResult()
    setQuery('')
    requestAnimationFrame(() => cameraButton.current?.focus())
  }

  return <>
    {selected ? <section className={styles.card} aria-label="Persona localizada">
      <h2 ref={result} tabIndex={-1}>{selected.name}</h2>
      {selected.documentLastFour && <p>DNI terminado en {selected.documentLastFour}</p>}
      {selected.present ? <p className={styles.confirmed} role="status"><Check aria-hidden="true" /> {live ? 'Vino' : 'Vino · Prueba'}</p>
        : selected.eligible === false ? <p className={styles.notice} role="status">Acreditación pendiente. Derivá a recepción para verificar el pago o la autorización.</p>
        : <button className={styles.primary} type="button" onClick={markPresent} disabled={busy}><Check aria-hidden="true" /> {busy ? 'Guardando…' : 'Vino'}</button>}
      <button type="button" onClick={nextPerson} disabled={busy}>{selected.present ? 'Siguiente persona' : 'Volver a buscar'}</button>
    </section> : <section className={styles.card} aria-label="Identificar a la persona">
      <video ref={video} className={styles.camera} hidden={!camera} muted playsInline aria-label="Cámara del lector QR" />
      {camera ? <><p>Mostrá el QR frente a la cámara.</p><button type="button" onClick={stopCamera}>Cerrar cámara</button></>
        : <button ref={cameraButton} className={styles.primary} type="button" disabled={busy} onClick={openCamera}><Camera aria-hidden="true" /> Escanear QR</button>}
      <form className={styles.search} onSubmit={onSearch}>
        <label htmlFor="rehearsal-search">Nombre, apellido o DNI</label>
        <input ref={search} id="rehearsal-search" type="search" value={query} onChange={event => setQuery(event.target.value)}
          maxLength={120} autoComplete="off" enterKeyHint="search" />
        <button type="submit" disabled={busy || query.trim().length < 2}><Search aria-hidden="true" /> {busy ? 'Buscando…' : 'Buscar persona'}</button>
      </form>
    </section>}
    {message && <p className={styles.notice} role="status">{message}</p>}
    {!selected && matches.length > 0 && <section className={styles.card}>
      <h2 ref={result} tabIndex={-1}>Elegí a la persona</h2>
      {matches.length === 16 && <p>Para acotar los resultados, agregá el apellido o buscá por DNI.</p>}
      <ul className={styles.matches}>{matches.map(attendee => <li key={attendee.id}>
        <button type="button" onClick={() => setSelected(attendee)}>
          <strong>{attendee.name}</strong>
          {attendee.documentLastFour && <small>DNI terminado en {attendee.documentLastFour}</small>}
          {live && !attendee.present && attendee.eligible === false && <small>Acreditación pendiente</small>}
          {attendee.present && <small>{live ? 'Ya ingresó' : 'Ya marcado en la prueba'}</small>}
        </button>
      </li>)}</ul>
    </section>}
  </>
}
