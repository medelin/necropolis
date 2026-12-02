// SPDX-License-Identifier: AGPL-3.0-only
import { el } from './dom';

export interface SoundDeps {
  /** `__NECROPOLIS_AUDIO__` in production. */
  audioAvailable: boolean;
  storage: Pick<Storage, 'getItem' | 'setItem'>;
  /** Default: `(u) => new Audio(u)`. Called only from the press handler. */
  createAudio(url: string): HTMLAudioElement;
  baseURI: string;
  /** Non-modal status region. */
  announce(message: string): void;
}

export const SOUND_STORAGE_KEY = 'necropolis.sound';
export const SOUND_UNAVAILABLE = 'Sound is unavailable.';
const TRACK_PATH = 'audio/theme.mp3';
const VOLUME = 0.4;

function readStored(storage: SoundDeps['storage']): boolean {
  try {
    return storage.getItem(SOUND_STORAGE_KEY) === 'on';
  } catch {
    return false;
  }
}

function writeStored(storage: SoundDeps['storage'], on: boolean): void {
  try {
    storage.setItem(SOUND_STORAGE_KEY, on ? 'on' : 'off');
  } catch {
    // The choice then lasts for this session only.
  }
}

/**
 * Adds the Sound toggle to `header`. With the Audio_Flag false it returns `undefined` and does nothing.
 * No audio element is created and no request is made before the first press.
 */
export function mountSoundToggle(header: HTMLElement, deps: SoundDeps): HTMLButtonElement | undefined {
  if (!deps.audioAvailable) return undefined;

  let on = readStored(deps.storage);
  let audio: HTMLAudioElement | undefined;
  const button = el('button', { type: 'button', id: 'sound-toggle', class: 'sound-toggle' }, 'Sound');

  const render = (): void => {
    button.setAttribute('aria-pressed', on ? 'true' : 'false');
  };

  const fail = (): void => {
    on = false;
    render();
    writeStored(deps.storage, false);
    deps.announce(SOUND_UNAVAILABLE);
  };

  const start = (): void => {
    try {
      if (!audio) {
        audio = deps.createAudio(new URL(TRACK_PATH, deps.baseURI).href);
        audio.loop = true;
        audio.volume = VOLUME;
        audio.addEventListener('error', fail);
      }
      const played = audio.play();
      if (played && typeof played.catch === 'function') played.catch(fail);
    } catch {
      fail();
    }
  };

  render();
  button.addEventListener('click', () => {
    // A stored "on" with no audio yet is the armed state: the first press starts playback and stays on.
    if (on && audio) {
      on = false;
      audio.pause();
    } else {
      on = true;
      start();
    }
    render();
    writeStored(deps.storage, on);
  });

  header.appendChild(button);
  return button;
}
