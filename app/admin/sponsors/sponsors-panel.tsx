'use client'

import { useRouter } from 'next/navigation'
import Image from 'next/image'
import { useEffect, useRef, useState } from 'react'

export type SponsorRecord = {
  id: string
  brandName: string
  ownerName: string
  websiteUrl: string | null
  logoDriveFileId: string
  logoUrl: string | null
  phone: string | null
  email: string | null
  announcement: string | null
  updatedAt: string
}

type OriginalSponsor = { key: string; name: string; image: string; href: string | null }

function SponsorForm({ sponsor, original, onCancel, onSaved }: {
  sponsor?: SponsorRecord
  original?: OriginalSponsor
  onCancel?: () => void
  onSaved: (notice: string) => void
}) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const [selected, setSelected] = useState('')
  const formHeading = useRef<HTMLHeadingElement>(null)
  const logoUrl = sponsor?.logoUrl ?? original?.image

  useEffect(() => {
    if (sponsor || original) formHeading.current?.focus()
  }, [sponsor, original])

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const form = event.currentTarget
    if (!form.checkValidity()) {
      const first = form.querySelector<HTMLInputElement>('input:invalid, textarea:invalid')
      const messages: Record<string, string> = {
        brandName: 'Completá el nombre de marca.', ownerName: 'Completá el nombre del dueño o titular.',
        websiteUrl: 'Ingresá una red social o página con URL HTTPS completa (por ejemplo, https://instagram.com/marca).',
        email: 'Revisá el formato del correo.', logo: 'Elegí el logo del sponsor.',
      }
      setError(messages[first?.name || ''] || 'Revisá los campos obligatorios.')
      form.reportValidity()
      return
    }
    setBusy(true)
    setError('')
    setStatus('')
    try {
      const response = await fetch(sponsor ? `/api/admin/taller/sponsors/${encodeURIComponent(sponsor.id)}` : '/api/admin/taller/sponsors', {
        method: sponsor ? 'PATCH' : 'POST', body: new FormData(form),
      })
      const result = await response.json().catch(() => ({})) as { error?: string; logoUpdated?: boolean }
      if (!response.ok) throw new Error(result.error || 'No se pudo guardar el sponsor.')
      if (!sponsor) { form.reset(); setSelected('') }
      const notice = sponsor
        ? result.logoUpdated ? 'Datos y logo guardados. El flyer se actualizará cuando el generador procese el cambio.' : 'Datos guardados.'
        : 'Sponsor guardado. El logo está publicado en la web y archivado en Drive.'
      if (!sponsor && !original) setStatus(notice)
      onSaved(notice)
      router.refresh()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo guardar el sponsor.')
    } finally {
      setBusy(false)
    }
  }

  return <form className="admin-card admin-sponsor-form" onSubmit={submit} noValidate>
    <div className="admin-card-heading"><div><h2 ref={formHeading} tabIndex={-1}>{sponsor ? `Editar ${sponsor.brandName}` : original ? `Completar ficha de ${original.name}` : 'Agregar sponsor'}</h2></div></div>
    {original && <input type="hidden" name="legacyKey" value={original.key} />}
    <div className="admin-form-grid">
      <label>Nombre de marca *<input name="brandName" required maxLength={90} defaultValue={sponsor?.brandName ?? original?.name} autoComplete="organization" /></label>
      <label>Nombre del dueño / titular *<input name="ownerName" required maxLength={120} defaultValue={sponsor?.ownerName} autoComplete="name" /></label>
      <label>Red social o página<input name="websiteUrl" type="url" maxLength={2048} pattern="https://.*" defaultValue={sponsor?.websiteUrl ?? original?.href ?? ''} placeholder="https://instagram.com/tu-marca" inputMode="url" autoCapitalize="none" autoComplete="url" spellCheck={false} /></label>
      <label>Teléfono<input name="phone" type="tel" maxLength={50} defaultValue={sponsor?.phone || ''} autoComplete="tel" inputMode="tel" /></label>
      <label>Correo<input name="email" type="email" maxLength={254} defaultValue={sponsor?.email || ''} autoComplete="email" inputMode="email" autoCapitalize="none" spellCheck={false} /></label>
    </div>
    <label className="admin-sponsor-message">Qué se quiere decir ese día<textarea name="announcement" rows={4} maxLength={2000} defaultValue={sponsor?.announcement || ''} placeholder="Texto, presentación o agradecimiento para el momento del evento" /></label>
    {logoUrl && <div className="admin-sponsor-brand"><Image unoptimized className="admin-sponsor-thumbnail" src={logoUrl} alt="" width={64} height={52} /><span>Logo actual en la web</span></div>}
    <label className="admin-sponsor-logo">Logo del sponsor {sponsor || original ? '(opcional para reemplazarlo)' : '*'}
      <input name="logo" type="file" accept="image/png,image/jpeg,image/webp,.jpg,.jpeg,.png,.webp" required={!sponsor && !original}
        aria-describedby="sponsor-logo-help" disabled={busy} onChange={event => {
          const file = event.target.files?.[0]
          setSelected(''); setError('')
          if (!file) return
          if (file.size > 12 * 1024 * 1024) { setError('La imagen supera 12 MiB. Elegí una versión más pequeña.'); event.target.value = ''; return }
          setSelected(`${file.name} · ${(file.size / 1024 / 1024).toFixed(1)} MiB`)
        }} />
      <small id="sponsor-logo-help">Elegí desde Fotos o Archivos, también imágenes guardadas de WhatsApp. JPG, PNG o WebP estático; hasta 12 MiB y 40 megapíxeles. Se limpia y optimiza automáticamente. Para HEIC, exportá como JPG. {sponsor && <a href={`https://drive.google.com/file/d/${encodeURIComponent(sponsor.logoDriveFileId)}/view`} target="_blank" rel="noopener noreferrer">Ver logo actual en Drive</a>}</small>
      {selected && <span className="admin-sponsor-selected" role="status">Archivo seleccionado: {selected}</span>}
    </label>
    {error && <p className="admin-sponsor-feedback is-error" role="alert">{error}</p>}
    {status && <p className="admin-sponsor-feedback" role="status">{status}</p>}
    <div className="admin-sponsor-actions"><button className="button button-gold" type="submit" disabled={busy}>{busy ? 'Limpiando y guardando…' : sponsor ? 'Guardar cambios' : 'Guardar sponsor'}</button>
      {onCancel && <button className="button button-outline" type="button" disabled={busy} onClick={onCancel}>Cancelar</button>}</div>
    <p className="admin-sponsor-private-note">La red social o página se publica como enlace del logo. El titular, teléfono, correo y texto se guardan en la base privada del panel. Solo la imagen limpia se guarda en Drive; se eliminan metadatos y ubicación GPS.</p>
  </form>
}

export default function SponsorsPanel({ sponsors, missing }: { sponsors: SponsorRecord[]; missing: OriginalSponsor[] }) {
  const [selectedSponsor, setSelectedSponsor] = useState<{ id: string; kind: 'registered' | 'original' }>()
  const [notice, setNotice] = useState('')
  const editing = selectedSponsor?.kind === 'registered' ? sponsors.find(item => item.id === selectedSponsor.id) : undefined
  const original = selectedSponsor?.kind === 'original' ? missing.find(item => item.key === selectedSponsor.id) : undefined
  const clearSelection = () => setSelectedSponsor(undefined)
  return <div className="admin-sponsor-layout">
    {notice && !selectedSponsor && <p className="admin-sponsor-feedback" role="status">{notice}</p>}
    <SponsorForm key={editing?.id ?? original?.key ?? 'new'} sponsor={editing} original={original}
      onCancel={editing || original ? clearSelection : undefined} onSaved={message => {
        if (editing || original) { setNotice(message); clearSelection() }
        else setNotice('')
      }} />
    <section className="admin-card admin-sponsor-records">
      <div className="admin-card-heading"><h2>Sponsors en la web</h2><span>{sponsors.length} con ficha · {missing.length} sin ficha</span></div>
      {sponsors.length || missing.length ? <div className="admin-table-wrap" role="region" aria-label="Sponsors en la web" tabIndex={0}><table className="admin-table">
        <thead><tr><th scope="col">Marca / titular</th><th scope="col">Red social o página</th><th scope="col">Contacto</th><th scope="col">Para decir ese día</th><th scope="col">Acción</th></tr></thead>
        <tbody>{sponsors.map(item => <tr key={item.id}>
          <th scope="row"><div className="admin-sponsor-brand">{item.logoUrl && <Image unoptimized className="admin-sponsor-thumbnail" src={item.logoUrl} alt="" width={64} height={52} loading="lazy" />}<span>{item.brandName}<small>{item.ownerName}</small></span></div></th>
          <td data-label="Red social o página">{item.websiteUrl ? <a href={item.websiteUrl} target="_blank" rel="noopener noreferrer">Visitar página</a> : <span className="admin-sponsor-pending">Enlace pendiente</span>}</td>
          <td data-label="Contacto">{item.phone || item.email ? <>{item.phone || '—'}{item.email && <small>{item.email}</small>}</> : '—'}</td>
          <td data-label="Para decir ese día" className="admin-sponsor-announcement">{item.announcement || '—'}</td>
          <td data-label="Acción"><button className="button button-outline" type="button" aria-label={`Editar ${item.brandName}`} onClick={() => setSelectedSponsor({ id: item.id, kind: 'registered' })}>Editar</button></td>
        </tr>)}{missing.map(item => <tr key={item.key}>
          <th scope="row"><div className="admin-sponsor-brand"><Image unoptimized className="admin-sponsor-thumbnail" src={item.image} alt="" width={64} height={52} loading="lazy" /><span>{item.name}<small className="admin-sponsor-pending">Sin ficha en el panel</small></span></div></th>
          <td data-label="Red social o página">{item.href ? <a href={item.href} target="_blank" rel="noopener noreferrer">Visitar página</a> : <span className="admin-sponsor-pending">Enlace pendiente</span>}</td>
          <td data-label="Contacto">—</td>
          <td data-label="Para decir ese día">—</td>
          <td data-label="Acción"><button className="button button-outline" type="button" aria-label={`Completar ficha de ${item.name}`} onClick={() => setSelectedSponsor({ id: item.key, kind: 'original' })}>Completar ficha</button></td>
        </tr>)}</tbody>
      </table></div> : <p className="admin-empty">Todavía no hay sponsors. Cargá el primero con el formulario.</p>}
    </section>
  </div>
}
