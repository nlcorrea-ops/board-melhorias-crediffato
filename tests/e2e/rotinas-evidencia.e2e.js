// Concluir rotina com evidência comprimida (Task 6). Uso: node tests/e2e/rotinas-evidencia.e2e.js
// Relógio fixo em seg 07/12/2026 14:20 (ver base.js). Asserções pelo DOM e pelo Firestore falso.
const assert = require('assert');
const path = require('path');
const { open, boardDoc, seed, OUT } = require('./base');

const results = [];
async function step(name, fn) {
  try { await fn(); results.push(['ok', name]); console.log('ok   ', name); }
  catch (e) { results.push(['FAIL', name]); console.log('FAIL ', name, '\n     ', e.message.split('\n').slice(0, 20).join(' | ')); }
}

const TZ = 'America/Sao_Paulo';
const base = (id, title, sector, assigneeUid, extra) => ({
  id, title, description: '', sector, assigneeUid, wholeSector: false, frequency: 'diaria', scheduledDays: [],
  schedule: { mode: 'diaria', weekdaysOnly: false }, dueTime: '18:00', remindBeforeMin: 60, escalation: { sup: 0, gestor: 90, admin: 180 },
  requireEvidence: false, pausedFrom: null, pausedUntil: null,
  createdBy: 'a', createdByName: 'Natanael Correa', createdAt: '2026-12-07T10:00:00Z', completions: [], ...extra,
});
const done = (period, extra) => ({ period, at: period + 'T12:00:00.000Z', byUid: 'a', byName: 'Natanael Correa', ...extra });

function seedEv() {
  const s = seed();
  s['boards/crediffato'].routines = [
    // pendente de ontem (06/12, prazo 12:00) e atrasada hoje
    base('e1', 'Auditoria de 10 atendimentos', 'ql', 'a', { dueTime: '12:00', createdAt: '2026-12-05T10:00:00Z', completions: [done('2026-12-05')] }),
    base('e2', 'Backup das planilhas', 'op', 'a', { requireEvidence: true }),
    // conclusão gravada no formato antigo ("2026-12") não vale para a ocorrência de 07/12 (depois do SLA_START)
    base('e3', 'Fechamento mensal', 'op', 'a', { frequency: 'mensal', schedule: { mode: 'mensal', monthDays: [7], shift: 'depois' }, dueTime: '17:00',
      completions: [{ period: '2026-12', at: '2026-12-01T12:00:00.000Z', byUid: 'a', byName: 'Natanael Correa' }] }),
    // conclusão de 300 dias atrás: some quando a rotina é concluída de novo
    base('e4', 'Conferência de caixa', 'cv', 'a', { completions: [done('2026-02-10')] }),
  ];
  return s;
}

const fakefs = page => page.evaluate(() => JSON.parse(localStorage.getItem('__fakefs') || '{}'));
const evDocs = async page => Object.entries(await fakefs(page)).filter(([k]) => k.startsWith('boards/crediffato-ev-'));
const routine = async (page, id) => (await boardDoc(page)).routines.find(r => r.id === id);
const text = (page, sel) => page.$eval(sel, e => e.textContent.replace(/\s+/g, ' ').trim());
const todayRow = id => `#routines-list-agenda [data-routine-row="${id}"]`;

// PNG 2000x1200 parecido com um print de tela (texto, faixas, gráficos), gerado no próprio navegador.
const MAKE_PNG = `(async () => {
  const c = document.createElement('canvas'); c.width = 2000; c.height = 1200;
  const g = c.getContext('2d');
  g.fillStyle = '#f4f6fa'; g.fillRect(0, 0, 2000, 1200);
  g.fillStyle = '#1d2a44'; g.fillRect(0, 0, 2000, 90);
  g.fillStyle = '#fff'; g.font = 'bold 40px sans-serif'; g.fillText('Relatório de auditoria', 40, 60);
  for (let i = 0; i < 26; i++) {
    g.fillStyle = i % 2 ? '#ffffff' : '#e9edf5'; g.fillRect(40, 130 + i * 40, 1200, 40);
    g.fillStyle = '#333'; g.font = '22px sans-serif';
    g.fillText('Atendimento ' + (1000 + i * 37) + ' · operador ' + (i % 7) + ' · nota ' + (60 + (i * 13) % 40), 56, 158 + i * 40);
  }
  for (let i = 0; i < 12; i++) { g.fillStyle = 'hsl(' + i * 30 + ',60%,55%)'; g.fillRect(1300 + i * 52, 1100 - (i * 67) % 700 - 100, 40, (i * 67) % 700 + 100); }
  const blob = await new Promise(r => c.toBlob(r, 'image/png'));
  return blob;
})()`;

async function pastePng(page) {
  await page.evaluate(async src => {
    const blob = await eval(src);
    const file = new File([blob], 'print-auditoria.png', { type: 'image/png' });
    const dt = new DataTransfer(); dt.items.add(file);
    document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }, MAKE_PNG);
}
async function pngBuffer(page) {
  const b64 = await page.evaluate(async src => {
    const blob = await eval(src);
    const buf = new Uint8Array(await blob.arrayBuffer());
    let s = ''; for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
    return btoa(s);
  }, MAKE_PNG);
  return Buffer.from(b64, 'base64');
}

async function goRoutines(page) {
  await page.click('#main-nav button[data-tab="routines"]');
  await page.waitForTimeout(500);
}
const waitClosed = page => page.waitForFunction(() => !document.querySelector('#routine-done-overlay.open'), null, { timeout: 4000 });

(async () => {
  const { browser, page, errs } = await open({ theme: 'escuro', seedData: seedEv(), locale: 'pt-BR', timezoneId: TZ });
  page.setDefaultTimeout(5000);
  page.on('dialog', d => d.accept());
  await goRoutines(page);

  await step('Concluir na pendência abre a janela com o atraso', async () => {
    await page.click('.rt-hang [data-routine-row="e1"] [data-toggle-routine]');
    await page.waitForSelector('#routine-done-overlay.open');
    const sub = await text(page, '#routine-done-sub');
    assert.strictEqual(sub, 'Auditoria de 10 atendimentos · prazo 12:00 · concluindo com 1d 2h de atraso');
    assert.ok(await page.$('#routine-done-sub .late'), 'atraso sem destaque');
    assert.ok(await page.isVisible('#routine-done-drop'));
    assert.ok(!(await page.isVisible('#routine-done-file')), 'arquivo aparece antes de anexar');
    assert.strictEqual(await page.getAttribute('#routine-done-camera', 'capture'), 'environment');
    assert.strictEqual(await page.getAttribute('#routine-done-camera', 'accept'), 'image/*');
    assert.strictEqual(await page.$eval('#routine-done-submit', b => b.disabled), false);
    assert.deepStrictEqual(await evDocs(page), []);
  });

  await step('colar PNG 2000x1200 comprime e mostra o tamanho', async () => {
    await pastePng(page);
    await page.waitForSelector('#routine-done-file:not([hidden])', { timeout: 8000 });
    await page.waitForFunction(() => /→/.test(document.querySelector('#routine-done-stats').textContent), null, { timeout: 8000 });
    const stats = await text(page, '#routine-done-stats');
    assert.match(stats, /^[\d,]+ (KB|MB) → \d+ KB · 1600 px$/, stats);
    assert.strictEqual(await text(page, '#routine-done-name'), 'print-auditoria.png');
    assert.match(await page.getAttribute('#routine-done-file img', 'src'), /^data:image\/webp/);
  });

  await step('foto do modal com imagem (escuro)', async () => {
    await page.fill('#routine-done-note', 'Atrasou por queda do discador entre 10h e 12h.');
    await page.waitForTimeout(1800);
    await page.screenshot({ path: path.join(OUT, 'rotina-evidencia-escuro.png') });
  });

  await step('concluir grava evidência comprimida e a conclusão da pendência', async () => {
    await page.click('#routine-done-submit');
    await waitClosed(page);
    await page.waitForTimeout(300);
    const docs = await evDocs(page);
    assert.strictEqual(docs.length, 1, 'documentos de evidência: ' + docs.length);
    const [key, ev] = docs[0];
    const evId = key.replace('boards/crediffato-ev-', '');
    assert.ok(ev.full.length < 250 * 1024, 'full ' + ev.full.length);
    assert.ok(ev.thumb.length < 20 * 1024, 'thumb ' + ev.thumb.length);
    assert.match(ev.full, /^data:image\/webp/);
    assert.match(ev.thumb, /^data:image\/webp/);
    assert.strictEqual(ev.routineId, 'e1');
    assert.strictEqual(ev.period, '2026-12-06');
    assert.strictEqual(ev.byUid, 'a');
    assert.strictEqual(ev.byName, 'Natanael Correa');
    assert.strictEqual(typeof ev.createdAt, 'string');
    assert.match(ev.createdAt, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
    const c = (await routine(page, 'e1')).completions.find(x => x.period === '2026-12-06');
    assert.ok(c, 'sem conclusão de 06/12');
    assert.strictEqual(c.lateMin, 1580);
    assert.strictEqual(c.evidenceId, evId);
    assert.strictEqual(c.link, null);
    assert.strictEqual(c.note, 'Atrasou por queda do discador entre 10h e 12h.');
    assert.strictEqual(c.byUid, 'a');
    assert.ok(!(await page.$('.rt-hang [data-routine-row="e1"]')), 'pendência continua na tela');
  });

  await step('linha concluída mostra a miniatura da evidência', async () => {
    await page.click('#routines-week-strip [data-agenda-day="0"]');
    await page.waitForSelector(todayRow('e1') + ' .rt-ev img[src^="data:image/webp"]', { timeout: 4000 });
    assert.match(await text(page, todayRow('e1') + ' .rt-ev'), /evidência/);
    await page.waitForTimeout(700);
    await (await page.$(todayRow('e1'))).screenshot({ path: path.join(OUT, 'rotina-evidencia-linha-escuro.png') });
  });

  await step('Desfazer apaga a conclusão e o documento da evidência', async () => {
    await page.click(todayRow('e1') + ' [data-toggle-routine]');
    await page.waitForFunction(() => !Object.keys(JSON.parse(localStorage.getItem('__fakefs'))).some(k => k.startsWith('boards/crediffato-ev-')), null, { timeout: 4000 });
    assert.ok(!(await routine(page, 'e1')).completions.some(x => x.period === '2026-12-06'));
    assert.ok(!(await page.isVisible('#routine-done-overlay.open')), 'Desfazer abriu a janela');
    await page.click('#routines-week-strip [data-agenda-day="1"]');
    await page.waitForTimeout(300);
  });

  await step('pede evidência: sem imagem e sem link, Concluir desabilitado', async () => {
    await page.click(todayRow('e2') + ' [data-toggle-routine]');
    await page.waitForSelector('#routine-done-overlay.open');
    assert.strictEqual(await text(page, '#routine-done-sub'), 'Backup das planilhas · prazo 18:00 · no prazo');
    assert.strictEqual(await page.$eval('#routine-done-submit', b => b.disabled), true);
    assert.strictEqual(await text(page, '#routine-done-msg'), 'Anexe um print, foto ou link para concluir.');
    await page.fill('#routine-done-link', 'onedrive/arquivo');
    assert.strictEqual(await page.$eval('#routine-done-submit', b => b.disabled), true);
    assert.strictEqual(await text(page, '#routine-done-msg'), 'O link precisa começar com https://');
    await page.fill('#routine-done-link', 'https://crediffato.sharepoint.com/x');
    assert.strictEqual(await page.$eval('#routine-done-submit', b => b.disabled), false);
    assert.strictEqual(await text(page, '#routine-done-msg'), '');
  });

  await step('foto do modal sem imagem (pede evidência)', async () => {
    await page.fill('#routine-done-link', '');
    await page.waitForTimeout(600);
    await page.screenshot({ path: path.join(OUT, 'rotina-evidencia-vazio-escuro.png') });
    await page.fill('#routine-done-link', 'https://crediffato.sharepoint.com/x');
  });

  await step('concluir só com link grava link, sem evidência e lateMin 0', async () => {
    await page.click('#routine-done-submit');
    await waitClosed(page);
    await page.waitForTimeout(300);
    const c = (await routine(page, 'e2')).completions.find(x => x.period === '2026-12-07');
    assert.ok(c, 'sem conclusão');
    assert.strictEqual(c.link, 'https://crediffato.sharepoint.com/x');
    assert.strictEqual(c.evidenceId, null);
    assert.strictEqual(c.lateMin, 0);
    assert.strictEqual(c.note, null);
    assert.deepStrictEqual(await evDocs(page), []);
  });

  await step('Escolher arquivo, remover e Cancelar não gravam nada', async () => {
    await page.click(todayRow('e1') + ' [data-toggle-routine]');
    await page.waitForSelector('#routine-done-overlay.open');
    await page.setInputFiles('#routine-done-pick', { name: 'foto.png', mimeType: 'image/png', buffer: await pngBuffer(page) });
    await page.waitForSelector('#routine-done-file:not([hidden])', { timeout: 8000 });
    await page.click('#routine-done-remove');
    assert.ok(!(await page.isVisible('#routine-done-file')), 'remover não escondeu');
    await page.click('#routine-done-cancel');
    await waitClosed(page);
    assert.deepStrictEqual(await evDocs(page), []);
    assert.ok(!(await routine(page, 'e1')).completions.some(x => x.period === '2026-12-07'));
  });

  await step('arrastar imagem e concluir apaga conclusões com mais de 180 dias', async () => {
    await page.click(todayRow('e4') + ' [data-toggle-routine]');
    await page.waitForSelector('#routine-done-overlay.open');
    await page.evaluate(async src => {
      const blob = await eval(src);
      const dt = new DataTransfer(); dt.items.add(new File([blob], 'arrastada.png', { type: 'image/png' }));
      const el = document.getElementById('routine-done-drop');
      el.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true }));
      el.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
    }, MAKE_PNG);
    await page.waitForSelector('#routine-done-file:not([hidden])', { timeout: 8000 });
    assert.strictEqual(await text(page, '#routine-done-name'), 'arrastada.png');
    await page.click('#routine-done-submit');
    await waitClosed(page);
    await page.waitForTimeout(300);
    const r = await routine(page, 'e4');
    assert.deepStrictEqual(r.completions.map(c => c.period), ['2026-12-07']);
    assert.ok(r.completions[0].evidenceId);
    // as outras rotinas não ganharam os campos da normalização só por causa desta gravação
    const e3 = await routine(page, 'e3');
    assert.strictEqual(e3.completions.length, 1);
  });

  await step('conclusão no formato antigo não vale para ocorrência depois do SLA_START', async () => {
    assert.strictEqual(await text(page, todayRow('e3') + ' [data-toggle-routine]'), 'Concluir');
    assert.ok(!(await page.$(todayRow('e3') + ' .routine-check-dot.done')), 'marcada como feita');
    assert.ok(!(await page.$(todayRow('e3') + ' .sla.ok')), 'chip de no prazo');
  });

  await browser.close();

  await step('conclusão no formato antigo vale para ocorrência antes do SLA_START', async () => {
    const s = seed();
    s['boards/crediffato'].routines = [
      base('l1', 'Revisão semanal antiga', 'op', 'a', { frequency: 'mensal', schedule: { mode: 'semanal', weekdays: [0, 3], shift: 'manter' },
        createdAt: '2026-11-01T10:00:00Z', completions: [{ period: '2026-11', at: '2026-11-22T13:00:00.000Z', byUid: 'a', byName: 'Natanael Correa' }] }),
    ];
    const o = await open({ theme: 'escuro', seedData: s, timezoneId: TZ, now: '2026-11-28T12:00:00-03:00' });
    try {
      await goRoutines(o.page);
      await o.page.click('#routines-week-strip [data-agenda-day="0"]'); // dom 22/11, antes do SLA_START
      await o.page.waitForTimeout(300);
      assert.strictEqual(await text(o.page, todayRow('l1') + ' [data-toggle-routine]'), 'Desfazer');
      assert.ok(await o.page.$(todayRow('l1') + ' .sla.ok'), 'sem chip de no prazo');
      await o.page.click('#routines-week-strip [data-agenda-day="3"]'); // qua 25/11
      await o.page.waitForTimeout(300);
      assert.strictEqual(await text(o.page, todayRow('l1') + ' [data-toggle-routine]'), 'Concluir');
      assert.ok(!(await o.page.$(todayRow('l1') + ' .sla.ok')), 'chip de no prazo no dia 25');
      errs.push(...o.errs);
    } finally { await o.browser.close(); }
  });

  await step('foto do modal com imagem (claro)', async () => {
    const o = await open({ theme: 'claro', seedData: seedEv(), locale: 'pt-BR', timezoneId: TZ });
    try {
      await goRoutines(o.page);
      await o.page.click('.rt-hang [data-routine-row="e1"] [data-toggle-routine]');
      await o.page.waitForSelector('#routine-done-overlay.open');
      await pastePng(o.page);
      await o.page.waitForSelector('#routine-done-file:not([hidden])', { timeout: 8000 });
      await o.page.fill('#routine-done-link', 'https://crediffato.sharepoint.com/sites/qualidade/auditoria');
      await o.page.waitForTimeout(1800);
      await o.page.screenshot({ path: path.join(OUT, 'rotina-evidencia-claro.png') });
      errs.push(...o.errs);
    } finally { await o.browser.close(); }
  });

  if (errs.length) console.log('erros na página:', JSON.stringify(errs.slice(0, 5)));
  const failed = results.filter(r => r[0] === 'FAIL').length;
  console.log(failed ? `FALHOU: ${failed} de ${results.length}` : `OK: ${results.length} passos`);
  process.exit(failed || errs.length ? 1 : 0);
})().catch(e => { console.error('FALHOU', e.message); process.exit(1); });
