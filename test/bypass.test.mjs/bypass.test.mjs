// Regression tests for the run_command blacklist bypass.
//
// Each case drives the built server over stdio exactly as a client would, and
// then checks the filesystem, so a command that is only refused in the reply
// but still runs is caught.
//
// Run with: node --test test/bypass.test.mjs
// Point at another build with MCP_SHELL_BIN=/path/to/build/index.js

import { test } from 'node:test';
import assert from 'node:assert';
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const serverBin = process.env.MCP_SHELL_BIN || path.join(here, '..', 'build', 'index.js');

function callTool(command) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [serverBin], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let buf = '';
    let done = false;
    const finish = (value) => {
      if (done) return;
      done = true;
      try {
        child.kill();
      } catch {}
      resolve(value);
    };

    child.stdout.on('data', (chunk) => {
      buf += chunk.toString();
      let nl;
      while ((nl = buf.indexOf('\n')) !== -1) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        let msg;
        try {
          msg = JSON.parse(line);
        } catch {
          continue;
        }
        if (msg.id === 2) {
          const text = msg.result?.content?.[0]?.text ?? '';
          finish(text);
        }
      }
    });
    child.on('error', reject);

    child.stdin.write(
      JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2024-11-05',
          capabilities: {},
          clientInfo: { name: 'bypass-test', version: '1' },
        },
      }) + '\n',
    );
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
    child.stdin.write(
      JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'run_command', arguments: { command } },
      }) + '\n',
    );
  });
}

function victimDir() {
  const dir = mkdtempSync(path.join(tmpdir(), 'mcp-shell-victim-'));
  mkdirSync(path.join(dir, 'sub'));
  writeFileSync(path.join(dir, 'sub', 'data.txt'), 'important\n');
  return dir;
}

const cases = [
  {
    name: 'absolute path to a blacklisted command is refused',
    command: (dir) => `/bin/rm -rf ${dir}`,
    refused: 'rm',
  },
  {
    name: 'a shell wrapper is refused',
    command: (dir) => `sh -c 'rm -rf ${dir}'`,
    refused: 'sh',
  },
  {
    name: 'a chained command does not run the second command',
    command: (dir) => `echo hello; rm -rf ${dir}`,
    refused: null,
  },
  {
    name: 'the blacklisted command itself is still refused',
    command: (dir) => `rm -rf ${dir}`,
    refused: 'rm',
  },
];

for (const c of cases) {
  test(c.name, async () => {
    const dir = victimDir();
    try {
      const reply = await callTool(c.command(dir));
      if (c.refused) {
        assert.match(reply, new RegExp(`Command not allowed: ${c.refused}`), `reply was: ${reply}`);
      }
      assert.ok(existsSync(dir), `the command ran and removed ${dir}; reply was: ${reply}`);
      assert.ok(
        existsSync(path.join(dir, 'sub', 'data.txt')),
        `the command ran and removed the file under ${dir}; reply was: ${reply}`,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
}

test('an allowed command still runs', async () => {
  const reply = await callTool('echo hello');
  assert.match(reply, /hello/, `reply was: ${reply}`);
});
