# Rotinas com prazo (SLA), escalonamento e evidência — design

Data: 23/11/2026 · Pedido de: Natanael (Operações) · Mockup aprovado (v4, com calendário): https://claude.ai/artifact/BL5iC1tHDidsK4gK6895cS

## Por que
As rotinas hoje não têm horário nem consequência quando atrasam: some na virada do dia e ninguém acima fica sabendo.
O objetivo é um "ritual de processo": cada rotina tem prazo, quem atrasa vê isso em destaque, e o atraso sobe na
hierarquia (supervisor → gestor → admin) até alguém resolver, no board e no Teams.

## Metas
- Prazo (SLA) obrigatório em toda rotina, cadastrado pelo próprio supervisor: "entregar até HH:MM" + **calendário** de quando acontece:
  - Diária (opção "só dias úteis");
  - Semanal (dias da semana);
  - Mensal: "todo dia N" (vários dias; dia 31 vira o último dia em meses curtos), "1º dia útil", "último dia útil", "último dia do mês";
  - Anual (datas que se repetem todo ano);
  - Datas avulsas (clicadas no calendário).
  Se a data cair em fim de semana ou feriado nacional: passa para o próximo dia útil (padrão), antecipa ou mantém.
  O calendário do cadastro mostra o mês com as datas resultantes (e as que mudaram de dia) e as próximas 5 ocorrências.
- Não concluída fica **pendurada**: cada ocorrência perdida vira uma pendência própria, no topo, em destaque
  ("Pendente de sexta, 20/11", "atrasada há 2d 23h"); a ocorrência do dia aparece normal logo abaixo, com contagem do prazo.
- Escalonamento por rotina (padrão supervisor +0, gestor +1h30, admin +3h, contados a partir do prazo; tempos editáveis por rotina).
  Cada nível recebe **pop-up no board** e **mensagem direta no Teams**, uma vez por nível. Para ao concluir.
- Aviso antes de vencer (padrão 1 hora; 30 min, 2 h ou não avisar) para o responsável, no board e no Teams. Liga/desliga por rotina.
- Evidência ao concluir: chave "pedir evidência" (ligada = obrigatória; desligada = opcional); print ou foto (comprimido no navegador, guardado no banco)
  e/ou link do OneDrive/SharePoint.
- Pausa por período (férias, sem operação): não gera ocorrência nem atraso.
- Validações ganha sub-abas: "Pendentes" (a lista atual, igual) e "Rotinas realizadas" (informativa: quem, quando,
  prazo, no prazo/atrasada, miniatura da evidência; filtros Hoje/7/30 dias e No prazo/Com atraso).
- Board: prazo passa a ser obrigatório ao criar demanda. Demandas antigas sem prazo continuam e mostram "sem prazo".
- Visual da aba Rotinas conforme o mockup aprovado (v4): bloco "Ficou pendente", chips de prazo, escalonamento, painel "Prazos de hoje".

## Fora do escopo
- Checklist de passos dentro da rotina (o Natanael descartou).
- Notificação por e-mail/WhatsApp. Push no celular fora do Teams.
- Mudar qualquer outra aba ou função além do citado acima (restrição explícita do pedido).

## Restrições
- Firebase Spark, sem cartão: sem Storage, sem Cloud Functions; 1 GB de banco, 20 mil gravações e 50 mil leituras por dia.
- Site estático no GitHub Pages; o board é um único index.html.
- Permissões hoje são do lado do cliente (regras do Firestore liberam usuários logados em boards/*).

## Abordagens consideradas
- **A) Cloudflare Worker agendado (escolhida).** Roda a cada 15 min (cron grátis), lê o banco com um usuário-robô do
  Firebase Auth, calcula prazos/atrasos e chama o Workflow do Teams. Funciona 24h sem ninguém online. Custo: publicar o Worker uma vez.
- B) Robô local: só funciona com aquele PC ligado. Descartada.
- C) O próprio board, quando alguém está com ele aberto: avisos atrasam se ninguém estiver online. Descartada.
O pop-up no board é calculado no navegador de quem está logado em qualquer abordagem.

## Decisões de como
- Teams: Workflow do Teams "ao receber webhook" → "postar cartão em chat como Bot de fluxo", destinatário = e-mail do payload.
  Criado uma vez por alguém com licença completa (o Natanael tem o app Fluxos de trabalho liberado). URL secreta guardada
  como segredo do Worker.
- Quem recebe cada nível: supervisor/gestor/admin com o setor da rotina no cadastro de Acessos (admins: todos).
- Evidência: imagem reduzida a no máx. 1600 px, WebP (~100–150 KB) + miniatura (~10 KB). Cada evidência num documento
  próprio (fora do documento principal do board). Após 90 dias a imagem completa é apagada, fica a miniatura
  (estimativa: ~300 MB estáveis com 30 evidências/dia útil).
- Registro de "já avisado" por ocorrência e nível, para não repetir aviso (Worker e pop-up usam o mesmo registro).

## Para quem for construir decidir
- Estrutura exata dos documentos novos (ocorrências, evidências, avisos) dentro de boards/* e índices de leitura,
  respeitando os limites de leitura/gravação.
- Feriados: só os nacionais, calculados (fixos + Carnaval, Sexta-feira Santa, Corpus Christi). Lista editável fica para depois.
- Rotinas existentes: continuam no calendário equivalente (diária/semanal/mensal/anual) com prazo 18:00 até o supervisor ajustar;
  pendências só contam a partir do dia em que a função for ao ar (nada retroativo).

## Antes de construir (verificações)
1. O Worker consegue entrar com o usuário-robô e ler boards/* pela API REST do Firestore.
2. O Workflow do Teams recebe o webhook e entrega mensagem direta a um e-mail informado.
