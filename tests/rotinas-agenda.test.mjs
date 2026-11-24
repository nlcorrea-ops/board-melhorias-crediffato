import { test } from 'node:test';
import assert from 'node:assert/strict';
import { iso, parseIso, addDays, isHoliday, isBusinessDay, occurrences, occursOn } from '../rotinas-agenda.js';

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
test('mensal aberta o mês todo: aberta desde o dia 1º, vence no fim do mês, nova no mês seguinte', () => {
  const s = { mode: 'mensal', monthDays: ['ul'], shift: 'manter', monthWindow: true };
  const on = d => { const o = occursOn(s, parseIso(d)); return o ? iso(o.date) : null; };
  assert.equal(on('2026-12-01'), '2026-12-31');
  assert.equal(on('2026-12-15'), '2026-12-31');
  assert.equal(on('2026-12-31'), '2026-12-31');
  assert.equal(on('2027-01-01'), '2027-01-31');   // começa uma nova no mês seguinte
  assert.equal(on('2027-02-10'), '2027-02-28');
  // sem a opção, só no dia
  assert.equal(occursOn({ ...s, monthWindow: false }, parseIso('2026-12-15')), null);
});
test('mensal aberta o mês todo com último dia útil que cai em fim de semana', () => {
  const s = { mode: 'mensal', monthDays: ['ul'], shift: 'depois', monthWindow: true };
  // 31/10/2026 é sábado e 02/11 é feriado -> vence terça 03/11; a janela do mês de outubro vai até lá
  const o = occursOn(s, parseIso('2026-10-20'));
  assert.equal(iso(o.date), '2026-11-03');
});
