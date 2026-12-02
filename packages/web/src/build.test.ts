// SPDX-License-Identifier: AGPL-3.0-only
// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, basename, extname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const webRoot = fileURLToPath(new URL('..', import.meta.url));
const repoRoot = fileURLToPath(new URL('../../..', import.meta.url));
const srcDir = join(webRoot, 'src');
const workflowPath = join(repoRoot, '.github/workflows/pages.yml');
const mcpConfigPath = join(repoRoot, '.kiro/settings/mcp.json');

const AI_HOSTS = [
  'api.openai.com',
  'openai.com',
  'anthropic.com',
  'generativelanguage.googleapis.com',
  'api.cohere.',
  'huggingface.co',
  'mistral.ai',
  'api.groq.com',
  'openrouter.ai',
  'perplexity.ai',
  'bedrock-runtime',
  'api.x.ai',
];

const TOKEN_PATTERNS: RegExp[] = [
  /\bgh[pousr]_[A-Za-z0-9]{20,}/,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bsk-[A-Za-z0-9_-]{20,}/,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\b(?:token|secret|password|api[_-]?key)\s*[:=]\s*["']?[A-Za-z0-9+/_-]{20,}/i,
];

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

let outDir = '';
let outFiles: string[] = [];
let indexHtml = '';
let outText = '';

beforeAll(async () => {
  outDir = mkdtempSync(join(tmpdir(), 'necropolis-build-'));
  await build({
    root: webRoot,
    configFile: join(webRoot, 'vite.config.ts'),
    logLevel: 'silent',
    build: { outDir, emptyOutDir: true, reportCompressedSize: false },
  });
  outFiles = walk(outDir);
  indexHtml = readFileSync(join(outDir, 'index.html'), 'utf8');
  outText = outFiles
    .filter((f) => ['.js', '.css', '.html'].includes(extname(f)))
    .map((f) => readFileSync(f, 'utf8'))
    .join('\n');
}, 120_000);

afterAll(() => {
  if (outDir) rmSync(outDir, { recursive: true, force: true });
});

describe('vite config', () => {
  it("sets base: './' so the site works under a sub-path", () => {
    const cfg = readFileSync(join(webRoot, 'vite.config.ts'), 'utf8');
    expect(cfg).toMatch(/base:\s*['"]\.\/['"]/);
  });
});

describe('build output', () => {
  it('writes index.html', () => {
    expect(existsSync(join(outDir, 'index.html'))).toBe(true);
  });

  it('references only relative asset URLs', () => {
    const urls = [...indexHtml.matchAll(/\b(?:src|href)\s*=\s*["']([^"']*)["']/g)].map((m) => m[1]);
    const refs = urls.filter((u) => u.length > 0);
    expect(refs.length).toBeGreaterThan(0);
    for (const u of refs) {
      expect(u.startsWith('/'), `absolute path in index.html: ${u}`).toBe(false);
      expect(/^[a-z][a-z0-9+.-]*:/i.test(u), `absolute URL in index.html: ${u}`).toBe(false);
    }
    expect(indexHtml).not.toMatch(/url\(\s*["']?\//);
  });

  it('bundles every recorded fixture', () => {
    const fixtureFiles = walk(join(repoRoot, 'fixtures')).filter((f) => f.endsWith('.json'));
    expect(fixtureFiles.length).toBeGreaterThan(0);
    const assets = outFiles.map((f) => basename(f));
    for (const f of fixtureFiles) {
      const stem = basename(f, '.json');
      const re = new RegExp(`^${escapeRe(stem)}-[A-Za-z0-9_-]+\\.js$`);
      expect(
        assets.some((a) => re.test(a)),
        `fixture missing from build output: ${relative(repoRoot, f)}`,
      ).toBe(true);
    }
  });

  it('bundles the sample manifests', () => {
    const req = readFileSync(join(repoRoot, 'fixtures/sample-requirements.txt'), 'utf8');
    const firstReq = req
      .split('\n')
      .map((l) => l.trim())
      .find((l) => l && !l.startsWith('#'));
    expect(firstReq).toBeTruthy();
    expect(outText).toContain(firstReq as string);

    const pkg = JSON.parse(readFileSync(join(repoRoot, 'fixtures/sample-package.json'), 'utf8')) as {
      dependencies?: Record<string, string>;
    };
    const depName = Object.keys(pkg.dependencies ?? {})[0];
    expect(depName).toBeTruthy();
    expect(outText).toContain(depName);
  });

  it('bundles the successors data', () => {
    const data = JSON.parse(readFileSync(join(repoRoot, 'data/successors.json'), 'utf8')) as {
      successors: Record<string, { name: string; source_url: string }>;
    };
    const entries = Object.values(data.successors);
    expect(entries.length).toBeGreaterThan(0);
    for (const e of entries) {
      expect(outText).toContain(e.name);
      expect(outText).toContain(e.source_url);
    }
  });

  it('references no AI service host', () => {
    for (const host of AI_HOSTS) {
      expect(outText.toLowerCase().includes(host), `build output mentions ${host}`).toBe(false);
    }
  });
});

/**
 * Problems with dynamic `import(...)` calls in emitted JavaScript. The only
 * acceptable form is a string literal naming a chunk the build emitted
 * (relative, e.g. `import("./flask-Ab12.js")`). A `data:` URL, an absolute
 * URL or a computed specifier fails in a browser or defeats the bundle.
 */
export function dynamicImportProblems(code: string, fileDir: string, emitted: Set<string>): string[] {
  const problems: string[] = [];
  let quote = '';
  for (let i = 0; i < code.length; i++) {
    const c = code[i];
    if (quote) {
      if (c === '\\') i++;
      else if (c === quote) quote = '';
      continue;
    }
    if (c === '"' || c === "'" || c === '`') {
      quote = c;
      continue;
    }
    // Only code outside string literals counts: fixture JSON chunks contain the text "import(".
    if (c !== 'i' || !code.startsWith('import', i) || /[.\w$]/.test(code[i - 1] ?? '')) continue;
    const m = /^import\s*\(\s*/.exec(code.slice(i, i + 40));
    if (!m) continue;
    const rest = code.slice(i + m[0].length, i + m[0].length + 200);
    const lit = /^(["'`])([^"'`]*)\1/.exec(rest);
    if (!lit) {
      problems.push(`non-literal specifier: import(${rest.slice(0, 60)}`);
    } else if (!/^\.\.?\//.test(lit[2])) {
      problems.push(`not a relative chunk: import("${lit[2].slice(0, 60)}")`);
    } else if (!emitted.has(join(fileDir, lit[2]))) {
      problems.push(`not an emitted chunk: import("${lit[2]}")`);
    }
    i += m[0].length - 1;
  }
  return problems;
}

describe('dynamic imports in the built bundle', () => {
  // Regression: Vite rewrote `import(new URL('./audit-schema.json', import.meta.url).href)`
  // into `import("data:application/json;base64,...")`, which browsers refuse to load.
  it('contains no import() of a data: URL or of anything but its own emitted chunks', () => {
    const emitted = new Set(outFiles);
    const problems: string[] = [];
    for (const f of outFiles.filter((p) => extname(p) === '.js')) {
      const code = readFileSync(f, 'utf8');
      for (const p of dynamicImportProblems(code, join(f, '..'), emitted)) {
        problems.push(`${relative(outDir, f)}: ${p}`);
      }
    }
    expect(problems).toEqual([]);
  });

  it('the checker rejects the data: URL form and accepts an emitted chunk', () => {
    const emitted = new Set([join('/out', 'a-1.js')]);
    expect(
      dynamicImportProblems('import("data:application/json;base64,e30=",{with:{type:"json"}})', '/out', emitted),
    ).toHaveLength(1);
    expect(dynamicImportProblems('import(url.href)', '/out', emitted)).toHaveLength(1);
    expect(dynamicImportProblems('import("https://x.test/a.js")', '/out', emitted)).toHaveLength(1);
    expect(dynamicImportProblems('import("./missing.js")', '/out', emitted)).toHaveLength(1);
    expect(dynamicImportProblems('import("./a-1.js")', '/out', emitted)).toEqual([]);
    expect(dynamicImportProblems('const t="see import(x) in docs";', '/out', emitted)).toEqual([]);
  });
});

describe('sources', () => {
  it('packages/web/src references no AI service host', () => {
    const files = walk(srcDir).filter(
      (f) => /\.(ts|css|html)$/.test(f) && basename(f) !== 'build.test.ts',
    );
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) {
      const text = readFileSync(f, 'utf8').toLowerCase();
      for (const host of AI_HOSTS) {
        expect(text.includes(host), `${relative(repoRoot, f)} mentions ${host}`).toBe(false);
      }
    }
  });
});

describe('Pages workflow', () => {
  const workflow = readFileSync(workflowPath, 'utf8');

  it('deploys packages/web/dist', () => {
    expect(workflow).toMatch(/actions\/upload-pages-artifact@v\d+/);
    expect(workflow).toMatch(/path:\s*packages\/web\/dist\s*$/m);
    expect(workflow).toMatch(/actions\/deploy-pages@v\d+/);
    expect(workflow).toMatch(/name:\s*github-pages/);
  });

  it('runs install, test and build with Node 26', () => {
    expect(workflow).toMatch(/node-version:\s*26/);
    expect(workflow).toMatch(/run:\s*npm ci/);
    expect(workflow).toMatch(/run:\s*npm test/);
    expect(workflow).toMatch(/run:\s*npm run build/);
  });

  it('uses no secrets', () => {
    expect(workflow).not.toMatch(/secrets\./);
  });

  it('contains no token-like string', () => {
    for (const re of TOKEN_PATTERNS) expect(workflow).not.toMatch(re);
  });

  it('.kiro/settings/mcp.json (if present) contains no token-like string', () => {
    if (!existsSync(mcpConfigPath)) return;
    const text = readFileSync(mcpConfigPath, 'utf8');
    for (const re of TOKEN_PATTERNS) expect(text).not.toMatch(re);
  });
});
