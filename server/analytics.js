/** Operations metrics for the overview dashboard. */

function msBetween(a, b) {
  return new Date(b).getTime() - new Date(a).getTime();
}

function computeOverview(complaints, circuits, { slaTargetHours = 4 } = {}) {
  const now = Date.now();
  const slaMs = Math.max(1, Number(slaTargetHours) || 4) * 3600000;
  const d30 = now - 30 * 86400000;
  const d90 = now - 90 * 86400000;

  const open = complaints.filter((c) => c.status === 'open');
  const resolved90 = complaints.filter(
    (c) => c.status !== 'open' && c.resolvedAt && new Date(c.resolvedAt).getTime() >= d90
  );
  let mttrMs = null;
  if (resolved90.length) {
    const sum = resolved90.reduce((s, c) => s + msBetween(c.raisedAt, c.resolvedAt), 0);
    mttrMs = Math.round(sum / resolved90.length);
  }

  const downCircuits = circuits.filter((c) => c.downSince && c.active !== false && c.active !== 0).length;

  const slaBreaches = [];
  const actionQueue = [];

  function queueItem(c, reason, priority) {
    const ageMs = now - new Date(c.raisedAt).getTime();
    actionQueue.push({
      id: c.id,
      ticket: c.ticket,
      site: c.site,
      isp: c.isp,
      mailStatus: c.mailStatus || 'none',
      reason,
      priority,
      ageMs,
      slaBreached: ageMs > slaMs
    });
  }

  for (const c of open) {
    const ageMs = now - new Date(c.raisedAt).getTime();
    if (ageMs > slaMs) slaBreaches.push(c);
    if (c.mailStatus === 'isp_replied') queueItem(c, 'ISP replied — confirm restore & resolve', 1);
    else if (ageMs > slaMs && c.mailStatus !== 'awaiting_isp') queueItem(c, 'Past SLA — send or escalate to ISP', 2);
    else if (ageMs > slaMs) queueItem(c, 'Past SLA — chase ISP for update', 3);
    else if (c.mailStatus === 'awaiting_isp' && ageMs > slaMs * 0.75) {
      queueItem(c, 'Awaiting ISP response', 4);
    }
  }

  actionQueue.sort((a, b) => a.priority - b.priority || b.ageMs - a.ageMs);

  const awaitingIsp = open.filter((c) => c.mailStatus === 'awaiting_isp').length;
  const ispRepliedOpen = open.filter((c) => c.mailStatus === 'isp_replied').length;
  const resolved30 = complaints.filter(
    (c) => c.status !== 'open' && c.resolvedAt && new Date(c.resolvedAt).getTime() >= d30
  ).length;
  const raised30 = complaints.filter((c) => new Date(c.raisedAt).getTime() >= d30).length;

  const byIsp = {};
  for (const c of complaints) {
    const isp = String(c.isp || 'Unknown').trim() || 'Unknown';
    if (!byIsp[isp]) {
      byIsp[isp] = { isp, open: 0, raised30d: 0, resolved30d: 0, resolveMsSum: 0, resolveCount: 0 };
    }
    const row = byIsp[isp];
    if (c.status === 'open') row.open += 1;
    if (new Date(c.raisedAt).getTime() >= d30) row.raised30d += 1;
    if (c.status !== 'open' && c.resolvedAt) {
      const resT = new Date(c.resolvedAt).getTime();
      if (resT >= d30) {
        row.resolved30d += 1;
        row.resolveMsSum += msBetween(c.raisedAt, c.resolvedAt);
        row.resolveCount += 1;
      }
    }
  }

  const ispScorecard = Object.values(byIsp)
    .map((row) => ({
      isp: row.isp,
      open: row.open,
      raised30d: row.raised30d,
      resolved30d: row.resolved30d,
      avgResolveMs: row.resolveCount ? Math.round(row.resolveMsSum / row.resolveCount) : null
    }))
    .sort((a, b) => b.open - a.open || b.raised30d - a.raised30d)
    .slice(0, 12);

  let longestOpenMs = 0;
  let longestOpenTicket = null;
  for (const c of open) {
    const ageMs = now - new Date(c.raisedAt).getTime();
    if (ageMs > longestOpenMs) {
      longestOpenMs = ageMs;
      longestOpenTicket = c.ticket;
    }
  }

  return {
    slaTargetHours: Number(slaTargetHours) || 4,
    mttrMs,
    openCount: open.length,
    slaBreachCount: slaBreaches.length,
    awaitingIsp,
    ispRepliedOpen,
    downCircuits,
    raised30d: raised30,
    resolved30d: resolved30,
    longestOpenMs: longestOpenMs || null,
    longestOpenTicket,
    actionQueue: actionQueue.slice(0, 10),
    ispScorecard
  };
}

module.exports = { computeOverview };