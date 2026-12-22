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

test('sistemas bloqueados fora do Brasil não entram na nuvem', () => { for (const id of ['crm', 'myinsights', 'glpi', 'site']) assert.ok(!NUVEM.some(s => s.id === id), id); assert.equal(new Set(SISTEMAS.map(s => s.id)).size, SISTEMAS.length); });
