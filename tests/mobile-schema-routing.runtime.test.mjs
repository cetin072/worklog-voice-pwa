import assert from 'node:assert/strict';import test from 'node:test';import{register}from'node:module';
const storageMock='data:text/javascript,'+encodeURIComponent(`export const reads=[];export const removed=[];export const secureSessionStorage={getItem:async key=>{reads.push(key);return null},setItem:async()=>{},removeItem:async key=>{removed.push(key)}};`);
register('./helpers/mobile-ts-loader.mjs',import.meta.url,{data:{mocks:{'./secure-storage':storageMock,'react-native-url-polyfill/auto':'data:text/javascript,export {}'}}});
const{createPlatformSupabaseClient,getPlatformSupabaseClient}=await import('../mobile/src/platform/supabase.ts');
const store=await import(storageMock);
test('headless Android and the mounted provider share one SecureStore-backed client for the same project', async () => {
 const config={configured:true,supabaseUrl:'https://sharedproject.supabase.co',publishableKey:'sb_publishable_fixture',dataCorePrimaryEnabled:true,dataSchema:'worklog'};
 const client=getPlatformSupabaseClient(config);
 try {
  assert.equal(getPlatformSupabaseClient({...config}),client);
  await client.auth.initialize();
  assert.ok(store.reads.some(k=>k.startsWith('sb-sharedproject-auth-token')));
 } finally {await client.auth.stopAutoRefresh();}
});
test('actual mobile SDK scopes table/RPC to worklog and reads only the new project session key',async()=>{
 const saved=globalThis.fetch,calls=[];
 globalThis.fetch=async(u,o)=>{calls.push({u:String(u),headers:new Headers(o?.headers)});return Response.json([]);};
 const client=createPlatformSupabaseClient({configured:true,supabaseUrl:'https://newproject.supabase.co',publishableKey:'sb_publishable_fixture',dataCorePrimaryEnabled:true,dataSchema:'worklog'});
 try{
  await client.auth.initialize();await client.from('schedules').select('id');await client.rpc('bootstrap_personal_workspace');
  assert.equal(calls[0].headers.get('Accept-Profile'),'worklog');assert.equal(calls[1].headers.get('Content-Profile'),'worklog');
  assert.ok(store.reads.some(k=>k.startsWith('sb-newproject-auth-token')));assert.ok(!store.reads.some(k=>k.includes('oldproject')));assert.equal(store.removed.length,0);
 }finally{await client.auth.stopAutoRefresh();globalThis.fetch=saved;}
});
test('unified mobile SDK rejects an old-project callback token before any network request',async()=>{
 const saved=globalThis.fetch,calls=[];
 globalThis.fetch=async(u,o)=>{calls.push(String(u));return Response.json({id:'synthetic'});};
 const client=createPlatformSupabaseClient({configured:true,supabaseUrl:'https://newproject.supabase.co',publishableKey:'sb_publishable_fixture',dataCorePrimaryEnabled:true,dataSchema:'worklog'});
 const jwt=issuer=>Buffer.from('{}').toString('base64url')+'.'+Buffer.from(JSON.stringify({iss:issuer,exp:4102444800})).toString('base64url')+'.synthetic';
 try{
  await client.auth.initialize();
  const foreign=await client.auth.getUser(jwt('https://oldproject.supabase.co/auth/v1'));
  assert.match(foreign.error?.message || '',/WORKLOG_AUTH_PROJECT_MISMATCH/);
  assert.equal(calls.length,0,'foreign user token never leaves the app');
  const result=await client.auth.getUser(jwt('https://newproject.supabase.co/auth/v1'));
  assert.equal(result.error,null);assert.equal(calls.length,1,'same-project token reaches the real Auth boundary');
 }finally{await client.auth.stopAutoRefresh();globalThis.fetch=saved;}
});

test('USD capability reaches subscription tables and payment RPC without changing unrelated requests',async()=>{
 const saved=globalThis.fetch,calls=[];
 globalThis.fetch=async(u,o)=>{calls.push({path:new URL(String(u)).pathname,headers:new Headers(o?.headers)});return Response.json([]);};
 const client=createPlatformSupabaseClient({configured:true,supabaseUrl:'https://newproject.supabase.co',publishableKey:'sb_publishable_fixture',dataCorePrimaryEnabled:true,dataSchema:'worklog'});
 try{
  await client.auth.initialize();
  await client.from('subscriptions').select('id');
  await client.from('subscription_payments').select('subscription_id');
  await client.rpc('confirm_subscription_payment',{p_subscription_id:'synthetic',p_due_date:'2026-11-15'});
  await client.from('schedules').select('id');
  assert.deepEqual(calls.map(c=>c.headers.get('x-worklog-subscription-currency')),['usd-v1','usd-v1','usd-v1',null]);
  assert.equal(calls[0].headers.get('Accept-Profile'),'worklog');
  assert.equal(calls[2].headers.get('Content-Profile'),'worklog');
  assert.ok(calls.every(c=>c.headers.get('apikey')==='sb_publishable_fixture'));
 }finally{await client.auth.stopAutoRefresh();globalThis.fetch=saved;}
});
