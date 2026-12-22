import test from 'node:test'; import assert from 'node:assert';
const w=(await import('../cloudflare-worker/worker.js')).default;
const req=b=>new Request('https://x/',{method:'POST',headers:{'Content-Type':'application/json',Origin:'https://nlcorrea-ops.github.io'},body:JSON.stringify(b)});
const env={CF_ACCOUNT_ID:'a',CF_API_TOKEN:'b',FIREBASE_WEB_API_KEY:'k'};
async function com(userDoc){const real=globalThis.fetch;globalThis.fetch=async(u)=>{u=String(u);
 if(u.includes('accounts:lookup'))return new Response(JSON.stringify({users:[{localId:'U1'}]}));
 if(u.includes('/documents/users/'))return userDoc?new Response(JSON.stringify({fields:userDoc})):new Response('{}',{status:404});
 return new Response(JSON.stringify({choices:[{message:{content:'ok'}}]}),{headers:{'Content-Type':'application/json'}})};
 try{return (await w.fetch(req({idToken:'t',messages:[],model:'openai/gpt-oss-20b'}),env)).status}finally{globalThis.fetch=real}}
test('conta sem cadastro no board: 401',async()=>assert.equal(await com(null),401));
test('cadastro desativado: 401',async()=>assert.equal(await com({role:{stringValue:'operador'},disabled:{booleanValue:true}}),401));
test('cadastro ativo: 200',async()=>assert.equal(await com({role:{stringValue:'operador'}}),200));
test('chave do robô', async()=>{
  const real=globalThis.fetch; let chamou=0; globalThis.fetch=async()=>{chamou++; return new Response(JSON.stringify({choices:[{message:{content:'ok'}}]}),{headers:{'Content-Type':'application/json'}});};
  try{
    const env={ROBO_IA_CHAVE:'chave-secreta-1234567890',CF_ACCOUNT_ID:'a',CF_API_TOKEN:'b',FIREBASE_WEB_API_KEY:'k'};
    assert.equal((await w.fetch(req({roboChave:'errada-errada-errada',messages:[],model:'openai/gpt-oss-20b'}),env)).status,401);
    assert.equal((await w.fetch(req({roboChave:'chave-secreta-1234567890',messages:[],model:'openai/gpt-oss-20b'}),{...env,ROBO_IA_CHAVE:''})).status,401);
    assert.equal(chamou,0);
    assert.equal((await w.fetch(req({roboChave:'chave-secreta-1234567890',messages:[],model:'openai/gpt-oss-20b'}),env)).status,200);
  } finally { globalThis.fetch=real; }
});
