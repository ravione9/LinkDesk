const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');

let pool = null;

function config() {
  return {
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'linkdesk',
    password: process.env.DB_PASSWORD || 'linkdesk-password',
    database: process.env.DB_NAME || 'linkdesk',
    waitForConnections: true,
    connectionLimit: 10,
    multipleStatements: true,
    charset: 'utf8mb4'
  };
}

function getPool() {
  if (!pool) pool = mysql.createPool(config());
  return pool;
}

async function query(sql, params) {
  const [rows] = await getPool().query(sql, params);
  return rows;
}

async function waitForDb(attempts = 40, delayMs = 2000) {
  let lastErr;
  for (let i = 0; i < attempts; i++) {
    try {
      await query('SELECT 1');
      return;
    } catch (err) {
      lastErr = err;
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
  throw lastErr;
}

async function initSchema() {
  const sql = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
  await getPool().query(sql);
  await migrateSchema();
}

const crypto = require('crypto');

async function backfillMailTrackIds() {
  const rows = await query('SELECT id FROM complaints WHERE mailTrackId IS NULL OR mailTrackId = ""');
  for (const r of rows) {
    await query('UPDATE complaints SET mailTrackId = ? WHERE id = ?', [`LD-${crypto.randomBytes(4).toString('hex')}`, r.id]);
  }
}

async function migrateSchema() {
  const alters = [
    `ALTER TABLE complaints ADD COLUMN mailStatus ENUM('none','awaiting_isp','isp_replied') NOT NULL DEFAULT 'none'`,
    `ALTER TABLE complaints ADD COLUMN lastMailAt DATETIME NULL`,
    `ALTER TABLE complaints ADD COLUMN lastMailSnippet VARCHAR(512) DEFAULT ''`,
    `ALTER TABLE complaints ADD COLUMN mailInboundCount INT NOT NULL DEFAULT 0`,
    `ALTER TABLE complaints ADD COLUMN mailActivity TEXT`,
    `ALTER TABLE complaints ADD COLUMN mailTrackId VARCHAR(32) NULL`,
    `ALTER TABLE complaints ADD COLUMN mailCc TEXT`,
    `CREATE UNIQUE INDEX uniq_mail_track ON complaints (mailTrackId)`,
    `ALTER TABLE circuits ADD COLUMN address TEXT`,
    `ALTER TABLE circuits ADD COLUMN siteEmail VARCHAR(190) DEFAULT ''`,
    `ALTER TABLE circuits ADD COLUMN smName VARCHAR(190) DEFAULT ''`,
    `ALTER TABLE circuits ADD COLUMN smPhone VARCHAR(80) DEFAULT ''`,
    `ALTER TABLE complaints ADD COLUMN vendorAssetId CHAR(36) NULL`,
    `ALTER TABLE complaints ADD CONSTRAINT fk_complaints_vendor_asset FOREIGN KEY (vendorAssetId) REFERENCES vendor_assets(id) ON DELETE SET NULL`,
    `ALTER TABLE vendors ADD COLUMN escalationEmail VARCHAR(190) DEFAULT ''`,
    `ALTER TABLE circuits MODIFY supportEmail VARCHAR(4000) DEFAULT ''`,
    `ALTER TABLE circuits MODIFY supportPhone VARCHAR(120) DEFAULT ''`,
    `ALTER TABLE vendor_assets MODIFY supportEmail VARCHAR(4000) DEFAULT ''`,
    `ALTER TABLE vendor_assets MODIFY supportPhone VARCHAR(120) DEFAULT ''`,
    `ALTER TABLE circuits MODIFY escalationEmail VARCHAR(4000) DEFAULT ''`,
    `ALTER TABLE circuits MODIFY siteEmail VARCHAR(4000) DEFAULT ''`,
    `ALTER TABLE vendor_assets MODIFY escalationEmail VARCHAR(4000) DEFAULT ''`,
    `ALTER TABLE vendor_assets MODIFY siteEmail VARCHAR(4000) DEFAULT ''`,
    `ALTER TABLE vendors MODIFY escalationEmail VARCHAR(4000) DEFAULT ''`,
    `ALTER TABLE complaint_messages MODIFY toAddr TEXT`,
    `ALTER TABLE complaint_messages ADD COLUMN ccAddr TEXT`,
    `ALTER TABLE complaints ADD COLUMN zapiumTicketId VARCHAR(80) DEFAULT ''`,
    `ALTER TABLE complaints ADD COLUMN raisedByName VARCHAR(190) DEFAULT ''`,
    `ALTER TABLE complaints ADD COLUMN updatedAt DATETIME NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP`,
    `ALTER TABLE circuits ADD COLUMN lineId VARCHAR(120) DEFAULT ''`,
    `ALTER TABLE circuits ADD COLUMN remark VARCHAR(2000) DEFAULT ''`,
    `ALTER TABLE circuits ADD COLUMN active TINYINT(1) NOT NULL DEFAULT 1`,
    `ALTER TABLE vendor_assets ADD COLUMN active TINYINT(1) NOT NULL DEFAULT 1`
  ];
  for (const sql of alters) {
    try {
      await query(sql);
    } catch (err) {
      if (!['ER_DUP_FIELDNAME', 'ER_DUP_KEYNAME', 'ER_FK_DUP_NAME', 'ER_CANT_CREATE_TABLE', 'ER_NO_REFERENCED_ROW_2'].includes(err.code)) throw err;
    }
  }
  await backfillMailTrackIds();
}

module.exports = { getPool, query, waitForDb, initSchema, config };