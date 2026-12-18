const menu = document.querySelector('.menu-toggle');
const nav = document.querySelector('#navigation');
function closeMenu() {
  menu?.setAttribute('aria-expanded','false');
  menu?.setAttribute('aria-label','Abrir menú');
  nav?.classList.remove('open');
}
menu?.addEventListener('click', () => {
  const open = menu.getAttribute('aria-expanded') !== 'true';
  closeMenu();
  if(open) { menu.setAttribute('aria-expanded','true'); menu.setAttribute('aria-label','Cerrar menú'); nav.classList.add('open'); }
});
document.addEventListener('keydown', event => {
  if(event.key === 'Escape' && menu?.getAttribute('aria-expanded') === 'true') { closeMenu(); menu.focus(); }
});
function updatePaymentDescription() {
  const description=document.querySelector('#payment-method-description');
  if (!description) return;
  const method=document.querySelector('#registration [name="formaPago"]:checked')?.value;
  description.textContent=method==='mercado_pago' ? 'Aboná con tarjeta o con tu cuenta de Mercado Pago. Vas a ver el importe final, con gastos de servicio, antes de confirmar.'
    : method==='bank_transfer_alias' ? 'Transferí al alias indicado y después adjuntá el comprobante desde esta página. Sin gastos de servicio.'
    : method==='bank_transfer_qr' ? 'Escaneá el QR con tu billetera y después adjuntá el comprobante desde esta página. Sin gastos de servicio.'
    : method==='on_site' ? 'Pagá en efectivo al llegar al taller. Precio de ventanilla: $20.000 por persona. No aplica a promociones ni a precios por lote.'
    : 'Elegí una opción para ver cómo continuar.';
}

function showCashPaymentNotice() {
  let dialog=document.getElementById('cash-payment-notice');
  if (!dialog) {
    dialog=document.createElement('dialog');
    dialog.id='cash-payment-notice';
    dialog.className='cash-payment-notice';
    dialog.setAttribute('aria-labelledby','cash-payment-title');
    dialog.setAttribute('aria-describedby','cash-payment-terms');
    dialog.innerHTML='<form method="dialog"><span class="cash-payment-notice__icon" aria-hidden="true">$</span><p class="cash-payment-notice__eyebrow">Pago en efectivo</p><h2 id="cash-payment-title">Precio de ventanilla</h2><p class="cash-payment-notice__price">$20.000 <span>por persona</span></p><p id="cash-payment-terms">El pago en efectivo se realiza al llegar al taller y no aplica a promociones ni a precios por lote.</p><button class="button gold" autofocus>Entendido</button></form>';
    document.body.append(dialog);
    dialog.addEventListener('click',event => { if(event.target===dialog) { const bounds=dialog.getBoundingClientRect(); if(event.clientX<bounds.left || event.clientX>bounds.right || event.clientY<bounds.top || event.clientY>bounds.bottom) dialog.close(); } });
  }
  if (!dialog.open) dialog.showModal();
}

document.addEventListener('change',event => {
  if (['formaPago','new-payment-method'].includes(event.target.name) && event.target.value==='on_site' && event.target.checked) showCashPaymentNotice();
});
document.addEventListener('change', event => {
  if(event.target.name === 'formaPago') { updatePaymentDescription(); return; }
  if(event.target.name === 'tieneInconveniente') updatePaymentDifficulty();
});
function promotionSelected(form=document.getElementById('registration')) {
  return !!form?.querySelector('#promotion-choice:not([disabled]) [value="2x1"]:checked');
}
function updatePromotionForm(form, config) {
  if (!form) return;
  const choice=form.querySelector('#promotion-choice');
  if (!choice) return;
  if(config) {
    choice.hidden=choice.disabled=!config.promotionAvailable;
    form.dataset.cashAvailable=String(!!config.methods.on_site);
    form.querySelector('#promotion-label').textContent='Promo 2×1 · dos personas por '+(config.baseAmountMinor/100).toLocaleString('es-AR',{style:'currency',currency:'ARS',maximumFractionDigits:0});
  }
  const group=promotionSelected(form);
  form.querySelector('#primary-person-title').hidden=!group;
  const second=form.querySelector('#second-person');
  second.hidden=second.disabled=!group;
  const difficulty=form.querySelector('#payment-difficulty-field');
  difficulty.hidden=difficulty.disabled=group;
  if (group) form.querySelector('[name="tieneInconveniente"][value="no"]').checked=true;
  const cash=form.querySelector('[name="formaPago"][value="on_site"]');
  cash.closest('label').hidden=group;
  cash.disabled=group||form.dataset.cashAvailable==='false';
  if(cash.disabled) cash.checked=false;
  updateCountryFields('second-');
  updatePaymentDifficulty();
}
document.addEventListener('workshop:configuration',event=>updatePromotionForm(document.getElementById('registration'),event.detail));
document.addEventListener('change',event=>{if(event.target.name==='tipoInscripcion')updatePromotionForm(event.target.form);});
function updatePaymentDifficulty() {
  const details = document.querySelector('#payment-details-field');
  const textarea = document.querySelector('#inconveniente');
  if (!details || !textarea) return;
  const choice = document.querySelector('#registration [name="tieneInconveniente"]:checked')?.value;
  const showDetails = choice === 'si';
  details.hidden = !showDetails;
  textarea.required = showDetails;
  textarea.disabled = !showDetails;
  textarea.setCustomValidity('');
  if(!showDetails) textarea.value = '';
  const methodField = document.querySelector('#payment-method-field');
  methodField.hidden = choice !== 'no';
  for (const radio of methodField.querySelectorAll('input[name="formaPago"]')) {
    radio.required = choice === 'no';
    if (showDetails) radio.checked = false;
  }
  updatePaymentDescription();
}
function todayIso() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}
function prepareRegistrationForm() {
  for (const birthDate of document.querySelectorAll('#registration input[type=date]')) birthDate.max = todayIso();
  updateCountryFields();
  updateCountryFields('second-');
  updatePaymentDifficulty();
  document.dispatchEvent(new Event('workshop:form-ready'));
}
function updateCountryFields(prefix='') {
  const country=document.querySelector('#registration [name="'+prefix+'pais"]'); if(!country) return;
  const foreign=country.value==='otro';
  for(const [id,visible] of [['argentina-province',!foreign],['foreign-location',foreign]]) {
    const block=document.getElementById(prefix+id);block.hidden=!visible;
    for(const input of block.querySelectorAll('input,select')) { input.disabled=!visible;input.required=visible; }
  }
}
document.addEventListener('change',event=>{if(event.target.name==='pais')updateCountryFields();else if(event.target.name==='second-pais')updateCountryFields('second-');});
prepareRegistrationForm();
document.addEventListener('input', event => {
  const form = event.target.closest?.('#registration');
  if (form) {
    delete form.dataset.creationKey;
    if ('setCustomValidity' in event.target) event.target.setCustomValidity('');
  }
});
document.addEventListener('change', event => {
  if (event.target.closest?.('#registration')) delete event.target.closest('#registration').dataset.creationKey;
});
function validatePerson(form,prefix='') {
  const field=name=>form.elements.namedItem(prefix+name);
  const namePattern = /^[\p{L}\p{M}]+(?:[ '-][\p{L}\p{M}]+)*$/u;
  for (const name of ['nombre', 'apellido']) {
    const input = field(name);
    input.setCustomValidity(input.value && (!namePattern.test(input.value) || input.value.length < 2)
      ? 'Ingresá al menos dos letras, sin números ni símbolos.' : '');
  }
  const documentNumber = field('documento');
  const normalizedDocument = documentNumber.value.toUpperCase().replace(/[.\s]/g, '');
  documentNumber.setCustomValidity(documentNumber.value && !/^[A-Z0-9-]{5,20}$/.test(normalizedDocument)
    ? 'Ingresá un D.N.I válido.' : '');
  const birthDate = field('fechaNacimiento');
  birthDate.max = todayIso();
  birthDate.setCustomValidity(birthDate.value && (birthDate.value < '1900-01-01' || birthDate.value > birthDate.max)
    ? 'Ingresá una fecha de nacimiento válida, que no sea futura.' : '');
  const phone = field('telefono');
  const value = phone.value;
  const digits = value.replace(/\D/g, '');
  phone.setCustomValidity(value && (!/^\+?[\d\s()-]+$/.test(value) || digits.length < 7 || digits.length > 15 || /^(\d)\1+$/.test(digits))
    ? 'Ingresá un teléfono válido con código de área.' : '');
}
function validateRegistration(form) {
  for (const input of form.querySelectorAll('input:not([type="radio"]), textarea')) input.value=input.value.trim();
  validatePerson(form);
  if(promotionSelected(form)) {
    validatePerson(form,'second-');
    const first=form.elements.namedItem('documento'), second=form.elements.namedItem('second-documento');
    const normalize=value=>value.toUpperCase().replace(/[.\s]/g,'');
    if(first.value&&normalize(first.value)===normalize(second.value)) second.setCustomValidity('Ingresá el DNI de otra persona.');
  }
  const reason = form.elements.namedItem('inconveniente');
  reason.setCustomValidity(form.elements.namedItem('tieneInconveniente').value === 'si' && !reason.value
    ? 'Contanos el motivo por el que necesitás ayuda para pagar.' : '');
  return form.reportValidity();
}
function confirmRegistrationCondition(form) {
  const method=form.querySelector('[name="formaPago"]:checked')?.value;
  if (method!=='bank_transfer_alias' && method!=='bank_transfer_qr') return Promise.resolve(true);
  let dialog=document.getElementById('registration-condition-notice');
  if (!dialog) {
    dialog=document.createElement('dialog');
    dialog.id='registration-condition-notice';
    dialog.className='cash-payment-notice registration-condition-notice';
    dialog.setAttribute('aria-labelledby','registration-condition-title');
    dialog.setAttribute('aria-describedby','registration-condition-description');
    dialog.innerHTML='<span class="cash-payment-notice__icon" aria-hidden="true">✓</span>'
      +'<p class="cash-payment-notice__eyebrow">Antes de guardar</p><h2 id="registration-condition-title">Confirmá tu inscripción</h2>'
      +'<p id="registration-condition-description"></p>'
      +'<label class="registration-condition-consent"><input id="registration-condition-agree" type="checkbox"><span>Estoy de acuerdo con esta condición.</span></label>'
      +'<div class="registration-condition-actions"><button type="button" class="registration-condition-back">No estoy de acuerdo</button>'
      +'<button type="button" class="button gold registration-condition-accept" disabled>Acepto y guardo mi inscripción</button></div>';
    document.body.append(dialog);
    const checkbox=dialog.querySelector('#registration-condition-agree');
    const accept=dialog.querySelector('.registration-condition-accept');
    checkbox.addEventListener('change',()=>{ accept.disabled=!checkbox.checked; });
    dialog.querySelector('.registration-condition-back').addEventListener('click',()=>dialog.close('cancel'));
    accept.addEventListener('click',()=>{ if(checkbox.checked) dialog.close('accept'); });
  }
  const descriptions={
    bank_transfer_alias:'Tu inscripción se guardará. La confirmación de tu lugar estará sujeta al pago del importe indicado por transferencia y al envío del comprobante para verificarlo.',
    bank_transfer_qr:'Tu inscripción se guardará. La confirmación de tu lugar estará sujeta al pago del importe indicado con QR y al envío del comprobante para verificarlo.',
  };
  dialog.querySelector('#registration-condition-description').textContent=descriptions[method]||'';
  const checkbox=dialog.querySelector('#registration-condition-agree');
  checkbox.checked=false;
  dialog.querySelector('.registration-condition-accept').disabled=true;
  dialog.returnValue='';
  return new Promise(resolve=>{
    dialog.addEventListener('close',()=>resolve(dialog.returnValue==='accept'),{once:true});
    dialog.showModal();
    checkbox.focus();
  });
}
function showRegistrationResult(form, receipt) {
  const result = document.getElementById('registration-result');
  result.querySelector('.result-intro').textContent=receipt.paymentStatus==='approved' ? 'Tu inscripción está confirmada. Conservá tu referencia para cualquier consulta.'
    : receipt.payment==='mercado_pago' ? (receipt.onlineCheckoutReady ? 'Ya registramos tus datos. Continuá con el pago online para confirmar tu lugar.' : 'Ya registramos tus datos. El cobro online todavía no está conectado.')
    : receipt.payment==='bank_transfer' ? 'Ya registramos tus datos. A continuación podés pagar y adjuntar el comprobante.'
    : receipt.payment==='on_site' ? 'Tu inscripción quedó registrada para pagar en efectivo en el taller, a precio de ventanilla y sin promociones ni precios por lote.'
    : 'Recibimos tu solicitud. La organización se comunicará con vos para acompañarte.';
  result.querySelector('#registration-reference').textContent = `Referencia: ${receipt.reference}. Guardala para cualquier consulta.`;
  const next = result.querySelector('#payment-next');
  const title = result.querySelector('#payment-next-title');
  const description = result.querySelector('#payment-next-description');
  const proof = result.querySelector('#payment-proof-link');
  next.hidden = false;
  proof.hidden = true;
  if (receipt.status === 'cancelled' || ['refunded', 'charged_back', 'review'].includes(receipt.paymentStatus)) {
    title.textContent = 'Inscripción para revisar';
    description.textContent = 'No hagas otro pago desde esta pantalla. Contactá a la organización con tu referencia.';
  } else if (receipt.paymentStatus === 'approved') {
    title.textContent = 'Pago confirmado';
    description.textContent = 'Tu pago ya figura confirmado. La acreditación con QR se enviará por separado cuando esté emitida.';
  } else if (receipt.paymentStatus === 'declined') {
    title.textContent = 'Solicitud revisada';
    description.textContent = 'No se aprobó la excepción de pago. Contactá a la organización para acordar cómo abonar.';
  } else if (receipt.payment === 'mercado_pago') {
    title.textContent = 'Pago pendiente';
    description.textContent = receipt.onlineCheckoutReady ? 'Tu inscripción está registrada. Continuá con Mercado Pago para abonar el importe final.' : 'Tu inscripción está registrada. Elegí otro medio de pago para completarla.';
  } else if (receipt.payment === 'bank_transfer') {
    title.textContent = 'Transferencia pendiente';
    description.textContent = 'Preparando las instrucciones de pago…';
  } else if (receipt.payment === 'on_site') {
    title.textContent = 'Pago en el lugar pendiente';
    description.textContent = receipt.amountMinor == null ? 'Precio de ventanilla a definir. No aplican los precios de lotes ni promociones; pagarás en efectivo al llegar.' : `El precio de ventanilla es $${(receipt.amountMinor / 100).toLocaleString('es-AR')}. El pago en efectivo se registrará en el taller.`;
  } else {
    title.textContent = 'Solicitud recibida';
    description.textContent = 'Revisaremos tu situación. Por ahora no tenés que pagar; te avisaremos cuando se resuelva.';
    if (receipt.assistanceWhatsappUrl) {
      proof.href = receipt.assistanceWhatsappUrl;
      proof.textContent = 'Avisar también por WhatsApp';
      proof.hidden = false;
    }
  }
  document.getElementById('registration-grid').hidden = true;
  result.hidden = false;
  document.body.classList.add('registration-preview-mode');
  window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  result.focus({ preventScroll: true });
}
function personFromForm(data,prefix='') {
  const value=name=>data.get(prefix+name);
  const foreign=value('pais')==='otro';
  return {
    firstName:value('nombre'),lastName:value('apellido'),documentNumber:value('documento'),birthDate:value('fechaNacimiento'),
    nickname:value('apodo')||'', country:foreign?value('otroPais'):'Argentina',
    province:foreign?value('provinciaExtranjera'):value('provincia'),locality:foreign?value('localidad'):'',
    phone:value('telefono'),email:value('correo'),prayerGroup:value('grupo'),movement:value('mov'),
    ecclesialState:value('estado'),occupation:value('ocupacion'),
  };
}
let registrationSubmitting=false;
document.addEventListener('submit', async event => {
  if (event.target.id !== 'registration') return;
  event.preventDefault();
  const form = event.target;
  if (registrationSubmitting) return;
  if (!validateRegistration(form)) return;
  registrationSubmitting=true;
  const agreed=await confirmRegistrationCondition(form);
  if (!agreed || !form.isConnected) { registrationSubmitting=false; return; }
  const data = new FormData(form);
  const error = document.getElementById('registration-error');
  const button = form.querySelector('button[type="submit"]');
  error.hidden = true;
  button.disabled = true;
  const creationKey = form.dataset.creationKey || crypto.randomUUID();
  form.dataset.creationKey = creationKey;
  const resumeReceipts=[];
  try {
    for(let i=sessionStorage.length-1;i>=0&&resumeReceipts.length<8;i--) {
      const key=sessionStorage.key(i); if(!key?.startsWith('vas-workshop-payment:')) continue;
      const saved=JSON.parse(sessionStorage.getItem(key));
      if(/^[A-Za-z0-9_-]{10,80}$/.test(saved?.reference) && /^[A-Za-z0-9_-]{43}$/.test(saved?.accessToken)) resumeReceipts.push({reference:saved.reference,accessToken:saved.accessToken});
    }
  } catch { /* A registration can still be submitted without saved receipts. */ }
  try {
    const response = await (window.VASErrors?.fetch||fetch)('/api/taller/inscripciones', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': creationKey },
      body: JSON.stringify(promotionSelected(form) ? {
        promotionCode:'2X1', people:[personFromForm(data),personFromForm(data,'second-')],
        paymentMethod:String(data.get('formaPago')).startsWith('bank_transfer_')?'bank_transfer':data.get('formaPago'),
      } : {
        ...personFromForm(data), resumeReceipts,
        paymentDifficulty: data.get('tieneInconveniente') === 'si',
        paymentDifficultyNotes: data.get('tieneInconveniente') === 'si' ? data.get('inconveniente') : '',
        ...(data.get('tieneInconveniente') === 'no' ? { paymentMethod: String(data.get('formaPago')).startsWith('bank_transfer_') ? 'bank_transfer' : data.get('formaPago') } : {}),
      }),
    });
    const receipt = await response.json();
    if (!response.ok) throw new Error(receipt.error || 'No pudimos registrar tu inscripción. Intentá nuevamente.');
    showRegistrationResult(form, receipt);
    document.dispatchEvent(new CustomEvent('workshop:registered',{detail:{...receipt,transferMode:data.get('formaPago') === 'bank_transfer_qr' ? 'qr' : 'alias'}}));
  } catch (cause) {
    error.textContent = cause instanceof Error ? cause.message : 'No pudimos registrar tu inscripción. Intentá nuevamente.';
    error.hidden = false;
  } finally { button.disabled = false; registrationSubmitting=false; }
});
// Cada URL conserva su HTML completo. La navegación interna reutiliza los recursos.
const routes = new Set(['/formacion', ...['inscripcion','comprobante','contacto','recursos','preguntas-frecuentes'].map(r => '/formacion/'+r)]);
function updateDirections() {
  const link = document.getElementById('workshop-directions');
  if (!link) return;
  const apple = /iPhone|iPad|iPod|Macintosh|Mac OS X/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const destination = 'Parroquia San Luis Rey de Francia, Paraguay 260, Formosa, Argentina';
  const url = new URL(apple ? 'https://maps.apple.com/' : 'https://www.google.com/maps/dir/');
  url.search = new URLSearchParams(apple ? { daddr: destination, dirflg: 'd' } : { api: '1', destination, dir_action: 'navigate' }).toString();
  link.href = url.toString();
  link.setAttribute('aria-label', `Cómo llegar a la Parroquia San Luis de Francia en ${apple ? 'Mapas de Apple' : 'Google Maps'}`);
}
updateDirections();
const cache = new Map();
function loadPage(url) {
  const key = url.pathname;
  if(!cache.has(key)) {
    const request = fetch(url.href, {credentials:'same-origin'}).then(async response => {
      if(!response.ok || !response.headers.get('content-type')?.includes('text/html')) throw new Error('Página no disponible');
      const doc = new DOMParser().parseFromString(await response.text(),'text/html');
      if(!doc.querySelector('main#main') || !doc.querySelector('.page > footer')) throw new Error('Página incompatible');
      return doc;
    }).catch(error => { cache.delete(key); throw error; });
    cache.set(key,request);
  }
  return cache.get(key);
}
const portrait = new Image();
portrait.src = '/2026/optimized/pablo-taller-20261106.webp';
const assetsReady = Promise.allSettled([document.fonts.ready,portrait.decode()]);
let generation = 0;
let transition;
history.scrollRestoration = 'manual';
history.replaceState({...history.state,formation:true,y:scrollY},'');
let scrollFrame;
addEventListener('scroll',() => {
  if(scrollFrame) return;
  scrollFrame = requestAnimationFrame(() => {
    history.replaceState({...history.state,y:scrollY},'');
    scrollFrame = 0;
  });
},{passive:true});
async function navigate(url,{pop=false,y=0}={}) {
  const current = ++generation;
  if(!pop) history.replaceState({...history.state,y:scrollY},'');
  try {
    const [doc] = await Promise.all([loadPage(url),assetsReady]);
    if(current !== generation) return;
    if(transition) { transition.skipTransition(); await transition.finished.catch(()=>{}); }
    if(current !== generation) return;
    // Al volver desde una sección inferior, fundir la vista completa evita que
    // el cambio de posición del scroll exponga de golpe el encabezado.
    document.documentElement.classList.toggle('transition-scrolled',scrollY > 1 || y > 1);
    const update = () => {
      if(current !== generation) return;
      closeMenu();
      document.querySelector('main').replaceWith(doc.querySelector('main').cloneNode(true));
      document.querySelector('footer').replaceWith(doc.querySelector('footer').cloneNode(true));
      prepareRegistrationForm();
      updateDirections();
      document.body.className = doc.body.className;
      document.title = doc.title;
      nav.querySelectorAll('a').forEach(link => {
        if(new URL(link.href).pathname === url.pathname) link.setAttribute('aria-current','page');
        else link.removeAttribute('aria-current');
      });
      if(scrollFrame) { cancelAnimationFrame(scrollFrame); scrollFrame = 0; }
      if(!pop) history.pushState({formation:true,y:0},'',url.href);
      window.scrollTo({top:y,left:0,behavior:'instant'});
      const heading = document.querySelector('h1');
      heading.setAttribute('tabindex','-1');
      heading.focus({preventScroll:true});
    };
    if(document.startViewTransition && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const active = document.startViewTransition(update);
      transition = active;
      await active.finished.catch(()=>{});
      if(transition === active) { transition = null; document.documentElement.classList.remove('transition-scrolled'); }
    } else { update(); document.documentElement.classList.remove('transition-scrolled'); }
  } catch {
    if(current === generation) location.assign(url.href);
  }
}
document.addEventListener('click',event => {
  const link = event.target.closest('a');
  if(!link || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || link.hasAttribute('download') || (link.target && link.target !== '_self')) return;
  const url = new URL(link.href);
  if(url.origin !== location.origin || !routes.has(url.pathname) || url.hash || url.search) return;
  event.preventDefault();
  if(url.pathname === location.pathname) { closeMenu(); return; }
  navigate(url);
});
addEventListener('popstate',event => {
  if(routes.has(location.pathname)) navigate(new URL(location.href),{pop:true,y:event.state?.y||0});
  else location.reload();
});
const prefetch = event => {
  const link = event.target.closest('a');
  if(!link || navigator.connection?.saveData) return;
  const url = new URL(link.href);
  if(url.origin === location.origin && routes.has(url.pathname)) loadPage(url).catch(()=>{});
};
document.addEventListener('pointerover',prefetch,{passive:true});
document.addEventListener('focusin',prefetch);
