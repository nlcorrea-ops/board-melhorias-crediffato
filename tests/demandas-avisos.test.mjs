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

// ---------- janela e relatório de atrasos do dia anterior (para o Head) ----------
import { lateWindow, lateReport, summaryDue, RESUMO_HORA } from '../demandas-avisos.js';

const lateBoard = (extra = {}) => ({
  sectors: [{ key: 'op', label: 'Operações' }, { key: 'ql', label: 'Qualidade' }],
  directory: [{ uid: 'c', email: 'carla@x.com', name: 'Carla' }],
  routines: [{ id: 'rt1', title: 'Conferência de caixa', sector: 'ql', assigneeUid: 'c', frequency: 'diaria', schedule: { mode: 'diaria', weekdaysOnly: false },
    dueTime: '12:00', createdAt: '2026-12-01T08:00:00', completions: [] }],
  customItems: [{ id: 'N1', title: 'Régua de cobrança', area: 'op', status: 'aberto', custom: true }],
  stages: { N1: 'board' }, assignees: { N1: 'carla@x.com' }, dueDates: { N1: '2026-12-07' }, dueTimes: { N1: '15:00' }, statuses: {},
  ...extra,
});

test('o resumo sai a partir das 08:00 em dia útil', () => {
  assert.equal(RESUMO_HORA, 8);
  assert.equal(summaryDue(T(8, 7, 59)), false);
  assert.equal(summaryDue(T(8, 8, 0)), true);
  assert.equal(summaryDue(T(11, 8, 0)), true);
  assert.equal(summaryDue(T(11, 12, 0)), false, 'depois das 12:00 só no dia seguinte');
  assert.equal(summaryDue(T(5, 8, 30)), false, 'sábado não recebe');
});

test('lateWindow: terça a sexta = ontem; segunda = sexta a domingo', () => {
  assert.deepEqual(lateWindow(T(8, 8)), { from: '2026-12-07', to: '2026-12-07', label: 'ontem' });
  assert.deepEqual(lateWindow(T(7, 8)), { from: '2026-12-04', to: '2026-12-06', label: 'de sexta a domingo' });
});

test('lateReport: lista por setor (ordem do board) o que venceu ontem e segue pendente', () => {
  const r = lateReport(lateBoard(), T(8, 8));
  assert.equal(r.total, 2);
  assert.equal(r.label, 'ontem');
  assert.deepEqual(r.sectors.map(s => s.key), ['op', 'ql']);
  assert.deepEqual(r.sectors[0].items, [{ kind: 'demanda', id: 'N1', title: 'Régua de cobrança', assigneeName: 'Carla', due: '2026-12-07', dueTime: '15:00' }]);
  assert.deepEqual(r.sectors[1].items, [{ kind: 'rotina', id: 'rt1', title: 'Conferência de caixa', assigneeName: 'Carla', due: '2026-12-07', dueTime: '12:00' }]);
});

test('lateReport: concluído (mesmo tarde) antes das 08:00 não aparece; sem atraso, total 0', () => {
  const b = lateBoard({ statuses: { N1: 'concluido' } });
  b.routines[0].completions = [{ period: '2026-12-07' }];
  const r = lateReport(b, T(8, 8));
  assert.equal(r.total, 0);
  assert.deepEqual(r.sectors, []);
});

test('lateReport: rotina pausada, demanda no backlog e prazo anterior ao início não entram', () => {
  const b = lateBoard({ stages: { N1: 'backlog' } });
  b.routines[0].pausedFrom = '2026-12-01';
  assert.equal(lateReport(b, T(8, 8)).total, 0);
  const antigo = lateBoard({ dueDates: { N1: '2026-11-22' } });
  antigo.routines[0].createdAt = '2026-11-01T08:00:00';
  assert.equal(lateReport(antigo, new Date(2026, 10, 23, 8, 0)).total, 0, 'segunda 23/11: sexta a domingo são anteriores ao início dos avisos');
});

test('lateReport: na segunda junta sexta, sábado e domingo', () => {
  const b = lateBoard({ dueDates: { N1: '2026-12-05' } });
  const r = lateReport(b, T(7, 8));
  assert.equal(r.label, 'de sexta a domingo');
  const rot = r.sectors.find(s => s.key === 'ql').items.map(i => i.due);
  assert.deepEqual(rot, ['2026-12-04', '2026-12-05', '2026-12-06']);
  assert.equal(r.total, 4);
  assert.equal(lateReport(null, T(8, 8)).total, 0);
});
