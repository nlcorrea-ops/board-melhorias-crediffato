// Rotinas abertas (semanal de um dia, mensal) e diária por dia da semana. Uso: node tests/e2e/rotinas-periodo.e2e.js
// Relógio fixo em seg 07/12/2026 14:20 -03 (ver base.js).
const assert = require('assert');
const { open, boardDoc, seed } = require('./base');

const results = [];
async function step(name, fn) {
  try { await fn(); results.push(['ok', name]); console.log('ok   ', name); }
  catch (e) { results.push(['FAIL', name]); console.log('FAIL ', name, '\n     ', e.message.split('\n').slice(0, 20).join(' | ')); }
}
const TZ = 'America/Sao_Paulo';
const base = (id, title, extra) => ({
  id, title, description: '', sector: 'op', assigneeUid: 'a', wholeSector: false, frequency: 'semanal', scheduledDays: [],
  dueTime: '18:00', remindBeforeMin: 60, escalation: { sup: 0, gestor: 90 }, requireEvidence: false, pausedFrom: null, pausedUntil: null,
  createdBy: 'a', createdByName: 'Natanael Correa', createdAt: '2026-12-01T10:00:00Z', completions: [], ...extra,
});
const row = id => `#routines-list-agenda [data-routine-row="${id}"]`;
const text = (page, sel) => page.$eval(sel, e => e.textContent.replace(/\s+/g, ' ').trim());
const day = (page, i) => page.click(`#routines-week-strip [data-agenda-day="${i}"]`).then(() => page.waitForTimeout(250));   // 0=dom ... 6=sáb

(async () => {
  const s = seed();
  s['boards/crediffato'].routines = [
    base('s1', 'Relatório semanal', { schedule: { mode: 'semanal', weekdays: [5] } }),
    base('s2', 'Dupla de dias', { schedule: { mode: 'semanal', weekdays: [1, 5] } }),
    base('m1', 'Fechamento mensal', { frequency: 'mensal', schedule: { mode: 'mensal', monthDays: ['uu'] } }),
    base('d1', 'Diária de semana', { frequency: 'diaria', schedule: { mode: 'diaria', weekdays: [1, 2, 3, 4, 5], skipHolidays: true } }),
  ];
  const { browser, page, errs } = await open({ seedData: s, timezoneId: TZ });
  page.setDefaultTimeout(5000);
  await page.click('#main-nav button[data-tab="routines"]');
  await page.waitForTimeout(500);

  await step('segunda: semanal de sexta mostra "vence em 4 dias"; a de segunda e sexta vence hoje', async () => {
    assert.match(await text(page, row('s1') + ' .rt-sla-col'), /vence em 4 dias/);
    assert.match(await text(page, row('s1') + ' .rt-sla-col'), /11\/12 até 18:00/);
    assert.ok(await page.$(row('s2')), 'a de segunda e sexta aparece na segunda');
    assert.ok(!/vence em/.test(await text(page, row('s2') + ' .rt-sla-col')));
  });
  await step('mensal de fim do mês mostra os dias que faltam', async () => {
    assert.match(await text(page, row('m1') + ' .rt-sla-col'), /vence em 24 dias/);
  });
  await step('terça: a de segunda e sexta não aparece; a de sexta segue aberta (contagem a partir de hoje)', async () => {
    await day(page, 2);
    assert.ok(!(await page.$(row('s2'))), 'apareceu na terça');
    assert.match(await text(page, row('s1') + ' .rt-sla-col'), /vence em 4 dias/);
    await day(page, 4);
    assert.ok(await page.$(row('s1')), 'a de sexta aberta na quinta');
  });
  await step('domingo: a diária de segunda a sexta não aparece', async () => {
    await day(page, 0);
    assert.ok(!(await page.$(row('d1'))));
    assert.ok(!(await page.$(row('s1'))), 'a semanal de sexta não abre no domingo');
  });
  await step('concluir a de sexta na segunda grava o período da sexta e ela some na terça', async () => {
    await day(page, 1);
    await page.click(row('s1') + ' [data-toggle-routine]');
    await page.click('#routine-done-submit');
    await page.waitForTimeout(500);
    const r = (await boardDoc(page)).routines.find(x => x.id === 's1');
    assert.strictEqual(r.completions[0].period, '2026-12-11');
    assert.ok(await page.$(row('s1')), 'no dia da conclusão ainda aparece, marcada');
    await day(page, 2);
    assert.ok(!(await page.$(row('s1'))), 'continuou aparecendo na terça');
  });
  await step('desfazer no dia da conclusão reabre', async () => {
    await day(page, 1);
    page.once('dialog', d => d.accept());
    await page.click(row('s1') + ' [data-toggle-routine]');
    await page.waitForTimeout(500);
    assert.strictEqual((await boardDoc(page)).routines.find(x => x.id === 's1').completions.length, 0);
    await day(page, 2);
    assert.ok(await page.$(row('s1')), 'não reabriu');
  });
  await step('visão Semana: grupos, progresso e cartões', async () => {
    await day(page, 1);
    await page.click('#routines-view-toggle [data-routines-view="semana"]');
    await page.waitForTimeout(300);
    const head = await text(page, '#routines-periodo-head');
    assert.match(head, /Semana · 7 a 13 de dezembro/);
    assert.match(await text(page, '#routines-periodo-prog'), /de \d+ concluídas neste período/);
    const grupos = await page.$$eval('#routines-periodo-groups .rp-gh h3', h => h.map(x => x.textContent.trim()));
    assert.ok(grupos.includes('Vence hoje') && grupos.includes('Vence nesta semana'), grupos.join('|'));
    const nesta = await text(page, '#routines-periodo-groups .rp-grp:has(.rp-gh:has-text("Vence nesta semana"))');
    assert.match(nesta, /Relatório semanal/); assert.match(nesta, /vence em 4 dias/);
    assert.match(nesta, /Dupla de dias/);   // a de segunda e sexta tem o vencimento de sexta nesta semana
  });
  await step('visão Mês: mensal em "Vence neste mês" e dá para concluir pelo cartão', async () => {
    await page.click('#routines-view-toggle [data-routines-view="mes"]');
    await page.waitForTimeout(300);
    assert.match(await text(page, '#routines-periodo-head'), /Mês · dezembro de 2026/);
    const neste = await text(page, '#routines-periodo-groups .rp-grp:has(.rp-gh:has-text("Vence neste mês"))');
    assert.match(neste, /Fechamento mensal/);
    await page.click('#routines-periodo-groups [data-routine-row="m1"] [data-toggle-routine]');
    await page.click('#routine-done-submit');
    await page.waitForTimeout(500);
    assert.strictEqual((await boardDoc(page)).routines.find(x => x.id === 'm1').completions[0].period, '2026-12-31');
    assert.ok(!(await page.$('#routines-periodo-groups [data-routine-row="m1"]')), 'concluída continuou na lista');
  });
  await step('Dia volta à lista do dia', async () => {
    await page.click('#routines-view-toggle [data-routines-view="agenda"]');
    await page.waitForTimeout(250);
    assert.ok(await page.isVisible('#routines-list-agenda'));
  });
  await step('sem erros de página', async () => assert.deepStrictEqual(errs, []));
  await browser.close();
  const fails = results.filter(r => r[0] === 'FAIL').length;
  console.log(fails ? `\n${fails} falha(s)` : `\nOK: ${results.length} passos`);
  process.exit(fails ? 1 : 0);
})();
