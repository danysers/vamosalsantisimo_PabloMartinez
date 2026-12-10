import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID,randomBytes} from 'node:crypto'
import {register} from 'node:module'
import pg from 'pg'
register('./ts-server-loader.mjs',import.meta.url)
test('certificates queue confirmed/manual independently of payments and survive Drive failure, retries, regeneration and leases',{
 skip:!process.env.DATABASE_URL&&'Requires disposable migrated PostgreSQL',
},async t=>{
 const [{getDb},{enrollWorkshop},{queueCertificates,processCertificate,certificateList,certificatePdf},{CertificateDriveError}]=await Promise.all([import('../lib/db.ts'),import('../lib/workshop-enrollment.ts'),import('../lib/certificates.ts'),import('../lib/certificate-drive.ts')])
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
  let baseline=await snapshot(),uploads=0,allocations=0,failUpload=false
  const files=new Map()
  const deps={render:async name=>Buffer.from('%PDF-1.7 test '+name),drive:async()=>({folder:'cert-test-folder',allocateId:async()=>{allocations++;return 'certFile'+randomUUID().replaceAll('-','')},upload:async({id,bytes})=>{uploads++;files.set(id,bytes);if(failUpload)throw new CertificateDriveError('network');return {id,url:'https://drive.google.com/file/d/'+id+'/view'}}})}
  const queue=input=>queueCertificates(db,slug,owner.id,input)
  await t.test('only current confirmed records are selected; repeat individual and batch do not duplicate',async()=>{
   const list=await certificateList(db,slug);assert.deepEqual(list.confirmed.map(x=>x.reference),[yes.reference])
   await assert.rejects(queue({action:'confirmed',reference:no.reference}),e=>e.code===409)
   await assert.rejects(queue({action:'confirmed',reference:archived.reference}),e=>e.code===409)
   assert.equal((await queue({action:'confirmed',reference:yes.reference})).queued,1)
   assert.equal((await queue({action:'batch'})).queued,0)
   assert.equal((await queue({action:'confirmed',reference:yes.reference})).queued,0)
   assert.equal(await processCertificate(db,slug,deps),true);assert.equal(await processCertificate(db,slug,deps),false)
   const c=(await certificateList(db,slug)).certificates[0];assert.equal(c.status,'ready');assert.equal(c.downloadable,true)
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
   assert.equal(files.size,3);assert.equal(allocations,3)
  })
  await t.test('Drive failure keeps PDF and reserved file ID; retry and regenerate update same Drive file',async()=>{
   const id=randomUUID();await queue({action:'manual',id,name:'María de los Ángeles Fernández González de la Santísima Trinidad'})
   failUpload=true;await processCertificate(db,slug,deps)
   let row=(await pool.query('SELECT * FROM workshop_certificates WHERE id=$1',[id])).rows[0];assert.equal(row.status,'failed');assert.ok(row.pdf_base64);assert.ok(row.drive_file_id)
   const fileId=row.drive_file_id,beforeAllocations=allocations
   failUpload=false;await queue({action:'retry',id});await processCertificate(db,slug,deps)
   row=(await pool.query('SELECT * FROM workshop_certificates WHERE id=$1',[id])).rows[0];assert.equal(row.status,'ready');assert.equal(row.drive_file_id,fileId);assert.equal(allocations,beforeAllocations)
   await queue({action:'regenerate',id,name:'María de los Ángeles Núñez'});await processCertificate(db,slug,deps)
   row=(await pool.query('SELECT * FROM workshop_certificates WHERE id=$1',[id])).rows[0];assert.equal(row.revision,2);assert.equal(row.drive_file_id,fileId);assert.equal(allocations,beforeAllocations)
   assert.match((await certificatePdf(db,slug,id)).toString(),/Núñez/)
   await pool.query("UPDATE workshop_certificates SET status='working',lease_token=$2,lease_until=now()-interval '1 minute' WHERE id=$1",[id,randomUUID()])
   await processCertificate(db,slug,deps);assert.equal(allocations,beforeAllocations)
  })
  await t.test('registration status is rechecked before processing; queue never creates payment, QR or email changes',async()=>{
   assert.deepEqual(await snapshot(),baseline)
   await queue({action:'regenerate',id:(await certificateList(db,slug)).certificates.find(c=>c.reference===yes.reference).id})
   await pool.query("UPDATE registrations SET status='review' WHERE id=$1",[yes.id]);baseline=await snapshot()
   await processCertificate(db,slug,deps)
   const c=(await certificateList(db,slug)).certificates.find(c=>c.reference===yes.reference);assert.equal(c.status,'failed');assert.equal(c.error_code,'not_confirmed')
   assert.deepEqual(await snapshot(),baseline);assert.ok(uploads>=5)
  })
 } finally {await pool.end();await db.$client.end()}
})
