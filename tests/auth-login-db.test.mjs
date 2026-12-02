import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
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
  const base = 'http://localhost:31633'
  let server
  try {
    await pool.query('INSERT INTO "user" (id,name,email,email_verified,username,role) VALUES ($1,$2,$3,true,$4,$5)',
      [id, 'Security test', `${username}@example.invalid`, username, 'admin'])
    await pool.query('INSERT INTO "account" (id,account_id,provider_id,user_id,password,updated_at) VALUES ($1,$2,$3,$2,$4,now())',
      [randomUUID(), id, 'credential', await hashPassword(password)])
    server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '-p', '31633'], {
      stdio: 'ignore', windowsHide: true, env: { ...process.env, APP_SURFACE: 'panel',
        BETTER_AUTH_URL: base, BETTER_AUTH_SECRET: randomBytes(32).toString('hex'), TRUST_REVERSE_PROXY: '0',
        WORKSHOP_EVENT_SLUG: eventSlug, DRIVE_OAUTH_CLIENT_ID: '' },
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
    server?.kill()
    await pool.end()
  }
})
