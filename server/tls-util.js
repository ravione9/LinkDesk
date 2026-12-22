const tls = require('tls');

function normalizePem(pem) {
  return String(pem || '').replace(/\r\n/g, '\n').trim();
}

function validateTlsPair(certPem, keyPem) {
  const cert = normalizePem(certPem);
  const key = normalizePem(keyPem);
  if (!cert || !key) throw new Error('Certificate and private key PEM are both required');
  try {
    tls.createSecureContext({ cert, key });
  } catch (err) {
    throw new Error(`Invalid certificate or key: ${err.message || err}`);
  }
  return { cert, key };
}

function certSummary(certPem) {
  const line = normalizePem(certPem).split('\n').find((l) => !l.startsWith('-----'));
  if (!line) return 'certificate on file';
  return line.slice(0, 48) + (line.length > 48 ? '…' : '');
}

module.exports = { normalizePem, validateTlsPair, certSummary };