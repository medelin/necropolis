// SPDX-License-Identifier: AGPL-3.0-only
// Command_Parser: turns a shell command line into Install_Requests.
// Pure string-to-data code. It never executes, evaluates or expands any input.

export interface InstallRequest {
  ecosystem: 'pypi' | 'npm';
  /** Name as found on the command line (PEP 503 normalised for pypi), not yet validated. */
  name: string;
  /** Only set when the command line pins an exact version. */
  version?: string;
}

export interface ParseNote {
  text: string;
}

export interface ParsedCommand {
  requests: InstallRequest[];
  notes: ParseNote[];
}

interface Token {
  text: string;
  quoted: boolean;
  unresolved: boolean;
}

type Ecosystem = 'pypi' | 'npm';

const MAX_NOTE_ARG = 200;

const VALUE_FLAGS = new Set([
  '-r',
  '-c',
  '-e',
  '--requirement',
  '--constraint',
  '--index-url',
  '--extra-index-url',
  '--registry',
  '--prefix',
  '-C',
  '--cwd',
]);

const VCS_PREFIXES = ['git+', 'git://', 'github:', 'hg+', 'svn+', 'bzr+'];
const ARCHIVE_SUFFIXES = ['.whl', '.tar.gz', '.tgz', '.zip'];

const ENV_PREFIX = /^[A-Za-z_][A-Za-z0-9_]*=/;
const EXACT_PYPI_VERSION = /^[0-9][0-9A-Za-z.+!_-]*$/;
const EXACT_SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

function safeText(text: string): string {
  // eslint-disable-next-line no-control-regex
  const clean = text.replace(/[\u0000-\u001f\u007f-\u009f]/g, '');
  return clean.length > MAX_NOTE_ARG ? clean.slice(0, MAX_NOTE_ARG) + '...' : clean;
}

/** Split a command line into segments of tokens. Separators inside quotes are plain text. */
function tokenize(input: string): Token[][] {
  const segments: Token[][] = [];
  let tokens: Token[] = [];
  let text = '';
  let quoted = false;
  let unresolved = false;
  let inToken = false;
  let quote: '' | "'" | '"' = '';

  const endToken = (): void => {
    if (inToken) tokens.push({ text, quoted, unresolved });
    text = '';
    quoted = false;
    unresolved = false;
    inToken = false;
  };
  const endSegment = (): void => {
    endToken();
    if (tokens.length > 0) segments.push(tokens);
    tokens = [];
  };

  for (let i = 0; i < input.length; i++) {
    const ch = input[i] as string;
    if (quote !== '') {
      if (ch === quote) {
        quote = '';
      } else {
        text += ch;
        if (ch === '$' || ch === '`') unresolved = true;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      quoted = true;
      inToken = true;
      continue;
    }
    if (ch === '\n' || ch === ';') {
      endSegment();
      continue;
    }
    if (ch === '&' && input[i + 1] === '&') {
      endSegment();
      i++;
      continue;
    }
    if (ch === '|') {
      endSegment();
      if (input[i + 1] === '|' || input[i + 1] === '&') i++;
      continue;
    }
    if (ch === ' ' || ch === '\t' || ch === '\r') {
      endToken();
      continue;
    }
    text += ch;
    inToken = true;
    if (ch === '$' || ch === '`') unresolved = true;
  }
  endSegment();
  return segments;
}

function normalisePypiName(name: string): string {
  return name.toLowerCase().replace(/[-_.]+/g, '-');
}

type ArgKind = 'package' | 'skipped';

/** Classifies a non-flag argument. Pushes a request or a note. */
function handlePackageArg(ecosystem: Ecosystem, arg: Token, out: ParsedCommand): ArgKind {
  const text = arg.text;
  const lower = text.toLowerCase();
  const shown = safeText(text);

  if (arg.unresolved) {
    out.notes.push({ text: `skipped unresolved argument: ${shown}` });
    return 'skipped';
  }
  if (lower.startsWith('http://') || lower.startsWith('https://')) {
    out.notes.push({ text: `skipped URL argument: ${shown}` });
    return 'skipped';
  }
  if (VCS_PREFIXES.some((p) => lower.startsWith(p))) {
    out.notes.push({ text: `skipped VCS reference: ${shown}` });
    return 'skipped';
  }
  if (lower.startsWith('file:') || lower.startsWith('link:')) {
    out.notes.push({ text: `skipped file/link reference: ${shown}` });
    return 'skipped';
  }
  if (ARCHIVE_SUFFIXES.some((s) => lower.endsWith(s))) {
    out.notes.push({ text: `skipped archive file: ${shown}` });
    return 'skipped';
  }

  const isScopedNpm = ecosystem === 'npm' && /^@[^/@\\]+\/[^/@\\]+(?:@[^/\\]*)?$/.test(text);
  const pathLike = text.startsWith('.') || text.startsWith('~') || text.includes('\\') || text.includes('/');
  if (pathLike && !isScopedNpm) {
    out.notes.push({ text: `skipped local path argument: ${shown}` });
    return 'skipped';
  }

  if (ecosystem === 'pypi') {
    const m = /^([^[\]=<>~!;\s]*)(\[[^\]]*\])?(.*)$/.exec(text);
    const rawName = m?.[1] ?? '';
    const rest = m?.[3] ?? '';
    if (rawName === '') {
      out.notes.push({ text: `skipped unrecognised argument: ${shown}` });
      return 'skipped';
    }
    const request: InstallRequest = { ecosystem, name: normalisePypiName(rawName) };
    if (rest.startsWith('==') && !rest.startsWith('===')) {
      const v = rest.slice(2);
      if (EXACT_PYPI_VERSION.test(v)) request.version = v;
    }
    out.requests.push(request);
    return 'package';
  }

  const m = /^(@[^/@]+\/[^@]+|[^@]+)(?:@(.*))?$/.exec(text);
  if (!m) {
    out.notes.push({ text: `skipped unrecognised argument: ${shown}` });
    return 'skipped';
  }
  const request: InstallRequest = { ecosystem, name: m[1] as string };
  const sel = m[2];
  if (sel !== undefined && EXACT_SEMVER.test(sel)) request.version = sel;
  out.requests.push(request);
  return 'package';
}

/** True when the token is a shell redirection or a lone `&`, which are not arguments. */
function redirectionKind(tok: Token): 'none' | 'attached' | 'detached' {
  if (tok.quoted) return 'none';
  if (tok.text === '&') return 'attached';
  if (/^\d*(>>?|<|&>>?|>&)$/.test(tok.text)) return 'detached';
  if (/^(\d*[<>]|&>)/.test(tok.text)) return 'attached';
  return 'none';
}

function parseArgs(ecosystem: Ecosystem, args: Token[], out: ParsedCommand): void {
  for (let i = 0; i < args.length; i++) {
    const tok = args[i] as Token;
    const redirect = redirectionKind(tok);
    if (redirect === 'detached') {
      i++;
      continue;
    }
    if (redirect === 'attached') continue;

    const text = tok.text;
    if (text === '') continue;

    if (text.startsWith('-')) {
      const eq = text.indexOf('=');
      if (text.startsWith('--requirement=')) {
        out.notes.push({
          text: `requirement file ${safeText(text.slice(eq + 1))} not inspected; run gate audit ${safeText(text.slice(eq + 1))} to check it`,
        });
        continue;
      }
      if (VALUE_FLAGS.has(text)) {
        const value = args[i + 1];
        if (value !== undefined) {
          i++;
          if (text === '-r' || text === '--requirement') {
            const file = safeText(value.text);
            out.notes.push({ text: `requirement file ${file} not inspected; run gate audit ${file} to check it` });
          }
        }
      }
      continue;
    }

    handlePackageArg(ecosystem, tok, out);
  }
}

function lastPathComponent(word: string): string {
  const idx = word.lastIndexOf('/');
  return idx === -1 ? word : word.slice(idx + 1);
}

function parseSegment(segment: Token[], out: ParsedCommand): void {
  let i = 0;
  while (i < segment.length && ENV_PREFIX.test((segment[i] as Token).text)) i++;
  if (i < segment.length && (segment[i] as Token).text === 'sudo') i++;
  const wordTok = segment[i];
  const subTok = segment[i + 1];
  if (wordTok === undefined || subTok === undefined || wordTok.unresolved) return;

  const tool = lastPathComponent(wordTok.text);
  const sub = subTok.text;
  let ecosystem: Ecosystem | undefined;
  if (tool === 'pip' && sub === 'install') ecosystem = 'pypi';
  else if (tool === 'uv' && sub === 'add') ecosystem = 'pypi';
  else if (tool === 'npm' && (sub === 'install' || sub === 'i')) ecosystem = 'npm';
  else if (tool === 'pnpm' && sub === 'add') ecosystem = 'npm';
  else if (tool === 'yarn' && sub === 'add') ecosystem = 'npm';
  if (ecosystem === undefined) return;

  parseArgs(ecosystem, segment.slice(i + 2), out);
}

export function parseCommandLine(commandLine: string): ParsedCommand {
  const out: ParsedCommand = { requests: [], notes: [] };
  try {
    if (typeof commandLine !== 'string') return out;
    for (const segment of tokenize(commandLine)) parseSegment(segment, out);
  } catch {
    return { requests: [], notes: [] };
  }
  return out;
}
