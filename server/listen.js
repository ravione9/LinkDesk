const http = require('http');
const https = require('https');
const express = require('express');
const { validateTlsPair, listenErrorMessage } = require('./tls-util');

/** @type {import('http').Server[]} */
let activeServers = [];
let boundApp = null;

function listenOn(server, port) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '0.0.0.0', () => {
      server.removeListener('error', reject);
      resolve(server);
    });
  });
}

async function listenHttp({ app, port, redirectToHttps }) {
  const handler = redirectToHttps
    ? createRedirectApp(redirectToHttps)
    : app;
  const server = http.createServer(handler);
  try {
    return await listenOn(server, port);
  } catch (err) {
    throw new Error(listenErrorMessage(err, port));
  }
}

async function listenHttps({ app, port, certPem, keyPem }) {
  const { cert, key } = validateTlsPair(certPem, keyPem);
  const server = https.createServer({ cert, key }, app);
  try {
    return await listenOn(server, port);
  } catch (err) {
    throw new Error(listenErrorMessage(err, port));
  }
}

function createRedirectApp({ port, hostHint }) {
  const r = express();
  r.disable('x-powered-by');
  r.use((req, res) => {
    const host = (hostHint || req.hostname || 'localhost').split(':')[0];
    const path = req.originalUrl || '/';
    res.redirect(301, `https://${host}:${port}${path}`);
  });
  return r;
}

function closeServer(server) {
  return new Promise((resolve) => {
    server.close(() => resolve());
  });
}

async function closeAllServers() {
  const closing = activeServers.map((s) => closeServer(s));
  activeServers = [];
  await Promise.all(closing);
}

function registerApp(app) {
  boundApp = app;
}

async function startWebListeners(app, tlsCfg) {
  registerApp(app);
  const servers = [];
  const started = [];
  const redirect = tlsCfg.redirectHttpToHttps && tlsCfg.httpsEnabled
    ? { port: tlsCfg.httpsPort }
    : null;

  try {
    if (tlsCfg.httpEnabled) {
      servers.push(await listenHttp({ app, port: tlsCfg.httpPort, redirectToHttps: redirect }));
      if (redirect) {
        console.log(`[boot] HTTP :${tlsCfg.httpPort} → redirect to HTTPS :${tlsCfg.httpsPort}`);
      } else {
        console.log(`[boot] HTTP  http://0.0.0.0:${tlsCfg.httpPort}`);
      }
      started.push('http');
    }

    if (tlsCfg.httpsEnabled) {
      if (!tlsCfg.certPem || !tlsCfg.keyPem) {
        console.warn('[boot] HTTPS enabled in settings but certificate/key missing — skipping HTTPS listener');
      } else {
        servers.push(await listenHttps({
          app,
          port: tlsCfg.httpsPort,
          certPem: tlsCfg.certPem,
          keyPem: tlsCfg.keyPem
        }));
        console.log(`[boot] HTTPS https://0.0.0.0:${tlsCfg.httpsPort}`);
        started.push('https');
      }
    }

    if (!started.length) {
      throw new Error('No HTTP/HTTPS listener enabled — enable HTTP or HTTPS in Settings → TLS');
    }
  } catch (err) {
    await Promise.all(servers.map((s) => closeServer(s)));
    throw err;
  }
  activeServers = servers;
  return { started, servers };
}

/** Re-read TLS from DB and rebind listeners (after Settings save). */
async function reloadWebListeners(store, previousTlsCfg) {
  if (!boundApp) return null;
  const settings = require('./settings');
  await closeAllServers();
  const tlsCfg = await settings.getTlsListenConfig(store);
  try {
    const { started } = await startWebListeners(boundApp, tlsCfg);
    console.log(`[listen] Reloaded listeners: ${started.join(', ')}`);
    return { started };
  } catch (err) {
    if (previousTlsCfg) {
      try {
        await startWebListeners(boundApp, previousTlsCfg);
        console.warn('[listen] Reload failed; restored previous listeners:', err.message || err);
      } catch (restoreErr) {
        console.error('[listen] Could not restore previous listeners:', restoreErr.message || restoreErr);
      }
    }
    throw err;
  }
}

function expectedListenerModes(tlsCfg) {
  const started = [];
  if (tlsCfg.httpEnabled) started.push('http');
  if (tlsCfg.httpsEnabled && tlsCfg.certPem && tlsCfg.keyPem) started.push('https');
  return started;
}

module.exports = {
  startWebListeners, registerApp, reloadWebListeners, closeAllServers, expectedListenerModes
};