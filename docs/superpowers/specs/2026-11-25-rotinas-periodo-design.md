# Rotinas por período: diária configurável, semanal e mensal abertas — design

Data: 2026-11-25 · Tamanho: projeto, em **duas entregas** · Forma escolhida: **A** (mexer no motor de datas e interpretar rotinas antigas na leitura, sem reescrever dados)

## Intenção e porquê
A jornada das rotinas semanais e mensais confunde: elas só aparecem no dia do vencimento, somem nos outros dias e a pessoa descobre que existem quando já passou. A diária conta domingo, e quem não trabalha nesse dia recebe atraso que não existe. A configuração tem muitos botões e termos técnicos. O objetivo é que a rotina apareça quando a pessoa pode fazê-la, mostre quanto tempo falta e seja simples de configurar para quem cadastra.

## Objetivos
1. **Diária configurável:** o cadastro escolhe os dias da semana em que a rotina vale. Dia desmarcado não aparece e **não conta atraso**. Feriado pode ser pulado.
2. **Semanal e mensal abertas o período todo:** a rotina aparece em "do dia" todos os dias, da segunda-feira (ou do dia 1º) até concluir, e some depois de concluída. O prazo é a **data**; a hora só vale no dia do vencimento.
3. **Prazo em dias:** antes do dia do vencimento mostra "vence em N dias" ou "vence amanhã"; no dia, mostra a hora; depois, atrasada.
4. **Configuração simples** (passo "Quando" do cadastro) e uma frase em português que explica o resultado.
5. **Visões "Esta semana" e "Este mês"** (segunda entrega), com a lista agrupada e o progresso por período.

## Não-objetivos e anti-objetivos
- Não reescrever as rotinas gravadas no banco (nada de migração em massa).
- Não mudar quem recebe cada aviso (lembrete, atraso, resumo e relatório do Head ficam como estão).
- Não criar lembretes novos de "3 dias antes" nesta etapa.
- Anti-objetivo: a pessoa ver a mesma rotina concluída aparecendo de novo no dia seguinte, ou atraso aparecendo num dia em que a rotina não vale.

## Restrições
- Datas lidas com getters locais; o robô passa o relógio de Brasília. O motor (`rotinas-agenda.js`, `rotinas-sla.js`) é compartilhado com o robô e o `dist/worker.js` precisa ser regenerado.
- `SLA_START = 2026-11-25` e `LEMBRETE_START` não mudam. A conclusão grava o `period` = **data do vencimento** e continua assim.
- Compatível com rotinas antigas (sem `schedule`, `weekdaysOnly`, `scheduledDays`, `monthWindow`).

## Abordagens consideradas
- **A (escolhida):** mudar o motor e interpretar rotinas antigas na leitura. Reversível e sem tocar no banco.
- B: converter todas as rotinas gravadas de uma vez. Dados mais limpos, mas difícil de desfazer, para ganho pequeno.
- C: mudar só a tela. Rápida, mas a rotina continuaria aparecendo só no dia do vencimento.

## Regras (entrega 1)

**Diária.** `schedule = { mode: 'diaria', weekdays: number[0..6], skipHolidays: boolean }`. Vale nos dias de `weekdays` e, se `skipHolidays`, fora de feriado. Leitura de dados antigos: sem `weekdays`: `weekdaysOnly === false` (escolha explícita "todo dia") = todos os 7 dias; qualquer outro caso = segunda a sexta com `skipHolidays` ligado. Rotinas antigas sem `schedule` entram no segundo caso (**padrão segunda a sexta**, decisão minha: é pior cobrar atraso inexistente do que não mostrar no sábado; "Seg–Sáb" fica a um clique).

**Regra de ouro.**
- **Mensal: sempre aberta, com um dia ou vários.** `occursOn(schedule, dia)` devolve a ocorrência (com `date` = dia do vencimento) cuja janela contém `dia`. A janela do primeiro vencimento do mês começa no dia 1º; a de cada vencimento seguinte começa no dia seguinte ao anterior (dia 5 e 20: a do 5 vai de 1 a 5; a do 20, de 6 a 20). O início usa a data da regra **antes** do deslocamento de fim de semana e feriado. A chave `monthWindow` deixa de ser necessária e é ignorada.
- **Semanal com um dia** (ex.: toda sexta): aberta a semana toda (da segunda ao vencimento), mesma lógica.
- **Semanal com vários dias** (ex.: segunda e sexta): **sem janela**; aparece só em cada dia, com prazo nesse mesmo dia (como já é hoje). Rotinas antigas com vários dias continuam exatamente assim. No cadastro novo, "segunda e sexta" é a frequência **Dias da semana**.
- **Não feita:** passou o vencimento sem concluir, a ocorrência segue visível em "Ficou pendente", atrasada, todo dia, até ser concluída; depois de concluída, some. Os avisos de atraso e o relatório do Head continuam iguais.

**Regras de dia no mensal.** `monthDays` aceita: números 1–31 (31 em mês curto = último dia); `'1u'` primeiro dia útil; `'uu'` último dia útil; `'ul'` último dia do mês (só leitura de dados antigos); e novo `'w<n>-<dia>'`, com n em 1–4 ou `L` (última) e dia 0–6: "2ª segunda" = `'w2-1'`. "Fim do mês" no cadastro grava `'uu'` (nunca passa do mês).

**Estados e contagem.** Antes do dia do vencimento a ocorrência está "no prazo" e a tela mostra dias restantes; no dia valem as regras atuais (aviso de 1 hora, atrasada após a hora); depois do dia vai para "ficou pendente". Lembrete e escalonamento continuam relativos ao dia e à hora do vencimento.

**Lista do dia.** Ocorrência aberta aparece em todos os dias da janela até ser concluída. Concluída em dia **anterior** ao dia exibido não aparece; no próprio dia da conclusão aparece marcada (para desfazer).

**Anéis e placar** (sem data específica): usam a ocorrência aberta hoje, se houver; senão a última vencida.

**Concluir.** O botão grava a conclusão com o `period` da ocorrência aberta (data do vencimento), não com o dia exibido.

## Cadastro (entrega 1): passo "Quando"
1. Frequência: **Dias da semana / Semanal / Mensal** (Anual e Datas ficam em "Outras").
2. Dias da semana: chips D S T Q Q S S, padrão segunda a sexta, e a chave "Pular feriados" (ligada). A rotina aparece só nos dias marcados.
3. Semanal: um dia de vencimento ("Vence na sexta"), aberta a semana toda.
4. Todo mês: cartões de regra **Fim do mês · Dia fixo (qual?) · 1º dia útil · Uma semana do mês (ex.: 2ª segunda)**. "Adicionar outro dia" fica em "mais opções".
5. Hora: "Até que horas" (no semanal e mensal: "no dia do vencimento").
6. Frase de conferência e próximas datas, por exemplo "Vence no último dia útil do mês, até 18:00. Aparece desde o dia 1º e mostra quantos dias faltam."
7. "Mais opções" (recolhido): o que fazer se cair em fim de semana ou feriado (padrão: passa para o próximo dia útil).
O calendário continua como pré-visualização; só é clicável em Anual e Datas. Some o botão "Aberta o mês todo" e a grade de 31 dias.

## Entrega 2: visões por período
Na aba Rotinas, o seletor passa a ter **Dia · Semana · Mês**. Semana e Mês mostram: **Atrasadas · Vence hoje · Vence nesta semana (ou neste mês) · Mais adiante**, com contagem e barra de progresso por período; os anéis por frequência passam a contar o período. Cada linha é o mesmo cartão da visão do dia.

## Decisões minhas (para conferir)
1. Padrão das diárias antigas: segunda a sexta, pulando feriados.
2. "Fim do mês" = último dia útil, para nunca passar para o mês seguinte.
3. O resumo de setor das 08:00 passa a listar a rotina aberta todo dia até ser concluída, com o vencimento ao lado.
4. Semanal com **vários dias** aparece só em cada dia (sem janela); no cadastro novo isso é a frequência **Dias da semana**. O mensal com vários dias continua aberto (uma janela por vencimento); "Adicionar outro dia" fica em "mais opções".
5. Rotinas antigas semanais e mensais passam a ser abertas o período todo automaticamente.

## Testes
- Motor: semanal com um dia abre a janela e com vários não (segunda e sexta: nada de terça a quinta); mensal com dia 5 e 20 abre uma janela por vencimento; diária por dia da semana e feriado, com leitura dos formatos antigos; janelas semanal e mensal (um vencimento, vários vencimentos, fim de mês, deslocamento de fim de semana e feriado); regra `w<n>-<dia>`; ocorrência aberta devolvida em todos os dias da janela e `null` fora dela.
- Estados e contagem: dias restantes antes do vencimento, hora no dia, atraso depois; nenhum atraso em dia desmarcado de uma diária.
- Lista do dia: concluída em dia anterior some; no dia da conclusão aparece; concluir grava o `period` do vencimento.
- Robô: lembrete e atraso continuam no dia do vencimento; relatório do Head sem mudança de comportamento.
- Telas (Playwright): passo "Quando" novo; "vence em N dias"; visão Semana/Mês (entrega 2); abas existentes iguais à referência.

## Fica para quem constrói
Textos curtos exatos, o desenho dos cartões de regra do mensal e do seletor Dia/Semana/Mês (será apresentado em mockup antes da entrega 2).
