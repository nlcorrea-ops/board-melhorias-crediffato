import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  runCycle, cardFor, toFs, fromFs, purgeEvidence, handleRequest, verifica,
} from '../cloudflare-worker-rotinas/worker.js';
import { main as acao } from '../cloudflare-worker-rotinas/acao.mjs';
import worker from '../cloudflare-worker-rotinas/worker.js';
import * as dist from '../cloudflare-worker-rotinas/dist/worker.js';
import { build } from '../cloudflare-worker-rotinas/build.mjs';

// Os cenários do Worker só fazem sentido com o runtime em UTC (como na Cloudflare).
const notUtc = new Date(0).getTimezoneOffset() !== 0;

const PROJECT = 'board-crediffato';
const BASE = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents`;
const HOOK = 'https://hook.example/teams';
const env = {
  ROBO_EMAIL: 'robo@x.com', ROBO_SENHA: 'senha', FIREBASE_API_KEY: 'k', FIREBASE_PROJECT: PROJECT,
  TEAMS_WEBHOOK_URL: HOOK, VERIFICA_TOKEN: 'segredo', HEAD_TEAMS_EMAIL: 'head@muffatocombr.onmicrosoft.com', BOARD_URL: 'https://b.example/board/',
};

const directory = [
  { uid: 'u_carla', email: 'carla@x.com', name: 'Carla Souza', role: 'operador', assignedAreas: ['ql'] },
  { uid: 'u_pedro', email: 'pedro@x.com', name: 'Pedro Alves', role: 'supervisor', assignedAreas: ['ql'] },
  { uid: 'u_gina', email: 'gina@x.com', name: 'Gina', role: 'gestor', assignedAreas: ['ql'] },
  { uid: 'u_ana', email: 'ana@x.com', name: 'Ana', role: 'admin', assignedAreas: [] },
  { uid: 'u_sam', email: 'sam@x.com', name: 'Sam', role: 'supervisor', assignedAreas: ['op'] },
  { uid: 'u_dis', email: 'dis@x.com', name: 'Dis', role: 'supervisor', assignedAreas: ['ql'], disabled: true },
  { uid: 'u_rui', email: 'rui@x.com', name: 'Rui', role: 'operador', assignedAreas: ['ql'] },
];

const routine = (extra = {}) => ({
  id: 'rt_a', title: 'Auditoria de 10 atendimentos', sector: 'ql', assigneeUid: 'u_carla',
  wholeSector: false, frequency: 'diaria', schedule: { mode: 'diaria', weekdaysOnly: false }, dueTime: '12:00',
  createdAt: '2026-12-07T08:00:00.000Z', completions: [], ...extra,
});

const fields = obj => toFs(obj).mapValue.fields;

// Firestore + Teams falsos. Registra todas as chamadas.
function fakeIo({ routines = [routine()], avisos = null, hookStatus = () => 202, evDocs = [], writeStatus = 200, queryStatus = 200, dir = directory, board = {}, keepSummary = false } = {}) {
  const store = { avisos, calls: [], posts: [], summaries: [], heads: [], patches: [], queries: [] };
  const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  store.fetch = async (url, init = {}) => {
    const method = init.method || 'GET';
    const body = init.body ? JSON.parse(init.body) : null;
    store.calls.push({ url, method, body, headers: init.headers || {} });
    if (url.startsWith('https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=k')) {
      return body.email === env.ROBO_EMAIL && body.password === env.ROBO_SENHA
        ? json(200, { idToken: 'tok' }) : json(400, { error: { message: 'INVALID_PASSWORD' } });
    }
    if (url === HOOK) {
      // O resumo do dia e o relatório do Head (08:00–12:00, seg–sex) são testados à parte; aqui não entram na conta dos outros avisos.
      if (!keepSummary && body.email === 'head@muffatocombr.onmicrosoft.com') { store.heads.push(body); return new Response('', { status: 202 }); }
      if (!keepSummary && JSON.stringify(body.card).includes('Resumo do dia')) { store.summaries.push(body); return new Response('', { status: 202 }); }
      store.posts.push(body);
      const s = hookStatus(body);
      return new Response('', { status: s });
    }
    assert.equal((init.headers || {}).Authorization, 'Bearer tok');
    if (url === `${BASE}/boards/crediffato` && method === 'GET') {
      return json(200, { name: 'x', fields: fields({ routines, directory: dir, sectors: [{ key: 'ql', label: 'Qualidade' }], ...board }) });
    }
    if (url === `${BASE}/boards/crediffato-rotinas-avisos` && method === 'GET') {
      return store.avisos ? json(200, { fields: fields(store.avisos) }) : json(404, { error: { code: 404 } });
    }
    if (url.startsWith(`${BASE}/boards/crediffato-rotinas-avisos?updateMask.fieldPaths=sent`) && method === 'PATCH') {
      store.avisoPatches = (store.avisoPatches || 0) + 1;
      if (writeStatus !== 200) return json(writeStatus, { error: { message: 'PERMISSION_DENIED' } });
      store.avisos = { ...(store.avisos || {}), ...fromFs({ mapValue: { fields: body.fields } }) };
      return json(200, {});
    }
    if (url === `${BASE}/boards/crediffato-rotinas-avisos?updateMask.fieldPaths=verificadoEm` && method === 'PATCH') {
      if (writeStatus !== 200) return json(writeStatus, { error: { message: 'PERMISSION_DENIED' } });
      assert.deepEqual(Object.keys(body.fields), ['verificadoEm']);
      store.avisos = { ...(store.avisos || {}), verificadoEm: body.fields.verificadoEm.stringValue };
      return json(200, {});
    }
    if (url === `${BASE}:runQuery` && method === 'POST') {
      store.queries.push(body);
      const q = body.structuredQuery;
      assert.deepEqual(q.from, [{ collectionId: 'boards' }]);
      if (!q.where) { // consulta do /verifica
        assert.equal(q.limit, 1);
        return json(queryStatus, queryStatus === 200 ? [{ readTime: 'x' }] : { error: { message: 'PERMISSION_DENIED' } });
      }
      const filters = q.where.compositeFilter ? q.where.compositeFilter.filters : [q.where];
      const ops = { LESS_THAN: (a, b) => a < b, GREATER_THAN_OR_EQUAL: (a, b) => a >= b };
      for (const f of filters) assert.equal(f.fieldFilter.field.fieldPath, 'createdAt');
      assert.deepEqual(q.orderBy, [{ field: { fieldPath: 'createdAt' }, direction: 'ASCENDING' }]);
      assert.equal(q.limit, 50);
      const rows = evDocs
        .filter(d => filters.every(f => ops[f.fieldFilter.op](d.createdAt, f.fieldFilter.value.stringValue)))
        .sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1)).slice(0, q.limit);
      return json(200, rows.map(d => ({ document: { name: `projects/${PROJECT}/databases/(default)/documents/boards/${d.id}`, fields: fields(d.data) } })));
    }
    const m = url.match(/\/boards\/(crediffato-ev-[^?]+)\?updateMask\.fieldPaths=full$/);
    if (m && method === 'PATCH') {
      store.patches.push({ id: m[1], body });
      const d = evDocs.find(x => x.id === m[1]);
      if (d) d.data.full = null;
      return json(200, {});
    }
    throw new Error('rota inesperada: ' + method + ' ' + url);
  };
  return store;
}

const wall = (d, h, mi) => new Date(2026, 11, d, h, mi); // dezembro/2026, relógio de parede

test('ciclo às 14:20 com prazo 12:00 envia sup e gestor e grava duas chaves', { skip: notUtc }, async () => {
  const io = fakeIo();
  const res = await runCycle(env, wall(7, 14, 20), io);
  assert.deepEqual(io.posts.map(p => p.email).sort(), ['gina@muffatocombr.onmicrosoft.com', 'pedro@muffatocombr.onmicrosoft.com']);
  assert.deepEqual(res.sent.sort(), ['rt_a|2026-12-07|gestor', 'rt_a|2026-12-07|sup']);
  const alertKeys = Object.keys(io.avisos.sent).filter(k => !k.startsWith('purga|')).sort();
  assert.deepEqual(alertKeys, ['rt_a|2026-12-07|gestor', 'rt_a|2026-12-07|sup']);
  assert.equal(io.calls.filter(c => c.method === 'PATCH').length, 1);
  const sup = io.posts.find(p => p.email === 'pedro@muffatocombr.onmicrosoft.com').card;
  assert.equal(sup.type, 'AdaptiveCard');
  assert.match(JSON.stringify(sup), /Em atraso/);
});

test('segundo ciclo com as chaves gravadas não envia nada', { skip: notUtc }, async () => {
  const io = fakeIo();
  await runCycle(env, wall(7, 14, 20), io);
  const n = io.posts.length;
  const res = await runCycle(env, wall(7, 14, 35), io);
  assert.equal(io.posts.length, n);
  assert.deepEqual(res.sent, []);
});

test('às 15:05 ninguém recebe nada novo: o admin não tem mais aviso de atraso (sup e gestor já registrados)', { skip: notUtc }, async () => {
  const io = fakeIo();
  await runCycle(env, wall(7, 14, 20), io);
  io.posts.length = 0;
  const res = await runCycle(env, wall(7, 15, 5), io);
  assert.deepEqual(io.posts.map(p => p.email), []);
  assert.deepEqual(res.sent, []);
});

test('rotina pausada não envia', { skip: notUtc }, async () => {
  const io = fakeIo({ routines: [routine({ pausedFrom: '2026-12-01', pausedUntil: null })] });
  const res = await runCycle(env, wall(7, 14, 20), io);
  assert.equal(io.posts.length, 0);
  assert.deepEqual(res.sent, []);
});

test('rotina concluída hoje não envia', { skip: notUtc }, async () => {
  const io = fakeIo({ routines: [routine({ completions: [{ period: '2026-12-07', at: 'x', byUid: 'u_carla' }] })] });
  await runCycle(env, wall(7, 14, 20), io);
  assert.equal(io.posts.length, 0);
});

test('lembrete às 14:00 com prazo 15:00 envia um cartão ao responsável', { skip: notUtc }, async () => {
  const io = fakeIo({ routines: [routine({ dueTime: '15:00' })] });
  const res = await runCycle(env, wall(7, 14, 0), io);
  assert.deepEqual(io.posts.map(p => p.email), ['carla@muffatocombr.onmicrosoft.com']);
  assert.deepEqual(res.sent, ['rt_a|2026-12-07|lembrete']);
  assert.match(JSON.stringify(io.posts[0].card), /Vence em 1 hora/);
});

test('lembrete de rotina do setor inteiro vai a quem executa no setor (sem supervisor e gestor), sem repetir', { skip: notUtc }, async () => {
  const io = fakeIo({ routines: [routine({ dueTime: '15:00', wholeSector: true })] });
  await runCycle(env, wall(7, 14, 0), io);
  assert.deepEqual(io.posts.map(p => p.email).sort(),
    ['carla@muffatocombr.onmicrosoft.com', 'rui@muffatocombr.onmicrosoft.com']);
});

test('falha no webhook não grava a chave e tenta de novo; quem já recebeu não recebe de novo', { skip: notUtc }, async () => {
  let fail = true;
  const io = fakeIo({ hookStatus: b => (fail && b.email === 'gina@muffatocombr.onmicrosoft.com' ? 500 : 202) });
  const r1 = await runCycle(env, wall(7, 14, 20), io);
  assert.deepEqual(r1.sent, ['rt_a|2026-12-07|sup']);
  assert.equal(io.avisos.sent['rt_a|2026-12-07|gestor'], undefined);
  fail = false;
  io.posts.length = 0;
  const r2 = await runCycle(env, wall(7, 14, 35), io);
  assert.deepEqual(io.posts.map(p => p.email), ['gina@muffatocombr.onmicrosoft.com']);
  assert.deepEqual(r2.sent, ['rt_a|2026-12-07|gestor']);
});

test('nível sem destinatários grava a chave e conta em skipped', { skip: notUtc }, async () => {
  const io = fakeIo({ routines: [routine({ sector: 'pa' })] });
  const r1 = await runCycle(env, wall(7, 14, 20), io);
  assert.equal(io.posts.length, 0);
  assert.equal(r1.skipped, 2);
  assert.ok(io.avisos.sent['rt_a|2026-12-07|sup']);
  const r2 = await runCycle(env, wall(7, 14, 35), io);
  assert.equal(r2.skipped, 0);
});

test('pendência de ontem escala uma vez', { skip: notUtc }, async () => {
  const io = fakeIo({ routines: [routine({ createdAt: '2026-12-01T08:00:00.000Z', completions: [
    { period: '2026-12-01' }, { period: '2026-12-02' }, { period: '2026-12-03' }, { period: '2026-12-04' },
    { period: '2026-12-05' }, { period: '2026-12-06' }] })] });
  const r1 = await runCycle(env, wall(8, 9, 0), io);
  assert.deepEqual(io.posts.map(p => p.email).sort(), ['gina@muffatocombr.onmicrosoft.com', 'pedro@muffatocombr.onmicrosoft.com']);
  assert.deepEqual(r1.sent.filter(k => !k.startsWith('resumo:') && !k.startsWith('cabeca|')).sort(), ['rt_a|2026-12-07|gestor', 'rt_a|2026-12-07|sup']);
  assert.match(JSON.stringify(io.posts.find(p => p.email === 'gina@muffatocombr.onmicrosoft.com').card), /ontem, 12:00/);
  const n = io.posts.length;
  await runCycle(env, wall(8, 9, 15), io);
  assert.equal(io.posts.length, n);
});

test('chaves antigas são removidas, as recentes ficam', { skip: notUtc }, async () => {
  const io = fakeIo({ routines: [], avisos: { sent: {
    'rt_z|2026-09-01|sup': '2026-09-01T15:00:00.000Z',
    'rt_z|2026-12-01|sup': '2026-12-01T15:00:00.000Z',
  } } });
  await runCycle(env, wall(7, 14, 20), io);
  assert.deepEqual(Object.keys(io.avisos.sent).filter(k => !k.startsWith('purga|')), ['rt_z|2026-12-01|sup']);
});

test('fromFs(toFs(x)) devolve x', () => {
  const x = { a: 1, b: 2.5, c: 'txt', d: true, e: false, f: null, g: [1, 'x', { h: [null, { i: -3 }] }], j: {}, k: [] };
  assert.deepEqual(fromFs(toFs(x)), x);
  for (const v of [0, 7, -1.25, 'a', true, null, [], [[1]]]) assert.deepEqual(fromFs(toFs(v)), v);
  assert.deepEqual(toFs(3), { integerValue: '3' });
  assert.equal(fromFs({ timestampValue: '2026-12-07T10:00:00Z' }), '2026-12-07T10:00:00Z');
});

const day = 864e5;
const isoDaysAgo = (now, n) => new Date(now.getTime() + 3 * 3600e3 - n * day).toISOString();

test('purgeEvidence às 03:10 apaga só o full de 91 dias e não roda de novo no mesmo dia', { skip: notUtc }, async () => {
  const now = wall(7, 3, 10);
  const evDocs = [
    { id: 'crediffato-ev-velho', createdAt: isoDaysAgo(now, 91), data: { createdAt: isoDaysAgo(now, 91), full: 'data:image/webp;base64,AAA', thumb: 'T' } },
    { id: 'crediffato-ev-novo', createdAt: isoDaysAgo(now, 89), data: { createdAt: isoDaysAgo(now, 89), full: 'data:image/webp;base64,BBB', thumb: 'T' } },
    { id: 'crediffato-ev-jafeito', createdAt: isoDaysAgo(now, 120), data: { createdAt: isoDaysAgo(now, 120), full: null, thumb: 'T' } },
  ];
  const io = fakeIo({ routines: [], evDocs });
  const r1 = await purgeEvidence(env, now, io);
  assert.equal(r1.ran, true);
  assert.deepEqual(io.patches.map(p => p.id), ['crediffato-ev-velho']);
  assert.deepEqual(io.patches[0].body, { fields: { full: { nullValue: null } } });
  assert.ok(io.avisos.sent['purga|2026-12-07']);
  const r2 = await purgeEvidence(env, wall(7, 9, 0), io);
  assert.equal(r2.ran, false);
  assert.equal(io.queries.length, 1);
});

test('runCycle purga só no primeiro ciclo depois das 03:00', { skip: notUtc }, async () => {
  const now = wall(7, 3, 10);
  const evDocs = [{ id: 'crediffato-ev-velho', createdAt: isoDaysAgo(now, 91), data: { createdAt: isoDaysAgo(now, 91), full: 'F', thumb: 'T' } }];
  const io = fakeIo({ routines: [], evDocs });
  await runCycle(env, wall(7, 2, 50), io);
  assert.equal(io.queries.length, 0);
  await runCycle(env, now, io);
  assert.equal(io.queries.length, 1);
  assert.equal(io.patches.length, 1);
  await runCycle(env, wall(7, 3, 25), io);
  assert.equal(io.queries.length, 1);
  assert.equal(io.avisoPatches, 1);
});

test('cardFor: Adaptive Card 1.4 com botão para a rotina', { skip: notUtc }, () => {
  const r = { ...routine(), assigneeName: 'Carla Souza', sectorLabel: 'Qualidade' };
  const occ = { period: '2026-12-07', dueAt: wall(7, 12, 0), lateMin: 20 };
  const c = cardFor('sup', r, occ, { email: 'pedro@x.com', name: 'Pedro Alves' }, 'https://b.example/board/', wall(7, 12, 20));
  assert.equal(c.type, 'AdaptiveCard');
  assert.equal(c.version, '1.4');
  assert.equal(c.$schema, 'http://adaptivecards.io/schemas/adaptive-card.json');
  const s = JSON.stringify(c);
  assert.match(s, /"Em atraso"/);
  assert.match(s, /Auditoria de 10 atendimentos/);
  assert.match(s, /Carla Souza/);
  assert.match(s, /hoje, 12:00/);
  assert.match(s, /Gestor às 13:30/);
  assert.deepEqual(c.actions, [{ type: 'Action.OpenUrl', title: 'Abrir no board', url: 'https://b.example/board/#rotina=rt_a' }]);

  const g = JSON.stringify(cardFor('gestor', r, { ...occ, lateMin: 90 }, {}, 'u/', wall(7, 13, 30)));
  assert.match(g, /Em atraso há 1h30/);
  assert.match(g, /Já avisados/);
  assert.match(g, /Supervisor/);
  const l = JSON.stringify(cardFor('lembrete', { ...r, dueTime: '15:00' }, { period: '2026-12-07', dueAt: wall(7, 15, 0) }, {}, 'u/', wall(7, 14, 0)));
  assert.match(l, /Vence em 1 hora/);
  assert.match(l, /hoje, 15:00/);
  const l30 = JSON.stringify(cardFor('lembrete', { ...r, remindBeforeMin: 30 }, { period: '2026-12-07', dueAt: wall(7, 15, 0) }, {}, 'u/'));
  assert.match(l30, /Vence em 30 min/);
});

test('/verifica: token errado dá 401', async () => {
  const io = fakeIo();
  const res = await handleRequest(new Request('https://w.example/verifica?token=errado&email=n@x.com'), env, io);
  assert.equal(res.status, 401);
  assert.equal(io.calls.length, 0);
});

test('/verifica: entra, lê, manda cartão de teste e não devolve segredos', async () => {
  const io = fakeIo({ routines: [routine(), routine({ id: 'rt_b' })] });
  const res = await handleRequest(new Request('https://w.example/verifica?token=segredo&email=n@x.com'), env, io);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.login, true);
  assert.equal(body.leitura, true);
  assert.equal(body.teams, true);
  assert.equal(body.rotinas, 2);
  assert.deepEqual(io.posts.map(p => p.email), ['n@x.com', 'n@x.com', 'n@x.com']);
  assert.equal(io.posts[0].card.type, 'AdaptiveCard');
  assert.match(JSON.stringify(io.posts[1].card), /Exemplo: Auditoria/);
  assert.match(JSON.stringify(io.posts[2].card), /Exemplo: Revisar scripts/);
  assert.equal(io.summaries.length, 1, 'e um exemplo do resumo do dia');
  const txt = JSON.stringify(body);
  for (const s of ['senha', 'tok', HOOK, 'segredo']) assert.ok(!txt.includes(s), 'vazou ' + s);
});

test('/verifica: senha errada dá login false e não tenta o resto', async () => {
  const io = fakeIo();
  const res = await handleRequest(new Request('https://w.example/verifica?token=segredo&email=n@x.com'),
    { ...env, ROBO_SENHA: 'outra' }, io);
  const body = await res.json();
  assert.equal(body.login, false);
  assert.equal(body.leitura, false);
  assert.equal(body.teams, false);
  assert.equal(io.posts.length, 0);
});

test('outras rotas dão 404', async () => {
  const res = await handleRequest(new Request('https://w.example/'), env, fakeIo());
  assert.equal(res.status, 404);
});

test('export default tem fetch e scheduled', () => {
  assert.equal(typeof worker.fetch, 'function');
  assert.equal(typeof worker.scheduled, 'function');
});

test('dist/worker.js está atualizado com o build', () => {
  const committed = readFileSync(new URL('../cloudflare-worker-rotinas/dist/worker.js', import.meta.url), 'utf8');
  assert.equal(committed, build());
  assert.doesNotMatch(committed, /^\s*import\s/m);
});

test('dist/worker.js: exporta {fetch, scheduled} e se comporta igual', { skip: notUtc }, async () => {
  assert.equal(typeof dist.default.fetch, 'function');
  assert.equal(typeof dist.default.scheduled, 'function');
  const a = fakeIo(), b = fakeIo();
  const ra = await runCycle(env, wall(7, 14, 20), a);
  const rb = await dist.runCycle(env, wall(7, 14, 20), b);
  assert.deepEqual(rb, ra);
  assert.deepEqual(b.posts, a.posts);
  const r = { ...routine(), assigneeName: 'Carla', sectorLabel: 'Qualidade' };
  const occ = { period: '2026-12-07', dueAt: wall(7, 12, 0), lateMin: 90 };
  assert.deepEqual(dist.cardFor('gestor', r, occ, {}, 'u/', wall(7, 13, 30)), cardFor('gestor', r, occ, {}, 'u/', wall(7, 13, 30)));
});

test('/verifica testa gravação (só verificadoEm) e consulta', async () => {
  const io = fakeIo({ avisos: { sent: { 'rt_x|2026-12-01|sup': '2026-12-01T15:00:00.000Z' } } });
  const res = await handleRequest(new Request('https://w.example/verifica?token=segredo&email=n@x.com'), env, io);
  const body = await res.json();
  assert.equal(body.gravacao, true);
  assert.equal(body.consulta, true);
  assert.deepEqual(io.avisos.sent, { 'rt_x|2026-12-01|sup': '2026-12-01T15:00:00.000Z' });
  assert.ok(io.avisos.verificadoEm);
});

test('/verifica acusa gravação e consulta negadas', async () => {
  const io = fakeIo({ writeStatus: 403, queryStatus: 403 });
  const body = await (await handleRequest(new Request('https://w.example/verifica?token=segredo&email=n@x.com'), env, io)).json();
  assert.equal(body.login, true);
  assert.equal(body.leitura, true);
  assert.equal(body.gravacao, false);
  assert.equal(body.consulta, false);
  assert.equal(body.teams, true);
  assert.ok(body.erros.some(e => /PERMISSION_DENIED/.test(e)));
});

test('erro no meio do ciclo ainda grava o que já foi enviado', { skip: notUtc }, async () => {
  const io = fakeIo({ routines: [routine(), routine({ id: 'rt_bad', dueTime: 5 })] });
  await assert.rejects(runCycle(env, wall(7, 14, 20), io));
  assert.deepEqual(Object.keys(io.avisos.sent).filter(k => k.startsWith('rt_a|')).sort(),
    ['rt_a|2026-12-07|gestor', 'rt_a|2026-12-07|sup']);
  io.posts.length = 0;
  await assert.rejects(runCycle(env, wall(7, 14, 35), io));
  assert.equal(io.posts.length, 0);
});

test('rotina com dado estragado não cala as outras', { skip: notUtc }, async () => {
  const io = fakeIo({ routines: [routine({ id: 'rt_bad', dueTime: 5 }), routine()] });
  await assert.rejects(runCycle(env, wall(7, 14, 20), io));
  assert.ok(Object.keys(io.avisos.sent).some(k => k.startsWith('rt_a|')));
});

test('orçamento de subrequisições: mais de 50 destinatários saem em dois ciclos, sem repetir', { skip: notUtc }, async () => {
  const many = Array.from({ length: 60 }, (_, i) => ({ uid: 'u' + i, email: `p${i}@x.com`, name: 'P' + i, role: 'operador', assignedAreas: ['ql'] }));
  const io = fakeIo({ routines: [routine({ dueTime: '15:00', wholeSector: true, assigneeUid: 'u0' })], dir: many });
  const r1 = await runCycle(env, wall(7, 14, 0), io);
  assert.ok(io.calls.length <= 40, 'chamadas no 1º ciclo: ' + io.calls.length);
  assert.equal(r1.subrequests, io.calls.length);
  assert.equal(io.posts.length, 40 - 4); // login + 2 leituras + gravação final
  assert.ok(r1.deferred > 0);
  assert.deepEqual(r1.sent, []);
  assert.equal(io.avisoPatches, 1);
  assert.equal(io.queries.length, 0); // sem orçamento, nada de purga
  const first = io.calls.length;
  const r2 = await runCycle(env, wall(7, 14, 15), io);
  assert.ok(io.calls.length - first <= 40);
  const emails = io.posts.map(p => p.email);
  assert.equal(emails.length, 60);
  assert.equal(new Set(emails).size, 60);
  assert.deepEqual(r2.sent, ['rt_a|2026-12-07|lembrete']);
  assert.deepEqual(Object.keys(io.avisos.sent).filter(k => k.startsWith('rt_a|')), ['rt_a|2026-12-07|lembrete']);
  await runCycle(env, wall(7, 14, 30), io);
  assert.equal(io.posts.length, 60);
});

test('purga em páginas de 50: só marca o dia quando a página vem incompleta', { skip: notUtc }, async () => {
  const now = wall(7, 3, 10);
  const evDocs = Array.from({ length: 60 }, (_, i) => {
    const c = isoDaysAgo(now, 100 + i);
    return { id: 'crediffato-ev-' + i, createdAt: c, data: { createdAt: c, full: 'F', thumb: 'T' } };
  });
  const io = fakeIo({ routines: [], evDocs });
  const r1 = await purgeEvidence(env, now, io);
  assert.equal(r1.purged, 50);
  assert.equal(r1.done, false);
  assert.equal(io.avisos.sent['purga|2026-12-07'], undefined);
  assert.ok(io.avisos.purgaAte);
  const r2 = await purgeEvidence(env, wall(7, 3, 25), io);
  assert.equal(r2.purged, 10);
  assert.equal(r2.done, true);
  assert.ok(io.avisos.sent['purga|2026-12-07']);
  assert.equal(new Set(io.patches.map(p => p.id)).size, 60);
  assert.equal(io.patches.length, 60);
});

// ---------- verifica() e acao.mjs (GitHub Actions) ----------

test('verifica() exportada devolve o mesmo que o /verifica', async () => {
  const a = fakeIo({ routines: [routine(), routine({ id: 'rt_b' })] });
  const b = fakeIo({ routines: [routine(), routine({ id: 'rt_b' })] });
  const direto = await verifica(env, a, 'n@x.com');
  const http = await (await handleRequest(new Request('https://w.example/verifica?token=segredo&email=n@x.com'), env, b)).json();
  assert.deepEqual(direto, http);
  assert.equal(direto.rotinas, 2);
  for (const k of ['login', 'leitura', 'gravacao', 'consulta', 'teams']) assert.equal(direto[k], true, k);
  assert.deepEqual(a.posts.map(p => p.email), ['n@x.com', 'n@x.com', 'n@x.com']);
});

test('verifica() sem e-mail acusa teams false', async () => {
  const out = await verifica(env, fakeIo(), '  ');
  assert.equal(out.leitura, true);
  assert.equal(out.teams, false);
  assert.ok(out.erros.some(e => /^teams:/.test(e)));
});

function capture() {
  const lines = [];
  return { lines, log: (...a) => lines.push(a.join(' ')), text: () => lines.join('\n') };
}

test('acao verifica: imprime o JSON, sai 0 com tudo true e não imprime segredos', async () => {
  const io = fakeIo();
  const out = capture();
  const code = await acao(['verifica', 'n@x.com'], env, io, { log: out.log, error: out.log, tzOffset: 0 });
  assert.equal(code, 0);
  const body = JSON.parse(out.lines.find(l => l.trim().startsWith('{')));
  assert.equal(body.teams, true);
  for (const s of ['senha', 'tok', HOOK, 'robo@x.com']) assert.ok(!out.text().includes(s), 'vazou ' + s);
});

test('acao verifica: sai 1 se alguma checagem falhar', async () => {
  const out = capture();
  const code = await acao(['verifica', 'n@x.com'], env, fakeIo({ writeStatus: 403 }), { log: out.log, error: out.log, tzOffset: 0 });
  assert.equal(code, 1);
  assert.match(out.text(), /"gravacao":false/);
});

test('acao: segredo faltando sai 1 e diz o nome, sem chamar a rede', async () => {
  const io = fakeIo();
  const out = capture();
  const code = await acao(['verifica', 'n@x.com'], { ...env, ROBO_SENHA: '' }, io, { log: out.log, error: out.log, tzOffset: 0 });
  assert.equal(code, 1);
  assert.match(out.text(), /ROBO_SENHA/);
  assert.equal(io.calls.length, 0);
});

test('acao: fuso diferente de UTC sai 1 sem chamar a rede', async () => {
  const io = fakeIo();
  const out = capture();
  const code = await acao(['ciclo'], env, io, { log: out.log, error: out.log, tzOffset: 180 });
  assert.equal(code, 1);
  assert.match(out.text(), /TZ=UTC/);
  assert.equal(io.calls.length, 0);
});

test('acao: modo desconhecido sai 1', async () => {
  const out = capture();
  assert.equal(await acao(['xyz'], env, fakeIo(), { log: out.log, error: out.log, tzOffset: 0 }), 1);
});

test('acao ciclo: orçamento maior que o do Worker manda os 60 avisos de uma vez', { skip: notUtc }, async () => {
  const many = Array.from({ length: 60 }, (_, i) => ({ uid: 'u' + i, email: `p${i}@x.com`, name: 'P' + i, role: 'operador', assignedAreas: ['ql'] }));
  const io = fakeIo({ routines: [routine({ dueTime: '15:00', wholeSector: true, assigneeUid: 'u0' })], dir: many });
  const out = capture();
  const code = await acao(['ciclo'], env, io, { log: out.log, error: out.log, tzOffset: 0, now: wall(7, 14, 0) });
  assert.equal(code, 0);
  assert.equal(io.posts.length, 60);
  const res = JSON.parse(out.lines.find(l => l.trim().startsWith('{')));
  assert.equal(res.deferred, 0);
  assert.deepEqual(res.sent, ['rt_a|2026-12-07|lembrete']);
  assert.ok(res.subrequests > 40);
});

test('acao ciclo: erro no ciclo sai 1', { skip: notUtc }, async () => {
  const out = capture();
  const code = await acao(['ciclo'], { ...env, ROBO_SENHA: 'outra' }, fakeIo(), { log: out.log, error: out.log, tzOffset: 0, now: wall(7, 14, 0) });
  assert.equal(code, 1);
  assert.match(out.text(), /INVALID_PASSWORD/);
  assert.ok(!out.text().includes('outra'));
});

test('e-mail do Teams: campo do cadastro tem prioridade; senão início do e-mail + domínio da empresa', async () => {
  const { teamsEmailFor } = await import('../cloudflare-worker-rotinas/worker.js');
  const dir = [{ uid: 'a', email: 'Pessoa.A@empresa.com.br', teamsEmail: 'pa.teams@muffatocombr.onmicrosoft.com' }, { uid: 'b', email: 'pessoa.b@empresa.com.br' }];
  assert.equal(teamsEmailFor({ uid: 'a', email: 'pessoa.a@empresa.com.br' }, dir), 'pa.teams@muffatocombr.onmicrosoft.com');
  assert.equal(teamsEmailFor({ uid: 'b' }, dir), 'pessoa.b@muffatocombr.onmicrosoft.com');
  assert.equal(teamsEmailFor({ email: 'Fulano@gmail.com' }, []), 'fulano@muffatocombr.onmicrosoft.com');
  assert.equal(teamsEmailFor({}, []), '');
});

// ---------- demandas do board ----------

const demandBoard = (extra = {}) => ({
  customItems: [{ id: 'Nabc', area: 'ql', sev: 'alta', title: 'Revisar scripts de cobrança', status: 'aberto', custom: true }],
  stages: { Nabc: 'board' }, assignees: { Nabc: 'Carla@X.com' }, dueDates: { Nabc: '2026-12-08' }, dueTimes: { Nabc: '15:00' },
  statuses: {}, ...extra,
});
const emails = io => io.posts.map(p => p.email);
const txt = (io, i) => JSON.stringify(io.posts[i].card);

test('demanda: responsável recebe 1 h antes, 30 min antes e no prazo; atraso sobe pela hierarquia', { skip: notUtc }, async () => {
  const io = fakeIo({ routines: [], board: demandBoard() });
  await runCycle(env, wall(8, 13, 55), io);
  assert.equal(io.posts.length, 0, 'antes de 1 h antes não sai nada');
  await runCycle(env, wall(8, 14, 5), io);
  assert.deepEqual(emails(io), ['carla@muffatocombr.onmicrosoft.com']);
  assert.match(txt(io, 0), /Vence em 1 hora/); assert.match(txt(io, 0), /Revisar scripts de cobrança/); assert.match(txt(io, 0), /Qualidade/);
  await runCycle(env, wall(8, 14, 20), io);
  assert.equal(io.posts.length, 1, 'não repete dentro do mesmo intervalo');
  await runCycle(env, wall(8, 14, 32), io);
  assert.match(txt(io, 1), /Vence em 30 min/);
  await runCycle(env, wall(8, 15, 2), io);
  const agora = io.posts.slice(2).map((p, i) => ({ to: p.email, t: txt(io, i + 2) }));
  assert.ok(agora.some(x => x.to === 'carla@muffatocombr.onmicrosoft.com' && /Vence agora/.test(x.t)), 'responsável: vence agora');
  assert.ok(agora.some(x => x.to === 'pedro@muffatocombr.onmicrosoft.com' && /Em atraso/.test(x.t)), 'supervisor do setor: atraso');
  assert.equal(io.posts.length, 4);
  await runCycle(env, wall(8, 16, 35), io);
  assert.ok(io.posts.slice(4).some(p => p.email === 'gina@muffatocombr.onmicrosoft.com' && /Em atraso há 1h3/.test(JSON.stringify(p.card))), 'gestor às 16:30');
  await runCycle(env, wall(8, 18, 5), io);
  assert.equal(io.posts.length, 5, 'depois do gestor não há mais aviso: o admin recebe só o resumo');
  const n = io.posts.length;
  await runCycle(env, wall(8, 18, 20), io);
  assert.equal(io.posts.length, n, 'nada se repete');
  await runCycle(env, wall(16, 9, 0), io);
  assert.equal(io.posts.length, n, 'depois de 7 dias para de escalar');
});

test('demanda com vários responsáveis: o aviso prévio vai para todos os escolhidos', { skip: notUtc }, async () => {
  const io = fakeIo({ routines: [], board: demandBoard({ assignees: { Nabc: 'carla@x.com, Rui@X.com' } }) });
  await runCycle(env, wall(8, 14, 5), io);
  assert.deepEqual(emails(io).sort(), ['carla@muffatocombr.onmicrosoft.com', 'rui@muffatocombr.onmicrosoft.com']);
  assert.match(txt(io, 0), /Carla Souza, Rui/);
});

test('demanda: sem hora usa 18:00; concluída, backlog, sem responsável (lembrete) ou prazo antigo não avisam', { skip: notUtc }, async () => {
  const semHora = fakeIo({ routines: [], board: demandBoard({ dueTimes: {} }) });
  await runCycle(env, wall(8, 17, 10), semHora);
  assert.match(txt(semHora, 0), /Vence em 1 hora/);
  for (const board of [
    demandBoard({ statuses: { Nabc: 'concluido' } }),
    demandBoard({ stages: { Nabc: 'backlog' } }),
    demandBoard({ dueDates: { Nabc: '2026-11-20' } }),
  ]) {
    const io = fakeIo({ routines: [], board });
    await runCycle(env, wall(8, 14, 10), io);
    assert.equal(io.posts.length, 0);
  }
  const semResp = fakeIo({ routines: [], board: demandBoard({ assignees: { Nabc: '' } }) });
  await runCycle(env, wall(8, 14, 10), semResp);
  assert.equal(semResp.posts.length, 0, 'sem responsável não há para quem mandar o lembrete');
  await runCycle(env, wall(8, 16, 0), semResp);
  assert.deepEqual(emails(semResp), ['pedro@muffatocombr.onmicrosoft.com'], 'a hierarquia ainda é avisada do atraso');
});

test('demanda: item fixo do código também avisa; e-mail do Teams do cadastro tem prioridade', { skip: notUtc }, async () => {
  const dir = directory.map(u => u.uid === 'u_carla' ? { ...u, teamsEmail: 'csouza@muffatocombr.onmicrosoft.com' } : u);
  const io = fakeIo({ routines: [], dir, board: { customItems: [], stages: {}, assignees: { '1.4': 'carla@x.com' }, dueDates: { '1.4': '2026-12-08' }, dueTimes: { '1.4': '10:00' }, statuses: {} } });
  await runCycle(env, wall(8, 9, 10), io);
  assert.deepEqual(emails(io), ['csouza@muffatocombr.onmicrosoft.com']);
  assert.match(txt(io, 0), /Amostragem por Operador/);
});

// ---------- resumo do dia por setor ----------

const resumoBoard = () => demandBoard({
  customItems: [
    { id: 'N1', area: 'ql', sev: 'alta', title: 'Revisar scripts de cobrança', status: 'aberto', custom: true },
    { id: 'N2', area: 'ql', sev: 'media', title: 'Atrasada de ontem', status: 'aberto', custom: true },
    { id: 'N3', area: 'op', sev: 'media', title: 'Demanda de Operações', status: 'aberto', custom: true },
  ],
  stages: { N1: 'board', N2: 'board', N3: 'board' }, assignees: { N1: 'carla@x.com', N2: 'rui@x.com', N3: 'sam@x.com' },
  dueDates: { N1: '2026-12-08', N2: '2026-12-07', N3: '2026-12-08' }, dueTimes: { N1: '15:00' },
});
const resumos = io => io.summaries.map(b => ({ to: b.email, t: JSON.stringify(b.card) }));

test('resumo do dia: seg a sex às 08:00, para os colaboradores do setor e para os admins, sem repetir', { skip: notUtc }, async () => {
  const dir = [...directory, { uid: 'u_sam2', email: 'sam2@x.com', name: 'Sam Dois', role: 'operador', assignedAreas: ['op'] }];
  const io = fakeIo({ routines: [routine({ dueTime: '12:00', completions: [{ period: '2026-12-07' }] })], dir, board: resumoBoard() });
  await runCycle(env, wall(8, 7, 55), io);
  assert.equal(io.summaries.length, 0, 'antes das 08:00 não sai');
  await runCycle(env, wall(8, 8, 5), io);
  const q = resumos(io).filter(x => /Qualidade/.test(x.t));
  assert.deepEqual(q.map(x => x.to).sort(), ['ana@muffatocombr.onmicrosoft.com', 'carla@muffatocombr.onmicrosoft.com', 'gina@muffatocombr.onmicrosoft.com', 'pedro@muffatocombr.onmicrosoft.com', 'rui@muffatocombr.onmicrosoft.com'], 'colaboradores do setor mais o admin; sem desativado nem gente de outro setor');
  assert.match(q[0].t, /às 08:00/, 'o rodapé diz 08:00');
  assert.match(q[0].t, /Revisar scripts de cobrança/); assert.match(q[0].t, /15:00/);
  assert.match(q[0].t, /Atrasada de ontem/); assert.match(q[0].t, /DEMANDAS ATRASADAS/);
  assert.doesNotMatch(q[0].t, /Demanda de Operações/, 'demanda de outro setor não aparece');
  assert.match(q[0].t, /ROTINAS DE HOJE/); assert.match(q[0].t, /Auditoria de 10 atendimentos/); assert.match(q[0].t, /Carla Souza/);
  const n = io.summaries.length;
  await runCycle(env, wall(8, 8, 40), io);
  await runCycle(env, wall(8, 11, 30), io);
  assert.equal(io.summaries.length, n, 'uma vez por dia');
  await runCycle(env, wall(9, 8, 5), io);
  assert.ok(io.summaries.length > n, 'no dia seguinte sai de novo');
});

test('resumo do dia: fim de semana não recebe; setor sem nada para o dia não recebe; atrasado robô ainda manda até as 12:00', { skip: notUtc }, async () => {
  const sab = fakeIo({ routines: [], board: resumoBoard() });
  await runCycle(env, wall(12, 8, 10), sab);   // 12/12/2026 é sábado
  await runCycle(env, wall(13, 10, 0), sab);   // domingo
  assert.equal(sab.summaries.length, 0);
  const vazio = fakeIo({ routines: [], board: demandBoard({ customItems: [], dueDates: {}, assignees: {}, stages: {} }) });
  await runCycle(env, wall(8, 8, 10), vazio);
  assert.equal(vazio.summaries.length, 0);
  const tarde = fakeIo({ routines: [], board: resumoBoard() });
  await runCycle(env, wall(8, 11, 50), tarde);
  assert.ok(tarde.summaries.length > 0, 'robô atrasado, mas ainda antes das 12:00');
  const fora = fakeIo({ routines: [], board: resumoBoard() });
  await runCycle(env, wall(8, 12, 5), fora);
  assert.equal(fora.summaries.length, 0, 'depois das 12:00 não manda mais');
});

// ---------- relatório de atrasos do dia anterior para o Head ----------
const HEAD = 'head@muffatocombr.onmicrosoft.com';
const lateRoutineBoard = () => demandBoard({ customItems: [], dueDates: {}, assignees: {}, stages: {} });
const doneYesterday = () => routine({ dueTime: '12:00', completions: [{ period: '2026-12-07' }] });

test('Head: às 08:00 recebe a lista do que atrasou ontem, por setor, uma vez por dia', { skip: notUtc }, async () => {
  const io = fakeIo({ routines: [routine({ dueTime: '12:00', createdAt: '2026-12-01T08:00:00.000Z', completions: [{ period: '2026-12-01' }, { period: '2026-12-02' }, { period: '2026-12-03' }, { period: '2026-12-04' }, { period: '2026-12-05' }, { period: '2026-12-06' }] })], board: lateRoutineBoard() });
  await runCycle(env, wall(8, 7, 55), io);
  assert.equal(io.heads.length, 0, 'antes das 08:00 não sai');
  await runCycle(env, wall(8, 8, 5), io);
  assert.equal(io.heads.length, 1);
  assert.equal(io.heads[0].email, HEAD);
  const t = JSON.stringify(io.heads[0].card);
  assert.match(t, /Atrasos de ontem/); assert.match(t, /QUALIDADE · 1/); assert.match(t, /Auditoria de 10 atendimentos/); assert.match(t, /Carla Souza/);
  await runCycle(env, wall(8, 8, 40), io);
  await runCycle(env, wall(8, 11, 30), io);
  assert.equal(io.heads.length, 1, 'uma vez por dia');
  assert.equal(io.posts.some(p => p.email === HEAD), false, 'o Head não entra nos avisos comuns');
});

test('Head: sem atraso recebe a mensagem de sucesso; na segunda, a de sexta a domingo', { skip: notUtc }, async () => {
  const io = fakeIo({ routines: [doneYesterday()], board: lateRoutineBoard() });
  await runCycle(env, wall(8, 8, 5), io);
  const t = JSON.stringify(io.heads[0].card);
  assert.match(t, /Operação sem atrasos/); assert.match(t, /Ontem a equipe fechou tudo no prazo: nenhuma rotina ou demanda ficou para trás\. Bom trabalho, time!/);
  const seg = fakeIo({ routines: [routine({ dueTime: '12:00', createdAt: '2026-12-07T08:00:00.000Z', completions: [{ period: '2026-12-11' }, { period: '2026-12-12' }, { period: '2026-12-13' }] })], board: lateRoutineBoard() });
  await runCycle(env, wall(14, 8, 5), seg);   // segunda 14/12: sexta a domingo concluídos
  assert.match(JSON.stringify(seg.heads[0].card), /De sexta a domingo a equipe fechou tudo no prazo: nenhuma rotina ou demanda ficou para trás\./);
});

test('Head: fim de semana não recebe', { skip: notUtc }, async () => {
  const io = fakeIo({ routines: [], board: lateRoutineBoard() });
  await runCycle(env, wall(12, 8, 10), io);
  await runCycle(env, wall(13, 9, 0), io);
  assert.equal(io.heads.length, 0);
});

// ---------- rotinas abertas (semanal de um dia, mensal) e diária por dia da semana ----------
const semanalSexta = () => routine({ frequency: 'semanal', schedule: { mode: 'semanal', weekdays: [5] }, dueTime: '18:00', createdAt: '2026-12-07T08:00:00.000Z' });
const semDemandas = () => demandBoard({ customItems: [], dueDates: {}, assignees: {}, stages: {} });

test('semanal de sexta: sem lembrete de segunda a quinta; o lembrete de 1 h antes sai na sexta', { skip: notUtc }, async () => {
  const io = fakeIo({ routines: [semanalSexta()], board: semDemandas() });
  await runCycle(env, wall(9, 17, 5), io);    // quarta
  assert.equal(io.posts.length, 0, 'quarta: nada');
  await runCycle(env, wall(11, 17, 5), io);   // sexta, 55 min antes
  assert.deepEqual(io.posts.map(p => p.email), ['carla@muffatocombr.onmicrosoft.com']);
  assert.match(JSON.stringify(io.posts[0].card), /Vence em/);
});

test('resumo das 08:00 lista a rotina aberta com a data do vencimento', { skip: notUtc }, async () => {
  const io = fakeIo({ routines: [semanalSexta()], board: semDemandas() });
  await runCycle(env, wall(8, 8, 5), io);     // terça
  const q = resumos(io).filter(x => /Qualidade/.test(x.t));
  assert.ok(q.length > 0);
  assert.match(q[0].t, /ROTINAS ABERTAS/); assert.doesNotMatch(q[0].t, /ROTINAS DE HOJE/); assert.match(q[0].t, /Auditoria de 10 atendimentos/); assert.match(q[0].t, /11\/12/);
});

test('diária antiga (segunda a sexta): no domingo não há resumo, lembrete nem atraso', { skip: notUtc }, async () => {
  const io = fakeIo({ routines: [routine({ dueTime: '12:00', schedule: { mode: 'diaria' }, createdAt: '2026-12-01T08:00:00.000Z', completions: ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04'].map(period => ({ period })) })], board: semDemandas() });
  await runCycle(env, wall(6, 11, 5), io);    // domingo, 55 min antes do prazo
  await runCycle(env, wall(6, 13, 0), io);    // domingo, depois do prazo
  assert.equal(io.posts.length, 0);
  assert.equal(io.summaries.length, 0);
});
