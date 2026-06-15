import crypto from 'node:crypto';
import express from 'express';
import QRCode from 'qrcode';
import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  Client,
  EmbedBuilder,
  GatewayIntentBits,
  ModalBuilder,
  PermissionFlagsBits,
  REST,
  Routes,
  SlashCommandBuilder,
  TextInputBuilder,
  TextInputStyle,
} from 'discord.js';
import { config } from './config.js';
import { createPixTransaction, getPixTransaction } from './cashinpay.js';

const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers],
});

const app = express();
const fulfillingOrders = new Set();

function brl(value) {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  }).format(value);
}

function cleanDigits(value) {
  return value.replace(/\D/g, '');
}

function makeOrderId(userId, amount) {
  const cents = Math.round(Number(amount) * 100);
  const nonce = crypto.randomBytes(4).toString('hex');
  return `rc_${userId}_${cents}_${Date.now()}_${nonce}`;
}

function parseOrderId(orderId) {
  const match = /^rc_(\d{17,20})_(\d{3,7})_(\d{13})_([a-f0-9]{8})$/.exec(orderId);
  if (!match) return null;

  return {
    discordUserId: match[1],
    expectedCents: Number(match[2]),
    createdAtMs: Number(match[3]),
  };
}

function panelComponents() {
  return [
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('buy_access')
        .setLabel('Comprar acesso')
        .setEmoji('💳')
        .setStyle(ButtonStyle.Success),
    ),
  ];
}

function paymentPanelEmbed() {
  return new EmbedBuilder()
    .setTitle(`💎 ${config.storeName}`)
    .setDescription([
      `Compre **${config.productName}** por **${brl(config.productPrice)}**.`,
      '',
      'O pagamento é feito por PIX. Quando a CashinPay confirmar, o cargo de cliente será entregue automaticamente.',
      '',
      'Clique em **Comprar acesso** para gerar seu PIX.',
    ].join('\n'))
    .setColor(0x2ecc71)
    .setFooter({ text: 'Pagamento processado pela CashinPay' });
}

async function sendLog(embed) {
  try {
    await waitForDiscordReady();
    const channel = await client.channels.fetch(config.logChannelId);
    if (channel?.isTextBased()) await channel.send({ embeds: [embed] });
  } catch (error) {
    console.error('Falha ao enviar log:', error);
  }
}

function waitForDiscordReady(timeoutMs = 30_000) {
  if (client.isReady()) return Promise.resolve();

  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      client.off('ready', onReady);
      reject(new Error('O Discord não ficou pronto a tempo.'));
    }, timeoutMs);

    function onReady() {
      clearTimeout(timeout);
      resolve();
    }

    client.once('ready', onReady);
  });
}

function getTransactionCents(transaction) {
  const cents = Number(transaction?.amount?.cents);
  if (Number.isInteger(cents)) return cents;

  const value = Number(transaction?.amount?.value);
  if (!Number.isFinite(value)) return NaN;
  return Math.round(value * 100);
}

async function verifyAndFulfill(orderId, source = 'webhook') {
  if (fulfillingOrders.has(orderId)) return { ok: true, duplicate: true };
  fulfillingOrders.add(orderId);

  try {
    const orderInfo = parseOrderId(orderId);
    if (!orderInfo) return { ok: false, reason: 'invalid_order_id' };

    const response = await getPixTransaction(orderId);
    const transaction = response.data;

    if (transaction?.status !== 'paid') {
      return { ok: false, reason: transaction?.status ?? 'unknown_status' };
    }

    const paidCents = getTransactionCents(transaction);
    if (!Number.isInteger(paidCents) || paidCents !== orderInfo.expectedCents) {
      await sendLog(
        new EmbedBuilder()
          .setTitle('🚨 Valor de pagamento divergente')
          .setDescription([
            `Pedido: \`${orderId}\``,
            `Esperado: ${brl(orderInfo.expectedCents / 100)}`,
            `Recebido: ${Number.isInteger(paidCents) ? brl(paidCents / 100) : 'inválido'}`,
          ].join('\n'))
          .setColor(0xe74c3c)
          .setTimestamp(),
      );
      return { ok: false, reason: 'amount_mismatch' };
    }

    await waitForDiscordReady();
    const guild = await client.guilds.fetch(config.guildId);
    const member = await guild.members.fetch(orderInfo.discordUserId).catch(() => null);

    if (!member) {
      await sendLog(
        new EmbedBuilder()
          .setTitle('⚠️ Pagamento confirmado, mas usuário não está no servidor')
          .setDescription(`Pedido: \`${orderId}\`\nUsuário: <@${orderInfo.discordUserId}>`)
          .setColor(0xf1c40f)
          .setTimestamp(),
      );
      return { ok: false, reason: 'member_not_found' };
    }

    const alreadyHadRole = member.roles.cache.has(config.clientRoleId);
    if (!alreadyHadRole) {
      await member.roles.add(
        config.clientRoleId,
        `Pagamento CashinPay confirmado: ${orderId}`,
      );
    }

    if (alreadyHadRole) {
      return { ok: true, duplicate: true, alreadyHadRole: true };
    }

    let dmDelivered = true;
    try {
      await member.send({
        embeds: [
          new EmbedBuilder()
            .setTitle('✅ Pagamento aprovado!')
            .setDescription([
              `Seu pagamento de **${brl(paidCents / 100)}** foi confirmado.`,
              '',
              `Você recebeu o cargo de cliente no servidor **${guild.name}** e seu acesso foi liberado.`,
              '',
              `Pedido: \`${orderId}\``,
            ].join('\n'))
            .setColor(0x2ecc71),
        ],
      });
    } catch {
      dmDelivered = false;
    }

    await sendLog(
      new EmbedBuilder()
        .setTitle('✅ Compra aprovada')
        .addFields(
          { name: 'Cliente', value: `<@${orderInfo.discordUserId}>`, inline: true },
          { name: 'Valor', value: brl(paidCents / 100), inline: true },
          { name: 'Pedido', value: `\`${orderId}\`` },
          { name: 'Origem', value: source, inline: true },
          { name: 'DM enviada', value: dmDelivered ? 'Sim' : 'Não', inline: true },
        )
        .setColor(0x2ecc71)
        .setTimestamp(),
    );

    return { ok: true, alreadyHadRole: false };
  } finally {
    fulfillingOrders.delete(orderId);
  }
}

const commands = [
  new SlashCommandBuilder()
    .setName('painel')
    .setDescription('Publica o painel de compra no canal configurado.'),
  new SlashCommandBuilder()
    .setName('aprovar')
    .setDescription('Libera manualmente um cliente, apenas para o proprietário.')
    .addUserOption((option) =>
      option.setName('usuario').setDescription('Usuário que receberá o cargo').setRequired(true),
    ),
].map((command) => command.toJSON());

async function registerCommands() {
  const rest = new REST({ version: '10' }).setToken(config.discordToken);
  await rest.put(Routes.applicationGuildCommands(config.applicationId, config.guildId), {
    body: commands,
  });
  console.log('Comandos do servidor registrados.');
}

client.once('ready', async () => {
  console.log(`Bot conectado como ${client.user.tag}`);

  try {
    const guild = await client.guilds.fetch(config.guildId);
    const me = await guild.members.fetchMe();
    const clientRole = await guild.roles.fetch(config.clientRoleId);

    if (!clientRole) {
      console.error('CLIENT_ROLE_ID não aponta para um cargo existente.');
    } else if (me.roles.highest.comparePositionTo(clientRole) <= 0) {
      console.error('O cargo do bot precisa ficar ACIMA do cargo de cliente.');
    }

    if (!me.permissions.has(PermissionFlagsBits.ManageRoles)) {
      console.error('O bot não possui a permissão Gerenciar cargos.');
    }
  } catch (error) {
    console.error('Falha ao validar servidor e cargos:', error);
  }
});

client.on('interactionCreate', async (interaction) => {
  try {
    if (interaction.isChatInputCommand()) {
      if (interaction.commandName === 'painel') {
        if (interaction.user.id !== config.ownerId) {
          await interaction.reply({
            content: 'Somente o proprietário pode usar este comando.',
            ephemeral: true,
          });
          return;
        }

        const channel = await client.channels.fetch(config.paymentChannelId);
        if (!channel?.isTextBased()) {
          await interaction.reply({
            content: 'O canal de pagamento configurado é inválido.',
            ephemeral: true,
          });
          return;
        }

        await channel.send({ embeds: [paymentPanelEmbed()], components: panelComponents() });
        await interaction.reply({
          content: `Painel publicado em <#${config.paymentChannelId}>.`,
          ephemeral: true,
        });
        return;
      }

      if (interaction.commandName === 'aprovar') {
        if (interaction.user.id !== config.ownerId) {
          await interaction.reply({
            content: 'Somente o proprietário pode usar este comando.',
            ephemeral: true,
          });
          return;
        }

        const target = interaction.options.getUser('usuario', true);
        await interaction.deferReply({ ephemeral: true });
        const guild = await client.guilds.fetch(config.guildId);
        const member = await guild.members.fetch(target.id);
        await member.roles.add(config.clientRoleId, `Liberação manual por ${interaction.user.tag}`);

        await sendLog(
          new EmbedBuilder()
            .setTitle('🛠️ Liberação manual')
            .setDescription(`${target} recebeu o cargo de cliente por ação de ${interaction.user}.`)
            .setColor(0x3498db)
            .setTimestamp(),
        );

        await interaction.editReply(`Cargo liberado para ${target}.`);
        return;
      }
    }

    if (interaction.isButton() && interaction.customId === 'buy_access') {
      const modal = new ModalBuilder()
        .setCustomId('payment_modal')
        .setTitle('Gerar pagamento PIX');

      modal.addComponents(
        new ActionRowBuilder().addComponents(
          new TextInputBuilder()
            .setCustomId('customer_name')
            .setLabel('Nome completo')
            .setStyle(TextInputStyle.Short)
            .setMinLength(3)
            .setMaxLength(100)
            .setRequired(true),
        ),
        new ActionRowBuilder().addComponents(
          new TextInputBuilder()
            .setCustomId('customer_email')
            .setLabel('E-mail')
            .setStyle(TextInputStyle.Short)
            .setMaxLength(150)
            .setRequired(true),
        ),
        new ActionRowBuilder().addComponents(
          new TextInputBuilder()
            .setCustomId('customer_phone')
            .setLabel('Telefone com DDD, somente números')
            .setStyle(TextInputStyle.Short)
            .setMinLength(10)
            .setMaxLength(13)
            .setRequired(true),
        ),
        new ActionRowBuilder().addComponents(
          new TextInputBuilder()
            .setCustomId('customer_document')
            .setLabel('CPF, somente números')
            .setStyle(TextInputStyle.Short)
            .setMinLength(11)
            .setMaxLength(11)
            .setRequired(true),
        ),
      );

      await interaction.showModal(modal);
      return;
    }

    if (interaction.isButton() && interaction.customId.startsWith('check_payment:')) {
      await interaction.deferReply({ ephemeral: true });
      const orderId = interaction.customId.slice('check_payment:'.length);
      const orderInfo = parseOrderId(orderId);

      if (!orderInfo || orderInfo.discordUserId !== interaction.user.id) {
        await interaction.editReply('Esse pagamento não pertence à sua conta.');
        return;
      }

      const result = await verifyAndFulfill(orderId, 'check_button');
      if (result.ok && result.alreadyHadRole) {
        await interaction.editReply('✅ O pagamento já foi confirmado e seu acesso já está liberado.');
      } else if (result.ok) {
        await interaction.editReply('✅ Pagamento confirmado! Seu acesso foi liberado.');
      } else if (result.reason === 'pending') {
        await interaction.editReply(
          '⏳ O PIX ainda consta como pendente. Se acabou de pagar, espere alguns segundos e tente novamente.',
        );
      } else if (result.reason === 'expired') {
        await interaction.editReply('⌛ O PIX expirou. Gere uma nova cobrança.');
      } else {
        await interaction.editReply(`Não foi possível confirmar. Status: ${result.reason}.`);
      }
      return;
    }

    if (interaction.isModalSubmit() && interaction.customId === 'payment_modal') {
      await interaction.deferReply({ ephemeral: true });

      const name = interaction.fields.getTextInputValue('customer_name').trim();
      const email = interaction.fields.getTextInputValue('customer_email').trim().toLowerCase();
      const phone = cleanDigits(interaction.fields.getTextInputValue('customer_phone'));
      const document = cleanDigits(interaction.fields.getTextInputValue('customer_document'));

      if (!/^\S+@\S+\.\S+$/.test(email)) {
        await interaction.editReply('Digite um e-mail válido.');
        return;
      }
      if (phone.length < 10 || phone.length > 13) {
        await interaction.editReply('O telefone deve ter entre 10 e 13 números.');
        return;
      }
      if (document.length !== 11) {
        await interaction.editReply('O CPF deve ter exatamente 11 números.');
        return;
      }

      const orderId = makeOrderId(interaction.user.id, config.productPrice);
      const apiResponse = await createPixTransaction({
        id: orderId,
        amount: config.productPrice,
        customer: { name, email, phone, document },
        description: `${config.productName} - Discord ${interaction.user.id}`,
      });

      const data = apiResponse.data;
      const pixCode = data?.pix?.copy_paste ?? data?.pix?.qrcode;
      if (!pixCode) {
        throw new Error('A CashinPay não retornou data.pix.qrcode nem data.pix.copy_paste.');
      }

      const qrBuffer = await QRCode.toBuffer(pixCode, {
        type: 'png',
        width: 700,
        margin: 2,
        errorCorrectionLevel: 'M',
      });
      const attachment = new AttachmentBuilder(qrBuffer, { name: 'pix.png' });

      const embed = new EmbedBuilder()
        .setTitle('💠 PIX gerado')
        .setDescription([
          `Valor: **${brl(config.productPrice)}**`,
          '',
          'Escaneie o QR Code ou copie o código abaixo:',
          '',
          `\`\`\`${pixCode}\`\`\``,
          '',
          'Depois de pagar, aguarde a liberação automática ou clique em **Já paguei**.',
        ].join('\n'))
        .setImage('attachment://pix.png')
        .setColor(0x3498db)
        .setFooter({ text: `Pedido: ${orderId}` });

      const checkRow = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(`check_payment:${orderId}`)
          .setLabel('Já paguei')
          .setEmoji('🔎')
          .setStyle(ButtonStyle.Primary),
      );

      await interaction.editReply({
        embeds: [embed],
        files: [attachment],
        components: [checkRow],
      });

      await sendLog(
        new EmbedBuilder()
          .setTitle('🧾 PIX criado')
          .addFields(
            { name: 'Cliente', value: `<@${interaction.user.id}>`, inline: true },
            { name: 'Valor', value: brl(config.productPrice), inline: true },
            { name: 'Pedido', value: `\`${orderId}\`` },
          )
          .setColor(0x3498db)
          .setTimestamp(),
      );
    }
  } catch (error) {
    console.error('Erro na interação:', error);
    const message = `Ocorreu um erro: ${error.message}`.slice(0, 1900);

    if (interaction.deferred || interaction.replied) {
      await interaction
        .editReply({ content: message, embeds: [], components: [], files: [] })
        .catch(() => null);
    } else if (interaction.isRepliable()) {
      await interaction.reply({ content: message, ephemeral: true }).catch(() => null);
    }
  }
});

function validWebhookSignature(rawBody, receivedSignature) {
  if (!config.cashinpayWebhookSecret.startsWith('whsec_')) return false;
  if (!receivedSignature || typeof receivedSignature !== 'string') return false;

  const expected = crypto
    .createHmac('sha256', config.cashinpayWebhookSecret)
    .update(rawBody)
    .digest('hex');

  const expectedBuffer = Buffer.from(expected, 'utf8');
  const receivedBuffer = Buffer.from(receivedSignature.trim(), 'utf8');
  if (expectedBuffer.length !== receivedBuffer.length) return false;
  return crypto.timingSafeEqual(expectedBuffer, receivedBuffer);
}

app.get('/', (_req, res) => {
  res.status(200).json({
    service: 'RC Imports CashinPay Bot',
    online: true,
    discordReady: client.isReady(),
    webhookConfigured: config.cashinpayWebhookSecret.startsWith('whsec_'),
    webhookPath: '/webhooks/cashinpay',
  });
});

app.get('/health', (_req, res) => {
  res.status(200).json({ ok: true, discordReady: client.isReady() });
});

app.post(
  '/webhooks/cashinpay',
  express.raw({ type: 'application/json', limit: '256kb' }),
  (req, res) => {
    if (!config.cashinpayWebhookSecret.startsWith('whsec_')) {
      res.status(503).json({ received: false, error: 'webhook_secret_not_configured' });
      return;
    }

    const signature = req.get('X-CashinPay-Signature');
    const rawBody = req.body;

    if (!Buffer.isBuffer(rawBody) || !validWebhookSignature(rawBody, signature)) {
      res.status(401).json({ received: false, error: 'invalid_signature' });
      return;
    }

    let event;
    try {
      event = JSON.parse(rawBody.toString('utf8'));
    } catch {
      res.status(400).json({ received: false, error: 'invalid_json' });
      return;
    }

    // Confirma rápido para a CashinPay e processa depois.
    res.status(200).json({ received: true });

    setImmediate(async () => {
      try {
        if (event.event === 'transaction.paid' && event.data?.id) {
          await verifyAndFulfill(String(event.data.id), 'webhook');
        }
      } catch (error) {
        console.error('Erro ao processar webhook:', error);
      }
    });
  },
);

const server = app.listen(config.port, '0.0.0.0', () => {
  console.log(`Servidor HTTP ativo na porta ${config.port}`);
  const baseUrl = config.publicUrl || 'https://SEU-SERVICO.onrender.com';
  console.log(`Webhook CashinPay: ${baseUrl}/webhooks/cashinpay`);
});

async function startDiscord() {
  await registerCommands();
  await client.login(config.discordToken);
}

startDiscord().catch((error) => {
  console.error('Não foi possível iniciar o Discord:', error);
  server.close(() => process.exit(1));
});

process.on('SIGTERM', () => {
  client.destroy();
  server.close(() => process.exit(0));
});
