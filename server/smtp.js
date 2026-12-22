const nodemailer = require('nodemailer');
const settings = require('./settings');

async function getTransport(store) {
  const cfg = await settings.getSmtpConfig(store);
  if (!(await settings.isSmtpConfigured(store))) {
    throw new Error('Outbound mail (SMTP) is not configured in Settings');
  }
  return nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: !!cfg.secure,
    auth: { user: cfg.user, pass: cfg.password }
  });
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
    text: mail.body
  });
  return { messageId: info.messageId, accepted: info.accepted || [] };
}

async function sendComplaintMail(store, mail) {
  return sendMail(store, mail);
}

module.exports = { sendComplaintMail, sendMail, getTransport };