import * as Notifications from 'expo-notifications';
import { PermissionsAndroid, Platform } from 'react-native';
import type {
  DeviceFix,
  Hazard,
  NearbyEvent,
  PeerDevice,
  RelayEnvelope,
  Service,
  SosAlert,
  SosReason,
} from '../types';
import {
  buildSosAlert,
  decodeEnvelope,
  encodeEnvelope,
  makeEnvelope,
  MAX_PAYLOAD_CHARS,
  relayForward,
  DEFAULT_TTL,
  type SosPayload,
} from '../lib/relay';
import { haversineMeters } from '../lib/geo';
import { loadJSON, saveJSON, StorageKeys } from '../lib/storage';
import { t } from '../i18n';
import { Nearby, subscribeWithMock } from './nearby';
import { deviceId, getBattery } from './deviceHealth';
import { useAppStore } from '../store/useAppStore';

const BEACON_INTERVAL_MS = 15000;
const SERVICES_INTERVAL_MS = 60000;
const SERVICE_REPLY_LIMIT = 5;
const SEEN_LIMIT = 50;
const MERGED_SERVICES_MAX = 400;
const BROADCAST_SLICE_LIMIT = 120;
const SEEN_ENVELOPE_LIMIT = 200;
const CHANNEL_ID = 'sosroad_alert';

interface SeenDevice {
  deviceId: string;
  name: string;
  lastSeen: number;
}

let unsubscribe: (() => void) | null = null;
let started = false;
let meshGeneration = 0;
const connectedEndpoints = new Set<string>();
let myDeviceId = '';
let myName = '';
let lastServicesShared: string | null = null;
let heartbeat: ReturnType<typeof setInterval> | null = null;
let servicesTimer: ReturnType<typeof setInterval> | null = null;
let channelReady = false;

let seenCache: SeenDevice[] = [];
let seenLoaded = false;
const seenEnvelopeIds = new Set<string>();

function localName(): string {
  return (
    myName || useAppStore.getState().settings.relayName || 'SOS Road user'
  );
}

async function loadSeen(): Promise<SeenDevice[]> {
  if (!seenLoaded) {
    seenCache = await loadJSON<SeenDevice[]>(StorageKeys.nearbySeen, []);
    seenLoaded = true;
  }
  return seenCache;
}

function rememberSeen(devId: string, name: string, lastSeen: number): void {
  if (!devId) return;
  const idx = seenCache.findIndex((d) => d.deviceId === devId);
  if (idx >= 0 && lastSeen - seenCache[idx].lastSeen < 60000 && seenCache[idx].name === name) return;
  const entry: SeenDevice = { deviceId: devId, name: name || 'Unknown', lastSeen };
  if (idx === -1) seenCache.push(entry);
  else seenCache[idx] = entry;
  if (seenCache.length > SEEN_LIMIT) {
    seenCache = seenCache.slice(seenCache.length - SEEN_LIMIT);
  }
  void saveJSON(StorageKeys.nearbySeen, seenCache);
}

function configureForegroundHandler(): void {
  try {
    Notifications.setNotificationHandler({
      handleNotification: async () => ({
        shouldShowBanner: true,
        shouldShowList: true,
        shouldPlaySound: true,
        shouldSetBadge: false,
      }),
    });
  } catch {
    // best effort
  }
}

async function ensureChannel(): Promise<void> {
  if (channelReady) return;
  try {
    await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
      name: 'SOS Road alerts',
      importance: Notifications.AndroidImportance.HIGH,
      sound: 'default',
      vibrationPattern: [0, 250, 250, 250],
      bypassDnd: true,
    });
    channelReady = true;
  } catch {
    // best effort
  }
}

async function notifyIncoming(
  title: string,
  body: string,
  data?: Record<string, unknown>
): Promise<void> {
  try {
    configureForegroundHandler();
    await ensureChannel();
    if (!(await Notifications.getPermissionsAsync()).granted) return;
    await Notifications.scheduleNotificationAsync({
      content: { title, body, sound: 'default', data: data ?? {} },
      trigger: Platform.OS === 'android' ? { channelId: CHANNEL_ID } : null,
    });
  } catch {
    // best effort, never throw
  }
}

async function persistSeenFromStore(): Promise<void> {
  try {
    await loadSeen();
    const peers = useAppStore.getState().peers;
    for (const peer of peers) {
      rememberSeen(peer.deviceId, peer.name, peer.lastSeen);
    }
  } catch {
    // best effort
  }
}

export async function persistMeshes(): Promise<void> {
  try {
    const state = useAppStore.getState();
    await saveJSON(StorageKeys.hazards, state.hazards);
    await saveJSON(StorageKeys.services, state.services);
  } catch {
    // best effort
  }
}

function makeBeaconEnvelope(): RelayEnvelope {
  const { fix: latest, settings } = useAppStore.getState();
  const fix = settings.sharePosition && latest && Date.now() - latest.timestamp <= 120000 ? latest : null;
  return makeEnvelope('beacon', myDeviceId, localName(), {
    fix: fix ?? null,
    name: localName(),
  });
}

function makeServicesEnvelope(): RelayEnvelope {
  return clampServiceEnvelope('services', compactServiceSlice());
}

function compactServiceSlice(): Service[] {
  // City seeds are already on each phone. Never transmit distances from the sender.
  return useAppStore.getState().services
    .filter(s => s.source === 'overpass')
    .slice(0, BROADCAST_SLICE_LIMIT)
    .map(s => ({ id: s.id, name: s.name, kind: s.kind, lat: s.lat, lng: s.lng, source: s.source }));
}

function clampServiceEnvelope(
  kind: RelayEnvelope['kind'],
  services: Service[],
  hops = 0
): RelayEnvelope {
  const env = makeEnvelope(kind, myDeviceId, localName(), services);
  env.hops = hops;
  let payload = env.payload as Service[] | null;
  try {
    while (
      payload != null &&
      payload.length > 0 &&
      encodeEnvelope(env).length > MAX_PAYLOAD_CHARS
    ) {
      payload = payload.slice(0, Math.floor(payload.length / 2));
      env.payload = payload;
    }
  } catch {
    // best effort
    env.payload = [];
  }
  return env;
}

function envelopeKey(env: RelayEnvelope): string {
  return `${env.fromDeviceId}-${env.kind}-${env.sentAt}`;
}

function rememberEnvelope(env: RelayEnvelope): void {
  seenEnvelopeIds.add(envelopeKey(env));
  if (seenEnvelopeIds.size > SEEN_ENVELOPE_LIMIT) {
    const oldest = seenEnvelopeIds.values().next().value;
    if (oldest !== undefined) seenEnvelopeIds.delete(oldest);
  }
}

async function sendEnvelope(
  endpointId: string,
  envelope: RelayEnvelope
): Promise<void> {
  try {
    await Nearby.send(endpointId, encodeEnvelope(envelope));
    rememberEnvelope(envelope);
  } catch {
    // best effort
  }
}

function forwardEnvelope(envelope: RelayEnvelope): void {
  try {
    if (!useAppStore.getState().settings.relayEnabled) return;
    if (envelope.fromDeviceId === myDeviceId) return;
    const next = relayForward(envelope);
    if (!next) return;
    void Nearby.broadcast(encodeEnvelope(next)).catch(() => undefined);
  } catch {
    // best effort
  }
}

async function ensureNearbyPermissions(): Promise<boolean> {
  if (Platform.OS !== 'android') return true;
  const api = Number(Platform.Version);
  const wanted: string[] = [];
  if (api <= 32) wanted.push('android.permission.ACCESS_COARSE_LOCATION');
  if (api >= 29 && api <= 32) wanted.push('android.permission.ACCESS_FINE_LOCATION');
  if (api >= 31) wanted.push(
    'android.permission.BLUETOOTH_SCAN',
    'android.permission.BLUETOOTH_CONNECT',
    'android.permission.BLUETOOTH_ADVERTISE'
  );
  if (api >= 33) wanted.push('android.permission.NEARBY_WIFI_DEVICES');
  try {
    const res = (await PermissionsAndroid.requestMultiple(
      wanted as never
    )) as Record<string, string>;
    const denied = wanted.filter((p) => res[p] !== PermissionsAndroid.RESULTS.GRANTED);
    if (denied.length > 0) {
      useAppStore.getState().setStatus({
        lastError: `nearby permissions needed: ${denied.join(', ')}`,
      });
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export async function startMesh(): Promise<void> {
  if (started) return;
  const initial = useAppStore.getState();
  if (!initial.settings.relayEnabled) return;

  if (!Nearby.available) {
    initial.setStatus({ nearbyAvailable: false, nearbyRunning: false });
    return;
  }
  const generation = ++meshGeneration;
  started = true;
  const granted = await ensureNearbyPermissions();
  if (generation !== meshGeneration) return;
  if (!granted) {
    started = false;
    return;
  }
  try {
    myDeviceId = deviceId();
  } catch {
    myDeviceId = '';
  }
  myName = initial.settings.relayName || 'SOS Road user';

  try {
    seenCache = await loadJSON<SeenDevice[]>(StorageKeys.nearbySeen, []);
    seenLoaded = true;
    await persistSeenFromStore();
  } catch {
    seenLoaded = true;
  }

  if (generation !== meshGeneration) return;

  try {
    unsubscribe = subscribeWithMock(handleEvent);
  } catch {
    unsubscribe = null;
  }

  try {
    await Nearby.start({ deviceId: myDeviceId, name: myName });
  } catch (err) {
    if (generation !== meshGeneration) return;
    const message = err instanceof Error ? err.message : String(err);
    useAppStore.getState().setStatus({ lastError: message });
    stopMesh();
    return;
  }
  if (generation !== meshGeneration) return;

  useAppStore.getState().setStatus({
    nearbyRunning: true,
    nearbyAvailable: Nearby.available,
  });

  configureForegroundHandler();
  void ensureChannel().then(async () => {
    if (generation !== meshGeneration) return;
    const permission = await Notifications.getPermissionsAsync();
    if (!permission.granted && permission.canAskAgain) {
      await Notifications.requestPermissionsAsync();
    }
  }).catch(() => undefined);

  if (heartbeat) clearInterval(heartbeat);
  heartbeat = setInterval(() => {
    void beaconTick();
  }, BEACON_INTERVAL_MS);

  if (servicesTimer) clearInterval(servicesTimer);
  servicesTimer = setInterval(() => {
    void servicesTick();
  }, SERVICES_INTERVAL_MS);

  void doBeacon();
  void servicesTick();
}

export function stopMesh(): void {
  meshGeneration += 1;
  for (const endpoint of probes.keys()) clearProbe(endpoint);
  connectedEndpoints.clear();
  lastServicesShared = null;
  const state = useAppStore.getState();
  for (const peer of state.peers) state.removePeer(peer.endpointId);
  try {
    if (unsubscribe) unsubscribe();
  } catch {
    // best effort
  }
  unsubscribe = null;
  if (heartbeat) clearInterval(heartbeat);
  heartbeat = null;
  if (servicesTimer) clearInterval(servicesTimer);
  servicesTimer = null;
  try {
    void Nearby.stop().catch(() => undefined);
  } catch {
    // best effort
  }
  started = false;
  try {
    useAppStore.getState().setStatus({ nearbyRunning: false });
  } catch {
    // best effort
  }
}

async function doBeacon(): Promise<void> {
  try {
    const state = useAppStore.getState();
    if (!state.settings.relayEnabled || connectedEndpoints.size === 0) return;
    if (!state.settings.sharePosition) return;
    await Nearby.broadcast(encodeEnvelope(makeBeaconEnvelope()));
  } catch {
    // best effort
  }
}

async function beaconTick(): Promise<void> {
  await doBeacon();
}

async function servicesTick(): Promise<void> {
  try {
    const state = useAppStore.getState();
    if (!state.settings.relayEnabled || connectedEndpoints.size === 0) return;
    if (state.services.length === 0) return;
    const snapshot = compactServiceSlice();
    if (!snapshot.length) return;
    const signature = JSON.stringify(snapshot);
    if (signature === lastServicesShared) return;
    if (await Nearby.broadcast(encodeEnvelope(makeServicesEnvelope())) > 0) {
      lastServicesShared = signature;
    }
  } catch {
    // best effort
  }
}

function touchPeer(
  endpointId: string,
  fix: DeviceFix | null,
  name?: string,
  devId?: string
): void {
  const state = useAppStore.getState();
  const existing = state.peers.find((p) => p.endpointId === endpointId);
  const now = Date.now();
  if (!existing) {
    if (!fix && !devId) return;
    const peer: PeerDevice = {
      endpointId,
      name: name || 'Unknown',
      deviceId: devId || endpointId,
      firstSeen: now,
      lastSeen: now,
      lastFix: fix ?? null,
    };
    state.upsertPeer(peer);
    rememberSeen(peer.deviceId, peer.name, now);
    return;
  }
  state.upsertPeer({
    ...existing,
    name: name || existing.name,
    deviceId: devId || existing.deviceId,
    lastSeen: now,
    lastFix: devId ? fix : (fix ?? existing.lastFix ?? null),
  });
  rememberSeen(devId || existing.deviceId, name || existing.name, now);
}

function normalizeEnvelope(input: unknown): RelayEnvelope | null {
  try {
    if (typeof input === 'string') return decodeEnvelope(input);
    if (input && typeof input === 'object') return decodeEnvelope(JSON.stringify(input));
  } catch {
    return null;
  }
  return null;
}

function parsePayload(payload: unknown): unknown {
  if (typeof payload === 'string') {
    try {
      return JSON.parse(payload) as unknown;
    } catch {
      return payload;
    }
  }
  return payload;
}

function extractFix(env: RelayEnvelope, payload: unknown): DeviceFix | null {
  if (payload && typeof payload === 'object') {
    const obj = payload as {
      fix?: DeviceFix | null;
      lat?: unknown;
      lng?: unknown;
    };
    if (obj.fix && typeof obj.fix.lat === 'number' && typeof obj.fix.lng === 'number') {
      return obj.fix;
    }
    if (typeof obj.lat === 'number' && typeof obj.lng === 'number') {
      return { lat: obj.lat, lng: obj.lng, timestamp: env.sentAt };
    }
  }
  return null;
}

function isValidHazard(value: unknown): value is Hazard {
  if (!value || typeof value !== 'object') return false;
  const h = value as Partial<Hazard>;
  return (
    typeof h.id === 'string' &&
    typeof h.kind === 'string' &&
    typeof h.lat === 'number' &&
    typeof h.lng === 'number'
  );
}

function isValidService(value: unknown): value is Service {
  if (!value || typeof value !== 'object') return false;
  const s = value as Partial<Service>;
  return (
    typeof s.id === 'string' &&
    typeof s.lat === 'number' &&
    typeof s.lng === 'number' &&
    typeof s.name === 'string'
  );
}

function mergeServices(incoming: unknown, fromDeviceId: string): void {
  const list = Array.isArray(incoming) ? incoming : [];
  handleServicesMerge(list as Service[], fromDeviceId);
}

function handleServicesMerge(
  incoming: Service[],
  fromDeviceId: string
): void {
  if (incoming.length === 0) return;
  const state = useAppStore.getState();
  const fix = state.fix;
  const byId = new Map<string, Service>();
  for (const svc of state.services) {
    if (!isValidService(svc)) continue;
    byId.set(svc.id, svc);
  }
  const originalSize = byId.size;
  for (const svc of incoming) {
    if (!isValidService(svc)) continue;
    if (fromDeviceId === myDeviceId) continue;
    if (byId.has(svc.id)) continue;
    byId.set(svc.id, {
      ...svc,
      phone: null, website: null, address: null, hours: null,
      source: 'relayed',
      distanceMeters:
        (fix ? haversineMeters(fix, { lat: svc.lat, lng: svc.lng }) : undefined),
    });
  }
  if (byId.size === originalSize) return;
  const merged = Array.from(byId.values());
  merged.sort(
    (a, b) =>
      (a.distanceMeters ?? Number.POSITIVE_INFINITY) -
      (b.distanceMeters ?? Number.POSITIVE_INFINITY)
  );
  useAppStore.getState().setServices(merged.slice(0, MERGED_SERVICES_MAX));
  void persistMeshes();
}

function handleBeacon(env: RelayEnvelope, endpointId: string, payload: unknown): void {
  const obj = (payload ?? {}) as { fix?: DeviceFix | null; name?: string };
  if (env.hops === 0) touchPeer(endpointId, obj.fix ?? extractFix(env, payload), obj.name || env.fromName, env.fromDeviceId);
}

function handleSos(env: RelayEnvelope): void {
  const alert = buildSosAlert(env, env.hops > 0);
  if (alert) {
    useAppStore.getState().addAlert(alert);
    void notifyIncoming(
      t('sos_alert_title'),
      t('alert_from', { name: alert.fromName }),
      { kind: 'sos', alertId: alert.id }
    );
  }
  forwardEnvelope(env);
}

async function handleHazard(env: RelayEnvelope, payload: unknown): Promise<void> {
  if (isValidHazard(payload)) {
    forwardEnvelope(env);
    const state = useAppStore.getState();
    if (!state.hazards.some((h) => h.id === payload.id)) {
      state.addHazard(payload);
      await persistMeshes();
    }
  }
}

async function handleServices(env: RelayEnvelope, payload: unknown): Promise<void> {
  mergeServices(payload, env.fromDeviceId);
  forwardEnvelope(env);
}

async function handleServiceRequest(
  endpointId: string,
  payload: unknown
): Promise<void> {
  try {
    const req = (payload ?? {}) as {
      kinds?: unknown;
      want?: unknown;
      fix?: DeviceFix | null;
    };
    let services: Service[] = compactServiceSlice();
    if (req.want !== 'all') {
      const kinds = Array.isArray(req.kinds)
        ? req.kinds.filter((k): k is string => typeof k === 'string')
        : [];
      if (kinds.length > 0) {
        services = services.filter((s) => kinds.includes(s.kind));
      }
      if (services.length === 0) return;
      const origin = req.fix ?? useAppStore.getState().fix;
      services = services
        .map((s) => ({
          service: s,
          distance: origin
            ? haversineMeters(origin, { lat: s.lat, lng: s.lng })
            : (s.distanceMeters ?? 0),
        }))
        .sort((a, b) => a.distance - b.distance)
        .slice(0, SERVICE_REPLY_LIMIT)
        .map((entry) => entry.service);
    }
    if (services.length === 0) return;
    await sendEnvelope(
      endpointId,
      clampServiceEnvelope('service-response', services)
    );
  } catch {
    // best effort
  }
}

async function handleServiceResponse(
  env: RelayEnvelope,
  payload: unknown
): Promise<void> {
  const obj = (payload ?? {}) as { services?: unknown };
  mergeServices(
    Array.isArray(obj.services) ? obj.services : (payload ?? null),
    env.fromDeviceId
  );
}

function alertIdFor(env: RelayEnvelope, channel: string): string {
  return `${env.fromDeviceId}-${channel}-${env.sentAt}`;
}

function handleCallRequest(env: RelayEnvelope, payload: unknown): void {
  const obj = (payload ?? {}) as {
    reason?: unknown;
    fix?: DeviceFix | null;
  };
  const alert: SosAlert = {
    id: alertIdFor(env, 'call'),
    fromDeviceId: env.fromDeviceId,
    fromName: env.fromName,
    createdAt: env.sentAt,
    reason: (typeof obj.reason === 'string' ? obj.reason : 'other') as SosReason,
    fix: obj.fix ?? null,
    peersSeen: [],
    evidence: {},
    viaRelay: false,
    seen: false,
  };
  useAppStore.getState().addAlert(alert);
  useAppStore.getState().setSheet('alert');
  void notifyIncoming(
    t('sos_alert_title'),
    t('alert_from', { name: alert.fromName }),
    { kind: 'call-request', alertId: alert.id }
  );
}

const probes = new Map<string, { id: string; start: number; timer: ReturnType<typeof setTimeout> }>();

function clearProbe(endpoint: string) {
  const probe = probes.get(endpoint);
  if (probe) clearTimeout(probe.timer);
  probes.delete(endpoint);
}

function setLatency(endpoint: string, roundTripMs: number | null) {
  const state = useAppStore.getState();
  const peer = state.peers.find(p => p.endpointId === endpoint);
  if (peer) state.upsertPeer({ ...peer, roundTripMs });
}

export function measureLink(endpoint: string) {
  if (probes.has(endpoint) || !connectedEndpoints.has(endpoint)) return;
  const id = Date.now().toString(36) + Math.random().toString(36).slice(2);
  setLatency(endpoint, null);
  const timer = setTimeout(() => {
    clearProbe(endpoint);
    setLatency(endpoint, -1);
  }, 5000);
  probes.set(endpoint, { id, start: performance.now(), timer });
  void sendEnvelope(endpoint, makeEnvelope('ping', myDeviceId, localName(), { id }, 1));
}

export function updatePositionSharing() {
  if (connectedEndpoints.size && useAppStore.getState().settings.relayEnabled) {
    void Nearby.broadcast(encodeEnvelope(makeBeaconEnvelope())).catch(() => undefined);
  }
}

function handleMessage(endpointId: string, rawEnvelope: unknown): void {
  const env = normalizeEnvelope(rawEnvelope);
  if (!env) return;
  if (env.fromDeviceId === myDeviceId) return;
  if (env.kind !== 'beacon' && env.kind !== 'ping' && env.kind !== 'pong') {
    if (seenEnvelopeIds.has(envelopeKey(env))) return;
    rememberEnvelope(env);
  }
  const payload = parsePayload(env.payload);

  // A relayed payload describes the origin, not the radio endpoint that forwarded it.
  if (env.kind !== 'beacon') touchPeer(endpointId, null);

  switch (env.kind) {
    case 'ping':
    case 'pong': {
      const id = (payload as { id?: unknown })?.id;
      if (typeof id !== 'string' || id.length > 64 || env.hops !== 0) return;
      if (env.kind === 'ping') {
        void sendEnvelope(endpointId, makeEnvelope('pong', myDeviceId, localName(), { id }, 1));
      } else {
        const probe = probes.get(endpointId);
        if (probe?.id === id) {
          clearProbe(endpointId);
          setLatency(endpointId, Math.round(performance.now() - probe.start));
        }
      }
      break;
    }
    case 'beacon':
      handleBeacon(env, endpointId, payload);
      break;
    case 'sos':
      handleSos(env);
      break;
    case 'hazard':
      void handleHazard(env, payload);
      break;
    case 'services':
      void handleServices(env, payload);
      break;
    case 'service-request':
      void handleServiceRequest(endpointId, payload);
      break;
    case 'service-response':
      void handleServiceResponse(env, payload);
      break;
    case 'call-request':
      handleCallRequest(env, payload);
      break;
    case 'call-response':
      useAppStore.getState().showToast(t('dialer_opened', { name: env.fromName }));
      break;
    default:
      break;
  }
}

export function handleEvent(event: NearbyEvent): void {
  try {
    switch (event.type) {
      case 'connected': {
        connectedEndpoints.add(event.endpointId);
        const now = Date.now();
        useAppStore.getState().upsertPeer({
          endpointId: event.endpointId,
          name: event.name,
          deviceId: event.deviceId,
          firstSeen: now,
          lastSeen: now,
          lastFix: null,
        });
        rememberSeen(event.deviceId, event.name, now);
        void sendEnvelope(event.endpointId, makeBeaconEnvelope());
        measureLink(event.endpointId);
        const places = compactServiceSlice();
        if (places.length) void sendEnvelope(event.endpointId, clampServiceEnvelope('services', places));
        break;
      }
      case 'peerFound':
        rememberSeen(event.peer.deviceId, event.peer.name, event.peer.lastSeen);
        break;
      case 'disconnected':
        clearProbe(event.endpointId);
        connectedEndpoints.delete(event.endpointId);
        useAppStore.getState().removePeer(event.endpointId);
        break;
      case 'peerLost':
        if (!connectedEndpoints.has(event.endpointId)) useAppStore.getState().removePeer(event.endpointId);
        break;
      case 'peerFix':
        touchPeer(event.endpointId, event.fix);
        break;
      case 'message':
        handleMessage(event.endpointId, event.envelope as unknown);
        break;
      case 'bytes':
        useAppStore.getState().setStatus({
          bytesSent: event.sent,
          bytesReceived: event.received,
        });
        break;
      case 'error':
        useAppStore.getState().setStatus({ lastError: event.message });
        break;
      default:
        break;
    }
  } catch {
    // never throw from the event handler
  }
}

export async function broadcastHazard(hazard: Hazard): Promise<void> {
  try {
    await Nearby.broadcast(
      encodeEnvelope(makeEnvelope('hazard', myDeviceId, localName(), hazard))
    );
  } catch {
    // best effort
  }
}

export async function submitHazard(
  kind: SosReason,
  note: string,
  point?: { lat: number; lng: number } | null
): Promise<Hazard | null> {
  const state = useAppStore.getState();
  const fix = point ?? state.fix;
  if (!fix) {
    state.showToast('Hazard needs a location fix');
    return null;
  }
  const trimmed = note.trim();
  const hazard: Hazard = {
    id: `${myDeviceId || 'local'}-${Date.now()}-${Math.random()
      .toString(36)
      .slice(2, 8)}`,
    kind,
    lat: fix.lat,
    lng: fix.lng,
    createdAt: Date.now(),
    note: trimmed.length > 0 ? trimmed : null,
    fromDeviceId: myDeviceId || 'local',
  };
  useAppStore.getState().addHazard(hazard);
  await persistMeshes();
  await broadcastHazard(hazard);
  return hazard;
}

async function buildLocalSosPayload(reason: SosReason): Promise<SosPayload> {
  const state = useAppStore.getState();
  const battery = await getBattery();
  return {
    fix: state.fix,
    reason,
    peersSeen: [],
    batteryPct: battery.pct,
    charging: battery.charging,
    hasPhoto: false,
    hasAudio: false,
    note: null,
    evidenceId: null,
  };
}

export async function requestCall(peer: PeerDevice): Promise<void> {
  try {
    const state = useAppStore.getState();
    const env = makeEnvelope('call-request', myDeviceId, localName(), {
      reason: state.reason,
      fix: state.fix,
      phone: null,
    });
    if (await Nearby.send(peer.endpointId, encodeEnvelope(env))) {
      state.showToast(t('call_requested', { name: peer.name }));
      return;
    }
  } catch {
    // Fall through to the send failure.
  }
  useAppStore.getState().showToast('Could not send the call request');
}

export async function askForHelp(peer: PeerDevice): Promise<void> {
  try {
    const payload = await buildLocalSosPayload(useAppStore.getState().reason);
    const env = makeEnvelope('sos', myDeviceId, localName(), payload);
    if (await Nearby.send(peer.endpointId, encodeEnvelope(env))) {
      useAppStore.getState().showToast(t('help_requested', { name: peer.name }));
      return;
    }
  } catch {
    // Fall through to the send failure.
  }
  useAppStore.getState().showToast('Could not send the help request');
}

export async function respondCallRequest(deviceId: string): Promise<boolean> {
  const peers = await Nearby.getPeers();
  const peer = peers.find((p) => p.deviceId === deviceId);
  const env = makeEnvelope(
    'call-response',
    myDeviceId,
    localName(),
    { accepted: true, byName: localName() },
    DEFAULT_TTL
  );
  return peer ? await Nearby.send(peer.endpointId, encodeEnvelope(env)) : false;
}
