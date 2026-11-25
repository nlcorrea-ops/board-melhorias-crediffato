import { test } from 'node:test';
import assert from 'node:assert/strict';
import { iso, parseIso, addDays, isHoliday, isBusinessDay, occurrences, occursOn, dailyDays } from '../rotinas-agenda.js';

const ds = (s, a, b) => occurrences(s, parseIso(a), parseIso(b)).map(o => iso(o.date));

test('parseIso/iso/addDays', () => {
  const d = parseIso('2026-12-31');
  assert.equal(d.getHours(), 0);
  assert.equal(iso(d), '2026-12-31');
  assert.equal(iso(addDays(d, 1)), '2027-01-01');
});
test('feriados', () => {
  assert.ok(isHoliday(parseIso('2027-03-26')));
  assert.ok(isHoliday(parseIso('2026-02-17')));
  assert.ok(isHoliday(parseIso('2026-12-25')));
  assert.ok(!isBusinessDay(parseIso('2026-12-26')));
  assert.ok(isBusinessDay(parseIso('2026-12-28')));
});
test('mensal [1,20] depois', () => {
  assert.deepEqual(ds({ mode: 'mensal', monthDays: [1, 20], shift: 'depois' }, '2026-12-01', '2026-12-31'), ['2026-12-01', '2026-12-21']);
});
test('mensal [20,21] depois deduplica', () => {
  assert.deepEqual(ds({ mode: 'mensal', monthDays: [20, 21], shift: 'depois' }, '2026-12-01', '2026-12-31'), ['2026-12-21']);
});
test('mensal [31] manter em fev', () => {
  assert.deepEqual(ds({ mode: 'mensal', monthDays: [31], shift: 'manter' }, '2027-02-01', '2027-02-28'), ['2027-02-28']);
});
test('mensal 1u', () => {
  assert.deepEqual(ds({ mode: 'mensal', monthDays: ['1u'], shift: 'depois' }, '2027-01-01', '2027-01-31'), ['2027-01-04']);
});
test('mensal [1] antes', () => {
  assert.deepEqual(ds({ mode: 'mensal', monthDays: [1], shift: 'antes' }, '2026-11-01', '2026-11-30'), []);
  assert.deepEqual(ds({ mode: 'mensal', monthDays: [1], shift: 'antes' }, '2026-10-01', '2026-10-31'), ['2026-10-01', '2026-10-30']);
});
test('diaria weekdaysOnly', () => {
  assert.deepEqual(ds({ mode: 'diaria', weekdaysOnly: true }, '2026-12-24', '2026-12-28'), ['2026-12-24', '2026-12-28']);
});
test('datas e anual', () => {
  assert.deepEqual(ds({ mode: 'datas', dates: ['2026-12-25'], shift: 'depois' }, '2026-12-01', '2026-12-31'), ['2026-12-28']);
  assert.deepEqual(ds({ mode: 'anual', yearDates: ['01-01'], shift: 'depois' }, '2027-01-01', '2027-01-31'), ['2027-01-04']);
});
test('semanal [1,3]', () => {
  assert.deepEqual(ds({ mode: 'semanal', weekdays: [1, 3] }, '2026-12-01', '2026-12-31'),
    ['2026-12-02', '2026-12-07', '2026-12-09', '2026-12-14', '2026-12-16', '2026-12-21', '2026-12-23', '2026-12-28', '2026-12-30']);
});
test('semanal vazio', () => {
  assert.deepEqual(ds({ mode: 'semanal', weekdays: [] }, '2026-12-01', '2026-12-31'), []);
});
test('movedFrom e occursOn', () => {
  const s = { mode: 'datas', dates: ['2026-12-25'], shift: 'depois' };
  const o = occursOn(s, parseIso('2026-12-28'));
  assert.equal(iso(o.movedFrom), '2026-12-25');
  assert.equal(occursOn(s, parseIso('2026-12-25')), null);
});
test('shift ausente = depois', () => {
  assert.deepEqual(ds({ mode: 'datas', dates: ['2026-12-25'] }, '2026-12-01', '2026-12-31'), ['2026-12-28']);
  assert.deepEqual(ds({ mode: 'semanal', weekdays: [5] }, '2026-11-16', '2026-11-24'), ['2026-11-23']);
  assert.deepEqual(ds({ mode: 'datas', dates: ['2026-12-25'], shift: 'manter' }, '2026-12-01', '2026-12-31'), ['2026-12-25']);
});
test('mensal uu e ul em fev/2027', () => {
  assert.deepEqual(ds({ mode: 'mensal', monthDays: ['uu'], shift: 'manter' }, '2027-02-01', '2027-02-28'), ['2027-02-26']);
  assert.deepEqual(ds({ mode: 'mensal', monthDays: ['ul'], shift: 'manter' }, '2027-02-01', '2027-02-28'), ['2027-02-28']);
});

// ---------- diária por dia da semana e janelas de período ----------
const on = (sch, d) => { const o = occursOn(sch, parseIso(d)); return o ? { date: iso(o.date), from: iso(o.openFrom) } : null; };

test('diária: dias da semana e feriado', () => {
  const s = { mode: 'diaria', weekdays: [1, 3], skipHolidays: true };
  assert.ok(on(s, '2026-12-07') && on(s, '2026-12-09'));
  assert.equal(on(s, '2026-12-08'), null);
  assert.ok(on({ mode: 'diaria' }, '2026-12-07'), 'antiga: segunda');
  assert.equal(on({ mode: 'diaria' }, '2026-12-06'), null, 'antiga: domingo não conta');
  assert.ok(on({ mode: 'diaria', weekdaysOnly: false }, '2026-12-06'), 'todo dia explícito: domingo conta');
  assert.equal(on({ mode: 'diaria', weekdays: [5], skipHolidays: true }, '2026-12-25'), null, 'feriado pulado');
  assert.ok(on({ mode: 'diaria', weekdays: [5], skipHolidays: false }, '2026-12-25'), 'feriado mantido');
  assert.deepEqual(dailyDays({ mode: 'diaria' }), { weekdays: [1, 2, 3, 4, 5], skipHolidays: true });
  assert.deepEqual(dailyDays({ mode: 'diaria', weekdaysOnly: false }).weekdays, [0, 1, 2, 3, 4, 5, 6]);
});
test('mensal fim do mês: janela do dia 1º ao último dia útil', () => {
  const s = { mode: 'mensal', monthDays: ['uu'], shift: 'manter' };
  assert.deepEqual(on(s, '2026-12-01'), { date: '2026-12-31', from: '2026-12-01' });
  assert.deepEqual(on(s, '2026-12-31'), { date: '2026-12-31', from: '2026-12-01' });
  assert.equal(on(s, '2027-01-01').date, '2027-01-29');
});
test('mensal dias 5 e 20: uma janela por vencimento', () => {
  const s = { mode: 'mensal', monthDays: [5, 20], shift: 'manter' };
  assert.deepEqual(on(s, '2026-12-03'), { date: '2026-12-05', from: '2026-12-01' });
  assert.deepEqual(on(s, '2026-12-06'), { date: '2026-12-20', from: '2026-12-06' });
  assert.equal(on(s, '2026-12-25'), null, 'depois do último vencimento do mês: nada até o dia 1º');
});
test('semanal de um dia abre a semana; de vários dias não', () => {
  const um = { mode: 'semanal', weekdays: [5] };
  assert.deepEqual(on(um, '2026-12-07'), { date: '2026-12-11', from: '2026-12-07' });
  assert.equal(on(um, '2026-12-12'), null, 'sábado: nada');
  const dois = { mode: 'semanal', weekdays: [1, 5] };
  assert.equal(on(dois, '2026-12-08'), null, 'terça: nada');
  assert.deepEqual(on(dois, '2026-12-07'), { date: '2026-12-07', from: '2026-12-07' });
  assert.deepEqual(on(dois, '2026-12-11'), { date: '2026-12-11', from: '2026-12-11' });
});
test('mensal n-ésimo dia da semana', () => {
  assert.deepEqual(ds({ mode: 'mensal', monthDays: ['w2-1'], shift: 'manter' }, '2026-12-01', '2026-12-31'), ['2026-12-14']);
  assert.deepEqual(ds({ mode: 'mensal', monthDays: ['wL-5'], shift: 'manter' }, '2026-11-01', '2026-11-30'), ['2026-11-27']);
});
test('mensal dia 31 em fevereiro', () => {
  assert.deepEqual(ds({ mode: 'mensal', monthDays: [31], shift: 'manter' }, '2027-02-01', '2027-02-28'), ['2027-02-28']);
});
