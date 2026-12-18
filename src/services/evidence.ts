// Evidence kept on this phone only. Each incident is a folder in the app's
// private document directory (not the gallery, not backed up to other apps):
//   incidents/<id>/incident.json, photo-1.jpg, ..., audio.m4a
// The manifest is written at the start and after every file, so a crash or a
// dead battery still leaves whatever was captured up to that point.
import { requestRecordingPermissionsAsync } from 'expo-audio';
import { Directory, File, Paths } from 'expo-file-system';
import type { DeviceFix, SosReason } from '../types';

export interface EvidenceDraft {
  photoUri: string | null;
  audioUri: string | null;
  audioDurationMs: number | null;
  note: string | null;
}

const EMPTY: EvidenceDraft = {
  photoUri: null,
  audioUri: null,
  audioDurationMs: null,
  note: null,
};

let draft: EvidenceDraft = { ...EMPTY };

export function getEvidence(): EvidenceDraft {
  return { ...draft };
}

export function setPhoto(uri: string | null): void {
  draft = { ...draft, photoUri: uri };
}

export function setAudio(uri: string | null, durationMs: number | null): void {
  draft = { ...draft, audioUri: uri, audioDurationMs: durationMs };
}

export function setNote(text: string | null): void {
  draft = { ...draft, note: text };
}

export function clearEvidence(): void {
  draft = { ...EMPTY };
}

export async function ensureMicPermission(): Promise<boolean> {
  try {
    const response = await requestRecordingPermissionsAsync();
    return response.granted === true;
  } catch {
    return false;
  }
}

// ---- incident archive ----

export interface CaptureMeta {
  at: number;
  batteryPct: number | null;
  fix: DeviceFix | null;
}

export interface IncidentPhoto extends CaptureMeta {
  file: string;
}

export interface IncidentAudio extends CaptureMeta {
  file: string;
  durationMs: number;
}

export interface Incident {
  v: 1;
  id: string;
  startedAt: number;
  endedAt: number | null;
  reason: SosReason;
  test: boolean;
  batteryPct: number | null;
  charging: boolean | null;
  fix: DeviceFix | null;
  photos: IncidentPhoto[];
  audio: IncidentAudio[];
  errors: string[];
  outcome: string[];
}

const MANIFEST = 'incident.json';

function root(): Directory {
  const dir = new Directory(Paths.document, 'incidents');
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  return dir;
}

function folder(id: string): Directory {
  if (!/^[\w-]+$/.test(id)) throw new Error('bad incident id');
  return new Directory(root(), id);
}

function writeManifest(incident: Incident): void {
  const file = new File(folder(incident.id), MANIFEST);
  file.write(JSON.stringify(incident));
}

export function readIncident(id: string): Incident | null {
  try {
    const file = new File(folder(id), MANIFEST);
    if (!file.exists) return null;
    const parsed = JSON.parse(file.textSync()) as Incident;
    return parsed && parsed.v === 1 && parsed.id === id ? parsed : null;
  } catch {
    return null;
  }
}

// All archive calls are synchronous so read-modify-write of a manifest can never interleave.
function update(id: string, change: (incident: Incident) => void): Incident | null {
  const incident = readIncident(id);
  if (!incident) return null;
  change(incident);
  writeManifest(incident);
  return incident;
}

export function createIncident(meta: {
  id: string;
  startedAt: number;
  reason: SosReason;
  test: boolean;
  batteryPct: number | null;
  charging: boolean | null;
  fix: DeviceFix | null;
}): Incident {
  const existing = readIncident(meta.id);
  if (existing) return existing;
  const dir = folder(meta.id);
  dir.create({ intermediates: true, idempotent: true });
  const incident: Incident = {
    v: 1, ...meta, endedAt: null, photos: [], audio: [], errors: [], outcome: [],
  };
  writeManifest(incident);
  return incident;
}

function extensionOf(uri: string, fallback: string): string {
  const match = /\.(\w{2,5})(?:\?|$)/.exec(uri);
  return match ? match[1].toLowerCase() : fallback;
}

/** Moves a captured temp file into the incident folder and records it. */
export function addPhoto(id: string, tempUri: string, meta: CaptureMeta): Incident | null {
  const incident = readIncident(id);
  if (!incident) return null;
  const name = `photo-${incident.photos.length + 1}-${meta.at}.${extensionOf(tempUri, 'jpg')}`;
  new File(tempUri).moveSync(new File(folder(id), name));
  return update(id, i => { i.photos.push({ file: name, ...meta }); });
}

export function addAudio(id: string, tempUri: string, meta: CaptureMeta & { durationMs: number }): Incident | null {
  const incident = readIncident(id);
  if (!incident) return null;
  const name = `audio-${incident.audio.length + 1}-${meta.at}.${extensionOf(tempUri, 'm4a')}`;
  new File(tempUri).moveSync(new File(folder(id), name));
  return update(id, i => { i.audio.push({ file: name, ...meta }); });
}

export function setIncidentBattery(id: string, pct: number | null, charging: boolean | null): void {
  update(id, i => { if (i.batteryPct == null) { i.batteryPct = pct; i.charging = charging; } });
}

export function noteIncidentError(id: string, error: string): void {
  update(id, i => { if (!i.errors.includes(error)) i.errors.push(error); });
}

export function finishIncident(id: string, outcome: string[]): void {
  update(id, i => { i.endedAt = Date.now(); i.outcome = outcome; });
}

export function listIncidents(): Incident[] {
  const out: Incident[] = [];
  for (const entry of root().list()) {
    if (!(entry instanceof Directory)) continue;
    const incident = readIncident(entry.name);
    if (incident) out.push(incident);
  }
  return out.sort((a, b) => b.startedAt - a.startedAt);
}

export function deleteIncident(id: string): void {
  const dir = folder(id);
  if (dir.exists) dir.delete();
}

export function fileUri(id: string, name: string): string {
  return new File(folder(id), name).uri;
}

export function mapLink(fix: DeviceFix): string {
  return `https://maps.google.com/?q=${fix.lat},${fix.lng}`;
}

/** Plain text record for Share. Includes the map link, never sent anywhere unless the user shares it. */
export function incidentSummary(incident: Incident): string {
  const when = new Date(incident.startedAt);
  const lines = [
    incident.test ? 'SOS Road test incident (not an emergency)' : 'SOS Road incident',
    `Time: ${when.toLocaleString()}`,
    `Reason: ${incident.reason}`,
    incident.fix
      ? `Location: ${mapLink(incident.fix)}` + (incident.fix.accuracyM != null ? ` (within ${Math.round(incident.fix.accuracyM)} m)` : '')
      : 'Location: not available',
    incident.batteryPct != null ? `Battery at start: ${incident.batteryPct}%` : null,
    `Photos: ${incident.photos.length}`,
    `Sound clips: ${incident.audio.length}` +
      (incident.audio.length ? ` (${Math.round(incident.audio.reduce((n, a) => n + a.durationMs, 0) / 1000)} s)` : ''),
    ...incident.outcome.map(line => `- ${line}`),
  ];
  return lines.filter((l): l is string => l !== null).join('\n');
}
