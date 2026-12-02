// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest';
import { parseCommandLine } from './parse-command.js';

const names = (line: string) => parseCommandLine(line).requests;
const notes = (line: string) => parseCommandLine(line).notes.map((n) => n.text);

describe('grammar shapes', () => {
  it('pip install with a bare name', () => {
    expect(names('pip install requests')).toEqual([{ ecosystem: 'pypi', name: 'requests' }]);
  });
  it('pip install with an exact pin and extras, PEP 503 normalised', () => {
    expect(names('pip install Foo_Bar[extra,more]==1.2.3')).toEqual([
      { ecosystem: 'pypi', name: 'foo-bar', version: '1.2.3' },
    ]);
  });
  it('pip install with a non-== specifier drops the version', () => {
    expect(names('pip install "flask>=2.0" django~=4.2 six<=1.0')).toEqual([
      { ecosystem: 'pypi', name: 'flask' },
      { ecosystem: 'pypi', name: 'django' },
      { ecosystem: 'pypi', name: 'six' },
    ]);
  });
  it('uv add', () => {
    expect(names('uv add httpx==0.27.0')).toEqual([{ ecosystem: 'pypi', name: 'httpx', version: '0.27.0' }]);
  });
  it('npm install and npm i', () => {
    expect(names('npm install left-pad')).toEqual([{ ecosystem: 'npm', name: 'left-pad' }]);
    expect(names('npm i left-pad@1.3.0')).toEqual([{ ecosystem: 'npm', name: 'left-pad', version: '1.3.0' }]);
  });
  it('scoped npm names with and without version', () => {
    expect(names('npm install @types/node @babel/core@7.24.0')).toEqual([
      { ecosystem: 'npm', name: '@types/node' },
      { ecosystem: 'npm', name: '@babel/core', version: '7.24.0' },
    ]);
  });
  it('pnpm add and yarn add', () => {
    expect(names('pnpm add chalk@5.3.0')).toEqual([{ ecosystem: 'npm', name: 'chalk', version: '5.3.0' }]);
    expect(names('yarn add chalk')).toEqual([{ ecosystem: 'npm', name: 'chalk' }]);
  });
  it('dist-tags and ranges give no version', () => {
    expect(names('npm install a@latest b@^4 c@~1.2 d@">=1 <2" e@4.x')).toEqual(
      ['a', 'b', 'c', 'd', 'e'].map((name) => ({ ecosystem: 'npm', name })),
    );
  });
  it('absolute tool path', () => {
    expect(names('/usr/bin/npm install request')).toEqual([{ ecosystem: 'npm', name: 'request' }]);
  });
  it('flags are skipped silently, value flags consume their value', () => {
    const r = parseCommandLine('npm install --save-dev -g --registry https://example.org/ left-pad');
    expect(r.requests).toEqual([{ ecosystem: 'npm', name: 'left-pad' }]);
    expect(r.notes).toEqual([]);
    expect(names('pip install --index-url https://x.test/simple -c cons.txt requests')).toEqual([
      { ecosystem: 'pypi', name: 'requests' },
    ]);
    expect(names('pip install --extra-index-url=https://x.test/simple requests')).toEqual([
      { ecosystem: 'pypi', name: 'requests' },
    ]);
  });
});

describe('segments and quoting', () => {
  it.each(['&&', '||', ';', '|', '\n'])('splits on %j', (sep) => {
    expect(names(`npm install a ${sep} pip install b`)).toEqual([
      { ecosystem: 'npm', name: 'a' },
      { ecosystem: 'pypi', name: 'b' },
    ]);
  });
  it('finds an install after cd', () => {
    expect(names('cd app && npm install request')).toEqual([{ ecosystem: 'npm', name: 'request' }]);
  });
  it('removes single and double quotes and keeps quoted text as one argument', () => {
    expect(names(`pip install 'requests==2.0.0' "flask"`)).toEqual([
      { ecosystem: 'pypi', name: 'requests', version: '2.0.0' },
      { ecosystem: 'pypi', name: 'flask' },
    ]);
    expect(names(`npm install "left"'-pad'`)).toEqual([{ ecosystem: 'npm', name: 'left-pad' }]);
  });
  it('does not split on separators inside quotes', () => {
    const r = parseCommandLine(`echo "a && npm install x; b" && npm install y`);
    expect(r.requests).toEqual([{ ecosystem: 'npm', name: 'y' }]);
  });
  it('ignores redirections', () => {
    expect(names('npm install a > out.log 2>&1')).toEqual([{ ecosystem: 'npm', name: 'a' }]);
  });
});

describe('prefixes', () => {
  it('consumes sudo', () => {
    expect(names('sudo pip install nose')).toEqual([{ ecosystem: 'pypi', name: 'nose' }]);
  });
  it('consumes NAME=value prefixes, quoted or not', () => {
    expect(names('NODE_ENV=production CI="a b" npm install left-pad')).toEqual([
      { ecosystem: 'npm', name: 'left-pad' },
    ]);
  });
  it('consumes env prefix then sudo', () => {
    expect(names('FOO=1 sudo npm i request')).toEqual([{ ecosystem: 'npm', name: 'request' }]);
  });
});

describe('skipped arguments and Note texts', () => {
  it('local path', () => {
    const r = parseCommandLine('pip install ./pkg ../other');
    expect(r.requests).toEqual([]);
    expect(r.notes.map((n) => n.text)).toEqual([
      'skipped local path argument: ./pkg',
      'skipped local path argument: ../other',
    ]);
  });
  it('file: and link:', () => {
    expect(notes('npm install file:../x link:../y')).toEqual([
      'skipped file/link reference: file:../x',
      'skipped file/link reference: link:../y',
    ]);
  });
  it('VCS reference', () => {
    expect(notes('pip install git+https://github.com/a/b.git')).toEqual([
      'skipped VCS reference: git+https://github.com/a/b.git',
    ]);
    expect(notes('npm install github:user/repo')).toEqual(['skipped VCS reference: github:user/repo']);
  });
  it('archive file', () => {
    expect(notes('pip install pkg-1.0-py3-none-any.whl')).toEqual([
      'skipped archive file: pkg-1.0-py3-none-any.whl',
    ]);
    expect(notes('npm install thing.tgz')).toEqual(['skipped archive file: thing.tgz']);
  });
  it('URL', () => {
    const r = parseCommandLine('npm install https://example.org/p.js');
    expect(r.requests).toEqual([]);
    expect(r.notes.map((n) => n.text)).toEqual(['skipped URL argument: https://example.org/p.js']);
  });
  it('unresolved $(, backtick and $', () => {
    expect(notes('npm install $(cat pkgs)')[0]).toBe('skipped unresolved argument: $(cat');
    expect(notes('npm install `foo`')).toEqual(['skipped unresolved argument: foo'.replace('foo', '`foo`')]);
    expect(notes('pip install $PKG')).toEqual(['skipped unresolved argument: $PKG']);
    expect(names('pip install $PKG')).toEqual([]);
  });
  it('-r and --requirement', () => {
    const msg = 'requirement file req.txt not inspected; run gate audit req.txt to check it';
    expect(notes('pip install -r req.txt')).toEqual([msg]);
    expect(notes('pip install --requirement req.txt')).toEqual([msg]);
    expect(names('pip install -r req.txt requests')).toEqual([{ ecosystem: 'pypi', name: 'requests' }]);
  });
  it('a skipped argument does not hide a normal package', () => {
    const r = parseCommandLine('pip install ./pkg requests');
    expect(r.requests).toEqual([{ ecosystem: 'pypi', name: 'requests' }]);
    expect(r.notes).toHaveLength(1);
  });
  it('strips control characters from note text', () => {
    expect(notes('npm install ./a\u0001b')).toEqual(['skipped local path argument: ./ab']);
  });
});

describe('no package and non-install input', () => {
  it('empty npm install gives no request and no note', () => {
    expect(parseCommandLine('npm install')).toEqual({ requests: [], notes: [] });
    expect(parseCommandLine('pip install')).toEqual({ requests: [], notes: [] });
  });
  it('bare npx pkg is not an install command', () => {
    expect(parseCommandLine('npx cowsay')).toEqual({ requests: [], notes: [] });
    expect(parseCommandLine('npx npm install x')).toEqual({ requests: [], notes: [] });
  });
  it('other commands and empty input', () => {
    expect(parseCommandLine('ls -la')).toEqual({ requests: [], notes: [] });
    expect(parseCommandLine('')).toEqual({ requests: [], notes: [] });
    expect(parseCommandLine('npm run install')).toEqual({ requests: [], notes: [] });
  });
  it('does not throw on hostile input', () => {
    for (const s of ['"unterminated', "'x", '$(', '`', 'npm install \u0000', '&&&|||;;;', 'sudo', 'FOO=']) {
      expect(() => parseCommandLine(s)).not.toThrow();
    }
  });
});
