// Validações > "Rotinas realizadas" (Task 8). Uso: node tests/e2e/validacoes.e2e.js
// Relógio fixo em seg 07/12/2026 14:20 -03 (ver base.js).
const assert = require('assert');
const { open, seed, USER, OTHERS } = require('./base');

const results = [];
async function step(name, fn) {
  try { await fn(); results.push(['ok', name]); console.log('ok   ', name); }
  catch (e) { results.push(['FAIL', name]); console.log('FAIL ', name, '\n     ', e.message.split('\n').slice(0, 20).join(' | ')); }
}
const TZ = 'America/Sao_Paulo';
const PX = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const rot = (id, title, sector, completions) => ({
  id, title, description: '', sector, assigneeUid: 'a', wholeSector: false, frequency: 'diaria', scheduledDays: [],
  schedule: { mode: 'diaria', weekdaysOnly: false }, dueTime: '18:00', remindBeforeMin: 60, escalation: { sup: 0, gestor: 90, admin: 180 },
  requireEvidence: false, pausedFrom: null, pausedUntil: null,
  createdBy: 'a', createdByName: 'Natanael Correa', createdAt: '2026-11-01T10:00:00Z', completions,
});
const c = (period, at, extra) => ({ period, at, byUid: 'a', byName: 'Natanael Correa', lateMin: 0, evidenceId: null, link: null, note: null, ...extra });

function seedV(withDemand) {
  const s = seed();
  s['boards/crediffato'].routines = [
    rot('v1', 'Conferência de caixa', 'cv', [c('2026-12-07', '2026-12-07T12:42:00-03:00', { evidenceId: 'ev1' })]),
    rot('v2', 'Relatório de filas', 'op', [c('2026-12-07', '2026-12-07T13:12:00-03:00', { lateMin: 72 })]),
    rot('v3', 'Backup das planilhas', 'op', [c('2026-12-03', '2026-12-03T10:00:00-03:00', { evidenceId: 'ev3' })]),
  ];
  s['boards/crediffato-ev-ev1'] = { routineId: 'v1', period: '2026-12-07', full: PX, thumb: PX, createdAt: '2026-12-07T15:42:00Z', byUid: 'a', byName: 'Natanael Correa' };
  s['boards/crediffato-ev-ev3'] = { routineId: 'v3', period: '2026-12-03', full: null, thumb: PX, createdAt: '2026-12-03T13:00:00Z', byUid: 'a', byName: 'Natanael Correa' };
  return s;
}
const text = (page, sel) => page.$eval(sel, e => e.textContent.replace(/\s+/g, ' ').trim());

(async () => {
  const { browser, page, errs } = await open({ seedData: seedV(), timezoneId: TZ, hash: '' });
  await page.click('#main-nav button[data-tab="validations"]');
  await page.waitForTimeout(400);
  const pendHTML = await page.$eval('#validations-list', e => e.innerHTML);

  await step('sub-abas com contagens; Pendentes é a padrão', async () => {
    assert.ok((await text(page, '#validations-subtabs')).includes('Pendentes'));
    assert.ok((await text(page, '#validations-subtabs')).includes('Rotinas realizadas'));
    assert.ok(await page.isVisible('#validations-list'));
    assert.ok(!(await page.isVisible('#validations-done')));
  });
  await step('Rotinas realizadas lista as conclusões de hoje; 7 dias mostra mais', async () => {
    await page.click('[data-val-sub="realizadas"]');
    assert.strictEqual(await page.$$eval('#validations-done .rt-done-row', e => e.length), 2);
    assert.ok((await text(page, '#validations-done .rt-day')).startsWith('Hoje'));
    await page.click('[data-val-period="7d"]');
    assert.strictEqual(await page.$$eval('#validations-done .rt-done-row', e => e.length), 3);
    assert.ok(/Ontem|Qui/.test(await text(page, '#validations-done')) );
  });
  await step('filtro Com atraso deixa 1; No prazo deixa 2', async () => {
    await page.click('[data-val-sla="atraso"]');
    assert.strictEqual(await page.$$eval('#validations-done .rt-done-row', e => e.length), 1);
    assert.ok((await text(page, '#validations-done .rt-done-row')).includes('1h12 de atraso'));
    await page.click('[data-val-sla="prazo"]');
    assert.strictEqual(await page.$$eval('#validations-done .rt-done-row', e => e.length), 2);
    await page.click('[data-val-sla="todas"]');
  });
  await step('miniatura carrega sob demanda; clique abre a imagem completa', async () => {
    await page.waitForSelector('[data-done-row="v1"] img', { timeout: 5000 });
    await page.click('[data-done-row="v1"] [data-open-ev]');
    await page.waitForSelector('#rt-ev-overlay.open img', { timeout: 5000 });
    await page.keyboard.press('Escape');
    assert.ok(!(await page.$('#rt-ev-overlay.open')));
  });
  await step('evidência sem imagem completa mostra "imagem removida após 90 dias"; sem evidência mostra "sem"', async () => {
    await page.click('[data-done-row="v3"] [data-open-ev]');
    await page.waitForFunction(() => /removida após 90 dias/.test(document.getElementById('rt-ev-overlay').textContent), null, { timeout: 5000 });
    await page.keyboard.press('Escape');
    assert.ok((await text(page, '[data-done-row="v2"] .th')) === 'sem');
  });
  await step('Pendentes continua com o mesmo conteúdo', async () => {
    await page.click('[data-val-sub="pendentes"]');
    assert.strictEqual(await page.$eval('#validations-list', e => e.innerHTML), pendHTML);
    assert.ok(await page.isVisible('#validations-list'));
  });
  await step('sem erros de página', async () => assert.deepStrictEqual(errs, []));
  await browser.close();

  // operador não gerencia: não vê a aba nem a sub-aba
  const op = await open({ seedData: seedV(), timezoneId: TZ, user: OTHERS[0] });
  await step('operador não vê Validações', async () => {
    assert.ok(!(await op.page.isVisible('#nav-validations-btn')));
    assert.ok(!(await op.page.isVisible('#validations-subtabs')));
  });
  await op.browser.close();

  const fails = results.filter(r => r[0] === 'FAIL').length;
  console.log(fails ? `\n${fails} falha(s)` : `\n${results.length} passos ok`);
  process.exit(fails ? 1 : 0);
})();
