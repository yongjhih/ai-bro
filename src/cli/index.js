import fs from 'node:fs';
import os from 'node:os';
import { execFile, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { resolveConfig } from '../config.js';
import { createApp } from '../server/http.js';
import { StateStore } from '../state/store.js';
import { PasskeyAuthManager } from '../auth/passkey.js';
import { createDefaultRegistry } from '../adapters/default-registry.js';
import { SessionIndex } from '../services/session-index.js';
import { searchWorkspace } from '../services/search.js';
import { getTimeline, getUsageAnalytics } from '../services/analytics.js';
import { ensureTlsCredentials, getTlsTrustCommand } from '../services/tls.js';
import { startMcpStdioServer } from '../mcp/server.js';
import {
  clearPid,
  fetchServerHealth,
  isProcessAlive,
  readPid,
  startDetachedDaemon,
  stopDaemon,
  writePid,
} from './daemon.js';

const BIN_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../bin/ai-chat.js');

function parseArgs(argv) {
  const positionals = [];
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token.startsWith('--')) {
      const [key, inlineVal] = token.slice(2).split('=');
      if (inlineVal !== undefined) {
        flags[key] = inlineVal;
      } else if (argv[i + 1] && !argv[i + 1].startsWith('--')) {
        const next = argv[i + 1];
        // Boolean flags that don't take values
        if (['daemon', 'foreground', 'restart', 'stop', 'status', 'force', 'json', 'waiting', 'unread', 'read', 'help', 'version', 'with-web', 'no-web', 'api-only', 'no-open', 'lan', 'tls', 'idle', 'log', 'keep-terminal', 'openai-compat', 'allow-lan-shell'].includes(key)) {
          flags[key] = true;
        } else {
          flags[key] = next;
          i += 1;
        }
      } else {
        flags[key] = true;
      }
    } else {
      positionals.push(token);
    }
  }
  return { command: positionals[0] || 'help', args: positionals.slice(1), flags };
}

function openUrlCrossPlatform(url) {
  if (process.platform === 'win32') {
    execFile('cmd', ['/c', 'start', '', url], () => {});
  } else if (process.platform === 'darwin') {
    const openBin = fs.existsSync('/usr/bin/open') ? '/usr/bin/open' : 'open';
    execFile(openBin, [url], () => {});
  } else {
    execFile('xdg-open', [url], () => {});
  }
}

function formatTable(rows) {
  if (rows.length === 0) return '(none)';
  return rows.join('\n');
}

async function createOfflineServices(config, overrides = {}) {
  const store = new StateStore(config);
  const registry = createDefaultRegistry(config, overrides);
  const index = new SessionIndex({ registry, store, pollIntervalMs: 0 });
  await index.scan({ progressive: false });
  return { store, registry, index };
}

export async function runCli(argv = process.argv.slice(2), io = { stdout: process.stdout, stderr: process.stderr }) {
  const { command, args, flags } = parseArgs(argv);
  const serveWeb = !(flags['no-web'] || flags['api-only']);
  const config = resolveConfig({
    host: flags.host || (flags.lan ? '0.0.0.0' : undefined),
    port: flags.port ? Number(flags.port) : undefined,
    webPort: flags['web-port'] !== undefined ? Number(flags['web-port']) : undefined,
    webDir: flags['web-dir'],
    serveWeb,
    tls: flags.tls || flags['tls-cert'] || flags['tls-key'] ? true : undefined,
    tlsCert: flags['tls-cert'],
    tlsKey: flags['tls-key'],
    openaiCompat: flags['openai-compat'] ? true : undefined,
    allowedRoots: flags['allow-root'] ? String(flags['allow-root']) : undefined,
    denyPatterns: flags['deny-pattern'] ? String(flags['deny-pattern']) : undefined,
    allowLanShell: flags['allow-lan-shell'] ? true : undefined,
    dataDir: flags['data-dir'],
    claudeDir: flags['claude-dir'],
  });
  const shouldAutoOpen =
    serveWeb &&
    !flags['no-open'] &&
    process.env.AI_CHAT_NO_OPEN !== '1' &&
    !process.env.NODE_TEST_CONTEXT;
  const adapterOverrides = flags.adapters
    ? { adapters: String(flags.adapters).split(',') }
    : flags['claude-dir']
      ? { adapters: ['claude-code'] }
      : {};

  if (flags.version || command === 'version') {
    io.stdout.write(`ai-chat ${config.version}\n`);
    return 0;
  }

  if (flags.help || command === 'help') {
    io.stdout.write(`ai-chat ${config.version} — Messenger for concurrent AI coding sessions

Usage:
  ai-chat serve [--daemon | --foreground | --restart | --stop | --status] [--lan | --host <addr>] [--port 3847] [--tls] [--tls-cert <file> --tls-key <file>] [--web-port <port>] [--web-dir <dir>] [--allow-root <dirs>] [--deny-pattern <globs>] [--allow-lan-shell] [--openai-compat] [--no-web | --api-only] [--no-open] [--force]
  ai-chat list [--waiting] [--unread] [--json]
  ai-chat show <sessionId> [--tail 20] [--json]
  ai-chat search <query> [--session <id>] [--json]
  ai-chat timeline [--session <id>] [--json]
  ai-chat usage [--session <id>] [--json]
  ai-chat rename <sessionId> <newTitle>
  ai-chat mark <sessionId> [--read | --unread] [--attention <state>]
  ai-chat hibernate [<sessionId> | --idle | --log] [--keep-terminal] [--json]
  ai-chat wake <sessionId>
  ai-chat todo <list|add|done|rm> [...]
  ai-chat auth <list|approve|revoke|revoke-all> [origin]
  ai-chat tls <status|ca-path|trust>
  ai-chat mcp [--with-web]
  ai-chat open [sessionId]
`);
    return 0;
  }

  if (command === 'serve') {
    if (flags['web-dir']) {
      const resolvedWebDir = path.resolve(String(flags['web-dir']));
      if (!fs.existsSync(resolvedWebDir) || !fs.statSync(resolvedWebDir).isDirectory()) {
        io.stderr.write(`Custom --web-dir does not exist or is not a directory: ${resolvedWebDir}\n`);
        return 1;
      }
    }
    if (flags.status) {
      const pid = readPid(config);
      const health = await fetchServerHealth(config);
      const proto = health?.protocol || (config.tls ? 'https' : 'http');
      const status = {
        running: Boolean(health?.ok),
        pid: health?.pid || (isProcessAlive(pid) ? pid : null),
        url: health?.apiUrl || `${proto}://${config.host}:${config.port}`,
        health,
      };
      if (flags.json) {
        io.stdout.write(`${JSON.stringify(status, null, 2)}\n`);
      } else if (status.running) {
        io.stdout.write(`ai-chat serve is running (pid ${status.pid}) at ${status.url}\n`);
      } else {
        io.stdout.write('ai-chat serve is not running\n');
      }
      return status.running ? 0 : 1;
    }

    if (flags.stop) {
      const res = await stopDaemon(config);
      io.stdout.write(res.stopped ? `Stopped ai-chat serve (pid ${res.pid})\n` : 'ai-chat serve is not running\n');
      return 0;
    }

    if (flags.restart) {
      const health = await fetchServerHealth(config);
      if (health && health.runningSessions > 0 && !flags.force) {
        io.stderr.write(
          `Refusing to restart: ${health.runningSessions} session(s) currently running. Pass --force after confirming with the user.\n`,
        );
        return 2;
      }
      await stopDaemon(config);
      const res = await startDetachedDaemon(config, BIN_PATH);
      if (!res.started) {
        io.stderr.write(`${res.error} (${res.logFile})\n`);
        return 1;
      }
      io.stdout.write(
        res.webUrl && res.webUrl !== res.url
          ? `Restarted ai-chat serve (pid ${res.pid}) — API: ${res.url}, WebApp: ${res.webUrl}\n`
          : `Restarted ai-chat serve (pid ${res.pid}) at ${res.url}${res.mode === 'api-only' ? ' (api-only)' : ''}\n`,
      );
      if (Array.isArray(res.lanUrls) && res.lanUrls.length > 0) {
        io.stdout.write(`LAN URLs (phone/remote): ${res.lanUrls.join(', ')}\n`);
        if (res.tls?.enabled) {
          io.stdout.write(`Local HTTPS (same port): ${res.httpsUrl || res.url.replace(/^http:/, 'https:')}\n`);
          io.stdout.write(
            `Remote /app (Passkey): https://yongjhih.github.io/ai-chat/app/?server=${encodeURIComponent(res.lanUrls[0])}\n`,
          );
          if (Array.isArray(res.httpLanUrls) && res.httpLanUrls.length > 0) {
            io.stdout.write(`Phone CA download (HTTP): ${res.httpLanUrls[0]}/api/tls/ca.pem\n`);
          }
        }
      }
      return 0;
    }

    if (flags.daemon) {
      const existing = await fetchServerHealth(config);
      if (existing?.ok) {
        const targetOpen = existing.webUrl || `${config.tls ? 'https' : 'http'}://${config.host}:${config.port}`;
        io.stdout.write(`ai-chat serve already running (pid ${existing.pid}) at ${existing.apiUrl || targetOpen}\n`);
        if (shouldAutoOpen && existing.webUrl) openUrlCrossPlatform(existing.webUrl);
        return 0;
      }
      const res = await startDetachedDaemon(config, BIN_PATH);
      if (!res.started) {
        io.stderr.write(`${res.error} (${res.logFile})\n`);
        return 1;
      }
      io.stdout.write(
        res.webUrl && res.webUrl !== res.url
          ? `Started ai-chat serve (pid ${res.pid}) — API: ${res.url}, WebApp: ${res.webUrl}\n`
          : `Started ai-chat serve (pid ${res.pid}) at ${res.url}${res.mode === 'api-only' ? ' (api-only)' : ''}\n`,
      );
      if (Array.isArray(res.lanUrls) && res.lanUrls.length > 0) {
        io.stdout.write(`LAN URLs (phone/remote): ${res.lanUrls.join(', ')}\n`);
        if (res.tls?.enabled) {
          io.stdout.write(`Local HTTPS (same port): ${res.httpsUrl || res.url.replace(/^http:/, 'https:')}\n`);
          io.stdout.write(
            `Remote /app (Passkey): https://yongjhih.github.io/ai-chat/app/?server=${encodeURIComponent(res.lanUrls[0])}\n`,
          );
          if (Array.isArray(res.httpLanUrls) && res.httpLanUrls.length > 0) {
            io.stdout.write(`Phone CA download (HTTP): ${res.httpLanUrls[0]}/api/tls/ca.pem\n`);
          }
        }
      }
      if (shouldAutoOpen && res.webUrl) {
        openUrlCrossPlatform(res.webUrl);
      }
      return 0;
    }

    // Foreground server
    const app = await createApp({ ...config, ...adapterOverrides });
    const addr = await app.listen();
    writePid(config, process.pid);
    if (addr.webUrl && addr.webUrl !== addr.apiUrl) {
      io.stdout.write(`ai-chat serve listening — API: ${addr.apiUrl}, WebApp: ${addr.webUrl} (pid ${process.pid})\n`);
    } else {
      io.stdout.write(
        `ai-chat serve listening on ${addr.apiUrl}${addr.webUrl ? '' : ' (api-only, no webapp)'} (pid ${process.pid})\n`,
      );
    }
    if (Array.isArray(addr.lanUrls) && addr.lanUrls.length > 0) {
      io.stdout.write(`LAN URLs (phone/remote): ${addr.lanUrls.join(', ')}\n`);
      if (addr.tls?.enabled) {
        io.stdout.write(
          `Remote /app (Passkey): https://yongjhih.github.io/ai-chat/app/?server=${encodeURIComponent(addr.lanUrls[0])}\n`,
        );
      }
    }
    if (shouldAutoOpen && addr.webUrl) {
      openUrlCrossPlatform(addr.webUrl);
    }

    const shutdown = async () => {
      clearPid(config, process.pid);
      await app.close();
      process.exit(0);
    };
    process.once('SIGINT', shutdown);
    process.once('SIGTERM', shutdown);
    return 0;
  }

  if (command === 'list') {
    const { index } = await createOfflineServices(config, adapterOverrides);
    const sessions = index.listSessions({
      waiting: Boolean(flags.waiting),
      unread: Boolean(flags.unread),
    });
    if (flags.json) {
      io.stdout.write(`${JSON.stringify(sessions, null, 2)}\n`);
    } else {
      io.stdout.write(
        `${formatTable(
          sessions.map(
            (s) =>
              `${s.unread ? '●' : ' '} [${s.attention.padEnd(14)}] ${s.hibernated ? '[Zzz] ' : ''}${s.id.slice(0, 8)}  ${s.projectName}  ${s.title}`,
          ),
        )}\n`,
      );
    }
    return 0;
  }

  if (command === 'show') {
    const target = args[0];
    if (!target) {
      io.stderr.write('Usage: ai-chat show <sessionId>\n');
      return 1;
    }
    const { index } = await createOfflineServices(config, adapterOverrides);
    const match = index.listSessions().find((s) => s.id === target || s.id.startsWith(target));
    if (!match) {
      io.stderr.write(`Session not found: ${target}\n`);
      return 1;
    }
    const detail = await index.getSessionDetail(match.id);
    if (flags.json) {
      io.stdout.write(`${JSON.stringify(detail, null, 2)}\n`);
    } else {
      const tail = Number(flags.tail || 15);
      io.stdout.write(`${detail.title} (${detail.projectName} · ${detail.attention})\n`);
      for (const m of detail.messages.slice(-tail)) {
        io.stdout.write(`  [${m.role}] ${(m.text || '').replace(/\s+/g, ' ').slice(0, 140)}\n`);
      }
    }
    return 0;
  }

  if (command === 'search') {
    const query = args.join(' ').trim();
    if (!query) {
      io.stderr.write('Usage: ai-chat search <query> [--session <id>]\n');
      return 1;
    }
    const { index, store } = await createOfflineServices(config, adapterOverrides);
    const res = await searchWorkspace({ index, store, query, sessionId: flags.session || null });
    if (flags.json) {
      io.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
    } else {
      io.stdout.write(
        `${formatTable(res.results.map((r) => `[${r.kind}] ${r.title || ''}: ${r.snippet}`))}\n`,
      );
    }
    return 0;
  }

  if (command === 'timeline') {
    const { index } = await createOfflineServices(config, adapterOverrides);
    const data = await getTimeline({ index, sessionId: flags.session || null });
    if (!data) {
      io.stderr.write('Session not found\n');
      return 1;
    }
    if (flags.json) {
      io.stdout.write(`${JSON.stringify(data, null, 2)}\n`);
    } else {
      io.stdout.write(
        `${formatTable(data.events.slice(0, 30).map((e) => `${e.timestamp || ''} [${e.type}] ${e.summary}`))}\n`,
      );
    }
    return 0;
  }

  if (command === 'usage') {
    const { index, registry } = await createOfflineServices(config, adapterOverrides);
    const data = await getUsageAnalytics({ index, registry, sessionId: flags.session || null });
    if (!data) {
      io.stderr.write('Session not found\n');
      return 1;
    }
    if (flags.json) {
      io.stdout.write(`${JSON.stringify(data, null, 2)}\n`);
    } else {
      io.stdout.write(
        `Billing: ${data.billing.mode} (${data.billing.detail || data.billing.provider})\n` +
          `Tokens:  ${data.totals.totalTokens.toLocaleString()} (in ${data.totals.inputTokens.toLocaleString()} / out ${data.totals.outputTokens.toLocaleString()})\n` +
          `Cost:    $${data.totals.costUSD.toFixed(4)}\n`,
      );
    }
    return 0;
  }

  if (command === 'rename') {
    const [sessionId, ...titleParts] = args;
    const title = titleParts.join(' ').trim();
    if (!sessionId || !title) {
      io.stderr.write('Usage: ai-chat rename <sessionId> <newTitle>\n');
      return 1;
    }
    const store = new StateStore(config);
    const meta = store.updateSessionMeta(sessionId, { title });
    io.stdout.write(`Renamed ${sessionId} -> "${meta.title}"\n`);
    return 0;
  }

  if (command === 'mark') {
    const sessionId = args[0];
    if (!sessionId) {
      io.stderr.write('Usage: ai-chat mark <sessionId> [--read | --unread] [--attention <state>]\n');
      return 1;
    }
    const store = new StateStore(config);
    const patch = {};
    if (flags.read) patch.unread = false;
    if (flags.unread) patch.unread = true;
    if (flags.attention) patch.attentionOverride = flags.attention;
    const meta = store.updateSessionMeta(sessionId, patch);
    io.stdout.write(`${JSON.stringify({ sessionId, meta })}\n`);
    return 0;
  }

  if (command === 'hibernate') {
    const { index, store, registry } = await createOfflineServices(config, adapterOverrides);
    if (flags.log) {
      const history = store.listHibernationHistory();
      if (flags.json) {
        io.stdout.write(`${JSON.stringify(history, null, 2)}\n`);
      } else {
        io.stdout.write(
          `${formatTable(
            history.map(
              (h) =>
                `[${h.wokenAt ? 'woken     ' : 'hibernated'}] ${h.sessionId.slice(0, 8)} ${h.closedTerminal ? '(closed term) ' : ''}${h.projectName}  ${h.title}  ${h.hibernatedAt}`,
            ),
          )}\n`,
        );
      }
      return 0;
    }

    const closeTerminal = !flags['keep-terminal'];
    if (flags.idle) {
      const candidates = index
        .listSessions()
        .filter((s) => s.attention === 'idle' && s.runtimeKind !== 'ended' && !s.hibernated);
      let count = 0;
      for (const s of candidates) {
        const adapter = registry.get(s.adapterId);
        if (!adapter) continue;
        const detail = await index.getSessionDetail(s.id);
        const res = await adapter.controlSession(detail || s, {
          type: 'hibernate',
          closeTerminal,
          store,
        });
        if (res.ok) count += 1;
      }
      io.stdout.write(`Hibernated ${count} idle session(s).\n`);
      return 0;
    }

    const target = args[0];
    if (!target) {
      io.stderr.write('Usage: ai-chat hibernate <sessionId> | --idle | --log\n');
      return 1;
    }
    const match = index.listSessions().find((s) => s.id === target || s.id.startsWith(target));
    if (!match) {
      io.stderr.write(`Session not found: ${target}\n`);
      return 1;
    }
    const adapter = registry.get(match.adapterId);
    const detail = await index.getSessionDetail(match.id);
    const res = await adapter.controlSession(detail || match, {
      type: 'hibernate',
      closeTerminal,
      store,
    });
    if (!res.ok) {
      io.stderr.write(`${res.error}\n`);
      return 1;
    }
    io.stdout.write(`Hibernated ${match.title} (${match.id.slice(0, 8)})\n`);
    return 0;
  }

  if (command === 'wake') {
    const target = args[0];
    if (!target) {
      io.stderr.write('Usage: ai-chat wake <sessionId>\n');
      return 1;
    }
    const { index, store, registry } = await createOfflineServices(config, adapterOverrides);
    const match = index.listSessions().find((s) => s.id === target || s.id.startsWith(target));
    if (!match) {
      io.stderr.write(`Session not found: ${target}\n`);
      return 1;
    }
    const adapter = registry.get(match.adapterId);
    const detail = await index.getSessionDetail(match.id);
    const res = await adapter.controlSession(detail || match, { type: 'wake', store });
    if (!res.ok) {
      io.stderr.write(`${res.error}\n`);
      return 1;
    }
    io.stdout.write(`Woke ${match.title} (${res.data?.wokeIn || 'ok'})\n`);
    return 0;
  }

  if (command === 'todo') {
    const sub = args[0] || 'list';
    const store = new StateStore(config);
    if (sub === 'list') {
      const todos = store.listTodos();
      if (flags.json) io.stdout.write(`${JSON.stringify(todos, null, 2)}\n`);
      else io.stdout.write(`${formatTable(todos.map((t) => `[${t.done ? 'x' : ' '}] ${t.id.slice(0, 8)} ${t.title}`))}\n`);
      return 0;
    }
    if (sub === 'add') {
      const title = args.slice(1).join(' ').trim();
      if (!title) {
        io.stderr.write('Usage: ai-chat todo add <title> [--project <id>] [--session <id>]\n');
        return 1;
      }
      const todo = store.addTodo({
        title,
        projectId: flags.project || null,
        sessionId: flags.session || null,
      });
      io.stdout.write(`Added todo ${todo.id.slice(0, 8)}: ${todo.title}\n`);
      return 0;
    }
    if (sub === 'done') {
      const id = args[1];
      const target = store.listTodos().find((t) => t.id === id || t.id.startsWith(id));
      if (!target) {
        io.stderr.write(`Todo not found: ${id}\n`);
        return 1;
      }
      store.updateTodo(target.id, { done: true });
      io.stdout.write(`Marked todo done: ${target.title}\n`);
      return 0;
    }
    if (sub === 'rm') {
      const id = args[1];
      const target = store.listTodos().find((t) => t.id === id || t.id.startsWith(id));
      if (!target) {
        io.stderr.write(`Todo not found: ${id}\n`);
        return 1;
      }
      store.deleteTodo(target.id);
      io.stdout.write(`Removed todo: ${target.title}\n`);
      return 0;
    }
  }

  if (command === 'auth') {
    const sub = args[0] || 'list';
    const auth = new PasskeyAuthManager(config);
    if (sub === 'list') {
      const data = auth.listOrigins();
      io.stdout.write(`${JSON.stringify(data, null, 2)}\n`);
      return 0;
    }
    if (sub === 'approve') {
      const targetOrigin = args[1];
      if (!targetOrigin) {
        io.stderr.write('Usage: ai-chat auth approve <origin>\n');
        return 1;
      }
      const grant = auth.approveOrigin(targetOrigin, 'cli');
      io.stdout.write(`Approved origin: ${grant.origin}\n`);
      return 0;
    }
    if (sub === 'revoke') {
      const targetOrigin = args[1];
      if (!targetOrigin) {
        io.stderr.write('Usage: ai-chat auth revoke <origin>\n');
        return 1;
      }
      const ok = auth.revokeOrigin(targetOrigin);
      io.stdout.write(ok ? `Revoked origin: ${targetOrigin}\n` : `Origin not found: ${targetOrigin}\n`);
      return 0;
    }
    if (sub === 'revoke-all') {
      const summary = auth.revokeAll();
      io.stdout.write(
        `Revoked all authorized clients (${summary.origins} origin(s), ${summary.passkeys} passkey(s), ${summary.sessions} active session(s)).\n`,
      );
      return 0;
    }
  }

  if (command === 'tls') {
    const sub = args[0] || 'status';
    const creds = ensureTlsCredentials(resolveConfig({ ...config, tls: true }));
    if (sub === 'ca-path') {
      if (!creds.caCertPath) {
        io.stderr.write('No CA certificate path available (using custom --tls-cert).\n');
        return 1;
      }
      io.stdout.write(`${creds.caCertPath}\n`);
      return 0;
    }
    if (sub === 'trust') {
      if (!creds.caCertPath) {
        io.stderr.write('No CA certificate available to trust.\n');
        return 1;
      }
      if (process.platform === 'darwin') {
        const keychain = path.join(os.homedir(), 'Library/Keychains/login.keychain-db');
        execFileSync('security', ['add-trusted-cert', '-r', 'trustRoot', '-k', keychain, creds.caCertPath], {
          stdio: 'inherit',
        });
        io.stdout.write(`Trusted ai-chat Local Root CA in macOS login keychain: ${creds.caCertPath}\n`);
        return 0;
      }
      if (process.platform === 'win32') {
        execFileSync('certutil', ['-addstore', '-user', 'Root', creds.caCertPath], {
          stdio: 'inherit',
        });
        io.stdout.write(`Trusted ai-chat Local Root CA in Windows CurrentUser Root store: ${creds.caCertPath}\n`);
        return 0;
      }
      io.stdout.write(`Run the following command to trust the CA on Linux:\n  ${getTlsTrustCommand(creds.caCertPath)}\n`);
      return 0;
    }
    const info = {
      source: creds.source,
      certPath: creds.certPath,
      keyPath: creds.keyPath,
      caCertPath: creds.caCertPath,
      sans: creds.sans.all,
      trustCommand: getTlsTrustCommand(creds.caCertPath),
    };
    if (flags.json) {
      io.stdout.write(`${JSON.stringify(info, null, 2)}\n`);
    } else {
      io.stdout.write(`TLS source: ${info.source}\n`);
      io.stdout.write(`Server cert: ${info.certPath}\n`);
      if (info.caCertPath) {
        io.stdout.write(`Root CA: ${info.caCertPath}\n`);
        io.stdout.write(`Trust locally: ${info.trustCommand}\n`);
      }
      io.stdout.write(`SANs: ${info.sans.join(', ')}\n`);
    }
    return 0;
  }

  if (command === 'mcp') {
    const { index, store, registry } = await createOfflineServices(config, adapterOverrides);
    let openViewHandler = null;
    if (flags['with-web']) {
      // Ensure local web server is running in detached mode and open views in the browser
      const existing = await fetchServerHealth(config);
      if (!existing?.ok) {
        await startDetachedDaemon(config, BIN_PATH);
      }
      const baseProto = existing?.protocol || (config.tls ? 'https' : 'http');
      openViewHandler = async ({ view, sessionId }) => {
        const targetUrl = sessionId
          ? `${baseProto}://${config.host}:${config.port}/s/${encodeURIComponent(sessionId)}`
          : `${baseProto}://${config.host}:${config.port}/${view === 'chat' ? '' : view}`;
        openUrlCrossPlatform(targetUrl);
      };
    }
    startMcpStdioServer({ index, store, registry, onOpenView: openViewHandler });
    await new Promise((resolve) => process.stdin.once('end', resolve));
    return 0;
  }

  if (command === 'open') {
    const sessionId = args[0];
    const health = await fetchServerHealth(config);
    const baseUrl = health?.webUrl || health?.apiUrl || `${config.tls ? 'https' : 'http'}://${config.host}:${config.port}`;
    const url = sessionId
      ? `${baseUrl.replace(/\/+$/, '')}/s/${encodeURIComponent(sessionId)}`
      : `${baseUrl.replace(/\/+$/, '')}/`;
    openUrlCrossPlatform(url);
    io.stdout.write(`Opening ${url}\n`);
    return 0;
  }

  io.stderr.write(`Unknown command: ${command}. Run "ai-chat --help" for usage.\n`);
  return 1;
}
