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

import { normalizeRoutine, hangingOccurrences } from './rotinas-sla.js';

export const DEMANDAS_START = '2026-11-24';
export const DEMANDAS_DIAS_ESCALA = 7;
export const DEMANDAS_HORA_PADRAO = '18:00';
export const DEMANDAS_LEMBRETE_MIN = 60;   // primeiro lembrete: 1 hora antes
export const DEMANDAS_REPETE_MIN = 30;     // depois, a cada 30 min até o prazo
export const DEMANDAS_ESCALONAMENTO = { sup: 0, gestor: 90 };
const MIN = 60000;

// Demandas fixas do board (as que vêm no código, fora do banco). Só id, setor e título.
export const BASE_ITEMS = [
  { id: '1.1', area: 'op', title: 'Protocolo de Atendimento (Smart NX)' },
  { id: '1.7', area: 'op', title: 'Filas e TMA' },
  { id: '1.4', area: 'ql', title: 'Amostragem por Operador' },
  { id: '1.5', area: 'ql', title: 'Loop de Fechamento dos Planos de Ação' },
  { id: '1.6', area: 'ql', title: 'Treinamento Direcionado por Ciclo' },
  { id: '1.8', area: 'ql', title: 'Critérios Pendentes de Validação Formal' },
  { id: '1.3', area: 'pa', title: 'Encerramento por Timeout' },
];

// Momento do prazo: data (YYYY-MM-DD) + hora (HH:MM, padrão 18:00), no relógio de parede.
export function demandDueAt(due, time) {
  const [y, m, d] = String(due).split('-').map(Number);
  const [h, mi] = (/^\d{2}:\d{2}$/.test(time || '') ? time : DEMANDAS_HORA_PADRAO).split(':').map(Number);
  return new Date(y, m - 1, d, h, mi);
}

export function demandKey(id, due, kind) { return 'd:' + id + '|' + due + '|' + kind; }

// Avisos que valem agora para um prazo: o lembrete da vez ('lembrete0' 1 h antes, 'lembrete1' 30 min antes, 'lembrete2' no prazo
// até 30 min depois) e, depois do prazo, os níveis já alcançados da hierarquia ['sup','gestor'] (cumulativo: o robô
// atrasado manda os que já passaram, uma vez cada, pelas chaves).
export function demandKindsNow(due, time, now) {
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
export function demandAlerts(board, now) {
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
export const RESUMO_HORA = 8;        // sai a partir das 08:00...
export const RESUMO_ATE_HORA = 12;   // ...e, se o robô atrasar, ainda sai até as 12:00 (depois disso, só no dia seguinte)

// Dia útil (segunda a sexta) e dentro da janela do resumo. Fim de semana não recebe.
export function summaryDue(now) {
  const d = now.getDay();
  return d >= 1 && d <= 5 && now.getHours() >= RESUMO_HORA && now.getHours() < RESUMO_ATE_HORA;
}

const p2 = n => String(n).padStart(2, '0');
export const isoDay = d => d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate());

// Demandas de um setor para o resumo: as que vencem hoje (por hora) e as já atrasadas (da mais antiga). Sem filtro de início.
export function demandSummary(board, sectorKey, now) {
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
export function lateWindow(now) {
  const day = n => new Date(now.getFullYear(), now.getMonth(), now.getDate() - n);
  if (now.getDay() === 1) return { from: isoDay(day(3)), to: isoDay(day(1)), label: 'de sexta a domingo' };
  return { from: isoDay(day(1)), to: isoDay(day(1)), label: 'ontem' };
}

// O que venceu na janela e continua pendente na hora do relatório, por setor (na ordem de board.sectors).
// Rotina: ocorrência dentro da janela, não concluída, não pausada, a partir de SLA_START (regras de hangingOccurrences).
// Demanda: prazo na janela, não concluída, no board (não no backlog), a partir de DEMANDAS_START.
// -> { from, to, label, total, sectors: [{ key, items: [{ kind: 'rotina'|'demanda', id, title, assigneeName, due, dueTime }] }] }
export function lateReport(board, now) {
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
