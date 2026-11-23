// Pop-up de atraso e lembretes das rotinas (Task 7). Uso: node tests/e2e/rotinas-popup.e2e.js
// Relógio em seg 07/12/2026 13:31 (Brasília). Fotos em tests/e2e/out/rotina-popup-*.png.
const assert = require('assert');
const path = require('path');
const { open, seed, OTHERS, OUT } = require('./base');

const results = [];
async function step(name, fn) {
  try { await fn(); results.push(['ok', name]); console.log('ok   ', name); }
  catch (e) { results.push(['FAIL', name]); console.log('FAIL ', name, '\n     ', e.message.split('\n').slice(0, 20).join(' | ')); }
}

const TZ = 'America/Sao_Paulo';
const NOW = '2026-12-07T13:31:00-03:00';
const CARLA = OTHERS.find(u => u.uid === 'c');  // gestor de ql e cv
const BRUNO = OTHERS.find(u => u.uid === 'b');  // operador de op
const rot = (id, title, sector, assigneeUid, extra) => ({
  id, title, description: '', sector, assigneeUid, wholeSector: false, frequency: 'diaria', scheduledDays: [],
  schedule: { mode: 'diaria' }, dueTime: '18:00', remindBeforeMin: 60, escalation: { sup: 0, gestor: 90, admin: 180 },
  requireEvidence: false, pausedFrom: null, pausedUntil: null,
  createdBy: 'a', createdByName: 'Natanael Correa', createdAt: '2026-12-07T10:00:00Z', completions: [], ...extra,
});
function seedPopup() {
  const s = seed();
  s['boards/crediffato'].routines = [
    rot('p1', 'Auditoria de 10 atendimentos', 'ql', 'd', { dueTime: '12:00' }),           // atrasada 1h31: gestor às 13:30
    rot('p2', 'Conferência de convênios', 'cv', 'd', { dueTime: '12:45', escalation: { sup: 0, gestor: 30, admin: 180 } }), // 46 min
    rot('p3', 'Backup das planilhas', 'ql', 'c', { dueTime: '14:00' }),                    // lembrete para Carla
    rot('p4', 'Relatório de filas', 'op', 'b', { dueTime: '18:00' }),
  ];
  return s;
}

const visible = (page, sel) => page.$eval(sel, e => !!(e.offsetWidth || e.offsetHeight)).catch(() => false);
const text = (page, sel) => page.$eval(sel, e => e.textContent.replace(/\s+/g, ' ').trim());

(async () => {
  // 1. Gestor do setor: aparece o pop-up da rotina mais atrasada, com "+1".
  let s = await open({ theme: 'escuro', seedData: seedPopup(), timezoneId: TZ, now: NOW, user: CARLA, keepModals: true });
  let page = s.page;
  page.setDefaultTimeout(5000);

  await step('gestor do setor vê o pop-up "Rotina em atraso no seu time"', async () => {
    assert.ok(await visible(page, '.rt-alert'), 'pop-up não apareceu');
    assert.strictEqual(await text(page, '.rt-alert h3'), 'Rotina em atraso no seu time');
    assert.strictEqual(await text(page, '.rt-alert p.why'), 'Você está recebendo porque passou 1h30 do prazo e ainda não foi concluída.');
    assert.strictEqual(await text(page, '.rt-alert .card .t'), 'Auditoria de 10 atendimentos');
    assert.strictEqual(await text(page, '.rt-alert .card .m'), 'Qualidade · Pedro Alves · prazo 12:00 · atrasada 1h31');
    const st = await page.$$eval('.rt-alert .esc .st', x => x.map(e => e.className + ':' + e.textContent.trim()));
    assert.deepStrictEqual(st.map(x => x.replace(/^st /, '')), ['done:SSupervisor', 'done:GVocê', 'next:AAdmin às 15:00']);
    assert.strictEqual(await text(page, '.rt-alert .more'), 'Mais 1 rotina em atraso');
    const btns = await page.$$eval('.rt-alert .acts button', b => b.map(x => x.textContent.trim()));
    assert.deepStrictEqual(btns, ['Lembrar em 30 min', 'Ver rotina']);
  });

  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(OUT, 'rotina-popup-escuro.png') });
  await step('lembrete aparece como aviso no canto e some em 8 s', async () => {
    assert.strictEqual(await text(page, '.rt-toast b'), 'Backup das planilhas vence às 14:00');
    assert.strictEqual(await text(page, '.rt-toast span:not(.ic)'), 'Faltam 29 min · Carla Souza');
    await page.waitForSelector('.rt-toast', { state: 'detached', timeout: 12000 });
  });


  await step('fechar marca como visto e não aparece de novo ao recarregar', async () => {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    assert.ok(!(await visible(page, '.rt-alert')), 'pop-up continuou aberto');
    const seen = await page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('rtSeen:')).sort());
    assert.deepStrictEqual(seen, ['rtSeen:p1|2026-12-07|gestor', 'rtSeen:p2|2026-12-07|gestor', 'rtSeen:p3|2026-12-07|lembrete']);
    await page.reload();
    await page.waitForFunction(() => (document.getElementById('user-email') || {}).textContent === 'Carla Souza');
    await page.waitForTimeout(1200);
    assert.ok(!(await visible(page, '.rt-alert')), 'pop-up voltou depois de visto');
    assert.ok(!(await page.$('.rt-toast')), 'lembrete voltou depois de visto');
  });
  if (s.errs.length) console.log('erros na página:', JSON.stringify(s.errs.slice(0, 5)));
  await s.browser.close();

  // 2. Operador de outro setor: nada.
  s = await open({ theme: 'escuro', seedData: seedPopup(), timezoneId: TZ, now: NOW, user: BRUNO, keepModals: true });
  await step('operador de outro setor não vê o pop-up', async () => {
    assert.ok(!(await visible(s.page, '.rt-alert')), 'operador viu o pop-up');
  });
  await s.browser.close();

  // 3. Lembrar em 30 min: some e volta depois de 30 min (verificação a cada 5 min).
  s = await open({ theme: 'escuro', seedData: seedPopup(), timezoneId: TZ, now: NOW, user: CARLA, keepModals: true, clock: 'install' });
  page = s.page;
  page.setDefaultTimeout(5000);
  await step('"Lembrar em 30 min" esconde e o pop-up volta 30 min depois', async () => {
    assert.ok(await visible(page, '.rt-alert'), 'pop-up não apareceu');
    await page.click('.rt-alert .acts button.btn-secondary');
    await page.waitForTimeout(300);
    assert.ok(!(await visible(page, '.rt-alert')), 'pop-up continuou aberto');
    const snooze = await page.evaluate(() => localStorage.getItem('rtSnooze:p1|2026-12-07|gestor'));
    const at = Number(snooze) - new Date(NOW).getTime(); // o relógio andou uns segundos desde a abertura
    assert.ok(at >= 30 * 60000 && at < 31 * 60000, 'snooze: ' + snooze);
    await page.clock.fastForward('10:00');
    await page.waitForTimeout(300);
    assert.ok(!(await visible(page, '.rt-alert')), 'voltou antes dos 30 min');
    await page.clock.fastForward('21:00');
    await page.waitForTimeout(500);
    assert.ok(await visible(page, '.rt-alert'), 'não voltou depois dos 30 min');
  });
  await step('"Ver rotina" leva à rotina na aba Rotinas', async () => {
    await page.click('.rt-alert .acts button.btn-primary');
    await page.waitForTimeout(500);
    assert.ok(!(await visible(page, '.rt-alert')));
    assert.ok(await page.$('#main-nav button[data-tab="routines"].active'), 'aba Rotinas não abriu');
  });
  if (s.errs.length) console.log('erros na página:', JSON.stringify(s.errs.slice(0, 5)));
  await s.browser.close();

  // 4. Tema claro e celular (390 px).
  s = await open({ theme: 'claro', seedData: seedPopup(), timezoneId: TZ, now: NOW, user: CARLA, keepModals: true });
  await s.page.screenshot({ path: path.join(OUT, 'rotina-popup-claro.png') });
  await s.browser.close();
  s = await open({ theme: 'escuro', seedData: seedPopup(), timezoneId: TZ, now: NOW, user: CARLA, keepModals: true, viewport: { width: 390, height: 844 } });
  await step('no celular o pop-up cabe em 390 px', async () => {
    const box = await s.page.$eval('.rt-alert', e => { const r = e.getBoundingClientRect(); return { l: r.left, r: r.right }; });
    assert.ok(box.l >= 0 && box.r <= 390, JSON.stringify(box));
    const sw = await s.page.evaluate(() => document.documentElement.scrollWidth);
    assert.ok(sw <= 390, 'rolagem lateral: ' + sw);
  });
  await s.page.screenshot({ path: path.join(OUT, 'rotina-popup-celular.png') });
  await s.browser.close();

  const fails = results.filter(r => r[0] === 'FAIL').length;
  console.log(fails ? `FALHOU: ${fails} de ${results.length}` : `OK: ${results.length} passos`);
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error('FALHOU', e.message); process.exit(1); });
