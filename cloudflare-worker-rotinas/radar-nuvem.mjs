// Radar da operação na nuvem (GitHub Actions), sem depender do PC de ninguém.
// Cada execução faz RADAR_RODADAS testes (padrão 14), um por minuto; o agendamento a cada 15 min emenda uma execução na outra.
// Teste = abrir o endereço do sistema (sem login): resposta HTTP < 500 = no ar. Queda = 2 testes seguidos com falha; volta = 1 bom.
// Se a rede do próprio Actions falhar (referências fora também), a rodada não conta.
// Grava no Firestore (mesma conta do robô de rotinas):
//   boards/radar-operacao        estado atual, últimos testes, incidentes e eventos (o que a página do Radar mostra)
//   boards/radar-dia-AAAA-MM-DD  linha do tempo do dia: 1 letra por minuto por sistema (o = no ar, l = lento, x = falhou, - = sem teste)
// Opcional: RADAR_ALERTA_EMAILS (e-mails do Teams separados por vírgula) recebem cartão na queda e na volta, pelo mesmo webhook das rotinas.
// Uso: TZ=UTC node cloudflare-worker-rotinas/radar-nuvem.mjs [rodadas]
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { toFs, fromFs, teamsEmailFor } from './worker.js';

export const SISTEMAS = [
  { id: 'crm', nuvem: false, nome: 'SmartNX CRM', url: 'https://crediffato.smartnx.io/crm/', limite: 98 },
  { id: 'suite', nome: 'NX Suite', url: 'https://nxsuite.smartnx.io/', limite: 98 },
  { id: 'metrics', nome: 'NX Metrics', url: 'https://metrics.smartnx.io/', limite: 98 },
  { id: 'helpdesk', nome: 'NX Helpdesk', url: 'https://supermuffatohelpdesk.smartnx.io/', limite: 98 },
  { id: 'sippulse', nome: 'SipPulse (VoIP)', url: 'http://nxvoip.smartnx.io:8080/', limite: 98 },
  { id: 'cobransaas', nome: 'CobranSaaS', url: 'https://crediffato.cobransaas.com.br/', limite: 95 },
  { id: 'checkgo', nome: 'CheckGo Totem', url: 'https://checkgo-manager.mob4pay.com/', limite: 95 },
  { id: 'myinsights', nuvem: false, nome: 'MyInsights (MGITECH)', url: 'https://myinsights.com.br/', limite: 95 },
  { id: 'rpe', nome: 'RPE Chamados', url: 'https://rpetech.atlassian.net/', limite: 95 },
  { id: 'smartjira', nome: 'Smart Chamados', url: 'https://smartnx.atlassian.net/', limite: 95 },
  { id: 'glpi', nuvem: false, nome: 'GLPI Muffato', url: 'https://suporte.muffato.com.br/', limite: 95 },
  { id: 'site', nome: 'Site Crediffato', url: 'https://www.crediffato.com.br/', limite: 95 },
  // 22/12/2026: lista do Natanael (Templates testa só o Google Planilhas, sem o endereço da planilha: o repositório é público)
  { id: 'kear', nome: 'KEAR (Klok)', url: 'https://kear.klok.tech/muffato/', limite: 95 },
  { id: 'smile', nome: 'SmileGo', url: 'https://crediffato.onboarding.smilego.io/', limite: 95 },
  { id: 'mob', nome: 'Mob4pay Admin', url: 'https://admin.mob4pay.com/', limite: 95 },
  { id: 'mdm', nome: 'MDM Hub', url: 'https://portal.mdm-hub.com/login', limite: 95 },
  { id: 'nxsocial', nome: 'NX Social (Sprout)', url: 'https://app.sproutsocial.com/', limite: 95 },
  { id: 'retcred', nome: 'Retaguarda Crediffato', url: 'https://crediffato.prc.rpe.tech/Controle?manipulador=Login&acao=login', limite: 95 },
  { id: 'retconv', nome: 'Retaguarda Convênio', url: 'https://crediffatoconvenio.prc.rpe.tech/Controle?manipulador=Login&acao=login', limite: 95 },
  { id: 'elevaty', nome: 'Elevaty (RPE)', url: 'https://atendimento.acc.rpe.tech/', limite: 95 },
  { id: 'lvs', nome: 'LVS Serasa', url: 'https://linkvalidacaosegura.serasaexperian.com.br/login', limite: 95 },
  { id: 'templates', nome: 'Templates (Google Planilhas)', url: 'https://docs.google.com/', limite: 95 },
  { id: 'gestao', nome: 'Gestão (board)', url: 'https://nlcorrea-ops.github.io/board-melhorias-crediffato/', limite: 95 },
];
// nuvem: false = o sistema recusa acesso de fora do Brasil/da rede da empresa (testado em 18/12/2026: timeout a partir do GitHub).
// Esses ficam só no Radar do robô local e não entram na nuvem (senão apareceriam sempre "fora").
export const NUVEM = SISTEMAS.filter(s => s.nuvem !== false);
const REFERENCIAS = ['https://www.google.com/generate_204', 'https://www.cloudflare.com/cdn-cgi/trace'];
export const DOC_ESTADO = 'radar-operacao';
const TIMEOUT_MS = 15000, LENTO_MS = 8000, FALHAS_QUEDA = 2, BRT_MIN = -180, PC_VALE_MS = 10 * 60000;

// só a nuvem falhou: o robô de um PC da empresa (boards/radar-pc, publicado pela página do Radar) abriu o sistema há pouco.
// Não é queda: tira o incidente falso, ou o encerra na hora em que o PC passou a abrir. Devolve quem corrigiu: {id: desde}.
export function corrigirPeloPc(estado, res, pc, em, sistemas = NUVEM) {
  const feito = {};
  sistemas.forEach((s, i) => {
    const p = pc && pc.sistemas && pc.sistemas[s.id], st = estado.sistemas && estado.sistemas[s.id]; if (!p || !st) return;
    const lido = Date.parse(p.em), desde = Date.parse(p.desde), inc = (estado.incidentes || []).find(x => x.id === s.id && !x.fim);
    if (!(desde <= lido) || Date.parse(em) - lido > PC_VALE_MS || lido > Date.parse(em) + 120000) return;
    if (inc) {
      if (lido < Date.parse(inc.inicio)) return;
      if (desde <= Date.parse(inc.inicio)) { estado.incidentes = estado.incidentes.filter(x => x !== inc); estado.eventos = (estado.eventos || []).filter(e => !(e.id === s.id && e.tipo === 'caiu' && Date.parse(e.em) >= Date.parse(inc.inicio))); }
      else { inc.fim = p.desde; inc.minutos = Math.max(1, Math.round((desde - Date.parse(inc.inicio)) / 60000)); }
      feito[s.id] = p.desde;
    }
    if (!res[i].ok) { res[i].soNuvem = true; feito[s.id] ??= p.desde; }
    if (inc && st.situacao === 'fora') { st.situacao = 'semnuvem'; st.falhas = 0; }
  });
  return feito;
}

// cada execução roda numa máquina nova do GitHub, e às vezes um site recusa só aquela máquina (22/12/2026: site fora 14 min numa
// e no ar em outra no mesmo minuto). Se esta máquina nunca conseguiu conectar, só vale como queda quando a próxima também não conseguir.
export function duvidaDaMaquina(estado, res, viu, maquina, em, sistemas = NUVEM) {
  sistemas.forEach((s, i) => {
    const r = res[i], st = (estado.sistemas ||= {})[s.id] ||= { situacao: 'ok', falhas: 0 };
    if (r.ok || r.codigo) { viu.add(s.id); delete st.suspeita; return; }
    if (viu.has(s.id) || st.situacao === 'fora') return;
    st.suspeita ||= { maquina, inicio: em };
    if (st.suspeita.maquina === maquina) r.soNuvem = true;
  });
}
// quedas conferidas pelo registro como falsas (o mesmo site respondeu 200 a outra máquina durante todo o período)
const FALSAS = [{ id: 'site', de: '2026-12-22T14:09:00Z', ate: '2026-12-22T14:10:30Z' }];

export async function testar(url, fetchFn, timeout = TIMEOUT_MS) {
  const t0 = Date.now(), ac = new AbortController(), tm = setTimeout(() => ac.abort(), timeout);
  try {
    const r = await fetchFn(url, { method: 'GET', redirect: 'manual', signal: ac.signal, headers: { 'User-Agent': 'radar-crediffato' } });
    try { await r.body?.cancel(); } catch {}
    return { ok: r.status < 500, codigo: r.status, ms: Date.now() - t0, erro: r.status >= 500 ? 'HTTP ' + r.status : '' };
  } catch (e) {
    const c = e && e.cause && e.cause.code;
    return { ok: false, codigo: 0, ms: Date.now() - t0, erro: ac.signal.aborted ? `sem resposta em ${timeout / 1000} s` : String(c || (e && e.message) || e).slice(0, 120) };
  } finally { clearTimeout(tm); }
}

// dia e minuto em Brasília (a linha do tempo é da jornada daqui)
export function brt(d) {
  const b = new Date(d.getTime() + BRT_MIN * 60000);
  return { dia: b.toISOString().slice(0, 10), minuto: b.getUTCHours() * 60 + b.getUTCMinutes() };
}
export const letra = r => !r || r.soNuvem ? '-' : !r.ok ? 'x' : r.ms > LENTO_MS ? 'l' : 'o';
export function marcaMinuto(linha, minuto, c) {
  const s = (linha || '').padEnd(1440, '-');
  return s.slice(0, minuto) + c + s.slice(minuto + 1);
}

// aplica uma rodada no estado; devolve os eventos novos (caiu/voltou)
export function aplicarRodada(estado, res, em, sistemas = NUVEM) {
  estado.sistemas = estado.sistemas || {}; estado.incidentes = estado.incidentes || []; estado.eventos = estado.eventos || [];
  const novos = [];
  sistemas.forEach((s, i) => {
    const r = res[i], st = estado.sistemas[s.id] || { situacao: 'ok', falhas: 0 };
    st.nome = s.nome; st.limite = s.limite; st.ultimo = { em, ok: r.ok, ms: r.ms, codigo: r.codigo, erro: r.erro };
    if (r.soNuvem) { st.situacao = 'semnuvem'; st.falhas = 0; estado.sistemas[s.id] = st; return; }
    st.hist = [...(st.hist || []), r.ok ? r.ms : -1].slice(-60);
    if (r.ok) {
      if (st.situacao === 'fora') {
        const inc = estado.incidentes.find(x => x.id === s.id && !x.fim);
        if (inc) { inc.fim = em; inc.minutos = Math.max(1, Math.round((Date.parse(em) - Date.parse(inc.inicio)) / 60000)); }
        novos.push({ em, id: s.id, nome: s.nome, tipo: 'voltou', texto: `${s.nome} voltou${inc ? ` (fora ${inc.minutos} min)` : ''}` });
      }
      st.situacao = r.ms > LENTO_MS ? 'lento' : 'ok'; st.falhas = 0;
    } else {
      st.falhas = (st.falhas || 0) + 1;
      if (st.situacao !== 'fora' && st.falhas >= FALHAS_QUEDA) {
        st.situacao = 'fora';
        const inicio = st.suspeita ? st.suspeita.inicio : new Date(Date.parse(em) - (FALHAS_QUEDA - 1) * 60000).toISOString();
        estado.incidentes.unshift({ id: s.id, nome: s.nome, inicio, fim: null, erro: r.erro });
        novos.push({ em, id: s.id, nome: s.nome, tipo: 'caiu', texto: `${s.nome} fora do ar: ${r.erro}` });
      } else if (st.situacao !== 'fora') st.situacao = 'instavel';
    }
    estado.sistemas[s.id] = st;
  });
  estado.incidentes = estado.incidentes.slice(0, 400);
  estado.eventos = [...novos.slice().reverse(), ...estado.eventos].slice(0, 200);
  estado.ultimaRodada = em;
  return novos;
}

// ---------- Firestore ----------
const base = env => `https://firestore.googleapis.com/v1/projects/${env.FIREBASE_PROJECT || 'board-crediffato'}/databases/(default)/documents/boards`;
async function entrar(env, f) {
  const r = await f(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${env.FIREBASE_API_KEY}`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: env.ROBO_EMAIL, password: env.ROBO_SENHA, returnSecureToken: true }) });
  if (!r.ok) throw new Error('login do robô recusado (' + r.status + ')');
  return (await r.json()).idToken;
}
async function ler(env, f, tk, id) {
  const r = await f(`${base(env)}/${id}`, { headers: { Authorization: 'Bearer ' + tk } });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`leitura de ${id}: ${r.status}`);
  return fromFs({ mapValue: { fields: (await r.json()).fields || {} } });
}
async function gravar(env, f, tk, id, obj) {
  const fields = toFs(obj).mapValue.fields;
  const mask = Object.keys(fields).map(k => 'updateMask.fieldPaths=' + encodeURIComponent(k)).join('&');
  const r = await f(`${base(env)}/${id}?${mask}`, { method: 'PATCH', headers: { Authorization: 'Bearer ' + tk, 'Content-Type': 'application/json' }, body: JSON.stringify({ fields }) });
  if (!r.ok) throw new Error(`gravação de ${id}: ${r.status}`);
}

function cartao(ev, boardUrl) {
  const cor = ev.tipo === 'caiu' ? 'Attention' : 'Good';
  return { type: 'AdaptiveCard', $schema: 'http://adaptivecards.io/schemas/adaptive-card.json', version: '1.4', body: [
    { type: 'TextBlock', text: ev.tipo === 'caiu' ? '🔴 Radar da operação: sistema fora do ar' : '🟢 Radar da operação: sistema voltou', weight: 'Bolder', size: 'Medium', color: cor, wrap: true },
    { type: 'TextBlock', text: ev.texto, wrap: true },
    { type: 'TextBlock', text: new Date(ev.em).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' }), isSubtle: true, spacing: 'None' }],
    actions: boardUrl ? [{ type: 'Action.OpenUrl', title: 'Abrir o Radar', url: boardUrl.replace(/\/[^/]*$/, '/') + 'radar.html' }] : [] };
}

// problemas de disparo que o Radar aberto no PC do robô publicou em boards/radar-disparos: avisa cada um uma vez (de novo se sumir e voltar)
export async function avisarDisparos(env, f, estado, doc, dia, alertas) {
  const P = doc && doc.dia === dia ? doc.problemas || [] : [], k = p => p.chave + '|' + (p.tipo || ''), antes = estado.dispAvisados || [], novos = P.filter(p => !antes.includes(k(p)));
  const ficou = P.filter(p => !novos.includes(p)).map(k); let foi = 0;
  for (const p of novos) {
    const card = { type: 'AdaptiveCard', $schema: 'http://adaptivecards.io/schemas/adaptive-card.json', version: '1.4', body: [
      { type: 'TextBlock', text: '🟠 Disparo com problema', weight: 'Bolder', size: 'Medium', color: 'Warning', wrap: true },
      { type: 'TextBlock', text: `${p.nome || 'sem nome'} (${String(p.hora || '').slice(0, 5)}): ${p.situacao}`, wrap: true },
      { type: 'TextBlock', text: `Enviados ${p.enviados ?? '–'} de ${p.total ?? '–'}`, isSubtle: true, spacing: 'None' }] };
    let ok = false; for (const email of alertas) { try { ok = (await f(env.TEAMS_WEBHOOK_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, card }) })).ok || ok; } catch {} }
    if (ok) { ficou.push(k(p)); foi++; }
  }
  estado.dispAvisados = ficou; return foi;
}

export async function executar(env, { rodadas = 14, intervaloMs = 60000, fetch: f = globalThis.fetch, agora = () => new Date(), dorme = ms => new Promise(r => setTimeout(r, ms)), log = console.log } = {}) {
  let tk = await entrar(env, f), tkEm = Date.now();
  const estado = (await ler(env, f, tk, DOC_ESTADO)) || {};
  // tira o que não é testado na nuvem (e as quedas falsas que isso gerou)
  const ids = new Set(NUVEM.map(s => s.id));
  for (const id of Object.keys(estado.sistemas || {})) if (!ids.has(id)) delete estado.sistemas[id];
  estado.incidentes = (estado.incidentes || []).filter(i => ids.has(i.id));
  estado.eventos = (estado.eventos || []).filter(e => ids.has(e.id));
  const alertas = String(env.RADAR_ALERTA_EMAILS || '').split(/[,;\s]+/).filter(e => /@/.test(e));
  const falsa = i => FALSAS.find(x => x.id === i.id && i.inicio >= x.de && i.inicio <= x.ate), limpar = estado.incidentes.filter(falsa);
  for (const i of limpar) {
    estado.incidentes = estado.incidentes.filter(x => x !== i); estado.eventos = estado.eventos.filter(e => !(e.id === i.id && e.em >= i.inicio && (!i.fim || e.em <= i.fim)));
    if (!i.fim && estado.sistemas[i.id]) Object.assign(estado.sistemas[i.id], { situacao: 'semnuvem', falhas: 0 });
  }
  if (limpar.length) log(`queda falsa tirada do registro: ${limpar.length}`);
  let dias = {}; const viu = new Set(), maquina = agora().toISOString();
  for (let n = 0; n < rodadas; n++) {
    const t0 = Date.now();
    if (Date.now() - tkEm > 45 * 60000) { tk = await entrar(env, f); tkEm = Date.now(); }
    const em = agora().toISOString();
    const res = await Promise.all(NUVEM.map(s => testar(s.url, f)));
    const falhas = res.filter(r => !r.ok).length;
    let pula = false;
    if (falhas >= Math.ceil(NUVEM.length * 0.6)) {
      const refs = await Promise.all(REFERENCIAS.map(u => testar(u, f, 8000)));
      if (!refs.some(r => r.ok)) { pula = true; log(`${em} rede do Actions fora; rodada ignorada`); }
    }
    if (!pula) {
      duvidaDaMaquina(estado, res, viu, maquina, em);
      let feito = {};
      if (falhas || estado.incidentes.some(i => !i.fim)) { try { feito = corrigirPeloPc(estado, res, await ler(env, f, tk, 'radar-pc'), em); } catch (e) { log('radar-pc: ' + e.message); } }
      const novos = aplicarRodada(estado, res, em);
      const { dia, minuto } = brt(new Date(em));
      if (!dias[dia]) dias = { [dia]: (await ler(env, f, tk, 'radar-dia-' + dia)) || { dia, linhas: {} } };
      const D = dias[dia]; D.linhas = D.linhas || {};
      for (const id of Object.keys(D.linhas)) if (!ids.has(id)) delete D.linhas[id];
      NUVEM.forEach((s, i) => { D.linhas[s.id] = marcaMinuto(D.linhas[s.id], minuto, letra(res[i])); });
      for (const i of limpar.splice(0)) { const p = brt(new Date(i.inicio)), q = brt(new Date(i.fim || em)); if (p.dia === dia) D.linhas[i.id] = (D.linhas[i.id] || '').replace(/x/g, (c, k) => k >= p.minuto && k <= q.minuto ? '-' : c); }
      // apaga da linha do dia as falhas que o PC desmentiu
      for (const [id, desde] of Object.entries(feito)) { const p = brt(new Date(desde)), i0 = p.dia === dia ? p.minuto : 0; D.linhas[id] = D.linhas[id].slice(0, i0) + D.linhas[id].slice(i0).replace(/x/g, '-'); }
      D.atualizado = em;
      let disp = 0; if (alertas.length && env.TEAMS_WEBHOOK_URL) { try { disp = await avisarDisparos(env, f, estado, await ler(env, f, tk, 'radar-disparos'), dia, alertas); } catch (e) { log('disparos: ' + e.message); } }
      await gravar(env, f, tk, DOC_ESTADO, estado);
      await gravar(env, f, tk, 'radar-dia-' + dia, D);
      log(`${em} ${NUVEM.length - falhas}/${NUVEM.length} no ar` + (Object.keys(feito).length ? ` · só a nuvem falhou: ${Object.keys(feito).join(', ')}` : '') + (disp ? ` · ${disp} aviso(s) de disparo` : '') + (novos.length ? ' · ' + novos.map(e => e.texto).join(' · ') : ''));
      if (alertas.length && env.TEAMS_WEBHOOK_URL) for (const ev of novos) for (const email of alertas) {
        try { await f(env.TEAMS_WEBHOOK_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, card: cartao(ev, env.BOARD_URL) }) }); } catch {}
      }
    }
    if (n < rodadas - 1) await dorme(Math.max(0, intervaloMs - (Date.now() - t0)));
  }
  return estado;
}

// teste: manda UM cartão de exemplo de queda a uma pessoa do cadastro. O workflow é público, então ela vem pelo início do SHA-256
// do e-mail do board, nunca pelo e-mail; só envia se bater com exatamente uma pessoa.
export async function testarAviso(env, marca, f = fetch) {
  if (!/^[0-9a-f]{12,64}$/.test(marca || '')) throw new Error('marca inválida');
  const quadro = await ler(env, f, await entrar(env, f), 'crediffato');
  const dir = (quadro && quadro.directory) || [], quem = dir.filter(u => u && !u.disabled && createHash('sha256').update(String(u.email || '').trim().toLowerCase()).digest('hex').startsWith(marca));
  if (quem.length !== 1) throw new Error(`a marca bateu com ${quem.length} pessoa(s); nada foi enviado`);
  const card = cartao({ tipo: 'caiu', em: new Date().toISOString(), texto: 'TESTE: é assim que chega o aviso quando um sistema sai do ar. Nenhum sistema caiu agora.' }, env.BOARD_URL);
  const r = await f(env.TEAMS_WEBHOOK_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: teamsEmailFor(quem[0], dir), card }) });
  if (!r.ok) throw new Error('o Teams não aceitou: ' + r.status);
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1] && process.argv[2] === 'teste') {
  try { await testarAviso(process.env, process.argv[3]); console.log('teste aceito pelo Teams para 1 pessoa'); process.exit(0); } catch (e) { console.error('falhou: ' + e.message); process.exit(1); }
}

// sonda: testa TODOS os sistemas 2 vezes e só imprime (não grava nada). Rodar antes de ligar um sistema novo na nuvem.
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1] && process.argv[2] === 'sonda') {
  for (let n = 0; n < 2; n++) (await Promise.all(SISTEMAS.map(s => testar(s.url, fetch)))).forEach((r, i) => console.log(`SONDA ${n + 1} ${SISTEMAS[i].id} ${r.ok ? 'ok' : 'FALHOU'} ${r.codigo} ${r.ms}ms ${r.erro}`));
  process.exit(0);
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const env = process.env;
  const falta = ['ROBO_EMAIL', 'ROBO_SENHA', 'FIREBASE_API_KEY'].filter(k => !env[k]);
  if (falta.length) { console.error('segredo(s) não cadastrado(s): ' + falta.join(', ')); process.exit(1); }
  const segredos = [env.ROBO_EMAIL, env.ROBO_SENHA, env.FIREBASE_API_KEY, env.TEAMS_WEBHOOK_URL].filter(v => v && v.length >= 4);
  const limpa = s => segredos.reduce((a, v) => a.split(v).join('***'), String(s));
  executar(env, { rodadas: Number(process.argv[2] || env.RADAR_RODADAS || 14), log: s => console.log(limpa(s)) })
    .then(() => process.exit(0), e => { console.error('radar: falhou: ' + limpa((e && e.message) || e)); process.exit(1); });
}
