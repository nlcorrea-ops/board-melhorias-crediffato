// Regras de "em que dia a rotina acontece". Funções puras, sem dependências nem DOM:
// o mesmo arquivo é importado pelo board e pelo Worker.

function p2(n) { return String(n).padStart(2, '0'); }

export function iso(d) { return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()); }

// "YYYY-MM-DD" -> Date à meia-noite local.
export function parseIso(s) {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function addDays(d, n) { return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n); }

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

export function isHoliday(d) { return !!holidays(d.getFullYear())[iso(d)]; }
export function isBusinessDay(d) { const w = d.getDay(); return w !== 0 && w !== 6 && !isHoliday(d); }

function lastDay(y, m) { return new Date(y, m + 1, 0).getDate(); }
function firstBiz(y, m) { let d = new Date(y, m, 1); while (!isBusinessDay(d)) d = addDays(d, 1); return d.getDate(); }
function lastBiz(y, m) { let d = new Date(y, m, lastDay(y, m)); while (!isBusinessDay(d)) d = addDays(d, -1); return d.getDate(); }

// Dias em que uma rotina "diária" vale. Antiga sem `weekdays`: segunda a sexta (pulando feriados), exceto quando
// foi escolhido "todo dia" de forma explícita (`weekdaysOnly: false`).
export function dailyDays(s) {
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
export function occurrences(s, from, to) {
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
export function occursOn(s, d) {
  const day = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  if (s && (s.mode === 'mensal' || (s.mode === 'semanal' && (s.weekdays || []).length === 1))) return windowOn(s, day);
  const o = occurrences(s, day, day)[0];
  return o ? { ...o, openFrom: o.date } : null;
}
