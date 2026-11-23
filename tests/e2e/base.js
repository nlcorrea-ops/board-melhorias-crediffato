// Monta o board com Firebase falso (Firestore em localStorage '__fakefs') para os testes e2e.
// Uso: const { open, SEED } = require('./base'); const { browser, page, errs } = await open({ theme: 'escuro' });
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const REPO = path.resolve(__dirname, '..', '..');
const OUT = path.join(__dirname, 'out');
const NOW = '2026-12-07T14:20:00-03:00'; // segunda-feira, relógio fixo para tudo ficar igual entre execuções
const FAKEFS = fs.readFileSync(path.join(__dirname, 'fakefs.js'), 'utf8');
const MODS = {
  'firebase-app.js': 'export function initializeApp(c){return {c};}',
  'firebase-firestore.js': FAKEFS,
  'firebase-auth.js': `export function getAuth(){return {};} export function onAuthStateChanged(a,cb){setTimeout(()=>cb(window.__FAKE_USER),50);return ()=>{};}
    export const signInWithEmailAndPassword=async()=>{}, signOut=async()=>{}, sendPasswordResetEmail=async()=>{}, verifyPasswordResetCode=async()=>{}, confirmPasswordReset=async()=>{}, verifyBeforeUpdateEmail=async()=>{};`,
  'firebase-storage.js': 'export const getStorage=()=>({}), ref=()=>({}), uploadBytes=async()=>{}, getDownloadURL=async()=>"", deleteObject=async()=>{};',
};
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript', '.mjs': 'application/javascript', '.png': 'image/png', '.svg': 'image/svg+xml', '.css': 'text/css', '.json': 'application/json', '.txt': 'text/plain; charset=utf-8' };

const USER = { uid: 'a', email: 'natanael@exemplo.com', name: 'Natanael Correa', role: 'admin', assignedAreas: ['op', 'ql', 'pa', 'cv'] };
const OTHERS = [
  { uid: 'b', email: 'bruno@exemplo.com', name: 'Bruno Reis', role: 'operador', assignedAreas: ['op'] },
  { uid: 'c', email: 'carla@exemplo.com', name: 'Carla Souza', role: 'gestor', assignedAreas: ['ql', 'cv'] },
  { uid: 'd', email: 'pedro@exemplo.com', name: 'Pedro Alves', role: 'supervisor', assignedAreas: ['ql'] },
];
const rot = (id, title, sector, frequency, assigneeUid, extra = {}) => ({ id, title, description: 'Instruções da rotina ' + title, sector, frequency, assigneeUid, wholeSector: false, scheduledDays: [], createdBy: 'a', createdByName: 'Natanael Correa', createdAt: '2026-11-01T10:00:00Z', completions: [], ...extra });
const ROUTINES = [
  rot('r1', 'Conferência de caixa', 'cv', 'diaria', 'a', { completions: [{ period: '2026-12-07', at: '2026-12-07T12:00:00.000Z', byUid: 'a', byName: 'Natanael Correa' }] }),
  rot('r2', 'Relatório de filas do WhatsApp', 'op', 'diaria', 'b'),
  rot('r3', 'Auditoria de 10 atendimentos', 'ql', 'semanal', 'c', { scheduledDays: [1, 3] }),
  rot('r4', 'Fechamento mensal de custos', 'op', 'mensal', 'a'),
  rot('r5', 'Revisar scripts de cobrança', 'pa', 'semanal', 'b', { scheduledDays: [5] }),
  rot('r6', 'Backup das planilhas', 'op', 'diaria', 'a', { wholeSector: true }),
  rot('r7', 'Treinamento de novos operadores', 'ql', 'mensal', 'c'),
  rot('r8', 'Renovação de contratos', 'cv', 'anual', 'a'),
];
function seed() {
  const s = { 'boards/crediffato': {
    sectors: [{ key: 'op', label: 'Operações' }, { key: 'ql', label: 'Qualidade' }, { key: 'pa', label: 'PA Digital' }, { key: 'cv', label: 'Convênio' }],
    directory: [USER, ...OTHERS].map(u => ({ ...u, disabled: false })), statuses: {}, customItems: [], routines: JSON.parse(JSON.stringify(ROUTINES)) } };
  for (const u of [USER, ...OTHERS]) s['users/' + u.uid] = { email: u.email, name: u.name, role: u.role, assignedAreas: u.assignedAreas };
  return s;
}

// user: quem entra (padrão USER). keepModals: não fecha as janelas abertas ao entrar (pop-up de rotinas).
// clock 'install': relógio falso que anda e aceita page.clock.fastForward (padrão: hora fixa).
async function open({ theme = 'escuro', seedData = seed(), viewport = { width: 1440, height: 900 }, locale, hash = '', timezoneId, now = NOW, user = USER, keepModals = false, clock = 'fixed' } = {}) {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport, ...(locale ? { locale } : {}), ...(timezoneId ? { timezoneId } : {}) });
  const VER = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8').match(/const APP_VERSION = "([^"]+)"/)[1];
  await ctx.addInitScript(([sd, V, ua, tema]) => {
    window.__FAKE_USER = ua;
    if (!localStorage.getItem('__fakefs')) localStorage.setItem('__fakefs', JSON.stringify(sd));
    localStorage.setItem('theme', tema); localStorage.setItem('appLoginVersion', V);
  }, [seedData, VER, user, theme]);
  await ctx.route('**/*', r => {
    const u = new URL(r.request().url());
    if (u.host === 'board.test') {
      const f = path.join(REPO, u.pathname === '/' ? 'index.html' : decodeURIComponent(u.pathname));
      if (!f.startsWith(REPO) || !fs.existsSync(f)) return r.fulfill({ status: 404, body: '' });
      return r.fulfill({ path: f, contentType: TYPES[path.extname(f)] || 'application/octet-stream' });
    }
    const name = u.pathname.split('/').pop();
    if (u.host === 'www.gstatic.com' && MODS[name]) return r.fulfill({ body: MODS[name], contentType: 'application/javascript' });
    if (u.host === 'fonts.googleapis.com' || u.host === 'fonts.gstatic.com') return r.continue().catch(() => r.abort());
    return r.abort();
  });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', e => errs.push(e.message));
  if (clock === 'install') await page.clock.install({ time: new Date(now) });
  else await page.clock.setFixedTime(new Date(now));
  await page.goto('http://board.test/index.html' + hash);
  await page.waitForFunction(n => (document.getElementById('user-email') || {}).textContent === n, user.name, { timeout: 20000 });
  await page.waitForTimeout(1200);
  if (!keepModals) await closeModals(page);
  return { browser, ctx, page, errs };
}

async function closeModals(page) {
  await page.keyboard.press('Escape');
  await page.evaluate(() => document.querySelectorAll('.modal-overlay.open, .modal-overlay.show').forEach(m => m.classList.remove('open', 'show')));
  await page.waitForTimeout(250);
}

// Documento principal do board, lido de volta do Firestore falso.
async function boardDoc(page) {
  return page.evaluate(() => JSON.parse(localStorage.getItem('__fakefs') || '{}')['boards/crediffato']);
}

module.exports = { open, closeModals, boardDoc, seed, REPO, OUT, NOW, USER, OTHERS };
