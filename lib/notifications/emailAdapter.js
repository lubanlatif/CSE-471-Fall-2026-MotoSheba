// lib/notifications/emailAdapter.js — SMTP-compatible Email Delivery Adapter with Local Mock Fallback
const net = require('net');
const tls = require('tls');

function getSmtpConfig() {
  const host = (process.env.SMTP_HOST || '').trim();
  const port = Number(process.env.SMTP_PORT || 587);
  const user = (process.env.SMTP_USER || '').trim();
  const pass = (process.env.SMTP_PASS || '').trim();
  const from = (process.env.SMTP_FROM || 'MotoSheba <no-reply@motosheba.com>').trim();
  const secure = String(process.env.SMTP_SECURE || '').toLowerCase() === 'true' || port === 465;
  const hasLiveCreds = Boolean(host && user && pass);
  return { host, port, user, pass, from, secure, hasLiveCreds, mode: hasLiveCreds ? 'smtp_live' : 'smtp_mock_sandbox' };
}

function smtpCommand(socket, cmd) {
  return new Promise((resolve, reject) => {
    let buf = '';
    const onData = (chunk) => {
      buf += chunk.toString('utf8');
      const lines = buf.split(/\r?\n/).filter(Boolean);
      const last = lines[lines.length - 1] || '';
      if (/^\d{3} /.test(last)) {
        cleanup();
        resolve({ code: Number(last.slice(0, 3)), response: buf.trim() });
      }
    };
    const onErr = (err) => { cleanup(); reject(err); };
    const timer = setTimeout(() => { cleanup(); reject(new Error('SMTP timeout')); }, 8000);
    const cleanup = () => {
      clearTimeout(timer);
      socket.off('data', onData);
      socket.off('error', onErr);
    };
    socket.on('data', onData);
    socket.on('error', onErr);
    if (cmd !== null) socket.write(cmd + '\r\n');
  });
}

async function sendEmail({ to, subject, text, html }) {
  const recipient = String(to || '').trim();
  if (!recipient || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) {
    return { ok: false, simulated: false, provider: 'smtp', error: 'Invalid recipient email address.' };
  }

  const cfg = getSmtpConfig();
  if (!cfg.hasLiveCreds) {
    return {
      ok: true,
      simulated: true,
      provider: 'smtp_mock_sandbox',
      to: recipient,
      subject,
      message: 'Email logged in local SMTP sandbox mode (configure SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS for live SMTP delivery).',
      previewText: String(text || '').slice(0, 300),
    };
  }

  let socket = null;
  try {
    socket = cfg.secure
      ? tls.connect({ host: cfg.host, port: cfg.port, servername: cfg.host })
      : net.connect({ host: cfg.host, port: cfg.port });

    await new Promise((resolve, reject) => {
      socket.once(cfg.secure ? 'secureConnect' : 'connect', resolve);
      socket.once('error', reject);
    });

    await smtpCommand(socket, null); // greeting
    await smtpCommand(socket, 'EHLO motosheba.com');

    if (!cfg.secure && cfg.port === 587) {
      const startTls = await smtpCommand(socket, 'STARTTLS');
      if (startTls.code === 220) {
        socket = tls.connect({ socket, servername: cfg.host });
        await new Promise((resolve, reject) => {
          socket.once('secureConnect', resolve);
          socket.once('error', reject);
        });
        await smtpCommand(socket, 'EHLO motosheba.com');
      }
    }

    await smtpCommand(socket, 'AUTH LOGIN');
    await smtpCommand(socket, Buffer.from(cfg.user).toString('base64'));
    const authRes = await smtpCommand(socket, Buffer.from(cfg.pass).toString('base64'));
    if (authRes.code >= 400) throw new Error(`SMTP auth failed: ${authRes.response}`);

    const fromAddr = (cfg.from.match(/<([^>]+)>/) || [])[1] || cfg.user;
    await smtpCommand(socket, `MAIL FROM:<${fromAddr}>`);
    await smtpCommand(socket, `RCPT TO:<${recipient}>`);
    await smtpCommand(socket, 'DATA');

    const body = [
      `From: ${cfg.from}`,
      `To: ${recipient}`,
      `Subject: ${subject}`,
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset=utf-8',
      '',
      String(text || '').replace(/^\./gm, '..'),
      '.',
    ].join('\r\n');

    const dataRes = await smtpCommand(socket, body);
    await smtpCommand(socket, 'QUIT').catch(() => {});
    socket.end();

    if (dataRes.code >= 400) {
      return { ok: false, simulated: false, provider: 'smtp_live', to: recipient, error: dataRes.response };
    }
    return { ok: true, simulated: false, provider: 'smtp_live', to: recipient, subject, message: 'Email dispatched via SMTP.' };
  } catch (err) {
    if (socket) socket.destroy();
    return { ok: false, simulated: false, provider: 'smtp_live', to: recipient, error: err.message || 'SMTP delivery error' };
  }
}

module.exports = { getSmtpConfig, sendEmail };
