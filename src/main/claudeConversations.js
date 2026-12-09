const fs = require('fs');
const path = require('path');
const os = require('os');

const RECENT_FILE_WINDOW_MS = 10 * 60 * 1000;
const ACTIVE_SESSION_WINDOW_MS = 5 * 60 * 1000;
const DEDUPE_WINDOW_MS = 3000;
const HOOK_MARKER = 'claude-usage-widget-hook';

function deriveProjectName(cwd, filePath, projectsDir) {
  if (cwd && typeof cwd === 'string') {
    const base = path.basename(cwd.replace(/[\\/]+$/, ''));
    if (base) return base;
  }
  if (filePath && projectsDir) {
    const rel = path.relative(projectsDir, filePath);
    const parts = rel.split(path.sep).filter(Boolean);
    if (parts.length > 1) {
      const dirName = parts[0];
      const segments = dirName.split('-').filter(Boolean);
      if (segments.length > 0) return segments[segments.length - 1];
    }
  }
  return null;
}

function formatEventText(project, body) {
  return project ? `[${project}] ${body}` : body;
}

function parseTimestamp(ts) {
  if (typeof ts === 'number' && Number.isFinite(ts)) return ts;
  if (typeof ts === 'string') {
    const parsed = Date.parse(ts);
    if (Number.isFinite(parsed)) return parsed;
  }
  return Date.now();
}

function collectJsonlFiles(dir, cutoffMs, out = []) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectJsonlFiles(fullPath, cutoffMs, out);
    } else if (entry.isFile() && entry.name.endsWith('.jsonl')) {
      try {
        const stat = fs.statSync(fullPath);
        if (stat.mtimeMs >= cutoffMs) {
          out.push({ filePath: fullPath, size: stat.size, mtimeMs: stat.mtimeMs });
        }
      } catch {
        // Ignore inaccessible files
      }
    }
  }
  return out;
}

function createConversationWatcher({
  projectsDir = path.join(os.homedir(), '.claude', 'projects'),
  hookEventsFile = null,
  onEvent = () => {},
  pollMs = 2000,
} = {}) {
  const fileOffsets = new Map();
  const sessionMeta = new Map();
  const taskToolUseIds = new Set();
  const recentEmits = new Map();
  let hookOffset = 0;
  let timer = null;
  let enabled = true;
  let started = false;

  function shouldDedupe(sessionId, kind, now) {
    const key = `${sessionId || 'unknown'}:${kind}`;
    const last = recentEmits.get(key);
    if (last && now - last < DEDUPE_WINDOW_MS) {
      return true;
    }
    recentEmits.set(key, now);
    if (recentEmits.size > 200) {
      for (const [k, t] of recentEmits) {
        if (now - t >= DEDUPE_WINDOW_MS) recentEmits.delete(k);
      }
    }
    return false;
  }

  function touchSession(sessionId, project, cwd, timestamp) {
    if (!sessionId) return;
    const prev = sessionMeta.get(sessionId);
    sessionMeta.set(sessionId, {
      sessionId,
      project: project || prev?.project || null,
      cwd: cwd || prev?.cwd || null,
      lastAt: Math.max(timestamp || Date.now(), prev?.lastAt || 0),
    });
  }

  function emitNormalized(evt) {
    const now = Date.now();
    touchSession(evt.sessionId, evt.project, evt.cwd, evt.timestamp || now);
    if (!enabled) return;
    if (shouldDedupe(evt.sessionId, evt.kind, now)) return;
    try {
      onEvent(evt);
    } catch {
      // Never crash watcher on listener error
    }
  }

  function readAppendedLines(filePath, startOffset) {
    let stat;
    try {
      stat = fs.statSync(filePath);
    } catch {
      return { lines: [], nextOffset: startOffset };
    }
    let offset = startOffset;
    if (stat.size < offset) {
      offset = 0;
    }
    if (stat.size <= offset) {
      return { lines: [], nextOffset: offset };
    }

    const len = stat.size - offset;
    const buf = Buffer.alloc(len);
    let fd;
    try {
      fd = fs.openSync(filePath, 'r');
      fs.readSync(fd, buf, 0, len, offset);
    } catch {
      return { lines: [], nextOffset: offset };
    } finally {
      if (fd !== undefined) {
        try { fs.closeSync(fd); } catch {}
      }
    }

    const lastNewline = buf.lastIndexOf(0x0a);
    if (lastNewline === -1) {
      return { lines: [], nextOffset: offset };
    }

    const completeText = buf.subarray(0, lastNewline + 1).toString('utf8');
    const lines = completeText.split(/\r?\n/).filter((l) => l.trim().length > 0);
    return { lines, nextOffset: offset + lastNewline + 1 };
  }

  function processJsonlLine(line, filePath) {
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      return;
    }
    if (!entry || typeof entry !== 'object') return;

    const sessionId = entry.sessionId || entry.session_id || path.basename(filePath, '.jsonl');
    const cwd = entry.cwd || sessionMeta.get(sessionId)?.cwd || null;
    const project = deriveProjectName(cwd, filePath, projectsDir);
    const timestamp = parseTimestamp(entry.timestamp);

    touchSession(sessionId, project, cwd, timestamp);

    // Track Task/Agent tool_use IDs from assistant messages
    const content = entry.message?.content;
    if (entry.type === 'assistant' && Array.isArray(content)) {
      for (const block of content) {
        if (block?.type === 'tool_use' && (block.name === 'Task' || block.name === 'Agent') && block.id) {
          taskToolUseIds.add(block.id);
        }
      }
    }

    // Detect assistant completion
    const stopReason = entry.message?.stop_reason ?? entry.stop_reason;
    if ((entry.type === 'assistant' && stopReason === 'end_turn') || entry.type === 'result') {
      emitNormalized({
        sessionId,
        project,
        kind: 'response',
        text: formatEventText(project, 'Claude terminou de responder'),
        cwd,
        timestamp,
      });
      return;
    }

    // Detect subagent/task completion via tool_result for Task/Agent
    if (entry.type === 'user' && Array.isArray(content)) {
      for (const block of content) {
        if (block?.type === 'tool_result' && block.tool_use_id && taskToolUseIds.has(block.tool_use_id)) {
          taskToolUseIds.delete(block.tool_use_id);
          emitNormalized({
            sessionId,
            project,
            kind: 'task',
            text: formatEventText(project, 'Tarefa/agente finalizado!'),
            cwd,
            timestamp,
          });
          return;
        }
      }
    }

    if (entry.type === 'subagent_stop' || entry.subtype === 'subagent_stop') {
      emitNormalized({
        sessionId,
        project,
        kind: 'task',
        text: formatEventText(project, 'Tarefa/agente finalizado!'),
        cwd,
        timestamp,
      });
    }
  }

  function processHookLine(line) {
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      return;
    }
    if (!entry || typeof entry !== 'object') return;

    const eventName = entry.event;
    const sessionId = entry.session_id || entry.sessionId || 'hook-session';
    const cwd = entry.cwd || null;
    const project = deriveProjectName(cwd, null, null);
    const timestamp = parseTimestamp(entry.timestamp);

    if (eventName === 'Stop') {
      emitNormalized({
        sessionId,
        project,
        kind: 'response',
        text: formatEventText(project, 'Claude terminou de responder'),
        cwd,
        timestamp,
      });
    } else if (eventName === 'SubagentStop') {
      emitNormalized({
        sessionId,
        project,
        kind: 'task',
        text: formatEventText(project, 'Tarefa/agente finalizado!'),
        cwd,
        timestamp,
      });
    } else if (eventName === 'Notification') {
      emitNormalized({
        sessionId,
        project,
        kind: 'notification',
        text: entry.message ? formatEventText(project, entry.message) : formatEventText(project, 'Notificação do Claude'),
        cwd,
        timestamp,
      });
    }
  }

  function pollOnce() {
    const cutoff = Date.now() - RECENT_FILE_WINDOW_MS;
    if (projectsDir) {
      const files = collectJsonlFiles(projectsDir, cutoff);
      for (const { filePath } of files) {
        const prevOffset = fileOffsets.has(filePath) ? fileOffsets.get(filePath) : 0;
        const { lines, nextOffset } = readAppendedLines(filePath, prevOffset);
        fileOffsets.set(filePath, nextOffset);
        for (const line of lines) {
          processJsonlLine(line, filePath);
        }
      }
    }

    if (hookEventsFile) {
      const { lines, nextOffset } = readAppendedLines(hookEventsFile, hookOffset);
      hookOffset = nextOffset;
      for (const line of lines) {
        processHookLine(line);
      }
    }
  }

  function start() {
    if (started) return;
    started = true;

    // Seed existing files at current EOF so we don't replay old history
    const cutoff = Date.now() - RECENT_FILE_WINDOW_MS;
    if (projectsDir) {
      const files = collectJsonlFiles(projectsDir, cutoff);
      for (const { filePath, size } of files) {
        fileOffsets.set(filePath, size);
      }
    }
    if (hookEventsFile) {
      try {
        hookOffset = fs.statSync(hookEventsFile).size;
      } catch {
        hookOffset = 0;
      }
    }

    timer = setInterval(pollOnce, pollMs);
    if (timer.unref) timer.unref();
  }

  function stop() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    started = false;
  }

  function setEnabled(bool) {
    enabled = Boolean(bool);
  }

  function getActiveSessions() {
    const cutoff = Date.now() - ACTIVE_SESSION_WINDOW_MS;
    const active = [];
    for (const [id, meta] of sessionMeta.entries()) {
      if (meta.lastAt >= cutoff) {
        active.push({ ...meta });
      } else {
        sessionMeta.delete(id);
      }
    }
    active.sort((a, b) => b.lastAt - a.lastAt);
    return active;
  }

  return {
    start,
    stop,
    setEnabled,
    getActiveSessions,
    pollOnce,
  };
}

function readSettingsJson(settingsPath) {
  try {
    const raw = fs.readFileSync(settingsPath, 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeJsonAtomic(filePath, data) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2) + '\n', 'utf8');
  fs.renameSync(tmpPath, filePath);
}

function buildHookCommand(eventName, hookEventsFile) {
  const escapedFile = String(hookEventsFile || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  const script = [
    `/* ${HOOK_MARKER} */`,
    `const fs=require('fs');`,
    `let d='';process.stdin.on('data',c=>d+=c);`,
    `process.stdin.on('end',()=>{`,
    `let p={};try{p=JSON.parse(d||'{}')}catch{}`,
    `const out=JSON.stringify({event:'${eventName}',session_id:p.session_id||p.sessionId||null,cwd:p.cwd||process.cwd(),message:p.message||null,timestamp:Date.now()});`,
    `try{fs.appendFileSync('${escapedFile}',out+'\\n')}catch{}`,
    `});`,
  ].join('');
  return `node -e "${script.replace(/"/g, '\\"')}"`;
}

function isWidgetHookEntry(entry) {
  if (!entry || typeof entry !== 'object') return false;
  if (Array.isArray(entry.hooks)) {
    return entry.hooks.some((h) => typeof h?.command === 'string' && h.command.includes(HOOK_MARKER));
  }
  return typeof entry.command === 'string' && entry.command.includes(HOOK_MARKER);
}

function areClaudeHooksInstalled(
  settingsPath = path.join(os.homedir(), '.claude', 'settings.json'),
  _hookEventsFile
) {
  if (!fs.existsSync(settingsPath)) return false;
  const settings = readSettingsJson(settingsPath);
  const hooks = settings.hooks;
  if (!hooks || typeof hooks !== 'object') return false;
  return ['Stop', 'SubagentStop', 'Notification'].every(
    (evt) => Array.isArray(hooks[evt]) && hooks[evt].some(isWidgetHookEntry)
  );
}

function installClaudeHooks(
  settingsPath = path.join(os.homedir(), '.claude', 'settings.json'),
  hookEventsFile = path.join(os.homedir(), '.claude', 'widget-hook-events.jsonl')
) {
  const settings = readSettingsJson(settingsPath);
  if (!settings.hooks || typeof settings.hooks !== 'object') {
    settings.hooks = {};
  }

  for (const eventName of ['Stop', 'SubagentStop', 'Notification']) {
    const existing = Array.isArray(settings.hooks[eventName]) ? settings.hooks[eventName] : [];
    const filtered = existing.filter((entry) => !isWidgetHookEntry(entry));
    filtered.push({
      hooks: [
        {
          type: 'command',
          command: buildHookCommand(eventName, hookEventsFile),
        },
      ],
    });
    settings.hooks[eventName] = filtered;
  }

  writeJsonAtomic(settingsPath, settings);
}

function uninstallClaudeHooks(
  settingsPath = path.join(os.homedir(), '.claude', 'settings.json'),
  _hookEventsFile
) {
  if (!fs.existsSync(settingsPath)) return;
  const settings = readSettingsJson(settingsPath);
  if (!settings.hooks || typeof settings.hooks !== 'object') return;

  for (const eventName of ['Stop', 'SubagentStop', 'Notification']) {
    if (Array.isArray(settings.hooks[eventName])) {
      settings.hooks[eventName] = settings.hooks[eventName].filter((entry) => !isWidgetHookEntry(entry));
      if (settings.hooks[eventName].length === 0) {
        delete settings.hooks[eventName];
      }
    }
  }

  if (Object.keys(settings.hooks).length === 0) {
    delete settings.hooks;
  }

  writeJsonAtomic(settingsPath, settings);
}

module.exports = {
  createConversationWatcher,
  areClaudeHooksInstalled,
  installClaudeHooks,
  uninstallClaudeHooks,
};
