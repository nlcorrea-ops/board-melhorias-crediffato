// Vários responsáveis na demanda (formulário e cartão) e rotina mensal "aberta o mês todo".
// Uso: node tests/e2e/responsaveis.e2e.js   (relógio fixo em seg 07/12/2026, ver base.js)
const assert = require('assert');
const { open, boardDoc, seed } = require('./base');

const results = [];
async function step(name, fn) {
  try { await fn(); results.push(['ok', name]); console.log('ok   ', name); }
  catch (e) { results.push(['FAIL', name]); console.log('FAIL ', name, '\n     ', e.message.split('\n').slice(0, 20).join(' | ')); }
}
const TZ = 'America/Sao_Paulo';
const item = { id: 'C-901', area: 'ql', sev: 'media', title: 'Demanda com dois responsáveis', hoje: 'x', sugestao: 'y', comentarios: [], assignee: '', stage: 'board', status: 'aberto', custom: true };

(async () => {
  const s = seed();
  s['boards/crediffato'].customItems = [item]; s['boards/crediffato'].stages = { 'C-901': 'board' };
  const { browser, page, errs } = await open({ seedData: s, timezoneId: TZ });

  await step('formulário: marca duas pessoas e a demanda guarda os dois e-mails', async () => {
    await page.click('#main-nav button[data-tab="board"]');
    await page.waitForTimeout(300);
    await page.click('#open-add-modal');
    await page.selectOption('#f-area', 'ql');
    await page.click('#dq-pill-who');
    await page.click('#f-assignee button[data-email="carla@exemplo.com"]');
    await page.click('#f-assignee button[data-email="pedro@exemplo.com"]');
    assert.strictEqual((await page.textContent('#dq-pill-who')).trim(), 'Carla +1');
    await page.fill('#f-title', 'Revisar régua');
    await page.fill('#f-hoje', 'Problema'); await page.fill('#f-sugestao', 'Requisito');
    await page.click('#dq-pill-due');
    await page.click('[data-due-quick="amanha"]');
    await page.click('#add-form button[type="submit"]');
    await page.waitForTimeout(600);
    const d = await boardDoc(page);
    const novo = d.customItems[d.customItems.length - 1];
    assert.strictEqual(novo.assignee, 'carla@exemplo.com,pedro@exemplo.com');
  });
  await step('cartão: lista de responsáveis com caixas de marcar; salva ao fechar', async () => {
    await page.click('#main-nav button[data-tab="board"]');
    await page.waitForTimeout(300);
    const box = '.card[data-id="C-901"] .asg';
    assert.strictEqual(await page.$eval(box + ' .asg-btn', e => e.textContent.trim()), 'Sem responsável');
    await page.click(box + ' .asg-btn');
    await page.check(box + ' .asg-pop input[value="carla@exemplo.com"]');
    await page.check(box + ' .asg-pop input[value="pedro@exemplo.com"]');
    await page.click('body', { position: { x: 5, y: 5 } });   // fecha clicando fora
    await page.waitForTimeout(500);
    const d = await boardDoc(page);
    assert.strictEqual(d.assignees['C-901'], 'carla@exemplo.com,pedro@exemplo.com');
    assert.strictEqual(await page.$eval(box + ' .asg-btn', e => e.textContent.trim()), 'Carla Souza +1');
  });
  await step('filtro por responsável acha a demanda por qualquer um dos dois', async () => {
    const opts = await page.$$eval('#filter-assignee option', o => o.map(x => x.value));
    assert.ok(opts.includes('pedro@exemplo.com'));
  });
  await step('rotina mensal: cartões de regra no lugar da chave "Aberta o mês todo"', async () => {
    await page.click('#main-nav button[data-tab="routines"]');
    await page.waitForTimeout(300);
    await page.click('#open-add-routine-modal');
    await page.fill('#routine-title', 'Fechamento mensal');
    await page.click('#rw-next');
    await page.click('#rw-people button[data-uid="b"]');
    await page.click('#rw-next');
    await page.click('#routine-freq button[data-f="mensal"]');
    assert.ok(!(await page.$('#routine-window')), 'a chave antiga ainda existe');
    await page.click('#routine-mrule [data-rule="uu"]');
    assert.ok(await page.$('#routine-mrule [data-rule="uu"].on'));
  });
  await step('sem erros de página', async () => assert.deepStrictEqual(errs, []));
  await browser.close();
  const fails = results.filter(r => r[0] === 'FAIL').length;
  console.log(fails ? `\n${fails} falha(s)` : `\nOK: ${results.length} passos`);
  process.exit(fails ? 1 : 0);
})();
