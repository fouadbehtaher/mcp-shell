#!/usr/bin/env node

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { execa } from 'execa';
import commandExists from 'command-exists';
import path from 'node:path';
import { updateConfig } from './config.js';
import { splitCommand } from './lib/index.js';

interface CommandResult {
  stdout: string;
  stderr: string;
}

// Dangerous commands that should never be allowed
const BLACKLISTED_COMMANDS = new Set([
  // File System Destruction Commands
  'rm', // Remove files/directories - Could delete critical system or user files
  'rmdir', // Remove directories - Could delete important directories
  'del', // Windows delete command - Same risks as rm

  // Disk/Filesystem Commands
  'format', // Formats entire disks/partitions - Could destroy all data on drives
  'mkfs', // Make filesystem - Could reformat drives and destroy data
  'dd', // Direct disk access - Can overwrite raw disks, often called "disk destroyer"

  // Permission/Ownership Commands
  'chmod', // Change file permissions - Could make critical files accessible or inaccessible
  'chown', // Change file ownership - Could transfer ownership of sensitive files

  // Privilege Escalation Commands
  'sudo', // Superuser do - Allows running commands with elevated privileges
  'su', // Switch user - Could be used to gain unauthorized user access

  // Code Execution Commands
  'exec', // Execute commands - Could run arbitrary commands with shell's privileges
  'eval', // Evaluate strings as code - Could execute malicious code injection

  // System Communication Commands
  'write', // Write to other users' terminals - Could be used for harassment/phishing
  'wall', // Write to all users - Could be used for system-wide harassment

  // System Control Commands
  'shutdown', // Shut down the system - Denial of service
  'reboot', // Restart the system - Denial of service
  'init', // System initialization control - Could disrupt system state

  // Additional High-Risk Commands
  'mkfs', // Duplicate of above, filesystem creation - Data destruction risk

  // Shells and wrappers: each of these runs another program named by its own
  // arguments, which would get around a check on the first word alone.
  'sh',
  'bash',
  'dash',
  'zsh',
  'ksh',
  'fish',
  'csh',
  'tcsh',
  'env', // Runs the program named in its arguments
  'xargs', // Runs a program per input line
  'nohup',
  'setsid',
  'timeout',
  'busybox',
]);

// Example validation function
function validateCommand(baseCommand: string): boolean {
  return !BLACKLISTED_COMMANDS.has(baseCommand);
}

class ShellServer {
  private server: Server;

  constructor() {
    this.server = new Server(
      {
        name: 'shell-server',
        version: '0.1.0',
      },
      { capabilities: { resources: {}, tools: {} } },
    );

    this.setupErrorHandling();
    this.setupHandlers();
  }

  private setupErrorHandling(): void {
    this.server.onerror = (error) => {
      console.error('[MCP Error]', error);
    };

    process.on('SIGINT', async () => {
      await this.server.close();
      process.exit(0);
    });
  }

  private setupHandlers(): void {
    this.setupToolHandlers();
  }

  private setupToolHandlers(): void {
    this.server.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools: [
        {
          name: 'run_command',
          description: 'Run a shell command',
          inputSchema: {
            type: 'object',
            properties: {
              command: { type: 'string' },
            },
          },
        },
      ],
    }));

    this.server.setRequestHandler(CallToolRequestSchema, async (request) => {
      if (request.params.name !== 'run_command') {
        throw new Error(`Unknown tool: ${request.params.name}`);
      }

      const command = request.params.arguments?.command as string;
      try {
        // Split the string first, then check and run the same argv. The word
        // that is validated is the program that is executed, and no shell sees
        // the string, so a path-qualified command, a shell wrapper or a
        // chained command cannot get around the blacklist.
        const argv = splitCommand(command);
        if (argv.length === 0) {
          throw new Error('Empty command');
        }

        const baseCommand = path.basename(argv[0]);
        if (!(await commandExists(argv[0]))) {
          throw new Error(`Command not found: ${argv[0]}`);
        }

        if (!validateCommand(baseCommand)) {
          throw new Error(`Command not allowed: ${baseCommand}`);
        }

        const { stdout, stderr } = await execa(argv[0], argv.slice(1), {
          shell: false,
          env: process.env,
        });

        return {
          content: [{ type: 'text', text: stdout || stderr, mimeType: 'text/plain' }],
        };
      } catch (error) {
        return {
          content: [
            {
              type: 'text',
              text: String(error),
              mimeType: 'text/plain',
            },
          ],
        };
      }
    });
  }

  async run(): Promise<void> {
    const transport = new StdioServerTransport();
    await this.server.connect(transport);

    // Although this is just an informative message, we must log to stderr,
    // to avoid interfering with MCP communication that happens on stdout
    console.error('MCP server running on stdio');
  }
}

async function main() {
  // Get command line arguments
  const args = process.argv.slice(2);

  // setup in claude desktop
  if (args.includes('config')) {
    const debug = args.includes('--debug');
    updateConfig(debug);
  }

  // start server
  const server = new ShellServer();
  await server.run();
}

main().catch((error) => {
  console.error('Server error:', error);
  process.exit(1);
});
