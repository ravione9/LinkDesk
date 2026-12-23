const nodemailer = require('nodemailer');
const settings = require('./settings');

let cached = null;

function transportKey(cfg) {
  return [cfg.host, cfg.port, cfg.secure ? '1' : '0', cfg.user, cfg.password].join('\n');
}

async function getTransport(store) {
  const cfg = await settings.getSmtpConfig(store);
  if (!(await settings.isSmtpConfigured(store))) {
    throw new Error('Outbound mail (SMTP) is not configured in Settings');
  }
  const key = transportKey(cfg);
  if (cached && cached.key === key) return cached.transport;
  if (cached?.transport?.close) cached.transport.close();
  const transport = nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: !!cfg.secure,
    pool: true,
    maxConnections: 1,
    maxMessages: 100,
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 20000,
    auth: { user: cfg.user, pass: cfg.password }
  });
  cached = { key, transport };
  return transport;
}

function resolveFrom(cfg, mail) {
  if (mail.from?.email) {
    return mail.from.name ? `"${mail.from.name}" <${mail.from.email}>` : mail.from.email;
  }
  return cfg.fromName ? `"${cfg.fromName}" <${cfg.fromEmail}>` : cfg.fromEmail;
}

async function sendMail(store, mail) {
  const cfg = await settings.getSmtpConfig(store);
  const transport = await getTransport(store);
  const to = (mail.to || []).filter(Boolean);
  if (!to.length) throw new Error('At least one recipient (To) is required');
  const info = await transport.sendMail({
    from: resolveFrom(cfg, mail),
    to: to.join(', '),
    cc: (mail.cc || []).filter(Boolean).join(', ') || undefined,
    bcc: (mail.bcc || []).filter(Boolean).join(', ') || undefined,
    subject: mail.subject,
    text: mail.body,
    attachments: (mail.attachments || []).map((f) => ({
      filename: f.filename,
      content: f.data,
      contentType: f.mime
    }))
  });
  return { messageId: info.messageId, accepted: info.accepted || [] };
}

async function sendComplaintMail(store, mail) {
  return sendMail(store, mail);
}

module.exports = { sendComplaintMail, sendMail, getTransport };