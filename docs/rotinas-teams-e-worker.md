# Avisos de rotina no Teams: como ligar

Este guia liga os avisos de prazo das rotinas no Teams. Os avisos rodam no **GitHub Actions**, no mesmo GitHub onde o board já está. Não precisa de conta na Cloudflare.

São cinco partes, nesta ordem:

1. Criar o usuário-robô no Firebase. *(já feito)*
2. Criar o Workflow no Teams. *(já feito)*
3. Cadastrar os segredos no GitHub.
4. Testar pelo GitHub (modo `verifica`).
5. Ligar o agendamento. *(o Claude faz no dia da publicação)*

Leva uns 15 minutos. Nada aqui mexe no board que já está no ar.

## Como funciona

A cada 15 minutos, o GitHub roda um programa pequeno (o workflow **Avisos de rotinas (Teams)**) que faz isto:

- entra no banco do board com um usuário próprio (o "robô");
- confere os prazos das rotinas;
- manda mensagem direta no Teams para quem precisa saber.

As mensagens são estas:

- **Lembrete**, antes do prazo, para quem vai executar: o responsável e, se a rotina é do setor inteiro, os demais do setor. Supervisor e gestor não recebem o lembrete (só os admins, que também executam).
- **Em atraso**, para o supervisor do setor e, depois, para o gestor, nos tempos configurados em cada rotina. O admin não recebe mais aviso de atraso: recebe os resumos abaixo.
- **Resumo do setor**, de segunda a sexta às 08:00 (até as 12:00, se o robô atrasar): para os colaboradores do setor e para os admins, um por setor que tenha algo para o dia. Setor sem nada não recebe.
- **Relatório de atrasos do Head**, de segunda a sexta às 08:00: uma mensagem só, para `(segredo HEAD_TEAMS_EMAIL)`, com a lista do que venceu no dia anterior e continua pendente, por setor (rotinas e demandas juntas). Na segunda-feira cobre sexta, sábado e domingo. Sem atraso, ele recebe "Operação sem atrasos". O endereço está em `HEAD_TEAMS_EMAIL`, no `worker.js`; para trocar, mude ali e rode `node cloudflare-worker-rotinas/build.mjs`.

**Rotinas semanais e mensais são abertas.** A semanal com um dia só (ex.: toda sexta) e a mensal ficam abertas o período todo (da segunda-feira ou do dia 1º até o vencimento) e aparecem todo dia em "do dia" até serem concluídas, com "vence em N dias". A hora só vale no dia do vencimento: o lembrete de 1 hora antes e o atraso saem nesse dia, como sempre. A semanal com vários dias (ex.: segunda e sexta) aparece só em cada um deles. A frequência **Dias da semana** (a antiga diária) vale só nos dias marcados, de segunda a sexta por padrão, e nos outros dias não conta atraso.

Cada pessoa recebe cada aviso uma vez só. O programa guarda o que já avisou no documento `boards/crediffato-rotinas-avisos`.

Uma vez por dia, depois das 03:00, ele também apaga a foto em tamanho grande das evidências com mais de 90 dias. A miniatura continua aparecendo no board.

> O GitHub nem sempre roda o agendamento no minuto exato. Em horários cheios, a execução pode atrasar alguns minutos. Nenhum aviso se perde: o que atrasou sai na execução seguinte.

---

## 1. Usuário-robô no Firebase *(já feito)*

O robô é um login só para os avisos, criado em <https://console.firebase.google.com>, projeto **board-crediffato**, em **Authentication** → **Users** → **Add user**. Por exemplo:

- **E-mail:** `robo-rotinas@crediffato.com.br` (não precisa ser uma caixa de e-mail que exista);
- **Senha:** uma senha forte, com 20 caracteres ou mais.

O e-mail e a senha viram os segredos `ROBO_EMAIL` e `ROBO_SENHA` no passo 3.

---

## 2. Workflow no Teams *(já feito)*

O Workflow recebe o pedido do GitHub e posta o cartão no chat da pessoa, em nome do Bot do Flow. Ele foi criado em <https://make.powerautomate.com>, porque o editor simplificado dentro do Teams só oferece postar em **Canal** ou **Chat em grupo**.

Para conferir, ou refazer se precisar:

- **Gatilho:** **Quando uma solicitação de webhook do Teams é recebida**, com **Quem pode disparar o fluxo?** = **Alguém**. O endereço do webhook é secreto, e só o GitHub vai conhecer.
- **Ação:** **Postar cartão em um chat ou canal**:
  - **Postar como:** **Bot do Flow**;
  - **Postar em:** **Conversar com o bot do Flow**;
  - **Recipient:** pela aba **Expressão** (*fx*), `triggerBody()?['email']`;
  - **Cartão Adaptável:** pela aba **Expressão** (*fx*), `triggerBody()?['card']`.
- O endereço em **URL de HTTP POST** do gatilho (aparece depois de salvar) vira o segredo `TEAMS_WEBHOOK_URL`. Não mande esse endereço para ninguém: quem tiver o endereço consegue mandar mensagem como o bot.

---

## 3. Cadastrar os segredos no GitHub

Os segredos ficam guardados no GitHub, escondidos. Nem quem abre o repositório consegue ver o valor depois de salvo, e o GitHub apaga o valor dos registros (logs) se ele aparecer lá.

1. Abra <https://github.com/nlcorrea-ops/board-melhorias-crediffato>.
2. Clique em **Settings** (Configurações), na barra de abas do topo do repositório.
   *Se não aparece "Settings", você não está logado com a conta dona do repositório.*
3. No menu da esquerda, abra **Secrets and variables** → **Actions**.
4. Clique no botão verde **New repository secret**.
   *Abre uma página com dois campos: **Name** e **Secret**.*
5. Em **Name**, escreva o nome **exatamente** como está na tabela abaixo (maiúsculas e sublinhado). Em **Secret**, cole o valor. Clique em **Add secret**.
6. Repita os passos 4 e 5 para cada uma das seis linhas:

| Name | Secret (valor) |
|---|---|
| `ROBO_EMAIL` | o e-mail do robô do passo 1 (ex.: `robo-rotinas@crediffato.com.br`) |
| `ROBO_SENHA` | a senha do robô do passo 1 |
| `FIREBASE_API_KEY` | `AIzaSyBt7bmMF1R8LPCudnU0Qfh5mR4TXAH79lg` (é a chave pública do board, a mesma que está no `index.html`) |
| `FIREBASE_PROJECT` | `board-crediffato` |
| `TEAMS_WEBHOOK_URL` | o endereço do Workflow do passo 2 (**URL de HTTP POST**) |
| `HEAD_TEAMS_EMAIL` | e-mail do Teams do Head (relatório de atrasos das 08:00) |
| `BOARD_URL` | `https://nlcorrea-ops.github.io/board-melhorias-crediffato/` |

*No fim, a lista **Repository secrets** mostra os seis nomes. Os valores não aparecem, é normal.*

Para trocar um valor depois (por exemplo, se mudar a senha do robô), clique no lápis ao lado do nome e cole o valor novo.

---

## 4. Testar pelo GitHub (modo `verifica`)

> O workflow só aparece na aba **Actions** depois que o arquivo dele (`.github/workflows/rotinas-avisos.yml`) estiver na branch **main**. Se não encontrar, me avise.

O modo `verifica` testa tudo na hora, sem esperar o agendamento. Ele faz cinco coisas:

- entra com o robô (`login`);
- lê o board e conta quantas rotinas existem (`leitura`);
- grava um campo de teste, `verificadoEm`, no documento de avisos (`gravacao`). Os avisos já registrados não são tocados;
- faz uma consulta na lista de documentos do board, a mesma que a limpeza das evidências usa (`consulta`);
- manda um cartão de teste para o seu Teams (`teams`).

1. Abra <https://github.com/nlcorrea-ops/board-melhorias-crediffato> e clique na aba **Actions**.
2. Na lista da esquerda, clique em **Avisos de rotinas (Teams)**.
3. À direita aparece uma faixa com o botão **Run workflow**. Clique nele.
   *Abre uma caixinha com as opções.*
4. Preencha:
   - **Use workflow from:** deixe `Branch: main`;
   - **modo:** `verifica`;
   - **email:** o seu e-mail do Teams (ex.: `natanael@crediffato.com.br`).
5. Clique no botão verde **Run workflow**.
   *Em alguns segundos aparece uma linha nova na lista, com uma bolinha amarela girando.*
6. Quando a bolinha virar um ✓ verde (ou um ✗ vermelho), clique na linha, depois em **avisos** e abra a etapa **Rodar**.
   *Ali aparece uma linha de texto assim:*

   ```
   {"login":true,"leitura":true,"gravacao":true,"consulta":true,"teams":true,"rotinas":12,"erros":[]}
   ```

7. Confira no Teams: em alguns segundos chega uma mensagem do **Bot do Flow** com o cartão "Teste do aviso de rotinas" e o botão **Abrir no board**.

O resultado está certo quando os cinco (`login`, `leitura`, `gravacao`, `consulta` e `teams`) aparecem como `true`, a execução fica com ✓ verde e o cartão chega no Teams. Se qualquer um for `false`, a execução fica com ✗ vermelho e a última linha diz qual falhou.

### Se der errado

- **`segredo(s) não cadastrado(s) no GitHub: ...`**: falta cadastrar os segredos com esses nomes no passo 3. Confira se o nome está escrito igual (maiúsculas e sublinhado).
- **`"login":false`**: o robô não entrou. Confira `ROBO_EMAIL`, `ROBO_SENHA` e `FIREBASE_API_KEY`. Em `erros` aparece o motivo que o Firebase deu, por exemplo `INVALID_LOGIN_CREDENTIALS`.
- **`"leitura":false`**: o robô entrou, mas não conseguiu ler o board. Confira `FIREBASE_PROJECT`. Se `erros` mostrar `PERMISSION_DENIED`, as regras de segurança do Firestore estão barrando o robô. Nesse caso, pare e me avise.
- **`"gravacao":false`**: o robô lê, mas não consegue gravar o registro de avisos. Sem isso, os mesmos avisos seriam reenviados a cada 15 minutos. Se `erros` mostrar `PERMISSION_DENIED`, pare e me avise: é preciso ajustar as regras de segurança do Firestore.
- **`"consulta":false`**: o robô não consegue listar os documentos do board, e a limpeza das evidências antigas não funcionaria. Se `erros` mostrar `PERMISSION_DENIED`, pare e me avise.
- **`"teams":false`**: o Workflow recusou a mensagem, ou o campo **email** ficou vazio. Confira o e-mail digitado, o segredo `TEAMS_WEBHOOK_URL` e se o fluxo está **ativado** em <https://make.powerautomate.com>. Na página do fluxo, o **Histórico de execuções** mostra o erro.
- **`"teams":true`, mas a mensagem não chegou**: abra o fluxo em <https://make.powerautomate.com> e veja a última execução. Se o Teams não entrega mensagem direta pelo Bot do Flow na sua conta, **pare e me avise**. A alternativa é postar num canal, e isso muda o Workflow.

---

## 5. Ligar o agendamento *(o Claude faz no dia da publicação)*

Não precisa fazer nada aqui. No dia em que o board novo for publicado, o Claude liga o agendamento de 15 em 15 minutos no arquivo do workflow. Ele fica desligado até lá de propósito: se ligasse antes, o robô mandaria avisos sobre as rotinas antigas, que ainda não usam os prazos novos.

Depois de ligado, para conferir se está rodando, abra **Actions** → **Avisos de rotinas (Teams)**. A cada 15 minutos (às vezes com alguns minutos de atraso) aparece uma execução nova. Dentro da etapa **Rodar** aparece uma linha com:

- `sent`: os avisos enviados;
- `skipped`: os níveis sem ninguém cadastrado para receber;
- `failed`: as mensagens que o Teams recusou. Saem de novo no ciclo seguinte, sem repetir para quem já recebeu;
- `deferred`: as mensagens que ficaram para o ciclo seguinte (no GitHub isso quase nunca acontece).

Para desligar os avisos em uma emergência: **Actions** → **Avisos de rotinas (Teams)** → botão **…** no canto direito → **Disable workflow**. O board continua funcionando normalmente. Para religar, o mesmo caminho, **Enable workflow**.

Também dá para rodar um ciclo na hora, sem esperar: **Run workflow** com **modo** = `ciclo` (o campo email pode ficar vazio).

---

## 6. Garantir o horário dos avisos (cron-job.org)

O agendamento do próprio GitHub é "melhor esforço": em um dia ele rodou 1 vez em vez de 4 por hora. Para os avisos chegarem
na hora, um serviço gratuito de agendamento chama o robô a cada 5 minutos. O agendamento do GitHub continua ligado como reserva
(o robô nunca manda o mesmo aviso duas vezes).

**A. Criar um token do GitHub (só para essa chamada)**
1. Abra <https://github.com/settings/personal-access-tokens/new>.
2. Nome: `avisos-rotinas`. Validade: 1 ano.
3. Em **Repository access**, escolha **Only select repositories** e marque só `board-melhorias-crediffato`.
4. Em **Permissions → Repository permissions → Actions**, escolha **Read and write**. Deixe o resto sem permissão.
5. Clique em **Generate token** e copie o token (começa com `github_pat_`). Ele só aparece uma vez.

**B. Criar a tarefa no cron-job.org**
1. Crie uma conta gratuita em <https://cron-job.org> e clique em **Create cronjob**.
2. **Title:** `Avisos de rotinas`.
3. **URL:** `https://api.github.com/repos/nlcorrea-ops/board-melhorias-crediffato/actions/workflows/rotinas-avisos.yml/dispatches`
4. **Execution schedule:** *Every 5 minutes*.
5. Aba **Advanced**:
   - **Request method:** `POST`
   - **Headers** (um por linha, nome e valor):
     - `Authorization` = `Bearer ` + o token copiado (com a palavra Bearer e um espaço antes)
     - `Accept` = `application/vnd.github+json`
     - `X-GitHub-Api-Version` = `2022-11-28`
   - **Request body:** `{"ref":"main","inputs":{"modo":"ciclo"}}`
6. Salve e use **Test run**: a resposta tem que ser **204**. Na aba Actions do GitHub aparece uma execução "Avisos de rotinas (Teams)".

Se a resposta for 401 ou 403, o token está errado ou sem a permissão **Actions: Read and write**. Se for 404, confira a URL.
Não envie o token para ninguém nem cole em conversa: quem o tiver consegue disparar execuções do robô.

## Alternativa: Cloudflare

O mesmo código também roda como Worker na Cloudflare (`crediffato-rotinas`), caso um dia isso seja preferível ao GitHub. Resumo:

1. Em <https://dash.cloudflare.com> → **Workers e Pages** → **Criar** → **Criar Worker**, nome `crediffato-rotinas`, **Implantar**.
2. **Editar código**: apague o exemplo e cole todo o conteúdo de **`cloudflare-worker-rotinas/dist/worker.js`** (o arquivo dentro de `dist`). **Implantar**.
3. **Configurações** → **Variáveis e segredos**: os mesmos seis segredos do passo 3, mais `VERIFICA_TOKEN` (uma senha inventada só para o teste).
4. Teste abrindo `https://crediffato-rotinas.<sua-conta>.workers.dev/verifica?token=<VERIFICA_TOKEN>&email=<seu e-mail do Teams>`. A resposta é a mesma linha do passo 4.
5. Só com os cinco `true`: **Configurações** → **Gatilhos** → **Eventos Cron** → `*/15 * * * *`.

No plano grátis da Cloudflare cada execução pode fazer só 50 chamadas, então o Worker manda no máximo umas 36 mensagens por ciclo e deixa o resto para 15 minutos depois. **Não ligue os dois agendamentos (GitHub e Cloudflare) ao mesmo tempo.**
