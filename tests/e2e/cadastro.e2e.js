// Cadastro novo: Nova demanda (captura rápida) e Nova rotina (passo a passo). Uso: node tests/e2e/cadastro.e2e.js
// Relógio fixo em seg 07/12/2026 (ver base.js).
const assert = require('assert');
const { open, boardDoc, seed } = require('./base');

const results = [];
async function step(name, fn) {
  try { await fn(); results.push(['ok', name]); console.log('ok   ', name); }
  catch (e) { results.push(['FAIL', name]); console.log('FAIL ', name, '\n     ', e.message.split('\n').slice(0, 12).join(' | ')); }
}

(async () => {
  const { browser, page, errs } = await open({ seedData: seed(), timezoneId: 'America/Sao_Paulo' });
  page.setDefaultTimeout(5000);

  // ---------- Nova demanda ----------
  await page.click('#main-nav button[data-tab="board"]');
  await page.waitForTimeout(300);
  await page.click('#open-add-modal');

  await step('demanda: botões mostram setor, prioridade, responsáveis, prazo (obrigatório) e hora', async () => {
    const t = id => page.$eval(`#dq-pill-${id}`, e => e.textContent.trim());
    assert.strictEqual(await t('area'), 'Operações');
    assert.strictEqual(await t('sev'), 'Média');
    assert.strictEqual(await t('who'), 'Responsáveis');
    assert.ok((await t('due')).startsWith('Prazo'));
    assert.strictEqual(await t('time'), '18:00');
    assert.ok(await page.$eval('#dq-pill-due', e => e.classList.contains('empty')));
  });
  await step('demanda: Enter no título vai para a descrição', async () => {
    await page.focus('#f-title'); await page.keyboard.press('Enter');
    assert.strictEqual(await page.evaluate(() => document.activeElement.id), 'f-hoje');
  });
  await step('demanda: trocar o setor atualiza o botão e as pessoas da lista', async () => {
    await page.click('#dq-pill-area');
    await page.click('#dq-opts-area .dq-opt:has-text("Qualidade")');
    assert.strictEqual((await page.textContent('#dq-pill-area')).trim(), 'Qualidade');
    assert.strictEqual((await page.textContent('#dq-crumb-t')).trim(), 'Qualidade');
    await page.click('#dq-pill-who');
    const names = await page.$$eval('#f-assignee button', b => b.map(x => x.textContent));
    assert.ok(names.some(n => n.includes('Carla Souza')) && names.some(n => n.includes('Pedro Alves')), names.join('|'));
  });
  await step('demanda: Esc fecha só a lista; outro Esc fecha a janela', async () => {
    await page.keyboard.press('Escape');
    assert.ok(!(await page.isVisible('#f-assignee')), 'lista não fechou');
    assert.ok(await page.isVisible('#modal-overlay.open'), 'janela fechou junto');
  });
  await step('demanda: Ctrl+Enter salva com prazo, responsáveis e hora', async () => {
    await page.fill('#f-title', 'Revisar régua de cobrança');
    await page.fill('#f-hoje', 'Régua desatualizada');
    await page.fill('#f-sugestao', 'Régua aprovada');
    await page.click('#dq-pill-who');
    await page.click('#f-assignee button:has-text("Carla Souza")');
    await page.click('#dq-pill-due'); await page.click('[data-due-quick="amanha"]');
    await page.waitForSelector('#f-due-quick', { state: 'hidden' });
    await page.click('#dq-pill-time'); await page.fill('#f-due-time', '16:30');
    await page.keyboard.press('Control+Enter');
    await page.waitForFunction(() => !document.querySelector('#modal-overlay.open'), null, { timeout: 4000 });
    const d = await boardDoc(page);
    const it = d.customItems[d.customItems.length - 1];
    assert.strictEqual(it.title, 'Revisar régua de cobrança');
    assert.strictEqual(it.area, 'ql');
    assert.strictEqual(it.assignee, 'carla@exemplo.com');
    assert.strictEqual(d.dueDates[it.id], '2026-12-08');
    assert.strictEqual(d.dueTimes[it.id], '16:30');
  });

  // ---------- Nova rotina ----------
  await page.click('#main-nav button[data-tab="routines"]');
  await page.waitForTimeout(300);
  await page.click('#open-add-routine-modal');

  await step('rotina: abre no passo 1 e Continuar sem título avisa e não avança', async () => {
    assert.ok(await page.isVisible('.rw-step[data-rwstep="0"]'));
    assert.ok(!(await page.isVisible('.rw-step[data-rwstep="1"]')));
    await page.click('#rw-next');
    assert.strictEqual((await page.textContent('#routine-msg')).trim(), 'Informe o título da rotina.');
    assert.ok(await page.isVisible('.rw-step[data-rwstep="0"]'));
  });
  await step('rotina: a prévia do cartão acompanha o que é digitado', async () => {
    await page.fill('#routine-title', 'Fechamento do mês');
    assert.ok((await page.textContent('#rw-pcard')).includes('Fechamento do mês'));
  });
  await step('rotina: passo Quem — setor e responsável aparecem na prévia do cartão', async () => {
    await page.click('#rw-next');
    await page.click('#rw-sectors button[data-area="ql"]');
    await page.click('#rw-people button:has-text("Carla Souza")');
    const card = await page.textContent('#rw-pcard');
    assert.ok(card.includes('Carla Souza') && card.includes('Qualidade'), card);
    await page.click('#rw-next');
    assert.ok(await page.isVisible('.rw-step[data-rwstep="2"]'));
  });
  await step('rotina: mensal, fim do mês — frase, aberta o mês todo e próximas datas', async () => {
    await page.click('#routine-freq button[data-f="mensal"]');
    await page.click('#routine-mrule [data-rule="uu"]');
    await page.fill('#routine-due', '17:00');
    const t = await page.textContent('#rw-sentence');
    assert.ok(t.includes('Todo mês, no último dia útil do mês, até as 17:00'), t);
    assert.ok(t.includes('Fica aberta desde o dia 1º') && t.includes('mostra quantos dias faltam'), t);
    assert.ok(t.includes('qui 31/12'), t);
  });
  await step('rotina: revisão lista tudo e Editar volta ao passo', async () => {
    await page.click('#rw-next'); await page.click('#rw-next');
    const rev = await page.textContent('#rw-review');
    assert.ok(rev.includes('Fechamento do mês') && rev.includes('Carla Souza') && rev.includes('último dia útil do mês'), rev);
    await page.click('#rw-review [data-rw-edit="0"]');
    assert.ok(await page.isVisible('#routine-title'));
    await page.click('#rw-next'); await page.click('#rw-next'); await page.click('#rw-next'); await page.click('#rw-next');
    assert.ok(await page.isVisible('#rw-save'));
  });
  await step('rotina: Salvar grava o fim do mês (último dia útil), sem a chave antiga', async () => {
    await page.click('#rw-save');
    await page.waitForFunction(() => !document.querySelector('#routine-modal-overlay.open'), null, { timeout: 4000 });
    const r = (await boardDoc(page)).routines.find(x => x.title === 'Fechamento do mês');
    assert.ok(r, 'rotina não gravada');
    assert.strictEqual(r.sector, 'ql');
    assert.strictEqual(r.assigneeUid, 'c');
    assert.deepStrictEqual(r.schedule.monthDays, ['uu']);
    assert.strictEqual('monthWindow' in r.schedule, false);
    assert.strictEqual(r.dueTime, '17:00');
  });

  await step('sem erros de página', async () => assert.deepStrictEqual(errs, []));
  await browser.close();
  const fails = results.filter(r => r[0] === 'FAIL').length;
  console.log(fails ? `\n${fails} falha(s)` : `\nOK: ${results.length} passos`);
  process.exit(fails ? 1 : 0);
})();
