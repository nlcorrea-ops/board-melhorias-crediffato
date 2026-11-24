// Cadastro de rotina com calendário e prazo (Task 4). Uso: node tests/e2e/rotinas.e2e.js
// Relógio fixo em seg 07/12/2026 14:20 (ver base.js). Asserções pelo DOM e pelo Firestore falso.
const assert = require('assert');
const path = require('path');
const { open, boardDoc, OUT } = require('./base');

const results = [];
async function step(name, fn) {
  try { await fn(); results.push(['ok', name]); console.log('ok   ', name); }
  catch (e) { results.push(['FAIL', name]); console.log('FAIL ', name, '\n     ', e.message.split('\n')[0]); }
}

async function openNew(page) {
  await page.click('#main-nav button[data-tab="routines"]');
  await page.waitForTimeout(400);
  await page.click('#open-add-routine-modal');
  await page.waitForSelector('#routine-modal-overlay.open', { timeout: 3000 });
}
// A janela é um passo a passo: `at` vai a um passo pelo menu da esquerda (valida os anteriores, como o botão Continuar).
const at = (page, n) => page.evaluate(i => document.querySelector(`#rw-steps li[data-rw="${i}"]`).click(), n);
async function setSector(page, key) { await at(page, 1); await page.click(`#rw-sectors button[data-area="${key}"]`); }
async function setWho(page, uid) { await at(page, 1); await page.click(`#rw-people button[data-uid="${uid}"]`); }
async function fillBasics(page, { title, sector, assignee }) {
  await at(page, 0);
  await page.fill('#routine-title', title);
  await setSector(page, sector);
  await setWho(page, assignee);
  await at(page, 2);
}
// Salvar = enviar o formulário (o botão Salvar só aparece no último passo).
const submit = page => page.evaluate(() => document.getElementById('routine-form').requestSubmit());
const msg = page => page.textContent('#routine-msg');
const routines = async page => (await boardDoc(page)).routines;

(async () => {
  const { browser, page, errs } = await open({ theme: 'escuro' });
  page.setDefaultTimeout(5000);

  await step('mensal sem horário não grava e avisa', async () => {
    await openNew(page);
    await fillBasics(page, { title: 'Auditoria mensal', sector: 'ql', assignee: 'c' });
    await page.click('#routine-freq button[data-f="mensal"]');
    await page.click('#routine-md button[data-md="1"]');
    await page.click('#routine-md button[data-md="20"]');
    await page.fill('#routine-due', '');
    const before = (await routines(page)).length;
    await submit(page);
    await page.waitForTimeout(300);
    assert.strictEqual((await msg(page)).trim(), 'Informe até que horas a rotina deve ser entregue.');
    assert.strictEqual((await routines(page)).length, before, 'gravou sem horário');
    assert.ok(await page.isVisible('#routine-modal-overlay.open'), 'janela fechou');
  });

  await step('calendário mostra as próximas 5 ocorrências e o dia que mudou', async () => {
    const n = await page.$$eval('#routine-cal-next b', bs => bs.map(b => b.textContent));
    assert.strictEqual(n.length, 5, 'próximas: ' + n.join(','));
    assert.strictEqual(n[0], 'seg 21/12'); // 20/12/2026 é domingo, passa para segunda
    assert.ok(await page.$('#routine-cal-g .d.on[data-day="2026-12-21"]'), 'dia 21 marcado');
    assert.ok(await page.$('#routine-cal-g .d.mv[data-day="2026-12-20"]'), 'dia 20 como "mudou de dia"');
    assert.strictEqual((await page.textContent('#routine-cal-t')).trim(), 'dezembro 2026');
  });

  await step('escalonamento mostra quem recebe por setor', async () => {
    await page.fill('#routine-due', '12:00');
    await at(page, 3);
    const who = await page.$$eval('#routine-esc .who small', s => s.map(x => x.textContent));
    assert.deepStrictEqual(who, ['todos do perfil no setor', 'todos do perfil no setor', 'todos do perfil no setor']);
    const names = await page.$$eval('#routine-esc .rt-pick[data-pick="sup"] button[data-pick-uid]:not([data-pick-uid=""])', b => b.map(x => x.textContent));
    assert.ok(names.includes('Pedro Alves'), names.join(','));
    await page.click('#routine-esc .rt-pick[data-pick="sup"] button:has-text("Pedro Alves")');
    assert.strictEqual(await page.$eval('#routine-esc [data-esc-who="sup"]', e => e.textContent), 'Pedro Alves');
    await page.click('#routine-esc .rt-pick[data-pick="sup"] button[data-pick-uid=""]');
    await setSector(page, 'op'); await at(page, 3);
    const who2 = await page.$$eval('#routine-esc .who small', s => s.map(x => x.textContent));
    assert.deepStrictEqual(who2, ['', '', 'todos do perfil no setor']);
    await setSector(page, 'ql');
    await setWho(page, 'c');
    await at(page, 2);
  });

  await step('mensal dias 1 e 20, prazo 12:00: grava schedule, dueTime e escalonamento padrão', async () => {
    await page.fill('#routine-due', '12:00');
    await submit(page);
    await page.waitForSelector('#routine-modal-overlay.open', { state: 'detached', timeout: 3000 }).catch(() => {});
    await page.waitForFunction(() => !document.querySelector('#routine-modal-overlay.open'), null, { timeout: 3000 });
    const r = (await routines(page)).find(x => x.title === 'Auditoria mensal');
    assert.ok(r, 'rotina não gravada');
    assert.deepStrictEqual(r.schedule.monthDays, [1, 20]);
    assert.strictEqual(r.schedule.mode, 'mensal');
    assert.strictEqual(r.frequency, 'mensal');
    assert.strictEqual(r.schedule.shift, 'depois');
    assert.strictEqual(r.dueTime, '12:00');
    assert.strictEqual(r.remindBeforeMin, 60);
    assert.deepStrictEqual(r.escalation, { sup: 0, gestor: 90, admin: 180 });
    assert.strictEqual(r.requireEvidence, false);
    assert.strictEqual(r.pausedFrom, null);
    assert.strictEqual(r.pausedUntil, null);
  });

  await step('mensal sem dia não grava', async () => {
    await openNew(page);
    await fillBasics(page, { title: 'Sem dia', sector: 'op', assignee: 'b' });
    await page.click('#routine-freq button[data-f="mensal"]');
    await page.fill('#routine-due', '10:00');
    await submit(page);
    await page.waitForTimeout(300);
    assert.match(await msg(page), /dia/i);
    assert.ok(!(await routines(page)).some(x => x.title === 'Sem dia'));
  });

  await step('datas sem data e semanal sem dia não gravam', async () => {
    await page.click('#routine-freq button[data-f="datas"]');
    await submit(page); await page.waitForTimeout(200);
    assert.match(await msg(page), /data/i);
    await page.click('#routine-freq button[data-f="semanal"]');
    await submit(page); await page.waitForTimeout(200);
    assert.match(await msg(page), /dia/i);
    assert.ok(!(await routines(page)).some(x => x.title === 'Sem dia'));
  });

  await step('semanal com evidência, pausa e escalonamento trocado grava tudo', async () => {
    await page.click('#routine-wd [data-wd="2"]');
    await at(page, 0);
    await page.click('#routine-evidence');
    await at(page, 3);
    await page.selectOption('#routine-remind', '30');
    await page.selectOption('#routine-esc-gestor', '120');
    await page.click('#routine-pause');
    assert.ok(await page.isVisible('#routine-paused-until'), 'campo "até" não apareceu');
    await page.fill('#routine-paused-until', '2026-12-20');
    await submit(page);
    await page.waitForFunction(() => !document.querySelector('#routine-modal-overlay.open'), null, { timeout: 3000 });
    const r = (await routines(page)).find(x => x.title === 'Sem dia');
    assert.ok(r, 'não gravou');
    assert.strictEqual(r.frequency, 'semanal');
    assert.deepStrictEqual(r.scheduledDays, [2]);
    assert.deepStrictEqual(r.schedule.weekdays, [2]);
    assert.strictEqual(r.remindBeforeMin, 30);
    assert.strictEqual(r.escalation.gestor, 120);
    assert.strictEqual(r.requireEvidence, true);
    assert.strictEqual(r.pausedFrom, '2026-12-07');
    assert.strictEqual(r.pausedUntil, '2026-12-20');
  });

  await step('datas: clique no calendário grava as datas e a aba continua abrindo', async () => {
    await openNew(page);
    await fillBasics(page, { title: 'Inventário avulso', sector: 'op', assignee: 'b' });
    await page.click('#routine-freq button[data-f="datas"]');
    await page.click('#routine-cal-g .d[data-day="2026-12-15"]');
    await page.click('#routine-cal-g .d[data-day="2026-12-19"]'); // sábado: passa para segunda 21
    assert.ok(await page.$('#routine-cal-g .d.on[data-day="2026-12-21"]'));
    await page.fill('#routine-due', '09:30');
    await submit(page);
    await page.waitForFunction(() => !document.querySelector('#routine-modal-overlay.open'), null, { timeout: 3000 });
    const r = (await routines(page)).find(x => x.title === 'Inventário avulso');
    assert.deepStrictEqual(r.schedule.dates, ['2026-12-15', '2026-12-19']);
    assert.strictEqual(r.frequency, 'datas');
    await page.click('#main-nav button[data-tab="board"]');
    await page.click('#main-nav button[data-tab="routines"]');
    await page.waitForTimeout(300);
  });

  await step('editar rotina antiga abre normalizada', async () => {
    await page.click('#main-nav button[data-tab="routines"]');
    await page.waitForTimeout(300);
    await page.evaluate(() => { const b = document.querySelector('[data-edit-routine="r3"]'); if (!b) throw new Error('sem botão editar r3'); b.click(); });
    await page.waitForSelector('#routine-modal-overlay.open', { timeout: 3000 });
    assert.strictEqual((await page.textContent('#routine-modal-title')).trim(), 'Editar rotina');
    assert.ok(await page.$('#routine-freq button[data-f="semanal"].on'));
    const wd = await page.$$eval('#routine-wd .day-chip.active', bs => bs.map(b => b.dataset.wd));
    assert.deepStrictEqual(wd, ['1', '3']);
    assert.strictEqual(await page.inputValue('#routine-due'), '18:00');
    assert.strictEqual(await page.inputValue('#routine-remind'), '60');
    assert.strictEqual(await page.inputValue('#routine-esc-admin'), '180');
    await page.screenshot({ path: path.join(OUT, 'janela-editar-rotina.png') });
  });

  await step('salvar rotina antiga grava os campos novos só nela', async () => {
    await submit(page);
    await page.waitForFunction(() => !document.querySelector('#routine-modal-overlay.open'), null, { timeout: 3000 });
    const all = await routines(page);
    const r3 = all.find(x => x.id === 'r3'), r1 = all.find(x => x.id === 'r1');
    assert.strictEqual(r3.dueTime, '18:00');
    assert.deepStrictEqual(r3.schedule.weekdays, [1, 3]);
    assert.ok(!('schedule' in r1) && !('dueTime' in r1), 'rotina r1 ganhou campos sem ter sido salva');
  });

  await browser.close();

  // Fotos para conferência (tema escuro e claro), cada uma numa página nova com o tema já salvo.
  for (const theme of ['escuro', 'claro']) {
    const o = await open({ theme, locale: 'pt-BR' });
    o.page.setDefaultTimeout(5000);
    await step(`foto da janela nova (${theme})`, async () => {
      const p = o.page;
      await openNew(p);
      await fillBasics(p, { title: 'Auditoria de 10 atendimentos', sector: 'ql', assignee: 'c' });
      await p.click('#routine-freq button[data-f="mensal"]');
      await p.click('#routine-md button[data-md="1"]');
      await p.click('#routine-md button[data-md="20"]');
      await p.fill('#routine-due', '12:00');
      await p.$eval('#routine-modal-overlay .modal', m => { m.scrollTop = 0; });
      await p.waitForTimeout(500);
      await p.screenshot({ path: path.join(OUT, `janela-nova-rotina-${theme}.png`) });
      await p.$eval('#routine-modal-overlay .modal', m => { m.scrollTop = m.scrollHeight; });
      await p.waitForTimeout(300);
      await p.screenshot({ path: path.join(OUT, `janela-nova-rotina-${theme}-fim.png`) });
      assert.strictEqual(await p.evaluate(() => document.documentElement.getAttribute('data-theme') || 'escuro'), theme);
    });
    errs.push(...o.errs);
    await o.browser.close();
  }

  if (errs.length) console.log('erros na página:', JSON.stringify(errs.slice(0, 5)));
  const failed = results.filter(r => r[0] === 'FAIL').length;
  console.log(failed ? `FALHOU: ${failed} de ${results.length}` : `OK: ${results.length} passos`);
  process.exit(failed || errs.length ? 1 : 0);
})().catch(e => { console.error('FALHOU', e.message); process.exit(1); });
