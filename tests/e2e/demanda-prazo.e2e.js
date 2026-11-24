// Prazo obrigatório na demanda nova (Task 9). Uso: node tests/e2e/demanda-prazo.e2e.js
// Relógio fixo em seg 07/12/2026 14:20 -03 (ver base.js).
const assert = require('assert');
const { open, boardDoc, seed } = require('./base');

const results = [];
async function step(name, fn) {
  try { await fn(); results.push(['ok', name]); console.log('ok   ', name); }
  catch (e) { results.push(['FAIL', name]); console.log('FAIL ', name, '\n     ', e.message.split('\n').slice(0, 20).join(' | ')); }
}
const TZ = 'America/Sao_Paulo';
const old = { id: 'C-900', area: 'op', sev: 'media', title: 'Demanda antiga sem prazo', hoje: 'x', sugestao: 'y', comentarios: [], assignee: '', stage: 'board', status: 'aberto', custom: true };

(async () => {
  const s = seed();
  s['boards/crediffato'].customItems = [old]; s['boards/crediffato'].stages = { 'C-900': 'board' };
  const { browser, page, errs } = await open({ seedData: s, timezoneId: TZ });
  const count = async () => (await boardDoc(page)).customItems.length;
  // O prazo fica numa lista que abre ao clicar no botão; escolher um atalho fecha a lista.
  const openDue = async () => { if (!(await page.isVisible('#f-due-quick'))) await page.click('#dq-pill-due'); };

  await step('demanda antiga sem prazo mostra "sem prazo" no cartão', async () => {
    await page.click('#main-nav button[data-tab="board"]');
    await page.waitForTimeout(300);
    const t = await page.$eval('.card[data-id="C-900"]', e => e.innerText);
    assert.ok(/sem prazo/.test(t), t);
  });
  await step('Prazo * é obrigatório e os atalhos existem', async () => {
    await page.click('#open-add-modal');
    assert.ok((await page.$eval('#f-due', e => e.required)));
    assert.deepStrictEqual(await page.$$eval('#f-due-quick button', b => b.map(x => x.textContent)), ['Hoje', 'Amanhã', 'Sexta', 'Em 7 dias', 'Fim do mês']);
  });
  await step('salvar sem prazo não cria e mostra a mensagem', async () => {
    await page.fill('#f-title', 'Ajustar régua de cobrança');
    await page.fill('#f-hoje', 'Problema'); await page.fill('#f-sugestao', 'Requisito');
    await page.click('#add-form button[type="submit"]');
    await page.waitForTimeout(400);
    assert.ok(await page.isVisible('#f-due-err'));
    assert.ok((await page.$eval('#f-due-err', e => e.textContent)).includes('Defina o prazo para salvar.'));
    assert.strictEqual(await count(), 1);
  });
  await step('atalhos preenchem a data (Amanhã, Sexta, Em 7 dias, Fim do mês, Hoje)', async () => {
    const want = { amanha: '2026-12-08', sexta: '2026-12-11', '7d': '2026-12-14', fim: '2026-12-31', hoje: '2026-12-07' };
    for (const [k, v] of Object.entries(want)) {
      await openDue();
      await page.click(`[data-due-quick="${k}"]`);
      assert.strictEqual(await page.inputValue('#f-due'), v, k);
      await page.waitForSelector('#f-due-quick', { state: 'hidden' });   // escolher o atalho fecha a lista
    }
    assert.ok(!(await page.isVisible('#f-due-err')));
  });
  await step('com prazo a demanda é criada com a data', async () => {
    await openDue();
    await page.click('[data-due-quick="amanha"]');
    await page.click('#add-form button[type="submit"]');
    await page.waitForTimeout(600);
    const d = await boardDoc(page);
    assert.strictEqual(d.customItems.length, 2);
    const id = d.customItems[1].id;
    assert.strictEqual(d.dueDates[id], '2026-12-08');
  });
  await step('sem erros de página', async () => assert.deepStrictEqual(errs, []));
  await browser.close();
  const fails = results.filter(r => r[0] === 'FAIL').length;
  console.log(fails ? `\n${fails} falha(s)` : `\n${results.length} passos ok`);
  process.exit(fails ? 1 : 0);
})();
