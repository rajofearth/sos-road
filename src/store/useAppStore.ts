import { create } from 'zustand';
import type {
  DeviceFix,
  EmergencyContact,
  Hazard,
  Lang,
  PeerDevice,
  RoutePlan,
  Service,
  SosAlert,
  SosReason,
} from '../types';

export interface Settings {
  lang: Lang;
  directSms: boolean;
  captureEvidence: boolean;
  relayEnabled: boolean;
  sharePosition: boolean;
  holdMs: number;
  sosNumber: string;
  relayName: string;
}

export type LocationState = 'off' | 'requesting' | 'ok' | 'denied';

export interface Status {
  location: LocationState;
  nearbyAvailable: boolean;
  nearbyRunning: boolean;
  background: boolean;
  bytesSent: number;
  bytesReceived: number;
  lastError: string | null;
  servicesLoading: boolean;
  servicesDiag: string | null;
}

export type SheetName =
  | null
  | 'services'
  | 'sos'
  | 'contacts'
  | 'settings'
  | 'hazards'
  | 'devices'
  | 'alert';

export interface AppState {
  settings: Settings;
  fix: DeviceFix | null;
  peers: PeerDevice[];
  services: Service[];
  contacts: EmergencyContact[];
  hazards: Hazard[];
  alerts: SosAlert[];
  status: Status;
  sheet: SheetName;
  reason: SosReason;
  toast: string | null;
  sosActive: boolean;
  route: RoutePlan | null;

  setRoute: (route: RoutePlan | null) => void;
  setSettings: (patch: Partial<Settings>) => void;
  setLang: (lang: Lang) => void;
  setFix: (fix: DeviceFix | null) => void;
  upsertPeer: (peer: PeerDevice) => void;
  removePeer: (endpointId: string) => void;
  setServices: (services: Service[]) => void;
  setContacts: (contacts: EmergencyContact[]) => void;
  addContact: (contact: EmergencyContact) => void;
  updateContact: (contact: EmergencyContact) => void;
  removeContact: (id: string) => void;
  setHazards: (hazards: Hazard[]) => void;
  addHazard: (hazard: Hazard) => void;
  addAlert: (alert: SosAlert) => void;
  dismissAlert: (id: string) => void;
  markAlertSeen: (id: string) => void;
  setStatus: (patch: Partial<Status>) => void;
  setSheet: (sheet: SheetName) => void;
  setReason: (reason: SosReason) => void;
  showToast: (message: string | null) => void;
  setSosActive: (active: boolean) => void;
}

const defaultSettings: Settings = {
  lang: 'en',
  directSms: false,
  captureEvidence: false,
  relayEnabled: true,
  sharePosition: false,
  holdMs: 3000,
  sosNumber: '112',
  relayName: 'SOS Road user',
};

export const useAppStore = create<AppState>((set) => ({
  settings: defaultSettings,
  fix: null,
  peers: [],
  services: [],
  contacts: [],
  hazards: [],
  alerts: [],
  status: {
    location: 'off',
    nearbyAvailable: false,
    nearbyRunning: false,
    background: false,
    bytesSent: 0,
    bytesReceived: 0,
    lastError: null,
    servicesLoading: false,
    servicesDiag: null,
  },
  sheet: null,
  reason: 'other',
  toast: null,
  sosActive: false,
  route: null,

  setRoute: (route) => set({ route }),
  setSettings: (patch) =>
    set((s) => ({ settings: { ...s.settings, ...patch } })),
  setLang: (lang) => set((s) => ({ settings: { ...s.settings, lang } })),
  setFix: (fix) => set({ fix }),
  upsertPeer: (peer) =>
    set((s) => {
      const idx = s.peers.findIndex(
        (p) => p.endpointId === peer.endpointId || p.deviceId === peer.deviceId
      );
      if (idx === -1) return { peers: [...s.peers, peer] };
      const next = s.peers.slice();
      next[idx] = { ...next[idx], ...peer };
      return { peers: next };
    }),
  removePeer: (endpointId) =>
    set((s) => ({ peers: s.peers.filter((p) => p.endpointId !== endpointId) })),
  setServices: (services) => set({ services }),
  setContacts: (contacts) => set({ contacts }),
  addContact: (contact) => set((s) => ({ contacts: [...s.contacts, contact] })),
  updateContact: (contact) =>
    set((s) => ({
      contacts: s.contacts.map((c) => (c.id === contact.id ? contact : c)),
    })),
  removeContact: (id) =>
    set((s) => ({ contacts: s.contacts.filter((c) => c.id !== id) })),
  setHazards: (hazards) => set({ hazards }),
  addHazard: (hazard) => set((s) => ({ hazards: [...s.hazards, hazard] })),
  addAlert: (alert) =>
    set((s) =>
      s.alerts.some((a) => a.id === alert.id)
        ? s
        : { alerts: [alert, ...s.alerts].slice(0, 20) }
    ),
  dismissAlert: (id) =>
    set((s) => ({ alerts: s.alerts.filter((a) => a.id !== id) })),
  markAlertSeen: (id) =>
    set((s) => ({
      alerts: s.alerts.map((a) => (a.id === id ? { ...a, seen: true } : a)),
    })),
  setStatus: (patch) => set((s) => ({ status: { ...s.status, ...patch } })),
  setSheet: (sheet) => set({ sheet }),
  setReason: (reason) => set({ reason }),
  showToast: (toast) => set({ toast }),
  setSosActive: (sosActive) => set({ sosActive }),
}));
