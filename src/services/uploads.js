import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ensureDataDirs } from '../config.js';

const MAX_UPLOAD_BYTES = 15 * 1024 * 1024; // 15 MB

function sanitizeFilename(name) {
  const base = path.basename(String(name || 'file')).replace(/[^\w.\-()+\u4e00-\u9fff ]+/g, '_');
  const trimmed = base.replace(/^\.+/, '').trim() || 'upload.bin';
  return trimmed.slice(0, 120);
}

export function getUploadsDir(config) {
  return path.join(config.dataDir, 'uploads');
}

export function saveUploadedFile(config, { filename, mimeType = 'application/octet-stream', dataBase64 }) {
  if (!dataBase64 || typeof dataBase64 !== 'string') {
    throw Object.assign(new Error('dataBase64 is required'), { statusCode: 400 });
  }
  const cleanB64 = dataBase64.replace(/^data:[^;]+;base64,/, '').trim();
  const buf = Buffer.from(cleanB64, 'base64');
  if (buf.length === 0) {
    throw Object.assign(new Error('Uploaded file is empty'), { statusCode: 400 });
  }
  if (buf.length > MAX_UPLOAD_BYTES) {
    throw Object.assign(new Error(`File exceeds maximum size of ${MAX_UPLOAD_BYTES / (1024 * 1024)} MB`), {
      statusCode: 413,
    });
  }

  ensureDataDirs(config);
  const uploadsDir = getUploadsDir(config);
  fs.mkdirSync(uploadsDir, { recursive: true });

  const id = crypto.randomUUID().slice(0, 12);
  const safeName = sanitizeFilename(filename);
  const storedName = `${id}-${safeName}`;
  const localPath = path.join(uploadsDir, storedName);
  fs.writeFileSync(localPath, buf);

  return {
    id,
    filename: safeName,
    mimeType: String(mimeType || 'application/octet-stream'),
    size: buf.length,
    localPath,
    url: `/api/uploads/${encodeURIComponent(id)}/${encodeURIComponent(safeName)}`,
    isImage: String(mimeType || '').startsWith('image/'),
  };
}

export function resolveUploadedFile(config, id, name) {
  if (!/^[a-f0-9-]{6,36}$/i.test(String(id || ''))) return null;
  const safeName = sanitizeFilename(name);
  const uploadsDir = getUploadsDir(config);
  const target = path.resolve(uploadsDir, `${id}-${safeName}`);
  if (!target.startsWith(path.resolve(uploadsDir) + path.sep)) return null;
  if (!fs.existsSync(target) || !fs.statSync(target).isFile()) return null;
  return target;
}
