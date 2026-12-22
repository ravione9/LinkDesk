// App configuration stored in app_settings (not .env).
const crypto = require('crypto');
const { validateTlsPair, certSummary, normalizePem } = require('./tls-util');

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
  const [sessionSecret, baseUrl, cookieSecure, gmailRaw, oidcRaw, smtpRaw, tlsRaw] = await Promise.all([
    store.getSetting('sessionSecret'),
    store.getSetting('baseUrl'),
    store.getSetting('cookieSecure'),
    store.getSetting('gmailConfig'),
    store.getSetting('oidcConfig'),
    store.getSetting('smtpConfig'),
    store.getSetting('tlsConfig')
  ]);
  const opsRaw = await store.getSetting('opsConfig');
  cache = {
    sessionSecret: sessionSecret || null,
    baseUrl: (baseUrl || '').trim() || null,
    cookieSecure: cookieSecure === 'true',
    ops: parseJson(opsRaw, { slaTargetHours: 4, bccGmailOnSend: true }),
    gmail: parseJson(gmailRaw, {
      authMode: 'oauth',
      clientId: '',
      clientSecret: '',
      serviceAccountKey: '',
      impersonateMailboxes: []
    }),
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
    }),
    tls: parseJson(tlsRaw, {
      httpEnabled: true,
      httpsEnabled: false,
      httpPort: null,
      httpsPort: null,
      redirectHttpToHttps: false,
      certPem: '',
      keyPem: ''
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

function parseServiceAccountJson(raw) {
  if (!raw) return null;
  try {
    const j = typeof raw === 'object' ? raw : JSON.parse(String(raw));
    const email = String(j.client_email || '').trim();
    let key = String(j.private_key || '').trim();
    if (key.includes('\\n')) key = key.replace(/\\n/g, '\n');
    if (!email || !key) return null;
    return {
      client_email: email,
      private_key: key,
      client_id: String(j.client_id || '').trim()
    };
  } catch (e) {
    return null;
  }
}

const GMAIL_READ_SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';
const GMAIL_COMPOSE_SCOPE = 'https://www.googleapis.com/auth/gmail.compose';

function normalizeMailboxList(list) {
  const src = Array.isArray(list) ? list : String(list || '').split(/[,;\n]+/);
  return [...new Set(src.map((e) => String(e || '').trim().toLowerCase()).filter((e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)))];
}

async function getGmailConfig(store) {
  const g = (await load(store)).gmail || {};
  return {
    authMode: g.authMode === 'service_account' ? 'service_account' : 'oauth',
    clientId: String(g.clientId || '').trim(),
    clientSecret: String(g.clientSecret || '').trim(),
    serviceAccountKey: String(g.serviceAccountKey || '').trim(),
    impersonateMailboxes: normalizeMailboxList(g.impersonateMailboxes || [])
  };
}

async function isGmailConfigured(store) {
  const g = await getGmailConfig(store);
  if (g.authMode === 'service_account') {
    return !!(parseServiceAccountJson(g.serviceAccountKey) && g.impersonateMailboxes.length);
  }
  return !!(g.clientId && g.clientSecret);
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

function clampPort(n, fallback) {
  const p = Number(n);
  if (!Number.isFinite(p) || p < 1 || p > 65535) return fallback;
  return Math.floor(p);
}

function envPort(name, fallback) {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n >= 1 && n <= 65535 ? Math.floor(n) : fallback;
}

/** In Docker, bind PORT / HTTPS_PORT from env; DB ports are the public/redirect ports users browse to. */
function useEnvListenPorts() {
  if (process.env.LINKDESK_TRUST_DB_PORTS === '1' || process.env.LINKDESK_TRUST_DB_PORTS === 'true') {
    return false;
  }
  if (process.env.LINKDESK_USE_ENV_PORTS === '0' || process.env.LINKDESK_USE_ENV_PORTS === 'false') {
    return false;
  }
  return process.env.NODE_ENV === 'production'
    || process.env.LINKDESK_USE_ENV_PORTS === '1'
    || process.env.LINKDESK_USE_ENV_PORTS === 'true';
}

async function getTlsConfig(store) {
  const t = (await load(store)).tls || {};
  return {
    httpEnabled: t.httpEnabled !== false,
    httpsEnabled: !!t.httpsEnabled,
    httpPort: t.httpPort != null ? clampPort(t.httpPort, null) : null,
    httpsPort: t.httpsPort != null ? clampPort(t.httpsPort, null) : null,
    redirectHttpToHttps: !!t.redirectHttpToHttps,
    certPem: normalizePem(t.certPem),
    keyPem: normalizePem(t.keyPem)
  };
}

async function getTlsListenConfig(store) {
  const t = await getTlsConfig(store);
  const envHttp = envPort('PORT', 3015);
  const envHttps = envPort('HTTPS_PORT', 3443);
  const dbHttp = t.httpPort != null ? t.httpPort : envHttp;
  const dbHttps = t.httpsPort != null ? t.httpsPort : envHttps;
  const envBind = useEnvListenPorts();
  const httpPort = envBind ? envHttp : dbHttp;
  const httpsPort = envBind ? envHttps : dbHttps;
  const redirectHttpsPort = dbHttps;
  return { ...t, httpPort, httpsPort, redirectHttpsPort, envBindPorts: envBind };
}

async function tlsAdminView(store) {
  const t = await getTlsConfig(store);
  const listen = await getTlsListenConfig(store);
  const hasCert = !!t.certPem;
  const hasKey = !!t.keyPem;
  const dbHttp = t.httpPort != null ? t.httpPort : listen.httpPort;
  const dbHttps = t.httpsPort != null ? t.httpsPort : listen.httpsPort;
  return {
    httpEnabled: t.httpEnabled,
    httpsEnabled: t.httpsEnabled,
    httpPort: dbHttp,
    httpsPort: dbHttps,
    listenHttpPort: listen.httpPort,
    listenHttpsPort: listen.httpsPort,
    envBindPorts: listen.envBindPorts,
    redirectHttpToHttps: t.redirectHttpToHttps,
    certSet: hasCert,
    keySet: hasKey,
    certHint: hasCert ? certSummary(t.certPem) : '',
    configured: t.httpsEnabled && hasCert && hasKey,
    restartNote: listen.envBindPorts
      ? 'In Docker, the app binds to PORT and HTTPS_PORT from the container environment. The HTTPS port below is the public URL / redirect port (e.g. 443 with compose mapping 443:3443).'
      : 'Saving HTTP/HTTPS settings automatically reloads listeners. Ensure Docker/firewall maps the ports you set here.'
  };
}

async function saveTlsSettings(store, patch) {
  const current = await getTlsConfig(store);
  let certPem = patch.certPem !== undefined ? normalizePem(patch.certPem) : current.certPem;
  let keyPem = patch.keyPem !== undefined ? normalizePem(patch.keyPem) : current.keyPem;
  const next = {
    httpEnabled: patch.httpEnabled !== undefined ? !!patch.httpEnabled : current.httpEnabled,
    httpsEnabled: patch.httpsEnabled !== undefined ? !!patch.httpsEnabled : current.httpsEnabled,
    httpPort: patch.httpPort !== undefined && patch.httpPort !== ''
      ? clampPort(patch.httpPort, current.httpPort || Number(process.env.PORT || 3015))
      : current.httpPort,
    httpsPort: patch.httpsPort !== undefined && patch.httpsPort !== ''
      ? clampPort(patch.httpsPort, current.httpsPort || Number(process.env.HTTPS_PORT || 3443))
      : current.httpsPort,
    redirectHttpToHttps: patch.redirectHttpToHttps !== undefined
      ? !!patch.redirectHttpToHttps
      : current.redirectHttpToHttps,
    certPem,
    keyPem
  };
  if (!next.httpEnabled && !next.httpsEnabled) {
    throw new Error('Enable at least HTTP or HTTPS');
  }
  if (next.httpsEnabled) {
    if (!certPem || !keyPem) {
      throw new Error('HTTPS requires both certificate and private key. If you change the certificate, paste the matching key again (not only the cert).');
    }
    validateTlsPair(certPem, keyPem);
  } else if (certPem && keyPem) {
    validateTlsPair(certPem, keyPem);
  }
  await store.setSetting('tlsConfig', JSON.stringify(next));
  invalidate();
}

async function getAdminSettings(store) {
  const baseUrl = await getBaseUrl(store);
  const oidc = await getOidcConfig(store);
  return {
    baseUrl,
    cookieSecure: await getCookieSecure(store),
    ops: await getOpsConfig(store),
    tls: await tlsAdminView(store),
    smtp: await smtpAdminView(store),
    gmail: await gmailAdminView(store, baseUrl),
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

async function gmailAdminView(store, baseUrl) {
  const gmail = await getGmailConfig(store);
  const sa = parseServiceAccountJson(gmail.serviceAccountKey);
  return {
    authMode: gmail.authMode,
    clientId: gmail.clientId || '',
    clientSecretSet: !!gmail.clientSecret,
    clientSecretHint: maskSecret(gmail.clientSecret),
    redirectUri: gmailRedirectUri(baseUrl),
    configured: await isGmailConfigured(store),
    serviceAccountSet: !!sa,
    serviceAccountEmail: sa?.client_email || '',
    delegationClientId: sa?.client_id || '',
    delegationScope: GMAIL_READ_SCOPE,
    delegationScopes: [GMAIL_READ_SCOPE, GMAIL_COMPOSE_SCOPE],
    impersonateMailboxes: gmail.impersonateMailboxes || []
  };
}

async function saveGmailSettings(store, patch) {
  const current = await getGmailConfig(store);
  const next = {
    authMode: patch.authMode === 'service_account' ? 'service_account'
      : (patch.authMode === 'oauth' ? 'oauth' : current.authMode),
    clientId: patch.clientId !== undefined ? String(patch.clientId).trim() : current.clientId,
    clientSecret: patch.clientSecret !== undefined && String(patch.clientSecret).trim()
      ? String(patch.clientSecret).trim()
      : current.clientSecret,
    serviceAccountKey: patch.serviceAccountKey !== undefined && String(patch.serviceAccountKey).trim()
      ? String(patch.serviceAccountKey).trim()
      : current.serviceAccountKey,
    impersonateMailboxes: patch.impersonateMailboxes !== undefined
      ? normalizeMailboxList(patch.impersonateMailboxes)
      : current.impersonateMailboxes
  };
  if (next.authMode === 'service_account') {
    if (!parseServiceAccountJson(next.serviceAccountKey)) {
      throw new Error('Paste the full Google service account JSON (client_email + private_key)');
    }
    if (!next.impersonateMailboxes.length) {
      throw new Error('Add at least one Workspace mailbox email to impersonate');
    }
  } else if (!next.clientId || !next.clientSecret) {
    throw new Error('OAuth mode requires Client ID and Client secret');
  }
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
  saveOpsSettings,
  getTlsConfig,
  getTlsListenConfig,
  saveTlsSettings,
  tlsAdminView,
  parseServiceAccountJson,
  normalizeMailboxList,
  GMAIL_READ_SCOPE,
  GMAIL_COMPOSE_SCOPE,
  gmailAdminView
};