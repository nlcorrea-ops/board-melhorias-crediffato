import { test } from 'node:test';
import assert from 'node:assert/strict';
import { demandKindNow, demandLateDays, demandAlerts, demandKey, DEMANDAS_START } from '../demandas-avisos.js';

const T = (d, h, m = 0) => new Date(2026, 11, d, h, m);

test('janelas do aviso: véspera 09:00, hoje 09:00–18:00, atraso depois das 18:00', () => {
  const due = '2026-12-08';
  assert.equal(demandKindNow(due, T(7, 8, 59)), null);
  assert.equal(demandKindNow(due, T(7, 9)), 'vespera');
  assert.equal(demandKindNow(due, T(8, 8, 59)), 'vespera');
  assert.equal(demandKindNow(due, T(8, 9)), 'hoje');
  assert.equal(demandKindNow(due, T(8, 17, 59)), 'hoje');
  assert.equal(demandKindNow(due, T(8, 18)), 'atraso');
  assert.equal(demandKindNow(due, T(14, 23)), 'atraso');
  assert.equal(demandKindNow(due, T(15, 9)), null);
  assert.equal(demandKindNow('', T(8, 10)), null);
  assert.equal(demandKindNow('2026-11-20', T(8, 10)), null, 'prazo anterior ao início não avisa');
  assert.ok(DEMANDAS_START <= '2026-11-24');
});

test('dias de atraso viram a cada 09:00', () => {
  const due = '2026-12-08';
  assert.equal(demandLateDays(due, T(8, 18)), 0);
  assert.equal(demandLateDays(due, T(9, 8, 59)), 0);
  assert.equal(demandLateDays(due, T(9, 9)), 1);
  assert.equal(demandLateDays(due, T(10, 20)), 2);
});

test('demandAlerts: chave por demanda/prazo/aviso e responsável pelo e-mail do cadastro', () => {
  const board = {
    directory: [{ uid: 'c', email: 'carla@x.com', name: 'Carla' }, { uid: 'd', email: 'dis@x.com', disabled: true }],
    customItems: [{ id: 'N1', title: 'A', area: 'ql', sev: 'alta', status: 'aberto', custom: true },
                  { id: 'N2', title: 'B', area: 'ql', status: 'aberto', custom: true, assignee: 'dis@x.com' }],
    stages: { N1: 'board', N2: 'board' }, assignees: { N1: ' CARLA@x.com ' },
    dueDates: { N1: '2026-12-08', N2: '2026-12-08' }, statuses: {},
  };
  const got = demandAlerts(board, T(8, 10));
  assert.equal(got.length, 2);
  const a = got.find(x => x.id === 'N1');
  assert.equal(a.key, demandKey('N1', '2026-12-08', 'hoje'));
  assert.deepEqual(a.assignee, { uid: 'c', email: 'carla@x.com', name: 'Carla' });
  assert.equal(got.find(x => x.id === 'N2').assignee, null, 'responsável desativado não recebe');
  assert.equal(demandAlerts(board, T(9, 10)).length, 2);
  assert.equal(demandAlerts(null, T(8, 10)).length, 0);
});
