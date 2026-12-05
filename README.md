# Sabino Barber Shop

Site público, agenda online, painel administrativo e banco SQLite. Feito com Node.js nativo, HTML, CSS e JavaScript, sem framework ou dependências de runtime.

## Executar no VS Code

1. Abra esta pasta no VS Code.
2. No terminal, execute `npm start`.
3. Acesse `http://localhost:3000`.
4. Acesse `http://localhost:3000/admin` para criar a primeira conta administrativa.

A primeira conta é criada na própria tela. Não existe senha padrão. Use uma senha com pelo menos 12 caracteres.

## Cloudflare Workers e D1

O Worker entrega os arquivos de `public/` e usa as mesmas rotas de API do servidor Node. O D1 é independente do SQLite local. A migração inicial cria as tabelas e inclui o catálogo público e os sete dias inicialmente fechados.

1. Autentique-se com `npx wrangler login` e crie um banco D1 exclusivo para a Sabino e preencha `database_id` em `wrangler.toml`.
2. Aplique o esquema com `npx wrangler d1 migrations apply DB --remote`.
3. Configure `FORJ_SETUP_CODE` como um segredo forte no Worker. Em uma primeira implantação, use `npx wrangler deploy --secrets-file <arquivo-excluido-do-git>` com um JSON contendo esse segredo.
4. Abra `/admin` e use o código para criar a conta de dono com sua própria senha. A criação da conta inicial fica indisponível depois disso.

Para testar o Worker no computador, use `npx wrangler d1 migrations apply DB --local` e `npx wrangler dev`. Defina um código de teste em `.dev.vars` para experimentar a configuração inicial. O servidor Node continua disponível com `npm start`.

Na Cloudflare, configure as variáveis do WhatsApp no Worker e armazene `WHATSAPP_ACCESS_TOKEN` como segredo. Mantenha as credenciais fora do Git.

## Banco de dados

O SQLite é criado em `data/sabino.sqlite`. Não apague esse arquivo: ele guarda os registros reais. O banco usa WAL e cria as tabelas que estiverem faltando na inicialização.

## Configuração inicial obrigatória

Antes de liberar a agenda online, entre no painel e:

- Cadastre os barbeiros reais e, se quiser notificação direta, o WhatsApp de cada profissional.
- Defina a duração em minutos de cada serviço.
- Confira o expediente de cada dia.
- Configure bloqueios, intervalos e folgas.

Os serviços e preços iniciais são os informados pela Sabino. As durações dos serviços e os nomes dos profissionais não foram presumidos; sem esses dados, a agenda não oferece horários.

## Cancelamento pelo cliente

Após uma reserva pública, o site mostra um link individual de consulta/cancelamento. O link usa token aleatório; o banco armazena somente o hash. O cliente pode cancelar enquanto o atendimento estiver pendente ou confirmado e antes do horário começar. O cancelamento muda o status no banco e libera o horário.

Esse link é pessoal. Não deve ser publicado em redes sociais ou enviado a terceiros.

## Contas e permissões do painel

- A primeira conta criada no primeiro acesso recebe a classificação **Dono**.
- O botão **Fazer registro** cria uma solicitação pendente, não uma conta ativa.
- Somente o dono pode aprovar/rejeitar solicitações. Toda conta aprovada recebe a classificação **Barbeiro**.
- O dono pode excluir contas de barbeiro. A exclusão bloqueia o login, encerra sessões e invalida as credenciais, preservando o histórico de atividades.
- Um barbeiro pode excluir a própria conta após confirmar a senha.
- O dono não pode excluir a própria conta diretamente. Para transferir a posse, escolhe um barbeiro ativo e confirma a senha; a nova conta vira Dono e a conta anterior é desativada e perde todas as sessões na mesma transação.
- Só pode existir um Dono ativo. A tela de contas e as rotas de aprovação/transferência são protegidas no servidor, não apenas escondidas na interface.

## Notificação automática pelo WhatsApp

A integração usa a WhatsApp Business Cloud API oficial. Ela permanece inativa até que as credenciais estejam configuradas.

1. Copie `.env.example` para `.env`.
2. Preencha `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_ACCESS_TOKEN` e `WHATSAPP_GRAPH_API_VERSION` com os dados da conta da Meta. `WHATSAPP_NOTIFICATION_TO` é opcional e serve como destinatário alternativo.
3. Crie e aprove no WhatsApp Manager um modelo de mensagem (template) para notificação de novo agendamento.
4. Informe o nome exato em `WHATSAPP_BOOKING_TEMPLATE` e o idioma do modelo em `WHATSAPP_TEMPLATE_LANGUAGE`.

O corpo do modelo deve ter seis variáveis de texto, nesta ordem: cliente, WhatsApp do cliente, serviço, profissional, data e horário. O sistema envia primeiro para o WhatsApp cadastrado no profissional escolhido. `WHATSAPP_NOTIFICATION_TO` é apenas um destinatário alternativo caso esse profissional não tenha número cadastrado. Use o código do país e DDD, somente dígitos. Não use o número remetente como destinatário.

Sem as credenciais da Meta, o modelo aprovado ou um número de destino cadastrado, a reserva funciona normalmente, mas não é enviada notificação automática. Se a Meta recusar ou não aceitar a mensagem, a reserva continua registrada e pode ser consultada no painel.

Não coloque o token de acesso no frontend. O arquivo `.env` é ignorado pelo Git; nunca compartilhe esse arquivo.

## Mensalidades

Os planos começam vazios. Novos planos ativos aparecem no site após o cadastro no painel.


## Testes

Execute `npm test` para testar a validação de datas, horários, duração e conflitos. O teste integrado de criação/cancelamento pode ser feito com banco temporário, sem inserir dados fictícios no banco real.
Agendamentos novos são confirmados automaticamente. O botão Apagar cancela a reserva, libera o horário e mantém o histórico. O filtro Agendamentos ativos omite cancelamentos; o calendário permite concluir atendimentos passados. O telefone do cliente abre uma conversa no WhatsApp.
