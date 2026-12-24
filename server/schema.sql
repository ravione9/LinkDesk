-- LinkDesk schema. Applied automatically on boot (idempotent).
CREATE TABLE IF NOT EXISTS users (
  id            BIGINT AUTO_INCREMENT PRIMARY KEY,
  email         VARCHAR(190) NOT NULL UNIQUE,
  name          VARCHAR(190) DEFAULT '',
  passwordHash  VARCHAR(255) NULL,
  role          ENUM('admin','operator','viewer') NOT NULL DEFAULT 'operator',
  authType      ENUM('local','oidc') NOT NULL DEFAULT 'local',
  createdAt     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS circuits (
  id              CHAR(36) PRIMARY KEY,
  site            VARCHAR(190) NOT NULL,
  address         TEXT,
  siteEmail       VARCHAR(190) DEFAULT '',
  smName          VARCHAR(190) DEFAULT '',
  smPhone         VARCHAR(80) DEFAULT '',
  isp             VARCHAR(190) NOT NULL,
  accountId       VARCHAR(120) DEFAULT '',
  lineId          VARCHAR(120) DEFAULT '',
  linkType        VARCHAR(60) DEFAULT 'Fiber',
  plan            VARCHAR(190) DEFAULT '',
  bandwidthMbps   INT NULL,
  ipAddress       VARCHAR(120) DEFAULT '',
  monthlyCost     DECIMAL(12,2) NULL,
  renewalDate     DATE NULL,
  supportEmail    VARCHAR(4000) DEFAULT '',
  supportPhone    VARCHAR(120) DEFAULT '',
  escalationEmail VARCHAR(190) DEFAULT '',
  notes           TEXT,
  remark          VARCHAR(2000) DEFAULT '',
  downSince       DATETIME NULL,
  active          TINYINT(1) NOT NULL DEFAULT 1,
  createdAt       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedAt       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS vendors (
  id              CHAR(36) PRIMARY KEY,
  name            VARCHAR(190) NOT NULL,
  supportEmail    VARCHAR(4000) DEFAULT '',
  supportPhone    VARCHAR(120) DEFAULT '',
  escalationEmail VARCHAR(190) DEFAULT '',
  accountManager  VARCHAR(190) DEFAULT '',
  portalUrl       VARCHAR(512) DEFAULT '',
  notes           TEXT,
  createdAt       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedAt       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS vendor_assets (
  id              CHAR(36) PRIMARY KEY,
  vendorId        CHAR(36) NOT NULL,
  site            VARCHAR(190) NOT NULL,
  address         TEXT,
  siteEmail       VARCHAR(190) DEFAULT '',
  smName          VARCHAR(190) DEFAULT '',
  smPhone         VARCHAR(80) DEFAULT '',
  category        ENUM('managed_link','firewall','wifi','other') NOT NULL DEFAULT 'managed_link',
  label           VARCHAR(190) DEFAULT '',
  quantity        INT NOT NULL DEFAULT 1,
  deviceBrand     VARCHAR(80) DEFAULT '',
  deviceModel     VARCHAR(120) DEFAULT '',
  deviceSerial    VARCHAR(120) DEFAULT '',
  vendorRef       VARCHAR(120) DEFAULT '',
  plan            VARCHAR(190) DEFAULT '',
  bandwidthMbps   INT NULL,
  supportEmail    VARCHAR(4000) DEFAULT '',
  supportPhone    VARCHAR(120) DEFAULT '',
  escalationEmail VARCHAR(190) DEFAULT '',
  notes           TEXT,
  downSince       DATETIME NULL,
  active          TINYINT(1) NOT NULL DEFAULT 1,
  createdAt       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedAt       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_vendor_asset_site (site),
  INDEX idx_vendor_asset_vendor (vendorId),
  CONSTRAINT fk_vendor_assets_vendor FOREIGN KEY (vendorId) REFERENCES vendors(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS complaints (
  id             CHAR(36) PRIMARY KEY,
  circuitId      CHAR(36) NULL,
  vendorAssetId  CHAR(36) NULL,
  ticket         VARCHAR(40) NOT NULL,
  zapiumTicketId VARCHAR(80) DEFAULT '',
  mailTrackId    VARCHAR(32) NULL,
  mailCc         TEXT,
  site           VARCHAR(190) DEFAULT '',
  isp            VARCHAR(190) DEFAULT '',
  accountId      VARCHAR(120) DEFAULT '',
  issueType      VARCHAR(80) DEFAULT 'Link down',
  raisedByName   VARCHAR(190) DEFAULT '',
  notes          TEXT,
  raisedAt       DATETIME NOT NULL,
  status         ENUM('open','resolved') NOT NULL DEFAULT 'open',
  resolvedAt     DATETIME NULL,
  autoResolved   TINYINT(1) NOT NULL DEFAULT 0,
  gmailThreadId  VARCHAR(64) NULL,
  gmailSyncedAt  DATETIME NULL,
  mailStatus     ENUM('none','awaiting_isp','isp_replied') NOT NULL DEFAULT 'none',
  lastMailAt     DATETIME NULL,
  lastMailSnippet VARCHAR(512) DEFAULT '',
  mailInboundCount INT NOT NULL DEFAULT 0,
  mailActivity   TEXT,
  updatedAt      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  createdAt      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_ticket (ticket),
  INDEX idx_status (status),
  INDEX idx_circuit (circuitId),
  CONSTRAINT fk_complaints_circuit FOREIGN KEY (circuitId) REFERENCES circuits(id) ON DELETE SET NULL,
  CONSTRAINT fk_complaints_vendor_asset FOREIGN KEY (vendorAssetId) REFERENCES vendor_assets(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS complaint_messages (
  id              BIGINT AUTO_INCREMENT PRIMARY KEY,
  complaintId     CHAR(36) NOT NULL,
  gmailMessageId  VARCHAR(64) NOT NULL,
  threadId        VARCHAR(64) DEFAULT '',
  fromAddr        VARCHAR(255) DEFAULT '',
  toAddr          VARCHAR(512) DEFAULT '',
  subject         VARCHAR(512) DEFAULT '',
  snippet         VARCHAR(512) DEFAULT '',
  body            MEDIUMTEXT,
  sentAt          DATETIME NULL,
  direction       ENUM('outbound','inbound') NOT NULL DEFAULT 'inbound',
  createdAt       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uniq_msg (complaintId, gmailMessageId),
  INDEX idx_complaint (complaintId),
  CONSTRAINT fk_messages_complaint FOREIGN KEY (complaintId) REFERENCES complaints(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS complaint_attachments (
  id              CHAR(36) PRIMARY KEY,
  complaintId     CHAR(36) NOT NULL,
  gmailMessageId  VARCHAR(64) NOT NULL,
  filename        VARCHAR(255) NOT NULL,
  mime            VARCHAR(120) NOT NULL,
  size            INT NOT NULL,
  inlineFlag      TINYINT(1) NOT NULL DEFAULT 0,
  contentId       VARCHAR(255) DEFAULT '',
  data            MEDIUMBLOB,
  createdAt       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_att_msg (complaintId, gmailMessageId),
  CONSTRAINT fk_att_complaint FOREIGN KEY (complaintId) REFERENCES complaints(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS ill_links (
  id                CHAR(36) PRIMARY KEY,
  site              VARCHAR(190) NOT NULL,
  address           TEXT,
  siteEmail         VARCHAR(190) DEFAULT '',
  smName            VARCHAR(190) DEFAULT '',
  smPhone           VARCHAR(80) DEFAULT '',
  isp               VARCHAR(190) NOT NULL,
  accountId         VARCHAR(120) DEFAULT '',
  plan              VARCHAR(190) DEFAULT '',
  bandwidthMbps     INT NULL,
  pingHost          VARCHAR(190) NOT NULL,
  supportEmail      VARCHAR(190) DEFAULT '',
  supportPhone      VARCHAR(80) DEFAULT '',
  escalationEmail   VARCHAR(190) DEFAULT '',
  mailFromName      VARCHAR(190) DEFAULT '',
  mailFromEmail     VARCHAR(190) DEFAULT '',
  notes             TEXT,
  monitoringEnabled TINYINT(1) NOT NULL DEFAULT 1,
  downSince         DATETIME NULL,
  alertSentAt       DATETIME NULL,
  lastPingAt        DATETIME NULL,
  lastPingOk        TINYINT(1) NULL,
  lastRttMs         INT NULL,
  lastPingError     VARCHAR(255) DEFAULT '',
  createdAt         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedAt         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_ill_site (site)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS ill_ping_log (
  id          BIGINT AUTO_INCREMENT PRIMARY KEY,
  illLinkId   CHAR(36) NOT NULL,
  checkedAt   DATETIME NOT NULL,
  ok          TINYINT(1) NOT NULL,
  rttMs       INT NULL,
  error       VARCHAR(255) DEFAULT '',
  INDEX idx_ill_ping_link (illLinkId, checkedAt),
  CONSTRAINT fk_ill_ping_link FOREIGN KEY (illLinkId) REFERENCES ill_links(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS app_settings (
  k  VARCHAR(64) PRIMARY KEY,
  v  MEDIUMTEXT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;