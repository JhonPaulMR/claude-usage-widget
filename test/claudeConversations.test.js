const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const {
  createConversationWatcher,
  areClaudeHooksInstalled,
  installClaudeHooks,
  uninstallClaudeHooks,
} = require('../src/main/claudeConversations');

function makeTempDir(prefix = 'claude-conv-test-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('JSONL incremental tailing ignores pre-existing lines and detects assistant end_turn & task completion', () => {
  const dir = makeTempDir();
  const projDir = path.join(dir, 'projects', 'c--Users-dev-myproj');
  fs.mkdirSync(projDir, { recursive: true });

  const sessionFile = path.join(projDir, 'sess-1.jsonl');
  const preExisting = [
    JSON.stringify({ type: 'assistant', sessionId: 'sess-1', cwd: 'C:\\dev\\myproj', message: { stop_reason: 'end_turn' } }),
    '',
  ].join('\n');
  fs.writeFileSync(sessionFile, preExisting, 'utf8');

  const events = [];
  const watcher = createConversationWatcher({
    projectsDir: path.join(dir, 'projects'),
    onEvent: (evt) => events.push(evt),
    pollMs: 60000,
  });

  watcher.start();
  watcher.pollOnce();
  assert.equal(events.length, 0, 'Should not replay pre-existing history');

  // Append malformed line, tool_use Task, tool_result, and assistant end_turn
  const appended = [
    '{not-valid-json',
    JSON.stringify({
      type: 'assistant',
      sessionId: 'sess-1',
      cwd: 'C:\\dev\\myproj',
      message: {
        stop_reason: 'tool_use',
        content: [{ type: 'tool_use', id: 'tu-1', name: 'Task' }],
      },
    }),
    JSON.stringify({
      type: 'user',
      sessionId: 'sess-1',
      cwd: 'C:\\dev\\myproj',
      message: {
        content: [{ type: 'tool_result', tool_use_id: 'tu-1', content: 'done' }],
      },
    }),
    JSON.stringify({
      type: 'assistant',
      sessionId: 'sess-1',
      cwd: 'C:\\dev\\myproj',
      message: { stop_reason: 'end_turn' },
    }),
    '',
  ].join('\n');
  fs.appendFileSync(sessionFile, appended, 'utf8');

  watcher.pollOnce();
  watcher.stop();

  assert.equal(events.length, 2);
  assert.equal(events[0].kind, 'task');
  assert.equal(events[0].project, 'myproj');
  assert.match(events[0].text, /\[myproj\] Tarefa\/agente finalizado!/);

  assert.equal(events[1].kind, 'response');
  assert.equal(events[1].project, 'myproj');
  assert.match(events[1].text, /\[myproj\] Claude terminou de responder/);
});

test('Hook event file tailing and deduplication with JSONL watcher', () => {
  const dir = makeTempDir();
  const projectsDir = path.join(dir, 'projects');
  const projDir = path.join(projectsDir, 'proj-a');
  fs.mkdirSync(projDir, { recursive: true });

  const sessionFile = path.join(projDir, 'sess-dup.jsonl');
  fs.writeFileSync(sessionFile, '', 'utf8');

  const hookFile = path.join(dir, 'hook-events.jsonl');
  fs.writeFileSync(hookFile, '', 'utf8');

  const events = [];
  const watcher = createConversationWatcher({
    projectsDir,
    hookEventsFile: hookFile,
    onEvent: (evt) => events.push(evt),
    pollMs: 60000,
  });

  watcher.start();

  // Both JSONL and hook emit response for same session within 3s -> should dedupe to 1
  fs.appendFileSync(
    sessionFile,
    JSON.stringify({ type: 'result', sessionId: 'sess-dup', cwd: 'C:\\work\\alpha' }) + '\n',
    'utf8'
  );
  fs.appendFileSync(
    hookFile,
    JSON.stringify({ event: 'Stop', session_id: 'sess-dup', cwd: 'C:\\work\\alpha' }) + '\n',
    'utf8'
  );

  // Hook also emits a Notification -> different kind, should not be deduped
  fs.appendFileSync(
    hookFile,
    JSON.stringify({ event: 'Notification', session_id: 'sess-dup', cwd: 'C:\\work\\alpha', message: 'Aguardando input' }) + '\n',
    'utf8'
  );

  watcher.pollOnce();
  watcher.stop();

  assert.equal(events.length, 2);
  assert.equal(events[0].kind, 'response');
  assert.equal(events[1].kind, 'notification');
  assert.equal(events[1].text, '[alpha] Aguardando input');
});

test('Active sessions tracking across multiple concurrent sessions', () => {
  const dir = makeTempDir();
  const projectsDir = path.join(dir, 'projects');
  fs.mkdirSync(path.join(projectsDir, 'p1'), { recursive: true });
  fs.mkdirSync(path.join(projectsDir, 'p2'), { recursive: true });

  const f1 = path.join(projectsDir, 'p1', 's1.jsonl');
  const f2 = path.join(projectsDir, 'p2', 's2.jsonl');
  fs.writeFileSync(f1, '', 'utf8');
  fs.writeFileSync(f2, '', 'utf8');

  const watcher = createConversationWatcher({
    projectsDir,
    pollMs: 60000,
  });

  watcher.start();

  const now = Date.now();
  fs.appendFileSync(f1, JSON.stringify({ type: 'user', sessionId: 's1', cwd: 'C:\\repo\\one', timestamp: now - 1000 }) + '\n');
  fs.appendFileSync(f2, JSON.stringify({ type: 'user', sessionId: 's2', cwd: 'C:\\repo\\two', timestamp: now }) + '\n');

  watcher.pollOnce();
  const active = watcher.getActiveSessions();
  watcher.stop();

  assert.equal(active.length, 2);
  assert.equal(active[0].sessionId, 's2');
  assert.equal(active[0].project, 'two');
  assert.equal(active[1].sessionId, 's1');
  assert.equal(active[1].project, 'one');
});

test('installClaudeHooks / areClaudeHooksInstalled / uninstallClaudeHooks preserve existing user hooks', () => {
  const dir = makeTempDir();
  const settingsPath = path.join(dir, '.claude', 'settings.json');
  const hookEventsFile = path.join(dir, 'hooks.jsonl');

  fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
  const initialSettings = {
    theme: 'dark',
    hooks: {
      Stop: [{ hooks: [{ type: 'command', command: 'echo user-stop' }] }],
      PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo user-pre' }] }],
    },
  };
  fs.writeFileSync(settingsPath, JSON.stringify(initialSettings, null, 2), 'utf8');

  assert.equal(areClaudeHooksInstalled(settingsPath, hookEventsFile), false);

  installClaudeHooks(settingsPath, hookEventsFile);
  assert.equal(areClaudeHooksInstalled(settingsPath, hookEventsFile), true);

  const afterInstall = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
  assert.equal(afterInstall.theme, 'dark');
  assert.equal(afterInstall.hooks.PreToolUse.length, 1);
  assert.equal(afterInstall.hooks.Stop.length, 2);
  assert.equal(afterInstall.hooks.Stop[0].hooks[0].command, 'echo user-stop');

  uninstallClaudeHooks(settingsPath, hookEventsFile);
  assert.equal(areClaudeHooksInstalled(settingsPath, hookEventsFile), false);

  const afterUninstall = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
  assert.equal(afterUninstall.theme, 'dark');
  assert.equal(afterUninstall.hooks.PreToolUse.length, 1);
  assert.equal(afterUninstall.hooks.Stop.length, 1);
  assert.equal(afterUninstall.hooks.Stop[0].hooks[0].command, 'echo user-stop');
  assert.equal(afterUninstall.hooks.SubagentStop, undefined);
  assert.equal(afterUninstall.hooks.Notification, undefined);
});
