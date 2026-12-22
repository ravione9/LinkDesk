const http = require('http');
const https = require('https');
const express = require('express');
const { validateTlsPair } = require('./tls-util');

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

async function startWebListeners(app, tlsCfg) {
  const started = [];
  const redirect = tlsCfg.redirectHttpToHttps && tlsCfg.httpsEnabled
    ? { port: tlsCfg.httpsPort }
    : null;

  if (tlsCfg.httpEnabled) {
    await listenHttp({ app, port: tlsCfg.httpPort, redirectToHttps: redirect });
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
      await listenHttps({
        app,
        port: tlsCfg.httpsPort,
        certPem: tlsCfg.certPem,
        keyPem: tlsCfg.keyPem
      });
      console.log(`[boot] HTTPS https://0.0.0.0:${tlsCfg.httpsPort}`);
      started.push('https');
    }
  }

  if (!started.length) {
    throw new Error('No HTTP/HTTPS listener enabled — enable HTTP or HTTPS in Settings → TLS');
  }
  return started;
}

module.exports = { startWebListeners };