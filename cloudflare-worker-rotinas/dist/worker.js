// ARQUIVO GERADO por cloudflare-worker-rotinas/build.mjs. Não edite aqui: edite worker.js,
// rotinas-agenda.js, rotinas-sla.js ou demandas-avisos.js e rode `node cloudflare-worker-rotinas/build.mjs`.
// É este arquivo que se cola no painel da Cloudflare (Worker crediffato-rotinas).

// ===== rotinas-agenda.js =====
const __agenda = (() => {
  // Regras de "em que dia a rotina acontece". Funções puras, sem dependências nem DOM:
  // o mesmo arquivo é importado pelo board e pelo Worker.

  function p2(n) { return String(n).padStart(2, '0'); }

  function iso(d) { return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()); }

  // "YYYY-MM-DD" -> Date à meia-noite local.
  function parseIso(s) {
    const [y, m, d] = s.split('-').map(Number);
    return new Date(y, m - 1, d);
  }

  function addDays(d, n) { return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n); }

  function easter(y) {
    const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4,
      f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30,
      i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7,
      m = Math.floor((a + 11 * h + 22 * l) / 451), mo = Math.floor((h + l - 7 * m + 114) / 31),
      da = ((h + l - 7 * m + 114) % 31) + 1;
    return new Date(y, mo - 1, da);
  }

  const FIXOS = ['01-01', '04-21', '05-01', '09-07', '10-12', '11-02', '11-15', '11-20', '12-25'];
  const cache = {};

  function holidays(y) {
    if (cache[y]) return cache[y];
    const s = {};
    FIXOS.forEach(md => { s[y + '-' + md] = 1; });
    const e = easter(y);
    [-48, -47, -2, 60].forEach(n => { s[iso(addDays(e, n))] = 1; });
    return (cache[y] = s);
  }

  function isHoliday(d) { return !!holidays(d.getFullYear())[iso(d)]; }
  function isBusinessDay(d) { const w = d.getDay(); return w !== 0 && w !== 6 && !isHoliday(d); }

  function lastDay(y, m) { return new Date(y, m + 1, 0).getDate(); }
  function firstBiz(y, m) { let d = new Date(y, m, 1); while (!isBusinessDay(d)) d = addDays(d, 1); return d.getDate(); }
  function lastBiz(y, m) { let d = new Date(y, m, lastDay(y, m)); while (!isBusinessDay(d)) d = addDays(d, -1); return d.getDate(); }

  // Dias em que uma rotina "diária" vale. Antiga sem `weekdays`: segunda a sexta (pulando feriados), exceto quando
  // foi escolhido "todo dia" de forma explícita (`weekdaysOnly: false`).
  function dailyDays(s) {
    if (Array.isArray(s.weekdays)) return { weekdays: s.weekdays.slice(), skipHolidays: s.skipHolidays !== false };
    if (s.weekdaysOnly === false) return { weekdays: [0, 1, 2, 3, 4, 5, 6], skipHolidays: false };
    return { weekdays: [1, 2, 3, 4, 5], skipHolidays: true };
  }

  // Dia "no papel", antes de mover por fim de semana/feriado.
  function rawMatch(s, d) {
    const y = d.getFullYear(), m = d.getMonth(), day = d.getDate();
    switch (s.mode) {
      case 'diaria': {
        const dd = dailyDays(s);
        return dd.weekdays.indexOf(d.getDay()) >= 0 && !(dd.skipHolidays && isHoliday(d));
      }
      case 'semanal': return (s.weekdays || []).indexOf(d.getDay()) >= 0;
      case 'mensal': {
        const md = s.monthDays || [], L = lastDay(y, m);
        return md.some(x => {
          const w = /^w(\d|L)-(\d)$/.exec(String(x));   // n-ésimo dia da semana: 'w2-1' = 2ª segunda; 'wL-5' = última sexta
          if (w) return d.getDay() === +w[2] && (w[1] === 'L' ? day + 7 > L : Math.ceil(day / 7) === +w[1]);
          if (x === 'ul') return day === L;
          if (x === '1u') return day === firstBiz(y, m);
          if (x === 'uu') return day === lastBiz(y, m);
          return Math.min(+x, L) === day;
        });
      }
      case 'anual': return (s.yearDates || []).indexOf(p2(m + 1) + '-' + p2(day)) >= 0;
      case 'datas': return (s.dates || []).indexOf(iso(d)) >= 0;
    }
    return false;
  }

  // Onde a ocorrência cai de verdade: {date, movedFrom|null}. Diária não move (os dias úteis já filtram).
  function place(s, d) {
    if (s.mode === 'diaria' || s.shift === 'manter' || isBusinessDay(d)) return { date: d, movedFrom: null };
    const step = s.shift === 'antes' ? -1 : 1; // sem shift = 'depois'
    let x = d;
    do { x = addDays(x, step); } while (!isBusinessDay(x));
    return { date: x, movedFrom: d };
  }

  // Ocorrências entre from e to (inclusive), já movidas. Olha 10 dias para fora pra pegar o que mudou de mês.
  function occurrences(s, from, to) {
    const out = [], seen = {};
    for (let d = addDays(from, -10); d <= addDays(to, 10); d = addDays(d, 1)) {
      if (!rawMatch(s, d)) continue;
      const o = place(s, d), k = iso(o.date);
      if (o.date >= from && o.date <= to && !seen[k]) { seen[k] = 1; out.push(o); }
    }
    return out.sort((a, b) => a.date - b.date);
  }

  // Janela de uma ocorrência: do primeiro dia em que ela já pode ser feita até o vencimento.
  // Mensal: do dia 1º (ou do dia seguinte ao vencimento anterior do mesmo mês) até o vencimento.
  // Semanal de um dia só: da segunda-feira até o vencimento. `raw` é a data da regra, antes de mover por fim de semana/feriado.
  function openFromFor(s, raw) {
    if (s.mode === 'semanal') return addDays(raw, -((raw.getDay() + 6) % 7));
    for (let n = raw.getDate() - 1; n >= 1; n--) {
      const d = new Date(raw.getFullYear(), raw.getMonth(), n);
      if (rawMatch(s, d)) return addDays(d, 1);
    }
    return new Date(raw.getFullYear(), raw.getMonth(), 1);
  }

  // A ocorrência aberta em `day` (a de vencimento mais próximo a partir de `day`), se a janela dela já começou.
  function windowOn(s, day) {
    for (const o of occurrences(s, day, addDays(day, 62))) {
      const openFrom = openFromFor(s, o.movedFrom || o.date);
      return openFrom <= day ? { ...o, openFrom } : null;
    }
    return null;
  }

  // -> { date: dia do vencimento, movedFrom, openFrom: primeiro dia da janela } ou null.
  // Mensal e semanal de um dia só têm janela (aparecem do começo do período até o vencimento); os demais só no dia.
  function occursOn(s, d) {
    const day = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    if (s && (s.mode === 'mensal' || (s.mode === 'semanal' && (s.weekdays || []).length === 1))) return windowOn(s, day);
    const o = occurrences(s, day, day)[0];
    return o ? { ...o, openFrom: o.date } : null;
  }
  return { iso, parseIso, addDays, isHoliday, isBusinessDay, dailyDays, occurrences, occursOn };
})();

// ===== rotinas-sla.js =====
const __sla = (() => {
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
  const { iso, parseIso, addDays, occurrences, occursOn } = __agenda;

  // Data em que a função vai ao ar. Antes dela, nada conta (preenchida na Task 10).
  const SLA_START = '2026-11-25';
  // O lembrete "falta 1 hora" começa um dia antes do resto (atraso e escalonamento): avisar quem ainda vai entregar não incomoda ninguém.
  const LEMBRETE_START = '2026-11-24';

  // Só supervisor e gestor recebem o aviso de atraso na hora; o admin recebe o resumo diário (não há mais nível 'admin').
  const LEVELS = ['sup', 'gestor'];
  const ROLE = { sup: 'supervisor', gestor: 'gestor' };
  const MIN = 60000;
  const LOOKBACK_DAYS = 60;
  const DEFAULT_ESCALATION = { sup: 0, gestor: 90 };

  let wallOffsetMin = null;

  // null (padrão): instantes lidos como estão. Número: minutos somados a cada instante ISO lido.
  function setWallClockOffset(minutes) {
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
  function normalizeRoutine(r) {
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
  function dueAt(r, period) {
    const n = normalizeRoutine(r);
    const [h, m] = n.dueTime.split(':').map(Number);
    const d = parseIso(period);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate(), h || 0, m || 0);
  }

  // pausedFrom <= period <= pausedUntil; sem pausedUntil a pausa é indefinida.
  function isPaused(r, period) {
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
  function daysUntil(period, now) {
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    return Math.round((parseIso(period) - today) / 864e5);
  }

  function occurrenceState(r, period, now) {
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
  function hangingOccurrences(r, now) {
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

  function todayOccurrence(r, now) {
    const n = normalizeRoutine(r);
    const o = occursOn(n.schedule, now);
    return o ? occurrenceState(n, iso(o.date), now) : null;
  }

  function escalationLevelsReached(r, period, now) {
    const n = normalizeRoutine(r);
    const due = dueAt(n, period);
    if (completionFor(n, period) || !counts(n, period, due)) return [];
    return LEVELS.filter(l => {
      const m = n.escalation[l];
      return typeof m === 'number' && due.getTime() + m * MIN <= now.getTime();
    });
  }

  function reminderDue(r, period, now) {
    const n = normalizeRoutine(r);
    if (!(n.remindBeforeMin > 0)) return false;
    const due = dueAt(n, period);
    if (completionFor(n, period) || period < LEMBRETE_START || isPaused(n, period) || createdAfterDue(n, period, due)) return false;
    return due.getTime() - n.remindBeforeMin * MIN <= now.getTime() && now < due;
  }

  // Quem recebe um nível: papel certo, ativo e com o setor (admin vale para qualquer setor).
  function recipients(level, sector, directory) {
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
  function eligibleFor(kind, sector, directory, assigneeUid) {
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
  function recipientsFor(r, kind, directory) {
    const base = defaultRecipients(r, kind, directory);
    const pick = (r.notifyTo && Array.isArray(r.notifyTo[kind])) ? r.notifyTo[kind] : [];
    if (!pick.length) return base;
    const chosen = eligibleFor(kind, r.sector, directory, r.assigneeUid).filter(u => pick.indexOf(u.uid) >= 0);
    return chosen.length ? chosen : base;
  }

  // kind: 'lembrete' | 'sup' | 'gestor'
  function alertKey(routineId, period, kind) {
    return routineId + '|' + period + '|' + kind;
  }

  // Conclusões dos últimos 180 dias (pelo `at`), para o array da rotina não crescer sem fim.
  // Sem `at` legível, fica (não dá para saber a idade). Não muta.
  const KEEP_DAYS = 60; // só o mês atual e os últimos 30 dias são lidos; mantém o documento principal leve
  function pruneCompletions(completions, now) {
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
  function alertsForUser(user, routines, directory, now) {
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
  function periodGroups(routines, now, kind) {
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
  return { SLA_START, LEMBRETE_START, setWallClockOffset, normalizeRoutine, dueAt, isPaused, daysUntil, occurrenceState, hangingOccurrences, todayOccurrence, escalationLevelsReached, reminderDue, recipients, eligibleFor, recipientsFor, alertKey, pruneCompletions, alertsForUser, periodGroups };
})();

// ===== demandas-avisos.js =====
const __demandas = (() => {
  // Avisos de prazo das DEMANDAS do board (cartões com prazo), no Teams. Módulo puro (sem DOM, sem rede), usado pelo
  // robô de avisos. As datas são lidas com getters locais, como em rotinas-sla.js: o robô passa o relógio já
  // deslocado para a hora de Brasília.
  //
  // A demanda tem a data do prazo e, opcionalmente, a hora limite (padrão 18:00). Regras, iguais às das rotinas:
  //   lembrete0 1 hora antes do prazo, para o RESPONSÁVEL da demanda
  //   lembrete1 30 min antes (repete a cada 30 min enquanto não concluir)
  //   lembrete2 no horário do prazo ("vence agora")
  //   sup       assim que atrasar            \
  //   gestor    1h30 depois do prazo          >  HIERARQUIA do setor da demanda (perfis supervisor e gestor)
  // Cada aviso sai uma vez por demanda e prazo. Perdeu a vez de um lembrete (robô atrasou)? Manda só o da vez atual.
  // Demanda concluída, no Backlog ou com prazo anterior a DEMANDAS_START não gera aviso; depois de 7 dias de atraso
  // o robô para de escalar.

  const { normalizeRoutine, hangingOccurrences } = __sla;

  const DEMANDAS_START = '2026-11-24';
  const DEMANDAS_DIAS_ESCALA = 7;
  const DEMANDAS_HORA_PADRAO = '18:00';
  const DEMANDAS_LEMBRETE_MIN = 60;   // primeiro lembrete: 1 hora antes
  const DEMANDAS_REPETE_MIN = 30;     // depois, a cada 30 min até o prazo
  const DEMANDAS_ESCALONAMENTO = { sup: 0, gestor: 90 };
  const MIN = 60000;

  // Demandas fixas do board (as que vêm no código, fora do banco). Só id, setor e título.
  const BASE_ITEMS = [
    { id: '1.1', area: 'op', title: 'Protocolo de Atendimento (Smart NX)' },
    { id: '1.7', area: 'op', title: 'Filas e TMA' },
    { id: '1.4', area: 'ql', title: 'Amostragem por Operador' },
    { id: '1.5', area: 'ql', title: 'Loop de Fechamento dos Planos de Ação' },
    { id: '1.6', area: 'ql', title: 'Treinamento Direcionado por Ciclo' },
    { id: '1.8', area: 'ql', title: 'Critérios Pendentes de Validação Formal' },
    { id: '1.3', area: 'pa', title: 'Encerramento por Timeout' },
  ];

  // Momento do prazo: data (YYYY-MM-DD) + hora (HH:MM, padrão 18:00), no relógio de parede.
  function demandDueAt(due, time) {
    const [y, m, d] = String(due).split('-').map(Number);
    const [h, mi] = (/^\d{2}:\d{2}$/.test(time || '') ? time : DEMANDAS_HORA_PADRAO).split(':').map(Number);
    return new Date(y, m - 1, d, h, mi);
  }

  function demandKey(id, due, kind) { return 'd:' + id + '|' + due + '|' + kind; }

  // Avisos que valem agora para um prazo: o lembrete da vez ('lembrete0' 1 h antes, 'lembrete1' 30 min antes, 'lembrete2' no prazo
  // até 30 min depois) e, depois do prazo, os níveis já alcançados da hierarquia ['sup','gestor'] (cumulativo: o robô
  // atrasado manda os que já passaram, uma vez cada, pelas chaves).
  function demandKindsNow(due, time, now) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(due || '') || due < DEMANDAS_START) return [];
    const at = demandDueAt(due, time);
    const first = new Date(at.getTime() - DEMANDAS_LEMBRETE_MIN * MIN);
    if (now < first) return [];
    const slot = Math.floor((now - first) / (DEMANDAS_REPETE_MIN * MIN));      // 0, 1, 2 (no prazo), 3...
    const out = slot <= 2 ? ['lembrete' + slot] : [];
    if (now < at) return out;
    if (now >= new Date(at.getTime() + DEMANDAS_DIAS_ESCALA * 864e5)) return [];
    return out.concat(Object.keys(DEMANDAS_ESCALONAMENTO).filter(l => now >= new Date(at.getTime() + DEMANDAS_ESCALONAMENTO[l] * MIN)));
  }

  // Demandas em andamento (no board, não concluídas) que têm data de prazo, já com a hora limite e o responsável resolvido.
  function openDemands(board) {
    const b = board || {};
    const statuses = b.statuses || {}, stages = b.stages || {}, assignees = b.assignees || {};
    const dueDates = b.dueDates || {}, dueTimes = b.dueTimes || {};
    const directory = b.directory || [];
    const items = [...BASE_ITEMS.map(x => ({ ...x, custom: false })), ...(b.customItems || []).filter(x => x && x.id).map(x => ({ ...x, custom: true }))];
    const out = [];
    for (const it of items) {
      const due = dueDates[it.id];
      if (!/^\d{4}-\d{2}-\d{2}$/.test(due || '')) continue;
      const status = statuses[it.id] !== undefined && statuses[it.id] !== '' ? statuses[it.id] : (it.status || 'aberto');
      if (status === 'concluido') continue;
      const stage = stages[it.id] !== undefined ? stages[it.id] : (it.custom ? 'backlog' : 'board');
      if (stage === 'backlog') continue;
      const time = /^\d{2}:\d{2}$/.test(dueTimes[it.id] || '') ? dueTimes[it.id] : DEMANDAS_HORA_PADRAO;
      // Responsáveis: um ou mais e-mails separados por vírgula (uma pessoa só = formato antigo).
      const raw = String(assignees[it.id] !== undefined ? assignees[it.id] : (it.custom ? it.assignee || '' : ''));
      const users = raw.split(',').map(x => x.trim().toLowerCase()).filter(Boolean)
        .map(e => directory.find(u => u && String(u.email || '').toLowerCase() === e)).filter(Boolean);
      const persons = users.filter(u => !u.disabled).map(u => ({ uid: u.uid, email: u.email, name: u.name }));
      out.push({ it, due, time, persons, person: persons[0] || null, assigneeName: users.map(u => u.name || u.email).join(', ') });
    }
    return out;
  }

  // board = documento boards/crediffato já convertido (customItems, statuses, stages, assignees, dueDates, dueTimes, directory).
  // Devolve [{key, kind, id, title, area, sev, due, dueTime, dueAt, lateMin, assignee:{uid,email,name}|null (o 1º), assignees:[...] (todos)}] dos avisos que valem agora.
  function demandAlerts(board, now) {
    const out = [];
    for (const { it, due, time, person, persons } of openDemands(board)) {
      const kinds = demandKindsNow(due, time, now);
      const at = demandDueAt(due, time);
      for (const kind of kinds) {
        out.push({
          key: demandKey(it.id, due, kind), kind, id: it.id, title: it.title || ('Demanda ' + it.id), area: it.area, sev: it.sev || '',
          due, dueTime: time, dueAt: at, lateMin: Math.max(0, Math.floor((now - at) / MIN)), assignee: person, assignees: persons,
        });
      }
    }
    return out;
  }

  // ---------- resumo diário do setor ----------
  const RESUMO_HORA = 8;        // sai a partir das 08:00...
  const RESUMO_ATE_HORA = 12;   // ...e, se o robô atrasar, ainda sai até as 12:00 (depois disso, só no dia seguinte)

  // Dia útil (segunda a sexta) e dentro da janela do resumo. Fim de semana não recebe.
  function summaryDue(now) {
    const d = now.getDay();
    return d >= 1 && d <= 5 && now.getHours() >= RESUMO_HORA && now.getHours() < RESUMO_ATE_HORA;
  }

  const p2 = n => String(n).padStart(2, '0');
  const isoDay = d => d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate());

  // Demandas de um setor para o resumo: as que vencem hoje (por hora) e as já atrasadas (da mais antiga). Sem filtro de início.
  function demandSummary(board, sectorKey, now) {
    const today = isoDay(now);
    const today_ = [], overdue = [];
    for (const d of openDemands(board)) {
      if (d.it.area !== sectorKey) continue;
      const row = { id: d.it.id, title: d.it.title || ('Demanda ' + d.it.id), sev: d.it.sev || '', due: d.due, dueTime: d.time, assigneeName: d.assigneeName };
      if (d.due === today) today_.push(row);
      else if (d.due < today) overdue.push(row);
    }
    today_.sort((a, b) => a.dueTime.localeCompare(b.dueTime) || a.title.localeCompare(b.title));
    overdue.sort((a, b) => a.due.localeCompare(b.due) || a.title.localeCompare(b.title));
    return { today: today_, overdue };
  }

  // ---------- relatório de atrasos do dia anterior (vai para o Head) ----------
  // Janela do relatório: terça a sexta = ontem; segunda = sexta, sábado e domingo.
  function lateWindow(now) {
    const day = n => new Date(now.getFullYear(), now.getMonth(), now.getDate() - n);
    if (now.getDay() === 1) return { from: isoDay(day(3)), to: isoDay(day(1)), label: 'de sexta a domingo' };
    return { from: isoDay(day(1)), to: isoDay(day(1)), label: 'ontem' };
  }

  // O que venceu na janela e continua pendente na hora do relatório, por setor (na ordem de board.sectors).
  // Rotina: ocorrência dentro da janela, não concluída, não pausada, a partir de SLA_START (regras de hangingOccurrences).
  // Demanda: prazo na janela, não concluída, no board (não no backlog), a partir de DEMANDAS_START.
  // -> { from, to, label, total, sectors: [{ key, items: [{ kind: 'rotina'|'demanda', id, title, assigneeName, due, dueTime }] }] }
  function lateReport(board, now) {
    const b = board || {};
    const { from, to, label } = lateWindow(now);
    const bySector = {};
    const add = (key, item) => { (bySector[key] = bySector[key] || []).push(item); };
    const directory = b.directory || [];
    for (const raw of b.routines || []) {
      if (!raw || !raw.id) continue;
      const r = normalizeRoutine(raw);
      const person = directory.find(u => u && u.uid === r.assigneeUid);
      for (const h of hangingOccurrences(r, now)) {
        if (h.period < from || h.period > to) continue;
        add(r.sector, { kind: 'rotina', id: r.id, title: r.title || 'Rotina', assigneeName: person ? (person.name || person.email) : '', due: h.period, dueTime: r.dueTime });
      }
    }
    for (const d of openDemands(b)) {
      if (d.due < from || d.due > to || d.due < DEMANDAS_START) continue;
      add(d.it.area, { kind: 'demanda', id: d.it.id, title: d.it.title || ('Demanda ' + d.it.id), assigneeName: d.assigneeName, due: d.due, dueTime: d.time });
    }
    const order = (b.sectors || []).map(x => x && x.key).filter(Boolean);
    const keys = Object.keys(bySector).sort((x, y) => {
      const ix = order.indexOf(x), iy = order.indexOf(y);
      return (ix < 0 ? 999 : ix) - (iy < 0 ? 999 : iy) || x.localeCompare(y);
    });
    const sectors = keys.map(key => ({
      key, items: bySector[key].sort((x, y) => x.due.localeCompare(y.due) || x.dueTime.localeCompare(y.dueTime) || x.title.localeCompare(y.title)),
    }));
    return { from, to, label, total: sectors.reduce((n, sct) => n + sct.items.length, 0), sectors };
  }
  return { DEMANDAS_START, DEMANDAS_DIAS_ESCALA, DEMANDAS_HORA_PADRAO, DEMANDAS_LEMBRETE_MIN, DEMANDAS_REPETE_MIN, DEMANDAS_ESCALONAMENTO, BASE_ITEMS, demandDueAt, demandKey, demandKindsNow, demandAlerts, RESUMO_HORA, RESUMO_ATE_HORA, summaryDue, isoDay, demandSummary, lateWindow, lateReport };
})();

// ===== cloudflare-worker-rotinas/worker.js =====
// Avisos de prazo das rotinas no Teams (Worker "crediffato-rotinas").
//
// A cada 15 minutos (cron), este Worker:
//   1. entra no Firebase com um usuário-robô (só leitura das rotinas + gravação do registro de avisos);
//   2. lê boards/crediffato (rotinas, diretório, setores) e boards/crediffato-rotinas-avisos (o que já foi avisado);
//   3. para cada ocorrência de hoje e cada pendência, manda o lembrete antes do prazo e os avisos de
//      atraso (supervisor -> gestor -> admin) por mensagem direta no Teams, via Workflow do Teams;
//   4. grava o registro de avisos (cada aviso sai uma vez só, mesmo que o cron repita ou atrase);
//   5. uma vez por dia, depois das 03:00, apaga a imagem completa das evidências com mais de 90 dias
//      (a miniatura fica).
// GET /verifica?token=...&email=... testa login, leitura e Teams sem esperar o cron.
// O mesmo código roda no GitHub Actions por acao.mjs (ciclo e verifica), sem a Cloudflare.
//
// As regras de data e prazo vêm dos mesmos arquivos que o board usa (rotinas-agenda.js e rotinas-sla.js).
// Para publicar colando no painel da Cloudflare, use dist/worker.js (gerado por build.mjs, sem imports).
//
// Relógio: o runtime do Worker é UTC e os módulos leem as datas com getters locais. Deslocando o relógio
// em -3 h ("hora de parede" de Brasília, sem horário de verão) os getters devolvem a hora de Brasília.
const { iso, addDays } = __agenda;
const { normalizeRoutine, todayOccurrence, hangingOccurrences, escalationLevelsReached, reminderDue, recipients, recipientsFor, alertKey, setWallClockOffset } = __sla;
const { demandAlerts, demandSummary, lateReport, summaryDue, isoDay, DEMANDAS_LEMBRETE_MIN, DEMANDAS_REPETE_MIN, DEMANDAS_ESCALONAMENTO } = __demandas;

const WALL_OFFSET_MIN = -180;
setWallClockOffset(WALL_OFFSET_MIN);

const MIN = 60000;
const DAY = 864e5;
const BOARD_DOC = 'crediffato';
const AVISOS_DOC = 'crediffato-rotinas-avisos';
const EV_PREFIX = 'crediffato-ev-';
const EVIDENCE_DAYS = 90;      // imagem completa da evidência some depois disso (miniatura fica)
const KEEP_SENT_DAYS = 30;     // registro de aviso some depois disso...
const KEEP_PERIOD_DAYS = 62;   // ...desde que a ocorrência já tenha saído da janela de pendências (60 dias)
const PURGE_HOUR = 3;
const DEFAULT_BOARD_URL = 'https://nlcorrea-ops.github.io/board-melhorias-crediffato/';
const LEVEL_NAME = { sup: 'Supervisor', gestor: 'Gestor' };
const LEVELS = ['sup', 'gestor'];

// ---------- relógio ----------

export function wallNow() { return new Date(Date.now() + WALL_OFFSET_MIN * MIN); }
const realMs = wall => wall.getTime() - WALL_OFFSET_MIN * MIN;
const realIso = wall => new Date(realMs(wall)).toISOString();

// ---------- Firestore REST: valores tipados <-> JS ----------

export function toFs(x) {
  if (x === null || x === undefined) return { nullValue: null };
  if (typeof x === 'boolean') return { booleanValue: x };
  if (typeof x === 'number') return Number.isInteger(x) ? { integerValue: String(x) } : { doubleValue: x };
  if (typeof x === 'string') return { stringValue: x };
  if (Array.isArray(x)) return { arrayValue: { values: x.map(toFs) } };
  if (x instanceof Date) return { timestampValue: x.toISOString() };
  const fields = {};
  for (const k of Object.keys(x)) if (x[k] !== undefined) fields[k] = toFs(x[k]);
  return { mapValue: { fields } };
}

export function fromFs(v) {
  if (!v || typeof v !== 'object') return null;
  if ('nullValue' in v) return null;
  if ('booleanValue' in v) return v.booleanValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('stringValue' in v) return v.stringValue;
  if ('timestampValue' in v) return v.timestampValue;
  if ('referenceValue' in v) return v.referenceValue;
  if ('bytesValue' in v) return v.bytesValue;
  if ('geoPointValue' in v) return { ...v.geoPointValue };
  if ('arrayValue' in v) return ((v.arrayValue && v.arrayValue.values) || []).map(fromFs);
  if ('mapValue' in v) {
    const out = {};
    const f = (v.mapValue && v.mapValue.fields) || {};
    for (const k of Object.keys(f)) out[k] = fromFs(f[k]);
    return out;
  }
  return null;
}

const project = env => env.FIREBASE_PROJECT || 'board-crediffato';
const docsBase = env => `https://firestore.googleapis.com/v1/projects/${project(env)}/databases/(default)/documents`;
const auth = token => ({ Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' });

async function errorCode(resp) {
  try {
    const j = await resp.json();
    return (j && j.error && (j.error.message || j.error.status)) || String(resp.status);
  } catch { return String(resp.status); }
}

async function login(env, io) {
  const resp = await io.fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${env.FIREBASE_API_KEY}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: env.ROBO_EMAIL, password: env.ROBO_SENHA, returnSecureToken: true }),
    });
  if (!resp.ok) throw new Error('login: ' + await errorCode(resp));
  const j = await resp.json();
  if (!j.idToken) throw new Error('login: sem idToken');
  return j.idToken;
}

// Documento boards/<id> como objeto JS, ou null se não existe.
async function getBoardDoc(env, io, token, id) {
  const resp = await io.fetch(`${docsBase(env)}/boards/${id}`, { method: 'GET', headers: auth(token) });
  if (resp.status === 404) return null;
  if (!resp.ok) throw new Error(`leitura de ${id}: ` + await errorCode(resp));
  const j = await resp.json();
  return fromFs({ mapValue: { fields: j.fields || {} } });
}

// PATCH cria o documento se ele não existir. Grava `sent` e o cursor da purga (`purgaAte`).
async function saveAvisos(env, io, token, sent, purgaAte) {
  const fields = { sent: toFs(sent) };
  let mask = 'updateMask.fieldPaths=sent';
  if (purgaAte) { fields.purgaAte = toFs(purgaAte); mask += '&updateMask.fieldPaths=purgaAte'; }
  const resp = await io.fetch(`${docsBase(env)}/boards/${AVISOS_DOC}?${mask}`, {
    method: 'PATCH', headers: auth(token), body: JSON.stringify({ fields }),
  });
  if (!resp.ok) throw new Error('gravação dos avisos: ' + await errorCode(resp));
}

// ---------- Teams ----------

// E-mail que recebe no Teams: o "E-mail do Teams" do cadastro (Acessos) ou, se vazio,
// o início do e-mail do board + @muffatocombr.onmicrosoft.com (padrão da empresa).
export const TEAMS_DOMAIN = 'muffatocombr.onmicrosoft.com';
// O Head (liderança máxima) recebe todo dia útil, às 08:00, a lista do que atrasou no dia anterior. Não precisa estar no board.
// E-mail do Head vem do segredo HEAD_TEAMS_EMAIL (fora do código, que é público).
export const headTeamsEmail = env => String((env && env.HEAD_TEAMS_EMAIL) || '').trim();
export function teamsEmailFor(person, directory) {
  const u = (person && person.uid && (directory || []).find(x => x && x.uid === person.uid)) || person || {};
  if (u.teamsEmail) return String(u.teamsEmail).trim().toLowerCase();
  const local = String(u.email || person && person.email || '').split('@')[0].trim().toLowerCase();
  return local ? local + '@' + TEAMS_DOMAIN : '';
}

async function postTeams(env, io, email, card) {
  try {
    const resp = await io.fetch(env.TEAMS_WEBHOOK_URL, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, card }),
    });
    return resp.status >= 200 && resp.status < 300;
  } catch { return false; }
}

// ---------- cartão (Tela 6 do mockup) ----------

const p2 = n => String(n).padStart(2, '0');
const hm = d => p2(d.getHours()) + ':' + p2(d.getMinutes());
const ddmm = d => p2(d.getDate()) + '/' + p2(d.getMonth() + 1);

function dayLabel(d, now) {
  if (now && iso(d) === iso(now)) return 'hoje';
  if (now && iso(d) === iso(addDays(now, -1))) return 'ontem';
  return ddmm(d);
}

// 25 -> "25 min", 90 -> "1h30", 180 -> "3h", 3000 -> "2 dias"
function duration(min) {
  min = Math.max(0, Math.floor(min || 0));
  if (min < 60) return min + ' min';
  const h = Math.floor(min / 60), m = min % 60;
  if (h >= 24) { const d = Math.floor(h / 24); return d + (d === 1 ? ' dia' : ' dias'); }
  return m ? `${h}h${p2(m)}` : `${h}h`;
}

// Antecedência do lembrete: 60 -> "1 hora", 120 -> "2 horas", 30 -> "30 min", 90 -> "1h30"
function ahead(min) {
  if (min >= 60 && min % 60 === 0 && min < 1440) { const h = min / 60; return h + (h === 1 ? ' hora' : ' horas'); }
  return duration(min);
}

// Cabeçalho dos cartões. Texto puro (sem imagem): o logo é branco e sumiria no tema claro do Teams.
// Cores semânticas (Accent/Attention/Warning/Good) e estilos de container se adaptam ao tema claro e escuro.
function header(label, tone) {
  return {
    type: 'Container', style: 'emphasis', bleed: true,
    items: [{
      type: 'ColumnSet', columns: [
        { type: 'Column', width: 'stretch', verticalContentAlignment: 'Center',
          items: [{ type: 'TextBlock', text: 'CREDIFFATO · ROTINAS', size: 'Small', weight: 'Bolder', color: 'Accent', wrap: true }] },
        { type: 'Column', width: 'auto', verticalContentAlignment: 'Center',
          items: [{ type: 'TextBlock', text: label, weight: 'Bolder', color: tone, wrap: true }] },
      ],
    }],
  };
}

function adaptiveCard({ label, warn, title, facts, url, subtitle, trail, why, boardUrl }) {
  const tone = warn ? 'Warning' : 'Attention';
  const base = (boardUrl || DEFAULT_BOARD_URL).replace(/#.*$/, '');
  const body = [
    header(label, tone),
    {
      type: 'Container', style: warn ? 'warning' : 'attention', bleed: true, spacing: 'None',
      items: [
        { type: 'TextBlock', text: title, weight: 'Bolder', size: 'Large', wrap: true },
        ...(subtitle ? [{ type: 'TextBlock', text: subtitle, color: tone, spacing: 'Small', wrap: true }] : []),
      ],
    },
    { type: 'FactSet', facts, spacing: 'Medium' },
  ];
  if (trail && trail.length) {
    body.push({ type: 'TextBlock', text: 'Quem já sabe', size: 'Small', weight: 'Bolder', isSubtle: true, spacing: 'Medium', separator: true });
    body.push({
      type: 'ColumnSet', spacing: 'Small',
      columns: trail.map(t => ({
        type: 'Column', width: 'stretch',
        items: [
          { type: 'TextBlock', text: t.name, weight: 'Bolder', size: 'Small', wrap: true },
          { type: 'TextBlock', text: t.status, size: 'Small', spacing: 'None', wrap: true,
            color: t.state === 'done' ? 'Attention' : t.state === 'you' ? 'Accent' : 'Default', isSubtle: t.state === 'next' },
        ],
      })),
    });
  }
  if (why) body.push({ type: 'TextBlock', text: why, size: 'Small', isSubtle: true, wrap: true, spacing: 'Medium' });
  return {
    type: 'AdaptiveCard',
    $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
    version: '1.4',
    body,
    actions: [{ type: 'Action.OpenUrl', title: 'Abrir no board', url }],
  };
}

// kind: 'lembrete' | 'sup' | 'gestor'. `routine` pode trazer assigneeName e sectorLabel
// (o runCycle preenche pelo diretório e pelos setores). `now` (opcional) troca a data por "hoje"/"ontem".
export function cardFor(kind, routine, occ, recipient, boardUrl, now) {
  const r = normalizeRoutine(routine);
  const due = occ.dueAt instanceof Date ? occ.dueAt : new Date(occ.dueAt);
  const prazo = `${dayLabel(due, now)}, ${hm(due)}`;
  const facts = [];
  const add = (title, value) => { if (value) facts.push({ title, value: String(value) }); };
  const sector = r.sectorLabel || r.sector;
  let label, subtitle, why;
  const trail = [];
  if (kind === 'lembrete') {
    subtitle = `Entregar até ${prazo}`;
    why = recipient && recipient.uid && recipient.uid !== r.assigneeUid
      ? 'Você recebe porque a rotina é do setor inteiro.'
      : 'Você recebe porque é o responsável por esta rotina.';
    label = 'Vence em ' + ahead(r.remindBeforeMin);
    if (!recipient || !recipient.uid || recipient.uid !== r.assigneeUid) add('Responsável', r.assigneeName);
    add('Setor', sector);
    add('Prazo', prazo);
  } else {
    label = kind === 'sup' ? 'Em atraso' : 'Em atraso há ' + duration(occ.lateMin);
    subtitle = `Prazo era ${prazo} e ainda não foi concluída`;
    why = `Você recebe porque é ${LEVEL_NAME[kind].toLowerCase()}${' do setor ' + sector}.`;
    add('Responsável', r.assigneeName);
    add('Setor', sector);
    add('Prazo', prazo);
    const i = LEVELS.indexOf(kind);
    const enabled = l => typeof r.escalation[l] === 'number';
    const before = LEVELS.slice(0, i).filter(enabled).map(l => LEVEL_NAME[l]);
    if (before.length) add('Já avisados', before.join(', '));
    const next = LEVELS.slice(i + 1).find(enabled);
    if (next) {
      const at = new Date(due.getTime() + r.escalation[next] * MIN);
      const when = iso(at) === iso(due) ? `às ${hm(at)}` : `em ${ddmm(at)} às ${hm(at)}`;
      add('Próximo aviso', `${LEVEL_NAME[next]} ${when}`);
    }
    LEVELS.filter(enabled).forEach((l, j) => {
      const at = new Date(due.getTime() + r.escalation[l] * MIN);
      const idx = LEVELS.indexOf(l);
      if (l === kind) trail.push({ name: LEVEL_NAME[l], status: 'você, agora', state: 'you' });
      else if (idx < i) trail.push({ name: LEVEL_NAME[l], status: 'avisado às ' + hm(at), state: 'done' });
      else trail.push({ name: LEVEL_NAME[l], status: 'às ' + hm(at), state: 'next' });
    });
  }
  return adaptiveCard({
    label, warn: kind === 'lembrete', title: r.title || '(rotina sem título)', facts, subtitle, trail, why, boardUrl,
    url: `${boardUrl || DEFAULT_BOARD_URL}#rotina=${encodeURIComponent(r.id)}`,
  });
}

// Cartão do aviso de prazo de uma demanda do board (a = item de demandAlerts). kind: lembrete | sup | gestor.
export function demandCard(a, sectorLabel, assigneeName, boardUrl, now) {
  const prazo = `${dayLabel(a.dueAt, now)}, ${hm(a.dueAt)}`;
  const facts = [];
  if (assigneeName) facts.push({ title: 'Responsável', value: assigneeName });
  if (sectorLabel) facts.push({ title: 'Setor', value: sectorLabel });
  if (a.sev) facts.push({ title: 'Prioridade', value: ({ critica: 'Crítica', alta: 'Alta', media: 'Média' })[a.sev] || a.sev });
  facts.push({ title: 'Prazo', value: prazo });
  let label, subtitle, why;
  if (a.kind.startsWith('lembrete')) {
    const slot = Number(a.kind.slice(8));
    const left = DEMANDAS_LEMBRETE_MIN - slot * DEMANDAS_REPETE_MIN;
    label = left > 0 ? 'Vence em ' + ahead(left) : 'Vence agora';
    subtitle = left > 0 ? `Entregar até ${prazo}` : `O prazo é agora (${prazo}) e a demanda ainda não foi concluída`;
    why = 'Você recebe porque é o responsável por esta demanda.';
  } else {
    label = a.kind === 'sup' ? 'Em atraso' : 'Em atraso há ' + duration(a.lateMin);
    subtitle = `Prazo era ${prazo} e a demanda ainda não foi concluída`;
    why = `Você recebe porque é ${LEVEL_NAME[a.kind].toLowerCase()}${' do setor ' + (sectorLabel || '')}.`;
    const i = LEVELS.indexOf(a.kind);
    const before = LEVELS.slice(0, i).map(l => LEVEL_NAME[l]);
    if (before.length) facts.push({ title: 'Já avisados', value: before.join(', ') });
    const next = LEVELS[i + 1];
    if (next) {
      const at = new Date(a.dueAt.getTime() + DEMANDAS_ESCALONAMENTO[next] * MIN);
      facts.push({ title: 'Próximo aviso', value: `${LEVEL_NAME[next]} às ${hm(at)}` });
    }
  }
  return adaptiveCard({
    label, warn: a.kind.startsWith('lembrete'), title: a.title, facts, boardUrl, subtitle, why,
    url: boardUrl || DEFAULT_BOARD_URL,
  });
}

const WEEKDAY = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
const MAX_LINHAS = 6;

const tile = (value, caption, color) => ({
  type: 'Column', width: 'stretch', style: 'emphasis', verticalContentAlignment: 'Center', spacing: 'Small',
  items: [
    { type: 'TextBlock', text: String(value), size: 'ExtraLarge', weight: 'Bolder', color, horizontalAlignment: 'Center' },
    { type: 'TextBlock', text: caption, size: 'Small', isSubtle: true, wrap: true, horizontalAlignment: 'Center', spacing: 'None' },
  ],
});

// Uma linha da lista: coluna da hora/data (fixa) + título e responsável.
const row = (when, whenColor, title, who) => ({
  type: 'ColumnSet', spacing: 'Small', separator: false, columns: [
    { type: 'Column', width: '52px', items: [{ type: 'TextBlock', text: when, weight: 'Bolder', color: whenColor, fontType: 'Monospace', size: 'Small' }] },
    { type: 'Column', width: 'stretch', items: [
      { type: 'TextBlock', text: title, wrap: true, weight: 'Bolder', size: 'Small' },
      { type: 'TextBlock', text: who || 'sem responsável', size: 'Small', isSubtle: true, spacing: 'None', wrap: true },
    ] },
  ],
});

function section(title, color, rows) {
  if (!rows.length) return [];
  const out = [{ type: 'TextBlock', text: title.toUpperCase(), size: 'Small', weight: 'Bolder', color, spacing: 'Large', separator: true }, ...rows.slice(0, MAX_LINHAS)];
  if (rows.length > MAX_LINHAS) out.push({ type: 'TextBlock', text: `e mais ${rows.length - MAX_LINHAS} no board`, size: 'Small', isSubtle: true, spacing: 'Small' });
  return out;
}

// Relatório de atrasos do dia anterior (Head). report = lateReport(...); sectorLabels = { chave: nome do setor }.
// Sem atraso: cartão de sucesso. Com atraso: contadores e a lista por setor.
export function lateReportCard(report, sectorLabels, boardUrl, now) {
  const quando = report.label;                                   // 'ontem' | 'de sexta a domingo'
  const data = `${WEEKDAY[now.getDay()]}, ${ddmm(now)}`;
  const nada = report.total === 0;
  const rotinas = report.sectors.reduce((n, s) => n + s.items.filter(i => i.kind === 'rotina').length, 0);
  const demandas = report.total - rotinas;
  const body = [header('Relatório de atrasos', nada ? 'Good' : 'Attention')];
  if (nada) {
    body.push({
      type: 'Container', style: 'emphasis', bleed: true, spacing: 'None', items: [
        { type: 'TextBlock', text: 'Operação sem atrasos', size: 'ExtraLarge', weight: 'Bolder', color: 'Good', wrap: true },
        { type: 'TextBlock', text: data, color: 'Accent', weight: 'Bolder', spacing: 'None' },
        { type: 'TextBlock', text: quando === 'ontem'
          ? 'Ontem a equipe fechou tudo no prazo: nenhuma rotina ou demanda ficou para trás. Bom trabalho, time!'
          : 'De sexta a domingo a equipe fechou tudo no prazo: nenhuma rotina ou demanda ficou para trás.', wrap: true, spacing: 'Small' },
      ],
    });
  } else {
    body.push({
      type: 'Container', style: 'emphasis', bleed: true, spacing: 'None', items: [
        { type: 'TextBlock', text: `Atrasos ${quando === 'ontem' ? 'de ontem' : quando}`, size: 'ExtraLarge', weight: 'Bolder', wrap: true },
        { type: 'TextBlock', text: data, color: 'Accent', weight: 'Bolder', spacing: 'None' },
        { type: 'TextBlock', text: report.total === 1 ? '1 item ficou para trás e continua pendente.' : `${report.total} itens ficaram para trás e continuam pendentes.`, isSubtle: true, wrap: true, spacing: 'Small' },
      ],
    }, {
      type: 'ColumnSet', spacing: 'Medium', columns: [
        tile(rotinas, rotinas === 1 ? 'rotina atrasada' : 'rotinas atrasadas', rotinas ? 'Attention' : 'Good'),
        tile(demandas, demandas === 1 ? 'demanda atrasada' : 'demandas atrasadas', demandas ? 'Attention' : 'Good'),
      ],
    });
    for (const s of report.sectors) {
      body.push(...section(`${sectorLabels[s.key] || s.key} · ${s.items.length}`, 'Attention', s.items.map(i =>
        row(`${i.due.slice(8)}/${i.due.slice(5, 7)}`, 'Attention', i.title, `${i.assigneeName || 'sem responsável'} · ${i.dueTime} · ${i.kind}`))));
    }
  }
  body.push({ type: 'TextBlock', text: 'Você recebe este relatório todo dia útil, às 08:00.', size: 'Small', isSubtle: true, wrap: true, spacing: 'Medium' });
  return {
    type: 'AdaptiveCard', $schema: 'http://adaptivecards.io/schemas/adaptive-card.json', version: '1.4', body,
    actions: [{ type: 'Action.OpenUrl', title: 'Abrir no board', url: boardUrl || DEFAULT_BOARD_URL }],
  };
}

// Resumo do dia de um setor. data = { today:[demandas que vencem hoje], overdue:[atrasadas], routines:[{title,dueTime,due?,assigneeName}], routinesLate:n }.
export function summaryCard(sectorLabel, data, boardUrl, now) {
  const hojeIso = isoDay(now);
  const rotHoje = data.routines.filter(r => !r.due || r.due === hojeIso), rotAbertas = data.routines.filter(r => r.due && r.due !== hojeIso);   // abertas: semanal/mensal que só vencem depois
  const hoje = data.today.length, atras = data.overdue.length, rot = rotHoje.length, rotAtras = data.routinesLate || 0;
  const problema = atras > 0 || rotAtras > 0;
  const body = [
    header('Resumo do dia', problema ? 'Attention' : 'Good'),
    {
      type: 'Container', style: 'emphasis', bleed: true, spacing: 'None', items: [
        { type: 'TextBlock', text: sectorLabel, size: 'ExtraLarge', weight: 'Bolder', wrap: true },
        { type: 'TextBlock', text: `${WEEKDAY[now.getDay()]}, ${ddmm(now)}`, color: 'Accent', weight: 'Bolder', spacing: 'None' },
        { type: 'TextBlock', text: problema ? 'Tem coisa atrasada pedindo atenção hoje.' : 'O que o setor tem para hoje.', isSubtle: true, wrap: true, spacing: 'Small' },
      ],
    },
    {
      type: 'ColumnSet', spacing: 'Medium', columns: [
        tile(hoje, 'demandas vencem hoje', hoje ? 'Accent' : 'Default'),
        tile(atras, 'demandas atrasadas', atras ? 'Attention' : 'Good'),
        tile(rot, 'rotinas de hoje', rot ? 'Accent' : 'Default'),
      ],
    },
    ...section('Demandas que vencem hoje', 'Accent', data.today.map(d => row(d.dueTime, 'Accent', d.title, d.assigneeName))),
    ...section('Demandas atrasadas', 'Attention', data.overdue.map(d => row(`${d.due.slice(8)}/${d.due.slice(5, 7)}`, 'Attention', d.title, d.assigneeName))),
    ...section('Rotinas de hoje', 'Default', rotHoje.map(r => row(r.dueTime, 'Default', r.title, r.assigneeName))),
    // rotinas abertas (semanal/mensal) ficam separadas: a coluna mostra a data do vencimento
    ...section('Rotinas abertas · vencem nos próximos dias', 'Default', rotAbertas.map(r => row(`${r.due.slice(8)}/${r.due.slice(5, 7)}`, 'Default', r.title, r.assigneeName))),
  ];
  if (rotAtras) body.push({ type: 'TextBlock', text: `Rotinas pendentes de dias anteriores: ${rotAtras}`, color: 'Attention', size: 'Small', weight: 'Bolder', spacing: 'Medium', wrap: true });
  body.push({ type: 'TextBlock', text: `Você recebe porque é do setor ${sectorLabel}. O resumo sai às 08:00, de segunda a sexta.`, size: 'Small', isSubtle: true, wrap: true, spacing: 'Medium', separator: true });
  return {
    type: 'AdaptiveCard', $schema: 'http://adaptivecards.io/schemas/adaptive-card.json', version: '1.4', body,
    actions: [{ type: 'Action.OpenUrl', title: 'Abrir no board', url: boardUrl || DEFAULT_BOARD_URL }],
  };
}

export function exampleCard(boardUrl, now) {
  const due = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12, 0);
  const r = { id: 'exemplo', title: 'Exemplo: Auditoria de 10 atendimentos', sector: 'ql', sectorLabel: 'Qualidade',
    assigneeName: 'Carla Souza', frequency: 'semanal', schedule: { mode: 'semanal', weekdays: [1, 3] }, dueTime: '12:00' };
  return cardFor('gestor', r, { period: iso(due), dueAt: due, lateMin: 90 }, {}, boardUrl, now);
}

// Exemplos (marcados como exemplo) dos cartões novos, enviados junto com o teste do /verifica.
export function exampleDemandCard(boardUrl, now) {
  const dueAt = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 15, 0);
  return demandCard({ kind: 'lembrete1', id: 'exemplo', title: 'Exemplo: Revisar scripts de cobrança', area: 'ql', sev: 'alta', due: iso(dueAt), dueTime: '15:00', dueAt, lateMin: 0 },
    'Qualidade', 'Carla Souza', boardUrl, new Date(dueAt.getTime() - 30 * MIN));
}

export function exampleSummaryCard(boardUrl, now) {
  return summaryCard('Qualidade (exemplo)', {
    today: [{ id: 'a', title: 'Revisar scripts de cobrança', dueTime: '15:00', assigneeName: 'Carla Souza' }, { id: 'b', title: 'Ajustar régua de cobrança', dueTime: '18:00', assigneeName: '' }],
    overdue: [{ id: 'c', title: 'Atualizar mailing do convênio', due: iso(addDays(now, -3)), dueTime: '18:00', assigneeName: 'Rui Pereira' }],
    routines: [{ title: 'Conferência de caixa', dueTime: '10:00', assigneeName: 'Natanael Correa' }, { title: 'Backup das planilhas', dueTime: '15:00', assigneeName: 'Natanael Correa' }],
    routinesLate: 1,
  }, boardUrl, now);
}

function testCard(boardUrl) {
  return adaptiveCard({
    label: 'Teste do aviso de rotinas', warn: true, title: 'O robô dos avisos consegue falar com você no Teams',
    facts: [{ title: 'O que é', value: 'Mensagem de teste da verificação. Pode ignorar.' }],
    subtitle: 'Se você está lendo isto, os avisos de prazo vão chegar aqui.',
    why: 'Os avisos chegam neste chat: lembrete antes do prazo e alerta de atraso por nível.',
    url: boardUrl || DEFAULT_BOARD_URL, boardUrl,
  });
}

// ---------- destinatários ----------

function active(u) { return u && !u.disabled && u.email; }


function dedupe(list) {
  const seen = new Set(), out = [];
  for (const u of list || []) {
    if (!u || !u.email) continue;
    const e = String(u.email).trim().toLowerCase();
    if (!e || seen.has(e)) continue;
    seen.add(e);
    out.push({ ...u, email: e });
  }
  return out;
}

// ---------- registro de avisos ----------

// Remove o que tem mais de 30 dias, mas só quando a ocorrência já saiu da janela de pendências:
// senão uma pendência ainda aberta voltaria a avisar todo mundo.
function pruneSent(sent, nowWall) {
  const limit = realMs(nowWall) - KEEP_SENT_DAYS * DAY;
  const oldPeriod = iso(addDays(nowWall, -KEEP_PERIOD_DAYS));
  for (const k of Object.keys(sent)) {
    const t = Date.parse(sent[k]);
    if (!isNaN(t) && t >= limit) continue;
    const period = k.split('|')[1] || '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(period) && period >= oldPeriod) continue;
    delete sent[k];
  }
}

// ---------- ciclo ----------

// Plano grátis da Cloudflare: 50 subrequisições (fetch) por execução. O ciclo para de enviar perto
// de 40 e sempre guarda uma para a gravação final; o que não coube sai no ciclo seguinte.
// Fora da Cloudflare (acao.mjs, GitHub Actions) não há esse limite: passe opts.maxSubrequests maior.
const MAX_SUBREQUESTS = 40;
const PURGE_LIMIT = 50;

function budgeted(io, max) {
  const b = {
    used: 0, max,
    // Cabe mais `n` chamadas e ainda sobra uma para a gravação final?
    can(n = 1) { return b.used + n + 1 <= b.max; },
    fetch(u, init) { b.used++; return io.fetch(u, init); },
  };
  return b;
}

export async function runCycle(env, nowWall, rawIo, opts = {}) {
  const io = budgeted(rawIo, opts.maxSubrequests || MAX_SUBREQUESTS);
  const token = await login(env, io);
  const board = await getBoardDoc(env, io, token, BOARD_DOC);
  if (!board) throw new Error('boards/crediffato não encontrado');
  const avisos = (await getBoardDoc(env, io, token, AVISOS_DOC)) || {};
  const sent = { ...(avisos.sent || {}) };
  const cursor = { purgaAte: avisos.purgaAte || null };
  const original = JSON.stringify([sent, cursor]);
  const stamp = realIso(nowWall);
  const boardUrl = env.BOARD_URL || DEFAULT_BOARD_URL;
  const directory = board.directory || [];
  const sectors = board.sectors || [];
  const out = { sent: [], skipped: 0, failed: 0, deferred: 0, subrequests: 0 };

  // Entrega um aviso (chave única) a cada pessoa da lista; `build(pessoa)` monta o cartão.
  async function deliverKey(key, list, build) {
    if (sent[key]) return;
    const people = dedupe(list);
    if (!people.length) { sent[key] = stamp; out.skipped++; return; }
    let allOk = true;
    for (const p of people) {
      const partial = key + '|' + p.email;
      if (sent[partial]) continue; // já recebeu numa tentativa anterior
      if (!io.can()) { allOk = false; out.deferred++; continue; } // sem orçamento: fica para o próximo ciclo
      if (await postTeams(env, io, teamsEmailFor(p, directory), build(p))) sent[partial] = stamp;
      else { allOk = false; out.failed++; }
    }
    if (!allOk) return;
    for (const p of people) delete sent[key + '|' + p.email];
    sent[key] = stamp;
    out.sent.push(key);
  }
  const deliver = (kind, r, occ, list) =>
    deliverKey(alertKey(r.id, occ.period, kind), list, p => cardFor(kind, r, occ, p, boardUrl, nowWall));

  let error = null;
  try {
    for (const raw of board.routines || []) {
      if (!raw || !raw.id) continue;
      // Uma rotina com dado estragado não pode calar os avisos das outras: guarda o erro e segue.
      try {
        const assignee = directory.find(u => u && u.uid === raw.assigneeUid);
        const sec = sectors.find(s => s && s.key === raw.sector);
        const r = {
          ...normalizeRoutine(raw),
          assigneeName: (assignee && (assignee.name || assignee.email)) || '',
          sectorLabel: (sec && sec.label) || raw.sector,
        };
        const occs = [];
        const t = todayOccurrence(r, nowWall);
        if (t && !t.done) occs.push(t);
        occs.push(...hangingOccurrences(r, nowWall));
        for (const occ of occs) {
          if (reminderDue(r, occ.period, nowWall)) await deliver('lembrete', r, occ, recipientsFor(r, 'lembrete', directory).filter(p => p.email));
          for (const lvl of escalationLevelsReached(r, occ.period, nowWall)) {
            await deliver(lvl, r, occ, recipientsFor(r, lvl, directory).filter(p => p.email));
          }
        }
      } catch (e) { if (!error) error = e; }
    }

    // Demandas do board: lembrete 1 h antes do prazo para o responsável; atraso sobe pela hierarquia do setor.
    for (const a of demandAlerts(board, nowWall)) {
      try {
        const sec = sectors.find(s => s && s.key === a.area);
        const sectorLabel = (sec && sec.label) || a.area;
        const list = a.kind.startsWith('lembrete')
          ? (a.assignees || []).filter(p => p.email)      // todos os responsáveis escolhidos
          : recipients(a.kind, a.area, directory).filter(p => p.email);
        const assigneeName = (a.assignees || []).map(p => p.name || p.email).join(', ');
        await deliverKey(a.key, list, () => demandCard(a, sectorLabel, assigneeName, boardUrl, nowWall));
      } catch (e) { if (!error) error = e; }
    }

    // Resumo do dia por setor: de segunda a sexta, a partir das 08:00, para os colaboradores do setor e para os admins (todos os setores).
    if (summaryDue(nowWall)) {
      const day = isoDay(nowWall);
      for (const sec of sectors) {
        if (!sec || !sec.key) continue;
        try {
          const data = demandSummary(board, sec.key, nowWall);
          data.routines = []; data.routinesLate = 0;
          for (const raw of board.routines || []) {
            if (!raw || raw.sector !== sec.key) continue;
            const r = normalizeRoutine(raw);
            const t = todayOccurrence(r, nowWall);
            if (t && !t.done && t.state !== 'paused') {
              const u = directory.find(x => x && x.uid === r.assigneeUid);
              data.routines.push({ title: r.title, dueTime: r.dueTime, due: t.period, assigneeName: u ? (u.name || u.email) : '' });
            }
            data.routinesLate += hangingOccurrences(r, nowWall).length;
          }
          data.routines.sort((a, b) => a.dueTime.localeCompare(b.dueTime) || a.title.localeCompare(b.title));
          if (!data.today.length && !data.overdue.length && !data.routines.length && !data.routinesLate) continue;
          const people = directory.filter(u => u && !u.disabled && u.email && (u.role === 'admin' || (u.assignedAreas || []).indexOf(sec.key) >= 0))
            .map(u => ({ uid: u.uid, email: u.email, name: u.name }));
          await deliverKey('resumo:' + sec.key + '|' + day + '|dia', people, () => summaryCard(sec.label || sec.key, data, boardUrl, nowWall));
        } catch (e) { if (!error) error = e; }
      }
      // Relatório de atrasos do dia anterior, só para o Head (uma mensagem por dia útil; sem atraso, a de sucesso).
      const head = headTeamsEmail(env);
      if (head) try {
        const report = lateReport(board, nowWall);
        const labels = Object.fromEntries(sectors.filter(s => s && s.key).map(s => [s.key, s.label || s.key]));
        await deliverKey('cabeca|' + day, [{ email: head, name: 'Head' }], () => lateReportCard(report, labels, boardUrl, nowWall));
      } catch (e) { if (!error) error = e; }
    }

    if (nowWall.getHours() >= PURGE_HOUR && !sent['purga|' + iso(nowWall)] && io.can(2)) {
      try { out.purge = await purgeEvidence(env, nowWall, io, { token, sent, cursor, budget: io }); }
      catch (e) { out.purge = { ran: false, error: String(e && e.message || e) }; }
    }
  } catch (e) {
    error = e; // grava o que já foi enviado antes de repassar o erro
  }

  pruneSent(sent, nowWall);
  out.subrequests = io.used;
  if (JSON.stringify([sent, cursor]) !== original) {
    await saveAvisos(env, io, token, sent, cursor.purgaAte);
    out.subrequests = io.used;
  }
  if (error) throw error;
  return out;
}

// Apaga `full` (imagem completa) das evidências com mais de 90 dias; `thumb` fica.
// Consulta em páginas de 50, em ordem de createdAt, a partir do cursor `purgaAte` (o createdAt do
// último documento já tratado), para não reler para sempre os mesmos documentos já purgados.
// Sem `ctx`, entra, lê e grava o registro sozinha; com `ctx` ({token, sent, cursor, budget}), usa os do ciclo.
export async function purgeEvidence(env, nowWall, io, ctx) {
  const standalone = !ctx;
  const token = (ctx && ctx.token) || await login(env, io);
  let sent = ctx && ctx.sent;
  let cursor = ctx && ctx.cursor;
  if (!sent) {
    const d = (await getBoardDoc(env, io, token, AVISOS_DOC)) || {};
    sent = { ...(d.sent || {}) };
    cursor = { purgaAte: d.purgaAte || null };
  }
  const budget = ctx && ctx.budget;
  const dayKey = 'purga|' + iso(nowWall);
  if (sent[dayKey]) return { ran: false, purged: 0, failed: 0 };
  const cutoff = new Date(realMs(nowWall) - EVIDENCE_DAYS * DAY).toISOString();
  const range = f => ({ fieldFilter: { field: { fieldPath: 'createdAt' }, ...f } });
  const filters = [range({ op: 'LESS_THAN', value: { stringValue: cutoff } })];
  if (cursor.purgaAte) filters.push(range({ op: 'GREATER_THAN_OR_EQUAL', value: { stringValue: cursor.purgaAte } }));
  const resp = await io.fetch(`${docsBase(env)}:runQuery`, {
    method: 'POST', headers: auth(token),
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId: 'boards' }],
        select: { fields: [{ fieldPath: 'full' }, { fieldPath: 'createdAt' }] },
        where: filters.length === 1 ? filters[0] : { compositeFilter: { op: 'AND', filters } },
        orderBy: [{ field: { fieldPath: 'createdAt' }, direction: 'ASCENDING' }],
        limit: PURGE_LIMIT,
      },
    }),
  });
  if (!resp.ok) throw new Error('consulta de evidências: ' + await errorCode(resp));
  const rows = (await resp.json() || []).filter(row => row && row.document && row.document.name);
  let purged = 0, failed = 0, stopped = false;
  for (const { document: doc } of rows) {
    const id = doc.name.split('/').pop();
    const f = doc.fields || {};
    const full = f.full;
    if (id.startsWith(EV_PREFIX) && full && !('nullValue' in full)) {
      if (budget && !budget.can()) { stopped = true; break; }
      const p = await io.fetch(`${docsBase(env)}/boards/${id}?updateMask.fieldPaths=full`, {
        method: 'PATCH', headers: auth(token), body: JSON.stringify({ fields: { full: { nullValue: null } } }),
      });
      if (p.ok) purged++;
      else { failed++; break; } // o cursor não passa de um documento que falhou
    }
    const c = fromFs(f.createdAt);
    if (typeof c === 'string') cursor.purgaAte = c;
  }
  const done = !failed && !stopped && rows.length < PURGE_LIMIT;
  if (done) sent[dayKey] = realIso(nowWall);
  if (standalone) await saveAvisos(env, io, token, sent, cursor.purgaAte);
  return { ran: true, purged, failed, done };
}

// ---------- /verifica ----------

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

const msg = e => String((e && e.message) || e);

// Testa login, leitura, gravação (só `verificadoEm`), consulta e Teams (cartão de teste para `email`).
// Usada pelo GET /verifica do Worker e pelo `acao.mjs verifica` do GitHub Actions. Não devolve segredos.
export async function verifica(env, io, email) {
  email = String(email || '').trim();
  const out = { login: false, leitura: false, gravacao: false, consulta: false, teams: false, rotinas: null, erros: [] };
  let idToken;
  try { idToken = await login(env, io); out.login = true; }
  catch (e) { out.erros.push(msg(e)); }
  if (out.login) {
    try {
      const board = await getBoardDoc(env, io, idToken, BOARD_DOC);
      if (!board) throw new Error('leitura: boards/crediffato não encontrado');
      out.leitura = true;
      out.rotinas = (board.routines || []).length;
    } catch (e) { out.erros.push(msg(e)); }
    // Gravação: só o campo verificadoEm do documento de avisos (não mexe em `sent`).
    try {
      const resp = await io.fetch(`${docsBase(env)}/boards/${AVISOS_DOC}?updateMask.fieldPaths=verificadoEm`, {
        method: 'PATCH', headers: auth(idToken),
        body: JSON.stringify({ fields: { verificadoEm: { stringValue: new Date().toISOString() } } }),
      });
      if (!resp.ok) throw new Error('gravação: ' + await errorCode(resp));
      out.gravacao = true;
    } catch (e) { out.erros.push(msg(e)); }
    // Consulta: a mesma listagem de boards que a purga usa.
    try {
      const resp = await io.fetch(`${docsBase(env)}:runQuery`, {
        method: 'POST', headers: auth(idToken),
        body: JSON.stringify({ structuredQuery: { from: [{ collectionId: 'boards' }], select: { fields: [{ fieldPath: '__name__' }] }, limit: 1 } }),
      });
      if (!resp.ok) throw new Error('consulta: ' + await errorCode(resp));
      out.consulta = true;
    } catch (e) { out.erros.push(msg(e)); }
  }
  if (out.leitura) {
    if (!email) out.erros.push('teams: informe o e-mail de quem recebe o cartão de teste');
    else if (!env.TEAMS_WEBHOOK_URL) out.erros.push('teams: segredo TEAMS_WEBHOOK_URL não cadastrado');
    else {
      out.teams = await postTeams(env, io, email, testCard(env.BOARD_URL));
      // Junto com o teste, um exemplo de como chega um aviso de atraso (marcado como exemplo).
      if (out.teams) {
        const now = wallNow();
        for (const card of [exampleCard(env.BOARD_URL, now), exampleDemandCard(env.BOARD_URL, now), exampleSummaryCard(env.BOARD_URL, now)]) await postTeams(env, io, email, card);
      }
      if (!out.teams) out.erros.push('teams: o Workflow não aceitou a mensagem');
    }
  }
  return out;
}

export async function handleRequest(request, env, io) {
  const url = new URL(request.url);
  if (url.pathname.replace(/\/+$/, '') !== '/verifica') return new Response('crediffato-rotinas', { status: 404 });
  const token = url.searchParams.get('token') || '';
  if (!env.VERIFICA_TOKEN || token !== env.VERIFICA_TOKEN) return json(401, { erro: 'token inválido' });
  return json(200, await verifica(env, io, url.searchParams.get('email')));
}

const realIo = { fetch: (u, init) => fetch(u, init) };

export default {
  fetch(request, env) {
    return handleRequest(request, env, realIo);
  },
  scheduled(event, env, ctx) {
    ctx.waitUntil(
      runCycle(env, wallNow(), realIo)
        .then(r => console.log('rotinas: avisos', JSON.stringify(r)))
        .catch(e => console.error('rotinas: falhou', e && e.message || e)),
    );
  },
};
