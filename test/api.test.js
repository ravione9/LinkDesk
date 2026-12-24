// Route tests that run without npm install: dependencies are stubbed at the
// module-loader level and the app is exercised through a tiny fake req/res.
const test = require('node:test');
const assert = require('node:assert');
const Module = require('module');

function makeExpress() {
  const express = function () {
    const app = {
      routes: [],
      use(path, fn) {
        if (typeof path === 'function') { fn = path; path = '*'; }
        this.routes.push({ method: 'USE', path, handlers: [fn] });
      },
      get(path, ...h) { this.routes.push({ method: 'GET', path, handlers: h }); },
      post(path, ...h) { this.routes.push({ method: 'POST', path, handlers: h }); },
      put(path, ...h) { this.routes.push({ method: 'PUT', path, handlers: h }); },
      patch(path, ...h) { this.routes.push({ method: 'PATCH', path, handlers: h }); },
      delete(path, ...h) { this.routes.push({ method: 'DELETE', path, handlers: h }); },
      disable() {},
      set() { return this; },
      listen() {}
    };
    express._apps.push(app);
    return app;
  };
  express._apps = [];
  express.json = () => (req, res, next) => next();
  express.static = () => (req, res, next) => next();
  return express;
}

const expressStub = makeExpress();
let lastDraft = null;
const fakeGmail = {
  users: {
    drafts: {
      create: async ({ requestBody }) => {
        lastDraft = requestBody;
        return { data: { id: 'draft1', message: { threadId: 't1' } } };
      }
    },
    getProfile: async () => ({ data: { emailAddress: 'ops@lenskart.com' } }),
    messages: { list: async () => ({ data: { messages: [{ threadId: 't1' }] } }) },
    threads: {
      get: async ({ id }) => ({
        data: {
          messages: [{
            id: 'm1',
            threadId: id,
            internalDate: String(Date.now()),
            snippet: 'ISP reply snippet',
            payload: {
              mimeType: 'text/plain',
              headers: [
                { name: 'From', value: 'NOC <noc@isp.example>' },
                { name: 'To', value: 'ops@lenskart.com' },
                { name: 'Subject', value: 'Re: Internet down [CMP-20261222-01]' }
              ],
              body: { data: Buffer.from('We are looking into it.').toString('base64') }
            }
          }]
        }
      })
    }
  }
};
const stubs = {
  express: expressStub,
  'express-session': () => (req, res, next) => next(),
  'express-mysql-session': () => function MySQLStore() { return {}; },
  'express-rate-limit': () => (req, res, next) => next(),
  bcryptjs: { hashSync: (p) => 'hash:' + p, compareSync: (p, h) => h === 'hash:' + p },
  googleapis: {
    google: {
      auth: {
        OAuth2: function () { this.setCredentials = () => {}; this.on = () => {}; this.generateAuthUrl = () => 'https://google.example/auth'; },
        JWT: function () { this.authorize = async () => ({}); }
      },
      gmail: () => fakeGmail
    }
  },
  'openid-client': { Issuer: { discover: async () => ({ Client: function () { this.authorizationUrl = () => 'https://idp.example/auth'; } }) } },
  mysql2: { createPool: () => ({ query: async () => [[]] }) },
  'mysql2/promise': { createPool: () => ({ query: async () => [[]] }) },
  dotenv: { config: () => {} },
  nodemailer: {
    createTransport: () => ({
      sendMail: async (opts) => {
        lastSmtpMail = opts;
        return { messageId: 'smtp-test-id', accepted: [opts.to] };
      }
    })
  }
};
let lastSmtpMail = null;
const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request in stubs) return stubs[request];
  return origLoad.call(this, request, parent, isMain);
};

const { createApp } = require('../server/app');
const { makeStore } = require('./fake-store');
const settings = require('../server/settings');

async function configureSmtp(store) {
  await store.setSetting('smtpConfig', JSON.stringify({
    host: 'smtp.example.com',
    port: 587,
    secure: false,
    user: 'ops@lenskart.com',
    password: 'secret',
    fromEmail: 'ops@lenskart.com',
    fromName: 'Network Ops'
  }));
  settings.invalidate();
}

async function configureGmail(store) {
  await store.setSetting('gmailConfig', JSON.stringify({ clientId: 'id', clientSecret: 'secret' }));
  await store.setSetting('baseUrl', 'http://localhost:3015');
  settings.invalidate();
}

async function configureOidc(store) {
  await store.setSetting('oidcConfig', JSON.stringify({
    issuerUrl: 'https://idp.example/.well-known/openid-configuration',
    clientId: 'linkdesk',
    clientSecret: 'secret',
    allowedDomain: '',
    buttonLabel: 'SSO'
  }));
  await store.setSetting('baseUrl', 'http://localhost:3015');
  settings.invalidate();
}

function findRoute(app, method, path) {
  for (const r of app.routes) {
    if (r.method !== method || r.method === 'USE') continue;
    const keys = [];
    const re = new RegExp('^' + r.path.replace(/:[^/]+/g, (m) => { keys.push(m.slice(1)); return '([^/]+)'; }) + '$');
    const m = path.match(re);
    if (m) {
      const params = {};
      keys.forEach((k, i) => { params[k] = m[i + 1]; });
      return { route: r, params };
    }
  }
  return null;
}

function makeRes() {
  return {
    statusCode: 200,
    body: null,
    status(c) { this.statusCode = c; return this; },
    setHeader() { return this; },
    end() { return this; },
    json(o) { this.body = o; return this; },
    send(body) { this.body = body; return this; },
    redirect(u) { this.redirected = u; this.statusCode = 302; return this; }
  };
}

async function call(app, method, path, { body, session, headers } = {}) {
  let pathOnly = path;
  const qIdx = path.indexOf('?');
  const query = {};
  if (qIdx >= 0) {
    pathOnly = path.slice(0, qIdx);
    for (const part of path.slice(qIdx + 1).split('&')) {
      if (!part) continue;
      const eq = part.indexOf('=');
      const k = eq >= 0 ? part.slice(0, eq) : part;
      const v = eq >= 0 ? part.slice(eq + 1) : '';
      query[decodeURIComponent(k)] = decodeURIComponent(v);
    }
  }
  const req = { method, path: pathOnly, body: body || {}, session: session || {}, params: {}, query, headers: headers || {} };
  for (const r of app.routes.filter((x) => x.method === 'USE' && x.path === '*' && x.handlers[0].length !== 4)) {
    let nextCalled = false;
    await r.handlers[0](req, makeRes(), () => { nextCalled = true; });
    if (!nextCalled) return { req, res: { statusCode: 200, body: null } };
  }
  const found = findRoute(app, method, pathOnly);
  if (!found) throw new Error(`No route for ${method} ${path}`);
  req.params = found.params;
  const res = makeRes();
  let finished;
  const done = new Promise((r) => { finished = r; });
  const json = res.json.bind(res);
  const redirect = res.redirect.bind(res);
  res.json = (o) => { json(o); finished(); return res; };
  res.end = () => { finished(); return res; };
  res.redirect = (u) => { redirect(u); finished(); return res; };
  const handlers = found.route.handlers;
  let i = 0;
  let chain = Promise.resolve();
  const next = (err) => {
    if (err) return Promise.reject(err);
    i += 1;
    if (i < handlers.length) {
      chain = chain.then(() => handlers[i](req, res, next));
      chain.catch(() => {});
    }
    return chain;
  };
  try {
    await handlers[0](req, res, next);
    await Promise.race([done, new Promise((r) => setTimeout(r, 200))]);
    await chain;
  } catch (err) {
    res.statusCode = err.statusCode || 500;
    res.body = { error: err.message };
  }
  return { req, res };
}

async function setup() {
  const store = makeStore();
  const hash = 'hash:secret123';
  await store.createUser({ email: 'admin@test.com', name: 'Admin', role: 'admin', passwordHash: hash, authType: 'local' });
  await store.createUser({ email: 'op@test.com', name: 'Op', role: 'operator', passwordHash: hash, authType: 'local' });
  await store.createUser({ email: 'viewer@test.com', name: 'Viewer', role: 'viewer', passwordHash: hash, authType: 'local' });
  const app = createApp({ store, sessionMw: (req, res, next) => next() });
  return { app, store };
}

async function login(app, email) {
  const { res, req } = await call(app, 'POST', '/api/auth/login', { body: { email, password: 'secret123' } });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  return req.session;
}

async function newCircuit(app, session, overrides = {}) {
  const { res } = await call(app, 'POST', '/api/circuits', {
    session,
    body: { site: 'HO Bangalore', isp: 'Airtel', accountId: '432109876', linkType: 'Fiber', plan: 'Business 300', bandwidthMbps: 300, supportEmail: 'care@airtel.example', ...overrides }
  });
  assert.equal(res.statusCode, 201, JSON.stringify(res.body));
  return res.body.circuit;
}

test('auth: bootstrap requires a session', async () => {
  const { app } = await setup();
  const { res } = await call(app, 'GET', '/api/bootstrap');
  assert.equal(res.statusCode, 401);
});

test('bootstrap: repeat poll is not modified when inventory is unchanged', async () => {
  const { app } = await setup();
  const session = await login(app, 'admin@test.com');
  const first = await call(app, 'GET', '/api/bootstrap', { session });
  assert.equal(first.res.statusCode, 200);
  assert.ok(first.res.body.rev);
  const second = await call(app, 'GET', '/api/bootstrap', {
    session,
    headers: { 'if-none-match': `"${first.res.body.rev}"` }
  });
  assert.equal(second.res.statusCode, 304);
});

test('auth: local login rejects wrong password and accepts correct one', async () => {
  const { app } = await setup();
  const bad = await call(app, 'POST', '/api/auth/login', { body: { email: 'admin@test.com', password: 'nope' } });
  assert.equal(bad.res.statusCode, 401);
  const good = await call(app, 'POST', '/api/auth/login', { body: { email: 'admin@test.com', password: 'secret123' } });
  assert.equal(good.res.statusCode, 200);
  assert.equal(good.res.body.user.role, 'admin');
  assert.ok(good.req.session.userId);
});

test('auth: /me returns the signed-in user', async () => {
  const { app } = await setup();
  const session = await login(app, 'admin@test.com');
  const { res } = await call(app, 'GET', '/api/auth/me', { session });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.user.email, 'admin@test.com');
});

test('vendors: managed service and complaint', async () => {
  const { app } = await setup();
  const session = await login(app, 'op@test.com');
  const v = await call(app, 'POST', '/api/vendors', {
    session,
    body: { name: 'MSP Partner', supportEmail: 'noc@msp.example' }
  });
  assert.equal(v.res.statusCode, 201);
  const asset = await call(app, 'POST', '/api/vendor-assets', {
    session,
    body: {
      vendorId: v.res.body.vendor.id,
      site: 'Store Z',
      category: 'firewall',
      label: 'Branch FW',
      deviceBrand: 'Fortinet',
      deviceModel: 'FG-60F',
      quantity: 1,
      supportEmail: 'fw@msp.example'
    }
  });
  assert.equal(asset.res.statusCode, 201);
  const cmp = await call(app, 'POST', '/api/complaints', {
    session,
    body: { vendorAssetId: asset.res.body.vendorAsset.id, issueType: 'Device unreachable' }
  });
  assert.equal(cmp.res.statusCode, 201);
  assert.equal(cmp.res.body.complaint.vendorAssetId, asset.res.body.vendorAsset.id);
  assert.equal(cmp.res.body.complaint.isp, 'MSP Partner');
  const boot = await call(app, 'GET', '/api/bootstrap', { session });
  assert.equal(boot.res.body.vendorAssets.length, 1);
  assert.ok(boot.res.body.vendorAssets[0].downSince);
});

test('ill: create, CSV template, and bootstrap list', async () => {
  const { app } = await setup();
  const session = await login(app, 'admin@test.com');
  const bad = await call(app, 'POST', '/api/ill-links', { session, body: { site: 'X', isp: 'Y' } });
  assert.equal(bad.res.statusCode, 400);
  const created = await call(app, 'POST', '/api/ill-links', {
    session,
    body: {
      site: 'HO ILL',
      isp: 'Tata',
      pingHost: '203.0.113.1',
      supportEmail: 'noc@tata.example',
      mailFromName: 'Net Ops',
      mailFromEmail: 'netsoc@company.com'
    }
  });
  assert.equal(created.res.statusCode, 201);
  assert.equal(created.res.body.illLink.mailFromEmail, 'netsoc@company.com');
  const tpl = await call(app, 'GET', '/api/ill-links/csv-template', { session });
  assert.ok(tpl.res.body.headers.includes('mail_from_email'));
  const boot = await call(app, 'GET', '/api/bootstrap', { session });
  assert.equal(boot.res.body.illLinks.length, 1);
});

test('circuits: wifi/dsl id and remark are stored, mailed, and imported', async () => {
  const { app } = await setup();
  const session = await login(app, 'admin@test.com');
  const circuit = await newCircuit(app, session, { lineId: 'DSL445566', remark: 'Rack 2' });
  assert.equal(circuit.lineId, 'DSL445566');
  assert.equal(circuit.remark, 'Rack 2');
  const raised = await call(app, 'POST', '/api/complaints', { session, body: { circuitId: circuit.id, issueType: 'Link down' } });
  const def = await call(app, 'GET', `/api/mail/defaults/${raised.res.body.complaint.id}?reply=0`, { session });
  assert.match(def.res.body.subject, /A\/c 432109876/);
  assert.match(def.res.body.subject, /WiFi\/DSL DSL445566/);
  assert.match(def.res.body.body, /WiFi \/ DSL ID: DSL445566/);
  assert.match(def.res.body.body, /Remark: Rack 2/);
  const blank = await newCircuit(app, session, { site: 'HO-2', accountId: '999' });
  const raised2 = await call(app, 'POST', '/api/complaints', { session, body: { circuitId: blank.id, issueType: 'Link down' } });
  const def2 = await call(app, 'GET', `/api/mail/defaults/${raised2.res.body.complaint.id}?reply=0`, { session });
  assert.doesNotMatch(def2.res.body.subject, /WiFi\/DSL/);
  assert.doesNotMatch(def2.res.body.body, /WiFi \/ DSL ID/);
  const imp = await call(app, 'POST', '/api/circuits/import', {
    session,
    body: {
      mode: 'upsert',
      csvColumns: ['site', 'isp', 'account_id', 'dsl_id', 'remark', 'link_type'],
      rows: [{ site: 'HO Bangalore', isp: 'Airtel', account_id: '432109876', dsl_id: 'DSL999', remark: 'Updated', link_type: 'Fiber' }]
    }
  });
  assert.equal(imp.res.statusCode, 200, JSON.stringify(imp.res.body));
  const list = await call(app, 'GET', '/api/circuits', { session });
  const row = list.res.body.circuits.find((c) => c.accountId === '432109876');
  assert.equal(row.lineId, 'DSL999');
  assert.equal(row.remark, 'Updated');
  assert.equal(row.supportEmail, 'care@airtel.example');
});

test('circuits: create, validate and list', async () => {
  const { app } = await setup();
  const session = await login(app, 'admin@test.com');
  const missing = await call(app, 'POST', '/api/circuits', { session, body: { isp: 'Airtel' } });
  assert.equal(missing.res.statusCode, 400);
  const circuit = await newCircuit(app, session);
  assert.ok(circuit.id);
  const { res } = await call(app, 'GET', '/api/bootstrap', { session });
  assert.equal(res.body.circuits.length, 1);
  assert.equal(res.body.circuits[0].site, 'HO Bangalore');
});

test('circuits: site fields and CSV import upsert', async () => {
  const { app } = await setup();
  const session = await login(app, 'admin@test.com');
  const created = await call(app, 'POST', '/api/circuits', {
    session,
    body: {
      site: 'Store A', isp: 'Jio', accountId: 'A1', address: 'MG Road', siteEmail: 'a@store.com',
      smName: 'Ravi', smPhone: '9999999999', supportEmail: 'care@jio.com'
    }
  });
  assert.equal(created.res.statusCode, 201);
  assert.equal(created.res.body.circuit.smName, 'Ravi');
  const imp = await call(app, 'POST', '/api/circuits/import', {
    session,
    body: {
      mode: 'upsert',
      rows: [{ site: 'Store A', isp: 'Jio', account_id: 'A1', sm_name: 'Ravi K', address: 'MG Road Phase 2' }]
    }
  });
  assert.equal(imp.res.statusCode, 200);
  assert.equal(imp.res.body.updated, 1);
  const list = await call(app, 'GET', '/api/circuits', { session });
  const row = list.res.body.circuits.find((c) => c.accountId === 'A1');
  assert.equal(row.smName, 'Ravi K');
  assert.match(row.address, /Phase 2/);
  const lenskart = await call(app, 'POST', '/api/circuits/import', {
    session,
    body: {
      mode: 'upsert',
      rows: [{ subcategory: 'Broadband', store_code: 'LKST99', internet_supplier: 'AIRTEL', account_no: '12345' }]
    }
  });
  assert.equal(lenskart.res.statusCode, 200);
  const lk = (await call(app, 'GET', '/api/circuits', { session })).res.body.circuits.find((c) => c.site === 'LKST99');
  assert.equal(lk.isp, 'AIRTEL');
  assert.equal(lk.linkType, 'Broadband');
  const multi = await call(app, 'POST', '/api/circuits/import', {
    session,
    body: {
      mode: 'upsert',
      rows: [
        { site: 'LKST03', isp: 'AIRTEL', account_id: '1143013442', link_type: 'Broadband', bandwidth_mbps: '300' },
        { site: 'LKST03', isp: 'ActFibernet', account_id: '110784990025', link_type: 'Broadband', bandwidth_mbps: '300' }
      ]
    }
  });
  assert.equal(multi.res.statusCode, 200);
  assert.equal(multi.res.body.created, 2);
  const lk03 = (await call(app, 'GET', '/api/circuits', { session })).res.body.circuits.filter((c) => c.site === 'LKST03');
  assert.equal(lk03.length, 2);
  const sdwan = await call(app, 'POST', '/api/circuits/import', {
    session,
    body: {
      mode: 'upsert',
      rows: [{ site: 'LKST1013', isp: 'ATHENA', account_id: 'DUAL LINK', link_type: 'SDWAN-Athena' }]
    }
  });
  assert.equal(sdwan.res.statusCode, 200);
  assert.equal(sdwan.res.body.vendorCreated + sdwan.res.body.vendorUpdated, 1);
  const dup = await call(app, 'POST', '/api/circuits/import', {
    session,
    body: {
      mode: 'upsert',
      cleanupEmailIsp: true,
      csvColumns: ['site', 'address', 'site_email', 'isp', 'link_type', 'plan', 'support_email', 'vendor_name', 'service_category', 'service_label', 'vendor_ref', 'account_id'],
      rows: [
        {
          site: 'LKST1013',
          isp: 'support-lenskart@orientindia.net, ganesh@orientindia.net',
          link_type: 'SDWAN',
          plan: 'SDWAN',
          service_label: 'support-lenskart@orientindia.net, ganesh@orientindia.net'
        },
        {
          site: 'LKST1013',
          address: 'MOHALI PHASE 10',
          site_email: 'phase10.mohali@fos.lenskart.in',
          vendor_name: 'Athena',
          service_category: 'managed_link',
          service_label: 'DUAL LINK',
          vendor_ref: 'DUAL LINK',
          plan: 'SDWAN',
          link_type: 'SDWAN',
          support_email: 'support-lenskart@orientindia.net'
        },
        { site: 'LKST1013', isp: 'AIRTEL', account_id: '8655001', link_type: 'Broadband', address: '' }
      ]
    }
  });
  assert.equal(dup.res.statusCode, 200);
  const boot = await call(app, 'GET', '/api/bootstrap', { session });
  const athena = (boot.res.body.vendorAssets || []).filter((a) => a.site === 'LKST1013');
  assert.equal(athena.length, 1);
  assert.equal(athena[0].label, 'DUAL LINK');
  assert.equal(athena[0].address, 'MOHALI PHASE 10');
  assert.match(athena[0].supportEmail, /orientindia/);
  const airtel = boot.res.body.circuits.find((c) => c.site === 'LKST1013' && c.isp === 'AIRTEL');
  assert.equal(airtel.address, 'MOHALI PHASE 10');
  const support = await call(app, 'POST', '/api/circuits/import', {
    session,
    body: {
      mode: 'upsert',
      rows: [{
        store_code: 'LKST4543',
        'internet supplier name': 'Webvines Test',
        account_id: '1005',
        Speed: '300MBPS',
        'ISP Support Team Email ID': 'noc@test.isp, care@test.isp',
        'ISP Support Phone': '1800123456'
      }]
    }
  });
  assert.equal(support.res.statusCode, 200);
  const wb = (await call(app, 'GET', '/api/circuits', { session })).res.body.circuits
    .find((c) => c.site === 'LKST4543' && c.accountId === '1005');
  assert.equal(wb.supportEmail, 'noc@test.isp, care@test.isp');
  assert.equal(wb.bandwidthMbps, 300);
});

test('circuits: import upsert keeps escalation when CSV cell empty and updates when set', async () => {
  const { app } = await setup();
  const session = await login(app, 'admin@test.com');
  await newCircuit(app, session, {
    site: 'LKSTESC', escalationEmail: 'esc1@lenskart.com, esc2@lenskart.com', siteEmail: 'store@lenskart.com'
  });
  const blank = await call(app, 'POST', '/api/circuits/import', {
    session,
    body: {
      mode: 'upsert',
      rows: [{ site: 'LKSTESC', isp: 'Airtel', account_id: '432109876', link_type: 'Fiber', bandwidth_mbps: '50' }]
    }
  });
  assert.equal(blank.res.statusCode, 200);
  let row = (await call(app, 'GET', '/api/circuits', { session })).res.body.circuits.find((c) => c.site === 'LKSTESC');
  assert.match(row.escalationEmail, /esc1@lenskart\.com/);
  assert.equal(row.siteEmail, 'store@lenskart.com');
  assert.equal(row.bandwidthMbps, 50);
  const withEsc = await call(app, 'POST', '/api/circuits/import', {
    session,
    body: {
      mode: 'upsert',
      rows: [{
        site: 'LKSTESC', isp: 'Airtel', account_id: '432109876', link_type: 'Fiber',
        escalation_email: 'newesc@lenskart.com'
      }]
    }
  });
  assert.equal(withEsc.res.statusCode, 200);
  row = (await call(app, 'GET', '/api/circuits', { session })).res.body.circuits.find((c) => c.site === 'LKSTESC');
  assert.equal(row.escalationEmail, 'newesc@lenskart.com');
});

test('circuits: cleanup removes shadow rows from PDF split columns', async () => {
  const { app, store } = await setup();
  const session = await login(app, 'admin@test.com');
  await store.createCircuit({
    id: 'shadow-junk-1',
    site: 'LKST4983',
    isp: 'Digimac Business Solutions-',
    accountId: 'FisherDIGI4983',
    linkType: 'Broadband',
    notes: '',
    supportEmail: ''
  });
  await store.createCircuit({
    id: 'shadow-good-1',
    site: 'LKST4983',
    isp: 'Digimac Business Solutions-Fisher',
    accountId: 'DIGI4983',
    linkType: 'Broadband',
    notes: '',
    supportEmail: 'servicedesk@fisherstele.com'
  });
  const r = await call(app, 'POST', '/api/circuits/cleanup-email-isp', { session });
  assert.equal(r.res.statusCode, 200);
  assert.ok((r.res.body.shadows || 0) >= 1);
  const left = (await call(app, 'GET', '/api/circuits', { session })).res.body.circuits
    .filter((c) => String(c.site).includes('4983'));
  assert.equal(left.length, 1);
  assert.match(left[0].supportEmail, /fisherstele/);
});

test('circuits: cleanup removes SD-WAN rows whose name is a support email', async () => {
  const { app, store } = await setup();
  const session = await login(app, 'admin@test.com');
  const vendor = await store.createVendor({ id: 'v-athena', name: 'Athena' });
  await store.createVendorAsset({
    id: 'a-real', vendorId: vendor.id, site: 'LKST1013', category: 'managed_link',
    label: 'DUAL LINK', vendorRef: 'DUAL LINK', plan: 'SDWAN', address: 'MOHALI PHASE 10'
  });
  await store.createVendorAsset({
    id: 'a-junk', vendorId: vendor.id, site: 'LKST1013', category: 'managed_link',
    label: 'support-lenskart@orientindia.net, ganesh@orientindia.net', vendorRef: '', plan: 'SDWAN'
  });
  const cleaned = await call(app, 'POST', '/api/circuits/cleanup-email-isp', { session });
  assert.equal(cleaned.res.statusCode, 200);
  assert.equal(cleaned.res.body.vendorDupes, 1);
  const left = await store.listVendorAssets();
  assert.equal(left.length, 1);
  assert.equal(left[0].label, 'DUAL LINK');
  assert.equal(left[0].address, 'MOHALI PHASE 10');
  assert.match(left[0].supportEmail, /orientindia/);
});

test('circuits: cleanup merges a blank-account copy of the same SD-WAN service', async () => {
  const { app, store } = await setup();
  const session = await login(app, 'admin@test.com');
  const vendor = await store.createVendor({ id: 'v-athena-4719', name: 'Athena' });
  await store.createVendorAsset({
    id: 'a-single', vendorId: vendor.id, site: 'LKST4719', category: 'managed_link',
    label: 'Single link', vendorRef: 'Single link', plan: 'SDWAN',
    siteEmail: 'nanachiloda.ahmedabad@fos.lenskart.in',
    supportEmail: 'support-lenskart@orientindia.net, ganesh@orientindia.net'
  });
  await store.createVendorAsset({
    id: 'a-shadow', vendorId: vendor.id, site: 'LKST4719', category: 'managed_link',
    label: 'Single link', vendorRef: '', plan: 'SDWAN',
    supportEmail: 'support-lenskart@orientindia.net'
  });
  await store.createCircuit({
    id: 'c-sim', site: 'LKST4719', isp: 'AIRTEL', accountId: '6232940875', linkType: 'SIM', notes: ''
  });
  const cleaned = await call(app, 'POST', '/api/circuits/cleanup-email-isp', { session });
  assert.equal(cleaned.res.statusCode, 200);
  assert.equal(cleaned.res.body.vendorDupes, 1);
  const assets = (await store.listVendorAssets()).filter((a) => a.site === 'LKST4719');
  assert.equal(assets.length, 1);
  assert.equal(assets[0].vendorRef, 'Single link');
  assert.match(assets[0].supportEmail, /ganesh@orientindia\.net/);
  const circuits = (await store.listCircuits()).filter((c) => c.site === 'LKST4719');
  assert.equal(circuits.length, 1);
  assert.equal(circuits[0].isp, 'AIRTEL');
});

test('circuits: import clears field when CSV column is present but blank', async () => {
  const { app } = await setup();
  const session = await login(app, 'admin@test.com');
  await newCircuit(app, session, {
    site: 'LKSTCLR', escalationEmail: 'keep@test.com', siteEmail: 'store@test.com'
  });
  const cols = ['site', 'isp', 'account_id', 'link_type', 'escalation_email', 'site_email'];
  const cleared = await call(app, 'POST', '/api/circuits/import', {
    session,
    body: {
      mode: 'upsert',
      csvColumns: cols,
      rows: [{
        site: 'LKSTCLR', isp: 'Airtel', account_id: '432109876', link_type: 'Fiber',
        escalation_email: '', site_email: ''
      }]
    }
  });
  assert.equal(cleared.res.statusCode, 200);
  const row = (await call(app, 'GET', '/api/circuits', { session })).res.body.circuits.find((c) => c.site === 'LKSTCLR');
  assert.equal(row.escalationEmail, '');
  assert.equal(row.siteEmail, '');
});

test('circuits: add, update, inactivate, and delete keep one row per link', async () => {
  const { app } = await setup();
  const session = await login(app, 'admin@test.com');
  const first = await newCircuit(app, session, { site: 'LKST77', accountId: '111', linkType: 'Fiber' });
  assert.equal(first.active, true);
  const dup = await call(app, 'POST', '/api/circuits', {
    session,
    body: { site: 'lkst 77', isp: 'Airtel', accountId: '111', linkType: 'Fiber', supportEmail: 'a@b.c' }
  });
  assert.equal(dup.res.statusCode, 409);
  const second = await newCircuit(app, session, { site: 'LKST77', accountId: '222', linkType: 'Fiber' });
  const clash = await call(app, 'PUT', `/api/circuits/${second.id}`, {
    session,
    body: { site: 'LKST77', isp: 'Airtel', accountId: '111', linkType: 'Fiber' }
  });
  assert.equal(clash.res.statusCode, 409);
  const off = await call(app, 'PUT', `/api/circuits/${first.id}`, { session, body: { active: false } });
  assert.equal(off.res.statusCode, 200);
  assert.equal(off.res.body.circuit.active, false);
  assert.equal(off.res.body.circuit.isp, 'Airtel');
  const blocked = await call(app, 'POST', '/api/complaints', {
    session, body: { circuitId: first.id, issueType: 'Link down' }
  });
  assert.equal(blocked.res.statusCode, 400);
  const back = await call(app, 'PUT', `/api/circuits/${first.id}`, { session, body: { active: true } });
  assert.equal(back.res.body.circuit.active, true);
  const ticket = await call(app, 'POST', '/api/complaints', {
    session, body: { circuitId: first.id, issueType: 'Slow speed' }
  });
  assert.equal(ticket.res.statusCode, 201);
  const denied = await call(app, 'DELETE', `/api/circuits/${first.id}`, { session });
  assert.equal(denied.res.statusCode, 409);
  await call(app, 'PATCH', `/api/complaints/${ticket.res.body.complaint.id}`, {
    session, body: { status: 'resolved' }
  });
  const removed = await call(app, 'DELETE', `/api/circuits/${first.id}`, { session });
  assert.equal(removed.res.statusCode, 200);
  const missing = await call(app, 'DELETE', `/api/circuits/${first.id}`, { session });
  assert.equal(missing.res.statusCode, 404);
  const only = await call(app, 'POST', '/api/circuits/import', {
    session,
    body: { mode: 'create_only', rows: [{ site: 'LKST77', isp: 'Airtel', account_id: '222', link_type: 'Fiber' }] }
  });
  assert.equal(only.res.body.created, 0);
  assert.equal(only.res.body.errors.length, 1);
  const upd = await call(app, 'POST', '/api/circuits/import', {
    session,
    body: { mode: 'upsert', rows: [{ site: 'LKST77', isp: 'Airtel', account_id: '222', link_type: 'Fiber', plan: 'Updated plan' }] }
  });
  assert.equal(upd.res.body.updated, 1);
  assert.equal(upd.res.body.created, 0);
  const inactiveImport = await call(app, 'POST', '/api/circuits/import', {
    session,
    body: {
      mode: 'upsert',
      csvColumns: ['site', 'isp', 'account_id', 'link_type', 'active'],
      rows: [{ site: 'LKST77', isp: 'Airtel', account_id: '222', link_type: 'Fiber', active: 'inactive' }]
    }
  });
  assert.equal(inactiveImport.res.body.updated, 1);
  assert.equal(inactiveImport.res.body.created, 0);
  const row = (await call(app, 'GET', '/api/circuits', { session })).res.body.circuits.find((c) => c.id === second.id);
  assert.equal(row.active, false);
  assert.equal(row.plan, 'Updated plan');
  const stillOne = (await call(app, 'GET', '/api/circuits', { session })).res.body.circuits.filter((c) => c.site === 'LKST77');
  assert.equal(stillOne.length, 1);
});

test('complaints: raising Link down creates ticket and marks circuit down', async () => {
  const { app, store } = await setup();
  const session = await login(app, 'op@test.com');
  const circuit = await newCircuit(app, session);
  const first = await call(app, 'POST', '/api/complaints', { session, body: { circuitId: circuit.id, issueType: 'Link down' } });
  assert.equal(first.res.statusCode, 201);
  assert.match(first.res.body.complaint.ticket, /^CMP-\d{8}-01$/);
  assert.equal(first.res.body.complaint.raisedByName, 'Op');
  const second = await call(app, 'POST', '/api/complaints', { session, body: { circuitId: circuit.id, issueType: 'Slow speed' } });
  assert.match(second.res.body.complaint.ticket, /^CMP-\d{8}-02$/);
  const updated = await store.getCircuit(circuit.id);
  assert.ok(updated.downSince, 'circuit should be marked down');
});

test('complaints: resolving the last open complaint clears the down state', async () => {
  const { app, store } = await setup();
  const session = await login(app, 'op@test.com');
  const circuit = await newCircuit(app, session);
  const { res } = await call(app, 'POST', '/api/complaints', { session, body: { circuitId: circuit.id, issueType: 'Link down' } });
  const id = res.body.complaint.id;
  const resolved = await call(app, 'PATCH', `/api/complaints/${id}`, { session, body: { status: 'resolved' } });
  assert.equal(resolved.res.body.complaint.status, 'resolved');
  assert.ok(resolved.res.body.complaint.resolvedAt);
  const after = await store.getCircuit(circuit.id);
  assert.equal(after.downSince, null);
});

test('complaints: raising and closing without mail discards the ticket', async () => {
  const { app, store } = await setup();
  const op = await login(app, 'op@test.com');
  const circuit = await newCircuit(app, op);
  const { res } = await call(app, 'POST', '/api/complaints', { session: op, body: { circuitId: circuit.id, issueType: 'Link down' } });
  const id = res.body.complaint.id;
  assert.ok((await store.getCircuit(circuit.id)).downSince);
  const del = await call(app, 'DELETE', `/api/complaints/${id}`, { session: op });
  assert.equal(del.res.statusCode, 200);
  assert.equal(await store.getComplaint(id), null);
  assert.equal((await store.getCircuit(circuit.id)).downSince, null);
});

test('complaints: zapium ticket id is stored internally and stays out of ISP mail', async () => {
  const { app } = await setup();
  const session = await login(app, 'op@test.com');
  const viewer = await login(app, 'viewer@test.com');
  const circuit = await newCircuit(app, session);
  const raised = await call(app, 'POST', '/api/complaints', { session, body: { circuitId: circuit.id, issueType: 'Link down' } });
  const id = raised.res.body.complaint.id;
  assert.equal(raised.res.body.complaint.zapiumTicketId, '');
  const denied = await call(app, 'PATCH', `/api/complaints/${id}`, { session: viewer, body: { zapiumTicketId: 'ZP-9' } });
  assert.equal(denied.res.statusCode, 403);
  const patch = await call(app, 'PATCH', `/api/complaints/${id}`, { session, body: { zapiumTicketId: ' ZP-1001 ' } });
  assert.equal(patch.res.statusCode, 200);
  assert.equal(patch.res.body.complaint.zapiumTicketId, 'ZP-1001');
  const listed = await call(app, 'GET', '/api/complaints', { session });
  assert.equal(listed.res.body.complaints.find((c) => c.id === id).zapiumTicketId, 'ZP-1001');
  const def = await call(app, 'GET', `/api/mail/defaults/${id}?reply=0`, { session });
  assert.equal(def.res.statusCode, 200);
  assert.doesNotMatch(def.res.body.subject, /ZP-1001/);
  assert.doesNotMatch(def.res.body.body, /ZP-1001|Zapium/);
});

test('complaints: admin can delete complaint and clears link down when last open', async () => {
  const { app, store } = await setup();
  const admin = await login(app, 'admin@test.com');
  const op = await login(app, 'op@test.com');
  const circuit = await newCircuit(app, admin);
  const { res } = await call(app, 'POST', '/api/complaints', { session: op, body: { circuitId: circuit.id, issueType: 'Link down' } });
  const id = res.body.complaint.id;
  await configureSmtp(store);
  await call(app, 'POST', '/api/mail/send', { session: op, body: { complaintId: id } });
  const forbidden = await call(app, 'DELETE', `/api/complaints/${id}`, { session: op });
  assert.equal(forbidden.res.statusCode, 403);
  const del = await call(app, 'DELETE', `/api/complaints/${id}`, { session: admin });
  assert.equal(del.res.statusCode, 200);
  assert.equal(await store.getComplaint(id), null);
  const list = await call(app, 'GET', '/api/complaints', { session: admin });
  assert.equal(list.res.body.complaints.find((c) => c.id === id), undefined);
  const after = await store.getCircuit(circuit.id);
  assert.equal(after.downSince, null);
});

test('circuits: restore resolves all open complaints for the link', async () => {
  const { app, store } = await setup();
  const session = await login(app, 'admin@test.com');
  const circuit = await newCircuit(app, session);
  await call(app, 'POST', '/api/complaints', { session, body: { circuitId: circuit.id, issueType: 'Link down' } });
  await call(app, 'POST', '/api/complaints', { session, body: { circuitId: circuit.id, issueType: 'Slow speed' } });
  const { res } = await call(app, 'POST', `/api/circuits/${circuit.id}/restore`, { session });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.resolved, 2);
  const open = await store.openComplaintsForCircuit(circuit.id);
  assert.equal(open.length, 0);
});

test('permissions: viewer is read-only, operator cannot manage users', async () => {
  const { app } = await setup();
  const viewer = await login(app, 'viewer@test.com');
  const write = await call(app, 'POST', '/api/circuits', { session: viewer, body: { site: 'X', isp: 'Y' } });
  assert.equal(write.res.statusCode, 403);
  const op = await login(app, 'op@test.com');
  const users = await call(app, 'GET', '/api/users', { session: op });
  assert.equal(users.res.statusCode, 403);
});

test('users: admin can list and create users', async () => {
  const { app } = await setup();
  const session = await login(app, 'admin@test.com');
  const list = await call(app, 'GET', '/api/users', { session });
  assert.equal(list.res.statusCode, 200);
  assert.equal(list.res.body.users.length, 3);
  const created = await call(app, 'POST', '/api/users', {
    session,
    body: { email: 'new@test.com', name: 'New', role: 'viewer', password: 'longenough' }
  });
  assert.equal(created.res.statusCode, 201);
  assert.equal(created.res.body.user.email, 'new@test.com');
  const selfDelete = await call(app, 'DELETE', `/api/users/${created.res.body.user.id}`, { session });
  assert.equal(selfDelete.res.statusCode, 200);
});

test('gmail: status and sync report not-configured / not-connected cleanly', async () => {
  const { app } = await setup();
  const session = await login(app, 'admin@test.com');
  const status = await call(app, 'GET', '/api/gmail/status', { session });
  assert.equal(status.res.statusCode, 200);
  assert.equal(status.res.body.connected, false);
  const sync = await call(app, 'POST', '/api/gmail/sync/whatever', { session });
  assert.equal(sync.res.statusCode, 404);
});

test('gmail: sync of a known complaint fails gracefully when Gmail is not connected', async () => {
  const { app } = await setup();
  const session = await login(app, 'admin@test.com');
  const circuit = await newCircuit(app, session);
  const { res } = await call(app, 'POST', '/api/complaints', { session, body: { circuitId: circuit.id } });
  const sync = await call(app, 'POST', `/api/gmail/sync/${res.body.complaint.id}`, { session });
  assert.equal(sync.res.statusCode, 500);
  assert.match(sync.res.body.error, /Gmail is not connected/);
});

test('setup: first boot creates admin only; integrations configured later', async () => {
  const store = makeStore();
  const app = createApp({ store, sessionMw: (req, res, next) => next() });
  const status = await call(app, 'GET', '/api/setup/status');
  assert.equal(status.res.statusCode, 200);
  assert.equal(status.res.body.needsSetup, true);
  const done = await call(app, 'POST', '/api/setup', {
    body: {
      baseUrl: 'http://localhost:3015',
      admin: { email: 'root@test.com', name: 'Root', password: 'secret123' }
    }
  });
  assert.equal(done.res.statusCode, 201);
  assert.equal(done.res.body.user.role, 'admin');
  assert.equal((await store.countUsers()), 1);
  assert.equal(await settings.isGmailConfigured(store), false);
  const login = await call(app, 'POST', '/api/auth/login', { body: { email: 'root@test.com', password: 'secret123' } });
  assert.equal(login.res.statusCode, 200);
  const session = login.req.session;
  const patch = await call(app, 'PATCH', '/api/settings', {
    session,
    body: { gmail: { clientId: 'id', clientSecret: 'secret' } }
  });
  assert.equal(patch.res.statusCode, 200);
  assert.equal(await settings.isGmailConfigured(store), true);
});

test('mail: templates differ by issue type', async () => {
  const { app, store } = await setup();
  await configureSmtp(store);
  const session = await login(app, 'admin@test.com');
  const circuit = await newCircuit(app, session);
  const down = await call(app, 'POST', '/api/complaints', { session, body: { circuitId: circuit.id, issueType: 'Link down' } });
  const slow = await call(app, 'POST', '/api/complaints', { session, body: { circuitId: circuit.id, issueType: 'Slow speed' } });
  const downDef = await call(app, 'GET', `/api/mail/defaults/${down.res.body.complaint.id}`, { session });
  const slowDef = await call(app, 'GET', `/api/mail/defaults/${slow.res.body.complaint.id}`, { session });
  assert.match(downDef.res.body.subject, /Internet down/i);
  assert.match(slowDef.res.body.subject, /Slow internet speed/i);
  assert.equal(downDef.res.body.templateKey, 'link_down');
  assert.equal(slowDef.res.body.templateKey, 'slow_speed');
  assert.ok(Array.isArray(downDef.res.body.templates) && downDef.res.body.templates.length >= 4);
});

test('mail: escalation email is in CC on defaults and first SMTP send', async () => {
  lastSmtpMail = null;
  const { app, store } = await setup();
  await configureSmtp(store);
  const session = await login(app, 'admin@test.com');
  const circuit = await newCircuit(app, session, { escalationEmail: 'escalation@isp.example' });
  const { res } = await call(app, 'POST', '/api/complaints', { session, body: { circuitId: circuit.id, issueType: 'Link down' } });
  const def = await call(app, 'GET', `/api/mail/defaults/${res.body.complaint.id}`, { session });
  assert.ok(def.res.body.cc.includes('escalation@isp.example'));
  const sent = await call(app, 'POST', '/api/mail/send', {
    session,
    body: { complaintId: res.body.complaint.id, to: 'noc@isp.example' }
  });
  assert.equal(sent.res.statusCode, 200);
  assert.match(String(Array.isArray(lastSmtpMail.cc) ? lastSmtpMail.cc.join(',') : lastSmtpMail.cc || ''), /escalation@isp\.example/);
});

test('mail: circuit site email is included in CC when set', async () => {
  const { app, store } = await setup();
  await configureSmtp(store);
  const session = await login(app, 'admin@test.com');
  const circuit = await newCircuit(app, session, { siteEmail: 'store@example.com' });
  const { res } = await call(app, 'POST', '/api/complaints', { session, body: { circuitId: circuit.id, issueType: 'Link down' } });
  const def = await call(app, 'GET', `/api/mail/defaults/${res.body.complaint.id}`, { session });
  assert.ok(def.res.body.cc.includes('store@example.com'));
});

test('mail: sends complaint via SMTP with ticket in subject', async () => {
  lastSmtpMail = null;
  const { app, store } = await setup();
  await configureSmtp(store);
  const session = await login(app, 'admin@test.com');
  const circuit = await newCircuit(app, session);
  const { res } = await call(app, 'POST', '/api/complaints', { session, body: { circuitId: circuit.id, issueType: 'Link down' } });
  const sent = await call(app, 'POST', '/api/mail/send', { session, body: { complaintId: res.body.complaint.id } });
  assert.equal(sent.res.statusCode, 200);
  assert.match(lastSmtpMail.subject, new RegExp(res.body.complaint.ticket));
  assert.match(lastSmtpMail.subject, /LD-[a-f0-9]{8}/);
  const mailText = lastSmtpMail.text || lastSmtpMail.body || '';
  assert.match(mailText, /LinkDesk-Track-ID/);
  assert.match(mailText, /IST/);
  assert.doesNotMatch(mailText, /GMT/);
  assert.equal((mailText.match(/LinkDesk-Track-ID/g) || []).length, 1);
  assert.match(lastSmtpMail.to, /care@airtel\.example/);
  assert.match(lastSmtpMail.from, /ops@lenskart\.com/);
  assert.doesNotMatch(lastSmtpMail.from, /admin@test\.com/);
  const updated = await store.getComplaint(res.body.complaint.id);
  assert.equal(updated.mailStatus, 'awaiting_isp');
  const trail = await call(app, 'GET', `/api/complaints/${res.body.complaint.id}/messages`, { session });
  assert.equal(trail.res.body.messages.length, 1);
  assert.match(trail.res.body.messages[0].body, /LinkDesk-Track-ID/);
  assert.match(trail.res.body.messages[0].subject, /Internet down/);
  assert.match(updated.mailActivity || '', /from ops@lenskart\.com/);
});

test('settings: Gmail service account mode stores mailboxes', async () => {
  const { app, store } = await setup();
  const session = await login(app, 'admin@test.com');
  const saKey = JSON.stringify({
    type: 'service_account',
    client_id: '123456789',
    client_email: 'linkdesk@project.iam.gserviceaccount.com',
    private_key: '-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7\n-----END PRIVATE KEY-----\n'
  });
  const bad = await call(app, 'PATCH', '/api/settings', {
    session,
    body: { gmail: { authMode: 'service_account', serviceAccountKey: saKey, impersonateMailboxes: [] } }
  });
  assert.equal(bad.res.statusCode, 400);
  const ok = await call(app, 'PATCH', '/api/settings', {
    session,
    body: {
      gmail: {
        authMode: 'service_account',
        serviceAccountKey: saKey,
        impersonateMailboxes: ['netsoc@company.com', 'ops@company.com']
      }
    }
  });
  assert.equal(ok.res.statusCode, 200);
  assert.equal(ok.res.body.settings.gmail.authMode, 'service_account');
  const gmailApi = require('../server/gmail');
  const boxes = await gmailApi.listMailboxes(store);
  assert.equal(boxes.length, 2);
  assert.equal(boxes[0].email, 'netsoc@company.com');
  const status = await call(app, 'GET', '/api/gmail/status', { session });
  assert.equal(status.res.body.authMode, 'service_account');
  assert.equal(status.res.body.connected, true);
  assert.equal(ok.res.body.settings.gmail.delegationClientId, '123456789');
  assert.equal(ok.res.body.settings.gmail.delegationScope, 'https://www.googleapis.com/auth/gmail.readonly');
  const explained = gmailApi.explainGoogleAuthError(new Error('unauthorized_client: Client is unauthorized to retrieve access tokens using this method, or client not authorized for any of the scopes requested.'));
  assert.match(explained, /gmail\.readonly/);
  assert.match(explained, /Domain-wide delegation/);
});

test('settings: TLS cert/key saved in database (admin only)', async () => {
  const { app, store } = await setup();
  const op = await login(app, 'op@test.com');
  const denied = await call(app, 'PATCH', '/api/settings', {
    session: op,
    body: { tls: { httpsEnabled: true } }
  });
  assert.equal(denied.res.statusCode, 403);
  const admin = await login(app, 'admin@test.com');
  const bad = await call(app, 'PATCH', '/api/settings', {
    session: admin,
    body: { tls: { httpsEnabled: true, certPem: 'not-a-pem', keyPem: 'nope' } }
  });
  assert.equal(bad.res.statusCode, 400);
  const ok = await call(app, 'PATCH', '/api/settings', {
    session: admin,
    body: {
      tls: {
        httpEnabled: true,
        httpsEnabled: false,
        httpPort: 3015,
        httpsPort: 3443
      }
    }
  });
  assert.equal(ok.res.statusCode, 200);
  assert.equal(ok.res.body.settings.tls.httpEnabled, true);
  const raw = await store.getSetting('tlsConfig');
  assert.ok(raw);
});

test('settings: TLS save reloads HTTP listeners when server is bound', async () => {
  const { app, store } = await setup();
  const listen = require('../server/listen');
  const expressApp = app;
  await listen.startWebListeners(expressApp, {
    httpEnabled: true,
    httpsEnabled: false,
    httpPort: 0,
    httpsPort: 3443,
    redirectHttpToHttps: false,
    certPem: '',
    keyPem: ''
  });
  const session = await login(app, 'admin@test.com');
  const patched = await call(app, 'PATCH', '/api/settings', {
    session,
    body: { tls: { httpEnabled: true, httpsEnabled: false, httpPort: 3015, httpsPort: 3443 } }
  });
  assert.equal(patched.res.statusCode, 200);
  assert.ok(Array.isArray(patched.res.body.listenersReloaded));
  assert.ok(patched.res.body.listenersReloaded.includes('http'));
  await listen.closeAllServers();
});

test('mail: cannot reload full template after initial SMTP send', async () => {
  const { app, store } = await setup();
  await configureSmtp(store);
  const session = await login(app, 'admin@test.com');
  const circuit = await newCircuit(app, session);
  const { res } = await call(app, 'POST', '/api/complaints', { session, body: { circuitId: circuit.id, issueType: 'Link down' } });
  const cid = res.body.complaint.id;
  await call(app, 'POST', '/api/mail/send', { session, body: { complaintId: cid } });
  const blocked = await call(app, 'GET', `/api/mail/defaults/${cid}?reply=0`, { session });
  assert.equal(blocked.res.statusCode, 400);
  const ok = await call(app, 'GET', `/api/mail/defaults/${cid}`, { session });
  assert.equal(ok.res.body.composePhase, 'followup');
  assert.equal(ok.res.body.isReply, true);
  assert.ok(!/Our ticket ref:/.test(ok.res.body.body));
});

test('mail: messages include the first sent email even if it was not stored', async () => {
  const { app, store } = await setup();
  await configureSmtp(store);
  const session = await login(app, 'admin@test.com');
  const circuit = await newCircuit(app, session);
  const { res } = await call(app, 'POST', '/api/complaints', { session, body: { circuitId: circuit.id, issueType: 'Link down' } });
  const id = res.body.complaint.id;
  await store.updateComplaint(id, { mailStatus: 'awaiting_isp', mailActivity: 'Sent via SMTP from admin@test.com' });
  const trail = await call(app, 'GET', `/api/complaints/${id}/messages`, { session });
  assert.equal(trail.res.statusCode, 200);
  assert.equal(trail.res.body.messages.length, 1);
  assert.equal(trail.res.body.messages[0].direction, 'outbound');
  assert.match(trail.res.body.messages[0].subject, /Internet down/);
  assert.match(trail.res.body.messages[0].body, /LinkDesk-Track-ID/);
});

test('mail: follow-up defaults after ISP replied use Re: and the configured mailbox', async () => {
  const { app, store } = await setup();
  await configureSmtp(store);
  const session = await login(app, 'op@test.com');
  const circuit = await newCircuit(app, session);
  const { res } = await call(app, 'POST', '/api/complaints', { session, body: { circuitId: circuit.id, issueType: 'Link down' } });
  const cid = res.body.complaint.id;
  await call(app, 'POST', '/api/mail/send', { session, body: { complaintId: cid } });
  await store.updateComplaint(cid, {
    mailStatus: 'isp_replied',
    lastMailSnippet: 'Engineer assigned',
    mailActivity: '[x] Sent via SMTP from op@test.com'
  });
  const def = await call(app, 'GET', `/api/mail/defaults/${cid}`, { session });
  assert.equal(def.res.statusCode, 200);
  assert.equal(def.res.body.isReply, true);
  assert.match(def.res.body.subject, /^Re:/i);
  assert.match(def.res.body.body, /Network Ops/);
  assert.doesNotMatch(def.res.body.body, /\nOp\n/);
  assert.equal(def.res.body.fromEmail, 'ops@lenskart.com');
  assert.equal(def.res.body.fromName, 'Network Ops');
});

test('mail: a screenshot is sent and can be opened on the ticket', async () => {
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  lastSmtpMail = null;
  const { app, store } = await setup();
  await configureSmtp(store);
  const session = await login(app, 'op@test.com');
  const circuit = await newCircuit(app, session);
  const { res } = await call(app, 'POST', '/api/complaints', { session, body: { circuitId: circuit.id, issueType: 'Link down' } });
  const id = res.body.complaint.id;
  const sent = await call(app, 'POST', '/api/mail/send', {
    session,
    body: { complaintId: id, attachments: [{ name: 'shot.png', type: 'image/png', data: png }] }
  });
  assert.equal(sent.res.statusCode, 200, JSON.stringify(sent.res.body));
  assert.equal(lastSmtpMail.attachments.length, 1);
  assert.equal(lastSmtpMail.attachments[0].filename, 'shot.png');
  const trail = await call(app, 'GET', `/api/complaints/${id}/messages`, { session });
  const files = trail.res.body.messages[0].attachments;
  assert.equal(files.length, 1);
  assert.equal(files[0].mime, 'image/png');
  const file = await call(app, 'GET', `/api/complaints/${id}/attachments/${files[0].id}`, { session });
  assert.equal(file.res.statusCode, 200);
  assert.ok(Buffer.isBuffer(file.res.body));
  assert.equal(file.res.body.toString('base64'), png);
});

test('mail: fetched mail keeps a picture from the body and a file attachment', async () => {
  const { extractGmailFiles } = require('../server/mail-files');
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const pdf = Buffer.from('%PDF-1.1');
  const gmail = {
    users: { messages: { attachments: { get: async () => ({ data: { data: pdf.toString('base64url') } }) } } }
  };
  const payload = {
    mimeType: 'multipart/mixed',
    parts: [
      { mimeType: 'text/plain', body: { data: Buffer.from('Hi Poola').toString('base64') } },
      { mimeType: 'text/html', body: { data: Buffer.from(`<img src="data:image/png;base64,${png.toString('base64')}">`).toString('base64') } },
      { mimeType: 'application/pdf', filename: 'rack.pdf', body: { attachmentId: 'att-pdf' } }
    ]
  };
  const files = await extractGmailFiles(gmail, 'm1', payload);
  assert.ok(files.some((f) => f.mime === 'image/png' && f.inline));
  assert.ok(files.some((f) => f.filename === 'rack.pdf'));
});

test('mail: conversation keeps only the new reply, not the quoted thread', () => {
  const { freshMailText } = require('../server/mail-util');
  const raw = [
    'Hi Poola,',
    '',
    'We formatted the PC, and it is dhcp only and not getting ip, can you align',
    'some one for this.',
    '',
    'On Wed, Dec 23, 2026 at 12:42 PM Poola Ganesh <ganesh@orientindia.net> wrote:',
    '',
    '> Hi Ravi Verma,',
    '> Yesterday, during the video call, we tested the internet connectivity'
  ].join('\n');
  const fresh = freshMailText(raw);
  assert.match(fresh, /Hi Poola/);
  assert.match(fresh, /formatted the PC/);
  assert.doesNotMatch(fresh, /wrote:/);
  assert.doesNotMatch(fresh, /Yesterday/);
  const wrapped = 'Hi Ganesh,\n\nwe checked\n\nOn Wed, Dec 23, 2026 at 12:24 PM Surya Kant Tripathi <\nsurya.tripathi@lenskart.com> wrote:\n\n> Hi team,\n> Site: LKST464';
  const short = freshMailText(wrapped);
  assert.match(short, /we checked/);
  assert.doesNotMatch(short, /LKST464/);
});

test('store: ISO mail timestamps convert to Date for MySQL', () => {
  const { toSqlDate } = require('../server/store');
  const d = toSqlDate('2026-12-22T18:39:20.000Z');
  assert.ok(d instanceof Date);
  assert.equal(d.toISOString(), '2026-12-22T18:39:20.000Z');
  assert.equal(toSqlDate(null), null);
  assert.equal(toSqlDate(''), null);
});

test('gmail: sync stores the ISP reply in the mail trail', async () => {
  const { app, store } = await setup();
  await configureGmail(store);
  await store.setSetting('gmailTokens', JSON.stringify({ refresh_token: 'x' }));
  const session = await login(app, 'op@test.com');
  const circuit = await newCircuit(app, session);
  const { res } = await call(app, 'POST', '/api/complaints', { session, body: { circuitId: circuit.id, issueType: 'Link down' } });
  const ticket = res.body.complaint.ticket;
  const prevGet = fakeGmail.users.threads.get;
  fakeGmail.users.threads.get = async ({ id }) => {
    const thread = await prevGet({ id });
    const subject = thread.data.messages[0].payload.headers.find((h) => h.name === 'Subject');
    if (subject) subject.value = `Re: Internet down [${ticket}]`;
    return thread;
  };
  let sync;
  try {
    sync = await call(app, 'POST', `/api/gmail/sync/${res.body.complaint.id}`, { session });
  } finally {
    fakeGmail.users.threads.get = prevGet;
  }
  assert.equal(sync.res.statusCode, 200);
  assert.equal(sync.res.body.messages.length, 1);
  assert.equal(sync.res.body.messages[0].direction, 'inbound');
  assert.match(sync.res.body.messages[0].body, /looking into it/);
  const trail = await call(app, 'GET', `/api/complaints/${res.body.complaint.id}/messages`, { session });
  assert.ok(trail.res.body.messages.some((m) => m.direction === 'inbound' && /looking into it/.test(m.body)));
  assert.ok(trail.res.body.messages.some((m) => m.direction === 'outbound'));
  const updated = await store.getComplaint(res.body.complaint.id);
  assert.ok(updated.gmailThreadId);
  assert.ok(updated.gmailSyncedAt);
  assert.equal(updated.mailStatus, 'isp_replied');
  assert.equal(updated.mailInboundCount, 1);
  assert.match(updated.mailActivity || '', /ISP reply/);
});

test('gmail: lenskart and dealskart replies are not an ISP reply', async () => {
  const { isInternalMail } = require('../server/gmail');
  assert.equal(isInternalMail('Ravi Verma <ravi.verma1@lenskart.in>'), true);
  assert.equal(isInternalMail('store@fos.lenskart.in'), true);
  assert.equal(isInternalMail('ravikumar.k@dealskart.com'), true);
  assert.equal(isInternalMail('NOC <noc@isp.example>'), false);
  const prev = fakeGmail.users.threads.get;
  const { app, store } = await setup();
  await configureGmail(store);
  await store.setSetting('gmailTokens', JSON.stringify({ refresh_token: 'x' }));
  const session = await login(app, 'op@test.com');
  const circuit = await newCircuit(app, session);
  const { res } = await call(app, 'POST', '/api/complaints', { session, body: { circuitId: circuit.id, issueType: 'Link down' } });
  const ticket = res.body.complaint.ticket;
  fakeGmail.users.threads.get = async ({ id }) => ({
    data: {
      messages: [{
        id: 'm-lk',
        threadId: id,
        internalDate: String(Date.now()),
        snippet: 'Checking from our side',
        payload: {
          mimeType: 'text/plain',
          headers: [
            { name: 'From', value: 'Ravi <ravi.verma1@lenskart.in>' },
            { name: 'To', value: 'ops@lenskart.com' },
            { name: 'Subject', value: `Re: Internet down [${ticket}]` }
          ],
          body: { data: Buffer.from('Checking from our side.').toString('base64') }
        }
      }, {
        id: 'm-dk',
        threadId: id,
        internalDate: String(Date.now()),
        snippet: 'Noted',
        payload: {
          mimeType: 'text/plain',
          headers: [
            { name: 'From', value: 'Kumar <ravikumar.k@dealskart.com>' },
            { name: 'To', value: 'ops@lenskart.com' },
            { name: 'Subject', value: `Re: Internet down [${ticket}]` }
          ],
          body: { data: Buffer.from('Noted from Dealskart.').toString('base64') }
        }
      }]
    }
  });
  try {
    const sync = await call(app, 'POST', `/api/gmail/sync/${res.body.complaint.id}`, { session });
    assert.equal(sync.res.statusCode, 200);
    assert.equal(sync.res.body.messages.length, 2);
    const updated = await store.getComplaint(res.body.complaint.id);
    assert.equal(updated.mailStatus, 'awaiting_isp');
    assert.equal(updated.mailInboundCount, 0);
    assert.doesNotMatch(updated.mailActivity || '', /ISP \(/);
  } finally {
    fakeGmail.users.threads.get = prev;
  }
});

test('gmail: a later Lenskart reply clears ISP replied', async () => {
  const prev = fakeGmail.users.threads.get;
  const { app, store } = await setup();
  await configureGmail(store);
  await store.setSetting('gmailTokens', JSON.stringify({ refresh_token: 'x' }));
  const session = await login(app, 'op@test.com');
  const circuit = await newCircuit(app, session);
  const { res } = await call(app, 'POST', '/api/complaints', { session, body: { circuitId: circuit.id, issueType: 'Link down' } });
  const ticket = res.body.complaint.ticket;
  const older = String(Date.now() - 10 * 60 * 1000);
  const newer = String(Date.now());
  fakeGmail.users.threads.get = async ({ id }) => ({
    data: {
      messages: [{
        id: 'm-isp',
        threadId: id,
        internalDate: older,
        snippet: 'Please share the store manager contact',
        payload: {
          mimeType: 'text/plain',
          headers: [
            { name: 'From', value: 'Service | Fishers <servicedesk@fisherstele.com>' },
            { name: 'To', value: 'ops@lenskart.com' },
            { name: 'Subject', value: `Re: Internet down [${ticket}]` }
          ],
          body: { data: Buffer.from('Please share the store manager contact.').toString('base64') }
        }
      }, {
        id: 'm-sunil',
        threadId: id,
        internalDate: newer,
        snippet: 'PFB SM contact details',
        payload: {
          mimeType: 'text/plain',
          headers: [
            { name: 'From', value: 'Sunil Panchal <sunil.panchal@lenskart.com>' },
            { name: 'To', value: 'Service | Fishers <servicedesk@fisherstele.com>' },
            { name: 'Subject', value: `Re: Internet down [${ticket}]` }
          ],
          body: { data: Buffer.from('PFB SM contact details.').toString('base64') }
        }
      }]
    }
  });
  try {
    const sync = await call(app, 'POST', `/api/gmail/sync/${res.body.complaint.id}`, { session });
    assert.equal(sync.res.statusCode, 200);
    const updated = await store.getComplaint(res.body.complaint.id);
    assert.equal(updated.mailStatus, 'awaiting_isp');
    assert.equal(updated.mailInboundCount, 1);
    assert.match(updated.lastMailSnippet || '', /SM contact/);
    assert.match(updated.mailActivity || '', /fisherstele.com/);
  } finally {
    fakeGmail.users.threads.get = prev;
  }
});

test('gmail: fetched staff replies stay internal and the original send stays in the thread', async () => {
  const prev = fakeGmail.users.threads.get;
  const { app, store } = await setup();
  await configureSmtp(store);
  await configureGmail(store);
  await store.setSetting('gmailTokens', JSON.stringify({ refresh_token: 'x' }));
  await store.setSetting('gmailEmail', 'ravi.verma1@lenskart.in');
  const session = await login(app, 'op@test.com');
  const circuit = await newCircuit(app, session);
  const { res } = await call(app, 'POST', '/api/complaints', { session, body: { circuitId: circuit.id, issueType: 'Other' } });
  const complaint = res.body.complaint;
  await store.updateComplaint(complaint.id, { mailStatus: 'awaiting_isp', mailActivity: 'Sent via SMTP from ops@lenskart.com' });
  const ticket = complaint.ticket;
  fakeGmail.users.threads.get = async ({ id }) => ({
    data: {
      messages: [{
        id: 'm-surya',
        threadId: id,
        internalDate: String(Date.now() - 10 * 60 * 1000),
        snippet: 'Hi team, We are reporting an issue with a vendor service',
        payload: {
          mimeType: 'text/plain',
          headers: [
            { name: 'From', value: 'Surya Kant Tripathi <surya.tripathi@lenskart.com>' },
            { name: 'To', value: 'ganesh@orientindia.net' },
            { name: 'Subject', value: `General ISP issue [${ticket}]` }
          ],
          body: { data: Buffer.from('Hi team, vendor service is down.').toString('base64') }
        }
      }, {
        id: 'm-ravi',
        threadId: id,
        internalDate: String(Date.now()),
        snippet: 'we checked',
        payload: {
          mimeType: 'text/plain',
          headers: [
            { name: 'From', value: 'Ravi Verma <ravi.verma1@lenskart.in>' },
            { name: 'To', value: 'ganesh@orientindia.net' },
            { name: 'Subject', value: `Re: General ISP issue [${ticket}]` }
          ],
          body: { data: Buffer.from('Hi Ganesh, we checked').toString('base64') }
        }
      }]
    }
  });
  try {
    const sync = await call(app, 'POST', `/api/gmail/sync/${complaint.id}`, { session });
    assert.equal(sync.res.statusCode, 200);
    const synced = sync.res.body.messages;
    assert.equal(synced.length, 2);
    const surya = synced.find((m) => /surya\.tripathi/.test(m.fromAddr));
    const ravi = synced.find((m) => /ravi\.verma1/.test(m.fromAddr));
    assert.equal(surya.direction, 'inbound');
    assert.equal(ravi.direction, 'inbound');
    const trail = await call(app, 'GET', `/api/complaints/${complaint.id}/messages`, { session });
    assert.equal(trail.res.body.messages.length, 2);
    assert.ok(trail.res.body.messages.every((m) => m.direction !== 'outbound'));
  } finally {
    fakeGmail.users.threads.get = prev;
  }
});

test('auth: OIDC login route redirects when configured', async () => {
  const { app, store } = await setup();
  await configureOidc(store);
  const { res, req } = await call(app, 'GET', '/api/auth/oidc/login');
  assert.equal(res.statusCode, 302);
  assert.equal(res.redirected, 'https://idp.example/auth');
  assert.ok(req.session.oidc.state);
  assert.ok(req.session.oidc.codeVerifier);
});

test('auth: OIDC callback shows the identity provider error', async () => {
  const { app, store } = await setup();
  await configureOidc(store);
  const { res } = await call(app, 'GET', '/api/auth/oidc/callback?error=invalid_request&error_description=PKCE%20code_challenge%20required');
  assert.equal(res.statusCode, 400);
  assert.match(String(res.body), /PKCE code_challenge required/);
});