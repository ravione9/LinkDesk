const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const session = require('express-session');
const MySQLStoreFactory = require('express-mysql-session');
const rateLimit = require('express-rate-limit');
const { config } = require('./db');
const settings = require('./settings');

function sessionMiddleware({ sessionSecret, cookieSecure }) {
  const MySQLStore = MySQLStoreFactory(session);
  const dbConfig = config();
  const store = new MySQLStore({
    host: dbConfig.host,
    port: dbConfig.port,
    user: dbConfig.user,
    password: dbConfig.password,
    database: dbConfig.database,
    clearExpired: true,
    checkExpirationInterval: 15 * 60 * 1000,
    expiration: 7 * 24 * 60 * 60 * 1000
  });
  return session({
    key: 'linkdesk.sid',
    secret: sessionSecret,
    store,
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      secure: !!cookieSecure,
      maxAge: 7 * 24 * 60 * 60 * 1000
    }
  });
}

function requireUser(req, res, next) {
  if (!req.session || !req.session.userId) return res.status(401).json({ error: 'Not signed in' });
  next();
}
function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Not signed in' });
    if (!roles.includes(req.user.role)) return res.status(403).json({ error: 'You do not have permission for this' });
    next();
  };
}
const canWrite = requireRole('admin', 'operator');

function pkcePair() {
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
  return { codeVerifier, codeChallenge };
}

function saveSession(req) {
  return new Promise((resolve, reject) => {
    if (!req.session || typeof req.session.save !== 'function') return resolve();
    req.session.save((err) => (err ? reject(err) : resolve()));
  });
}

function mountAuth(app, store) {
  const loginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 30, standardHeaders: true, legacyHeaders: false });

  app.get('/api/auth/config', async (req, res) => {
    res.json(await settings.getAuthPublicConfig(store));
  });

  app.get('/api/auth/me', async (req, res) => {
    if (!req.session.userId) return res.status(401).json({ error: 'Not signed in' });
    const user = await store.getUser(req.session.userId);
    if (!user) return res.status(401).json({ error: 'Not signed in' });
    res.json({ user });
  });

  app.post('/api/auth/login', loginLimiter, async (req, res) => {
    if (await settings.needsSetup(store)) {
      return res.status(503).json({ error: 'Complete first-time setup before signing in' });
    }
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    if (!email || !password) return res.status(400).json({ error: 'Email and password are required' });
    const row = await store.findUserByEmailRaw(email);
    if (!row || !row.passwordHash || !bcrypt.compareSync(password, row.passwordHash)) {
      return res.status(401).json({ error: 'Wrong email or password' });
    }
    req.session.userId = row.id;
    res.json({ user: { id: row.id, email: row.email, name: row.name, role: row.role, authType: row.authType } });
  });

  app.post('/api/auth/logout', (req, res) => {
    req.session.destroy(() => res.json({ ok: true }));
  });

  app.get('/api/auth/oidc/login', async (req, res) => {
    if (!(await settings.isOidcConfigured(store))) return res.status(404).json({ error: 'SSO is not configured' });
    try {
      const oidc = await settings.getOidcConfig(store);
      const redirectUri = settings.oidcRedirectUri(await settings.getBaseUrl(store));
      const { Issuer } = require('openid-client');
      const issuer = await Issuer.discover(oidc.issuerUrl);
      const client = new issuer.Client({
        client_id: oidc.clientId,
        client_secret: oidc.clientSecret,
        redirect_uris: [redirectUri],
        response_types: ['code']
      });
      const state = crypto.randomBytes(16).toString('hex');
      const nonce = crypto.randomBytes(16).toString('hex');
      const { codeVerifier, codeChallenge } = pkcePair();
      req.session.oidc = { state, nonce, codeVerifier };
      await saveSession(req);
      res.redirect(client.authorizationUrl({
        scope: 'openid email profile',
        state,
        nonce,
        code_challenge: codeChallenge,
        code_challenge_method: 'S256'
      }));
    } catch (err) {
      res.status(500).send('SSO discovery failed: ' + err.message);
    }
  });

  app.get('/api/auth/oidc/callback', async (req, res) => {
    try {
      if (req.query.error) {
        const detail = req.query.error_description || req.query.error;
        return res.status(400).send(`SSO sign-in was rejected by the identity provider: ${detail}`);
      }
      const oidc = await settings.getOidcConfig(store);
      const redirectUri = settings.oidcRedirectUri(await settings.getBaseUrl(store));
      const { Issuer } = require('openid-client');
      const issuer = await Issuer.discover(oidc.issuerUrl);
      const client = new issuer.Client({
        client_id: oidc.clientId,
        client_secret: oidc.clientSecret,
        redirect_uris: [redirectUri],
        response_types: ['code']
      });
      const params = client.callbackParams(req);
      if (params.error) {
        const detail = params.error_description || params.error;
        return res.status(400).send(`SSO sign-in was rejected by the identity provider: ${detail}`);
      }
      const pending = req.session.oidc;
      if (!pending || !pending.state) {
        const secure = await settings.getCookieSecure(store);
        const hint = secure
          ? ' This site is set to secure cookies. Open LinkDesk with HTTPS, or turn off Secure session cookies in Settings while you use HTTP.'
          : ' Start sign-in again from the LinkDesk login page.';
        return res.status(400).send(`SSO sign-in failed: the login session was not kept.${hint}`);
      }
      const checks = { state: pending.state, nonce: pending.nonce };
      if (pending.codeVerifier) checks.code_verifier = pending.codeVerifier;
      const tokenSet = await client.callback(redirectUri, params, checks);
      delete req.session.oidc;
      let claims = tokenSet.claims();
      if (!claims.email && tokenSet.access_token) {
        try { claims = await client.userinfo(tokenSet); } catch (e) { /* claims may already have email */ }
      }
      const email = String(claims.email || '').trim().toLowerCase();
      if (!email) return res.status(400).send('Your identity provider did not return an email address.');
      const allowed = (oidc.allowedDomain || '').trim().toLowerCase();
      if (allowed && !email.endsWith('@' + allowed)) {
        return res.status(403).send(`Sign-in is restricted to @${allowed} accounts.`);
      }
      let user = await store.findUserByEmail(email);
      if (!user) {
        user = await store.createUser({
          email,
          name: claims.name || claims.preferred_username || email,
          role: 'operator',
          authType: 'oidc'
        });
      }
      req.session.userId = user.id;
      res.redirect('/');
    } catch (err) {
      res.status(500).send('SSO sign-in failed: ' + err.message);
    }
  });

  app.get('/api/users', requireUser, requireRole('admin'), async (req, res) => {
    res.json({ users: await store.listUsers() });
  });

  app.post('/api/users', requireUser, requireRole('admin'), async (req, res) => {
    const { email, name, role, password } = req.body || {};
    const normalized = String(email || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) return res.status(400).json({ error: 'A valid email is required' });
    if (!['admin', 'operator', 'viewer'].includes(role)) return res.status(400).json({ error: 'Role must be admin, operator or viewer' });
    if (!password || String(password).length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters' });
    if (await store.findUserByEmail(normalized)) return res.status(409).json({ error: 'A user with that email already exists' });
    const user = await store.createUser({
      email: normalized,
      name: String(name || '').trim(),
      role,
      passwordHash: bcrypt.hashSync(String(password), 10),
      authType: 'local'
    });
    res.status(201).json({ user });
  });

  app.patch('/api/users/:id', requireUser, requireRole('admin'), async (req, res) => {
    const id = Number(req.params.id);
    const patch = {};
    if (req.body?.name !== undefined) patch.name = String(req.body.name);
    if (req.body?.role !== undefined) {
      if (!['admin', 'operator', 'viewer'].includes(req.body.role)) return res.status(400).json({ error: 'Invalid role' });
      patch.role = req.body.role;
    }
    if (req.body?.password) {
      if (String(req.body.password).length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters' });
      patch.passwordHash = bcrypt.hashSync(String(req.body.password), 10);
    }
    res.json({ user: await store.updateUser(id, patch) });
  });

  app.delete('/api/users/:id', requireUser, requireRole('admin'), async (req, res) => {
    const id = Number(req.params.id);
    if (id === req.user.id) return res.status(400).json({ error: 'You cannot delete your own account' });
    await store.deleteUser(id);
    res.json({ ok: true });
  });
}

module.exports = { sessionMiddleware, requireUser, requireRole, canWrite, mountAuth };