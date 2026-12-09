import { arsMinor, type ExpectedOrder } from './mercado-pago-reconciliation'

// Orders search returns a summary, not the detail schema. Do not fabricate
// country/live/transaction fields to make that summary pass detail validation.
export function verifyExpiredCheckoutEvidence(raw: unknown, payments: unknown, identity: unknown, expected: ExpectedOrder) {
  const search=raw as {data?: Record<string,unknown>[];paging?:{total?:unknown}}
  const paid=payments as {paging?:{total?:unknown};results?:unknown[]}
  const user=identity as {id?:unknown}
  if(!search || !Array.isArray(search.data) || !search.paging ||
    !/^\d+$/.test(String(search.paging.total)) || Number(search.paging.total)!==search.data.length ||
    search.data.length>100 || String(user?.id)!==expected.sellerUserId) throw new Error('Incomplete expired order evidence')
  const matches=search.data.filter(o=>o && o.id===expected.orderId)
  if(matches.length!==1) throw new Error('Expired order not found uniquely')
  const order=matches[0], integration=order.integration_data as {application_id?:unknown}|undefined
  if(order.external_reference!==expected.externalReference || order.currency!=='ARS' ||
    arsMinor(order.total_amount)!==expected.amountMinor || String(order.user_id)!==expected.sellerUserId ||
    String(integration?.application_id)!==expected.applicationId || order.status!=='canceled' || order.status_detail!=='expired' ||
    (order.total_paid_amount!==undefined && arsMinor(order.total_paid_amount)!==0)) throw new Error('Order is not verifiably expired')
  if(order.transactions!==undefined) {
    const tx=order.transactions as Record<string,unknown>
    if(!tx || typeof tx!=='object' || Array.isArray(tx) ||
      ['payments','refunds','chargebacks'].some(k=>tx[k]!==undefined && (!Array.isArray(tx[k]) || (tx[k] as unknown[]).length!==0))) throw new Error('Order has payment activity')
  }
  if(!paid || !paid.paging || String(paid.paging.total)!=='0' || !Array.isArray(paid.results) || paid.results.length!==0) throw new Error('Payment activity cannot be excluded')
  return true
}
