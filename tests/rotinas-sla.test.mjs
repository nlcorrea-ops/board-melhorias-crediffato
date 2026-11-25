import { test } from 'node:test';
import assert from 'node:assert/strict';
import { iso, parseIso, addDays } from '../rotinas-agenda.js';
import {
  SLA_START, normalizeRoutine, dueAt, isPaused, occurrenceState, hangingOccurrences,
  todayOccurrence, escalationLevelsReached, reminderDue, recipients, alertKey, setWallClockOffset,
  pruneCompletions, alertsForUser, daysUntil, periodGroups,
} from '../rotinas-sla.js';

const now = new Date(2026, 11, 7, 14, 20); // seg 07/12/2026 14:20

const base = (extra = {}) => ({
  id: 'rt_x', title: 'T', sector: 'ql', frequency: 'mensal', scheduledDays: [],
  createdAt: '2026-11-25T10:00:00', completions: [], ...extra,
});

test('normalizeRoutine: 5 formatos antigos', () => {
  const sch = f => normalizeRoutine(base(f)).schedule;
  assert.deepEqual(sch({ frequency: 'diaria' }), { mode: 'diaria', weekdays: [1, 2, 3, 4, 5], skipHolidays: true });
  assert.deepEqual(sch({ frequency: 'semanal', scheduledDays: [1, 3] }), { mode: 'semanal', weekdays: [1, 3] });
  assert.deepEqual(sch({ frequency: 'semanal', scheduledDays: [] }), { mode: 'semanal', weekdays: [5] });
  assert.deepEqual(sch({ frequency: 'semanal', scheduledDays: undefined }), { mode: 'semanal', weekdays: [5] });
  assert.deepEqual(sch({ frequency: 'mensal' }), { mode: 'mensal', monthDays: ['uu'] });
  assert.deepEqual(sch({ frequency: 'anual' }), { mode: 'anual', yearDates: ['12-31'], shift: 'antes' });
  const n = normalizeRoutine(base({ frequency: 'diaria' }));
  assert.equal(n.dueTime, '18:00');
  assert.equal(n.remindBeforeMin, 60);
  assert.deepEqual(n.escalation, { sup: 0, gestor: 90 });
  assert.equal(n.requireEvidence, false);
  assert.equal(n.pausedFrom, null);
  assert.equal(n.pausedUntil, null);
  assert.equal(n.frequency, 'diaria');
});

test('normalizeRoutine não muta e mantém campos novos', () => {
  const r = base({ schedule: { mode: 'mensal', monthDays: [1] }, dueTime: '12:00', remindBeforeMin: 0 });
  const snap = JSON.stringify(r);
  const n = normalizeRoutine(r);
  assert.equal(JSON.stringify(r), snap);
  assert.deepEqual(n.schedule, { mode: 'mensal', monthDays: [1] });
  assert.equal(n.dueTime, '12:00');
  assert.equal(n.remindBeforeMin, 0);
});

test('dueAt e isPaused', () => {
  const r = base({ schedule: { mode: 'mensal', monthDays: [1] }, dueTime: '12:30' });
  assert.equal(dueAt(r, '2026-12-01').getTime(), new Date(2026, 11, 1, 12, 30).getTime());
  assert.equal(isPaused(r, '2026-12-01'), false);
  const p = base({ pausedFrom: '2026-12-01', pausedUntil: '2026-12-05' });
  assert.equal(isPaused(p, '2026-11-30'), false);
  assert.equal(isPaused(p, '2026-12-01'), true);
  assert.equal(isPaused(p, '2026-12-05'), true);
  assert.equal(isPaused(p, '2026-12-06'), false);
  const ind = base({ pausedFrom: '2026-12-01', pausedUntil: null });
  assert.equal(isPaused(ind, '2027-06-01'), true);
});

test('mensal [1] 12:00 sem conclusão pendura 01/12', () => {
  const r = base({ schedule: { mode: 'mensal', monthDays: [1] }, dueTime: '12:00' });
  const h = hangingOccurrences(r, now);
  assert.deepEqual(h.map(x => ({ period: x.period, lateMin: x.lateMin })), [{ period: '2026-12-01', lateMin: 6 * 1440 + 140 }]);
  assert.equal(h[0].dueAt.getTime(), new Date(2026, 11, 1, 12, 0).getTime());
});

test('conclusão tira a pendência', () => {
  const r = base({
    schedule: { mode: 'mensal', monthDays: [1] }, dueTime: '12:00',
    completions: [{ period: '2026-12-01', at: '2026-12-01T11:00:00', byUid: 'u', byName: 'U' }],
  });
  assert.deepEqual(hangingOccurrences(r, now), []);
  const st = occurrenceState(r, '2026-12-01', now);
  assert.equal(st.state, 'done');
  assert.equal(st.done, true);
  assert.equal(st.completion.byUid, 'u');
});

test('pausada de 01/12 a 05/12: nada pendura dessas datas', () => {
  const r = base({ schedule: { mode: 'diaria', weekdaysOnly: false }, dueTime: '12:00', pausedFrom: '2026-12-01', pausedUntil: '2026-12-05' });
  const ps = hangingOccurrences(r, now).map(x => x.period);
  assert.ok(ps.length > 0);
  for (const p of ps) assert.ok(p < '2026-12-01' || p > '2026-12-05', p);
  assert.ok(ps.includes('2026-12-06'));
  assert.equal(occurrenceState(r, '2026-12-03', now).state, 'paused');
  assert.deepEqual(escalationLevelsReached(r, '2026-12-03', now), []);
});

test('criada depois do prazo no dia: ok, sem pendência', () => {
  const r = base({ schedule: { mode: 'diaria', weekdaysOnly: false }, dueTime: '12:00', createdAt: '2026-12-07T15:00:00' });
  const later = new Date(2026, 11, 7, 16, 0);
  assert.equal(todayOccurrence(r, later).state, 'ok');
  assert.equal(todayOccurrence(r, later).leftMin, 0);
  assert.deepEqual(escalationLevelsReached(r, '2026-12-07', later), []);
  assert.deepEqual(hangingOccurrences(r, new Date(2026, 11, 8, 9, 0)), []);
});

test('warn, late e níveis', () => {
  const w = base({ schedule: { mode: 'diaria', weekdaysOnly: false }, dueTime: '15:00' });
  const sw = todayOccurrence(w, now);
  assert.equal(sw.period, '2026-12-07');
  assert.equal(sw.state, 'warn');
  assert.equal(sw.leftMin, 40);
  const ok = todayOccurrence(base({ schedule: { mode: 'diaria', weekdaysOnly: false }, dueTime: '18:00' }), now);
  assert.equal(ok.state, 'ok');

  const l = base({ schedule: { mode: 'diaria', weekdaysOnly: false }, dueTime: '12:00' });
  const sl = todayOccurrence(l, now);
  assert.equal(sl.state, 'late');
  assert.equal(sl.lateMin, 140);
  assert.deepEqual(escalationLevelsReached(l, '2026-12-07', now), ['sup', 'gestor']);
  assert.deepEqual(escalationLevelsReached(l, '2026-12-07', new Date(2026, 11, 7, 15, 0)), ['sup', 'gestor']);
  // rotina antiga com escalation.admin gravado: ignorado, e o admin não escala nem 3 horas depois
  const velha = base({ schedule: { mode: 'diaria', weekdaysOnly: false }, dueTime: '12:00', escalation: { sup: 0, gestor: 90, admin: 180 } });
  assert.equal('admin' in normalizeRoutine(velha).escalation, false);
  assert.deepEqual(escalationLevelsReached(velha, '2026-12-07', new Date(2026, 11, 7, 16, 0)), ['sup', 'gestor']);
  assert.ok(!hangingOccurrences(l, now).some(x => x.period === '2026-12-07'));
});

test('todayOccurrence null quando não há ocorrência hoje', () => {
  const r = base({ schedule: { mode: 'mensal', monthDays: [1] } });
  assert.equal(todayOccurrence(r, now), null);
});

test('reminderDue', () => {
  const r = base({ schedule: { mode: 'diaria', weekdaysOnly: false }, dueTime: '15:00' });
  assert.equal(reminderDue(r, '2026-12-07', new Date(2026, 11, 7, 14, 0)), true);
  assert.equal(reminderDue(r, '2026-12-07', new Date(2026, 11, 7, 13, 59)), false);
  assert.equal(reminderDue(r, '2026-12-07', new Date(2026, 11, 7, 15, 0)), false);
  assert.equal(reminderDue({ ...r, remindBeforeMin: 0 }, '2026-12-07', new Date(2026, 11, 7, 14, 0)), false);
  const done = { ...r, completions: [{ period: '2026-12-07', at: 'x', byUid: 'u', byName: 'U' }] };
  assert.equal(reminderDue(done, '2026-12-07', new Date(2026, 11, 7, 14, 0)), false);
});

test('recipients', () => {
  const dir = [
    { uid: 'g1', email: 'g1@x', name: 'G1', role: 'gestor', assignedAreas: ['ql'] },
    { uid: 'g2', email: 'g2@x', name: 'G2', role: 'gestor', assignedAreas: ['cob'] },
    { uid: 'g3', email: 'g3@x', name: 'G3', role: 'gestor', assignedAreas: ['ql'], disabled: true },
    { uid: 's1', email: 's1@x', name: 'S1', role: 'supervisor', assignedAreas: ['ql'] },
    { uid: 'a1', email: 'a1@x', name: 'A1', role: 'admin', assignedAreas: [] },
    { uid: 'a2', email: 'a2@x', name: 'A2', role: 'admin', assignedAreas: ['cob'] },
    { uid: 'a3', email: 'a3@x', name: 'A3', role: 'admin', assignedAreas: ['ql'], disabled: true },
    { uid: 'o1', email: 'o1@x', name: 'O1', role: 'operador', assignedAreas: ['ql'] },
  ];
  assert.deepEqual(recipients('gestor', 'ql', dir), [{ uid: 'g1', email: 'g1@x', name: 'G1' }]);
  assert.deepEqual(recipients('admin', 'ql', dir), [], 'não há mais aviso de atraso para admin');
  assert.deepEqual(recipients('sup', 'ql', dir).map(x => x.uid), ['s1']);
});

test('alertKey', () => {
  assert.equal(alertKey('rt_x', '2026-12-01', 'gestor'), 'rt_x|2026-12-01|gestor');
});

test('antes de SLA_START nada pendura', () => {
  assert.match(SLA_START, /^\d{4}-\d{2}-\d{2}$/);
  const start = parseIso(SLA_START);
  const r = base({ schedule: { mode: 'diaria', weekdaysOnly: false }, dueTime: '12:00', createdAt: iso(addDays(start, -30)) + 'T08:00:00' });
  // na véspera do SLA_START: nada
  assert.deepEqual(hangingOccurrences(r, new Date(start.getFullYear(), start.getMonth(), start.getDate() - 1, 20, 0)), []);
  // dois dias depois: só a partir de SLA_START
  const ps = hangingOccurrences(r, new Date(start.getFullYear(), start.getMonth(), start.getDate() + 2, 9, 0)).map(x => x.period);
  assert.deepEqual(ps, [iso(start), iso(addDays(start, 1))]);
});

test('janela de 60 dias', () => {
  const r = base({ schedule: { mode: 'diaria', weekdaysOnly: false }, dueTime: '12:00', createdAt: '2026-11-01T08:00:00' });
  const later = new Date(2027, 2, 1, 9, 0);
  const ps = hangingOccurrences(r, later).map(x => x.period);
  assert.equal(ps[0], iso(addDays(parseIso('2027-03-01'), -60)));
  assert.equal(ps[ps.length - 1], '2027-02-28');
  assert.equal(ps.length, 60);
});

test('normalizeRoutine mescla escalation com os padrões', () => {
  assert.deepEqual(normalizeRoutine(base({ escalation: { sup: 0 } })).escalation, { sup: 0, gestor: 90 });
  assert.deepEqual(normalizeRoutine(base({ escalation: { gestor: 30 } })).escalation, { sup: 0, gestor: 30 });
});

// Referencial do Worker: runtime em UTC, now = parede de Brasília (Date.now() - 3h),
// createdAt gravado com toISOString() (termina em Z). Só faz sentido com TZ=UTC.
const notUtc = new Date(0).getTimezoneOffset() !== 0;
const workerNow = utcMs => new Date(utcMs - 180 * 60000);

test('Worker: criada 11:00 Brasília (14:00Z) com prazo 12:00 escala às 14:20', { skip: notUtc }, () => {
  setWallClockOffset(-180);
  try {
    const r = base({ schedule: { mode: 'diaria', weekdaysOnly: false }, dueTime: '12:00', createdAt: '2026-12-07T14:00:00.000Z' });
    const n = workerNow(Date.UTC(2026, 11, 7, 17, 20)); // 14:20 Brasília
    assert.deepEqual(escalationLevelsReached(r, '2026-12-07', n), ['sup', 'gestor']);
    assert.equal(todayOccurrence(r, n).state, 'late');
  } finally { setWallClockOffset(null); }
});

test('Worker: janela de pendências começa na data de Brasília do createdAt', { skip: notUtc }, () => {
  setWallClockOffset(-180);
  try {
    // 06/12 22:30 Brasília = 07/12 01:30Z, antes do prazo das 23:00: 06/12 e 07/12 penduram.
    // Sem o deslocamento, a janela começaria em 07/12 (data UTC) e 06/12 sumiria.
    const r = base({ schedule: { mode: 'diaria', weekdaysOnly: false }, dueTime: '23:00', createdAt: '2026-12-07T01:30:00.000Z' });
    const n = workerNow(Date.UTC(2026, 11, 8, 12, 0)); // 08/12 09:00 Brasília
    assert.deepEqual(hangingOccurrences(r, n).map(x => x.period), ['2026-12-06', '2026-12-07']);
  } finally { setWallClockOffset(null); }
});

test('setWallClockOffset(null) volta a ler instantes como estão', () => {
  setWallClockOffset(-180);
  setWallClockOffset(null);
  const r = base({ schedule: { mode: 'diaria', weekdaysOnly: false }, dueTime: '12:00', createdAt: '2026-12-07T15:00:00' });
  assert.equal(todayOccurrence(r, new Date(2026, 11, 7, 16, 0)).state, 'ok');
});

test('pruneCompletions mantém os últimos 60 dias pelo `at`', () => {
  const ref = new Date(2026, 11, 7, 14, 20);
  const day = n => new Date(ref.getTime() - n * 86400000).toISOString();
  const cs = [
    { period: 'a', at: day(0) },
    { period: 'b', at: day(59) },
    { period: 'c', at: day(60) },
    { period: 'd', at: day(61) },
    { period: 'e', at: day(400) },
    { period: 'f' }, // sem `at`: não dá para saber a idade, fica
  ];
  const snap = JSON.stringify(cs);
  assert.deepEqual(pruneCompletions(cs, ref).map(c => c.period), ['a', 'b', 'c', 'f']);
  assert.equal(JSON.stringify(cs), snap, 'não muta');
  assert.deepEqual(pruneCompletions(undefined, ref), []);
  assert.deepEqual(pruneCompletions([null, { period: 'x', at: day(1) }], ref).map(c => c.period), ['x']);
});

test('alertsForUser: só os níveis em que o usuário é destinatário, mais o lembrete do responsável', () => {
  const dir = [
    { uid: 'g', email: 'g@x', role: 'gestor', assignedAreas: ['ql'] },
    { uid: 's', email: 's@x', role: 'supervisor', assignedAreas: ['ql'] },
    { uid: 'a', email: 'a@x', role: 'admin', assignedAreas: [] },
    { uid: 'o', email: 'o@x', role: 'operador', assignedAreas: ['op'] },
    { uid: 'q', email: 'q@x', role: 'operador', assignedAreas: ['ql'] },
  ];
  const t = new Date(2026, 11, 7, 13, 31);
  const late = base({ id: 'L', schedule: { mode: 'diaria', weekdaysOnly: false }, dueTime: '12:00', createdAt: '2026-12-07T08:00:00', assigneeUid: 'q' });
  const soon = base({ id: 'S', schedule: { mode: 'diaria', weekdaysOnly: false }, dueTime: '14:00', createdAt: '2026-12-07T08:00:00', assigneeUid: 'q' });
  const all = [late, soon];
  const pick = u => alertsForUser(u, all, dir, t).map(a => a.kind + ':' + a.routine.id + ':' + a.occ.period);
  assert.deepEqual(pick(dir[0]), ['gestor:L:2026-12-07']);
  assert.deepEqual(pick(dir[1]), ['sup:L:2026-12-07']);
  assert.deepEqual(pick(dir[2]), []); // admin só às 15:00
  assert.deepEqual(pick(dir[3]), []); // operador de outro setor
  assert.deepEqual(pick(dir[4]), ['lembrete:S:2026-12-07']); // responsável
  // por e-mail também vale (diretório sem uid igual)
  assert.deepEqual(pick({ uid: 'zz', email: 'g@x' }), ['gestor:L:2026-12-07']);
  const occ = alertsForUser(dir[0], all, dir, t)[0].occ;
  assert.equal(occ.lateMin, 91);
  assert.equal(occ.dueAt.getTime(), new Date(2026, 11, 7, 12, 0).getTime());
  assert.equal(alertsForUser(dir[4], all, dir, t)[0].occ.leftMin, 29);
});

test('alertsForUser: setor inteiro recebe o lembrete; pendente de ontem entra; concluída não', () => {
  const dir = [{ uid: 'g', email: 'g@x', role: 'gestor', assignedAreas: ['ql'] }];
  const t = new Date(2026, 11, 7, 13, 31);
  const ws = base({ id: 'W', schedule: { mode: 'diaria', weekdaysOnly: false }, dueTime: '14:00', createdAt: '2026-12-07T08:00:00', assigneeUid: 'x', wholeSector: true });
  const op = { uid: 'q', email: 'q@x', role: 'operador', assignedAreas: ['ql'] };
  assert.deepEqual(alertsForUser(op, [ws], [...dir, op], t).map(a => a.kind), ['lembrete']);
  const opOut = { ...op, assignedAreas: ['op'] };
  assert.deepEqual(alertsForUser(opOut, [ws], [...dir, opOut], t), []);
  const y = base({ id: 'Y', schedule: { mode: 'diaria', weekdaysOnly: false }, dueTime: '18:00', createdAt: '2026-12-06T08:00:00',
    completions: [{ period: '2026-12-07', at: '2026-12-07T09:00:00' }] });
  const got = alertsForUser(dir[0], [y], dir, t);
  assert.deepEqual(got.map(a => a.kind + ':' + a.occ.period), ['gestor:2026-12-06']);
  assert.equal(got[0].occ.lateMin, 1171);
  assert.deepEqual(alertsForUser(null, [y], dir, t), []);
});

test('recipientsFor: nomes escolhidos por nível e no lembrete, com volta ao padrão', async () => {
  const { recipientsFor, eligibleFor } = await import('../rotinas-sla.js');
  const dir = [
    { uid: 's1', email: 's1@x', role: 'supervisor', assignedAreas: ['ql'] },
    { uid: 's2', email: 's2@x', role: 'supervisor', assignedAreas: ['ql'] },
    { uid: 'g1', email: 'g1@x', role: 'gestor', assignedAreas: ['ql'] },
    { uid: 'o1', email: 'o1@x', role: 'operador', assignedAreas: ['ql'] },
    { uid: 'o2', email: 'o2@x', role: 'operador', assignedAreas: ['op'] },
    { uid: 'a1', email: 'a1@x', role: 'admin', assignedAreas: [] },
  ];
  const r = { id: 'r', sector: 'ql', assigneeUid: 'o1', notifyTo: {} };
  const ids = l => l.map(u => u.uid).sort();
  assert.deepEqual(ids(recipientsFor(r, 'sup', dir)), ['s1', 's2']);
  assert.deepEqual(ids(recipientsFor({ ...r, notifyTo: { sup: ['s2'] } }, 'sup', dir)), ['s2']);
  // escolhido que mudou de perfil -> volta para todos do perfil
  assert.deepEqual(ids(recipientsFor({ ...r, notifyTo: { sup: ['g1'] } }, 'sup', dir)), ['s1', 's2']);
  assert.deepEqual(ids(recipientsFor(r, 'lembrete', dir)), ['o1']);
  // liderança (supervisor/gestor) nunca recebe o lembrete, nem se for escolhida; admin pode
  assert.deepEqual(ids(recipientsFor({ ...r, notifyTo: { lembrete: ['s1', 'o1'] } }, 'lembrete', dir)), ['o1']);
  assert.deepEqual(ids(recipientsFor({ ...r, notifyTo: { lembrete: ['a1', 'o1'] } }, 'lembrete', dir)), ['a1', 'o1']);
  assert.deepEqual(ids(recipientsFor({ ...r, wholeSector: true }, 'lembrete', dir)), ['o1']);   // setor inteiro: sem lideranças
  // se a liderança é quem vai executar (responsável), recebe
  assert.deepEqual(ids(recipientsFor({ ...r, assigneeUid: 's1' }, 'lembrete', dir)), ['s1']);
  assert.deepEqual(ids(recipientsFor({ ...r, notifyTo: { lembrete: ['o2'] } }, 'lembrete', dir)), ['o1']); // o2 é de outro setor
  assert.deepEqual(ids(eligibleFor('lembrete', 'ql', dir, 'o1')), ['a1', 'o1']);
});

test('lembrete de 1 hora vale já em 24/11; atraso e escalonamento só a partir de SLA_START', async () => {
  const { LEMBRETE_START } = await import('../rotinas-sla.js');
  assert.ok(LEMBRETE_START < SLA_START);
  const r = base({ frequency: 'diaria', schedule: { mode: 'diaria', weekdaysOnly: false }, dueTime: '18:00', createdAt: '2026-11-20T10:00:00' });
  const dia = LEMBRETE_START;                                   // 24/11
  assert.equal(reminderDue(r, dia, new Date(2026, 10, 24, 16, 59)), false, 'antes de 1 h antes');
  assert.equal(reminderDue(r, dia, new Date(2026, 10, 24, 17, 12)), true, '48 min antes do prazo');
  assert.equal(reminderDue(r, dia, new Date(2026, 10, 24, 18, 5)), false, 'depois do prazo não é lembrete');
  assert.deepEqual(escalationLevelsReached(r, dia, new Date(2026, 10, 24, 21, 30)), [], 'atraso de hoje ainda não escala');
  assert.equal(reminderDue(r, '2026-11-23', new Date(2026, 10, 23, 17, 30)), false, 'antes de LEMBRETE_START nada');
});

test('daysUntil e daysLeft: dias de calendário até o vencimento', () => {
  assert.equal(daysUntil('2026-12-11', new Date(2026, 11, 8, 10, 0)), 3);
  assert.equal(daysUntil('2026-12-08', new Date(2026, 11, 8, 23, 59)), 0);
  assert.equal(daysUntil('2026-12-07', new Date(2026, 11, 8, 10, 0)), -1);
  const sexta = base({ schedule: { mode: 'semanal', weekdays: [5] }, dueTime: '18:00', createdAt: '2026-12-01T08:00:00' });
  const ter = todayOccurrence(sexta, new Date(2026, 11, 8, 10, 0));
  assert.equal(ter.period, '2026-12-11');
  assert.equal(ter.daysLeft, 3);
  assert.equal(ter.state, 'ok', 'antes do dia do vencimento não é "vencendo"');
  const sex = todayOccurrence(sexta, new Date(2026, 11, 11, 17, 30));
  assert.equal(sex.state, 'warn');
  assert.equal(sex.daysLeft, 0);
});

test('diária só de segunda a sexta: domingo não aparece e não vira pendência', () => {
  const r = base({ schedule: { mode: 'diaria', weekdays: [1, 2, 3, 4, 5], skipHolidays: true }, dueTime: '12:00', createdAt: '2026-11-25T08:00:00' });
  assert.equal(todayOccurrence(r, new Date(2026, 11, 6, 15, 0)), null, 'domingo 06/12');
  const pend = hangingOccurrences(r, new Date(2026, 11, 8, 9, 0)).map(h => h.period);
  assert.ok(!pend.includes('2026-12-06') && !pend.includes('2026-12-05'), pend.join(','));
});

// ---------- visões Semana e Mês ----------
const per = (id, extra) => base({ id, frequency: 'semanal', dueTime: '18:00', createdAt: '2026-12-01T08:00:00', ...extra });
const done = (...ps) => ps.map(period => ({ period, at: period + 'T12:00:00.000Z' }));
const agora = new Date(2026, 11, 7, 14, 20);   // segunda 07/12
const ids = list => list.map(i => i.routine.id + ':' + i.period);

test('periodGroups: grupos da semana (atrasadas, hoje, nesta semana, mais adiante) e progresso', () => {
  const rs = [
    per('sex', { schedule: { mode: 'semanal', weekdays: [5] }, completions: done('2026-12-04') }),                       // vence sexta 11/12
    per('mes', { frequency: 'mensal', schedule: { mode: 'mensal', monthDays: ['uu'], shift: 'manter' }, completions: done('2026-11-30') }), // fim do mês: 31/12
    per('hoje', { frequency: 'diaria', schedule: { mode: 'diaria', weekdays: [1, 2, 3, 4, 5], skipHolidays: true }, completions: done('2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04') }),
    per('atr', { frequency: 'diaria', schedule: { mode: 'diaria', weekdays: [1, 2, 3, 4, 5], skipHolidays: true }, completions: done('2026-12-01', '2026-12-02', '2026-12-03') }),  // sexta 04/12 não feita
  ];
  const g = periodGroups(rs, agora, 'semana');
  assert.equal(g.from, '2026-12-07'); assert.equal(g.to, '2026-12-13');
  assert.deepEqual(ids(g.groups.atrasadas), ['atr:2026-12-04']);
  assert.deepEqual(ids(g.groups.hoje), ['atr:2026-12-07', 'hoje:2026-12-07']);
  assert.deepEqual(ids(g.groups.periodo), ['sex:2026-12-11'], 'diária não lista os dias futuros, só semanal/mensal etc.');
  assert.deepEqual(ids(g.groups.adiante), ['mes:2026-12-31']);
  // progresso: ocorrências com vencimento de 07 a 13/12 (2 diárias × 5 dias + semanal de sexta); nenhuma concluída ainda
  assert.deepEqual(g.progress, { done: 0, total: 11 });
});

test('periodGroups: no mês a mensal e a semanal entram em "neste mês"; concluída sai da lista e conta no progresso', () => {
  const rs = [
    per('sex', { schedule: { mode: 'semanal', weekdays: [5] }, completions: done('2026-12-04', '2026-12-11') }),
    per('mes', { frequency: 'mensal', schedule: { mode: 'mensal', monthDays: ['uu'], shift: 'manter' }, completions: done('2026-11-30') }),
  ];
  const g = periodGroups(rs, agora, 'mes');
  assert.equal(g.from, '2026-12-01'); assert.equal(g.to, '2026-12-31');
  assert.deepEqual(ids(g.groups.periodo), ['sex:2026-12-18', 'sex:2026-12-28', 'mes:2026-12-31']);   // 25/12 é feriado: a de sexta passa para 28/12
  assert.deepEqual(g.groups.adiante, []);
  // semanais de 04/12 (concluída), 11/12 (concluída), 18/12 e 25/12 (25 é feriado: passa para 28/12) + mensal = 5; 2 concluídas
  assert.equal(g.progress.total, 5);
  assert.equal(g.progress.done, 2);
  assert.deepEqual(periodGroups([], agora, 'mes').groups, { atrasadas: [], hoje: [], periodo: [], adiante: [], feitas: [] });
  assert.deepEqual(ids(g.groups.feitas), ['sex:2026-12-04', 'sex:2026-12-11'], 'as concluídas ficam num grupo à parte');
});
