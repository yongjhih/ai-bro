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
    version: 1,
    secret: crypto.randomBytes(32).toString('hex'),
    originGrants: {}, // origin -> { origin, approvedAt, approvedBy }
    pendingRequests: {}, // origin -> { origin, code, createdAt }
    passkeys: {}, // credentialId -> { credentialId, origin, publicKeyPem, signCount, label, createdAt }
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
      };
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

  listOrigins() {
    return {
      approved: Object.values(this.state.originGrants),
      pending: Object.values(this.state.pendingRequests),
      passkeys: Object.values(this.state.passkeys).map(({ publicKeyPem: _pk, ...rest }) => rest),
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
        createdAt: pending.createdAt,
        hasPasskey: false,
      };
    }
    return { status: 'none', origin: norm, hasPasskey: false };
  }

  requestOriginAccess(origin) {
    const norm = this.normalizeOrigin(origin);
    this.deniedOrigins.delete(norm);
    if (this.state.originGrants[norm]) {
      return {
        status: 'approved',
        origin: norm,
        hasPasskey: this.hasPasskeyForOrigin(norm),
        isNewRequest: false,
      };
    }
    const existing = this.state.pendingRequests[norm];
    if (existing && Date.now() - new Date(existing.createdAt).getTime() < 5 * 60 * 1000) {
      return { status: 'pending', ...existing, hasPasskey: false, isNewRequest: false };
    }
    const code = String(crypto.randomInt(100000, 999999));
    const req = {
      origin: norm,
      code,
      createdAt: new Date().toISOString(),
    };
    this.state.pendingRequests[norm] = req;
    this.save();
    return { status: 'pending', ...req, hasPasskey: false, isNewRequest: true };
  }

  approveOrigin(origin, approvedBy = 'local-user') {
    const norm = this.normalizeOrigin(origin);
    this.deniedOrigins.delete(norm);
    delete this.state.pendingRequests[norm];
    const grant = {
      origin: norm,
      approvedAt: new Date().toISOString(),
      approvedBy,
    };
    this.state.originGrants[norm] = grant;
    this.save();
    return grant;
  }

  denyOrigin(origin) {
    const norm = this.normalizeOrigin(origin);
    delete this.state.pendingRequests[norm];
    this.deniedOrigins.set(norm, Date.now() + 2 * 60 * 1000);
    this.save();
    return { status: 'denied', origin: norm };
  }

  revokeOrigin(origin) {
    const norm = this.normalizeOrigin(origin);
    const existed = Boolean(this.state.originGrants[norm] || this.state.pendingRequests[norm]);
    delete this.state.originGrants[norm];
    delete this.state.pendingRequests[norm];
    for (const [credId, pk] of Object.entries(this.state.passkeys)) {
      if (pk.origin === norm) delete this.state.passkeys[credId];
    }
    this.save();
    return existed;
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

  verifyRegistration({ origin, credentialId, publicKeySpkiBase64url, clientDataJSON, label = 'Passkey' }) {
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

    const token = this.issueToken(norm, record.credentialId);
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

  verifyLogin({ origin, credentialId, clientDataJSON, authenticatorData, signature }) {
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

    const token = this.issueToken(norm, cred.credentialId);
    return { ok: true, credentialId: cred.credentialId, token };
  }

  issueToken(origin, credentialId, ttlMs = 12 * 60 * 60 * 1000) {
    const payload = {
      origin,
      credentialId,
      exp: Date.now() + ttlMs,
    };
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
      if (payload.exp < Date.now()) return null;
      if (expectedOrigin && payload.origin !== this.normalizeOrigin(expectedOrigin)) return null;
      if (!this.state.originGrants[payload.origin]) return null;
      return payload;
    } catch {
      return null;
    }
  }
}
