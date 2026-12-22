const bcrypt = require('bcryptjs');
const settings = require('../settings');
const { reloadWebListeners, expectedListenerModes } = require('../listen');

module.exports = function mountSetup(app, store, { requireUser, requireRole }) {
  app.get('/api/setup/status', async (req, res) => {
    const needs = await settings.needsSetup(store);
    const hdr = (name) => (typeof req.get === 'function' ? req.get(name) : req.headers?.[name.toLowerCase()]);
    const proto = hdr('x-forwarded-proto') || req.protocol || 'http';
    const host = hdr('x-forwarded-host') || hdr('host') || 'localhost:3015';
    res.json({
      needsSetup: needs,
      suggestedBaseUrl: `${proto}://${host}`.replace(/\/$/, ''),
      auth: needs ? await settings.getAuthPublicConfig(store) : undefined
    });
  });

  app.post('/api/setup', async (req, res) => {
    if (!(await settings.needsSetup(store))) {
      return res.status(403).json({ error: 'Setup is already complete' });
    }
    const body = req.body || {};
    const email = String(body.admin?.email || '').trim().toLowerCase();
    const name = String(body.admin?.name || '').trim() || 'Administrator';
    const password = String(body.admin?.password || '');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ error: 'A valid administrator email is required' });
    }
    if (password.length < 8) {
      return res.status(400).json({ error: 'Administrator password must be at least 8 characters' });
    }

    const host = typeof req.get === 'function' ? req.get('host') : req.headers?.host;
    const baseUrl = String(body.baseUrl || '').trim() || `${req.protocol || 'http'}://${host || 'localhost:3015'}`.replace(/\/$/, '');
    try {
      await settings.saveAppSettings(store, { baseUrl, cookieSecure: baseUrl.startsWith('https://') });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }

    const user = await store.createUser({
      email,
      name,
      role: 'admin',
      authType: 'local',
      passwordHash: bcrypt.hashSync(password, 10)
    });

    req.session.userId = user.id;
    res.status(201).json({ user, settings: await settings.getAdminSettings(store) });
  });

  app.get('/api/settings', requireUser, requireRole('admin'), async (req, res) => {
    res.json({ settings: await settings.getAdminSettings(store) });
  });

  app.patch('/api/settings', requireUser, requireRole('admin'), async (req, res) => {
    const body = req.body || {};
    let listenersReloaded = null;
    let tlsReloadJob = null;
    try {
      if (body.app) await settings.saveAppSettings(store, body.app);
      if (body.smtp) await settings.saveSmtpSettings(store, body.smtp);
      if (body.gmail) await settings.saveGmailSettings(store, body.gmail);
      if (body.oidc) await settings.saveOidcSettings(store, body.oidc);
      if (body.ops) await settings.saveOpsSettings(store, body.ops);
      if (body.tls) {
        const previousTls = await settings.getTlsListenConfig(store);
        const previousRaw = await store.getSetting('tlsConfig');
        await settings.saveTlsSettings(store, body.tls);
        const newTls = await settings.getTlsListenConfig(store);
        listenersReloaded = expectedListenerModes(newTls);
        tlsReloadJob = { previousTls, previousRaw };
      }
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
    const out = {
      settings: await settings.getAdminSettings(store),
      listenersReloaded,
      listenersRestarting: !!tlsReloadJob
    };
    if (tlsReloadJob && typeof res.on === 'function') {
      const job = tlsReloadJob;
      res.on('finish', () => {
        setImmediate(() => {
          reloadWebListeners(store, job.previousTls).catch(async (reloadErr) => {
            console.error('[tls] Listener reload failed:', reloadErr.message || reloadErr);
            if (job.previousRaw != null) {
              await store.setSetting('tlsConfig', job.previousRaw);
              settings.invalidate();
            }
            try {
              await reloadWebListeners(store, job.previousTls);
            } catch (restoreErr) {
              console.error('[tls] Could not restore listeners:', restoreErr.message || restoreErr);
            }
          });
        });
      });
    }
    res.json(out);
  });
};