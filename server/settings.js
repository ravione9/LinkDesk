// App configuration stored in app_settings (not .env).
const crypto = require('crypto');

let cache = null;

function invalidate() {
  cache = null;
}

function parseJson(raw, fallback) {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw);
  } catch (e) {
    return fallback;
  }
}

async function load(store) {
  if (cache) return cache;
  const [sessionSecret, baseUrl, cookieSecure, gmailRaw, oidcRaw, smtpRaw] = await Promise.all([
    store.getSetting('sessionSecret'),
    store.getSetting('baseUrl'),
    store.getSetting('cookieSecure'),
    store.getSetting('gmailConfig'),
    store.getSetting('oidcConfig'),
    store.getSetting('smtpConfig')
  ]);
  const opsRaw = await store.getSetting('opsConfig');
  cache = {
    sessionSecret: sessionSecret || null,
    baseUrl: (baseUrl || '').trim() || null,
    cookieSecure: cookieSecure === 'true',
    ops: parseJson(opsRaw, { slaTargetHours: 4, bccGmailOnSend: true }),
    gmail: parseJson(gmailRaw, { clientId: '', clientSecret: '' }),
    smtp: parseJson(smtpRaw, {
      host: '', port: 587, secure: false, user: '', password: '', fromEmail: '', fromName: 'Network Ops', imapHost: '',
      defaultCc: '', ccDirectory: []
    }),
    oidc: parseJson(oidcRaw, {
      issuerUrl: '',
      clientId: '',
      clientSecret: '',
      allowedDomain: '',
      buttonLabel: 'Sign in with company SSO'
    })
  };
  return cache;
}

async function ensureSessionSecret(store) {
  const cfg = await load(store);
  if (cfg.sessionSecret) return cfg.sessionSecret;
  const secret = crypto.randomBytes(48).toString('base64');
  await store.setSetting('sessionSecret', secret);
  invalidate();
  return secret;
}

async function needsSetup(store) {
  return (await store.countUsers()) === 0;
}

async function getBaseUrl(store) {
  const cfg = await load(store);
  return cfg.baseUrl || 'http://localhost:3015';
}

async function getCookieSecure(store) {
  return (await load(store)).cookieSecure;
}

async function getGmailConfig(store) {
  return (await load(store)).gmail;
}

async function isGmailConfigured(store) {
  const g = await getGmailConfig(store);
  return !!(String(g.clientId || '').trim() && String(g.clientSecret || '').trim());
}

async function getSmtpConfig(store) {
  const s = (await load(store)).smtp;
  return {
    ...s,
    port: Number(s.port) || 587,
    secure: !!s.secure
  };
}

async function isSmtpConfigured(store) {
  const s = await getSmtpConfig(store);
  return !!(String(s.host || '').trim() && String(s.user || '').trim()
    && String(s.password || '').trim() && String(s.fromEmail || '').trim());
}

async function getOidcConfig(store) {
  return (await load(store)).oidc;
}

async function isOidcConfigured(store) {
  const o = await getOidcConfig(store);
  return !!(String(o.issuerUrl || '').trim() && String(o.clientId || '').trim() && String(o.clientSecret || '').trim());
}

function gmailRedirectUri(baseUrl) {
  return `${String(baseUrl || '').replace(/\/$/, '')}/api/gmail/callback`;
}

function oidcRedirectUri(baseUrl) {
  return `${String(baseUrl || '').replace(/\/$/, '')}/api/auth/oidc/callback`;
}

function maskSecret(value) {
  const v = String(value || '');
  if (!v) return '';
  if (v.length <= 4) return '••••';
  return v.slice(0, 2) + '••••' + v.slice(-2);
}

async function getAuthPublicConfig(store) {
  const baseUrl = await getBaseUrl(store);
  const oidc = await getOidcConfig(store);
  const oidcOn = await isOidcConfigured(store);
  return {
    oidcEnabled: oidcOn,
    oidcLabel: oidc.buttonLabel || 'Sign in with company SSO',
    gmailConfigured: await isGmailConfigured(store),
    smtpConfigured: await isSmtpConfigured(store),
    baseUrl,
    gmailRedirectUri: gmailRedirectUri(baseUrl),
    oidcRedirectUri: oidcRedirectUri(baseUrl)
  };
}

async function getOpsConfig(store) {
  const ops = (await load(store)).ops || {};
  return {
    slaTargetHours: Math.max(1, Math.min(168, Number(ops.slaTargetHours) || 4)),
    bccGmailOnSend: ops.bccGmailOnSend !== false
  };
}

async function saveOpsSettings(store, patch) {
  const current = await getOpsConfig(store);
  const next = {
    slaTargetHours: patch.slaTargetHours !== undefined
      ? Math.max(1, Math.min(168, Number(patch.slaTargetHours) || current.slaTargetHours))
      : current.slaTargetHours,
    bccGmailOnSend: patch.bccGmailOnSend !== undefined ? !!patch.bccGmailOnSend : current.bccGmailOnSend
  };
  await store.setSetting('opsConfig', JSON.stringify(next));
  invalidate();
}

async function getAdminSettings(store) {
  const baseUrl = await getBaseUrl(store);
  const gmail = await getGmailConfig(store);
  const oidc = await getOidcConfig(store);
  return {
    baseUrl,
    cookieSecure: await getCookieSecure(store),
    ops: await getOpsConfig(store),
    smtp: await smtpAdminView(store),
    gmail: {
      clientId: gmail.clientId || '',
      clientSecretSet: !!gmail.clientSecret,
      clientSecretHint: maskSecret(gmail.clientSecret),
      redirectUri: gmailRedirectUri(baseUrl),
      configured: await isGmailConfigured(store)
    },
    oidc: {
      issuerUrl: oidc.issuerUrl || '',
      clientId: oidc.clientId || '',
      clientSecretSet: !!oidc.clientSecret,
      clientSecretHint: maskSecret(oidc.clientSecret),
      allowedDomain: oidc.allowedDomain || '',
      buttonLabel: oidc.buttonLabel || 'Sign in with company SSO',
      redirectUri: oidcRedirectUri(baseUrl),
      configured: await isOidcConfigured(store)
    }
  };
}

async function saveAppSettings(store, { baseUrl, cookieSecure }) {
  if (baseUrl !== undefined) {
    const url = String(baseUrl || '').trim().replace(/\/$/, '');
    if (!/^https?:\/\/.+/i.test(url)) throw new Error('Base URL must start with http:// or https://');
    await store.setSetting('baseUrl', url);
  }
  if (cookieSecure !== undefined) {
    await store.setSetting('cookieSecure', cookieSecure ? 'true' : 'false');
  }
  invalidate();
}

async function smtpAdminView(store) {
  const s = await getSmtpConfig(store);
  const directory = Array.isArray(s.ccDirectory) ? s.ccDirectory : [];
  return {
    host: s.host || '',
    port: s.port || 587,
    secure: !!s.secure,
    user: s.user || '',
    passwordSet: !!s.password,
    passwordHint: maskSecret(s.password),
    fromEmail: s.fromEmail || '',
    fromName: s.fromName || '',
    imapHost: s.imapHost || '',
    defaultCc: s.defaultCc || '',
    ccDirectory: directory,
    configured: await isSmtpConfigured(store)
  };
}

async function getDefaultCcList(store) {
  const { parseEmails } = require('./mail-util');
  return parseEmails((await getSmtpConfig(store)).defaultCc);
}

async function getCcDirectory(store) {
  const s = await getSmtpConfig(store);
  const dir = Array.isArray(s.ccDirectory) ? s.ccDirectory : [];
  return dir.map((e) => String(e || '').trim().toLowerCase()).filter((e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e));
}

async function saveSmtpSettings(store, patch) {
  const current = await getSmtpConfig(store);
  const next = {
    host: patch.host !== undefined ? String(patch.host).trim() : current.host,
    port: patch.port !== undefined ? Number(patch.port) || 587 : current.port,
    secure: patch.secure !== undefined ? !!patch.secure : current.secure,
    user: patch.user !== undefined ? String(patch.user).trim() : current.user,
    password: patch.password !== undefined && String(patch.password).trim()
      ? String(patch.password).trim()
      : current.password,
    fromEmail: patch.fromEmail !== undefined ? String(patch.fromEmail).trim() : current.fromEmail,
    fromName: patch.fromName !== undefined ? String(patch.fromName).trim() : current.fromName,
    imapHost: patch.imapHost !== undefined ? String(patch.imapHost).trim() : current.imapHost,
    defaultCc: patch.defaultCc !== undefined ? String(patch.defaultCc).trim() : current.defaultCc,
    ccDirectory: patch.ccDirectory !== undefined
      ? (Array.isArray(patch.ccDirectory) ? patch.ccDirectory : String(patch.ccDirectory).split(/[,;\n]+/))
      : current.ccDirectory
  };
  next.ccDirectory = [...new Set(next.ccDirectory.map((e) => String(e || '').trim().toLowerCase()).filter(Boolean))];
  await store.setSetting('smtpConfig', JSON.stringify(next));
  invalidate();
}

async function saveGmailSettings(store, { clientId, clientSecret }) {
  const current = await getGmailConfig(store);
  const next = {
    clientId: clientId !== undefined ? String(clientId).trim() : current.clientId,
    clientSecret: clientSecret !== undefined && String(clientSecret).trim()
      ? String(clientSecret).trim()
      : current.clientSecret
  };
  await store.setSetting('gmailConfig', JSON.stringify(next));
  invalidate();
}

async function saveOidcSettings(store, patch) {
  const current = await getOidcConfig(store);
  const next = {
    issuerUrl: patch.issuerUrl !== undefined ? String(patch.issuerUrl).trim() : current.issuerUrl,
    clientId: patch.clientId !== undefined ? String(patch.clientId).trim() : current.clientId,
    clientSecret: patch.clientSecret !== undefined && String(patch.clientSecret).trim()
      ? String(patch.clientSecret).trim()
      : current.clientSecret,
    allowedDomain: patch.allowedDomain !== undefined ? String(patch.allowedDomain).trim() : current.allowedDomain,
    buttonLabel: patch.buttonLabel !== undefined ? String(patch.buttonLabel).trim() : current.buttonLabel
  };
  await store.setSetting('oidcConfig', JSON.stringify(next));
  invalidate();
}

module.exports = {
  invalidate,
  ensureSessionSecret,
  needsSetup,
  getBaseUrl,
  getCookieSecure,
  getGmailConfig,
  isGmailConfigured,
  getSmtpConfig,
  isSmtpConfigured,
  getDefaultCcList,
  getCcDirectory,
  getOidcConfig,
  isOidcConfigured,
  gmailRedirectUri,
  oidcRedirectUri,
  getAuthPublicConfig,
  getAdminSettings,
  saveAppSettings,
  saveSmtpSettings,
  saveGmailSettings,
  saveOidcSettings,
  getOpsConfig,
  saveOpsSettings
};