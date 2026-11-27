// A small SMTP client for notification email: plain, STARTTLS or implicit TLS,
// AUTH PLAIN / LOGIN, one message to one recipient. Failures are classified
// (connection, TLS, authentication, sender, recipient, message) and every
// message is scrubbed of the credentials before it leaves this module.
import net from 'node:net';
import tls from 'node:tls';
import os from 'node:os';
import crypto from 'node:crypto';

export const TLS_MODES = ['starttls', 'tls', 'none'];

export class SmtpError extends Error {
  constructor(kind, message) { super(message); this.kind = kind; }
}

/** Remove the user name and password (plain and base64) from a text. */
export function redactSecrets(text, secrets) {
  let out = String(text || '');
  for (const s of secrets) {
    if (!s || String(s).length < 3) continue;
    const forms = [String(s), Buffer.from(String(s)).toString('base64')];
    for (const f of forms) out = out.split(f).join('[redacted]');
  }
  return out;
}

const encodeHeader = (v) => (/^[\x20-\x7e]*$/.test(v) ? v : `=?UTF-8?B?${Buffer.from(v).toString('base64')}?=`);
const addr = (v) => String(v || '').trim();
const validAddress = (v) => /^[^\s<>@]+@[^\s<>@]+$/.test(addr(v));

/** The RFC 5322 message: UTF-8 text, base64 body (no dot-stuffing needed). */
export function buildMessage({ from, to, subject, text, date = new Date() }) {
  const body = Buffer.from(String(text || '').replace(/\r?\n/g, '\r\n'), 'utf8').toString('base64').replace(/.{76}/g, '$&\r\n');
  const domain = (addr(from).split('@')[1] || 'localhost').replace(/[^\w.-]/g, '');
  return [
    `From: ${addr(from)}`,
    `To: ${addr(to)}`,
    `Subject: ${encodeHeader(String(subject || '').replace(/[\r\n]+/g, ' '))}`,
    `Date: ${date.toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: <${crypto.randomBytes(12).toString('hex')}@${domain}>`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    '',
    body,
  ].join('\r\n');
}

/** Read SMTP replies (possibly multi-line) from a socket. */
class ReplyReader {
  constructor() { this.buf = ''; this.waiters = []; this.replies = []; this.error = null; }
  attach(sock) {
    this.sock = sock;
    sock.setEncoding('utf8');
    sock.on('data', (d) => { this.buf += d; this.parse(); });
  }
  parse() {
    for (;;) {
      const lines = this.buf.split('\r\n');
      if (lines.length < 2) return;
      // A reply ends with a line "ddd text" (space after the code).
      let end = -1;
      for (let i = 0; i < lines.length - 1; i += 1) if (/^\d{3}(?: |$)/.test(lines[i])) { end = i; break; }
      if (end < 0) return;
      const replyLines = lines.slice(0, end + 1);
      this.buf = lines.slice(end + 1).join('\r\n');
      const code = Number(replyLines[end].slice(0, 3));
      const reply = { code, text: replyLines.map((l) => l.slice(4)).join('\n'), lines: replyLines };
      const w = this.waiters.shift();
      if (w) w.resolve(reply); else this.replies.push(reply);
    }
  }
  fail(err) {
    this.error = err;
    for (const w of this.waiters.splice(0)) w.reject(err);
  }
  next(timeoutMs) {
    if (this.replies.length) return Promise.resolve(this.replies.shift());
    if (this.error) return Promise.reject(this.error);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { reject(new SmtpError('connection', 'The server did not answer in time')); }, timeoutMs);
      this.waiters.push({ resolve: (r) => { clearTimeout(timer); resolve(r); }, reject: (e) => { clearTimeout(timer); reject(e); } });
    });
  }
}

const tlsKind = (err) => /certificate|self.signed|SSL|TLS|ERR_SSL|alert|wrong version|EPROTO|hostname|altnames|UNABLE_TO|DEPTH_ZERO/i.test(`${err.code || ''} ${err.message || ''}`);

function connectSocket({ host, port, secure, timeoutMs }) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const done = (err, sock) => { if (settled) return; settled = true; if (err) reject(err); else resolve(sock); };
    const onError = (err) => done(secure && tlsKind(err) ? new SmtpError('tls', `TLS handshake failed: ${err.message}`) : new SmtpError('connection', `Could not connect to ${host}:${port}: ${err.code || err.message}`));
    const sock = secure
      ? tls.connect({ host, port, servername: net.isIP(host) ? undefined : host, minVersion: 'TLSv1.2' }, () => done(null, sock))
      : net.connect({ host, port }, () => done(null, sock));
    sock.setTimeout(timeoutMs, () => { sock.destroy(); done(new SmtpError('connection', `Connection to ${host}:${port} timed out`)); });
    sock.once('error', onError);
  });
}

function upgradeTls(sock, host) {
  return new Promise((resolve, reject) => {
    sock.removeAllListeners('data');
    const t = tls.connect({ socket: sock, servername: net.isIP(host) ? undefined : host, minVersion: 'TLSv1.2' }, () => resolve(t));
    t.once('error', (err) => reject(new SmtpError('tls', `STARTTLS negotiation failed: ${err.message}`)));
  });
}

/**
 * Send one message. config: { host, port, tls, user, password, from, to }.
 * Resolves { accepted: true, response } or throws SmtpError (credentials redacted).
 */
export async function sendMail(config, { subject, text }, { timeoutMs = 15000 } = {}) {
  const secrets = [config.password, config.user];
  const clean = (e) => {
    const err = e instanceof SmtpError ? e : new SmtpError('connection', e.message || String(e));
    err.message = redactSecrets(err.message, secrets);
    return err;
  };
  const host = String(config.host || '').trim();
  const port = Number(config.port) || (config.tls === 'tls' ? 465 : 587);
  const mode = TLS_MODES.includes(config.tls) ? config.tls : 'starttls';
  if (!host) throw new SmtpError('connection', 'No SMTP host is set');
  if (!validAddress(config.from)) throw new SmtpError('sender', 'The sender address is not a valid email address');
  if (!validAddress(config.to)) throw new SmtpError('recipient', 'The recipient address is not a valid email address');
  let sock;
  const reader = new ReplyReader();
  try {
    sock = await connectSocket({ host, port, secure: mode === 'tls', timeoutMs });
    sock.on('error', (err) => reader.fail(mode !== 'none' && tlsKind(err) ? new SmtpError('tls', err.message) : new SmtpError('connection', err.message)));
    sock.on('close', () => reader.fail(new SmtpError('connection', 'The server closed the connection')));
    reader.attach(sock);
    const expect = async (codes, kind, what) => {
      const r = await reader.next(timeoutMs);
      if (!codes.includes(Math.floor(r.code / 100) * 100) && !codes.includes(r.code)) throw new SmtpError(kind, `${what}: ${r.code} ${r.text}`);
      return r;
    };
    const cmd = (line) => sock.write(`${line}\r\n`);
    await expect([200], 'connection', 'The server refused the connection');
    const helo = os.hostname().replace(/[^\w.-]/g, '') || 'localhost';
    cmd(`EHLO ${helo}`);
    let ehlo = await expect([200], 'connection', 'EHLO was rejected');
    if (mode === 'starttls') {
      if (!/^STARTTLS\b/im.test(ehlo.text)) throw new SmtpError('tls', 'The server does not offer STARTTLS. Choose “None” only for a trusted local relay, or use implicit TLS.');
      cmd('STARTTLS');
      await expect([200], 'tls', 'STARTTLS was rejected');
      const secured = await upgradeTls(sock, host);
      sock = secured;
      sock.on('error', (err) => reader.fail(new SmtpError('tls', err.message)));
      sock.on('close', () => reader.fail(new SmtpError('connection', 'The server closed the connection')));
      reader.buf = '';
      reader.attach(sock);
      cmd(`EHLO ${helo}`);
      ehlo = await expect([200], 'connection', 'EHLO was rejected after STARTTLS');
    }
    if (config.user) {
      const mechs = (/^AUTH[ =](.*)$/im.exec(ehlo.text) || [])[1] || '';
      if (/\bPLAIN\b/i.test(mechs) || !/\bLOGIN\b/i.test(mechs)) {
        cmd(`AUTH PLAIN ${Buffer.from(`\0${config.user}\0${config.password || ''}`).toString('base64')}`);
        await expect([235], 'authentication', 'Authentication failed');
      } else {
        cmd('AUTH LOGIN');
        await expect([334], 'authentication', 'Authentication failed');
        cmd(Buffer.from(String(config.user)).toString('base64'));
        await expect([334], 'authentication', 'Authentication failed');
        cmd(Buffer.from(String(config.password || '')).toString('base64'));
        await expect([235], 'authentication', 'Authentication failed');
      }
    }
    cmd(`MAIL FROM:<${addr(config.from)}>`);
    await expect([250], 'sender', 'The sender was rejected');
    cmd(`RCPT TO:<${addr(config.to)}>`);
    await expect([250, 251], 'recipient', 'The recipient was rejected');
    cmd('DATA');
    await expect([354], 'message', 'The server refused the message');
    sock.write(`${buildMessage({ from: config.from, to: config.to, subject, text })}\r\n.\r\n`);
    const done = await expect([250], 'message', 'The server did not accept the message');
    cmd('QUIT');
    return { accepted: true, response: redactSecrets(`${done.code} ${done.text}`, secrets) };
  } catch (e) {
    throw clean(e);
  } finally {
    if (sock) setTimeout(() => { try { sock.destroy(); } catch { /* closed */ } }, 50);
  }
}
