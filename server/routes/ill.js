const crypto = require('crypto');
const { pingOnce, recordPing } = require('../ill-monitor');

const FIELDS = ['site', 'address', 'siteEmail', 'smName', 'smPhone', 'isp', 'accountId', 'plan', 'bandwidthMbps',
  'pingHost', 'supportEmail', 'supportPhone', 'escalationEmail', 'mailFromName', 'mailFromEmail', 'notes', 'monitoringEnabled'];

const MAX = {
  site: 190, isp: 190, accountId: 120, plan: 190, pingHost: 190,
  siteEmail: 190, smName: 190, smPhone: 80, supportEmail: 190, supportPhone: 80,
  escalationEmail: 190, mailFromName: 190, mailFromEmail: 190, address: 4000, notes: 8000
};

function pick(body) {
  const out = {};
  for (const f of FIELDS) {
    if (body[f] === undefined) continue;
    if (f === 'bandwidthMbps') {
      out[f] = body[f] === null || body[f] === '' ? null : Number(body[f]);
    } else if (f === 'monitoringEnabled') {
      out[f] = body[f] === false || body[f] === 0 || body[f] === '0' ? 0 : 1;
    } else {
      out[f] = String(body[f] ?? '').slice(0, MAX[f] || 500);
    }
  }
  return out;
}

function matchKey(l) {
  return `${String(l.site || '').trim().toLowerCase()}|${String(l.isp || '').trim().toLowerCase()}|${String(l.pingHost || '').trim().toLowerCase()}`;
}

module.exports = function mountIll(app, store, { requireUser, canWrite, requireRole }) {
  app.get('/api/ill-links', requireUser, async (req, res) => {
    res.json({ illLinks: await store.listIllLinks() });
  });

  app.get('/api/ill-links/csv-template', requireUser, (req, res) => {
    const { EXPORT_HEADERS, illToExportRow } = require('../ill-csv');
    res.json({
      headers: EXPORT_HEADERS,
      sample: illToExportRow({
        site: 'HO Mumbai ILL',
        address: 'BKC Mumbai',
        siteEmail: 'ho.mum@company.com',
        smName: 'Ravi',
        smPhone: '919876543210',
        isp: 'Tata Comm',
        accountId: 'ILL-77821',
        plan: 'ILL 100 Mbps',
        bandwidthMbps: 100,
        pingHost: '203.0.113.10',
        supportEmail: 'noc@isp.example',
        supportPhone: '1800-000-000',
        escalationEmail: 'escalation@isp.example',
        mailFromName: 'Network Operations',
        mailFromEmail: 'netsoc@company.com',
        notes: 'Auto-mail to ISP after 5 min ping failure'
      })
    });
  });

  app.post('/api/ill-links', requireUser, canWrite, async (req, res) => {
    const data = pick(req.body || {});
    if (!data.site || !data.isp || !data.pingHost) {
      return res.status(400).json({ error: 'Site, ISP, and ping host are required' });
    }
    const illLink = await store.createIllLink({
      id: crypto.randomUUID(),
      monitoringEnabled: 1,
      downSince: null,
      alertSentAt: null,
      lastPingAt: null,
      lastPingOk: null,
      lastRttMs: null,
      lastPingError: '',
      notes: '',
      ...data
    });
    res.status(201).json({ illLink });
  });

  app.put('/api/ill-links/:id', requireUser, canWrite, async (req, res) => {
    const existing = await store.getIllLink(req.params.id);
    if (!existing) return res.status(404).json({ error: 'ILL link not found' });
    const data = pick(req.body || {});
    const illLink = await store.updateIllLink(req.params.id, data);
    res.json({ illLink });
  });

  app.delete('/api/ill-links/:id', requireUser, requireRole('admin'), async (req, res) => {
    await store.deleteIllLink(req.params.id);
    res.json({ ok: true });
  });

  app.post('/api/ill-links/:id/ping', requireUser, canWrite, async (req, res) => {
    const link = await store.getIllLink(req.params.id);
    if (!link) return res.status(404).json({ error: 'ILL link not found' });
    const result = await pingOnce(link.pingHost);
    await recordPing(store, link, result);
    res.json({ result, illLink: await store.getIllLink(link.id) });
  });

  app.get('/api/ill-links/:id/ping-log', requireUser, async (req, res) => {
    const link = await store.getIllLink(req.params.id);
    if (!link) return res.status(404).json({ error: 'ILL link not found' });
    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
    res.json({ logs: await store.listIllPingLog(link.id, limit) });
  });

  app.post('/api/ill-links/import', requireUser, canWrite, async (req, res) => {
    const { rowToIllLink } = require('../ill-csv');
    const rawRows = Array.isArray(req.body?.rows) ? req.body.rows : [];
    if (!rawRows.length) return res.status(400).json({ error: 'No rows to import' });
    const existing = await store.listIllLinks();
    const byKey = new Map(existing.map((l) => [matchKey(l), l]));
    let created = 0;
    let updated = 0;
    const errors = [];
    const mode = req.body?.mode === 'create_only' ? 'create_only' : 'upsert';
    for (let i = 0; i < rawRows.length; i++) {
      const data = pick(rowToIllLink(rawRows[i]));
      if (!data.site || !data.isp || !data.pingHost) {
        errors.push({ row: i + 1, error: 'site, isp, and ping_host required' });
        continue;
      }
      const key = matchKey(data);
      const hit = byKey.get(key);
      try {
        if (hit && mode === 'upsert') {
          await store.updateIllLink(hit.id, data);
          updated += 1;
        } else if (!hit || mode === 'create_only') {
          const illLink = await store.createIllLink({
            id: crypto.randomUUID(),
            monitoringEnabled: data.monitoringEnabled ?? 1,
            downSince: null,
            alertSentAt: null,
            lastPingAt: null,
            lastPingOk: null,
            lastRttMs: null,
            lastPingError: '',
            address: '',
            siteEmail: '',
            smName: '',
            smPhone: '',
            accountId: '',
            plan: '',
            bandwidthMbps: null,
            supportEmail: '',
            supportPhone: '',
            escalationEmail: '',
            mailFromName: '',
            mailFromEmail: '',
            notes: '',
            ...data
          });
          byKey.set(matchKey(illLink), illLink);
          created += 1;
        } else {
          errors.push({ row: i + 1, error: 'duplicate (skipped)' });
        }
      } catch (err) {
        errors.push({ row: i + 1, error: err.message || 'import failed' });
      }
    }
    res.json({ created, updated, errors, total: rawRows.length });
  });
};