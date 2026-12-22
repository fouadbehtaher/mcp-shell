/**
 * Split a command string into an argv array without involving a shell.
 *
 * This is the helper the published package still ships as build/lib/index.js;
 * it is restored here so the blacklist check and the execution see the same
 * argument vector.
 */
export function splitCommand(command: string): string[] {
  const args: string[] = [];
  let currentArg = '';
  let inSingleQuote = false;
  let inDoubleQuote = false;
  let escaped = false;

  for (let i = 0; i < command.length; i++) {
    const char = command[i];

    // Handle escaping
    if (escaped) {
      // In double quotes, only escape quotes, backslashes, and certain special chars
      if (inDoubleQuote) {
        if (char === '"' || char === '\\' || char === '$' || char === '`' || char === '\n') {
          currentArg += char;
        } else {
          currentArg += '\\' + char;
        }
      } else if (inSingleQuote) {
        // In single quotes, only escape single quotes and backslashes
        if (char === "'" || char === '\\') {
          currentArg += char;
        } else {
          currentArg += '\\' + char;
        }
      } else {
        // Outside quotes, escape everything
        currentArg += char;
      }
      escaped = false;
      continue;
    }

    // Check for escape character
    if (char === '\\') {
      escaped = true;
      continue;
    }

    // Handle quotes
    if (char === '"' && !inSingleQuote) {
      inDoubleQuote = !inDoubleQuote;
      continue;
    }
    if (char === "'" && !inDoubleQuote) {
      inSingleQuote = !inSingleQuote;
      continue;
    }

    // Handle spaces (argument separation)
    if (char === ' ' && !inSingleQuote && !inDoubleQuote) {
      if (currentArg) {
        args.push(currentArg);
        currentArg = '';
      }
      continue;
    }

    // Add character to current argument
    currentArg += char;
  }

  // Add the last argument if there is one
  if (currentArg) {
    args.push(currentArg);
  }

  // Handle unclosed quotes
  if (inSingleQuote || inDoubleQuote) {
    throw new Error('Unclosed quotes in command');
  }

  // Handle dangling escape
  if (escaped) {
    throw new Error('Dangling escape character');
  }

  return args.map((arg) => arg.replace(/\\n/g, '\n'));
}
