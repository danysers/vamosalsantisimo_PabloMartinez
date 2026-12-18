import {setTimeout as pause} from 'node:timers/promises'
import {certificateWorkerToken} from '../lib/certificate-worker-auth.mjs'
const token=certificateWorkerToken(process.env.BETTER_AUTH_SECRET)
const port=Number(process.env.PORT||3000)
if(!Number.isInteger(port)||port<1||port>65535)throw Error('Invalid local port')
let stopping=false
process.on('SIGTERM',()=>{stopping=true;process.exit(0)})
process.on('SIGINT',()=>{stopping=true;process.exit(0)})
while(!stopping) {
  let worked=false
  try {
    const r=await fetch(`http://127.0.0.1:${port}/api/admin/certificados/procesar`,{method:'POST',headers:{'x-certificate-worker-token':token},signal:AbortSignal.timeout(180_000)})
    if(r.ok)worked=(await r.json()).worked===true
    else await r.body?.cancel()
  } catch { /* Queue/leases survive a restart; do not log tokens or payloads. */ }
  await pause(worked?250:5000)
}
