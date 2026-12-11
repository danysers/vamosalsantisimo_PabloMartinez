import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID,randomBytes} from 'node:crypto'
import {register} from 'node:module'
import pg from 'pg'
register('./ts-server-loader.mjs',import.meta.url)
test('certificates queue confirmed/manual independently of payments and survive OneDrive failure, retries, regeneration and leases',{
 skip:!process.env.DATABASE_URL&&'Requires disposable migrated PostgreSQL',
},async t=>{
 const [{getDb},{enrollWorkshop},{queueCertificates,processCertificate,certificateList,certificatePdf},{CertificateStorageError}]=await Promise.all([import('../lib/db.ts'),import('../lib/workshop-enrollment.ts'),import('../lib/certificates.ts'),import('../lib/certificate-onedrive.ts')])
 const db=getDb(),pool=new pg.Pool({connectionString:process.env.DATABASE_URL}),slug='certificates-'+randomUUID()
 Object.assign(process.env,{WORKSHOP_EVENT_SLUG:slug,MP_ENVIRONMENT:'production',REGISTRATION_EMAIL_READY:'1',WORKSHOP_CHECKOUT_TOKEN_KEY:randomBytes(48).toString('base64url')})
 try {
  const event=(await pool.query("INSERT INTO events(slug,title,starts_at) VALUES($1,'Certificates test','2026-12-19T18:00:00Z') RETURNING id",[slug])).rows[0]
  const workshop=(await pool.query("INSERT INTO workshops(event_id,starts_at,registration_open,live_started_at) VALUES($1,'2026-12-19T18:00:00Z',true,now()-interval '1 day') RETURNING id",[event.id])).rows[0]
  await pool.query('INSERT INTO workshop_lots(workshop_id,number,amount_minor) VALUES($1,1,1000000)',[workshop.id])
  await pool.query("INSERT INTO workshop_payment_settings(workshop_id,transfer_alias,transfer_provider,proof_whatsapp_e164) VALUES($1,'cert.test','Banco','5493704258770')",[workshop.id])
  const owner=(await pool.query("INSERT INTO admin_users(email,role) VALUES($1,'configuration') RETURNING id",['cert-owner-'+randomUUID()+'@example.invalid'])).rows[0]
  let n=0
  async function enroll(confirmed=false) {
   n++;const result=await enrollWorkshop({firstName:'María',lastName:'Núñez',documentNumber:String(88770000+n),email:`certificate${n}@example.invalid`,phone:'370488'+String(1000+n),birthDate:'1990-01-01',ecclesialState:'laico',paymentDifficulty:false,paymentMethod:'bank_transfer',creationKey:randomUUID()})
   assert.equal(result.code,201,JSON.stringify(result.body));const row=(await pool.query('SELECT id FROM registrations WHERE reference=$1',[result.body.reference])).rows[0]
   if(confirmed)await pool.query("UPDATE registrations SET status='confirmed' WHERE id=$1",[row.id])
   return {...row,reference:result.body.reference}
  }
  const yes=await enroll(true),no=await enroll(),archived=await enroll(true)
  await pool.query('UPDATE registrations SET archived_at=now(),archived_by=$2 WHERE id=$1',[archived.id,owner.id])
  const snapshot=async()=>({r:(await pool.query('SELECT * FROM registrations WHERE workshop_id=$1 ORDER BY id',[workshop.id])).rows,
   p:(await pool.query('SELECT p.* FROM payment_attempts p JOIN registrations r ON r.id=p.registration_id WHERE r.workshop_id=$1 ORDER BY p.id',[workshop.id])).rows,
   qr:(await pool.query('SELECT c.* FROM accreditation_credentials c JOIN registrations r ON r.id=c.registration_id WHERE r.workshop_id=$1 ORDER BY c.id',[workshop.id])).rows,
   mail:(await pool.query('SELECT m.* FROM email_outbox m JOIN registrations r ON r.id=m.registration_id WHERE r.workshop_id=$1 ORDER BY m.id',[workshop.id])).rows})
  let baseline=await snapshot(),uploads=0,creates=0,failUpload=false
  const files=new Map()
  const deps={render:async name=>Buffer.from('%PDF-1.7 test '+name),storage:async()=>({folder:'onedrive:test:folder',upload:async({id,certificateId,bytes})=>{uploads++;const remoteId=id||'certFile'+certificateId;if(!files.has(remoteId))creates++;files.set(remoteId,bytes);if(failUpload)throw new CertificateStorageError('network');return {id:remoteId,url:'https://onedrive.live.com/?id='+remoteId}}})}
  const queue=input=>queueCertificates(db,slug,owner.id,input)
  await t.test('only current confirmed records are selected; repeat individual and batch do not duplicate',async()=>{
   const list=await certificateList(db,slug);assert.deepEqual(list.confirmed.map(x=>x.reference),[yes.reference])
   await assert.rejects(queue({action:'confirmed',reference:no.reference}),e=>e.code===409)
   await assert.rejects(queue({action:'confirmed',reference:archived.reference}),e=>e.code===409)
   assert.equal((await queue({action:'confirmed',reference:yes.reference})).queued,1)
   assert.equal((await queue({action:'batch'})).queued,0)
   assert.equal((await queue({action:'confirmed',reference:yes.reference})).queued,0)
   assert.equal(await processCertificate(db,slug,deps),true);assert.equal(await processCertificate(db,slug,deps),false)
   const available=await certificateList(db,slug),c=available.certificates[0];assert.equal(c.status,'ready');assert.equal(c.downloadable,true);assert.equal(available.confirmed[0].downloadable,true);assert.equal(available.confirmed[0].error_code,null)
   assert.ok((await certificatePdf(db,slug,c.id)).subarray(0,5).equals(Buffer.from('%PDF-')))
   assert.equal(await certificatePdf(db,'other-event',c.id),null)
  })
  const manualId=randomUUID()
  await t.test('manual certificates need no registration; retries use request ID, not recipient names',async()=>{
   assert.equal((await queue({action:'manual',id:manualId,name:'José Peña Álvarez'})).queued,1)
   assert.equal((await queue({action:'manual',id:manualId,name:'José Peña Álvarez'})).queued,0)
   await assert.rejects(queue({action:'manual',id:manualId,name:'Otra Persona'}),e=>e.code===409)
   assert.equal((await queue({action:'manual',id:randomUUID(),name:'José Peña Álvarez'})).queued,1)
   await Promise.all([processCertificate(db,slug,deps),processCertificate(db,slug,deps)])
   assert.equal(files.size,3);assert.equal(creates,3)
  })
  await t.test('OneDrive failure keeps PDF and stable UUID path; retry and regenerate update same OneDrive file',async()=>{
   const id=randomUUID();await queue({action:'manual',id,name:'María de los Ángeles Fernández González de la Santísima Trinidad'})
   failUpload=true;await processCertificate(db,slug,deps)
   let row=(await pool.query('SELECT * FROM workshop_certificates WHERE id=$1',[id])).rows[0];assert.equal(row.status,'failed');assert.ok(row.pdf_base64);assert.equal(row.storage_file_id,null);assert.equal(row.storage_folder_id,'onedrive:test:folder')
   const fileId='certFile'+id,beforeCreates=creates
   failUpload=false;await queue({action:'retry',id});await processCertificate(db,slug,deps)
   row=(await pool.query('SELECT * FROM workshop_certificates WHERE id=$1',[id])).rows[0];assert.equal(row.status,'ready');assert.equal(row.storage_file_id,fileId);assert.equal(creates,beforeCreates)
   await queue({action:'regenerate',id,name:'María de los Ángeles Núñez'});await processCertificate(db,slug,deps)
   row=(await pool.query('SELECT * FROM workshop_certificates WHERE id=$1',[id])).rows[0];assert.equal(row.revision,2);assert.equal(row.storage_file_id,fileId);assert.equal(creates,beforeCreates)
   assert.match((await certificatePdf(db,slug,id)).toString(),/Núñez/)
   await pool.query("UPDATE workshop_certificates SET status='working',lease_token=$2,lease_until=now()-interval '1 minute' WHERE id=$1",[id,randomUUID()])
   await processCertificate(db,slug,deps);assert.equal(creates,beforeCreates)
  })
  await t.test('registration status is rechecked before processing; queue never creates payment, QR or email changes',async()=>{
   assert.deepEqual(await snapshot(),baseline)
   await queue({action:'regenerate',id:(await certificateList(db,slug)).certificates.find(c=>c.reference===yes.reference).id})
   await pool.query("UPDATE registrations SET status='review' WHERE id=$1",[yes.id]);baseline=await snapshot()
   await processCertificate(db,slug,deps)
   const c=(await certificateList(db,slug)).certificates.find(c=>c.reference===yes.reference);assert.equal(c.status,'failed');assert.equal(c.error_code,'not_confirmed')
   assert.deepEqual(await snapshot(),baseline);assert.ok(uploads>=5)
  })
  await t.test('Microsoft refresh-token rotation is encrypted and committed; changed client credentials fail closed',async()=>{
   const {oneDriveAccessToken,openOneDriveToken}=await import('../lib/certificate-onedrive-auth.ts')
   const client=randomUUID();Object.assign(process.env,{CERTIFICATES_ONEDRIVE_CLIENT_ID:client,CERTIFICATES_ONEDRIVE_REFRESH_TOKEN:'initial-fixture-token',BETTER_AUTH_SECRET:randomBytes(48).toString('hex')})
   let calls=0
   const oauth=async(url,init)=>{calls++;assert.equal(url,'https://login.microsoftonline.com/consumers/oauth2/v2.0/token');assert.equal(init.body.get('refresh_token'),'initial-fixture-token');return new Response(JSON.stringify({access_token:'fixture-access',refresh_token:'rotated-fixture-refresh',expires_in:3600}),{headers:{'Content-Type':'application/json'}})}
   assert.equal(await oneDriveAccessToken(db,oauth),'fixture-access');assert.equal(await oneDriveAccessToken(db,async()=>{throw Error('cache should be used')}),'fixture-access');assert.equal(calls,1)
   const token=(await pool.query("SELECT client_id,refresh_ciphertext FROM certificate_storage_tokens WHERE provider='onedrive'")).rows[0];assert.equal(token.client_id,client);assert.ok(!token.refresh_ciphertext.includes('fixture'));assert.equal(openOneDriveToken(token.refresh_ciphertext,client),'rotated-fixture-refresh')
   process.env.CERTIFICATES_ONEDRIVE_CLIENT_ID=randomUUID();await assert.rejects(oneDriveAccessToken(db,oauth),e=>e.stage==='credentials');assert.equal(calls,1)
   delete process.env.CERTIFICATES_ONEDRIVE_CLIENT_ID;delete process.env.CERTIFICATES_ONEDRIVE_REFRESH_TOKEN
   await pool.query("DELETE FROM certificate_storage_tokens WHERE provider='onedrive' AND client_id=$1",[client])
  })
  await t.test('template changes require explicit regeneration; reset hides history without deleting PDF or remote IDs',async()=>{
   const id=randomUUID();await queue({action:'manual',id,name:'Ana Ruiz'})
   await pool.query("UPDATE workshop_certificates SET template_version='old-design' WHERE id=$1",[id]);await processCertificate(db,slug,deps)
   let c=(await certificateList(db,slug)).certificates.find(c=>c.id===id);assert.equal(c.error_code,'template_changed');assert.equal(c.downloadable,false)
   await queue({action:'regenerate',id});await processCertificate(db,slug,deps)
   const before=(await pool.query('SELECT pdf_base64,storage_file_id FROM workshop_certificates WHERE id=$1',[id])).rows[0],uploadsBefore=uploads,snapshotBefore=await snapshot()
   await pool.query('UPDATE workshop_certificates SET archived_at=now(),lease_token=NULL,lease_until=NULL WHERE event_id=$1',[event.id])
   assert.equal((await certificateList(db,slug)).certificates.length,0);assert.equal(await certificatePdf(db,slug,id),null)
   await assert.rejects(queue({action:'retry',id}),e=>e.code===404);await assert.rejects(queue({action:'regenerate',id}),e=>e.code===404)
   assert.equal(await processCertificate(db,slug,deps),false);assert.equal(uploads,uploadsBefore)
   assert.deepEqual((await pool.query('SELECT pdf_base64,storage_file_id FROM workshop_certificates WHERE id=$1',[id])).rows[0],before);assert.deepEqual(await snapshot(),snapshotBefore)
   const oldRegistered=(await pool.query('SELECT id FROM workshop_certificates WHERE registration_id=$1',[yes.id])).rows[0].id
   await pool.query("UPDATE registrations SET status='confirmed' WHERE id=$1",[yes.id])
   assert.equal((await queue({action:'confirmed',reference:yes.reference})).queued,1)
   const fresh=(await certificateList(db,slug)).certificates[0];assert.notEqual(fresh.id,oldRegistered);assert.equal(fresh.status,'queued')
   assert.equal((await pool.query('SELECT count(*)::int AS n FROM workshop_certificates WHERE registration_id=$1',[yes.id])).rows[0].n,2)
  })
 } finally {await pool.end();await db.$client.end()}
})
