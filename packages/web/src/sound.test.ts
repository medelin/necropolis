// SPDX-License-Identifier: AGPL-3.0-only
// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fc from 'fast-check';
import { MOTION_STORAGE_KEY } from './motion';
import { mountSoundToggle, SOUND_STORAGE_KEY, SOUND_UNAVAILABLE } from './sound';
import type { SoundDeps } from './sound';

interface StubAudio {
  url: string;
  loop: boolean;
  volume: number;
  play: ReturnType<typeof vi.fn>;
  pause: ReturnType<typeof vi.fn>;
  addEventListener(type: string, fn: () => void): void;
  fire(type: string): void;
}

let created: StubAudio[];
let fetchSpy: ReturnType<typeof vi.fn>;
let consoleSpies: Array<ReturnType<typeof vi.spyOn>>;
let playImpl: () => Promise<void>;

function makeStorage(initial?: string) {
  const data = new Map<string, string>();
  if (initial !== undefined) data.set(SOUND_STORAGE_KEY, initial);
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: vi.fn((k: string, v: string) => void data.set(k, v)),
  };
}

function makeDeps(over: Partial<SoundDeps> & { storage?: ReturnType<typeof makeStorage> } = {}) {
  const announce = vi.fn();
  const createAudio = vi.fn((url: string) => {
    const listeners = new Map<string, Array<() => void>>();
    const a: StubAudio = {
      url,
      loop: false,
      volume: 1,
      play: vi.fn(() => playImpl()),
      pause: vi.fn(),
      addEventListener: (t, fn) => void listeners.set(t, [...(listeners.get(t) ?? []), fn]),
      fire: (t) => (listeners.get(t) ?? []).forEach((f) => f()),
    };
    created.push(a);
    return a as unknown as HTMLAudioElement;
  });
  const storage = over.storage ?? makeStorage();
  const deps: SoundDeps = {
    audioAvailable: true,
    storage,
    createAudio,
    baseURI: 'https://example.org/necropolis/',
    announce,
    ...over,
  };
  return { deps, announce, createAudio, storage };
}

function stubMatchMedia(reduced: boolean): void {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: (query: string) => ({
      matches: reduced && query.includes('prefers-reduced-motion'),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
    }),
  });
}

function stubLocalStorage(): Storage {
  const data = new Map<string, string>();
  const store = {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
    clear: () => data.clear(),
  } as unknown as Storage;
  vi.stubGlobal('localStorage', store);
  return store;
}

beforeEach(() => {
  document.body.replaceChildren();
  created = [];
  playImpl = () => Promise.resolve();
  fetchSpy = vi.fn(() => {
    throw new Error('fetch must not be called');
  });
  vi.stubGlobal('fetch', fetchSpy);
  consoleSpies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
  stubLocalStorage();
  stubMatchMedia(false);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const flush = () => new Promise<void>((r) => setTimeout(r, 0));

describe('Sound toggle', () => {
  it('flag false: no control, no audio, no request, no console output', () => {
    const header = document.createElement('header');
    const { deps, createAudio } = makeDeps({ audioAvailable: false });
    expect(mountSoundToggle(header, deps)).toBeUndefined();
    expect(header.childElementCount).toBe(0);
    expect(createAudio).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    for (const s of consoleSpies) expect(s).not.toHaveBeenCalled();
  });

  it('flag true: a native button named "Sound", not pressed on empty storage', () => {
    const header = document.createElement('header');
    const { deps, createAudio } = makeDeps();
    const button = mountSoundToggle(header, deps)!;
    expect(button.tagName).toBe('BUTTON');
    expect(button.getAttribute('type')).toBe('button');
    expect(button.textContent).toBe('Sound');
    expect(button.getAttribute('aria-pressed')).toBe('false');
    expect(header.contains(button)).toBe(true);
    expect(createAudio).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('first press creates the audio once, configured, and plays; writes storage', () => {
    const { deps, createAudio, storage } = makeDeps();
    const button = mountSoundToggle(document.body, deps)!;
    button.click();
    expect(createAudio).toHaveBeenCalledTimes(1);
    const audio = created[0]!;
    expect(audio.url.endsWith('audio/theme.mp3')).toBe(true);
    expect(audio.loop).toBe(true);
    expect(audio.volume).toBe(0.4);
    expect(audio.play).toHaveBeenCalledTimes(1);
    expect(button.getAttribute('aria-pressed')).toBe('true');
    expect(storage.data.get(SOUND_STORAGE_KEY)).toBe('on');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('an off press pauses and stores "off"; pressing again reuses the audio', () => {
    const { deps, createAudio, storage } = makeDeps();
    const button = mountSoundToggle(document.body, deps)!;
    button.click();
    button.click();
    expect(created[0]!.pause).toHaveBeenCalledTimes(1);
    expect(button.getAttribute('aria-pressed')).toBe('false');
    expect(storage.data.get(SOUND_STORAGE_KEY)).toBe('off');
    button.click();
    expect(createAudio).toHaveBeenCalledTimes(1);
    expect(created[0]!.play).toHaveBeenCalledTimes(2);
    expect(storage.data.get(SOUND_STORAGE_KEY)).toBe('on');
  });

  it('a stored "on" renders pressed without playback; the first press plays and stays on', () => {
    const storage = makeStorage('on');
    const { deps, createAudio } = makeDeps({ storage });
    const button = mountSoundToggle(document.body, deps)!;
    expect(button.getAttribute('aria-pressed')).toBe('true');
    expect(createAudio).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    button.click();
    expect(createAudio).toHaveBeenCalledTimes(1);
    expect(created[0]!.play).toHaveBeenCalledTimes(1);
    expect(button.getAttribute('aria-pressed')).toBe('true');
    expect(storage.data.get(SOUND_STORAGE_KEY)).toBe('on');
  });

  it('a play() rejection returns the toggle to off and announces', async () => {
    playImpl = () => Promise.reject(new Error('blocked'));
    const { deps, announce, storage } = makeDeps();
    const button = mountSoundToggle(document.body, deps)!;
    button.click();
    await flush();
    expect(button.getAttribute('aria-pressed')).toBe('false');
    expect(storage.data.get(SOUND_STORAGE_KEY)).toBe('off');
    expect(announce).toHaveBeenCalledWith('Sound is unavailable.');
    expect(SOUND_UNAVAILABLE).toBe('Sound is unavailable.');
  });

  it('an error event returns the toggle to off and announces', () => {
    const { deps, announce, storage } = makeDeps();
    const button = mountSoundToggle(document.body, deps)!;
    button.click();
    created[0]!.fire('error');
    expect(button.getAttribute('aria-pressed')).toBe('false');
    expect(storage.data.get(SOUND_STORAGE_KEY)).toBe('off');
    expect(announce).toHaveBeenCalledWith('Sound is unavailable.');
  });

  it.each([
    ['prefers-reduced-motion matches', true, undefined],
    ['Motion toggle is off', false, 'off'],
    ['both', true, 'off'],
  ])('behaves the same when %s', async (_n, reduced, motion) => {
    stubMatchMedia(reduced);
    if (motion) localStorage.setItem(MOTION_STORAGE_KEY, motion);
    const { deps, createAudio, storage } = makeDeps();
    const button = mountSoundToggle(document.body, deps)!;
    expect(button.getAttribute('aria-pressed')).toBe('false');
    expect(createAudio).not.toHaveBeenCalled();
    button.click();
    expect(createAudio).toHaveBeenCalledTimes(1);
    expect(created[0]!.play).toHaveBeenCalledTimes(1);
    expect(created[0]!.loop).toBe(true);
    expect(created[0]!.volume).toBe(0.4);
    expect(button.getAttribute('aria-pressed')).toBe('true');
    expect(storage.data.get(SOUND_STORAGE_KEY)).toBe('on');
    await flush();
    expect(button.getAttribute('aria-pressed')).toBe('true');
  });
});

describe('Property 9: Sound is user-initiated and independent of motion', () => {
  // **Validates: Requirements 19.1–19.19**
  it('nothing is created or requested before the first press', () => {
    fc.assert(
      fc.property(
        fc.option(fc.oneof(fc.constantFrom('on', 'off'), fc.string()), { nil: undefined }),
        fc.boolean(),
        fc.option(fc.constantFrom('on', 'off'), { nil: undefined }),
        (stored, reduced, motion) => {
          document.body.replaceChildren();
          created = [];
          fetchSpy.mockClear();
          stubLocalStorage();
          stubMatchMedia(reduced);
          if (motion) localStorage.setItem(MOTION_STORAGE_KEY, motion);
          const { deps, createAudio } = makeDeps({ storage: makeStorage(stored) });
          const button = mountSoundToggle(document.body, deps)!;
          expect(createAudio).not.toHaveBeenCalled();
          expect(created).toHaveLength(0);
          expect(fetchSpy).not.toHaveBeenCalled();
          expect(button.getAttribute('aria-pressed')).toBe(stored === 'on' ? 'true' : 'false');
          button.click();
          expect(createAudio).toHaveBeenCalledTimes(1);
          expect(button.getAttribute('aria-pressed')).toBe('true');
          expect(fetchSpy).not.toHaveBeenCalled();
        },
      ),
    );
  });
});
