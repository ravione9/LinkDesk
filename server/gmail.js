const { google } = require('googleapis');
const settings = require('./settings');
const { gmailSearchQuery, freshMailText } = require('./mail-util');
const { formatIst } = require('./time');
const { extractGmailFiles, annotateMessages } = require('./mail-files');

const READ_SCOPE = settings.GMAIL_READ_SCOPE;
const COMPOSE_SCOPE = settings.GMAIL_COMPOSE_SCOPE;
const OAUTH_SCOPES = [READ_SCOPE, COMPOSE_SCOPE];

function explainGoogleAuthError(err, scope) {
  const data = err?.response?.data;
  const msg = String(data?.error_description || data?.error || err?.message || err || '');
  if (/unauthorized_client|invalid_grant|invalid_scope|not authorized/i.test(msg)) {
    const need = scope || READ_SCOPE;
    return `Service account cannot access that mailbox. In Google Admin → Security → Access and data control → API controls → Domain-wide delegation, add the numeric Client ID from the JSON (not the service-account email) with scope ${need}. The mailbox must be a user in that Workspace.`;
  }
  return msg || 'Gmail request failed';
}

async function oauthClient(store) {
  if (!(await settings.isGmailConfigured(store))) return null;
  const gmail = await settings.getGmailConfig(store);
  const baseUrl = await settings.getBaseUrl(store);
  return new google.auth.OAuth2(
    gmail.clientId,
    gmail.clientSecret,
    settings.gmailRedirectUri(baseUrl)
  );
}

async function usesServiceAccount(store) {
  const cfg = await settings.getGmailConfig(store);
  return cfg.authMode === 'service_account';
}

async function listMailboxes(store) {
  if (await usesServiceAccount(store)) {
    const cfg = await settings.getGmailConfig(store);
    return (cfg.impersonateMailboxes || []).map((email, i) => ({
      id: String(i + 1),
      email,
      authMode: 'service_account'
    }));
  }
  const raw = await store.getSetting('gmailMailboxes');
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length) return parsed;
    } catch (e) { /* migrate legacy */ }
  }
  const leg = await store.getSetting('gmailTokens');
  if (!leg) return [];
  try {
    const tokens = JSON.parse(leg);
    const email = (await store.getSetting('gmailEmail')) || 'connected';
    const boxes = [{ id: '1', email, tokens }];
    await store.setSetting('gmailMailboxes', JSON.stringify(boxes));
    return boxes;
  } catch (e) {
    return [];
  }
}

async function saveMailbox(store, email, tokens) {
  const boxes = await listMailboxes(store);
  const normalized = String(email || '').trim().toLowerCase();
  const idx = boxes.findIndex((b) => String(b.email || '').toLowerCase() === normalized);
  const row = {
    id: idx >= 0 ? boxes[idx].id : String(Date.now()),
    email: normalized || String(email || '').trim(),
    tokens
  };
  if (idx >= 0) boxes[idx] = { ...boxes[idx], ...row };
  else boxes.push(row);
  await store.setSetting('gmailMailboxes', JSON.stringify(boxes));
  if (boxes[0]?.email) await store.setSetting('gmailEmail', boxes[0].email);
  return boxes;
}

async function removeMailbox(store, email) {
  const normalized = String(email || '').trim().toLowerCase();
  const boxes = (await listMailboxes(store)).filter((b) => String(b.email).toLowerCase() !== normalized);
  await store.setSetting('gmailMailboxes', JSON.stringify(boxes));
  if (boxes[0]?.email) await store.setSetting('gmailEmail', boxes[0].email);
  return boxes;
}

async function authUrl(store, state) {
  if (await usesServiceAccount(store)) {
    throw new Error('Gmail uses a service account — OAuth connect is not required');
  }
  const client = await oauthClient(store);
  if (!client) throw new Error('Gmail API credentials are not configured');
  return client.generateAuthUrl({ access_type: 'offline', prompt: 'consent', scope: OAUTH_SCOPES, state });
}

async function exchangeCode(store, code) {
  const client = await oauthClient(store);
  if (!client) throw new Error('Gmail API credentials are not configured');
  const { tokens } = await client.getToken(code);
  return tokens;
}

async function loadTokens(store) {
  const boxes = await listMailboxes(store);
  return boxes.length ? boxes[0].tokens : null;
}

async function serviceAccountClient(store, impersonateEmail, scopes) {
  const cfg = await settings.getGmailConfig(store);
  const sa = settings.parseServiceAccountJson(cfg.serviceAccountKey);
  if (!sa) throw new Error('Service account key is not configured');
  const subject = String(impersonateEmail || '').trim().toLowerCase();
  if (!subject) throw new Error('Impersonation mailbox is required');
  const auth = new google.auth.JWT({
    email: sa.client_email,
    key: sa.private_key,
    scopes: scopes && scopes.length ? scopes : [READ_SCOPE],
    subject
  });
  return auth;
}

async function listGmailApiClients(store, scopes = [READ_SCOPE]) {
  const boxes = await listMailboxes(store);
  const clients = [];
  if (await usesServiceAccount(store)) {
    for (const box of boxes) {
      try {
        const auth = await serviceAccountClient(store, box.email, scopes);
        clients.push({
          email: String(box.email || '').toLowerCase(),
          gmail: google.gmail({ version: 'v1', auth })
        });
      } catch (err) {
        console.warn(`[gmail] Service account client for ${box.email}:`, err.message || err);
      }
    }
    return clients;
  }
  for (const box of boxes) {
    if (!box.tokens) continue;
    const auth = await oauthClient(store);
    if (!auth) continue;
    auth.setCredentials(box.tokens);
    auth.on('tokens', (fresh) => {
      saveMailbox(store, box.email, { ...box.tokens, ...fresh }).catch(() => {});
    });
    clients.push({
      email: String(box.email || '').toLowerCase(),
      gmail: google.gmail({ version: 'v1', auth })
    });
  }
  return clients;
}

function header(payload, name) {
  const h = (payload?.headers || []).find((x) => x.name.toLowerCase() === name.toLowerCase());
  return h ? h.value : '';
}
function decodeBody(data) {
  if (!data) return '';
  try { return Buffer.from(data.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'); } catch (e) { return ''; }
}
function extractText(payload) {
  if (!payload) return '';
  if (payload.mimeType === 'text/plain' && payload.body?.data) return decodeBody(payload.body.data);
  const parts = payload.parts || [];
  for (const p of parts) {
    const t = extractText(p);
    if (t) return t;
  }
  if (payload.mimeType === 'text/html' && payload.body?.data) {
    return decodeBody(payload.body.data).replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  }
  return '';
}

const INTERNAL_MAIL_DOMAINS = ['lenskart.com', 'lenskart.in', 'dealskart.com', 'dealskart.in'];

function senderEmail(fromAddr) {
  const raw = String(fromAddr || '');
  const bracket = raw.match(/<([^>]+)>/);
  const email = (bracket ? bracket[1] : raw).trim().toLowerCase();
  return email;
}

function isInternalMail(fromAddr) {
  const email = senderEmail(fromAddr);
  const at = email.lastIndexOf('@');
  if (at < 0) return false;
  const host = email.slice(at + 1);
  return INTERNAL_MAIL_DOMAINS.some((domain) => host === domain || host.endsWith(`.${domain}`));
}

function stamp(d) {
  if (!d) return 'unknown time';
  return formatIst(d);
}

function applyMailSummary(complaint, messages, prevInboundIds) {
  const inbound = messages.filter((m) => m.direction === 'inbound');
  const ispInbound = inbound.filter((m) => !isInternalMail(m.fromAddr));
  const outbound = messages.filter((m) => m.direction === 'outbound');
  const sorted = messages.slice().sort((a, b) => new Date(b.sentAt || 0) - new Date(a.sentAt || 0));
  const latest = sorted[0] || null;
  const latestIsIsp = !!(latest && latest.direction === 'inbound' && !isInternalMail(latest.fromAddr));
  let mailStatus = 'none';
  if (latestIsIsp) mailStatus = 'isp_replied';
  else if (outbound.length || inbound.length) mailStatus = 'awaiting_isp';

  let mailActivity = String(complaint.mailActivity || '').trim();
  const lines = [];
  for (const m of ispInbound) {
    if (prevInboundIds.has(m.gmailMessageId)) continue;
    const preview = (m.snippet || m.body || '').replace(/\s+/g, ' ').trim().slice(0, 240);
    lines.push(`[${stamp(m.sentAt)}] ISP (${m.fromAddr || 'unknown'}): ${preview}`);
  }
  if (lines.length) mailActivity = (mailActivity ? mailActivity + '\n' : '') + lines.join('\n');

  return {
    mailStatus,
    lastMailAt: latest?.sentAt || null,
    lastMailSnippet: (latest?.snippet || latest?.body || '').slice(0, 512),
    mailInboundCount: ispInbound.length,
    mailActivity,
    newInbound: lines.length
  };
}

async function deskSenderEmails(store) {
  const smtp = await settings.getSmtpConfig(store);
  const from = senderEmail(smtp.fromEmail);
  if (from) return new Set([from]);
  const boxes = await listMailboxes(store);
  const first = senderEmail(boxes[0]?.email);
  return new Set(first ? [first] : []);
}

async function collectThreads(store, complaint) {
  const clients = await listGmailApiClients(store);
  if (!clients.length) throw new Error('Gmail is not connected');
  const q = gmailSearchQuery(complaint);
  if (!q) throw new Error('Complaint has no trackable mail reference');
  const desk = await deskSenderEmails(store);

  const messagesById = new Map();
  const allThreadIds = new Set();
  if (complaint.gmailThreadId) allThreadIds.add(complaint.gmailThreadId);

  for (const { email: meEmail, gmail } of clients) {
    const threadIds = new Set();
    if (complaint.gmailThreadId) threadIds.add(complaint.gmailThreadId);
    let pageToken;
    do {
      const res = await gmail.users.messages.list({ userId: 'me', q, maxResults: 100, pageToken });
      for (const m of res.data.messages || []) if (m.threadId) threadIds.add(m.threadId);
      pageToken = res.data.nextPageToken;
    } while (pageToken && threadIds.size < 50);

    for (const threadId of threadIds) {
      allThreadIds.add(threadId);
      const thread = await gmail.users.threads.get({ userId: 'me', id: threadId, format: 'full' });
      for (const msg of thread.data.messages || []) {
        const from = header(msg.payload, 'From');
        const dateHeader = header(msg.payload, 'Date');
        const sentAt = msg.internalDate ? new Date(Number(msg.internalDate)) : (dateHeader ? new Date(dateHeader) : null);
        const fromEmail = senderEmail(from);
        const subject = header(msg.payload, 'Subject');
        const snippet = msg.snippet || '';
        const minute = sentAt && !isNaN(sentAt) ? sentAt.toISOString().slice(0, 16) : '';
        const dedupeKey = `${fromEmail}|${subject}|${minute}|${snippet.slice(0, 80)}`;
        if (messagesById.has(msg.id) || messagesById.has(dedupeKey)) continue;
        const row = {
          gmailMessageId: msg.id,
          threadId,
          fromAddr: from,
          toAddr: header(msg.payload, 'To'),
          ccAddr: header(msg.payload, 'Cc'),
          subject,
          snippet: freshMailText(snippet),
          body: freshMailText(extractText(msg.payload).slice(0, 50000)),
          sentAt: sentAt && !isNaN(sentAt) ? sentAt.toISOString() : null,
          direction: fromEmail && desk.has(fromEmail) ? 'outbound' : 'inbound',
          mailbox: meEmail
        };
        try {
          row.files = await extractGmailFiles(gmail, msg.id, msg.payload);
        } catch (e) {
          row.files = [];
        }
        messagesById.set(msg.id, row);
        messagesById.set(dedupeKey, row);
      }
    }
  }

  const messages = [...new Map([...messagesById.values()].map((m) => [m.gmailMessageId, m])).values()];
  return { messages, threadIds: allThreadIds };
}

async function syncComplaint(store, complaint) {
  const prevMessages = await store.listMessages(complaint.id);
  const prevInboundIds = new Set(prevMessages.filter((m) => m.direction === 'inbound').map((m) => m.gmailMessageId));
  let messages;
  let threadIds;
  try {
    ({ messages, threadIds } = await collectThreads(store, complaint));
  } catch (err) {
    throw new Error(explainGoogleAuthError(err));
  }
  const firstThread = [...threadIds][0] || null;
  const pendingFiles = messages.map((m) => ({ id: m.gmailMessageId, files: m.files || [] }));
  const stored = await store.upsertMessages(complaint.id, messages.map((m) => {
    const copy = { ...m };
    delete copy.files;
    return copy;
  }));
  if (typeof store.saveAttachments === 'function') {
    for (const item of pendingFiles) {
      if (item.files.length) await store.saveAttachments(complaint.id, item.id, item.files);
    }
  }
  const summary = applyMailSummary(complaint, stored, prevInboundIds);
  await store.updateComplaint(complaint.id, {
    gmailThreadId: firstThread,
    gmailSyncedAt: new Date(),
    ...summary
  });
  return {
    messages: await annotateMessages(store, complaint.id, stored),
    threads: threadIds.size,
    mailStatus: summary.mailStatus,
    newInbound: summary.newInbound,
    lastMailSnippet: summary.lastMailSnippet,
    mailboxes: (await listMailboxes(store)).map((b) => b.email)
  };
}

function formatFromHeader(sender) {
  if (!sender?.email) return '';
  const name = String(sender.name || '').trim().replace(/"/g, '');
  const email = String(sender.email).trim();
  return name ? `"${name}" <${email}>` : email;
}

function wrapBase64(buf) {
  return buf.toString('base64').replace(/(.{76})/g, '$1\r\n');
}

function buildRawMessage({ from, to, cc, subject, body, attachments }) {
  const files = attachments || [];
  const lines = [];
  if (from) lines.push(`From: ${from}`);
  lines.push(`To: ${(to || []).filter(Boolean).join(', ')}`);
  const ccList = (cc || []).filter(Boolean);
  if (ccList.length) lines.push(`Cc: ${ccList.join(', ')}`);
  lines.push(`Subject: ${subject}`);
  lines.push('MIME-Version: 1.0');
  if (!files.length) {
    lines.push('Content-Type: text/plain; charset=UTF-8');
    lines.push('Content-Transfer-Encoding: 7bit');
    lines.push('');
    lines.push(String(body ?? ''));
    return Buffer.from(lines.join('\r\n'), 'utf8').toString('base64url');
  }
  const boundary = `linkdesk-${Date.now().toString(16)}`;
  lines.push(`Content-Type: multipart/mixed; boundary="${boundary}"`);
  lines.push('');
  lines.push(`--${boundary}`);
  lines.push('Content-Type: text/plain; charset=UTF-8');
  lines.push('Content-Transfer-Encoding: 7bit');
  lines.push('');
  lines.push(String(body ?? ''));
  for (const file of files) {
    lines.push(`--${boundary}`);
    lines.push(`Content-Type: ${file.mime}; name="${file.filename}"`);
    lines.push(`Content-Disposition: attachment; filename="${file.filename}"`);
    lines.push('Content-Transfer-Encoding: base64');
    lines.push('');
    lines.push(wrapBase64(file.data));
  }
  lines.push(`--${boundary}--`);
  return Buffer.from(lines.join('\r\n'), 'utf8').toString('base64url');
}

/** Create a Gmail draft (operator sends from Gmail UI). Requires gmail.compose scope. */
async function createDraft(store, mail, { mailboxEmail } = {}) {
  const clients = await listGmailApiClients(store, [COMPOSE_SCOPE]);
  if (!clients.length) throw new Error('Gmail is not connected — connect in Settings → Gmail');
  const prefer = String(mailboxEmail || mail.from?.email || '').trim().toLowerCase();
  let client = clients[0];
  if (prefer) {
    const hit = clients.find((c) => c.email === prefer);
    if (hit) client = hit;
  }
  const raw = buildRawMessage({
    from: formatFromHeader(mail.from),
    to: mail.to,
    cc: mail.cc,
    subject: mail.subject,
    body: mail.body,
    attachments: mail.attachments
  });
  let res;
  try {
    res = await client.gmail.users.drafts.create({
      userId: 'me',
      requestBody: { message: { raw } }
    });
  } catch (err) {
    throw new Error(explainGoogleAuthError(err, COMPOSE_SCOPE));
  }
  return {
    draftId: res.data.id,
    messageId: res.data.message?.id || null,
    mailbox: client.email
  };
}

async function syncOpenComplaints(store) {
  if (!(await settings.isGmailConfigured(store))) return { synced: 0, skipped: 'not_configured' };
  if (!(await listMailboxes(store)).length) return { synced: 0, skipped: 'not_connected' };
  const open = (await store.listComplaints()).filter((c) => c.status === 'open');
  let synced = 0;
  let newReplies = 0;
  for (const c of open) {
    try {
      const res = await syncComplaint(store, c);
      synced += 1;
      newReplies += res.newInbound || 0;
    } catch (e) { /* skip */ }
  }
  return { synced, newReplies, total: open.length };
}

module.exports = {
  authUrl,
  exchangeCode,
  loadTokens,
  listMailboxes,
  saveMailbox,
  removeMailbox,
  syncComplaint,
  syncOpenComplaints,
  createDraft,
  explainGoogleAuthError,
  isInternalMail
};