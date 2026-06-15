# RC Imports — bot PIX CashinPay no Render grátis

Bot em Node.js com:

- botão **Comprar acesso**;
- formulário de nome, e-mail, telefone e CPF;
- criação de PIX pela CashinPay;
- QR Code e Pix Copia e Cola;
- botão **Já paguei**;
- webhook HMAC-SHA256;
- cargo automático no Discord;
- mensagem no privado;
- canal de logs;
- comando `/painel`;
- comando `/aprovar` para liberação manual;
- funcionamento sem banco ou arquivo local.

## Segurança obrigatória

As credenciais que apareceram no chat não devem ser usadas:

1. Revogue a chave `sk_live_` antiga na CashinPay.
2. Crie primeiro uma chave nova `sk_test_`.
3. Em Discord Developer Portal → **Bot**, clique em **Reset Token** e gere um token novo.
4. Nunca coloque os segredos no GitHub, no código ou em prints.

Um valor que começa com `whsec_` é segredo de webhook e **não** é token do Discord.

## Por que esta versão não usa `orders.json`

O armazenamento local do Render gratuito é temporário. Esta versão coloca no `transaction_id` apenas os dados técnicos necessários para localizar o usuário e conferir o valor. Quando chega o webhook, o bot consulta novamente a CashinPay antes de entregar o cargo.

Nenhum CPF, e-mail ou telefone é colocado no `transaction_id`.

## 1. Ativar o bot no Discord

No Discord Developer Portal:

1. Abra a aplicação do bot.
2. Entre em **Bot**.
3. Ative **Server Members Intent**.
4. Gere um token novo em **Reset Token**.
5. Convide o bot com as permissões:
   - Ver canais;
   - Enviar mensagens;
   - Incorporar links;
   - Anexar arquivos;
   - Usar comandos de aplicativo;
   - Gerenciar cargos.
6. No servidor, coloque o cargo do bot acima do cargo de cliente.

## 2. Colocar o projeto no GitHub

1. Crie um repositório privado novo no GitHub.
2. Extraia este ZIP.
3. No repositório, clique em **Add file → Upload files**.
4. Envie todos os arquivos da pasta, incluindo `render.yaml`.
5. Confirme o upload.

Não envie um arquivo `.env` preenchido.

## 3. Publicar gratuitamente no Render

1. Crie ou entre na conta do Render.
2. Clique em **New → Blueprint**.
3. Conecte o repositório criado no GitHub.
4. O Render encontrará o arquivo `render.yaml`.
5. Preencha as variáveis secretas solicitadas:

### `DISCORD_BOT_TOKEN`

Cole o token novo gerado em Discord Developer Portal → Bot.

### `CASHINPAY_API_KEY`

Cole uma chave nova `sk_test_` para testar. Não use a chave que apareceu no chat.

### `CASHINPAY_WEBHOOK_SECRET`

Na primeira publicação, coloque temporariamente:

```text
PENDENTE
```

6. Clique em **Deploy Blueprint**.

Quando terminar, o Render mostrará uma URL parecida com:

```text
https://rc-imports-pix-bot.onrender.com
```

Abra essa URL. Deve aparecer um JSON com `online: true`.

## 4. Criar o webhook na CashinPay

No painel da CashinPay, crie um webhook usando:

```text
https://SEU-SERVICO.onrender.com/webhooks/cashinpay
```

Selecione pelo menos o evento:

```text
transaction.paid
```

Copie o segredo novo mostrado pela CashinPay. Ele deve começar com `whsec_`.

Depois, no Render:

1. Abra o serviço `rc-imports-pix-bot`.
2. Entre em **Environment**.
3. Edite `CASHINPAY_WEBHOOK_SECRET`.
4. Troque `PENDENTE` pelo segredo `whsec_...`.
5. Salve. O serviço será reiniciado.

## 5. Publicar o painel no Discord

No servidor, use:

```text
/painel
```

Apenas o usuário configurado em `BOT_OWNER_ID` consegue usar esse comando.

## 6. Testar

Use uma chave `sk_test_` primeiro.

1. Clique em **Comprar acesso**.
2. Preencha os dados.
3. Confira se aparece QR Code e Pix Copia e Cola.
4. Verifique os logs no Render e no canal do Discord.
5. Só depois dos testes gere uma chave `sk_live_` nova.

## Variáveis já configuradas no `render.yaml`

Os IDs abaixo já estão preenchidos:

- aplicação Discord;
- servidor;
- cargo do cliente;
- canal de pagamento;
- canal de logs;
- proprietário.

Os tokens e chaves não foram incluídos.

## Comandos locais

```bash
npm install
npm run check
npm start
```

## Endpoints

```text
GET  /
GET  /health
POST /webhooks/cashinpay
```

## Limitação do plano grátis

O Render pode suspender serviços gratuitos sem tráfego. A versão atual considera tráfego WebSocket na regra de inatividade, mas o plano gratuito continua indicado para testes e projetos pequenos. Para uma loja que não pode ficar offline, use posteriormente um plano pago ou uma VPS.
