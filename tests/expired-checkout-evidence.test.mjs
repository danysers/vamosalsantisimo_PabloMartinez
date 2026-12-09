import test from 'node:test'
import assert from 'node:assert/strict'
import {register} from 'node:module'
register('./ts-server-loader.mjs',import.meta.url)
const {verifyExpiredCheckoutEvidence}=await import('../lib/expired-checkout-evidence.ts')
const expected={orderId:'ORD1234567890',externalReference:'reference-1234',amountMinor:1518849,sellerUserId:'111',applicationId:'222'}
const order={id:expected.orderId,external_reference:expected.externalReference,total_amount:'15188.49',user_id:111,integration_data:{application_id:'222'},currency:'ARS',status:'canceled',status_detail:'expired'}
const empty={paging:{total:0},results:[]},user={id:111}
const search=o=>({data:[o],paging:{total:'1'}})
test('genuine matching canceled/expired search evidence plus no payments permits recovery without inventing detail fields',()=>{
 assert.equal(verifyExpiredCheckoutEvidence(search(order),empty,user,expected),true)
})
test('missing detail is never sufficient: fail closed on incomplete, paid, unrelated or non-expired evidence',()=>{
 for(const patch of [{id:'ORDOTHER1234'},{external_reference:'other'},{total_amount:'15000.00'},{user_id:333},{integration_data:{application_id:'333'}},{currency:'USD'},{status:'created'},{status:'processed'},{status_detail:'canceled'},{total_paid_amount:'0.01'},{transactions:{payments:[{status:'pending'}]}},{transactions:{refunds:[{}]}},{transactions:null}])
   assert.throws(()=>verifyExpiredCheckoutEvidence(search({...order,...patch}),empty,user,expected))
 for(const s of [null,{data:[order]}, {...search(order),paging:{total:'2'}},{data:[order,order],paging:{total:2}},{data:[],paging:{total:0}}])
   assert.throws(()=>verifyExpiredCheckoutEvidence(s,empty,user,expected))
 for(const p of [null,{}, {paging:{total:1},results:[]},{paging:{total:0},results:[{}]}])
   assert.throws(()=>verifyExpiredCheckoutEvidence(search(order),p,user,expected))
 assert.throws(()=>verifyExpiredCheckoutEvidence(search(order),empty,{id:333},expected))
})
