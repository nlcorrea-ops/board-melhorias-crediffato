// Prazo das rotinas: estado de cada ocorrência, pendências, lembrete e escalonamento.
// Funções puras, sem DOM nem Date.now(): `now` entra sempre como parâmetro.
// O mesmo arquivo é importado pelo board e pelo Worker.
//
// Relógio de parede: todas as datas são lidas com getters locais (getDate, getHours...)
// e comparadas em "hora de Brasília de parede".
// - Navegador: NÃO chame setWallClockOffset; o fuso local já é Brasília e `now = new Date()`.
// - Worker (runtime em UTC): chame setWallClockOffset(-180) uma vez e passe
//   `now = new Date(Date.now() - 3*3600e3)`. Os instantes ISO gravados (createdAt, que vem de
//   toISOString() e termina em Z) passam por toWall(), que aplica o mesmo deslocamento.
import { iso, parseIso, addDays, occurrences, occursOn } from './rotinas-agenda.js';

// Data em que a função vai ao ar. Antes dela, nada conta (preenchida na Task 10).
export const SLA_START = '2026-11-25';
// O lembrete "falta 1 hora" começa um dia antes do resto (atraso e escalonamento): avisar quem ainda vai entregar não incomoda ninguém.
export const LEMBRETE_START = '2026-11-24';

// Só supervisor e gestor recebem o aviso de atraso na hora; o admin recebe o resumo diário (não há mais nível 'admin').
const LEVELS = ['sup', 'gestor'];
const ROLE = { sup: 'supervisor', gestor: 'gestor' };
const MIN = 60000;
const LOOKBACK_DAYS = 60;
const DEFAULT_ESCALATION = { sup: 0, gestor: 90 };

let wallOffsetMin = null;

// null (padrão): instantes lidos como estão. Número: minutos somados a cada instante ISO lido.
export function setWallClockOffset(minutes) {
  wallOffsetMin = typeof minutes === 'number' ? minutes : null;
}

// Instante ISO gravado -> Date no mesmo referencial de parede que `now`.
function toWall(s) {
  if (wallOffsetMin === null) return new Date(s);
  return new Date(Date.parse(s) + wallOffsetMin * MIN);
}

function legacySchedule(r) {
  switch (r.frequency) {
    case 'diaria': return { mode: 'diaria', weekdays: [1, 2, 3, 4, 5], skipHolidays: true };
    case 'semanal': {
      const days = Array.isArray(r.scheduledDays) && r.scheduledDays.length ? r.scheduledDays.slice() : [5];
      return { mode: 'semanal', weekdays: days };
    }
    case 'mensal': return { mode: 'mensal', monthDays: ['uu'] };
    case 'anual': return { mode: 'anual', yearDates: ['12-31'], shift: 'antes' };
  }
  return { mode: 'diaria' };
}

const has = (r, k) => r[k] !== undefined;

// Completa os campos novos sem gravar nem mutar a rotina original.
export function normalizeRoutine(r) {
  const n = { ...r };
  if (!has(r, 'schedule') || r.schedule === null) n.schedule = legacySchedule(r);
  if (!has(r, 'dueTime') || !r.dueTime) n.dueTime = '18:00';
  if (!has(r, 'remindBeforeMin') || r.remindBeforeMin === null) n.remindBeforeMin = 60;
  n.escalation = { ...DEFAULT_ESCALATION };
  if (r.escalation && typeof r.escalation === 'object') {
    for (const l of LEVELS) if (r.escalation[l] !== undefined) n.escalation[l] = r.escalation[l];
  }
  if (!has(r, 'requireEvidence')) n.requireEvidence = false;
  if (!has(r, 'pausedFrom')) n.pausedFrom = null;
  if (!has(r, 'pausedUntil')) n.pausedUntil = null;
  if (!n.notifyTo || typeof n.notifyTo !== 'object') n.notifyTo = {};
  if (!Array.isArray(n.completions)) n.completions = [];
  return n;
}

// Data da ocorrência + dueTime ("HH:MM", hora local).
export function dueAt(r, period) {
  const n = normalizeRoutine(r);
  const [h, m] = n.dueTime.split(':').map(Number);
  const d = parseIso(period);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), h || 0, m || 0);
}

// pausedFrom <= period <= pausedUntil; sem pausedUntil a pausa é indefinida.
export function isPaused(r, period) {
  if (!r.pausedFrom) return false;
  if (period < r.pausedFrom) return false;
  return !r.pausedUntil || period <= r.pausedUntil;
}

function completionFor(r, period) {
  return (r.completions || []).find(c => c && c.period === period) || null;
}

// Rotina criada no próprio dia da ocorrência, já depois do prazo: essa ocorrência não cobra.
function createdAfterDue(r, period, due) {
  if (!r.createdAt) return false;
  const c = toWall(r.createdAt);
  if (isNaN(c)) return false;
  return iso(c) === period && c > due;
}

// A ocorrência conta para atraso/escalonamento/lembrete?
function counts(r, period, due) {
  return period >= SLA_START && !isPaused(r, period) && !createdAfterDue(r, period, due);
}

// Dias de calendário de hoje até `period` (0 = hoje; negativo = já passou).
export function daysUntil(period, now) {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((parseIso(period) - today) / 864e5);
}

export function occurrenceState(r, period, now) {
  const n = normalizeRoutine(r);
  const due = dueAt(n, period);
  const completion = completionFor(n, period);
  const done = !!completion;
  const diff = due - now;
  let leftMin = diff > 0 ? Math.ceil(diff / MIN) : 0;
  let lateMin = diff <= 0 ? Math.floor(-diff / MIN) : 0;
  let state;
  if (done) state = 'done';
  else if (isPaused(n, period)) state = 'paused';
  else if (!counts(n, period, due)) { state = 'ok'; lateMin = 0; }
  else if (diff > 0) state = leftMin <= n.remindBeforeMin ? 'warn' : 'ok';
  else state = 'late';
  return { period, dueAt: due, done, completion, state, leftMin, lateMin, daysLeft: Math.max(0, daysUntil(period, now)) };
}

// Ocorrências anteriores a hoje, não concluídas, dentro da janela
// [max(SLA_START, data de createdAt, hoje - 60 dias), ontem].
export function hangingOccurrences(r, now) {
  const n = normalizeRoutine(r);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  let start = iso(addDays(today, -LOOKBACK_DAYS));
  if (SLA_START > start) start = SLA_START;
  if (n.createdAt) {
    const c = toWall(n.createdAt);
    if (!isNaN(c) && iso(c) > start) start = iso(c);
  }
  const end = addDays(today, -1);
  const from = parseIso(start);
  if (from > end) return [];
  const out = [];
  for (const o of occurrences(n.schedule, from, end)) {
    const period = iso(o.date);
    const due = dueAt(n, period);
    if (completionFor(n, period) || !counts(n, period, due)) continue;
    out.push({ period, dueAt: due, lateMin: Math.max(0, Math.floor((now - due) / MIN)) });
  }
  return out;
}

export function todayOccurrence(r, now) {
  const n = normalizeRoutine(r);
  const o = occursOn(n.schedule, now);
  return o ? occurrenceState(n, iso(o.date), now) : null;
}

export function escalationLevelsReached(r, period, now) {
  const n = normalizeRoutine(r);
  const due = dueAt(n, period);
  if (completionFor(n, period) || !counts(n, period, due)) return [];
  return LEVELS.filter(l => {
    const m = n.escalation[l];
    return typeof m === 'number' && due.getTime() + m * MIN <= now.getTime();
  });
}

export function reminderDue(r, period, now) {
  const n = normalizeRoutine(r);
  if (!(n.remindBeforeMin > 0)) return false;
  const due = dueAt(n, period);
  if (completionFor(n, period) || period < LEMBRETE_START || isPaused(n, period) || createdAfterDue(n, period, due)) return false;
  return due.getTime() - n.remindBeforeMin * MIN <= now.getTime() && now < due;
}

// Quem recebe um nível: papel certo, ativo e com o setor (admin vale para qualquer setor).
export function recipients(level, sector, directory) {
  const role = ROLE[level];
  if (!role) return [];
  return (directory || [])
    .filter(u => u && !u.disabled && u.role === role &&
      (level === 'admin' || (u.assignedAreas || []).indexOf(sector) >= 0))
    .map(u => ({ uid: u.uid, email: u.email, name: u.name }));
}

// Lideranças (supervisor e gestor) só recebem aviso de atraso, nunca o lembrete de "falta 1 hora": o lembrete é de
// quem vai executar. Admin (quem também executa) e o próprio responsável continuam recebendo.
const LEADER_ROLES = ['supervisor', 'gestor'];
const isLeader = u => LEADER_ROLES.indexOf(u.role) >= 0;

// Quem pode ser escolhido para receber cada aviso (pelo perfil): sup/gestor/admin pelo papel e setor;
// lembrete: pessoas ativas do setor que não são liderança (e admins), mais o responsável.
export function eligibleFor(kind, sector, directory, assigneeUid) {
  if (kind !== 'lembrete') return recipients(kind, sector, directory);
  return (directory || [])
    .filter(u => u && !u.disabled && (u.uid === assigneeUid || u.role === 'admin' || (!isLeader(u) && (u.assignedAreas || []).indexOf(sector) >= 0)))
    .map(u => ({ uid: u.uid, email: u.email, name: u.name }));
}
// Padrão (ninguém escolhido): sup/gestor/admin = todos do perfil no setor; lembrete = responsável (+ o setor sem lideranças, se wholeSector).
function defaultRecipients(r, kind, directory) {
  if (kind !== 'lembrete') return recipients(kind, r.sector, directory);
  const out = [];
  for (const u of directory || []) {
    if (!u || u.disabled) continue;
    if (u.uid === r.assigneeUid || (r.wholeSector && !isLeader(u) && (u.assignedAreas || []).indexOf(r.sector) >= 0)) out.push({ uid: u.uid, email: u.email, name: u.name });
  }
  return out;
}
// Quem recebe de fato: os nomes escolhidos na rotina (notifyTo[kind]) que ainda têm o perfil; se nenhum
// escolhido continua valendo (mudou de perfil, foi desativado), volta para o padrão.
export function recipientsFor(r, kind, directory) {
  const base = defaultRecipients(r, kind, directory);
  const pick = (r.notifyTo && Array.isArray(r.notifyTo[kind])) ? r.notifyTo[kind] : [];
  if (!pick.length) return base;
  const chosen = eligibleFor(kind, r.sector, directory, r.assigneeUid).filter(u => pick.indexOf(u.uid) >= 0);
  return chosen.length ? chosen : base;
}

// kind: 'lembrete' | 'sup' | 'gestor'
export function alertKey(routineId, period, kind) {
  return routineId + '|' + period + '|' + kind;
}

// Conclusões dos últimos 180 dias (pelo `at`), para o array da rotina não crescer sem fim.
// Sem `at` legível, fica (não dá para saber a idade). Não muta.
const KEEP_DAYS = 60; // só o mês atual e os últimos 30 dias são lidos; mantém o documento principal leve
export function pruneCompletions(completions, now) {
  const cut = now.getTime() - KEEP_DAYS * 1440 * MIN;
  return (completions || []).filter(c => {
    if (!c) return false;
    const at = c.at ? toWall(c.at) : null;
    return !at || isNaN(at) || at.getTime() >= cut;
  });
}

// Avisos do board para um usuário: [{kind, routine, occ}], kind 'sup' | 'gestor' | 'lembrete'.
// Nível: só os já alcançados em que o usuário é destinatário (uid ou e-mail), na ocorrência de hoje
// e nas pendentes. Lembrete: só hoje, para o responsável (ou o setor, se a rotina é do setor inteiro).
// occ = {period, dueAt, lateMin, leftMin}.
export function alertsForUser(user, routines, directory, now) {
  if (!user) return [];
  const isMe = p => (user.uid && p.uid === user.uid) || (user.email && p.email === user.email);
  const out = [];
  for (const raw of routines || []) {
    if (!raw || !raw.id) continue;
    const r = normalizeRoutine(raw);
    const t = todayOccurrence(r, now);
    const occs = hangingOccurrences(r, now).map(h => h.period);
    if (t) occs.push(t.period);
    for (const period of occs) {
      const due = dueAt(r, period);
      const occ = { period, dueAt: due, lateMin: Math.max(0, Math.floor((now - due) / MIN)), leftMin: Math.max(0, Math.ceil((due - now) / MIN)) };
      for (const l of escalationLevelsReached(r, period, now)) {
        if (recipientsFor(r, l, directory).some(isMe)) out.push({ kind: l, routine: r, occ });
      }
    }
    if (t && reminderDue(r, t.period, now)) {
      const mine = recipientsFor(r, 'lembrete', directory).some(isMe);
      if (mine) {
        const due = dueAt(r, t.period);
        out.push({ kind: 'lembrete', routine: r, occ: { period: t.period, dueAt: due, lateMin: 0, leftMin: Math.max(0, Math.ceil((due - now) / MIN)) } });
      }
    }
  }
  return out;
}

// Visões Semana e Mês: o que está atrasado, vence hoje, vence no resto do período e vence depois dele (já aberta hoje).
// `kind`: 'semana' (segunda a domingo da semana atual) ou 'mes' (o mês de calendário). Item = { routine, period, dueAt, state }.
//  atrasadas: pendências vencidas (de qualquer data) · hoje: vence hoje e não concluída ·
//  periodo: vence depois de hoje até o fim do período (semanal/mensal/anual/datas; os dias futuros das diárias não são listados) ·
//  adiante: aberta hoje mas com vencimento depois do fim do período · feitas: concluídas do período (para poder desfazer).
// progress = concluídas e total das ocorrências com vencimento dentro do período (sem pausadas nem anteriores a SLA_START).
export function periodGroups(routines, now, kind) {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const from = kind === 'mes' ? new Date(today.getFullYear(), today.getMonth(), 1) : addDays(today, -((today.getDay() + 6) % 7));
  const to = kind === 'mes' ? new Date(today.getFullYear(), today.getMonth() + 1, 0) : addDays(from, 6);
  const todayIso = iso(today), toIso = iso(to);
  const groups = { atrasadas: [], hoje: [], periodo: [], adiante: [], feitas: [] };
  const progress = { done: 0, total: 0 };
  const item = (n, period, state) => ({ routine: n, period, dueAt: dueAt(n, period), state });
  for (const raw of routines || []) {
    if (!raw || !raw.id) continue;
    const n = normalizeRoutine(raw);
    for (const h of hangingOccurrences(n, now)) groups.atrasadas.push(item(n, h.period, 'late'));
    for (const o of occurrences(n.schedule, from, to)) {
      const period = iso(o.date);
      if (period < SLA_START || isPaused(n, period)) continue;
      const st = occurrenceState(n, period, now);
      progress.total++;
      if (st.done) { progress.done++; groups.feitas.push(item(n, period, 'done')); continue; }       // aparecem só no fim, para poder desfazer
      if (period < todayIso) continue;                       // vencida e não feita: já está em "atrasadas"
      if (period === todayIso) groups.hoje.push(item(n, period, st.state));
      else if (n.schedule.mode !== 'diaria') groups.periodo.push(item(n, period, st.state));
    }
    const aberta = occursOn(n.schedule, today);
    if (aberta) {
      const period = iso(aberta.date);
      if (period > toIso && period >= SLA_START && !completionFor(n, period) && !isPaused(n, period)) groups.adiante.push(item(n, period, occurrenceState(n, period, now).state));
    }
  }
  const byDue = (a, b) => a.dueAt - b.dueAt || (a.routine.title || '').localeCompare(b.routine.title || '') || a.routine.id.localeCompare(b.routine.id);
  for (const k of Object.keys(groups)) groups[k].sort(byDue);
  return { from: iso(from), to: toIso, progress, groups };
}
