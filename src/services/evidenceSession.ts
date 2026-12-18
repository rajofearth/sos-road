// Evidence capture for the live SOS, kept outside React so a tab switch or a
// remount never cuts the sound clip short or loses it. The camera needs a
// mounted view, so only the shutter lives in a component; it reports here.
//
// Permissions are only checked, never requested here: asking would pop a system
// dialog in the middle of an emergency. The settings screen asks for them.
import {
  AudioModule,
  RecordingPresets,
  getRecordingPermissionsAsync,
  setAudioModeAsync,
  type AudioRecorder,
} from 'expo-audio';
import { Camera } from 'expo-camera';
import { Platform } from 'react-native';
import { et } from '../i18n/emergency';
import { useAppStore } from '../store/useAppStore';
import { getBattery } from './deviceHealth';
import {
  addAudio,
  addPhoto,
  createIncident,
  noteIncidentError,
  readIncident,
  setIncidentBattery,
  type CaptureMeta,
} from './evidence';
import { freshFix } from './sos';
import { useSosSession, type SosSession } from './sosSession';

export const CLIP_MS = 60_000;
// offsets from when the camera is first ready; spread so a changing scene is covered
export const PHOTO_SCHEDULE_MS = [0, 4_000, 12_000, 30_000];

interface Run {
  sessionId: string;
  incidentId: string | null;
  recorder: AudioRecorder | null;
  audioStartedAt: number | null;
  audioDone: boolean;
  clipTimer: ReturnType<typeof setTimeout> | null;
  cameraReadyAt: number | null;
  shotsTaken: number;
  shotTimers: ReturnType<typeof setTimeout>[];
  shooter: (() => Promise<string | null>) | null;
  shooting: boolean;
  finished: boolean;
}

let run: Run | null = null;

function current(sessionId: string): Run | null {
  return run && run.sessionId === sessionId ? run : null;
}

async function meta(): Promise<CaptureMeta> {
  const battery = await getBattery().catch(() => ({ pct: null }));
  return { at: Date.now(), batteryPct: battery.pct, fix: freshFix(useAppStore.getState().fix) };
}

function fail(r: Run, error: string) {
  if (useSosSession.getState().session?.id === r.sessionId) useSosSession.getState().addEvidenceError(error);
  if (r.incidentId) {
    try { noteIncidentError(r.incidentId, error); } catch { /* best effort */ }
  }
}

function setEvidence(r: Run, patch: Partial<SosSession['evidence']>) {
  if (useSosSession.getState().session?.id === r.sessionId) useSosSession.getState().setEvidence(patch);
}

function recorderOptions() {
  const p = RecordingPresets.HIGH_QUALITY;
  return {
    extension: p.extension, sampleRate: p.sampleRate, numberOfChannels: p.numberOfChannels,
    bitRate: p.bitRate, isMeteringEnabled: false,
    ...(Platform.OS === 'ios' ? p.ios : p.android),
  };
}

/** Creates the incident record now, so even an SOS with no media leaves a dated entry. */
export function ensureIncident(session: SosSession): string | null {
  try {
    const incident = createIncident({
      id: session.id, startedAt: session.startedAt, reason: session.reason, test: session.test,
      batteryPct: session.batteryPct, charging: session.charging, fix: session.fixAtSend,
    });
    if (useSosSession.getState().session?.id === session.id) {
      useSosSession.getState().setEvidence({ incidentId: incident.id });
    }
    if (run?.sessionId === session.id) run.incidentId = incident.id;
    return incident.id;
  } catch {
    return null;
  }
}

/** Idempotent per session. Starts microphone and camera checks together. */
export function startEvidence(session: SosSession): void {
  if (current(session.id)) return;
  if (run && !run.finished) void finishEvidence(run.sessionId);
  const r: Run = {
    sessionId: session.id, incidentId: null, recorder: null, audioStartedAt: null, audioDone: false,
    clipTimer: null, cameraReadyAt: null, shotsTaken: 0, shotTimers: [], shooter: null,
    shooting: false, finished: false,
  };
  run = r;
  r.incidentId = ensureIncident(session);
  if (!r.incidentId) fail(r, et('ev_save_error'));
  else if (session.batteryPct == null) {
    // the panel can mount before the SOS finished reading the battery
    const id = r.incidentId;
    void getBattery().then(b => { try { setIncidentBattery(id, b.pct, b.charging); } catch { /* best effort */ } });
  }
  void Promise.all([startAudio(r), checkCamera(r)]).then(() => settle(r));
}

async function startAudio(r: Run) {
  const permission = await getRecordingPermissionsAsync().catch(() => null);
  if (!permission?.granted) { fail(r, et('ev_mic_denied')); return; }
  try {
    await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
    // a plain recorder (not the hook) so it outlives any one screen;
    // the lint rule misreads AudioModule, a native module object, as an ES namespace
    // eslint-disable-next-line import/namespace
    const recorder = new AudioModule.AudioRecorder(recorderOptions() as never);
    r.recorder = recorder;
    await recorder.prepareToRecordAsync();
    if (r.finished) { recorder.release(); r.recorder = null; return; }
    recorder.record();
    r.audioStartedAt = Date.now();
    setEvidence(r, { state: 'recording', audioStartedAt: r.audioStartedAt });
    r.clipTimer = setTimeout(() => void stopAudio(r).then(() => settle(r)), CLIP_MS);
  } catch {
    r.recorder?.release();
    r.recorder = null;
    fail(r, et('ev_mic_error'));
  }
}

async function stopAudio(r: Run) {
  if (r.clipTimer) clearTimeout(r.clipTimer);
  r.clipTimer = null;
  if (r.audioDone || r.audioStartedAt === null || !r.recorder) return;
  r.audioDone = true;
  const durationMs = Date.now() - r.audioStartedAt;
  const recorder = r.recorder;
  try {
    await recorder.stop();
    const uri = recorder.uri;
    if (!uri) throw new Error('no recording');
    const incident = r.incidentId ? addAudio(r.incidentId, uri, { ...(await meta()), durationMs }) : null;
    if (!incident) throw new Error('not saved');
    setEvidence(r, { audioMs: incident.audio.reduce((n, a) => n + a.durationMs, 0), audioStartedAt: null });
  } catch {
    setEvidence(r, { audioStartedAt: null });
    fail(r, et('ev_mic_error'));
  } finally {
    recorder.release();
    r.recorder = null;
    setAudioModeAsync({ allowsRecording: false }).catch(() => undefined);
  }
}

async function checkCamera(r: Run) {
  const permission = await Camera.getCameraPermissionsAsync().catch(() => null);
  if (r.finished) return;
  if (!permission?.granted) { fail(r, et('ev_cam_denied')); return; }
  setEvidence(r, { state: 'recording', cameraOn: true });
}

/** The mounted camera view calls this when ready; shots resume where they left off after a remount. */
export function cameraReady(sessionId: string, shoot: () => Promise<string | null>): void {
  const r = current(sessionId);
  if (!r || r.finished) return;
  r.shooter = shoot;
  r.shotTimers.forEach(clearTimeout);
  r.shotTimers = [];
  r.cameraReadyAt ??= Date.now();
  const elapsed = Date.now() - r.cameraReadyAt;
  PHOTO_SCHEDULE_MS.forEach((at, index) => {
    if (index < r.shotsTaken) return;
    r.shotTimers.push(setTimeout(() => void takeScheduled(r), Math.max(400, at - elapsed + 400)));
  });
}

/** The camera view unmounted (tab switch, close). Pending shots wait for the next cameraReady. */
export function cameraGone(sessionId: string): void {
  const r = current(sessionId);
  if (!r) return;
  r.shooter = null;
  r.shotTimers.forEach(clearTimeout);
  r.shotTimers = [];
}

async function takeScheduled(r: Run) {
  if (r.finished || r.shooting || !r.shooter) return;
  r.shooting = true;
  try {
    const uri = await r.shooter();
    if (!uri) throw new Error('no photo');
    r.shotsTaken += 1;
    const incident = r.incidentId ? addPhoto(r.incidentId, uri, await meta()) : null;
    if (!incident) throw new Error('not saved');
    setEvidence(r, { photos: incident.photos.length });
  } catch {
    r.shotsTaken += 1; // do not retry the same slot forever
    fail(r, et('ev_cam_error'));
  } finally {
    r.shooting = false;
  }
  if (r.shotsTaken >= PHOTO_SCHEDULE_MS.length) {
    setEvidence(r, { cameraOn: false });
    settle(r);
  }
}

export function cameraFailed(sessionId: string): void {
  const r = current(sessionId);
  if (!r) return;
  fail(r, et('ev_cam_error'));
  cameraGone(sessionId);
  r.shotsTaken = PHOTO_SCHEDULE_MS.length;
  setEvidence(r, { cameraOn: false });
  settle(r);
}

function settle(r: Run) {
  const session = useSosSession.getState().session;
  if (!session || session.id !== r.sessionId) return;
  const audioPending = r.audioStartedAt !== null && !r.audioDone;
  if (audioPending || session.evidence.cameraOn) return;
  const incident = r.incidentId ? readIncident(r.incidentId) : null;
  const captured = !!incident && (incident.photos.length > 0 || incident.audio.length > 0);
  setEvidence(r, { state: captured ? 'saved' : 'failed' });
}

/** Stops the clip and the camera, saves what was captured. Safe to call twice. */
export async function finishEvidence(sessionId: string): Promise<void> {
  const r = current(sessionId);
  if (!r || r.finished) return;
  r.finished = true;
  cameraGone(sessionId);
  setEvidence(r, { cameraOn: false });
  await stopAudio(r);
  settle(r);
}

/** For the manual photo screen: put a photo into the live incident. */
export async function saveManualPhoto(session: SosSession, tempUri: string): Promise<boolean> {
  const id = session.evidence.incidentId ?? ensureIncident(session);
  if (!id) return false;
  try {
    const incident = addPhoto(id, tempUri, await meta());
    if (!incident) return false;
    if (useSosSession.getState().session?.id === session.id) {
      useSosSession.getState().setEvidence({ photos: incident.photos.length });
    }
    return true;
  } catch {
    return false;
  }
}
