// Test only: Resend is replaced in-process, and Deno has no network access
// beyond localhost, so no real email can be sent from here.
const real=globalThis.fetch;
globalThis.fetch=(input,init)=>{
 const url=typeof input==='string'?input:input.url||String(input);
 if(url.startsWith('https://api.resend.com/'))return real('http://127.0.0.1:'+Deno.env.get('TEST_HUB')+'/resend',{method:'POST',headers:{'x-idem':init.headers['Idempotency-Key']||''},body:init.body});
 return real(input,init);
};
