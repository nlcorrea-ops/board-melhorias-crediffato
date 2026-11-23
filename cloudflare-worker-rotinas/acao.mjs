// Roda os avisos de rotina pelo GitHub Actions, com o mesmo código do Worker (worker.js).
// Uso (Node 22, sem dependências, sempre com TZ=UTC):
//   TZ=UTC node cloudflare-worker-rotinas/acao.mjs ciclo
//   TZ=UTC node cloudflare-worker-rotinas/acao.mjs verifica voce@crediffato.com.br
// Segredos vêm das variáveis de ambiente: ROBO_EMAIL, ROBO_SENHA, FIREBASE_API_KEY, FIREBASE_PROJECT,
// TEAMS_WEBHOOK_URL e BOARD_URL. Nada disso é impresso.
// Sai com código 1 quando algo falha, para a execução no Actions ficar vermelha.
import { fileURLToPath } from 'node:url';
import { runCycle, verifica, wallNow } from './worker.js';

// Fora da Cloudflare não há o limite de 50 chamadas por execução; este teto só evita um laço sem fim.
export const MAX_SUBREQUESTS = 400;
const ENV_KEYS = ['ROBO_EMAIL', 'ROBO_SENHA', 'FIREBASE_API_KEY', 'FIREBASE_PROJECT', 'TEAMS_WEBHOOK_URL', 'BOARD_URL'];
const REQUIRED = ['ROBO_EMAIL', 'ROBO_SENHA', 'FIREBASE_API_KEY', 'TEAMS_WEBHOOK_URL'];
const SECRET = ['ROBO_EMAIL', 'ROBO_SENHA', 'FIREBASE_API_KEY', 'TEAMS_WEBHOOK_URL'];
const CHECKS = ['login', 'leitura', 'gravacao', 'consulta', 'teams'];

// opts: { log, error, tzOffset, now } (os três últimos existem para os testes).
export async function main(argv, rawEnv, io, opts = {}) {
  const log = opts.log || console.log;
  const error = opts.error || console.error;
  const tzOffset = opts.tzOffset ?? new Date(0).getTimezoneOffset();
  const env = {};
  for (const k of ENV_KEYS) if (rawEnv && rawEnv[k]) env[k] = String(rawEnv[k]).trim();
  const secrets = SECRET.map(k => env[k]).filter(v => v && v.length >= 4);
  const scrub = s => secrets.reduce((acc, v) => acc.split(v).join('***'), String(s));
  const say = (fn, s) => fn(scrub(s));

  if (tzOffset !== 0) {
    say(error, 'erro: o processo precisa rodar com TZ=UTC (o relógio de Brasília é calculado a partir do UTC).');
    return 1;
  }
  const [mode, email] = argv || [];
  if (mode !== 'ciclo' && mode !== 'verifica') {
    say(error, 'uso: node cloudflare-worker-rotinas/acao.mjs ciclo | verifica <email>');
    return 1;
  }
  const missing = REQUIRED.filter(k => !env[k]);
  if (missing.length) {
    say(error, 'erro: segredo(s) não cadastrado(s) no GitHub: ' + missing.join(', '));
    return 1;
  }

  if (mode === 'verifica') {
    const out = await verifica(env, io, email);
    say(log, JSON.stringify(out));
    const bad = CHECKS.filter(k => out[k] !== true);
    if (bad.length) { say(error, 'falhou: ' + bad.join(', ')); return 1; }
    return 0;
  }

  try {
    const res = await runCycle(env, opts.now || wallNow(), io, { maxSubrequests: MAX_SUBREQUESTS });
    say(log, JSON.stringify(res));
    return 0;
  } catch (e) {
    say(error, 'rotinas: falhou: ' + ((e && e.message) || e));
    return 1;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const io = { fetch: (u, init) => globalThis.fetch(u, init) };
  main(process.argv.slice(2), process.env, io).then(
    code => { process.exitCode = code; },
    e => { console.error('rotinas: erro inesperado: ' + ((e && e.message) || e)); process.exitCode = 1; },
  );
}
