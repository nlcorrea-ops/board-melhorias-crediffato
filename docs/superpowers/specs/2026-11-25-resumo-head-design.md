# Resumo das 08:00 e relatório de atrasos do Head — design

Data: 2026-11-25 · Tamanho: mudança pequena/média (robô, uma tela, testes) · Forma escolhida: **A** (tudo no robô, endereço do Head no código)

## Intenção e porquê
O admin recebia um aviso individual de atraso 3 horas depois do prazo, item por item. Isso vira ruído para quem também executa (Natanael e Ana). A liderança máxima (o Head, mpreiss) precisa de uma visão **diária e curta** do que ficou para trás, não de alertas picados. Supervisor e gestor continuam sendo avisados na hora, porque são quem cobra o time.

## Objetivos
1. Resumo de cada setor passa a sair às **08:00** (seg–sex), em vez de 09:00.
2. Esse resumo, além dos colaboradores do setor, chega também aos **admins** (Natanael e Ana), de todos os setores.
3. O aviso de atraso de **admin deixa de existir** (rotinas e demandas). Supervisor e gestor ficam como estão.
4. O **Head** recebe todo dia útil, às 08:00, **uma mensagem só**: a lista do que atrasou no dia anterior, agrupada por setor, rotinas e demandas juntas. Sem atraso, recebe a mensagem de sucesso.

## Não-objetivos e anti-objetivos
- Não muda: lembrete de 1 h antes (só quem executa), atraso para supervisor/gestor, resumo dos colaboradores.
- Não é placar de produtividade: só a lista do que atrasou, sem feitas × atrasadas.
- Anti-objetivo: o Head ou os admins receberem várias mensagens por dia ou repetidas.
- Não cadastrar o Head no board: ele é só um endereço de Teams.

## Restrições
- Robô roda a cada 5 min (GitHub Actions) e também como Worker (limite de 40 chamadas). Cada mensagem sai uma vez, por chave de controle gravada no documento de avisos.
- Relógio de Brasília (`wallNow`), cartões legíveis no Teams claro e escuro, mesmo padrão dos resumos atuais.
- `cloudflare-worker-rotinas/dist/worker.js` precisa ser regenerado e conferido pelo teste de paridade.

## Abordagens consideradas
- **A (escolhida):** blocos novos no robô; endereço do Head fixo no código (`mpreiss` + domínio padrão do Teams). Mais simples e fácil de testar.
- B: endereço editável na aba Admin, guardado no banco. Mais telas para algo que quase não muda.
- C: endereço como segredo do GitHub. Fora do código, mas exige cadastro do segredo e complica os testes.

## Como funciona
**Horário.** `RESUMO_HORA` passa de 9 para 8; a janela continua indo até 12:00 (se o robô atrasar, ainda sai). Texto do cartão: "O resumo sai às 08:00, de segunda a sexta."

**Resumo de setor.** Destinatários = colaboradores do setor (como hoje) **+ todos os admins ativos com e-mail**, em todos os setores. Setor sem nada para mostrar continua sem mensagem. Chave de controle inalterada (`resumo:<setor>|<dia>|dia`, por destinatário).

**Fim do aviso de admin.**
- Rotinas: o nível `admin` sai da lista de níveis de escalonamento (`rotinas-sla.js`) e do robô. O campo `escalation.admin` e `notifyTo.admin` continuam aceitos nos dados antigos e são ignorados.
- Demandas: `DEMANDAS_ESCALONAMENTO` perde `admin`.
- Pop-ups do board: admin deixa de receber o pop-up de atraso.
- Tela de rotina (passo Avisos): a linha "3 · Admin" some.

**Relatório do Head.** Função pura nova em `demandas-avisos.js`, `lateReport(board, directory, agora)`:
- *Janela:* do dia útil anterior até ontem. Terça a sexta = ontem; segunda = sexta, sábado e domingo.
- *Rotina entra* se a ocorrência (data do prazo) caiu na janela, não foi concluída, não estava pausada, e a data é igual ou posterior a `SLA_START` (25/11).
- *Demanda entra* se o prazo caiu na janela, não está concluída, está no board (não no backlog) e o prazo é igual ou posterior a `DEMANDAS_START` (24/11).
- *Já concluída (mesmo tarde) às 08:00* não entra: o relatório mostra o que **continua** pendente.
- Cada item: título, responsável (nomes), data e hora do prazo. Agrupado por setor, na ordem dos setores do board.

**Entrega.** Quando `summaryDue(agora)` for verdadeiro, o robô manda ao endereço `mpreiss@muffatocombr.onmicrosoft.com` uma vez por dia (chave `cabeca|<dia>`). Com itens: cartão "Atrasos de ontem" (ou "de sexta a domingo" na segunda). Sem itens: cartão de sucesso.

**Mensagem de sucesso** (minha proposta de texto, aprovada em tom):
- Título: **Operação sem atrasos**
- Texto: "Ontem a equipe fechou tudo no prazo: nenhuma rotina ou demanda ficou para trás. Bom trabalho, time!"
- Na segunda: "De sexta a domingo a equipe fechou tudo no prazo: nenhuma rotina ou demanda ficou para trás."

## Decisões minhas (para conferir)
1. "Atrasou no dia anterior" = prazo ontem e **ainda pendente** às 08:00.
2. Segunda cobre sexta, sábado e domingo; feriados não são tratados (igual ao resumo atual).
3. A mensagem de sucesso é só do Head; admins não recebem.
4. O primeiro relatório pode sair já no dia em que subir (cobrindo o dia anterior), se for antes das 12:00.
5. Endereço do Head fixo no código; trocar é um pedido simples.

## Testes
- Unidade: `lateReport` (janela de terça e de segunda, exclusões por concluída/pausada/backlog/antes do início, agrupamento por setor); `summaryDue` às 08:00 e antes.
- Robô: resumo de setor às 08:00 chega a colaboradores e admins, não às 07:55; relatório do Head uma vez por dia, com itens e com a mensagem de sucesso; nenhum aviso de admin 3 h depois do prazo (rotina e demanda); supervisor e gestor inalterados.
- Rotinas: níveis de escalonamento sem admin; tela sem a linha de admin (ajuste em `rotinas.e2e.js`).
- Conferir paridade do `dist/worker.js` e atualizar `docs/rotinas-teams-e-worker.md`.

## Fica para quem constrói
Layout exato dos cartões (seguindo o padrão do resumo de setor) e a redação final dos textos curtos.
