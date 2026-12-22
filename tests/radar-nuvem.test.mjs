import test from 'node:test';
import assert from 'node:assert/strict';
import { executar, aplicarRodada, brt, marcaMinuto, SISTEMAS, NUVEM } from '../cloudflare-worker-rotinas/radar-nuvem.mjs';
import { fromFs } from '../cloudflare-worker-rotinas/worker.js';

test('brt e linha do dia', () => {
  assert.deepEqual(brt(new Date('2026-12-18T11:05:00Z')), { dia: '2026-12-18', minuto: 8 * 60 + 5 });
  assert.deepEqual(brt(new Date('2026-12-19T01:00:00Z')), { dia: '2026-12-18', minuto: 22 * 60 });
  const l = marcaMinuto('', 2, 'x'); assert.equal(l.length, 1440); assert.equal(l.slice(0, 4), '--x-');
});

test('queda e volta', () => {
  const e = {}, ok = NUVEM.map(() => ({ ok: true, ms: 100 })), f = NUVEM.map((_, i) => i === 0 ? { ok: false, ms: 15000, erro: 'x' } : { ok: true, ms: 100 });
  aplicarRodada(e, f, '2026-12-18T10:00:00Z'); assert.equal(e.sistemas.suite.situacao, 'instavel');
  assert.equal(aplicarRodada(e, f, '2026-12-18T10:01:00Z')[0].tipo, 'caiu');
  const v = aplicarRodada(e, ok, '2026-12-18T10:05:00Z'); assert.equal(v[0].tipo, 'voltou'); assert.equal(e.incidentes[0].minutos, 5);
});

test('executar grava estado e dia no Firestore e avisa no Teams', async () => {
  const docs = {}, posts = [];
  let rod = 0;
  const f = async (url, o = {}) => {
    if (url.includes('identitytoolkit')) return { ok: true, status: 200, json: async () => ({ idToken: 't' }) };
    if (url.includes('firestore')) {
      const id = url.split('/boards/')[1].split('?')[0];
      if (o.method === 'PATCH') { docs[id] = fromFs({ mapValue: { fields: JSON.parse(o.body).fields } }); return { ok: true, status: 200 }; }
      return docs[id] ? { ok: true, status: 200, json: async () => ({ fields: {} }) } : { ok: false, status: 404 };
    }
    if (url === 'https://hook') { posts.push(JSON.parse(o.body)); return { status: 200 }; }
    if (url.includes('nxsuite.smartnx.io') && rod >= 1) throw Object.assign(new Error('x'), { cause: { code: 'ECONNREFUSED' } });
    return { status: 200 };
  };
  let t = Date.parse('2026-12-18T12:00:00Z');
  await executar({ ROBO_EMAIL: 'a', ROBO_SENHA: 'b', FIREBASE_API_KEY: 'c', TEAMS_WEBHOOK_URL: 'https://hook', RADAR_ALERTA_EMAILS: 'n@x.com' },
    { rodadas: 3, intervaloMs: 0, fetch: f, agora: () => new Date(t), dorme: async () => { t += 60000; rod++; }, log: () => {} });
  assert.equal(docs['radar-operacao'].sistemas.suite.situacao, 'fora');
  assert.equal(docs['radar-dia-2026-12-18'].linhas.suite.slice(540, 543), 'oxx');
  assert.equal(posts.length, 1); assert.equal(posts[0].email, 'n@x.com');
});

test('sistemas bloqueados fora do Brasil não entram na nuvem', () => { for (const id of ['crm', 'myinsights', 'glpi']) assert.ok(!NUVEM.some(s => s.id === id), id); assert.equal(new Set(SISTEMAS.map(s => s.id)).size, SISTEMAS.length); });

test('aviso de teste vai só para a pessoa da marca', async () => {
  const { createHash } = await import('node:crypto');
  const { testarAviso } = await import('../cloudflare-worker-rotinas/radar-nuvem.mjs');
  const { toFs } = await import('../cloudflare-worker-rotinas/worker.js');
  const marca = e => createHash('sha256').update(e).digest('hex').slice(0, 16);
  const envios = [], directory = [{ uid: '1', email: 'Ana@x.com', teamsEmail: 'ana@teams' }, { uid: '2', email: 'bia@x.com' }, { uid: '3', email: 'fora@x.com', disabled: true }];
  const f = async (u, o) => {
    if (u === 'https://teams') { envios.push(JSON.parse(o.body)); return { ok: true, status: 202 }; }
    return { ok: true, status: 200, json: async () => /signIn/.test(u) ? { idToken: 't' } : { fields: toFs({ directory }).mapValue.fields } };
  };
  const env = { TEAMS_WEBHOOK_URL: 'https://teams', FIREBASE_API_KEY: 'k' };
  await testarAviso(env, marca('ana@x.com'), f);
  assert.equal(envios.length, 1); assert.equal(envios[0].email, 'ana@teams'); assert.match(JSON.stringify(envios[0].card), /TESTE/);
  for (const m of [marca('fora@x.com'), marca('ninguem@x.com'), 'abc', '']) await assert.rejects(testarAviso(env, m, f));
  assert.equal(envios.length, 1);
});

test('disparo com problema: avisa os cadastrados uma vez, e de novo se sumir e voltar', async () => {
  const { avisarDisparos } = await import('../cloudflare-worker-rotinas/radar-nuvem.mjs');
  let posts = [], ok = true; const f = async (u, o) => { posts.push(JSON.parse(o.body)); return { ok }; };
  const env = { TEAMS_WEBHOOK_URL: 'https://teams' }, e = {}, p = { chave: '1|08:23|preditivo', tipo: 'atrasado: saíram #', nome: 'preditivo', hora: '08:23:30', enviados: 150, total: 236, situacao: 'atrasado: saíram 150, eram para ser 200' };
  const doc = { dia: '2026-12-22', problemas: [p] }, vai = d => avisarDisparos(env, f, e, d, '2026-12-22', ['a@x', 'b@x']);
  ok = false; assert.equal(await vai(doc), 0); ok = true; posts = [];
  assert.equal(await vai(doc), 1); assert.deepEqual(posts.map(x => x.email), ['a@x', 'b@x']); assert.match(JSON.stringify(posts[0].card), /08:23.*eram para ser 200/);
  assert.equal(await vai(doc), 0); assert.equal(posts.length, 2);
  await vai({ dia: '2026-12-22', problemas: [] }); assert.equal(await vai(doc), 1);
  assert.equal(await vai({ ...doc, dia: '2026-12-21' }), 0); assert.equal(await vai(null), 0);
});

test('só a nuvem falha: o PC desmente e a queda falsa sai do registro; queda de verdade fica', async () => {
  const roda = async pcDe => {
    const docs = {}; let rod = 0, t = Date.parse('2026-12-22T14:00:00Z'); const posts = [];
    const f = async (u, o = {}) => {
      if (u.includes('signInWithPassword')) return { ok: true, status: 200, json: async () => ({ idToken: 't' }) };
      if (u === 'https://hook') { posts.push(1); return { ok: true, status: 200 }; }
      if (u.includes('firestore')) {
        const id = u.split('/boards/')[1].split('?')[0];
        if (o.method === 'PATCH') { docs[id] = { ...docs[id], ...fromFs({ mapValue: { fields: JSON.parse(o.body).fields } }) }; return { ok: true, status: 200 }; }
        const v = id === 'radar-pc' ? pcDe(rod, t) : docs[id]; if (!v) return { ok: false, status: 404 };
        const { toFs } = await import('../cloudflare-worker-rotinas/worker.js'); return { ok: true, status: 200, json: async () => ({ fields: toFs(v).mapValue.fields }) };
      }
      if (u.includes('www.crediffato.com.br') && rod >= 1) throw Object.assign(new Error('x'), { cause: { code: 'ECONNRESET' } });
      return { status: 200 };
    };
    await executar({ ROBO_EMAIL: 'a', ROBO_SENHA: 'b', FIREBASE_API_KEY: 'c', TEAMS_WEBHOOK_URL: 'https://hook', RADAR_ALERTA_EMAILS: 'n@x' }, { rodadas: 6, intervaloMs: 0, fetch: f, agora: () => new Date(t), dorme: async () => { t += 60000; rod++; }, log: () => {} });
    return { e: docs['radar-operacao'], l: docs['radar-dia-2026-12-22'].linhas.site.slice(660, 666), posts: posts.length };
  };
  const doc = (t, desde) => ({ em: new Date(t).toISOString(), sistemas: { site: { em: new Date(t).toISOString(), desde } } });
  let r = await roda(() => null); assert.equal(r.e.sistemas.site.situacao, 'fora'); assert.equal(r.e.incidentes.length, 1); assert.equal(r.l, 'oxxxxx'); assert.equal(r.posts, 1);
  r = await roda((n, t) => n >= 1 ? doc(t, '2026-12-22T13:30:00Z') : null); assert.equal(r.e.incidentes.length, 0); assert.equal(r.posts, 0); assert.equal(r.e.sistemas.site.situacao, 'semnuvem');
  r = await roda((n, t) => n >= 4 ? doc(t, '2026-12-22T13:30:00Z') : null); assert.equal(r.e.incidentes.length, 0); assert.equal(r.e.eventos.length, 0); assert.equal(r.l, 'o-----');
  r = await roda((n, t) => n >= 4 ? doc(t, '2026-12-22T14:03:00Z') : null); assert.equal(r.e.incidentes[0].minutos, 2); assert.equal(r.l, 'oxx---');
  r = await roda(() => doc(Date.parse('2026-12-22T13:40:00Z'), '2026-12-22T13:00:00Z')); assert.equal(r.e.sistemas.site.situacao, 'fora');
});

test('site recusa só uma máquina da nuvem: não é queda; duas máquinas seguidas é; queda falsa de 22/12 sai do registro', async () => {
  const { toFs } = await import('../cloudflare-worker-rotinas/worker.js'), docs = {}; let t = Date.parse('2026-12-23T14:00:00Z'), falha = false;
  const f = async (u, o = {}) => {
    if (u.includes('signInWithPassword')) return { ok: true, status: 200, json: async () => ({ idToken: 't' }) };
    if (u.includes('firestore')) {
      const id = u.split('/boards/')[1].split('?')[0];
      if (o.method === 'PATCH') { docs[id] = { ...docs[id], ...fromFs({ mapValue: { fields: JSON.parse(o.body).fields } }) }; return { ok: true, status: 200 }; }
      return docs[id] ? { ok: true, status: 200, json: async () => ({ fields: toFs(docs[id]).mapValue.fields }) } : { ok: false, status: 404 };
    }
    if (falha && u.includes('www.crediffato.com.br')) throw Object.assign(new Error('x'), { cause: { code: 'UND_ERR_CONNECT_TIMEOUT' } });
    return { status: 200 };
  };
  const maquina = () => executar({ ROBO_EMAIL: 'a', ROBO_SENHA: 'b', FIREBASE_API_KEY: 'c' }, { rodadas: 3, intervaloMs: 0, fetch: f, agora: () => new Date(t), dorme: async () => { t += 60000; }, log: () => {} }).then(() => { t += 60000; return docs['radar-operacao']; });
  await maquina(); falha = true; let e = await maquina(); assert.equal(e.incidentes.length, 0); assert.equal(e.sistemas.site.situacao, 'semnuvem');
  falha = false; e = await maquina(); assert.equal(e.incidentes.length, 0); assert.equal(e.eventos.length, 0); assert.ok(!e.sistemas.site.suspeita);
  falha = true; const ini = new Date(t).toISOString(); await maquina(); e = await maquina(); assert.equal(e.incidentes.length, 1); assert.equal(e.incidentes[0].inicio, ini);
  // correção do dia 22
  t = Date.parse('2026-12-22T14:23:00Z'); falha = false;
  docs['radar-operacao'] = { sistemas: { site: { situacao: 'fora', falhas: 14 } }, incidentes: [{ id: 'site', inicio: '2026-12-22T14:09:20.341Z', fim: null }, { id: 'site', inicio: '2026-12-20T10:00:00.000Z', fim: '2026-12-20T10:05:00.000Z', minutos: 5 }], eventos: [{ id: 'site', tipo: 'caiu', em: '2026-12-22T14:10:20.341Z' }] };
  docs['radar-dia-2026-12-22'] = { dia: '2026-12-22', linhas: { site: 'o'.repeat(669) + 'x'.repeat(14) } };
  e = await maquina(); assert.equal(e.incidentes.length, 1); assert.equal(e.incidentes[0].minutos, 5); assert.equal(e.eventos.length, 0);
  assert.equal(docs['radar-dia-2026-12-22'].linhas.site.slice(667, 686), 'oo' + '-'.repeat(14) + 'ooo');
});
