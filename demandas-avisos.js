// Avisos de prazo das DEMANDAS do board (cartões com data de prazo) para o responsável, no Teams.
// Módulo puro (sem DOM, sem rede), usado pelo robô de avisos. As datas são lidas com getters locais,
// como em rotinas-sla.js: o robô passa o relógio já deslocado para a hora de Brasília.
//
// A demanda tem só a data de prazo (sem horário). Regras fixas:
//   vespera  no dia anterior, a partir das 09:00  -> "Vence amanhã"
//   hoje     no dia do prazo, das 09:00 às 18:00   -> "Vence hoje"
//   atraso   depois das 18:00 do dia do prazo      -> "Venceu hoje"; depois, 1 aviso por dia às 09:00 ("Em atraso há N dias"), por 7 dias
// Cada aviso sai uma vez por demanda e prazo. Perdeu a janela (robô atrasou)? Não manda o que já passou.
// Demanda concluída, no Backlog, sem responsável ou com prazo anterior a DEMANDAS_START não gera aviso.

export const DEMANDAS_START = '2026-11-24';
export const DEMANDAS_ATRASO_DIAS = 7;
const HORA_AVISO = 9;
const HORA_LIMITE = 18;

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

function at(due, addDays, hour) {
  const [y, m, d] = due.split('-').map(Number);
  return new Date(y, m - 1, d + addDays, hour, 0);
}

// Qual aviso está valendo agora para um prazo (YYYY-MM-DD): 'vespera' | 'hoje' | 'atraso' | null.
export function demandKindNow(due, now) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(due || '') || due < DEMANDAS_START) return null;
  if (now >= at(due, -1, HORA_AVISO) && now < at(due, 0, HORA_AVISO)) return 'vespera';
  if (now >= at(due, 0, HORA_AVISO) && now < at(due, 0, HORA_LIMITE)) return 'hoje';
  if (now >= at(due, 0, HORA_LIMITE) && now < at(due, DEMANDAS_ATRASO_DIAS, HORA_AVISO)) return 'atraso';
  return null;
}

export function demandKey(id, due, kind) { return 'd:' + id + '|' + due + '|' + kind; }

// Dias de atraso para o aviso: 0 = do fim do dia do prazo (18:00) até as 09:00 do dia seguinte; 1 = a partir das 09:00
// do dia seguinte, e assim por diante. Cada número vira uma chave diferente, então sai 1 aviso por dia.
export function demandLateDays(due, now) {
  const s = new Date(now.getTime() - HORA_AVISO * 3600e3);
  const today = new Date(s.getFullYear(), s.getMonth(), s.getDate()).getTime();
  return Math.max(0, Math.round((today - at(due, 0, 0).getTime()) / 864e5));
}

// board = documento boards/crediffato já convertido (customItems, statuses, stages, assignees, dueDates, directory).
// Devolve [{key, kind, id, title, area, sev, due, lateDays, assignee:{uid,email,name}|null}] dos avisos que valem agora.
export function demandAlerts(board, now) {
  const b = board || {};
  const statuses = b.statuses || {}, stages = b.stages || {}, assignees = b.assignees || {}, dueDates = b.dueDates || {};
  const directory = b.directory || [];
  const items = [...BASE_ITEMS.map(x => ({ ...x, custom: false })), ...(b.customItems || []).filter(x => x && x.id).map(x => ({ ...x, custom: true }))];
  const out = [];
  for (const it of items) {
    const due = dueDates[it.id];
    const kind = demandKindNow(due, now);
    if (!kind) continue;
    const status = statuses[it.id] !== undefined && statuses[it.id] !== '' ? statuses[it.id] : (it.status || 'aberto');
    if (status === 'concluido') continue;
    const stage = stages[it.id] !== undefined ? stages[it.id] : (it.custom ? 'backlog' : 'board');
    if (stage === 'backlog') continue;
    const email = String(assignees[it.id] !== undefined ? assignees[it.id] : (it.custom ? it.assignee || '' : '')).trim().toLowerCase();
    const person = email ? directory.find(u => u && !u.disabled && String(u.email || '').toLowerCase() === email) : null;
    const lateDays = kind === 'atraso' ? demandLateDays(due, now) : 0;
    out.push({
      key: demandKey(it.id, due, kind === 'atraso' ? 'atraso' + lateDays : kind), kind, id: it.id, title: it.title || ('Demanda ' + it.id), area: it.area, sev: it.sev || '',
      due, lateDays,
      assignee: person ? { uid: person.uid, email: person.email, name: person.name } : null,
    });
  }
  return out;
}
