// Aba Rotinas com pendências e prazos (Task 5). Uso: node tests/e2e/rotinas-aba.e2e.js
// Relógio fixo em seg 07/12/2026 14:20 (ver base.js). Asserções pelo DOM e pelo Firestore falso.
const assert = require('assert');
const path = require('path');
const { open, boardDoc, seed, OUT } = require('./base');

const results = [];
async function step(name, fn) {
  try { await fn(); results.push(['ok', name]); console.log('ok   ', name); }
  catch (e) { results.push(['FAIL', name]); console.log('FAIL ', name, '\n     ', e.message.split('\n').slice(0, 20).join(' | ')); }
}

const TZ = 'America/Sao_Paulo'; // as regras de prazo leem a hora local (Brasília)
const HOJE_CEDO = '2026-12-07T10:00:00Z'; // 07:00 em Brasília: hoje conta, nada pendente antes
const base = (id, title, sector, assigneeUid, extra) => ({
  id, title, description: '', sector, assigneeUid, wholeSector: false, frequency: 'diaria', scheduledDays: [],
  schedule: { mode: 'diaria', weekdaysOnly: false }, dueTime: '18:00', remindBeforeMin: 60, escalation: { sup: 0, gestor: 90, admin: 180 },
  requireEvidence: false, pausedFrom: null, pausedUntil: null,
  createdBy: 'a', createdByName: 'Natanael Correa', createdAt: HOJE_CEDO, completions: [], ...extra,
});
const done = (period, extra) => ({ period, at: period + 'T12:00:00.000Z', byUid: 'a', byName: 'Natanael Correa', ...extra });

function seedAba() {
  const s = seed();
  s['boards/crediffato'].routines = [
    // prazo 12:00, sem conclusão ontem: pendente de ontem e atrasada hoje
    base('a1', 'Relatório diário do caixa', 'cv', 'a', { dueTime: '12:00', createdAt: '2026-12-05T10:00:00Z', completions: [done('2026-12-05')] }),
    base('a2', 'Backup das planilhas', 'op', 'a', { dueTime: '15:00' }),
    base('a3', 'Relatório de filas', 'op', 'b'),
    base('a4', 'Conferência de caixa', 'cv', 'a', { dueTime: '10:00', createdAt: '2026-12-05T10:00:00Z',
      completions: [done('2026-12-05'), done('2026-12-06', { lateMin: 30 }), done('2026-12-07')] }),
    base('a5', 'Revisar scripts de cobrança', 'pa', 'b', { createdAt: '2026-12-02T10:00:00Z', pausedFrom: '2026-12-01', pausedUntil: '2026-12-20' }),
    base('a6', 'Fechamento mensal', 'op', 'a', { frequency: 'mensal', schedule: { mode: 'mensal', monthDays: [7], shift: 'depois' }, dueTime: '17:00' }),
    base('a7', 'Inventário avulso', 'op', 'b', { frequency: 'datas', schedule: { mode: 'datas', dates: ['2026-12-09'], shift: 'depois' }, dueTime: '09:30' }),
  ];
  s['boards/crediffato-rotinas-avisos'] = { sent: {
    'a1|2026-12-07|sup': '2026-12-07T15:00:00.000Z',
    'a1|2026-12-07|admin|x@y': '2026-12-07T15:00:00.000Z', // chave parcial por destinatário: ignorada
  } };
  return s;
}

const row = (id) => `#routines-list-agenda [data-routine-row="${id}"]`;
const text = (page, sel) => page.$eval(sel, e => e.textContent.replace(/\s+/g, ' ').trim());

async function goRoutines(page) {
  await page.click('#main-nav button[data-tab="routines"]');
  await page.waitForTimeout(500);
}

(async () => {
  const { browser, page, errs } = await open({ theme: 'escuro', seedData: seedAba(), timezoneId: TZ });
  page.setDefaultTimeout(5000);
  await goRoutines(page);

  await step('pendência de ontem aparece em .rt-hang, com "em atraso"', async () => {
    const hang = await text(page, '.rt-hang');
    assert.match(hang, /Relatório diário do caixa/);
    assert.match(hang, /em atraso/);
    assert.match(hang, /Ficou pendente/);
    const rows = await page.$$('.rt-hang .rt-hang-row');
    assert.strictEqual(rows.length, 1, 'pendências: ' + rows.length);
    assert.match(hang, /dom, 06\/12/);
    assert.match(await text(page, '.rt-hang .rt-clock .n'), /^1d 02h 20m$/);
  });

  await step('a mesma rotina na lista de hoje com .sla.late e escalonamento', async () => {
    assert.ok(await page.$(row('a1') + '.rt-late'), 'linha sem rt-late');
    assert.strictEqual(await text(page, row('a1') + ' .sla.late'), 'atrasada 2h20');
    const st = await page.$$eval(row('a1') + ' .esc .st', s => s.map(x => x.className + ':' + x.textContent.trim()));
    assert.strictEqual(st.length, 2, 'só supervisor e gestor: o admin não tem mais aviso de atraso');
    assert.match(st[0], /done/); assert.match(st[0], /Supervisor · 12:00/);
    assert.match(st[1], /done/); assert.match(st[1], /Gestor · 13:30/);
    assert.ok(await page.$(row('a1') + ' .esc .st.sent'), 'aviso do supervisor não marcado como enviado');
  });

  await step('pausada com .sla.paused e fora de .rt-hang', async () => {
    assert.strictEqual(await text(page, row('a5') + ' .sla.paused'), 'pausada até 20/12');
    assert.ok(await page.$(row('a5') + '.rt-paused'));
    assert.doesNotMatch(await text(page, '.rt-hang'), /Revisar scripts/);
  });

  await step('chips de prazo: vence em, faltam, no prazo', async () => {
    assert.strictEqual(await text(page, row('a2') + ' .sla.warn'), 'vence em 40 min');
    assert.strictEqual(await text(page, row('a3') + ' .sla.time'), 'faltam 3h40');
    assert.strictEqual(await text(page, row('a4') + ' .sla.ok'), 'no prazo');
    assert.strictEqual(await text(page, row('a2') + ' .rt-sla-col small'), 'prazo 15:00');
  });

  await step('mensal fica na aba Mensais (não na lista do dia); datas no dia marcado', async () => {
    assert.match(await text(page, '#routines-list-agenda'), /Do mês · em aberto[\s\S]*Fechamento mensal/i, 'mensal fora do bloco do mês');
    assert.ok(!(await page.$(row('a7'))), 'datas na lista de hoje');
    await page.click('#routines-week-strip [data-agenda-day="3"]');
    await page.waitForTimeout(200);
    assert.ok(await page.$(row('a7')), 'datas fora da quarta 09/12');
    assert.match(await text(page, row('a7') + ' .sla'), /vence em 2 dias/);
    await page.click('#routines-week-strip [data-agenda-day="1"]');
    await page.waitForTimeout(200);
  });

  await step('painel "Prazos de hoje": KPI e linha do tempo', async () => {
    assert.match(await text(page, '#routines-progress-panel'), /Prazos de hoje/);
    assert.ok(await text(page, '.rt-kpi .ok b'));   // a mensal agora fica na aba Mensais
    assert.strictEqual(await text(page, '.rt-kpi .bad b'), '2');   // ocorrências: a de ontem e a de hoje já vencida
    const tl = await page.$$eval('.rt-tl li', ls => ls.map(l => l.className + ' ' + l.querySelector('time').textContent + ' ' + l.querySelector(':scope > span').textContent));
    assert.deepStrictEqual(tl, [
      'done 10:00 Conferência de caixa',
      'late 12:00 Relatório diário do caixa',
      'now 14:20 agora',
      'warn 15:00 Backup das planilhas',
      ' 18:00 Relatório de filas',
    ]);
    assert.match(await text(page, '#routines-progress-panel'), /Datas/);
  });

  await step('Retomar e Pausar gravam só a rotina mexida', async () => {
    await page.click(row('a5') + ' [data-pause-routine]');
    await page.waitForTimeout(400);
    let all = (await boardDoc(page)).routines;
    const a5 = all.find(r => r.id === 'a5');
    assert.strictEqual(a5.pausedFrom, null); assert.strictEqual(a5.pausedUntil, null);
    assert.ok(!(await page.$(row('a5') + ' .sla.paused')), 'continua pausada na tela');
    await page.click(row('a3') + ' [data-pause-routine]');
    await page.waitForTimeout(400);
    all = (await boardDoc(page)).routines;
    const a3 = all.find(r => r.id === 'a3');
    assert.strictEqual(a3.pausedFrom, '2026-12-07'); assert.strictEqual(a3.pausedUntil, null);
    assert.strictEqual(await text(page, row('a3') + ' .sla.paused'), 'pausada');
    assert.deepStrictEqual(Object.keys(all.find(r => r.id === 'a2')).sort(), Object.keys(seedAba()['boards/crediffato'].routines[1]).sort());
  });

  await step('Concluir na pendência grava a data da ocorrência e tira do bloco', async () => {
    // a5 voltou a cobrar (retomada) e tem pendências mais antigas: a1 fica além das 4 primeiras
    assert.ok(!(await page.$('.rt-hang [data-toggle-routine="a1"]')), 'a1 deveria estar escondida');
    await page.click('.rt-hang [data-rt-hang-more]');
    await page.waitForTimeout(200);
    await page.click('.rt-hang [data-toggle-routine="a1"]');
    await page.waitForSelector('#routine-done-overlay.open'); // Concluir abre a janela de evidência (Task 6)
    await page.click('#routine-done-submit');
    await page.waitForTimeout(400);
    const a1 = (await boardDoc(page)).routines.find(r => r.id === 'a1');
    assert.ok(a1.completions.some(c => c.period === '2026-12-06'), JSON.stringify(a1.completions));
    assert.ok(!(await page.$('.rt-hang [data-toggle-routine="a1"]')), 'a1 continua no bloco');
    assert.match(await text(page, '.rt-hang .badge'), /^Ficaram pendentes · 5$/);
    assert.ok(await page.$(row('a1') + ' .sla.late'), 'hoje deixou de estar atrasada');
  });

  await step('#rotina=<id> troca para Rotinas e destaca a linha', async () => {
    await page.click('#main-nav button[data-tab="board"]');
    await page.waitForTimeout(300);
    await page.evaluate(() => { location.hash = '#rotina=a4'; });
    await page.waitForSelector(row('a4') + '.rt-flash', { timeout: 2000 });
    assert.ok(await page.isVisible('#routines-tab'));
    await page.waitForFunction(id => !document.querySelector(`[data-routine-row="${id}"].rt-flash`), 'a4', { timeout: 4000 });
  });

  await step('contador ao vivo: muda de estado sem recarregar (30 s)', async () => {
    await page.clock.setFixedTime(new Date('2026-12-07T15:05:00-03:00'));
    await page.waitForSelector(row('a2') + ' .sla.late', { timeout: 35000 });
    assert.strictEqual(await text(page, row('a2') + ' .sla.late'), 'atrasada 5 min');
  });

  await browser.close();

  await step('#rotina=<id> na carga da página', async () => {
    const o = await open({ theme: 'escuro', seedData: seedAba(), hash: '#rotina=a6', timezoneId: TZ });
    try {
      assert.ok(await o.page.isVisible('#routines-tab'), 'não abriu a aba Rotinas');
      assert.ok(await o.page.$('#routines-periodo-groups [data-routine-row="a6"]'), 'linha não renderizada na aba Mensais');
      errs.push(...o.errs);
    } finally { await o.browser.close(); }
  });

  for (const theme of ['escuro', 'claro']) {
    const o = await open({ theme, seedData: seedAba(), locale: 'pt-BR', timezoneId: TZ });
    await step(`foto da aba (${theme})`, async () => {
      await goRoutines(o.page);
      await o.page.waitForTimeout(2500);
      await o.page.screenshot({ path: path.join(OUT, `aba-rotinas-${theme}.png`), fullPage: true });
    });
    errs.push(...o.errs);
    await o.browser.close();
  }

  if (errs.length) console.log('erros na página:', JSON.stringify(errs.slice(0, 5)));
  const failed = results.filter(r => r[0] === 'FAIL').length;
  console.log(failed ? `FALHOU: ${failed} de ${results.length}` : `OK: ${results.length} passos`);
  process.exit(failed || errs.length ? 1 : 0);
})().catch(e => { console.error('FALHOU', e.message); process.exit(1); });
