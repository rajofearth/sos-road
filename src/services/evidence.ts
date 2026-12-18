import { requestRecordingPermissionsAsync } from 'expo-audio';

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
