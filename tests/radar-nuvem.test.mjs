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
