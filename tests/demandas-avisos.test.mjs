import { test } from 'node:test';
import assert from 'node:assert/strict';
import { demandKindsNow, demandDueAt, demandAlerts, demandKey, DEMANDAS_START } from '../demandas-avisos.js';

const T = (d, h, m = 0) => new Date(2026, 11, d, h, m);

test('lembretes a cada 30 min a partir de 1 h antes; hierarquia depois do prazo', () => {
  const due = '2026-12-08', time = '15:00';
  assert.deepEqual(demandKindsNow(due, time, T(8, 13, 59)), []);
  assert.deepEqual(demandKindsNow(due, time, T(8, 14)), ['lembrete0']);
  assert.deepEqual(demandKindsNow(due, time, T(8, 14, 29)), ['lembrete0']);
  assert.deepEqual(demandKindsNow(due, time, T(8, 14, 30)), ['lembrete1']);
  assert.deepEqual(demandKindsNow(due, time, T(8, 14, 59)), ['lembrete1']);
  assert.deepEqual(demandKindsNow(due, time, T(8, 15)), ['lembrete2', 'sup']);
  assert.deepEqual(demandKindsNow(due, time, T(8, 15, 31)), ['sup']);
  assert.deepEqual(demandKindsNow(due, time, T(8, 16, 30)), ['sup', 'gestor']);
  assert.deepEqual(demandKindsNow(due, time, T(8, 18)), ['sup', 'gestor'], 'o admin não recebe mais o aviso de atraso');
  assert.deepEqual(demandKindsNow(due, time, T(15, 15)), [], 'depois de 7 dias para');
  assert.deepEqual(demandKindsNow('', time, T(8, 14)), []);
  assert.deepEqual(demandKindsNow('2026-11-20', time, T(8, 14)), [], 'prazo anterior ao início não avisa');
  assert.ok(DEMANDAS_START <= '2026-11-24');
});

test('hora padrão 18:00', () => {
  assert.equal(demandDueAt('2026-12-08', '').getHours(), 18);
  assert.equal(demandDueAt('2026-12-08', '09:30').getMinutes(), 30);
});

test('demandAlerts: chave por demanda/prazo/aviso e responsável pelo e-mail do cadastro', () => {
  const board = {
    directory: [{ uid: 'c', email: 'carla@x.com', name: 'Carla' }, { uid: 'd', email: 'dis@x.com', disabled: true }],
    customItems: [{ id: 'N1', title: 'A', area: 'ql', sev: 'alta', status: 'aberto', custom: true },
                  { id: 'N2', title: 'B', area: 'ql', status: 'aberto', custom: true, assignee: 'dis@x.com' }],
    stages: { N1: 'board', N2: 'board' }, assignees: { N1: ' CARLA@x.com ' },
    dueDates: { N1: '2026-12-08', N2: '2026-12-08' }, dueTimes: { N1: '15:00' }, statuses: {},
  };
  const got = demandAlerts(board, T(8, 14, 10));
  assert.equal(got.length, 1, 'N2 é 18:00 (sem hora): ainda não entrou na janela');
  const a = got.find(x => x.id === 'N1');
  assert.equal(a.key, demandKey('N1', '2026-12-08', 'lembrete0'));
  assert.deepEqual(a.assignee, { uid: 'c', email: 'carla@x.com', name: 'Carla' });
  assert.equal(a.dueTime, '15:00');
  const n2 = demandAlerts(board, T(8, 17, 10)).find(x => x.id === 'N2');
  assert.equal(n2.dueTime, '18:00');
  assert.equal(n2.assignee, null, 'responsável desativado não recebe');
  assert.equal(demandAlerts(null, T(8, 14)).length, 0);
});
