import {createHmac,timingSafeEqual} from 'node:crypto'
export function certificateWorkerToken(secret) {
  if(typeof secret!=='string'||secret.length<32)throw Error('Certificate worker configuration unavailable')
  return createHmac('sha256',secret).update('vas/certificates/worker/v1').digest('hex')
}
export function validCertificateWorkerToken(candidate,secret) {
  if(typeof candidate!=='string'||!/^[a-f0-9]{64}$/.test(candidate))return false
  try{return timingSafeEqual(Buffer.from(candidate),Buffer.from(certificateWorkerToken(secret)))}catch{return false}
}
