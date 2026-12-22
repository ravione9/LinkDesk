const tls = require('tls');

function normalizePem(pem) {
  return String(pem || '').replace(/\r\n/g, '\n').trim();
}

function splitCertChain(certPem) {
  const blocks = normalizePem(certPem).match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g);
  return blocks && blocks.length ? blocks : [normalizePem(certPem)];
}

function validateTlsPair(certPem, keyPem) {
  const key = normalizePem(keyPem);
  if (/ENCRYPTED/i.test(key)) {
    throw new Error('Private key must be unencrypted PEM (no passphrase). Export an unencrypted key from your CA or OpenSSL.');
  }
  const certs = splitCertChain(certPem);
  if (!certs.length || !certs[0].includes('BEGIN CERTIFICATE')) {
    throw new Error('Certificate must be PEM text (-----BEGIN CERTIFICATE----- … -----END CERTIFICATE-----)');
  }
  if (!key || !/BEGIN (?:RSA )?PRIVATE KEY-----/.test(key)) {
    throw new Error('Private key must be PEM text (-----BEGIN PRIVATE KEY----- or -----BEGIN RSA PRIVATE KEY-----)');
  }
  try {
    const certArg = certs.length === 1 ? certs[0] : certs;
    tls.createSecureContext({ cert: certArg, key });
  } catch (err) {
    const msg = String(err.message || err);
    if (/key values do not match/i.test(msg)) {
      throw new Error('Certificate and private key do not match. Paste the key file that belongs to this certificate.');
    }
    throw new Error(`Invalid certificate or key: ${msg}`);
  }
  return { cert: certs.length === 1 ? certs[0] : certs, key };
}

function certSummary(certPem) {
  const line = splitCertChain(certPem)[0]?.split('\n').find((l) => !l.startsWith('-----'));
  if (!line) return 'certificate on file';
  return line.slice(0, 48) + (line.length > 48 ? '…' : '');
}

function listenErrorMessage(err, port) {
  const code = err?.code || '';
  if (code === 'EACCES') {
    return `Cannot listen on port ${port} (permission denied). Use port 3443 in the app and map 443→3443 in Docker/reverse proxy, or run on a privileged port only on the host.`;
  }
  if (code === 'EADDRINUSE') {
    return `Port ${port} is already in use. Stop the other service or choose a different HTTPS port.`;
  }
  return err?.message || String(err);
}

module.exports = {
  normalizePem, validateTlsPair, certSummary, splitCertChain, listenErrorMessage
};