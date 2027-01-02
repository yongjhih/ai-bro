import crypto from 'node:crypto';
import fs from 'node:fs';
import { ensureDataDirs } from '../config.js';

function base64urlEncode(buf) {
  return Buffer.from(buf).toString('base64url');
}

function base64urlDecode(str) {
  return Buffer.from(str, 'base64url');
}

function createDefaultAuthState() {
  return {
    version: 2,
    secret: crypto.randomBytes(32).toString('hex'),
    originGrants: {}, // origin -> { origin, approvedAt, approvedBy }
    pendingRequests: {}, // origin -> { origin, code, createdAt }
    passkeys: {}, // credentialId -> { credentialId, origin, publicKeyPem, signCount, label, createdAt }
    clientSessions: {}, // jti -> { id, origin, credentialId, label, userAgent, createdAt, lastUsedAt, expiresAt }
    revokedCooldowns: {}, // origin -> { origin, until: number|null, forever: boolean, reason, updatedAt }
    globalCooldownUntil: 0,
    revokedBefore: 0, // epoch ms: any legacy token without jti issued before this is invalid
    authEvents: [], // recent authorization & revocation audit log (newest first, max 60)
  };
}

/**
 * Local Consent + WebAuthn Passkey Auth Store (zero runtime dependencies).
 *
 * Flow for an external origin (e.g. GitHub Pages connecting to local ai-chat serve):
 * 1. Remote site calls POST /api/auth/origin-request -> generates 6-digit verification code.
 * 2. User approves locally via `ai-chat auth approve <origin>` or localhost UI.
 * 3. Remote site registers or authenticates a WebAuthn Passkey (ES256 / P-256)
 *    verified locally via Node's built-in `node:crypto` -> receives signed HMAC bearer token.
 */
export class PasskeyAuthManager {
  constructor(config) {
    this.config = config;
    this.cooldownMs = Number.isFinite(config.authRevokeCooldownMs)
      ? Math.max(0, Number(config.authRevokeCooldownMs))
      : 60_000;
    this.state = createDefaultAuthState();
    this.challenges = new Map(); // challenge -> { origin, type, expiresAt }
    this.deniedOrigins = new Map(); // origin -> expiresAt
    ensureDataDirs(config);
    this.load();
  }

  load() {
    try {
      if (!fs.existsSync(this.config.authFile)) {
        this.save();
        return;
      }
      const parsed = JSON.parse(fs.readFileSync(this.config.authFile, 'utf8'));
      this.state = {
        ...createDefaultAuthState(),
        ...parsed,
        originGrants: parsed.originGrants || {},
        pendingRequests: parsed.pendingRequests || {},
        passkeys: parsed.passkeys || {},
        clientSessions: parsed.clientSessions || {},
        revokedCooldowns: parsed.revokedCooldowns || {},
        globalCooldownUntil: Number(parsed.globalCooldownUntil || 0),
        revokedBefore: Number(parsed.revokedBefore || 0),
        authEvents: Array.isArray(parsed.authEvents) ? parsed.authEvents.slice(0, 60) : [],
      };
      this._pruneExpiredSessions();
      this._pruneExpiredCooldowns();
    } catch {
      this.state = createDefaultAuthState();
      this.save();
    }
  }

  save() {
    ensureDataDirs(this.config);
    const tmp = `${this.config.authFile}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, this.config.authFile);
  }

  normalizeOrigin(origin) {
    const u = new URL(origin);
    return `${u.protocol}//${u.host}`;
  }

  isOriginApproved(origin) {
    try {
      const norm = this.normalizeOrigin(origin);
      return Boolean(this.state.originGrants[norm]);
    } catch {
      return false;
    }
  }

  _pruneExpiredSessions() {
    const now = Date.now();
    let changed = false;
    for (const [id, sess] of Object.entries(this.state.clientSessions || {})) {
      if (
        !sess ||
        new Date(sess.expiresAt).getTime() <= now ||
        !this.state.originGrants[sess.origin] ||
        !this.state.passkeys[sess.credentialId]
      ) {
        delete this.state.clientSessions[id];
        changed = true;
      }
    }
    return changed;
  }

  _recordEvent(
    type,
    { origin = null, userAgent = '', clientIp = '', deviceName = '', detail = '', code = null } = {},
  ) {
    this.state.authEvents = Array.isArray(this.state.authEvents) ? this.state.authEvents : [];
    this.state.authEvents.unshift({
      id: crypto.randomBytes(8).toString('base64url'),
      type,
      origin,
      userAgent: String(userAgent || '').slice(0, 200),
      clientIp: String(clientIp || '').slice(0, 80),
      deviceName: String(deviceName || '').slice(0, 80),
      detail: String(detail || ''),
      code,
      at: new Date().toISOString(),
    });
    if (this.state.authEvents.length > 60) {
      this.state.authEvents.length = 60;
    }
  }

  _pruneExpiredCooldowns() {
    const now = Date.now();
    let changed = false;
    for (const [orig, entry] of Object.entries(this.state.revokedCooldowns || {})) {
      if (!entry) {
        delete this.state.revokedCooldowns[orig];
        changed = true;
        continue;
      }
      if (entry.forever) continue;
      if (Number(entry.until || 0) <= now) {
        delete this.state.revokedCooldowns[orig];
        changed = true;
      }
    }
    if (this.state.globalCooldownUntil && this.state.globalCooldownUntil <= now) {
      this.state.globalCooldownUntil = 0;
      changed = true;
    }
    return changed;
  }

  getOriginCooldown(origin) {
    const norm = this.normalizeOrigin(origin);
    const now = Date.now();
    const entry = this.state.revokedCooldowns?.[norm];
    if (entry?.forever) {
      return {
        origin: norm,
        forever: true,
        until: null,
        cooldownUntil: null,
        retryAfterSec: null,
        reason: entry.reason || 'blocked_forever',
      };
    }
    const specificUntil = entry && Number(entry.until) > now ? Number(entry.until) : 0;
    const globalUntil = Number(this.state.globalCooldownUntil || 0) > now ? Number(this.state.globalCooldownUntil) : 0;
    const until = Math.max(specificUntil, globalUntil);
    if (until <= now) {
      if (entry) {
        delete this.state.revokedCooldowns[norm];
        this.save();
      }
      return null;
    }
    return {
      origin: norm,
      forever: false,
      until,
      cooldownUntil: new Date(until).toISOString(),
      retryAfterSec: Math.max(1, Math.ceil((until - now) / 1000)),
      reason: specificUntil >= globalUntil ? entry?.reason || 'revoked' : 'revoked_all',
    };
  }

  setOriginCooldown(origin, { cooldownSec = null, forever = false, reason = 'manual_block' } = {}) {
    const norm = this.normalizeOrigin(origin);
    this.state.revokedCooldowns = this.state.revokedCooldowns || {};
    delete this.state.originGrants[norm];
    delete this.state.pendingRequests[norm];
    for (const [credId, pk] of Object.entries(this.state.passkeys)) {
      if (pk.origin === norm) delete this.state.passkeys[credId];
    }
    for (const [sid, sess] of Object.entries(this.state.clientSessions || {})) {
      if (sess.origin === norm) delete this.state.clientSessions[sid];
    }
    if (forever) {
      this.state.revokedCooldowns[norm] = {
        origin: norm,
        forever: true,
        until: null,
        reason,
        updatedAt: new Date().toISOString(),
      };
      this._recordEvent('cooldown_set', { origin: norm, detail: 'forever' });
      this.save();
      return this.getOriginCooldown(norm);
    }
    const ms =
      cooldownSec !== null && cooldownSec !== undefined && Number.isFinite(Number(cooldownSec))
        ? Math.max(0, Number(cooldownSec) * 1000)
        : this.cooldownMs;
    if (ms <= 0) {
      delete this.state.revokedCooldowns[norm];
      this.save();
      return null;
    }
    this.state.revokedCooldowns[norm] = {
      origin: norm,
      forever: false,
      until: Date.now() + ms,
      reason,
      updatedAt: new Date().toISOString(),
    };
    this._recordEvent('cooldown_set', { origin: norm, detail: `${Math.ceil(ms / 1000)}s` });
    this.save();
    return this.getOriginCooldown(norm);
  }

  clearCooldown(origin = null) {
    if (origin) {
      const norm = this.normalizeOrigin(origin);
      delete this.state.revokedCooldowns?.[norm];
      this.deniedOrigins.delete(norm);
      this._recordEvent('cooldown_cleared', { origin: norm });
    } else {
      this.state.revokedCooldowns = {};
      this.deniedOrigins.clear();
      this._recordEvent('cooldown_cleared', { detail: 'all' });
    }
    this.state.globalCooldownUntil = 0;
    this.save();
    return true;
  }

  listOrigins() {
    const prunedSess = this._pruneExpiredSessions();
    const prunedCd = this._pruneExpiredCooldowns();
    if (prunedSess || prunedCd) this.save();
    const now = Date.now();
    const sessions = Object.values(this.state.clientSessions || {}).sort(
      (a, b) => new Date(b.lastUsedAt || b.createdAt).getTime() - new Date(a.lastUsedAt || a.createdAt).getTime(),
    );
    const cooldowns = Object.values(this.state.revokedCooldowns || {})
      .filter((c) => c.forever || Number(c.until) > now)
      .map((c) => ({
        origin: c.origin,
        reason: c.reason || 'revoked',
        forever: Boolean(c.forever),
        cooldownUntil: c.forever ? null : new Date(c.until).toISOString(),
        retryAfterSec: c.forever ? null : Math.max(1, Math.ceil((Number(c.until) - now) / 1000)),
      }));
    return {
      approved: Object.values(this.state.originGrants),
      pending: Object.values(this.state.pendingRequests),
      passkeys: Object.values(this.state.passkeys).map(({ publicKeyPem: _pk, ...rest }) => rest),
      sessions,
      cooldowns,
      events: Array.isArray(this.state.authEvents) ? this.state.authEvents.slice(0, 50) : [],
    };
  }

  hasPasskeyForOrigin(origin) {
    const norm = this.normalizeOrigin(origin);
    return Object.values(this.state.passkeys).some((pk) => pk.origin === norm);
  }

  getOriginStatus(origin) {
    const norm = this.normalizeOrigin(origin);
    if (this.state.originGrants[norm]) {
      return {
        status: 'approved',
        origin: norm,
        hasPasskey: this.hasPasskeyForOrigin(norm),
      };
    }
    const cd = this.getOriginCooldown(norm);
    if (cd) {
      return {
        status: cd.forever ? 'blocked_forever' : 'cooldown',
        origin: norm,
        forever: Boolean(cd.forever),
        cooldownUntil: cd.cooldownUntil,
        retryAfterSec: cd.retryAfterSec,
        reason: cd.reason,
        hasPasskey: false,
      };
    }
    const deniedUntil = this.deniedOrigins.get(norm);
    if (deniedUntil && deniedUntil > Date.now()) {
      return { status: 'denied', origin: norm, hasPasskey: false };
    }
    const pending = this.state.pendingRequests[norm];
    if (pending) {
      return {
        status: 'pending',
        origin: norm,
        code: pending.code,
        clientIp: pending.clientIp || '',
        deviceName: pending.deviceName || '',
        isLanClient: Boolean(pending.isLanClient),
        createdAt: pending.createdAt,
        hasPasskey: false,
      };
    }
    return { status: 'none', origin: norm, hasPasskey: false };
  }

  requestOriginAccess(
    origin,
    { userAgent = '', clientIp = '', deviceName = '', isLanClient = false, autoApproveLan = false } = {},
  ) {
    const norm = this.normalizeOrigin(origin);
    if (this.state.originGrants[norm]) {
      this.deniedOrigins.delete(norm);
      return {
        status: 'approved',
        origin: norm,
        hasPasskey: this.hasPasskeyForOrigin(norm),
        clientIp,
        deviceName,
        isLanClient: Boolean(isLanClient),
        isNewRequest: false,
      };
    }
    // Enforce anti-spam lockout cooldown (or permanent block) after revocation or denial
    const cd = this.getOriginCooldown(norm);
    if (cd) {
      this._recordEvent(cd.forever ? 'request_blocked_forever' : 'request_blocked_cooldown', {
        origin: norm,
        userAgent,
        clientIp,
        deviceName,
        detail: cd.forever ? 'forever' : `${cd.retryAfterSec}s remaining`,
      });
      this.save();
      return {
        status: cd.forever ? 'blocked_forever' : 'cooldown',
        origin: norm,
        forever: Boolean(cd.forever),
        cooldownUntil: cd.cooldownUntil,
        retryAfterSec: cd.retryAfterSec,
        reason: cd.reason,
        clientIp,
        deviceName,
        isLanClient: Boolean(isLanClient),
        hasPasskey: false,
        isNewRequest: false,
      };
    }
    this.deniedOrigins.delete(norm);

    // Optional server preference: auto-approve LAN/loopback devices (still requires Passkey!)
    if (autoApproveLan && isLanClient) {
      delete this.state.pendingRequests[norm];
      const grant = {
        origin: norm,
        approvedAt: new Date().toISOString(),
        approvedBy: 'lan-auto-allow',
        clientIp: String(clientIp || '').slice(0, 80),
        deviceName: String(deviceName || '').slice(0, 80),
      };
      this.state.originGrants[norm] = grant;
      this._recordEvent('origin_auto_approved', {
        origin: norm,
        userAgent,
        clientIp,
        deviceName,
        detail: 'lan-auto-allow',
      });
      this.save();
      return {
        status: 'approved',
        origin: norm,
        hasPasskey: this.hasPasskeyForOrigin(norm),
        autoApproved: true,
        clientIp,
        deviceName,
        isLanClient: true,
        isNewRequest: true,
      };
    }

    const existing = this.state.pendingRequests[norm];
    if (existing && Date.now() - new Date(existing.createdAt).getTime() < 5 * 60 * 1000) {
      let updated = false;
      if (clientIp && existing.clientIp !== clientIp) {
        existing.clientIp = String(clientIp).slice(0, 80);
        updated = true;
      }
      if (deviceName && existing.deviceName !== deviceName) {
        existing.deviceName = String(deviceName).slice(0, 80);
        updated = true;
      }
      if (updated) this.save();
      return { status: 'pending', ...existing, hasPasskey: false, isNewRequest: false };
    }
    const code = String(crypto.randomInt(100000, 999999));
    const req = {
      origin: norm,
      code,
      userAgent: String(userAgent || '').slice(0, 200),
      clientIp: String(clientIp || '').slice(0, 80),
      deviceName: String(deviceName || '').slice(0, 80),
      isLanClient: Boolean(isLanClient),
      createdAt: new Date().toISOString(),
    };
    this.state.pendingRequests[norm] = req;
    this._recordEvent('origin_requested', { origin: norm, userAgent, clientIp, deviceName, code });
    this.save();
    return { status: 'pending', ...req, hasPasskey: false, isNewRequest: true };
  }

  approveOrigin(origin, approvedBy = 'local-user') {
    const norm = this.normalizeOrigin(origin);
    const pending = this.state.pendingRequests[norm];
    this.deniedOrigins.delete(norm);
    delete this.state.revokedCooldowns?.[norm];
    delete this.state.pendingRequests[norm];
    const grant = {
      origin: norm,
      approvedAt: new Date().toISOString(),
      approvedBy,
      clientIp: pending?.clientIp || '',
      deviceName: pending?.deviceName || '',
    };
    this.state.originGrants[norm] = grant;
    this._recordEvent('origin_approved', {
      origin: norm,
      clientIp: grant.clientIp,
      deviceName: grant.deviceName,
      detail: approvedBy,
    });
    this.save();
    return grant;
  }

  denyOrigin(origin, { cooldownSec = null, forever = false } = {}) {
    const norm = this.normalizeOrigin(origin);
    delete this.state.pendingRequests[norm];
    const ms =
      cooldownSec !== null && cooldownSec !== undefined && Number.isFinite(Number(cooldownSec))
        ? Math.max(0, Number(cooldownSec) * 1000)
        : this.cooldownMs;
    const until = forever ? null : Date.now() + ms;
    if (!forever && until) this.deniedOrigins.set(norm, until);
    if (forever || ms > 0) {
      this.state.revokedCooldowns = this.state.revokedCooldowns || {};
      this.state.revokedCooldowns[norm] = {
        origin: norm,
        forever: Boolean(forever),
        until,
        reason: 'denied',
        updatedAt: new Date().toISOString(),
      };
    }
    this._recordEvent('origin_denied', {
      origin: norm,
      detail: forever ? 'forever' : ms > 0 ? `${Math.ceil(ms / 1000)}s` : 'none',
    });
    this.save();
    return {
      status: forever ? 'blocked_forever' : 'denied',
      origin: norm,
      forever: Boolean(forever),
      cooldownUntil: !forever && until ? new Date(until).toISOString() : null,
      retryAfterSec: !forever && ms > 0 ? Math.max(1, Math.ceil(ms / 1000)) : 0,
    };
  }

  revokeOrigin(origin, { cooldownSec = null, forever = false } = {}) {
    const norm = this.normalizeOrigin(origin);
    const existed = Boolean(
      this.state.originGrants[norm] ||
        this.state.pendingRequests[norm] ||
        Object.values(this.state.passkeys).some((pk) => pk.origin === norm) ||
        Object.values(this.state.clientSessions || {}).some((s) => s.origin === norm),
    );
    delete this.state.originGrants[norm];
    delete this.state.pendingRequests[norm];
    for (const [credId, pk] of Object.entries(this.state.passkeys)) {
      if (pk.origin === norm) delete this.state.passkeys[credId];
    }
    for (const [sid, sess] of Object.entries(this.state.clientSessions || {})) {
      if (sess.origin === norm) delete this.state.clientSessions[sid];
    }
    const ms =
      cooldownSec !== null && cooldownSec !== undefined && Number.isFinite(Number(cooldownSec))
        ? Math.max(0, Number(cooldownSec) * 1000)
        : this.cooldownMs;
    if ((existed || forever || (cooldownSec !== null && ms > 0)) && (forever || ms > 0)) {
      this.state.revokedCooldowns = this.state.revokedCooldowns || {};
      this.state.revokedCooldowns[norm] = {
        origin: norm,
        forever: Boolean(forever),
        until: forever ? null : Date.now() + ms,
        reason: 'revoked',
        updatedAt: new Date().toISOString(),
      };
    }
    this._recordEvent('origin_revoked', {
      origin: norm,
      detail: forever ? 'forever' : ms > 0 ? `${Math.ceil(ms / 1000)}s` : 'none',
    });
    this.save();
    return existed;
  }

  revokePasskey(credentialId) {
    const id = String(credentialId || '');
    const existed = Boolean(this.state.passkeys[id]);
    delete this.state.passkeys[id];
    for (const [sid, sess] of Object.entries(this.state.clientSessions || {})) {
      if (sess.credentialId === id) delete this.state.clientSessions[sid];
    }
    if (existed) this.save();
    return existed;
  }

  revokeClientSession(sessionId) {
    const id = String(sessionId || '');
    const existed = Boolean(this.state.clientSessions?.[id]);
    if (this.state.clientSessions) delete this.state.clientSessions[id];
    if (existed) this.save();
    return existed;
  }

  revokeAll({ cooldownSec = null, forever = false } = {}) {
    const existingOrigins = new Set([
      ...Object.keys(this.state.originGrants),
      ...Object.keys(this.state.pendingRequests),
      ...Object.values(this.state.passkeys).map((pk) => pk.origin),
      ...Object.values(this.state.clientSessions || {}).map((s) => s.origin),
    ]);
    const summary = {
      origins: Object.keys(this.state.originGrants).length,
      passkeys: Object.keys(this.state.passkeys).length,
      sessions: Object.keys(this.state.clientSessions || {}).length,
    };
    const now = Date.now();
    this.state.originGrants = {};
    this.state.pendingRequests = {};
    this.state.passkeys = {};
    this.state.clientSessions = {};
    this.state.revokedBefore = now;
    const ms =
      cooldownSec !== null && cooldownSec !== undefined && Number.isFinite(Number(cooldownSec))
        ? Math.max(0, Number(cooldownSec) * 1000)
        : this.cooldownMs;
    if ((forever || ms > 0) && existingOrigins.size > 0) {
      const until = forever ? null : now + ms;
      this.state.revokedCooldowns = this.state.revokedCooldowns || {};
      for (const orig of existingOrigins) {
        this.state.revokedCooldowns[orig] = {
          origin: orig,
          forever: Boolean(forever),
          until,
          reason: 'revoked',
          updatedAt: new Date(now).toISOString(),
        };
      }
      if (!forever && until) this.state.globalCooldownUntil = until;
    }
    this._recordEvent('revoked_all', {
      detail: forever ? 'forever' : ms > 0 ? `${Math.ceil(ms / 1000)}s` : 'none',
    });
    this.save();
    return summary;
  }

  createRegistrationOptions(origin) {
    const norm = this.normalizeOrigin(origin);
    if (!this.state.originGrants[norm]) {
      throw Object.assign(new Error(`Origin "${norm}" has not been approved locally yet.`), {
        statusCode: 403,
      });
    }
    const rpId = new URL(norm).hostname;
    const challenge = base64urlEncode(crypto.randomBytes(32));
    this.challenges.set(challenge, {
      origin: norm,
      type: 'webauthn.create',
      expiresAt: Date.now() + 5 * 60 * 1000,
    });
    return {
      challenge,
      rp: { name: 'ai-chat local server', id: rpId },
      user: {
        id: base64urlEncode('ai-chat-local-user'),
        name: 'ai-chat-owner',
        displayName: 'ai-chat Local Owner',
      },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }], // ES256 (ECDSA P-256)
      authenticatorSelection: { residentKey: 'preferred', userVerification: 'preferred' },
      timeout: 60000,
    };
  }

  verifyRegistration({
    origin,
    credentialId,
    publicKeySpkiBase64url,
    clientDataJSON,
    label = 'Passkey',
    userAgent = '',
    clientIp = '',
    deviceName = '',
  }) {
    const norm = this.normalizeOrigin(origin);
    if (!this.state.originGrants[norm]) {
      throw Object.assign(new Error('Origin not approved'), { statusCode: 403 });
    }
    const clientData = JSON.parse(base64urlDecode(clientDataJSON).toString('utf8'));
    const entry = this.challenges.get(clientData.challenge);
    if (!entry || entry.type !== 'webauthn.create' || entry.origin !== norm || entry.expiresAt < Date.now()) {
      throw Object.assign(new Error('Invalid or expired WebAuthn registration challenge'), {
        statusCode: 400,
      });
    }
    if (clientData.origin !== norm) {
      throw Object.assign(new Error('WebAuthn origin mismatch'), { statusCode: 400 });
    }
    this.challenges.delete(clientData.challenge);

    // Parse and validate SPKI public key using Node built-in crypto
    const keyObj = crypto.createPublicKey({
      key: base64urlDecode(publicKeySpkiBase64url),
      format: 'der',
      type: 'spki',
    });
    const publicKeyPem = keyObj.export({ format: 'pem', type: 'spki' }).toString('utf8');

    const record = {
      credentialId: String(credentialId),
      origin: norm,
      publicKeyPem,
      signCount: 0,
      label,
      createdAt: new Date().toISOString(),
    };
    this.state.passkeys[record.credentialId] = record;
    this.save();

    const token = this.issueToken(norm, record.credentialId, {
      userAgent,
      label: record.label,
      clientIp,
      deviceName,
    });
    return { ok: true, credentialId: record.credentialId, token };
  }

  createLoginOptions(origin) {
    const norm = this.normalizeOrigin(origin);
    if (!this.state.originGrants[norm]) {
      throw Object.assign(new Error(`Origin "${norm}" has not been approved locally yet.`), {
        statusCode: 403,
      });
    }
    const rpId = new URL(norm).hostname;
    const challenge = base64urlEncode(crypto.randomBytes(32));
    this.challenges.set(challenge, {
      origin: norm,
      type: 'webauthn.get',
      expiresAt: Date.now() + 5 * 60 * 1000,
    });
    const allowCredentials = Object.values(this.state.passkeys)
      .filter((pk) => pk.origin === norm)
      .map((pk) => ({ type: 'public-key', id: pk.credentialId }));

    return {
      challenge,
      rpId,
      allowCredentials,
      userVerification: 'preferred',
      timeout: 60000,
    };
  }

  verifyLogin({
    origin,
    credentialId,
    clientDataJSON,
    authenticatorData,
    signature,
    userAgent = '',
    clientIp = '',
    deviceName = '',
  }) {
    const norm = this.normalizeOrigin(origin);
    const cred = this.state.passkeys[credentialId];
    if (!cred || cred.origin !== norm || !this.state.originGrants[norm]) {
      throw Object.assign(new Error('Unknown passkey or unapproved origin'), { statusCode: 403 });
    }
    const clientDataBuf = base64urlDecode(clientDataJSON);
    const clientData = JSON.parse(clientDataBuf.toString('utf8'));
    const entry = this.challenges.get(clientData.challenge);
    if (!entry || entry.type !== 'webauthn.get' || entry.origin !== norm || entry.expiresAt < Date.now()) {
      throw Object.assign(new Error('Invalid or expired WebAuthn login challenge'), { statusCode: 400 });
    }
    if (clientData.origin !== norm) {
      throw Object.assign(new Error('WebAuthn origin mismatch'), { statusCode: 400 });
    }
    this.challenges.delete(clientData.challenge);

    // WebAuthn assertion verification: rpIdHash + User Present flag + signature + monotonic signCount
    const authDataBuf = base64urlDecode(authenticatorData);
    if (authDataBuf.length < 37) {
      throw Object.assign(new Error('Invalid authenticatorData length'), { statusCode: 400 });
    }
    const expectedRpIdHash = crypto.createHash('sha256').update(new URL(norm).hostname).digest();
    if (!crypto.timingSafeEqual(authDataBuf.subarray(0, 32), expectedRpIdHash)) {
      throw Object.assign(new Error('WebAuthn rpIdHash mismatch'), { statusCode: 401 });
    }
    const flags = authDataBuf[32];
    if ((flags & 0x01) === 0) {
      throw Object.assign(new Error('WebAuthn User Present flag missing'), { statusCode: 401 });
    }
    const signCount = authDataBuf.readUInt32BE(33);
    if (signCount > 0 && cred.signCount > 0 && signCount <= cred.signCount) {
      throw Object.assign(new Error('WebAuthn signCount rollback detected'), { statusCode: 401 });
    }

    const clientHash = crypto.createHash('sha256').update(clientDataBuf).digest();
    const signedPayload = Buffer.concat([authDataBuf, clientHash]);
    const sigBuf = base64urlDecode(signature);

    const verified = crypto.verify('sha256', signedPayload, cred.publicKeyPem, sigBuf);
    if (!verified) {
      throw Object.assign(new Error('Passkey signature verification failed'), { statusCode: 401 });
    }

    if (signCount > cred.signCount) {
      cred.signCount = signCount;
      this.save();
    }

    const token = this.issueToken(norm, cred.credentialId, {
      userAgent,
      label: cred.label,
      clientIp,
      deviceName,
    });
    return { ok: true, credentialId: cred.credentialId, token };
  }

  issueToken(origin, credentialId, opts = 12 * 60 * 60 * 1000) {
    const ttlMs = typeof opts === 'number' ? opts : Number(opts?.ttlMs || 12 * 60 * 60 * 1000);
    const userAgent = typeof opts === 'object' && opts?.userAgent ? String(opts.userAgent).slice(0, 240) : '';
    const clientIp = typeof opts === 'object' && opts?.clientIp ? String(opts.clientIp).slice(0, 80) : '';
    const deviceName = typeof opts === 'object' && opts?.deviceName ? String(opts.deviceName).slice(0, 80) : '';
    const label = typeof opts === 'object' && opts?.label ? String(opts.label) : 'Passkey';
    const now = Date.now();
    const exp = now + ttlMs;
    const jti = crypto.randomBytes(12).toString('base64url');
    const payload = {
      jti,
      origin,
      credentialId,
      iat: now,
      exp,
    };
    this.state.clientSessions = this.state.clientSessions || {};
    this.state.clientSessions[jti] = {
      id: jti,
      origin,
      credentialId,
      label,
      userAgent,
      clientIp,
      deviceName,
      createdAt: new Date(now).toISOString(),
      lastUsedAt: new Date(now).toISOString(),
      expiresAt: new Date(exp).toISOString(),
    };
    this._pruneExpiredSessions();
    this.save();

    const encoded = base64urlEncode(JSON.stringify(payload));
    const sig = crypto.createHmac('sha256', this.state.secret).update(encoded).digest('base64url');
    return `${encoded}.${sig}`;
  }

  verifyToken(token, expectedOrigin = null) {
    if (!token || typeof token !== 'string') return null;
    const [encoded, sig] = token.split('.');
    if (!encoded || !sig) return null;
    const expectedSig = crypto
      .createHmac('sha256', this.state.secret)
      .update(encoded)
      .digest('base64url');
    if (sig.length !== expectedSig.length) return null;
    if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expectedSig))) return null;
    try {
      const payload = JSON.parse(base64urlDecode(encoded).toString('utf8'));
      const now = Date.now();
      if (payload.exp < now) return null;
      if (expectedOrigin && payload.origin !== this.normalizeOrigin(expectedOrigin)) return null;
      if (!this.state.originGrants[payload.origin]) return null;
      if (!this.state.passkeys[payload.credentialId]) return null;
      if (this.state.revokedBefore && Number(payload.iat || 0) < this.state.revokedBefore) {
        return null;
      }
      if (payload.jti) {
        const sess = this.state.clientSessions?.[payload.jti];
        if (!sess) return null;
        const lastUsedMs = new Date(sess.lastUsedAt || sess.createdAt).getTime();
        if (now - lastUsedMs > 60_000) {
          sess.lastUsedAt = new Date(now).toISOString();
          this.save();
        }
      }
      return payload;
    } catch {
      return null;
    }
  }
}
