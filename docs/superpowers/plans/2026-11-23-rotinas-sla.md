# Rotinas com prazo (SLA), calendário, escalonamento e evidência: plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Toda rotina passa a ter calendário e horário-limite. A ocorrência não feita fica pendente em destaque. O atraso sobe para supervisor, gestor e admin (pop-up no board e mensagem direta no Teams). Concluir aceita evidência. Validações ganha "Rotinas realizadas". Demanda nova exige prazo.

**Architecture:** As regras de data e prazo ficam em dois módulos ES puros na raiz do site: `rotinas-agenda.js` (quando acontece) e `rotinas-sla.js` (estado, pendências, escalonamento). O board (`index.html`, script module) e um Worker novo da Cloudflare (`cloudflare-worker-rotinas/`, cron a cada 15 min) importam os mesmos dois arquivos. O Worker lê o Firestore pela API REST com um usuário-robô, manda os cartões para um Workflow do Teams e grava o registro de "já avisado". O pop-up do board é calculado no navegador a partir do mesmo registro.

**Tech Stack:** HTML/JS sem build (GitHub Pages), Firebase 10.14.1 (Firestore + Auth, plano Spark), Cloudflare Workers (cron trigger), Teams Workflows (webhook → "Postar cartão em chat como Bot de fluxo"), testes com `node --test` e Playwright com Firestore falso.

**Spec:** `docs/superpowers/specs/2026-11-23-rotinas-sla-design.md`. Mockup aprovado (v4): https://claude.ai/artifact/BL5iC1tHDidsK4gK6895cS. O protótipo das regras de calendário está no mockup (`Agenda`), validado com 10 asserts.

## Global Constraints

- Não alterar o comportamento de nenhuma outra aba ou função (Board, Backlog, Arquivo, Acessos, Planilhas, Painel, Agora Eu Sei, login), exceto o campo Prazo da demanda nova (Task 9).
- O Firebase continua no plano Spark: sem Storage e sem Functions. Imagem só dentro de documento do Firestore, cada documento com menos de 1 MB.
- Nada vai para `main` sem o Natanael validar no branch `claude/board-ai-chat-procedures-7qnzd2`.
- Fuso: America/Sao_Paulo, UTC−3 fixo (sem horário de verão). O Worker calcula a "hora de parede" com `new Date(Date.now() - 3*3600e3)` e lê com getters UTC por meio de um adaptador. Ver Task 3.
- Valores padrão: prazo `"18:00"` para rotina antiga; aviso antes = 60 min (opções 30, 60, 120, 0 = não avisar); escalonamento sup = 0, gestor = 90, admin = 180 min depois do prazo; "se cair em fim de semana/feriado" = `"depois"`.
- Evidência: maior lado com no máximo 1600 px, WebP qualidade 0,8; miniatura com 160 px de largura, WebP 0,6. A imagem completa é apagada depois de 90 dias e a miniatura fica.
- Textos de interface em português, frases curtas, sem emoji, iguais aos do mockup.
- Cada task que mexe no `index.html` roda antes e depois `node tests/e2e/abas.e2e.js` (Task 4 cria). As fotos das outras abas não podem mudar.

## Review Focus

1. **Rotina criada hoje depois do horário-limite.** Não deve aparecer como atrasada nem escalar no dia da criação. Teste em Task 2 (`criada depois do prazo não conta no dia`).
2. **Dia 31, 30 ou 29 em mês curto, e o mesmo dia escolhido duas vezes depois de mover** (ex.: 20 cai num domingo e vira 21, e 21 também está marcado). O resultado deve ser uma ocorrência só, no último dia válido. Teste em Task 1.
3. **Worker rodando duas vezes no mesmo nível.** O cron pode atrasar ou repetir, e a pessoa não pode receber o mesmo aviso duas vezes. Teste em Task 3 (`não reenvia aviso já registrado`).
4. **Rotina pausada que volta.** As ocorrências do período pausado não viram pendência ao retomar. Teste em Task 2.
5. **Documento principal crescendo.** As conclusões ficam no array da rotina, então conclusões com mais de 180 dias são podadas ao salvar e a evidência fica fora do documento. Teste em Task 6 (`poda conclusões antigas`).

---

### Task 1: Módulo de calendário `rotinas-agenda.js`

**Files:**
- Create: `rotinas-agenda.js`
- Test: `tests/rotinas-agenda.test.mjs`

**Interfaces:**
- Produces (ES module):
  - `iso(d: Date) -> "YYYY-MM-DD"`, `parseIso(s) -> Date` (meia-noite local), `addDays(d, n) -> Date`
  - `isHoliday(d) -> bool`: nacionais fixos 01-01, 04-21, 05-01, 09-07, 10-12, 11-02, 11-15, 11-20, 12-25, mais Páscoa −48, −47, −2, +60.
  - `isBusinessDay(d) -> bool`
  - `occurrences(schedule, from: Date, to: Date) -> [{date: Date, movedFrom: Date|null}]`, ordenadas e sem datas repetidas.
  - `occursOn(schedule, d) -> {date, movedFrom}|null`
  - `Schedule = {mode:'diaria'|'semanal'|'mensal'|'anual'|'datas', weekdaysOnly?:bool, weekdays?:number[], monthDays?:(number|'1u'|'uu'|'ul')[], yearDates?:"MM-DD"[], dates?:"YYYY-MM-DD"[], shift?:'depois'|'antes'|'manter'}`

- [ ] **Step 1: Escrever o teste que falha.** Portar os asserts do protótipo (`scratchpad/rotinas/v3/t-agenda.js`) para `node:test` e acrescentar:
  - `mensal [1,20] depois, dez/2026 → ['2026-12-01','2026-12-21']`
  - `mensal [31] manter, fev/2027 → ['2027-02-28']`
  - `mensal ['1u'], jan/2027 → ['2027-01-04']`
  - `mensal [1] antes, out/2026 → ['2026-10-01','2026-10-30']`
  - `diaria weekdaysOnly, 24–28/12/2026 → ['2026-12-24','2026-12-28']`
  - `datas ['2026-12-25'] depois → ['2026-12-28']`
  - `anual ['01-01'] depois, jan/2027 → ['2027-01-04']`
  - `isHoliday(2027-03-26)`, `isHoliday(2026-02-17)`
  - `mensal [20,21] depois, dez/2026 → ['2026-12-21']` (Review Focus 2)
  - `semanal [1,3] → segundas e quartas`; `semanal []` → nenhuma ocorrência
- [ ] **Step 2: Rodar e ver falhar.** `node --test tests/` deve dar FAIL com "Cannot find module".
- [ ] **Step 3: Implementar.** Converter `scratchpad/rotinas/v3/agenda.js` para ES module com `export`. A lógica não muda: o que passa por `rawMatch` é movido por `place`, com uma janela de ±10 dias.
- [ ] **Step 4: Rodar.** `node --test tests/` deve dar PASS.
- [ ] **Step 5: Commit** com `feat(rotinas): calendário de ocorrências`.

### Task 2: Módulo de prazo `rotinas-sla.js`

**Files:**
- Create: `rotinas-sla.js`
- Test: `tests/rotinas-sla.test.mjs`

**Interfaces:**
- Consumes: Task 1 (`occurrences`, `iso`, `parseIso`, `addDays`).
- Produces:
  - `SLA_START: "YYYY-MM-DD"`: data em que a função vai ao ar, preenchida na Task 10. Antes dela, nada conta.
  - `normalizeRoutine(r) -> r'`. Completa sem gravar:
    - `schedule`, a partir dos campos antigos:
      - diaria → `{mode:'diaria'}`
      - semanal com dias → `{mode:'semanal', weekdays:scheduledDays}`
      - semanal sem dias → `{mode:'semanal', weekdays:[5]}`
      - mensal → `{mode:'mensal', monthDays:['uu']}`
      - anual → `{mode:'anual', yearDates:['12-31'], shift:'antes'}`
    - `dueTime:"18:00"`, `remindBeforeMin:60`, `escalation:{sup:0,gestor:90,admin:180}`, `requireEvidence:false`, `pausedFrom:null`, `pausedUntil:null`.
  - `dueAt(r, period) -> Date`: data da ocorrência + `dueTime`.
  - `isPaused(r, period) -> bool`: `pausedFrom <= period <= pausedUntil`. Com `pausedUntil` nulo e `pausedFrom` preenchido, a pausa é indefinida.
  - `occurrenceState(r, period, now) -> {period, dueAt, done, completion, state:'done'|'ok'|'warn'|'late'|'paused', leftMin, lateMin}`. `warn` quando `0 < leftMin <= remindBeforeMin`.
  - `hangingOccurrences(r, now) -> [{period, dueAt, lateMin}]`:
    - ocorrências anteriores a hoje e não concluídas;
    - na janela que começa no maior entre `SLA_START`, a data de `createdAt` e hoje − 60 dias;
    - sem as pausadas e sem a do dia da criação quando a rotina foi criada depois do prazo.
  - `todayOccurrence(r, now) -> state|null`
  - `escalationLevelsReached(r, period, now) -> ('sup'|'gestor'|'admin')[]`
  - `reminderDue(r, period, now) -> bool`
  - `recipients(level, sector, directory) -> [{uid,email,name}]`: considera `role === level` (sup = `'supervisor'`), o setor em `assignedAreas` (admin vale para qualquer setor) e exclui `disabled`.
  - `alertKey(routineId, period, kind)` com `kind` em `'lembrete'|'sup'|'gestor'|'admin'`, no formato `"rt_x|2026-12-01|gestor"`.

- [ ] **Step 1: Escrever o teste que falha** com relógio fixo (`now = new Date(2026,11,7,14,20)`):
  - `normalizeRoutine` dos 5 formatos antigos dá os `schedule` acima e `dueTime "18:00"`.
  - Mensal [1] com prazo 12:00, sem conclusão: `hangingOccurrences` dá `[{period:'2026-12-01', lateMin: 6*1440+140}]`.
  - Conclusão `{period:'2026-12-01'}` tira a pendência.
  - Pausada de 01/12 a 05/12: nenhuma pendência dessas datas (Review Focus 4).
  - `createdAt 2026-12-07T15:00` com prazo 12:00: `todayOccurrence.state` é `'ok'` e não `'late'`, e não há pendência (Review Focus 1).
  - Prazo 15:00 às 14:20: `state 'warn'`, `leftMin 40`. Prazo 12:00: `'late'`, `lateMin 140`, níveis `['sup','gestor']`.
  - Às 15:00 os níveis ficam `['sup','gestor','admin']`.
  - `reminderDue` às 14:00 com prazo 15:00 é true; com `remindBeforeMin 0` é false.
  - `recipients('gestor','ql',dir)` traz só gestores ativos com 'ql'; `recipients('admin','ql',dir)` traz todos os admins ativos.
  - Antes de `SLA_START` nada pendura.
- [ ] **Step 2: Rodar e ver falhar.**
- [ ] **Step 3: Implementar** as funções acima. `now` sempre entra como parâmetro; nenhuma função lê `Date.now()`.
- [ ] **Step 4: Rodar.** `node --test tests/` deve dar PASS.
- [ ] **Step 5: Commit** com `feat(rotinas): estado de prazo, pendências e escalonamento`.

### Task 3: Worker de avisos e verificação do Teams

**Files:**
- Create: `cloudflare-worker-rotinas/worker.js`, `cloudflare-worker-rotinas/wrangler.toml`, com `name = "crediffato-rotinas"`, cron `"*/15 * * * *"` e `main = "worker.js"`.
- Create: `docs/rotinas-teams-e-worker.md`. Passo a passo para o Natanael, com prints descritos:
  - criar o usuário-robô no Firebase Auth;
  - criar o Workflow no Teams: "Quando uma solicitação de webhook do Teams for recebida" → "Postar cartão em um chat ou canal", Postar como "Bot de fluxo", Postar em "Chat com o bot de fluxo", Destinatário = `triggerBody()?['email']`, cartão = `triggerBody()?['card']`;
  - publicar o Worker pelo painel da Cloudflare (colar o código, como no agorasei);
  - cadastrar os segredos;
  - abrir `/verifica`.
- Test: `tests/worker-rotinas.test.mjs`
- Não tocar em `cloudflare-worker/` (agorasei).

**Interfaces:**
- Consumes: Task 1 e Task 2 (import relativo `../rotinas-agenda.js`, `../rotinas-sla.js`; o wrangler empacota).
- Segredos: `ROBO_EMAIL`, `ROBO_SENHA`, `FIREBASE_API_KEY`, `FIREBASE_PROJECT`, `TEAMS_WEBHOOK_URL`, `VERIFICA_TOKEN`, `BOARD_URL` (`https://nlcorrea-ops.github.io/board-melhorias-crediffato/`).
- Produces:
  - `export async function runCycle(env, nowWall: Date, io) -> {sent: string[], skipped: number}`. `io = {fetch}`, injetável no teste.
  - `export function cardFor(kind, routine, occ, recipient, boardUrl) -> object`: Adaptive Card 1.4 igual à Tela 6 do mockup. `kind` é `lembrete`, `sup`, `gestor` ou `admin`. Tem um botão "Abrir no board" com `#rotina=<id>`.
  - Documento `boards/crediffato-rotinas-avisos`: `{sent: {[alertKey]: isoString}}`. Chaves com mais de 30 dias são removidas a cada ciclo.
  - `GET /verifica?token=...` faz três coisas e devolve JSON `{login, leitura, teams}`: entra com o robô, lê `boards/crediffato` (devolve só a contagem de rotinas) e manda um cartão de teste ao `email` do parâmetro.
  - `scheduled` chama `runCycle` com o relógio de parede de Brasília. Os módulos usam getters locais e o runtime do Worker é UTC, então deslocar −3 h deixa os getters corretos.
- Fluxo do ciclo:
  1. Login REST (`identitytoolkit … accounts:signInWithPassword`).
  2. GET `boards/crediffato` e `boards/crediffato-rotinas-avisos` (REST, valores convertidos de/para o formato tipado do Firestore com `fromFs` e `toFs`).
  3. Para cada rotina normalizada e não pausada:
     - ocorrência de hoje + pendências;
     - `lembrete` para o responsável (e para o setor, se `wholeSector`) quando `reminderDue`;
     - para cada nível alcançado sem chave registrada, um POST no webhook para cada destinatário.
  4. PATCH do documento de avisos com `updateMask.fieldPaths=sent`.
  5. Uma vez por dia, no primeiro ciclo depois das 03:00, `purgeEvidence(env, nowWall, io)`:
     - faz `runQuery` em `boards` com `createdAt < agora − 90 dias` e `full != null`;
     - faz PATCH de `full = null` em cada documento, mantendo `thumb`;
     - registra o dia em `sent['purga|YYYY-MM-DD']`.

- [ ] **Step 1: Escrever o teste que falha** com `fetch` falso que registra as chamadas:
  - um ciclo às 14:20 com rotina de prazo 12:00 envia `sup` e `gestor` para os e-mails certos e grava duas chaves;
  - o segundo ciclo com as chaves gravadas não envia nada (Review Focus 3);
  - rotina pausada não envia;
  - lembrete às 14:00 com prazo 15:00 envia um cartão ao responsável;
  - `fromFs(toFs(x))` devolve x para objetos aninhados, arrays, números, booleanos e null.
  - `purgeEvidence` às 03:10 faz PATCH de `full:null` só no documento com 91 dias (o de 89 fica), e não roda de novo no mesmo dia.
- [ ] **Step 2: Rodar e ver falhar.**
- [ ] **Step 3: Implementar** `worker.js` com `fetch` (rota `/verifica`), `scheduled`, `runCycle`, `cardFor`, `toFs`/`fromFs`, e escrever o guia.
- [ ] **Step 4: Rodar.** `node --test tests/` deve dar PASS.
- [ ] **Step 5: Commit** com `feat(rotinas): worker de avisos no Teams`.
- [ ] **Step 6: PONTO DE PARADA (Natanael).** Mandar o guia. Ele cria o robô e o Workflow, publica o Worker e abre `/verifica`. Só seguir para o cron depois de `{login:true, leitura:true, teams:true}` e da mensagem chegar no Teams dele. Se o Teams não entregar mensagem direta, parar e perguntar (alternativa: postar num canal).

### Task 4: Board, parte 1: cadastro com calendário e prazo

**Files:**
- Modify: `index.html`
  - `import` dos dois módulos no script module;
  - `ROUTINES` normalizado ao receber o snapshot;
  - modal `#routine-modal-overlay` (linhas ~3200), `createRoutine`/`updateRoutine` (~7379–7400) e o submit (~6870).
- Create: `tests/e2e/fakefs.js` (copiar de `scratchpad/planilhas/fakefs.js`), `tests/e2e/base.js` (montagem do audit.js: rotas, usuário falso, `appLoginVersion`), `tests/e2e/abas.e2e.js` (foto de cada aba, comparando com `tests/e2e/ref/*.png` gerado antes da primeira mudança), `tests/e2e/rotinas.e2e.js`.

**Interfaces:**
- Consumes: Task 1 e Task 2.
- Produces: rotina gravada com `schedule`, `dueTime`, `remindBeforeMin`, `escalation`, `requireEvidence`, `pausedFrom`, `pausedUntil`, além dos campos antigos (`frequency` continua preenchido com o modo, para quem lê o campo antigo).
  - O calendário usa as classes do mockup: `.mk-seg` vira `.rt-seg`, `.mk-md` vira `.rt-md`, `.mk-cal` vira `.rt-cal`, e assim por diante (prefixo `rt-`).
  - `renderRoutineCalendar(state, viewMonth)` mostra as próximas 5 ocorrências.

- [ ] **Step 1: Gerar as fotos de referência** com `node tests/e2e/abas.e2e.js --ref`, antes de mexer.
- [ ] **Step 2: Escrever o e2e que falha.** Abre "Nova rotina", escolhe Mensal, dias 1 e 20, prazo 12:00, e salva. O documento falso tem `schedule.monthDays` igual a `[1,20]`, `dueTime` igual a `'12:00'` e `escalation.gestor` igual a 90. Salvar sem horário mostra "Informe até que horas a rotina deve ser entregue." e não grava.
- [ ] **Step 3: Implementar** o modal conforme a Tela 2 do mockup. Editar rotina antiga abre já normalizada.
- [ ] **Step 4: Rodar** `node tests/e2e/rotinas.e2e.js` (PASS) e `node tests/e2e/abas.e2e.js`. As outras abas devem ficar iguais às de referência, e só a janela "Nova rotina" pode diferir.
- [ ] **Step 5: Commit** com `feat(rotinas): cadastro com calendário e prazo`.

### Task 5: Board, parte 2: aba Rotinas com pendências e prazos

**Files:**
- Modify: `index.html`: `renderRoutinesAgenda`, `routineCardHTML`, `routineProgressPanelHTML`, `isRoutineOnDay` (passa a usar `occursOn`), e o CSS de rotinas (~1081–1210 e ~2380).

**Interfaces:**
- Consumes: Task 2 (`hangingOccurrences`, `occurrenceState`, `escalationLevelsReached`) e Task 3 (documento de avisos, lido com `onSnapshot` para mostrar "Admin às 15:00" e "avisado").
- Produces:
  - bloco `.rt-hang` (Tela 1) acima de "O que tem hoje", um card por pendência, com contador ao vivo;
  - chips `.sla.ok|warn|late|paused|time`;
  - escalonamento `.esc`;
  - painel "Prazos de hoje" com o KPI "no prazo no mês" = concluídas no prazo / concluídas no mês;
  - botão "Pausar" / "Retomar" para quem `canManage()`;
  - `#rotina=<id>` na URL rola até a rotina e a destaca (vem do botão do Teams).

- [ ] **Step 1: Escrever o e2e que falha** com seed: rotina diária de prazo 12:00 sem conclusão ontem, relógio do navegador fixado em 14:20 (`page.clock.setFixedTime`). Esperado:
  - `.rt-hang` com o título e "em atraso";
  - a mesma rotina também na lista de hoje com `.sla.late`;
  - rotina pausada com `.sla.paused` e fora de `.rt-hang`.
- [ ] **Step 2: Rodar e ver falhar.**
- [ ] **Step 3: Implementar** conforme a Tela 1 do mockup. O contador atualiza a cada 30 s, não a cada 1 s.
- [ ] **Step 4: Rodar** o e2e (PASS) e `abas.e2e.js` (só Rotinas difere).
- [ ] **Step 5: Commit** com `feat(rotinas): pendências em destaque e prazos na aba`.

### Task 6: Board, parte 3: concluir com evidência

**Files:**
- Modify: `index.html`: `toggleRoutineCompletion` e um modal novo `#routine-done-overlay` (Tela 3).

**Interfaces:**
- Produces:
  - `compressImage(file|Blob) -> {full: dataURL, thumb: dataURL, bytesIn, bytesOut}`, com canvas e `toDataURL('image/webp', 0.8/0.6)`, nos limites das Global Constraints;
  - documento `boards/crediffato-ev-<id>` com `{routineId, period, full, thumb, createdAt, byUid, byName}`;
  - conclusão `{period, at, byUid, byName, lateMin, evidenceId|null, link|null, note|null}`;
  - `pruneCompletions(completions, now)` mantém os últimos 180 dias.
- Colar com Ctrl+V dentro do modal; "Tirar foto" = `<input type=file accept="image/*" capture="environment">`.
- `requireEvidence` sem imagem e sem link: o botão Concluir fica desabilitado e aparece "Anexe um print, foto ou link para concluir."
- Desfazer apaga também o documento de evidência.

- [ ] **Step 1: Escrever o e2e que falha.** Abrir Concluir na rotina pendente, colar um PNG de 2000×1200 e concluir. Esperado:
  - existe `crediffato-ev-*` com `full` menor que 250 KB e `thumb` menor que 20 KB;
  - a conclusão tem `period` da pendência e `lateMin` maior que 0;
  - a pendência some.
  - Teste unitário de `pruneCompletions` (Review Focus 5).
- [ ] **Step 2: Rodar e ver falhar.**
- [ ] **Step 3: Implementar.**
- [ ] **Step 4: Rodar** o e2e (PASS) e `abas.e2e.js`.
- [ ] **Step 5: Commit** com `feat(rotinas): concluir com evidência comprimida`.

### Task 7: Board, parte 4: pop-up e avisos

**Files:**
- Modify: `index.html`, perto de `renderAlertsToasts` (~4285), sem mudar o toast de demandas.

**Interfaces:**
- Consumes: Task 2 (`escalationLevelsReached`, `recipients`, `reminderDue`).
- Produces:
  - `routineAlertsForUser(user, routines, now) -> [{kind, routine, occ}]`: só os níveis em que o usuário é destinatário;
  - pop-up `.rt-alert` (Tela 4) para o nível mais alto ainda não visto;
  - toasts `.rt-toast` para lembretes;
  - "visto" guardado em `localStorage` `rtSeen:<alertKey>` (com try/catch);
  - "Lembrar em 30 min" grava `rtSnooze:<alertKey>` = agora + 30 min;
  - verificação ao abrir e a cada 5 min.

- [ ] **Step 1: Escrever o e2e que falha.** Usuário gestor do setor, relógio às 13:31 e rotina com prazo 12:00: aparece o pop-up "Rotina em atraso no seu time". Depois de fechar e recarregar, não aparece de novo. Um operador de outro setor não vê o pop-up.
- [ ] **Step 2: Rodar e ver falhar.**
- [ ] **Step 3: Implementar.**
- [ ] **Step 4: Rodar** o e2e (PASS) e `abas.e2e.js`.
- [ ] **Step 5: Commit** com `feat(rotinas): pop-up de atraso por nível`.

### Task 8: Validações com sub-aba "Rotinas realizadas"

**Files:**
- Modify: `index.html`: `#validations-tab` (~2839) e `renderValidations` (~5147). A lista atual vira o conteúdo da sub-aba "Pendentes", sem mudar a lógica.

**Interfaces:**
- Produces:
  - `.rt-subtabs` com "Pendentes" (contagem) e "Rotinas realizadas" (contagem do período);
  - lista agrupada por dia (Tela 5), com filtros Hoje/7 dias/30 dias e Todas/No prazo/Com atraso;
  - miniatura carregada sob demanda com `getDoc` do documento de evidência, só quando a linha fica visível (IntersectionObserver);
  - clique abre a imagem completa ou "imagem removida após 90 dias";
  - a sub-aba "Rotinas realizadas" aparece só para quem `canManage()`.

- [ ] **Step 1: Escrever o e2e que falha.** Com seed de 3 conclusões (no prazo, com atraso e sem evidência), "Rotinas realizadas" lista 3 itens. O filtro "Com atraso" deixa 1. A sub-aba "Pendentes" mostra exatamente o que mostrava antes (comparar com a foto de referência).
- [ ] **Step 2: Rodar e ver falhar.**
- [ ] **Step 3: Implementar.**
- [ ] **Step 4: Rodar** o e2e (PASS) e `abas.e2e.js`.
- [ ] **Step 5: Commit** com `feat(validacoes): sub-aba rotinas realizadas`.

### Task 9: Prazo obrigatório na demanda

**Files:**
- Modify: `index.html`: `#add-form` (~3124, campo `#f-due`), submit (~8828) e o card de demanda (chip "sem prazo" quando `dueDates[id]` está vazio).

**Interfaces:**
- `#f-due` passa a ser `required`, com o label "Prazo *" e os atalhos `.rt-due-quick` (Hoje, Amanhã, Sexta, Em 7 dias, Fim do mês).
- Sem prazo, o formulário mostra "Defina o prazo para salvar." e não grava.
- A edição de demanda antiga não exige prazo.

- [ ] **Step 1: Escrever o e2e que falha.** Salvar sem prazo não cria a demanda e mostra a mensagem. "Amanhã" preenche a data de amanhã. Uma demanda antiga sem prazo mostra "sem prazo".
- [ ] **Step 2: Rodar e ver falhar.**
- [ ] **Step 3: Implementar.**
- [ ] **Step 4: Rodar** o e2e (PASS) e `abas.e2e.js` (só a janela de nova demanda e o chip diferem).
- [ ] **Step 5: Commit** com `feat(board): prazo obrigatório na demanda nova`.

### Task 10: Fechamento e validação

**Files:**
- Modify: `index.html` (`APP_VERSION`) e `rotinas-sla.js` (`SLA_START` = data de publicação combinada).

- [ ] **Step 1:** Rodar `node --test tests/` e todos os `tests/e2e/*.e2e.js` nos temas escuro, claro, preto e vermelho, no desktop e no celular (390 px), sem erro no console.
- [ ] **Step 2:** Enviar ao Natanael as fotos e o link do branch para validação. **Não publicar em `main` sem o OK.**
- [ ] **Step 3:** Com o OK: subir `APP_VERSION`, fazer o merge em `main`, ligar o cron do Worker (até aqui só `/verifica` estava em uso) e acompanhar o primeiro dia.
- [ ] **Step 4: Commit** com `chore(rotinas): versão e data de início`.
