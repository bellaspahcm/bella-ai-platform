/** Explicit authenticated API probe. Supply E2E_ADMIN_USER_ID with E2E_ADMIN_*; never print sessions/cookies. */
import assert from 'node:assert/strict';
import {createServerClient} from '@supabase/ssr';
import {readFileSync} from 'node:fs';
const base=process.env.INTERIOR_PROBE_BASE_URL;
if(!['http://127.0.0.1:3000','https://bella-spa-erp.vercel.app'].includes(base??''))throw Error('APPROVED_TARGET_REQUIRED');
const jar=new Map<string,string>();
const client=createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!,process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,{
  cookies:{getAll:()=>[...jar].map(([name,value])=>({name,value})),setAll:cookies=>cookies.forEach(({name,value})=>jar.set(name,value))},
});
async function main(){
  const expectedUserId=process.env.E2E_ADMIN_USER_ID;
  if(!expectedUserId)throw Error('E2E_ADMIN_USER_ID_REQUIRED');
  const auth=await client.auth.signInWithPassword({email:process.env.E2E_ADMIN_EMAIL!,password:process.env.E2E_ADMIN_PASSWORD!});
  if(auth.error)throw Error(`AUTH_FAILED:${auth.error.code}`);
  assert.equal(auth.data.user.id,expectedUserId);
  const profile=await client.rpc('platform_current_actor_profile');assert(!profile.error);
  const actor=Array.isArray(profile.data)?profile.data[0]:profile.data;
  assert.equal(actor?.tenant_id,'686884d2-6a4a-4581-ac8f-6ae69666b31d');
  const session='f31a65b9-657a-42c4-b8c8-26c1dab1baa3';
  const projectId='dc8de5be-7061-4722-b546-d277029da870';
  const cookie=[...jar].map(([name,value])=>`${name}=${value}`).join('; ');
  const baseHeaders={Cookie:cookie};
  const file=readFileSync('tmp/pdfs/interior-seed-software-verification.pdf');
  const form=new FormData();form.set('file',new Blob([file],{type:'application/pdf'}),'SEED-SOFTWARE-TEST-ONLY.pdf');form.set('evidenceCategory','OVERALL');
  const uploaded=await fetch(`${base}/api/interior/delivery/acceptance/sessions/${session}/evidence`,{method:'POST',headers:baseHeaders,body:form});
  const evidence=await uploaded.json();console.log(JSON.stringify({step:'storedEvidence',status:uploaded.status,success:evidence.success,evidenceId:evidence.data?.id,sha256Present:!!evidence.data?.sha256Hash}));
  assert.equal(uploaded.status,201);assert.equal(evidence.success,true);
  const approval=await fetch(`${base}/api/interior/delivery/acceptance/sessions/${session}/approval`,{method:'POST',headers:{...baseHeaders,'Content-Type':'application/json'},body:JSON.stringify({decision:'APPROVED',approvalNotes:'SEED SOFTWARE TEST ONLY: verifies approval route; not physical site inspection.'})});
  const approved=await approval.json();console.log(JSON.stringify({step:'cleanQcApproval',status:approval.status,success:approved.success,error:approved.error}));assert.equal(approved.success,true);
  const handover=await fetch(`${base}/api/interior/delivery/handover`,{method:'POST',headers:{...baseHeaders,'Content-Type':'application/json'},body:JSON.stringify({projectId,contractId:'969c6bf8-2654-4e0c-b7fc-92fbd9b10b85'})});
  const handoverData=await handover.json();console.log(JSON.stringify({step:'handoverRequest',status:handover.status,success:handoverData.success,error:handoverData.error}));
  if(handoverData.success&&handoverData.data?.customerAcceptanceEndpoint){
    const customerForm=new FormData();customerForm.set('decision','approved');customerForm.set('customerNotes','SEED / SOFTWARE TEST ONLY. No real customer acceptance or legal signature.');
    customerForm.set('signature',new Blob([file],{type:'application/pdf'}),'SEED-NOT-A-CUSTOMER-SIGNATURE.pdf');
    const accepted=await fetch(`${base}${handoverData.data.customerAcceptanceEndpoint}`,{method:'POST',body:customerForm});
    const acceptedData=await accepted.json().catch(()=>({}));console.log(JSON.stringify({step:'syntheticCustomerAcceptance',status:accepted.status,success:acceptedData.success,error:acceptedData.error}));
  }
  for(const endpoint of [`/api/interior/delivery/acceptance/sessions/${session}/evidence`,
    `/api/interior/installation/plans?projectId=${projectId}`,`/api/interior/delivery/warranty?projectId=${projectId}`]){
    const response=await fetch(`${base}${endpoint}`,{headers:baseHeaders});
    const data=await response.json();console.log(JSON.stringify({endpoint,status:response.status,success:data.success,error:data.error,counts:{evidence:data.data?.length,plans:data.data?.plans?.length,certificates:data.data?.certificates?.length}}));
  }
}
main().catch(error=>{console.error(JSON.stringify({error:error.message}));process.exitCode=1;});
