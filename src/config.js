import 'dotenv/config';

const required = [
  'DISCORD_BOT_TOKEN',
  'DISCORD_APPLICATION_ID',
  'DISCORD_GUILD_ID',
  'CLIENT_ROLE_ID',
  'PAYMENT_CHANNEL_ID',
  'LOG_CHANNEL_ID',
  'BOT_OWNER_ID',
  'CASHINPAY_API_KEY',
];

const missing = required.filter((key) => !process.env[key]?.trim());
if (missing.length > 0) {
  throw new Error(`Variáveis ausentes: ${missing.join(', ')}`);
}

const discordToken = process.env.DISCORD_BOT_TOKEN.trim();
const cashinpayApiKey = process.env.CASHINPAY_API_KEY.trim();
const webhookSecret = process.env.CASHINPAY_WEBHOOK_SECRET?.trim() ?? '';

if (discordToken.startsWith('whsec_')) {
  throw new Error(
    'DISCORD_BOT_TOKEN começa com whsec_. Isso é segredo de webhook, não o token do Discord. Gere um token em Discord Developer Portal > Bot > Reset Token.',
  );
}

if (discordToken.startsWith('sk_')) {
  throw new Error('DISCORD_BOT_TOKEN parece ser uma chave de pagamento. Não misture as credenciais.');
}

if (!/^sk_(test|live)_/.test(cashinpayApiKey)) {
  throw new Error('CASHINPAY_API_KEY deve começar com sk_test_ ou sk_live_.');
}

const productPrice = Number(process.env.PRODUCT_PRICE ?? '23.50');
if (!Number.isFinite(productPrice) || productPrice < 5 || productPrice > 10000) {
  throw new Error('PRODUCT_PRICE deve ser um número entre 5 e 10000.');
}

if (!webhookSecret.startsWith('whsec_')) {
  console.warn(
    'AVISO: CASHINPAY_WEBHOOK_SECRET ainda não foi configurado. O bot inicia, mas recusará webhooks até você salvar o segredo real no Render.',
  );
}

export const config = Object.freeze({
  discordToken,
  applicationId: process.env.DISCORD_APPLICATION_ID.trim(),
  guildId: process.env.DISCORD_GUILD_ID.trim(),
  clientRoleId: process.env.CLIENT_ROLE_ID.trim(),
  paymentChannelId: process.env.PAYMENT_CHANNEL_ID.trim(),
  logChannelId: process.env.LOG_CHANNEL_ID.trim(),
  ownerId: process.env.BOT_OWNER_ID.trim(),
  cashinpayApiKey,
  cashinpayWebhookSecret: webhookSecret,
  publicUrl: (
    process.env.PUBLIC_URL?.trim() ||
    process.env.RENDER_EXTERNAL_URL?.trim() ||
    ''
  ).replace(/\/$/, ''),
  port: Number(process.env.PORT ?? 10000),
  productName: process.env.PRODUCT_NAME?.trim() || 'Acesso RC Imports',
  productPrice,
  storeName: process.env.STORE_NAME?.trim() || 'RC Imports',
});
