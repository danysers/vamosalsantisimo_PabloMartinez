import 'server-only'
import type { ExpectedOrder } from './mercado-pago-reconciliation'
import { mercadoPagoConfig, assertOrderEnvironment } from './mercado-pago-client'
import { verifyExpiredCheckoutEvidence } from './expired-checkout-evidence'

// Recovery is read-only and narrowly limited to an authenticated, matching,
// canceled/expired order. A 404 alone never permits replacing a payment.
export async function confirmExpiredCheckoutOrder(expected: ExpectedOrder, createdAt: string) {
  const config=mercadoPagoConfig(false)
  assertOrderEnvironment(expected.orderId,config.liveMode)
  const start=new Date(createdAt)
  if(!Number.isFinite(start.getTime())) throw new Error('Missing checkout creation date')
  const query=new URLSearchParams({external_reference:expected.externalReference,
    begin_date:new Date(start.getTime()-86_400_000).toISOString(),
    end_date:new Date(Math.min(Date.now(),start.getTime()+86_400_000)).toISOString(),page_size:'100'})
  const paths=['/v1/orders?'+query,'/v1/payments/search?'+new URLSearchParams({external_reference:expected.externalReference,limit:'50'}),'/users/me']
  const evidence=[]
  for(const path of paths) {
    const response=await fetch('https://api.mercadopago.com'+path,{headers:{Authorization:'Bearer '+config.accessToken,Accept:'application/json'},cache:'no-store',signal:AbortSignal.timeout(8000)})
    if(!response.ok) throw new Error('Expired checkout verification unavailable')
    evidence.push(await response.json())
  }
  return verifyExpiredCheckoutEvidence(evidence[0],evidence[1],evidence[2],expected)
}
