# Rotinas por período — Plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Diária com dias configuráveis, semanal (um dia) e mensal abertas o período todo com prazo em dias, cadastro simplificado e, na segunda entrega, visões Semana e Mês.

**Architecture:** A regra de datas vive em `rotinas-agenda.js` (puro, compartilhado com o robô); `rotinas-sla.js` interpreta rotinas antigas e calcula estados; `index.html` só apresenta. Nenhum dado gravado é reescrito: formatos antigos são lidos pela regra nova.

**Tech Stack:** JavaScript (módulos ES), `node --test`, Playwright (`tests/e2e/*.e2e.js`).

**Spec:** `docs/superpowers/specs/2026-11-25-rotinas-periodo-design.md`

## Global Constraints

- Datas com getters locais; o robô passa o relógio de Brasília. O motor é compartilhado: regenerar `cloudflare-worker-rotinas/dist/worker.js` (`node cloudflare-worker-rotinas/build.mjs`); há teste de paridade.
- A conclusão grava `period` = **data do vencimento** (`YYYY-MM-DD`). `SLA_START = '2026-11-25'` e `LEMBRETE_START` não mudam.
- Compatível com rotinas gravadas sem `schedule`, com `weekdaysOnly`, `scheduledDays` e `monthWindow` (esta última passa a ser ignorada).
- Padrão das diárias antigas: **segunda a sexta, pulando feriados**; `weekdaysOnly: false` explícito = todos os 7 dias.
- Regra de ouro: mensal sempre aberto (uma janela por vencimento); semanal com **um** dia é aberto até esse dia; semanal com **vários** dias aparece só em cada dia, com prazo no mesmo dia.
- Janela: do início do período (dia 1º; segunda-feira) ou do dia seguinte ao vencimento anterior do mesmo mês, até o vencimento; usa a data da regra **antes** do deslocamento de fim de semana/feriado. Fora de qualquer janela, `occursOn` devolve `null` (ex.: sábado e domingo de uma semanal de sexta; do dia 21 ao fim do mês numa mensal de dias 5 e 20).
- "Fim do mês" no cadastro grava `'uu'` (último dia útil). Atraso, lembrete (1 h antes) e relatório do Head não mudam.
- Textos: "vence em N dias", "vence amanhã", "vence hoje até HH:MM" (formato exato: `vence em 3 dias`, `vence amanhã`).
- Comandos: `TZ=UTC node --test tests/*.test.mjs`; `node tests/e2e/<nome>.e2e.js`. Commits na branch `claude/board-ai-chat-procedures-7qnzd2`; main só com o "pode subir" do usuário.

## Review Focus

1. Semanal de segunda e sexta: nada de terça a quinta; prazo no próprio dia (teste no motor e na tela).
2. Rotina concluída na quarta (semanal de sexta) não aparece na quinta nem na sexta; conclusão grava o `period` da sexta, e "Desfazer" no dia da conclusão a reabre.
3. Diária marcada só de segunda a sexta: domingo não aparece e não vira "Ficou pendente".
4. Mensal de dia 31 e de fim de mês em fevereiro e em mês com fim de semana no último dia (janela e vencimento corretos).
5. Rotina antiga sem `schedule` (formato muito antigo) continua abrindo no cadastro e salvando sem erro.

---

## ENTREGA 1

### Task 1: Motor de datas — diária por dia da semana, janelas e regra "n-ésimo dia da semana"

**Files:**
- Modify: `rotinas-agenda.js` (`rawMatch`, `occursOn`; novas funções)
- Test: `tests/rotinas-agenda.test.mjs`

**Interfaces:**
- Produces:
  - `dailyDays(s) -> { weekdays: number[], skipHolidays: boolean }` — `s.weekdays` array: usa-o com `skipHolidays = s.skipHolidays !== false`; senão `s.weekdaysOnly === false` → `{ weekdays:[0..6], skipHolidays:false }`; senão `{ weekdays:[1,2,3,4,5], skipHolidays:true }`.
  - `occursOn(s, d: Date) -> { date: Date, movedFrom: Date | null, openFrom: Date } | null` — `date` é o dia do vencimento; `openFrom` é o primeiro dia da janela (igual a `date`/`movedFrom` se não há janela). Mensal sempre com janela; semanal com janela só se `weekdays.length === 1`.
  - `occurrences(s, from, to)` continua devolvendo os **vencimentos** (sem janela).
  - Regra mensal nova em `monthDays`: `'w<n>-<dia>'` com n em `1..4` ou `L`, dia `0..6` (`'w2-1'` = 2ª segunda; `'wL-5'` = última sexta).

- [ ] **Step 1: Write the failing tests** (nomes e valores exatos; usar `parseIso`/`iso`):
  - `diária: dias da semana e feriado`: `{ mode:'diaria', weekdays:[1,3], skipHolidays:true }` ocorre em 2026-12-07 (seg) e 2026-12-09 (qua), não em 2026-12-08; `{ mode:'diaria' }` (antigo) ocorre de segunda a sexta e não em 2026-12-06 (dom); `{ mode:'diaria', weekdaysOnly:false }` ocorre em 2026-12-06; `{ mode:'diaria', weekdays:[5], skipHolidays:true }` não ocorre em 2026-12-25 (feriado) mas com `skipHolidays:false` ocorre.
  - `mensal fim do mês: janela do dia 1º ao último dia útil`: `{ mode:'mensal', monthDays:['uu'], shift:'manter' }` → `occursOn(2026-12-01)` e `occursOn(2026-12-31)` têm `date` 2026-12-31 e `openFrom` 2026-12-01; `occursOn(2027-01-01).date` = 2027-01-29.
  - `mensal dias 5 e 20: uma janela por vencimento`: `shift:'manter'`, dez/2026: `occursOn(12-03).date` 12-05 com `openFrom` 12-01; `occursOn(12-06).date` 12-20 com `openFrom` 12-06; `occursOn(12-25)` é `null`.
  - `semanal de um dia abre a semana; de vários dias não`: `{ mode:'semanal', weekdays:[5] }`: `occursOn(2026-12-07).date` 12-11 (openFrom 12-07), `occursOn(2026-12-12)` `null`; `{ mode:'semanal', weekdays:[1,5] }`: `occursOn(2026-12-08)` `null`, `occursOn(2026-12-07).date` 12-07, `occursOn(2026-12-11).date` 12-11.
  - `mensal n-ésimo dia da semana`: `'w2-1'` em dez/2026 → vencimento 2026-12-14; `'wL-5'` em nov/2026 → 2026-11-27.
  - `mensal dia 31 em fevereiro`: `monthDays:[31], shift:'manter'` → vencimento 2027-02-28.
- [ ] **Step 2: Run** `TZ=UTC node --test tests/rotinas-agenda.test.mjs` — Expected: FAIL.
- [ ] **Step 3: Implement** em `rotinas-agenda.js`: `dailyDays`; `rawMatch` da diária usa `dailyDays`; `rawMatch` mensal aceita `'w<n>-<dia>'`; `occursOn` substitui a função de janela atual (`monthWindow`) por uma janela geral (mensal sempre; semanal com um dia), calculando `openFrom` como descrito em Global Constraints. Exportar `dailyDays`. Remover a leitura de `monthWindow`.
- [ ] **Step 4: Run** `TZ=UTC node --test tests/*.test.mjs` — Expected: PASS; ajustar os testes antigos do motor que esperavam o comportamento de ocorrência só no dia (mensal/semanal de um dia) e o teste "mensal aberta o mês todo" (agora é o padrão).
- [ ] **Step 5: Commit** `git add -A && git commit -m "feat(rotinas): motor com diária por dia da semana e janelas de período"`

### Task 2: Interpretação de rotinas antigas e dias restantes (SLA)

**Files:**
- Modify: `rotinas-sla.js` (`legacySchedule`, `occurrenceState`; nova `daysUntil`)
- Test: `tests/rotinas-sla.test.mjs`

**Interfaces:**
- Consumes: `dailyDays`, `occursOn` (Task 1).
- Produces:
  - `legacySchedule(r)` para `frequency:'diaria'` devolve `{ mode:'diaria', weekdays:[1,2,3,4,5], skipHolidays:true }`.
  - `daysUntil(period: string, now: Date) -> number` — dias de calendário de hoje até `period` (0 = hoje; negativo = passado).
  - `occurrenceState(...)` ganha `daysLeft: number` (= `max(0, daysUntil(period, now))`); `state` continua `'ok'` antes do dia do vencimento.

- [ ] **Step 1: Write the failing tests:** `normalizeRoutine` de `frequency:'diaria'` sem `schedule` tem `schedule.weekdays` `[1,2,3,4,5]`; `daysUntil('2026-12-11', new Date(2026,11,8,10,0))` = 3, `daysUntil('2026-12-08', …)` = 0; para uma semanal `{mode:'semanal',weekdays:[5]}` a ocorrência de terça 08/12 tem `daysLeft` 3 e `state` `'ok'` (mesmo com `remindBeforeMin` 60) e na sexta às 17:30 `state` `'warn'`; diária só de segunda a sexta: `todayOccurrence` num domingo é `null` e `hangingOccurrences` não lista domingos.
- [ ] **Step 2: Run** `TZ=UTC node --test tests/rotinas-sla.test.mjs` — Expected: FAIL.
- [ ] **Step 3: Implement** os itens de Interfaces em `rotinas-sla.js`; ajustar os testes antigos que fixavam o formato `{ mode:'diaria' }`.
- [ ] **Step 4: Run** `TZ=UTC node --test tests/*.test.mjs` — Expected: PASS.
- [ ] **Step 5: Commit** `git add -A && git commit -m "feat(rotinas): diárias antigas de segunda a sexta e dias restantes"`

### Task 3: Lista do dia e prazo em dias na tela

**Files:**
- Modify: `index.html` (`rtSlaInfo`, `isRoutineOnDay`, lista em `renderRoutinesAgenda`, `routineSlaPeriod`, `routineCardHTML` rótulo da frequência)
- Test: `tests/e2e/rotinas-aba.e2e.js`, `tests/e2e/rotinas-popup.e2e.js` (ajustes), novo `tests/e2e/rotinas-periodo.e2e.js`

**Interfaces:**
- Consumes: `occursOn`, `daysUntil`, `occurrenceState().daysLeft`.
- Produces: `rtVisibleOnDay(r, date: Date) -> boolean` — `occursOn` verdadeiro **e** não (concluída em dia anterior a `date`); o dia da conclusão vem de `completion.at` (ISO) em data local; sem `at`, visível.

- [ ] **Step 1: Write the failing e2e** (`rotinas-periodo.e2e.js`, relógio fixo seg 07/12/2026 14:20, base.js): semanal `weekdays:[5]` aparece na segunda com o texto `vence em 4 dias` e na quarta (navegando o dia) `vence em 2 dias`; semanal `weekdays:[1,5]` não aparece na terça; mensal `['uu']` mostra `vence em 24 dias`; concluir a de sexta na segunda grava `period` `2026-12-11` e some na terça; "Desfazer" no mesmo dia reabre; diária `weekdays:[1,2,3,4,5]` não aparece no domingo 06/12.
- [ ] **Step 2: Run** `node tests/e2e/rotinas-periodo.e2e.js` — Expected: FAIL.
- [ ] **Step 3: Implement.** `rtSlaInfo`: ramo `period > hoje` mostra chip `vence em N dias` (ou `vence amanhã` com N=1) e `<small>` `dd/mm até HH:MM`. `renderRoutinesAgenda` usa `rtVisibleOnDay` para montar a lista e a contagem "X de Y"; a faixa da semana continua usando `isRoutineOnDay`. `routineSlaPeriod(r)` sem data usa primeiro a ocorrência aberta hoje (`occursOn`) e só depois a última vencida. Rótulo no cartão: `Semanal · vence sex`, `Mensal`, `Dias da semana · seg/sex`.
- [ ] **Step 4: Run** `node tests/e2e/rotinas-periodo.e2e.js && node tests/e2e/rotinas-aba.e2e.js && node tests/e2e/rotinas-popup.e2e.js && node tests/e2e/abas.e2e.js` — Expected: PASS (regerar a referência da aba Rotinas com `--ref` só se a diferença for a esperada).
- [ ] **Step 5: Commit** `git add -A && git commit -m "feat(rotinas): lista do dia com rotinas abertas e prazo em dias"`

### Task 4: Cadastro — passo "Quando" simplificado

**Files:**
- Modify: `index.html` (HTML do passo `data-rwstep="2"`, `blankRoutineSchedule`, `renderRoutineCalendar`, `readRoutineSlaForm`, `rwSentenceParts`, cliques em `wireRoutineScheduleForm`)
- Test: `tests/e2e/rotinas.e2e.js`, `tests/e2e/responsaveis.e2e.js`, `tests/e2e/cadastro.e2e.js` (ajustes)

**Interfaces:**
- Consumes: `dailyDays`, regra `'w<n>-<dia>'` (Task 1).
- Produces (ids para os testes): `#routine-freq button[data-f]` com rótulos **Dias da semana** (`diaria`), **Semanal**, **Mensal**; `#routine-freq-more` abre `Anual` e `Datas`. Dias da semana: chips `#routine-dwd [data-wd]` e `#routine-skip-holidays` (switch, ligado). Semanal: chips `#routine-wd [data-wd]`. Mensal: cartões `#routine-mrule [data-rule]` com `uu` (Fim do mês), `dia` (Dia fixo, com `#routine-mday` número 1–31), `1u` (1º dia útil), `nth` (com `#routine-nth` `1..4|L` e `#routine-nthwd` `0..6`); `#routine-more-days` em "Mais opções" para somar outro dia. "Mais opções" recolhido contém `#routine-shift`. O calendário só é clicável em `anual` e `datas`. A frase `#rw-sentence` descreve a regra e, quando aberta, diz "Aparece desde …" e "mostra quantos dias faltam". Schedule gravado: diária `{ mode:'diaria', weekdays, skipHolidays }` (sem `weekdaysOnly`); mensal sem `monthWindow`.

- [ ] **Step 1: Write/adjust the e2e:** em `cadastro.e2e.js`, o passo mensal escolhe o cartão `uu` e a frase contém `Fim do mês`/`último dia útil` e `mostra quantos dias faltam`; em `rotinas.e2e.js`, salvar uma diária de segunda a sexta grava `schedule.weekdays` `[1,2,3,4,5]` e `skipHolidays` `true`, sem `weekdaysOnly`; uma mensal com `dia` 15 grava `monthDays` `[15]`; uma `nth` 2ª segunda grava `['w2-1']`; abrir uma rotina antiga (`r3`) mostra a frequência certa; atualizar `responsaveis.e2e.js` (remove o teste da chave "Aberta o mês todo").
- [ ] **Step 2: Run** `node tests/e2e/rotinas.e2e.js && node tests/e2e/cadastro.e2e.js` — Expected: FAIL.
- [ ] **Step 3: Implement** a interface acima; remover o botão `#routine-window`, a grade `#routine-md` de 31 dias e o `monthWindow` de `readRoutineSlaForm`; `blankRoutineSchedule` lê `dailyDays` para rotinas antigas (diária sem `weekdays` abre como segunda a sexta).
- [ ] **Step 4: Run** `node tests/e2e/rotinas.e2e.js && node tests/e2e/cadastro.e2e.js && node tests/e2e/responsaveis.e2e.js && node tests/e2e/rotinas-evidencia.e2e.js` — Expected: PASS.
- [ ] **Step 5: Commit** `git add -A && git commit -m "feat(rotinas): cadastro simplificado (dias da semana, semanal, mensal)"`

### Task 5: Robô e resumo com rotinas abertas

**Files:**
- Modify: `cloudflare-worker-rotinas/worker.js` (bloco do resumo: `data.routines`; `summaryCard` linha de rotinas), `docs/rotinas-teams-e-worker.md`
- Regenerate: `cloudflare-worker-rotinas/dist/worker.js`
- Test: `tests/worker-rotinas.test.mjs`

**Interfaces:**
- Consumes: `todayOccurrence(r, now) -> { period, ... }`.
- Produces: item de `data.routines` ganha `due: string` (`period`); no cartão, a coluna da esquerda mostra `dueTime` se `due` é hoje e `dd/mm` se for futuro.

- [ ] **Step 1: Write the failing tests** (padrão `fakeIo`/`wall`): semanal `weekdays:[5]` — na quarta 09/12 às 17:05 não sai lembrete; na sexta 11/12 às 17:05 sai (1 h antes); o resumo das 08:00 de terça lista a rotina com `dd/mm` do vencimento; diária de segunda a sexta não gera resumo, lembrete nem atraso no domingo.
- [ ] **Step 2: Run** `TZ=UTC node --test tests/worker-rotinas.test.mjs` — Expected: FAIL.
- [ ] **Step 3: Implement** os itens de Interfaces; atualizar o texto da doc (rotinas abertas, rótulos novos). Regenerar o `dist`.
- [ ] **Step 4: Run** `node cloudflare-worker-rotinas/build.mjs && TZ=UTC node --test tests/*.test.mjs` — Expected: PASS (inclui paridade do `dist`).
- [ ] **Step 5: Commit e publicar na branch:** `git add -A && git commit -m "feat(rotinas): resumo e robô com rotinas abertas" && git push origin HEAD:claude/board-ai-chat-procedures-7qnzd2`. Fim da Entrega 1: conferir as telas, mostrar ao usuário e só subir na main com o "pode subir".

---

## ENTREGA 2

### Task 6: Visões Semana e Mês

**Files:**
- Modify: `rotinas-sla.js` (nova `periodGroups`), `index.html` (botão `data-routines-view="periodo"`, contêiner `#routines-periodo-view`, `renderRoutinesPeriodo`, ligação em `renderRoutines`)
- Test: `tests/rotinas-sla.test.mjs`, `tests/e2e/rotinas-periodo.e2e.js`, `tests/e2e/abas.e2e.js`

**Interfaces:**
- Consumes: `occurrences`, `occursOn`, `hangingOccurrences`, `occurrenceState`.
- Produces: `periodGroups(routines: object[], now: Date, kind: 'semana' | 'mes') -> { from: string, to: string, progress: { done: number, total: number }, groups: { atrasadas: Item[], hoje: Item[], periodo: Item[], adiante: Item[] } }` onde `Item = { routine, period: string, dueAt: Date, state: string }`. Intervalo: segunda a domingo da semana atual, ou o mês de calendário. `atrasadas` = pendências vencidas (todas as datas); `hoje` = vencimento hoje e não concluída; `periodo` = vencimento depois de hoje até `to`, não concluída; `adiante` = aberta hoje com vencimento depois de `to`. `progress.total` = ocorrências com vencimento no intervalo; `done` = as concluídas.

- [ ] **Step 1: Apresentar o mockup.** Montar um HTML estático da visão (grupos, contagem, barra, cartões) em escuro e claro, enviar ao usuário e **esperar o OK** antes de seguir.
- [ ] **Step 2: Write the failing tests:** `periodGroups` na segunda 07/12 com: semanal `weekdays:[5]` não concluída (vai em `periodo`), mensal `['uu']` (vai em `adiante` na visão `semana` e em `periodo` na visão `mes`), uma diária vencida ontem não concluída (`atrasadas`), uma com vencimento hoje (`hoje`); `progress` conta concluídas e totais do intervalo. E2E: o seletor aparece em Rotinas, alterna Semana/Mês, mostra os quatro grupos com contagem e abrir o cartão leva à rotina.
- [ ] **Step 3: Run** `TZ=UTC node --test tests/rotinas-sla.test.mjs && node tests/e2e/rotinas-periodo.e2e.js` — Expected: FAIL.
- [ ] **Step 4: Implement** `periodGroups` e a tela: cada linha reutiliza `routineCardHTML(r, dataDoVencimento)`; grupos vazios não aparecem; cabeçalho com `done de total concluídas` e barra.
- [ ] **Step 5: Run** `TZ=UTC node --test tests/*.test.mjs && node tests/e2e/rotinas-periodo.e2e.js && node tests/e2e/abas.e2e.js` (regerar a referência da aba Rotinas só pela diferença esperada) — Expected: PASS.
- [ ] **Step 6: Commit** `git add -A && git commit -m "feat(rotinas): visões Semana e Mês" && git push origin HEAD:claude/board-ai-chat-procedures-7qnzd2`. Mostrar ao usuário; main só com o "pode subir".

---

## Self-review

- **Cobertura do desenho:** diária configurável e padrão antigo (T1, T2, T4); semanal um dia/vários e mensal sempre aberto (T1); prazo em dias e hora só no dia (T2, T3); lista do dia com conclusão que some (T3); cadastro simples e frase (T4); robô e resumo (T5); visões Semana/Mês e progresso (T6). Não-objetivos respeitados: nada de migração, nenhum aviso novo.
- **Tipos:** `occursOn` devolve `{ date, movedFrom, openFrom } | null` em T1 e é consumido por T2, T3, T6; `dailyDays` (T1) é usado em T2 e T4; `daysUntil` e `daysLeft` (T2) são usados em T3.
- **Proporção:** corpos de função não foram copiados; os testes trazem os valores exatos que decidem o comportamento.
