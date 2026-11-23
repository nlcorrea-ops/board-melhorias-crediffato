# Rotinas com prazo (SLA), escalonamento e evidência — design

Data: 23/11/2026 · Pedido de: Natanael (Operações) · Mockup: https://claude.ai/artifact/BL5iC1tHDidsK4gK6895cS

## Por que
As rotinas hoje não têm horário nem consequência quando atrasam: some na virada do dia e ninguém acima fica sabendo.
O objetivo é um "ritual de processo": cada rotina tem prazo, quem atrasa vê isso em destaque, e o atraso sobe na
hierarquia (supervisor → gestor → admin) até alguém resolver, no board e no Teams.

## Metas
- Prazo (SLA) obrigatório em toda rotina, cadastrado pelo próprio supervisor:
  diária até um horário (escolhe dias úteis / sábado / feriado); semanal em dia(s) + horário; mensal em dia do mês ou "Nº dia útil" + horário; anual em data + horário.
- Não concluída fica **pendurada**: cada ocorrência perdida vira uma pendência própria, no topo, em destaque
  ("Pendente de sexta, 20/11", "atrasada há 2d 23h"); a ocorrência do dia aparece normal logo abaixo, com contagem do prazo.
- Escalonamento por rotina (padrão supervisor +0, gestor +1h30, admin +3h, contados a partir do prazo; tempos editáveis por rotina).
  Cada nível recebe **pop-up no board** e **mensagem direta no Teams**, uma vez por nível. Para ao concluir.
- Aviso antes de vencer (X min, padrão 30) para o responsável, no board e no Teams. Liga/desliga por rotina.
- Evidência ao concluir: obrigatória / opcional / não pede; print ou foto (comprimido no navegador, guardado no banco)
  e/ou link do OneDrive/SharePoint.
- Pausa por período (férias, sem operação): não gera ocorrência nem atraso.
- Validações ganha sub-abas: "Rotinas realizadas" (informativa: quem, quando, prazo, no prazo/atrasada, evidência) e
  "Atrasos em aberto" (com quem está e próximo aviso). A lista atual de demandas para validar fica igual.
- Board: prazo passa a ser obrigatório ao criar demanda. Demandas antigas sem prazo continuam e mostram "sem prazo".
- Visual da aba Rotinas conforme o mockup (grupos Hoje / Esta semana / Este mês, concluir pelo círculo, relógio de prazo).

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
- Feriados: lista simples editável pelo admin (sugestão: nacionais pré-carregados).
- Migração das rotinas existentes sem horário (sugestão: entram como diária até 18:00 e o supervisor ajusta).

## Antes de construir (verificações)
1. O Worker consegue entrar com o usuário-robô e ler boards/* pela API REST do Firestore.
2. O Workflow do Teams recebe o webhook e entrega mensagem direta a um e-mail informado.
