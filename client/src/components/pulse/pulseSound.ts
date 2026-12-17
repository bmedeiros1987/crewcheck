import { readAccountNotificationSetting } from '@/lib/notificationPreferences';
import {
  contextualSound, isAlertSound, listeningTracks, normalizeSound,
  type AlertSound, type ListeningTrack, type NoticeContext, type NotificationSound,
} from './soundCatalog';

export type { NotificationSound };
/** Optional, foreground-only audio. Device notification channels retain their own tones. */
export const NOTIFICATION_SOUND_KEY = 'crewcheck_notification_sound_v1';
export const A320_INTERPHONE_URL = '/assets/sounds/a320-interphone-cc0.mp3';
export type SoundPreviewState = 'idle' | 'playing' | 'paused' | 'error';
type Clip = AlertSound | ListeningTrack | 'a320-interphone';
type Preview = 'selected' | AlertSound | ListeningTrack;
type Playback = { attempt: number; audio: HTMLAudioElement; preview: Preview | null; cleanup: () => void };
type PreviewListener = (state: SoundPreviewState, source: Preview | null, audio?: HTMLAudioElement) => void;
let playback: Playback | null = null;
let previewState: SoundPreviewState = 'idle';
const previewListeners = new Set<PreviewListener>();
const recentNotices = new Map<string, number>();
let lastNoticeAt = -Infinity;

export function getCrewCheckNotificationSound(): NotificationSound {
  try { return normalizeSound(localStorage.getItem(NOTIFICATION_SOUND_KEY)); }
  catch { return 'off'; }
}

function updatePreview(state: SoundPreviewState): void {
  previewState = state;
  for (const listener of previewListeners) listener(state, playback?.preview ?? null, playback?.audio);
}

export function subscribeSoundPreview(listener: PreviewListener): () => void {
  previewListeners.add(listener);
  listener(previewState, playback?.preview ?? null, playback?.audio);
  return () => { previewListeners.delete(listener); };
}

export function stopCrewCheckNotificationSound(previewOnly = false): void {
  if (!playback || (previewOnly && !playback.preview)) return;
  const stopped = playback;
  playback = null;
  stopped.cleanup();
  try { stopped.audio.pause(); stopped.audio.removeAttribute('src'); stopped.audio.load(); } catch {}
  if (stopped.preview) updatePreview('idle');
}

export function setCrewCheckNotificationSound(sound: NotificationSound): boolean {
  stopCrewCheckNotificationSound();
  updatePreview('idle');
  try {
    localStorage.setItem(NOTIFICATION_SOUND_KEY, normalizeSound(sound));
    return true;
  } catch { return false; }
}

function foreground(): boolean {
  return typeof document !== 'undefined' && document.visibilityState === 'visible' && document.hasFocus();
}

function failed(current: Playback): void {
  if (playback !== current) return;
  stopCrewCheckNotificationSound();
  if (current.preview) updatePreview('error');
}

async function start(current: Playback): Promise<boolean> {
  const { audio, preview } = current;
  const attempt = ++current.attempt;
  if (preview) updatePreview('playing');
  try {
    // Called by an explicit user action or an opted-in notice, never by a render/effect.
    await audio.play();
    if (playback !== current) { audio.pause(); return false; }
    return true;
  } catch {
    // pause() before play() has resolved cancels playback with AbortError.
    if (attempt === current.attempt && (!preview || previewState !== 'paused')) failed(current);
    return false;
  }
}

async function play(clip: Clip, preview: Preview | null): Promise<boolean> {
  if (typeof window === 'undefined' || typeof Audio === 'undefined' || !foreground()) return false;
  const track = Object.prototype.hasOwnProperty.call(listeningTracks, clip);
  if (track ? !preview : clip !== 'a320-interphone' && !isAlertSound(clip)) return false;
  stopCrewCheckNotificationSound();
  const audio = new Audio(clip === 'a320-interphone' ? A320_INTERPHONE_URL : `/assets/sounds/crewcheck/${clip}.mp3`);
  audio.preload = 'none';
  audio.volume = clip === 'a320-interphone' ? 0.35 : 0.55;
  audio.loop = false;
  const stop = () => { if (playback === current) stopCrewCheckNotificationSound(); };
  const onVisibility = () => { if (!foreground()) stop(); };
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === NOTIFICATION_SOUND_KEY || event.key === 'crewcheck_pulse_enabled') stop();
  };
  const timeout = window.setTimeout(stop, track ? 300_000 : 6_000);
  const current: Playback = { attempt: 0, audio, preview, cleanup: () => {
    window.clearTimeout(timeout);
    audio.onended = audio.onerror = audio.ontimeupdate = audio.onloadedmetadata = null;
    window.removeEventListener('pagehide', stop);
    window.removeEventListener('popstate', stop);
    window.removeEventListener('blur', stop);
    window.removeEventListener('crewcheck:set-view', stop);
    window.removeEventListener('storage', onStorage);
    document.removeEventListener('visibilitychange', onVisibility);
  } };
  playback = current;
  window.addEventListener('pagehide', stop);
  window.addEventListener('popstate', stop);
  window.addEventListener('blur', stop);
  window.addEventListener('crewcheck:set-view', stop);
  window.addEventListener('storage', onStorage);
  document.addEventListener('visibilitychange', onVisibility);
  audio.onended = stop;
  audio.onerror = () => failed(current);
  if (track) {
    audio.ontimeupdate = audio.onloadedmetadata = () => {
      if (playback === current) updatePreview(previewState);
    };
  }
  return start(current);
}

export function previewCrewCheckNotificationSound(): Promise<boolean> {
  const sound = getCrewCheckNotificationSound();
  if (sound === 'off') return Promise.resolve(false);
  return play(sound === 'crewcheck' ? 'atualizacao' : sound, 'selected');
}

/** The library has a single transport shared with the selected notification preview. */
export function toggleSoundPreview(clip: AlertSound | ListeningTrack): void {
  if (playback?.preview !== clip) { void play(clip, clip); return; }
  if (isAlertSound(clip)) { stopCrewCheckNotificationSound(true); return; }
  if (previewState === 'paused') {
    if (foreground()) void start(playback);
    return;
  }
  updatePreview('paused');
  playback.audio.pause();
}

export function seekSoundPreview(track: ListeningTrack, seconds: number): void {
  if (playback?.preview !== track || !Number.isFinite(seconds)) return;
  const { audio } = playback;
  if (!Number.isFinite(audio.duration)) return;
  audio.currentTime = Math.max(0, Math.min(seconds, audio.duration));
  updatePreview(previewState);
}

export function playCrewCheckNoticeSound(key: string, context: NoticeContext = {}): void {
  const sound = getCrewCheckNotificationSound();
  if (!foreground() || sound === 'off' || playback?.preview) return;
  const now = Date.now();
  // No burst when notices arrive together; repeated context stays quiet for five minutes.
  if (now - lastNoticeAt < 8_000 || now - (recentNotices.get(key) ?? -Infinity) < 300_000) return;
  try { if (readAccountNotificationSetting('crewcheck_pulse_enabled','0') === '0') return; } catch { return; }
  lastNoticeAt = now;
  for (const [seenKey, at] of recentNotices) if (now - at >= 300_000) recentNotices.delete(seenKey);
  recentNotices.set(key, now);
  if (recentNotices.size > 60) recentNotices.delete(recentNotices.keys().next().value!);
  void play(sound === 'crewcheck' ? contextualSound(context) : sound, null);
}
