import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { hashPassword } from 'better-auth/crypto'
import pg from 'pg'

test('bounded auth requests preserve login, origin checks and session revocation', {
  skip: !process.env.DATABASE_URL && 'Requires a disposable migrated PostgreSQL database',
}, async () => {
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })
  const id = randomUUID()
  const username = 'security_' + randomBytes(8).toString('hex')
  const password = randomBytes(32).toString('base64url')
  const eventSlug = `sponsors-${username}`
  const checkoutKey = randomBytes(32).toString('base64url')
  const base = 'http://localhost:31633'
  let server,liveServer
  const authSecret=randomBytes(32).toString('hex')
  try {
    await pool.query('INSERT INTO "user" (id,name,email,email_verified,username,role) VALUES ($1,$2,$3,true,$4,$5)',
      [id, 'Security test', `${username}@example.invalid`, username, 'admin'])
    await pool.query('INSERT INTO "account" (id,account_id,provider_id,user_id,password,updated_at) VALUES ($1,$2,$3,$2,$4,now())',
      [randomUUID(), id, 'credential', await hashPassword(password)])
    server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '-p', '31633'], {
      stdio: 'ignore', windowsHide: true, env: { ...process.env, APP_SURFACE: 'panel',
        BETTER_AUTH_URL: base, BETTER_AUTH_SECRET: authSecret, TRUST_REVERSE_PROXY: '0', ADMISSION_SCAN_ENABLED: '0',
        WORKSHOP_EVENT_SLUG: eventSlug, DRIVE_OAUTH_CLIENT_ID: '', WORKSHOP_CHECKOUT_TOKEN_KEY: checkoutKey },
    })
    let ready = false
    for (let i = 0; i < 100; i++) {
      try { if ((await fetch(base + '/admin')).ok) { ready = true; break } } catch {}
      await new Promise(resolve => setTimeout(resolve, 100))
    }
    assert.ok(ready)
    const headers = { origin: base, 'content-type': 'application/json' }
    const login = await fetch(base + '/api/auth/sign-in/username', {
      method: 'POST', headers, body: JSON.stringify({ username, password }),
    })
    assert.equal(login.status, 200)
    const cookies = login.headers.getSetCookie()
    assert.ok(cookies.some(cookie => /httponly/i.test(cookie) && /samesite=lax/i.test(cookie)))
    const cookie = cookies.map(value => value.split(';')[0]).join('; ')
    const session = await fetch(base + '/api/auth/get-session', { headers: { cookie } })
    assert.equal((await session.json()).user.id, id)
    const { rows: [event] } = await pool.query('INSERT INTO events (slug,title,starts_at) VALUES ($1,$2,now()) RETURNING id',
      [eventSlug, 'Sponsors test event'])
    const { rows: [operator] } = await pool.query('INSERT INTO admin_users (auth_user_id,email,role) VALUES ($1,$2,$3) RETURNING id',
      [id, `${username}@example.invalid`, 'sponsor'])
    const logo = await readFile(new URL('../public/2026/sponsors/alma-verde.png', import.meta.url))
    const checksum = createHash('md5').update(logo).digest('hex')
    const { rows: [sponsor] } = await pool.query(`INSERT INTO workshop_sponsors
      (event_id,brand_name,owner_name,legacy_key,logo_drive_file_id,logo_filename,logo_mime_type,logo_size_bytes,
        logo_data_base64,logo_checksum,website_url,created_by,updated_by)
      VALUES ($1,'Paseo renovado','Contacto privado','alma-verde',$2,'alma.png','image/png',$3,$4,$5,
        'https://vamosalsantisimo.com/',$6,$6) RETURNING id`,
    [event.id, `test-${id}`, logo.length, logo.toString('base64'), checksum, operator.id])
    const panel = await fetch(base + '/admin/sponsors', { headers: { cookie } })
    assert.equal(panel.status, 200)
    assert.match(panel.headers.get('cache-control') ?? '', /no-store/)
    const sponsorsPage = (await panel.text()).replaceAll('<!-- -->', '')
    assert.ok(sponsorsPage.includes('1 con ficha · 5 sin ficha'), 'the registered legacy record replaces one pending entry')
    assert.ok(sponsorsPage.includes('Completar ficha de Mila Club'))
    assert.ok(sponsorsPage.includes('Paseo renovado'))
    assert.ok(!sponsorsPage.includes('Completar ficha de Paseo Alma Verde'))
    assert.ok(sponsorsPage.includes('Enlace pendiente'))
    const feed = await (await fetch(base + '/api/public/sponsors')).json()
    assert.equal(feed.sponsors[0].legacyKey, 'alma-verde')
    assert.equal(feed.sponsors[0].href, null)
    assert.equal(feed.sponsors[0].ownerName, undefined)
    const thumbnail = await fetch(base + feed.sponsors[0].source)
    assert.equal(thumbnail.headers.get('content-type'), 'image/png')
    assert.equal(feed.sponsors[0].id, sponsor.id)
    assert.deepEqual(Buffer.from(await thumbnail.arrayBuffer()), logo)
    const pending = new FormData()
    pending.set('brandName', 'Las Kalas Rental Suites')
    pending.set('ownerName', 'Titular de prueba')
    pending.set('legacyKey', 'las-kalas')
    const importResponse = await fetch(base + '/api/admin/taller/sponsors', {
      method: 'POST', headers: { origin: base, cookie }, body: pending,
    })
    assert.equal(importResponse.status, 503, 'the selected local logo reaches the Drive step without a file upload or website')
    assert.match((await importResponse.json()).error, /guardar el logo en Drive/)

    const rehearsal = (body, origin = base) => fetch(base + '/api/admin/ingreso-prueba', {
      method: 'POST', headers: { ...headers, cookie, origin }, body: JSON.stringify(body),
    })
    assert.equal((await rehearsal({ action: 'search', query: 'Pérez' })).status, 403)
    assert.equal((await fetch(base + '/admin/ingreso-prueba', { headers: { cookie } })).status, 404)
    const { rows: [workshop] } = await pool.query('INSERT INTO workshops (event_id,starts_at) VALUES ($1,now()) RETURNING id', [event.id])
    const reference = 'TEST' + randomBytes(8).toString('hex')
    const creationKey = randomUUID()
    const { rows: [registration] } = await pool.query(`INSERT INTO registrations
      (workshop_id,reference,access_token_hash,creation_key,name,normalized_name,email,normalized_email,phone,normalized_phone,is_test,status)
      VALUES ($1,$2,$3,$4,'María Pérez','maria perez',$5,$5,'3700000000','3700000000',false,'confirmed') RETURNING id,status,updated_at`,
    [workshop.id, reference, randomBytes(32).toString('hex'), creationKey, `${username}@example.invalid`])
    await pool.query(`INSERT INTO registration_intakes (registration_id,first_name,last_name,document_number,birth_date,ecclesial_state,payment_difficulty)
      VALUES ($1,'María','Pérez','28123456','1990-01-01','laico',false)`, [registration.id])
    await pool.query("INSERT INTO fee_waivers (registration_id,reason,approved_by) VALUES ($1,'Prueba de acreditación',$2)", [registration.id, operator.id])
    const qr = 'VAS1.' + randomBytes(32).toString('base64url')
    const qrHash = createHash('sha256').update(qr).digest('hex')
    const printedQr = `VASR1.${reference}.` + createHmac('sha256', checkoutKey)
      .update(`workshop-registration-qr:v1:${registration.id}:${reference}:${creationKey}`).digest('base64url')
    await pool.query(`INSERT INTO accreditation_credentials (registration_id,version,token_hash,token_ciphertext,token_iv,token_auth_tag,encryption_key_id,reason,expires_at)
      VALUES ($1,1,$2,'test','test','test','test','waived',now() + interval '1 day')`, [registration.id, qrHash])
    const seed = () => spawnSync(process.execPath, ['--experimental-strip-types', 'scripts/seed-admission-rehearsal.mjs'], {
      env: { ...process.env, APP_SURFACE: 'panel', WORKSHOP_EVENT_SLUG: eventSlug, WORKSHOP_CHECKOUT_TOKEN_KEY: checkoutKey }, encoding: 'utf8',
    })
    const initialSeed = seed()
    assert.equal(initialSeed.status, 0, initialSeed.stderr)
    await pool.query('INSERT INTO admission_rehearsal.operators (operator_id) VALUES ($1)', [operator.id])
    const practicePage = await fetch(base + '/admin/ingreso-prueba', { headers: { cookie } })
    assert.equal(practicePage.status, 200)
    assert.ok((await practicePage.text()).includes('Escanear QR'))
    assert.equal((await rehearsal({ action: 'present', id: registration.id }, 'https://other.example')).status, 403)
    for (const find of [{ action: 'scan', qr }, { action: 'scan', qr: printedQr }, { action: 'search', query: 'Perez Maria' },
      { action: 'search', query: 'María' }, { action: 'search', query: '28.123.456' }]) {
      const lookup = await rehearsal(find)
      assert.equal(lookup.status, 200)
      assert.deepEqual((await lookup.json()).attendees,
        [{ id: registration.id, name: 'María Pérez', documentLastFour: '3456', present: false }])
    }
    assert.deepEqual((await (await rehearsal({ action: 'scan', qr: 'QR de otro evento' })).json()).attendees, [])
    const confirmed = await Promise.all([rehearsal({ action: 'present', id: registration.id }), rehearsal({ action: 'present', id: registration.id })])
    for (const item of confirmed) assert.equal((await item.json()).attendee.present, true)
    const repeatedSeed = seed()
    assert.equal(repeatedSeed.status, 0, repeatedSeed.stderr)
    assert.equal((await (await rehearsal({ action: 'scan', qr })).json()).attendees[0].present, true)
    const unchanged = await pool.query('SELECT id,status,updated_at FROM registrations WHERE id=$1', [registration.id])
    assert.deepEqual(unchanged.rows[0], registration)
    assert.equal((await pool.query('SELECT count(*)::int AS count FROM check_ins WHERE registration_id=$1', [registration.id])).rows[0].count, 0)
    await pool.query("UPDATE workshops SET live_started_at=now()-interval '1 hour' WHERE id=$1",[workshop.id])
    const liveBase='http://localhost:31686'
    liveServer=spawn(process.execPath,['node_modules/next/dist/bin/next','start','-p','31686'],{
      stdio:'ignore',windowsHide:true,env:{...process.env,APP_SURFACE:'panel',BETTER_AUTH_URL:liveBase,
        BETTER_AUTH_SECRET:authSecret,TRUST_REVERSE_PROXY:'0',ADMISSION_SCAN_ENABLED:'1',
        WORKSHOP_EVENT_SLUG:eventSlug,WORKSHOP_CHECKOUT_TOKEN_KEY:checkoutKey},
    })
    let liveReady=false
    for(let i=0;i<100;i++){
      try{if((await fetch(liveBase+'/admin')).ok){liveReady=true;break}}catch{}
      await new Promise(resolve=>setTimeout(resolve,100))
    }
    assert.ok(liveReady)
    const live=(body,origin=liveBase,sessionCookie=cookie)=>fetch(liveBase+'/api/admin/ingreso',{
      method:'POST',headers:{'content-type':'application/json',origin,cookie:sessionCookie},body:JSON.stringify(body),
    })
    assert.equal((await live({action:'search',query:'Perez'},liveBase,'')).status,401)
    assert.equal((await live({action:'search',query:'Perez'},'https://other.example')).status,403)
    const official=await fetch(liveBase+'/admin/ingreso-prueba',{headers:{cookie}})
    assert.equal(official.status,200)
    assert.ok((await official.text()).includes('Asistencia oficial'))
    for(const find of [{action:'scan',qr},{action:'scan',qr:printedQr},{action:'search',query:'Perez Maria'},{action:'search',query:'28.123.456'}]){
      const found=await live(find)
      assert.equal(found.status,200)
      assert.deepEqual((await found.json()).attendees,[{id:registration.id,name:'María Pérez',documentLastFour:'3456',present:false,eligible:true}])
    }
    assert.equal((await pool.query('SELECT count(*)::int AS count FROM check_ins WHERE registration_id=$1',[registration.id])).rows[0].count,0,'scan only locates')
    const officialMarks=await Promise.all([live({action:'present',id:registration.id}),live({action:'present',id:registration.id})])
    for(const mark of officialMarks){assert.equal(mark.status,200);assert.equal((await mark.json()).attendee.present,true)}
    assert.equal((await pool.query('SELECT count(*)::int AS count FROM check_ins WHERE registration_id=$1',[registration.id])).rows[0].count,1)
    assert.equal((await (await live({action:'scan',qr})).json()).attendees[0].present,true)
    const legacy=await fetch(liveBase+'/api/admin/ingreso-prueba',{method:'POST',headers:{...headers,origin:liveBase,cookie},body:JSON.stringify({action:'search',query:'Perez'})})
    assert.equal(legacy.status,409)

    const crossOrigin = await fetch(base + '/api/auth/sign-out', {
      method: 'POST', headers: { ...headers, cookie, origin: 'https://attacker.invalid' }, body: '{}',
    })
    assert.equal(crossOrigin.status, 403)
    const logout = await fetch(base + '/api/auth/sign-out', {
      method: 'POST', headers: { ...headers, cookie }, body: '{}',
    })
    assert.equal(logout.status, 200)
    assert.equal((await pool.query('SELECT count(*)::int AS total FROM "session" WHERE user_id=$1', [id])).rows[0].total, 0)
    const injection = await fetch(base + '/api/auth/sign-in/username', { method:'POST', headers,
      body:JSON.stringify({username:"' OR 1=1 --",password:'wrong-credential-for-test'}) })
    assert.ok([400,401,422].includes(injection.status), 'SQL injection must never authenticate')
    for (const endpoint of ['username', 'email']) {
      const responses = await Promise.all(Array.from({ length: 12 }, (_, i) => fetch(base + '/api/auth/sign-in/' + endpoint, {
        method: 'POST', headers: { ...headers, 'x-forwarded-for': `198.51.100.${i + 1}`,
          'x-real-ip': `203.0.113.${i + 1}`, 'cf-connecting-ip': `192.0.2.${i + 1}` },
        body: JSON.stringify({ username, email: 'intruder@example.invalid', password: 'wrong-credential-for-test' }),
      })))
      assert.ok(responses.every(response => response.status !== 200), 'injection must never authenticate')
      assert.ok(responses.filter(response => response.status !== 429).length <= 5,
        `${endpoint}: concurrent requests and forged IP headers must not bypass the limit`)
      assert.ok(responses.filter(response => response.status === 429).every(response => Number(response.headers.get('retry-after')) > 0))
    }
  } finally {
    liveServer?.kill()
    server?.kill()
    await pool.end()
  }
})
