// State of the SOS that is live on screen right now. One session at a time.
// It only records what each channel actually reported; nothing here guesses success.
import { create } from 'zustand';
import type { DeviceFix, SosReason } from '../types';

export type RecipientState = 'waiting' | 'sending' | 'sent' | 'delivered' | 'failed' | 'unknown';

export interface Recipient {
  number: string;
  name: string;
  state: RecipientState;
}

export type RadioState = 'sending' | 'sent' | 'none' | 'off' | 'failed' | 'test';

// direct: the phone sends texts itself (opt-in, Android).
// tap: nothing is texted until the user taps Text contacts and sends in Messages.
export type TextsMode = 'direct' | 'tap' | 'none';
export type DirectStart = 'pending' | 'started' | 'denied' | 'unsupported' | 'error' | 'test';
export type ComposerResult = 'idle' | 'opened' | 'sent' | 'cancelled' | 'unavailable';

export type EvidenceState = 'off' | 'starting' | 'recording' | 'saved' | 'failed';

export interface SosSession {
  id: string;
  startedAt: number;
  reason: SosReason;
  test: boolean;
  fixAtSend: DeviceFix | null;
  batteryPct: number | null;
  charging: boolean | null;
  message: string;
  radio: { state: RadioState; count: number; lastAt: number | null; peersInRange: number };
  texts: {
    mode: TextsMode;
    direct: DirectStart;
    composer: ComposerResult;
    recipients: Recipient[];
  };
  evidence: {
    enabled: boolean;
    state: EvidenceState;
    incidentId: string | null;
    photos: number;
    audioMs: number;
    audioStartedAt: number | null;
    cameraOn: boolean;
    errors: string[];
  };
}

interface SessionStore {
  session: SosSession | null;
  begin: (session: SosSession) => void;
  patch: (patch: Partial<Omit<SosSession, 'radio' | 'texts' | 'evidence'>>) => void;
  setRadio: (patch: Partial<SosSession['radio']>) => void;
  setTexts: (patch: Partial<Omit<SosSession['texts'], 'recipients'>>) => void;
  setRecipient: (number: string, state: RecipientState) => void;
  setAllRecipients: (state: RecipientState, only?: (r: Recipient) => boolean, force?: boolean) => void;
  setEvidence: (patch: Partial<SosSession['evidence']>) => void;
  addEvidenceError: (error: string) => void;
  end: () => void;
}

// A late update must never move a recipient backwards, e.g. 'sent' after 'delivered'.
const RANK: Record<RecipientState, number> = {
  waiting: 0, sending: 1, unknown: 2, failed: 3, sent: 4, delivered: 5,
};

export function nextRecipientState(current: RecipientState, incoming: RecipientState): RecipientState {
  if (current === 'delivered') return current;
  // after 'sent' only a delivery report (either way) can change it
  if (current === 'sent') return incoming === 'delivered' || incoming === 'failed' ? incoming : current;
  // a failed number can still get a later retry or success report
  if (current === 'failed') return incoming;
  return RANK[incoming] >= RANK[current] ? incoming : current;
}

export const useSosSession = create<SessionStore>((set) => ({
  session: null,
  begin: (session) => set({ session }),
  patch: (patch) => set((s) => (s.session ? { session: { ...s.session, ...patch } } : s)),
  setRadio: (patch) =>
    set((s) => (s.session ? { session: { ...s.session, radio: { ...s.session.radio, ...patch } } } : s)),
  setTexts: (patch) =>
    set((s) => (s.session ? { session: { ...s.session, texts: { ...s.session.texts, ...patch } } } : s)),
  setRecipient: (number, state) =>
    set((s) => {
      if (!s.session) return s;
      const recipients = s.session.texts.recipients.map((r) =>
        r.number === number ? { ...r, state: nextRecipientState(r.state, state) } : r
      );
      return { session: { ...s.session, texts: { ...s.session.texts, recipients } } };
    }),
  setAllRecipients: (state, only, force) =>
    set((s) => {
      if (!s.session) return s;
      const recipients = s.session.texts.recipients.map((r) =>
        !only || only(r) ? { ...r, state: force ? state : nextRecipientState(r.state, state) } : r
      );
      return { session: { ...s.session, texts: { ...s.session.texts, recipients } } };
    }),
  setEvidence: (patch) =>
    set((s) => (s.session ? { session: { ...s.session, evidence: { ...s.session.evidence, ...patch } } } : s)),
  addEvidenceError: (error) =>
    set((s) => {
      if (!s.session || s.session.evidence.errors.includes(error)) return s;
      return { session: { ...s.session, evidence: { ...s.session.evidence, errors: [...s.session.evidence.errors, error] } } };
    }),
  end: () => set({ session: null }),
}));

export type TextsSummary =
  | { kind: 'none' }
  | { kind: 'test'; count: number }
  | { kind: 'tap' }
  | { kind: 'composer'; result: Exclude<ComposerResult, 'idle'>; count: number }
  | { kind: 'direct-blocked'; why: 'denied' | 'unsupported' | 'error' }
  | { kind: 'direct'; count: number; counts: Record<RecipientState, number> };

// One honest line for the texts row. Direct progress wins over the composer only
// while it is actually running; a blocked direct start falls back to the tap path.
export function summarizeTexts(texts: SosSession['texts']): TextsSummary {
  const count = texts.recipients.length;
  if (texts.mode === 'none' || count === 0) return { kind: 'none' };
  if (texts.composer !== 'idle') return { kind: 'composer', result: texts.composer, count };
  if (texts.mode === 'direct') {
    if (texts.direct === 'test') return { kind: 'test', count };
    if (texts.direct === 'denied' || texts.direct === 'unsupported' || texts.direct === 'error') {
      return { kind: 'direct-blocked', why: texts.direct };
    }
    const counts: Record<RecipientState, number> = {
      waiting: 0, sending: 0, sent: 0, delivered: 0, failed: 0, unknown: 0,
    };
    for (const r of texts.recipients) counts[r.state] += 1;
    return { kind: 'direct', count, counts };
  }
  return { kind: 'tap' };
}

// Who still needs a text from the Messages fallback: everyone not confirmed sent.
export function composerTargets(texts: SosSession['texts']): string[] {
  if (texts.mode !== 'direct' || texts.direct !== 'started') return texts.recipients.map((r) => r.number);
  const left = texts.recipients.filter((r) => r.state !== 'sent' && r.state !== 'delivered');
  return (left.length ? left : texts.recipients).map((r) => r.number);
}
