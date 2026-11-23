// Trava das outras abas: para cada aba (menos Rotinas), compara texto visível da .main-col e a
// lista de elementos (tag + classes) da aba visível com tests/e2e/ref/<aba>.txt.
// Uso: node tests/e2e/abas.e2e.js --ref   (grava as referências)
//      node tests/e2e/abas.e2e.js         (compara; sai com erro se algo mudou)
// Desenhos internos de <svg> ficam de fora (o mascote varia a cada carga).
// As fotos em tests/e2e/out/ são só para conferência humana.
const fs = require('fs');
const path = require('path');
const { open, closeModals, OUT } = require('./base');

const REF = path.join(__dirname, 'ref');
const WRITE = process.argv.includes('--ref');

function snapshot(page) {
  return page.evaluate(() => {
    const main = document.querySelector('.main-col');
    const panel = Array.from(document.querySelectorAll('.tab-panel')).find(p => p.offsetParent !== null || getComputedStyle(p).display !== 'none');
    const els = panel ? Array.from(panel.querySelectorAll('*')).filter(e => !(e.parentElement && e.parentElement.closest('svg'))).map(e => e.tagName.toLowerCase() + (typeof e.className === 'string' && e.className.trim() ? '.' + e.className.trim().split(/\s+/).sort().join('.') : '')) : ['(sem aba visível)'];
    return '## texto\n' + main.innerText.replace(/[ \t]+\n/g, '\n').trim() + '\n## elementos (' + (panel ? panel.id : '-') + ')\n' + els.join('\n') + '\n';
  });
}

function shortDiff(a, b) {
  const x = a.split('\n'), y = b.split('\n'), out = [];
  for (let i = 0; i < Math.max(x.length, y.length) && out.length < 12; i++) {
    if (x[i] !== y[i]) out.push(`  linha ${i + 1}\n    ref: ${x[i] === undefined ? '(fim)' : x[i]}\n    now: ${y[i] === undefined ? '(fim)' : y[i]}`);
  }
  return out.join('\n');
}

(async () => {
  fs.mkdirSync(REF, { recursive: true });
  const { browser, page, errs } = await open({ theme: 'escuro' });
  const tabs = await page.$$eval('#main-nav button[data-tab]', bs => bs.map(b => b.dataset.tab));
  let fails = 0, done = 0;
  for (const t of tabs) {
    if (t === 'routines') continue;
    const b = await page.$(`#main-nav button[data-tab="${t}"]`);
    if (!(await b.isVisible())) continue;
    await b.click();
    await page.waitForTimeout(900);
    await closeModals(page);
    await page.screenshot({ path: path.join(OUT, `aba-${t}.png`) });
    const snap = await snapshot(page);
    const file = path.join(REF, `${t}.txt`);
    done++;
    if (WRITE) { fs.writeFileSync(file, snap); continue; }
    if (!fs.existsSync(file)) { console.log(`FALTA referência: ${t}`); fails++; continue; }
    const ref = fs.readFileSync(file, 'utf8');
    if (ref !== snap) { fails++; console.log(`DIFERENTE: ${t}\n${shortDiff(ref, snap)}`); }
    else console.log(`igual: ${t}`);
  }
  await browser.close();
  if (errs.length) console.log('erros na página:', JSON.stringify(errs.slice(0, 5)));
  if (WRITE) { console.log(`referências gravadas: ${done} abas em ${REF}`); return; }
  if (fails) { console.log(`FALHOU: ${fails} aba(s) diferente(s)`); process.exit(1); }
  console.log(`OK: ${done} abas iguais à referência`);
})().catch(e => { console.error('FALHOU', e.message); process.exit(1); });
