# Avisos de rotina no Teams: como ligar

Este guia liga os avisos de prazo das rotinas no Teams. São cinco partes, nesta ordem:

1. Criar o usuário-robô no Firebase.
2. Criar o Workflow no Teams.
3. Publicar o Worker na Cloudflare.
4. Cadastrar os segredos do Worker.
5. Abrir o `/verifica` e conferir. Só depois disso, ligar o agendamento (cron).

Leva uns 30 minutos. Nada aqui mexe no board que já está no ar.

## Como funciona

A cada 15 minutos, um programa pequeno na Cloudflare (o "Worker" `crediffato-rotinas`) faz isto:

- entra no banco do board com um usuário próprio (o "robô");
- confere os prazos das rotinas;
- manda mensagem direta no Teams para quem precisa saber.

As mensagens são estas:

- **Lembrete**, antes do prazo, para o responsável. Se a rotina é do setor inteiro, vai também para todo mundo do setor.
- **Em atraso**, para o supervisor do setor. Depois vai para o gestor e, por último, para o admin, nos tempos configurados em cada rotina.

Cada pessoa recebe cada aviso uma vez só. O Worker guarda o que já avisou no documento `boards/crediffato-rotinas-avisos`.

Uma vez por dia, depois das 03:00, o Worker também apaga a foto em tamanho grande das evidências com mais de 90 dias. A miniatura continua aparecendo no board.

---

## 1. Criar o usuário-robô no Firebase

O robô é um login só para o Worker. Normalmente ele não precisa estar em "Acessos" no board. Se o `/verifica` (passo 5) acusar `PERMISSION_DENIED`, me avise.

1. Abra <https://console.firebase.google.com> e entre no projeto **board-crediffato**.
2. No menu da esquerda, clique em **Authentication** (Autenticação).
   *Na tela aparece a lista de usuários que já entram no board.*
3. Na aba **Users** (Usuários), clique no botão azul **Add user** (Adicionar usuário), no canto direito.
   *Abre uma janelinha com dois campos: e-mail e senha.*
4. Preencha:
   - **E-mail:** `robo-rotinas@crediffato.com.br`. Não precisa ser uma caixa de e-mail que exista.
   - **Senha:** uma senha forte, com 20 caracteres ou mais, misturando letras, números e símbolos. Gere num gerenciador de senhas, se tiver um.
5. Clique em **Add user**.
   *O robô aparece na lista.*
6. Guarde o e-mail e a senha. Eles vão virar os segredos `ROBO_EMAIL` e `ROBO_SENHA` no passo 4.

---

## 2. Criar o Workflow no Teams

O Workflow recebe o pedido do Worker e posta o cartão no chat da pessoa, em nome do "Bot de fluxo".

1. No Teams, clique nos três pontinhos (**…**) da barra da esquerda e abra **Workflows** (Fluxos de trabalho).
2. Clique em **Novo fluxo** (ou **+ Criar**) e escolha **Criar do zero** (fluxo em branco).
3. **Gatilho.** Procure e escolha **Quando uma solicitação de webhook do Teams for recebida** ("When a Teams webhook request is received").
   - Em **Quem pode disparar o fluxo**, escolha **Qualquer pessoa** ("Anyone"). O endereço do webhook é secreto, e só o Worker vai conhecer.
4. **Ação.** Clique em **+ Nova etapa**. Procure e escolha **Postar cartão em um chat ou canal** ("Post card in a chat or channel"). Preencha:
   - **Postar como:** `Bot de fluxo` ("Flow bot").
   - **Postar em:** `Chat com o bot de fluxo` ("Chat with Flow bot").
   - **Destinatário:** clique no campo, abra a aba **Expressão** (o ícone *fx*), cole `triggerBody()?['email']` e clique em **OK**.
   - **Cartão adaptável:** do mesmo jeito, pela aba **Expressão**, cole `triggerBody()?['card']` e clique em **OK**.
   *Os dois campos ficam com uma "etiqueta" roxa ou rosa, e não com o texto digitado. É assim que tem que ficar.*
5. Dê um nome ao fluxo, por exemplo **Avisos de rotina do board**, e clique em **Salvar**.
6. Volte no gatilho (a primeira caixa) e copie o endereço em **URL de HTTP POST**. Ele só aparece depois de salvar.
   *É um endereço comprido, que começa com `https://` e tem `workflows` ou `logic.azure.com` no meio.*
7. Guarde esse endereço. Ele vai virar o segredo `TEAMS_WEBHOOK_URL`. Não mande esse endereço para ninguém: quem tiver o endereço consegue mandar mensagem como o bot.

---

## 3. Publicar o Worker na Cloudflare

É o mesmo caminho que foi usado no Worker do "Agora Eu Sei".

1. Abra <https://dash.cloudflare.com> e entre na conta.
2. No menu da esquerda, abra **Workers e Pages** (Compute → Workers & Pages).
3. Clique em **Criar** (Create) → **Criar Worker** (Create Worker).
4. No nome, escreva `crediffato-rotinas` e clique em **Implantar** (Deploy).
   *A Cloudflare publica um "Hello World" de exemplo. Vamos trocar esse código agora.*
5. Clique em **Editar código** (Edit code).
   *Abre um editor com um arquivo `worker.js` à esquerda.*
6. No GitHub do board, abra o arquivo **`cloudflare-worker-rotinas/dist/worker.js`**. Clique em **Raw** e copie **tudo** (Ctrl+A, Ctrl+C).
   - Atenção: é o arquivo dentro de **`dist`**. O `worker.js` de fora da pasta `dist` não funciona colado no painel.
7. No editor da Cloudflare, apague todo o código de exemplo e cole o que você copiou.
8. Clique em **Implantar** (Deploy), no canto superior direito.
9. Anote o endereço do Worker. Ele aparece no topo da página do Worker, algo como `https://crediffato-rotinas.<sua-conta>.workers.dev`.

Toda vez que o código mudar no GitHub, repita os passos 5 a 8 com o `dist/worker.js` novo.

---

## 4. Cadastrar os segredos

Os segredos ficam guardados na Cloudflare e nunca aparecem no site.

1. Na página do Worker `crediffato-rotinas`, abra **Configurações** (Settings) → **Variáveis e segredos** (Variables and Secrets).
2. Para cada linha da tabela abaixo, clique em **+ Adicionar** (Add), escolha o tipo **Segredo** (Secret), preencha o nome **exatamente** como está na tabela (maiúsculas e sublinhado) e cole o valor:

| Nome | Valor |
|---|---|
| `ROBO_EMAIL` | o e-mail do robô do passo 1 (ex.: `robo-rotinas@crediffato.com.br`) |
| `ROBO_SENHA` | a senha do robô do passo 1 |
| `FIREBASE_API_KEY` | `AIzaSyBt7bmMF1R8LPCudnU0Qfh5mR4TXAH79lg` (é a chave pública do board, a mesma que está no `index.html`) |
| `FIREBASE_PROJECT` | `board-crediffato` |
| `TEAMS_WEBHOOK_URL` | o endereço do Workflow do passo 2 |
| `VERIFICA_TOKEN` | uma senha inventada só para abrir o `/verifica`, por exemplo 30 letras e números aleatórios |
| `BOARD_URL` | `https://nlcorrea-ops.github.io/board-melhorias-crediffato/` |

3. Clique em **Implantar** (Deploy) ou **Salvar** (Save), se o painel pedir.

---

## 5. Abrir o `/verifica`

O `/verifica` testa tudo na hora, sem esperar o agendamento. Ele faz cinco coisas:

- entra com o robô (`login`);
- lê o board e devolve só quantas rotinas existem (`leitura`);
- grava um campo de teste, `verificadoEm`, no documento de avisos (`gravacao`). Os avisos já registrados não são tocados;
- faz uma consulta na lista de documentos do board, a mesma que a limpeza das evidências usa (`consulta`);
- manda um cartão de teste para o seu Teams (`teams`).

1. Monte este endereço, trocando as três partes entre `< >`:

   ```
   https://crediffato-rotinas.<sua-conta>.workers.dev/verifica?token=<VERIFICA_TOKEN>&email=<seu e-mail do Teams>
   ```

   Exemplo: `https://crediffato-rotinas.minhaconta.workers.dev/verifica?token=Xk29...&email=natanael@crediffato.com.br`

2. Cole o endereço no navegador e aperte Enter.
3. A página mostra uma linha de texto assim:

   ```
   {"login":true,"leitura":true,"gravacao":true,"consulta":true,"teams":true,"rotinas":12,"erros":[]}
   ```

4. Confira no Teams: em alguns segundos chega uma mensagem do **Bot de fluxo** com o cartão "Teste do aviso de rotinas" e o botão **Abrir no board**.

### Se der errado

- **"token inválido"**: o `token=` do endereço não é igual ao segredo `VERIFICA_TOKEN`. Confira se copiou tudo.
- **`"login":false`**: o robô não entrou. Confira `ROBO_EMAIL`, `ROBO_SENHA` e `FIREBASE_API_KEY`. Em `erros` aparece o motivo que o Firebase deu, por exemplo `INVALID_LOGIN_CREDENTIALS`.
- **`"leitura":false`**: o robô entrou, mas não conseguiu ler o board. Confira `FIREBASE_PROJECT`. Se `erros` mostrar `PERMISSION_DENIED`, as regras de segurança do Firestore estão barrando o robô. Nesse caso, pare e me avise.
- **`"gravacao":false`**: o robô lê, mas não consegue gravar o registro de avisos. Sem isso, o Worker reenviaria os mesmos avisos a cada 15 minutos. Se `erros` mostrar `PERMISSION_DENIED`, pare e me avise: é preciso ajustar as regras de segurança do Firestore.
- **`"consulta":false`**: o robô não consegue listar os documentos do board, e a limpeza das evidências antigas não funcionaria. Se `erros` mostrar `PERMISSION_DENIED`, pare e me avise.
- **`"teams":false`**: o Workflow recusou a mensagem. Confira `TEAMS_WEBHOOK_URL` e se o fluxo está **ativado** no Teams. Na página do fluxo, o **Histórico de execuções** mostra o erro.
- **`"teams":true`, mas a mensagem não chegou**: abra o fluxo no Teams e veja a última execução. Se o Teams não entrega mensagem direta pelo Bot de fluxo na sua conta, **pare e me avise**. A alternativa é postar num canal, e isso muda o Workflow.

---

## 6. Ligar o agendamento (cron)

> **Só faça isso depois que o `/verifica` mostrar `login`, `leitura`, `gravacao`, `consulta` e `teams`, os cinco, como `true`, e a mensagem de teste chegar no seu Teams.**

1. Na página do Worker, abra **Configurações** (Settings) → **Gatilhos** (Triggers).
2. Em **Eventos Cron** (Cron Triggers), clique em **+ Adicionar** (Add).
3. Escolha a opção de escrever a expressão e cole:

   ```
   */15 * * * *
   ```

   *Isso quer dizer "a cada 15 minutos". O horário da Cloudflare é UTC, mas o Worker já converte para o horário de Brasília sozinho.*
4. Clique em **Adicionar** (Add) ou **Salvar**.

Para conferir se está rodando, abra **Logs** (Observability) na página do Worker. A cada 15 minutos aparece uma linha `rotinas: avisos {...}` com os avisos enviados (`sent`). Também aparece `skipped`, que conta os níveis sem ninguém cadastrado para receber, `failed`, que conta as mensagens que o Teams recusou, e `deferred`, que conta as mensagens que ficaram para o ciclo seguinte. O plano grátis da Cloudflare limita cada execução a 50 chamadas, então o Worker manda no máximo umas 36 mensagens por ciclo e deixa o resto para 15 minutos depois. As mensagens de `failed` e de `deferred` saem no próximo ciclo, sem repetir para quem já recebeu.

Para desligar os avisos, apague o Cron Trigger. O board continua funcionando normalmente.
