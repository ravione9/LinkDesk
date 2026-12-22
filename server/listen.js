const http = require('http');
const https = require('https');
const express = require('express');
const { validateTlsPair } = require('./tls-util');

/** @type {import('http').Server[]} */
let activeServers = [];
let boundApp = null;

function listenHttp({ app, port, redirectToHttps }) {
  const handler = redirectToHttps
    ? createRedirectApp(redirectToHttps)
    : app;
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(port, '0.0.0.0', () => resolve(server));
  });
}

function listenHttps({ app, port, certPem, keyPem }) {
  const { cert, key } = validateTlsPair(certPem, keyPem);
  return new Promise((resolve) => {
    const server = https.createServer({ cert, key }, app);
    server.listen(port, '0.0.0.0', () => resolve(server));
  });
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
  activeServers = servers;
  return { started, servers };
}

/** Re-read TLS from DB and rebind listeners (after Settings save). */
async function reloadWebListeners(store) {
  if (!boundApp) return null;
  const settings = require('./settings');
  await closeAllServers();
  const tlsCfg = await settings.getTlsListenConfig(store);
  const { started } = await startWebListeners(boundApp, tlsCfg);
  console.log(`[listen] Reloaded listeners: ${started.join(', ')}`);
  return { started };
}

module.exports = { startWebListeners, registerApp, reloadWebListeners, closeAllServers };