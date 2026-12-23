const MAX_FILES = 8;
const MAX_BYTES = 4 * 1024 * 1024;
const OUT_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);

function safeName(name, mime) {
  const ext = mime === 'image/jpeg' ? 'jpg' : (String(mime).split('/')[1] || 'png');
  const clean = String(name || '').replace(/[^\w.\- ()]/g, '_').slice(0, 120);
  if (clean && clean !== '.' && clean !== '..') return clean;
  return `screenshot.${ext}`;
}

function parseOutgoingAttachments(list) {
  if (!list || !list.length) return [];
  if (!Array.isArray(list)) throw new Error('Attachments must be a list');
  const out = [];
  for (const item of list.slice(0, MAX_FILES)) {
    const mime = String(item?.type || item?.mime || '').toLowerCase().split(';')[0].trim();
    if (!OUT_TYPES.has(mime)) continue;
    const b64 = String(item?.data || '').replace(/^data:[^;]+;base64,/i, '').replace(/\s/g, '');
    if (!b64) continue;
    const data = Buffer.from(b64, 'base64');
    if (!data.length || data.length > MAX_BYTES) continue;
    out.push({
      filename: safeName(item.name || item.filename, mime),
      mime,
      inline: false,
      contentId: '',
      data
    });
  }
  if (!out.length) throw new Error('Attach a PNG, JPEG, GIF, or WebP screenshot under 4 MB');
  return out;
}

function decodeB64(data) {
  if (!data) return null;
  try {
    const buf = Buffer.from(String(data).replace(/-/g, '+').replace(/_/g, '/'), 'base64');
    return buf.length ? buf : null;
  } catch (e) {
    return null;
  }
}

function imagesFromHtml(html) {
  const out = [];
  const re = /data:(image\/(?:png|jpeg|gif|webp));base64,([A-Za-z0-9+/=\r\n]+)/gi;
  let match;
  while ((match = re.exec(String(html || ''))) && out.length < MAX_FILES) {
    const data = decodeB64(match[2]);
    if (!data || data.length > MAX_BYTES) continue;
    out.push({
      filename: `body-${out.length + 1}.${match[1] === 'image/jpeg' ? 'jpg' : match[1].split('/')[1]}`,
      mime: match[1],
      inline: true,
      contentId: '',
      data
    });
  }
  return out;
}

function headerValue(part, name) {
  const h = (part?.headers || []).find((x) => String(x.name || '').toLowerCase() === name.toLowerCase());
  return h ? h.value : '';
}

function keepFetchedPart(mime, filename) {
  if (mime.startsWith('image/')) return true;
  if (!filename) return false;
  if (mime.startsWith('multipart/') || mime === 'text/plain' || mime === 'text/html') return false;
  return true;
}

async function extractGmailFiles(gmail, messageId, payload) {
  const files = [];
  const seen = new Set();
  async function walk(part) {
    if (!part || files.length >= MAX_FILES) return;
    const mime = String(part.mimeType || '').toLowerCase();
    const filename = String(part.filename || '').trim();
    const cid = headerValue(part, 'Content-ID').replace(/[<>]/g, '').trim();
    if (mime === 'text/html' && part.body?.data) {
      for (const img of imagesFromHtml(decodeB64(part.body.data)?.toString('utf8') || '')) {
        const key = `${img.mime}:${img.data.length}:${img.data.slice(0, 16).toString('hex')}`;
        if (seen.has(key)) continue;
        seen.add(key);
        files.push(img);
      }
    }
    if (keepFetchedPart(mime, filename) && (part.body?.attachmentId || part.body?.data)) {
      let data = part.body?.data ? decodeB64(part.body.data) : null;
      if (!data && part.body?.attachmentId && gmail?.users?.messages?.attachments?.get) {
        const got = await gmail.users.messages.attachments.get({
          userId: 'me',
          messageId,
          id: part.body.attachmentId
        });
        data = decodeB64(got?.data?.data);
      }
      if (data && data.length <= MAX_BYTES) {
        const key = `${mime}:${filename}:${data.length}:${data.slice(0, 16).toString('hex')}`;
        if (!seen.has(key)) {
          seen.add(key);
          const disp = headerValue(part, 'Content-Disposition');
          files.push({
            filename: safeName(filename || (cid ? cid : 'attachment'), mime.startsWith('image/') ? mime : 'application/octet-stream'),
            mime: mime || 'application/octet-stream',
            inline: /inline/i.test(disp) || !!cid || mime.startsWith('image/'),
            contentId: cid,
            data
          });
        }
      }
    }
    for (const child of part.parts || []) await walk(child);
  }
  await walk(payload);
  return files.slice(0, MAX_FILES);
}

function attachmentMeta(rows, gmailMessageId) {
  return (rows || [])
    .filter((a) => a.gmailMessageId === gmailMessageId)
    .map((a) => ({
      id: a.id,
      filename: a.filename,
      mime: a.mime,
      size: a.size,
      inline: !!(a.inline || a.inlineFlag)
    }));
}

async function annotateMessages(store, complaintId, messages) {
  if (typeof store.listAttachmentMeta !== 'function') return messages;
  const meta = await store.listAttachmentMeta(complaintId);
  return messages.map((m) => ({
    ...m,
    attachments: attachmentMeta(meta, m.gmailMessageId)
  }));
}

module.exports = {
  parseOutgoingAttachments,
  extractGmailFiles,
  annotateMessages,
  imagesFromHtml
};
