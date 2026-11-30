# Resumo das 08:00 e relatório de atrasos do Head — Plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Tirar o aviso de atraso do admin, mandar o resumo de setor às 08:00 também aos admins e criar o relatório diário de atrasos do dia anterior para o Head (e-mail no segredo HEAD_TEAMS_EMAIL).

**Architecture:** A lógica é pura e fica nos módulos compartilhados (`rotinas-sla.js`, `demandas-avisos.js`), usados pelo board e pelo robô. O robô (`cloudflare-worker-rotinas/worker.js`) só decide quem recebe e monta os cartões. O `dist/worker.js` é gerado por `build.mjs`.

**Tech Stack:** JavaScript (módulos ES), testes com `node --test`, testes de tela com Playwright (`tests/e2e/*.e2e.js`), cartões Adaptive Card 1.4 para o Teams.

**Spec:** `docs/superpowers/specs/2026-11-25-resumo-head-design.md`

## Global Constraints

- Relógio do robô: `wallNow` = hora de Brasília; módulos leem datas com getters locais.
- Cada mensagem sai uma vez, por chave gravada no documento de avisos (`deliverKey`). Orçamento: 40 chamadas (Worker) / 400 (Action).
- Endereço do Head: `(segredo HEAD_TEAMS_EMAIL)` (`'<head>@' + TEAMS_DOMAIN`), fixo no código.
- Resumo sai de segunda a sexta, a partir das **08:00** até **12:00**.
- Início dos avisos: `SLA_START = '2026-11-25'` (rotinas), `DEMANDAS_START = '2026-11-24'` (demandas); `LEMBRETE_START` não muda.
- Texto de sucesso: título **"Operação sem atrasos"**; "Ontem a equipe fechou tudo no prazo: nenhuma rotina ou demanda ficou para trás. Bom trabalho, time!"; na segunda: "De sexta a domingo a equipe fechou tudo no prazo: nenhuma rotina ou demanda ficou para trás."
- Cartões legíveis no Teams claro e escuro (cores semânticas, sem fundo branco fixo), como `summaryCard`.
- Sempre regenerar `cloudflare-worker-rotinas/dist/worker.js` (`node cloudflare-worker-rotinas/build.mjs`); há teste de paridade.
- Comandos: testes `TZ=UTC node --test tests/*.test.mjs`; tela `node tests/e2e/<nome>.e2e.js`. Nada vai para a main sem o "pode subir" do usuário; commits na branch `claude/board-ai-chat-procedures-7qnzd2`.

## Review Focus

1. Segunda-feira cobre sexta, sábado e domingo; terça a sexta cobre só ontem (teste em `lateReport`).
2. Item concluído (mesmo tarde) antes das 08:00 não aparece no relatório.
3. Rotina pausada, demanda em backlog e prazo anterior ao início (`SLA_START`/`DEMANDAS_START`) não aparecem.
4. O relatório e o resumo de setor não repetem na mesma manhã, mesmo com o robô rodando a cada 5 minutos (chaves `cabeca|<dia>` e `resumo:...`).
5. Rotina antiga com `escalation.admin` / `notifyTo.admin` gravados continua abrindo e salvando sem erro e não gera aviso de admin.

---

### Task 1: Remover o aviso de atraso do admin (núcleo e robô)

**Files:**
- Modify: `rotinas-sla.js` (constantes `LEVELS`, `ROLE`, `DEFAULT_ESCALATION`; `recipients`, `alertKey`, `alertsForUser` — só comentários/tipos)
- Modify: `demandas-avisos.js` (`DEMANDAS_ESCALONAMENTO`, comentários do cabeçalho)
- Modify: `cloudflare-worker-rotinas/worker.js` (`LEVELS`, `LEVEL_NAME`, linhas de "Você recebe porque…" e trilha de escalonamento)
- Test: `tests/rotinas-sla.test.mjs`, `tests/demandas-avisos.test.mjs`, `tests/worker-rotinas.test.mjs`

**Interfaces:**
- Produces: `escalationLevelsReached(r, period, now) -> ('sup'|'gestor')[]` (nunca `'admin'`); `DEMANDAS_ESCALONAMENTO = { sup: 0, gestor: 90 }`; `normalizeRoutine(r).escalation` tem só `sup` e `gestor` (campo `admin` dos dados antigos é ignorado, não quebra).

- [ ] **Step 1: Write the failing tests.** Em `rotinas-sla.test.mjs`: `escalationLevelsReached` de uma rotina com `escalation: { sup: 0, gestor: 90, admin: 180 }` três horas depois do prazo devolve `['sup', 'gestor']`; `normalizeRoutine(r).escalation` não tem a chave `admin`. Em `demandas-avisos.test.mjs`: `demandKindsNow` quatro horas depois do prazo devolve `['sup', 'gestor']` (sem `'admin'`); `Object.keys(DEMANDAS_ESCALONAMENTO)` é `['sup','gestor']`. Em `worker-rotinas.test.mjs`: depois das 3 h de atraso (rotina e demanda) nenhuma mensagem vai para `ana@muffatocombr.onmicrosoft.com` (role admin); `sup` e `gestor` continuam recebendo.
- [ ] **Step 2: Run** `TZ=UTC node --test tests/*.test.mjs` — Expected: os testes novos FALHAM; ajustar também os testes antigos que esperavam admin (procure `admin` e `180`).
- [ ] **Step 3: Implement.** Em `rotinas-sla.js`: `LEVELS = ['sup','gestor']`, `ROLE = { sup:'supervisor', gestor:'gestor' }`, `DEFAULT_ESCALATION = { sup:0, gestor:90 }`; `recipients('admin', ...)` passa a devolver `[]` (já ocorre, pois `ROLE.admin` some). Em `demandas-avisos.js`: remover `admin` de `DEMANDAS_ESCALONAMENTO` e dos comentários. Em `worker.js`: `LEVELS = ['sup','gestor']`, remover `admin` de `LEVEL_NAME`, e o trecho `kind === 'admin' ? '' : ...` vira só "do setor". Em `eligibleFor`/`defaultRecipients` nada muda (o lembrete de admin continua).
- [ ] **Step 4: Run** `node cloudflare-worker-rotinas/build.mjs && TZ=UTC node --test tests/*.test.mjs` — Expected: tudo PASS.
- [ ] **Step 5: Commit** `git add -A && git commit -m "feat(avisos): admin deixa de receber o aviso de atraso"`

### Task 2: Remover o admin da tela de rotina e do pop-up

**Files:**
- Modify: `index.html` (linha 3 da tela de avisos da rotina `#routine-esc`: remover `.r` com `routine-esc-admin` e `data-pick="admin"`; `RT_LEVEL_ORDER` ~linha 5099; lista `levels` em `rtEscHTML` ~8070; `fillRoutineSlaForm` ~9351; `readRoutineSlaForm` ~9390)
- Test: `tests/e2e/rotinas.e2e.js`, `tests/e2e/rotinas-popup.e2e.js`

**Interfaces:**
- Consumes: Task 1 (`escalation` só com `sup` e `gestor`).
- Produces: formulário grava `escalation: { sup, gestor }` e `notifyTo` sem a chave `admin`.

- [ ] **Step 1: Write the failing test.** Em `rotinas.e2e.js`: o passo "mensal dias 1 e 20…" espera `r.escalation` igual a `{ sup: 0, gestor: 90 }`; o passo "escalonamento mostra quem recebe" espera 2 itens em `#routine-esc .who small` (`['todos do perfil no setor','todos do perfil no setor']`) e nenhum `#routine-esc-admin`.
- [ ] **Step 2: Run** `node tests/e2e/rotinas.e2e.js` — Expected: FAIL nesses passos.
- [ ] **Step 3: Implement** as remoções listadas em Files; ao salvar, `escalation` leva só `sup` e `gestor`. Ao carregar uma rotina antiga, `escalation.admin` é ignorado. `RT_LEVEL_ORDER = ["sup","gestor"]` e `levels` em `rtEscHTML` sem `admin`; ajustar o CSS `.rt-esc-edit .r:nth-child(3)` se sobrar regra órfã.
- [ ] **Step 4: Run** `node tests/e2e/rotinas.e2e.js && node tests/e2e/rotinas-popup.e2e.js && node tests/e2e/rotinas-evidencia.e2e.js` — Expected: PASS.
- [ ] **Step 5: Commit** `git add -A && git commit -m "feat(rotinas): tela sem a linha de admin no escalonamento"`

### Task 3: Relatório de atrasos do dia anterior e horário das 08:00 (lógica pura)

**Files:**
- Modify: `demandas-avisos.js` (constantes `RESUMO_HORA = 8`; novas funções `lateWindow`, `lateReport`)
- Test: `tests/demandas-avisos.test.mjs`

**Interfaces:**
- Consumes: `hangingOccurrences(r, now)` e `normalizeRoutine` de `./rotinas-sla.js`; `openDemands` (interno ao arquivo).
- Produces:
  - `lateWindow(now: Date) -> { from: string, to: string, label: 'ontem' | 'de sexta a domingo' }` — datas `YYYY-MM-DD`; segunda = sexta..domingo; outros dias = ontem..ontem.
  - `lateReport(board, now: Date) -> { from, to, label, total: number, sectors: { key: string, items: { kind: 'rotina'|'demanda', id: string, title: string, assigneeName: string, due: string, dueTime: string }[] }[] }` — só setores com itens; ordem dos setores = `board.sectors`, itens por data e hora; `total` = soma dos itens.

- [ ] **Step 1: Write the failing tests** (`lateWindow`: terça 2026-12-08 → `{from:'2026-12-07',to:'2026-12-07',label:'ontem'}`; segunda 2026-12-07 → `{from:'2026-12-04',to:'2026-12-06',label:'de sexta a domingo'}`; `summaryDue` verdadeiro às 08:00 de dia útil e falso às 07:59 e no sábado). `lateReport`, com um board de teste (duas rotinas diárias em setores diferentes, duas demandas): (a) rotina diária não concluída com prazo ontem aparece, com `kind:'rotina'` e o nome do responsável; (b) a mesma com `completions` de ontem não aparece; (c) rotina pausada, demanda em backlog, demanda concluída e demanda com prazo anterior a `DEMANDAS_START` não aparecem; (d) segunda-feira junta sexta e domingo de uma rotina diária (sem "só dias úteis"); (e) nada atrasado → `total === 0` e `sectors` vazio; (f) agrupamento e ordem dos setores seguem `board.sectors`.
- [ ] **Step 2: Run** `TZ=UTC node --test tests/demandas-avisos.test.mjs` — Expected: FAIL (funções inexistentes).
- [ ] **Step 3: Implement** `RESUMO_HORA = 8` (e o comentário "a partir das 08:00"), `lateWindow` e `lateReport` em `demandas-avisos.js`. Rotinas: para cada rotina do board, `hangingOccurrences(normalizeRoutine(r), now)` filtrado por `period` entre `from` e `to` (essa função já aplica início, pausa e conclusão). Demandas: `openDemands(board)` com `due` entre `from` e `to` e `due >= DEMANDAS_START`. Importar de `./rotinas-sla.js` não cria ciclo.
- [ ] **Step 4: Run** `TZ=UTC node --test tests/*.test.mjs` — Expected: PASS (ajustar testes antigos do resumo que fixavam 09:00).
- [ ] **Step 5: Commit** `git add -A && git commit -m "feat(avisos): lateReport do dia anterior e resumo a partir das 08:00"`

### Task 4: Entrega no robô: resumo aos admins, relatório do Head, textos e documentação

**Files:**
- Modify: `cloudflare-worker-rotinas/worker.js` (constante `HEAD_TEAMS_EMAIL`; novo `lateReportCard`; bloco do resumo em `runCycle` ~linhas 534-560; texto do rodapé do `summaryCard` ~linha 369; `exampleSummaryCard`/exemplos se citarem 09:00)
- Modify: `docs/rotinas-teams-e-worker.md` (08:00, admins, relatório do Head, fim do aviso de admin)
- Regenerate: `cloudflare-worker-rotinas/dist/worker.js`
- Test: `tests/worker-rotinas.test.mjs`

**Interfaces:**
- Consumes: Task 3 (`lateReport`, `lateWindow`, `summaryDue`); `deliverKey(key, list, build)` e `teamsEmailFor`.
- Produces: `export const HEAD_TEAMS_EMAIL = '<head>@' + TEAMS_DOMAIN`; `export function lateReportCard(report, sectorLabels: Record<string,string>, boardUrl: string, now: Date) -> AdaptiveCard` (com itens: cabeçalho "Atrasos de ontem" ou "Atrasos de sexta a domingo", contador, seções por setor com linhas `row(prazo, 'Attention', título, responsável)`; sem itens: cartão `Good` "Operação sem atrasos" com o texto de sucesso da seção Global Constraints).

- [ ] **Step 1: Write the failing tests** (no padrão `fakeIo`/`wall(dia, hora, min)` já usado; `{ skip: notUtc }`): (a) às 08:00 de terça com uma rotina diária atrasada de ontem, `io.posts` contém uma mensagem para `(segredo HEAD_TEAMS_EMAIL)` com o título e o setor; (b) sem atraso, a mensagem do Head contém "Operação sem atrasos" e "Ontem a equipe fechou tudo no prazo"; na segunda contém "De sexta a domingo"; (c) uma segunda rodada às 08:05 não repete (mesmo total de posts); (d) às 07:55 nada do Head nem de resumo sai; (e) o resumo de setor às 08:00 chega também a `ana@…` e a `natanael` (role admin) além dos colaboradores do setor, e o texto do rodapé diz "08:00"; (f) setor sem nada continua sem resumo.
- [ ] **Step 2: Run** `TZ=UTC node --test tests/worker-rotinas.test.mjs` — Expected: FAIL.
- [ ] **Step 3: Implement.** No bloco do resumo: lista de pessoas = colaboradores do setor (como hoje) **mais** todos os `role === 'admin'` ativos com e-mail; trocar o texto do rodapé para "O resumo sai às 08:00, de segunda a sexta." Depois do laço dos setores, ainda dentro de `if (summaryDue(nowWall))`: `report = lateReport(board, nowWall)` e `deliverKey('cabeca|' + isoDay(nowWall), [{ email: HEAD_TEAMS_EMAIL, name: 'Head' }], () => lateReportCard(report, labels, boardUrl, nowWall))`. Rótulos dos setores vêm de `board.sectors` (`label || key`). Rodar `node cloudflare-worker-rotinas/build.mjs`. Atualizar `docs/rotinas-teams-e-worker.md`.
- [ ] **Step 4: Run** `node cloudflare-worker-rotinas/build.mjs && TZ=UTC node --test tests/*.test.mjs` — Expected: PASS, incluindo paridade do `dist`.
- [ ] **Step 5: Commit e conferência final.** `git add -A && git commit -m "feat(avisos): resumo das 08:00 aos admins e relatório de atrasos do Head"`; rodar `node tests/e2e/rotinas.e2e.js`, `rotinas-popup`, `abas` e conferir que passam. Publicar na branch de desenvolvimento (`git push origin HEAD:claude/board-ai-chat-procedures-7qnzd2`); subir na main só com o "pode subir".

---

## Self-review

- **Cobertura do desenho:** 08:00 (T3, T4); resumo a admins (T4); fim do aviso de admin em rotinas, demandas e pop-up (T1, T2); relatório do Head com janela de segunda, sucesso, chave por dia (T3, T4); endereço fixo no código (T4); docs e dist (T4).
- **Tipos:** `lateWindow`/`lateReport` (T3) são os mesmos usados em T4; `HEAD_TEAMS_EMAIL` e `lateReportCard` só existem em T4.
- **Proporção:** plano menor que o desenho somado ao código a ser escrito; corpos de função não estão copiados.
