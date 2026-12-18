import {
  Component,
  memo,
  useCallback,
  useEffect,
  useMemo,
  useState,
  useRef,
} from 'react';
import type { ComponentProps, ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type {
  NativeSyntheticEvent,
  StyleProp,
  ViewStyle,
} from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import {
  Camera,
  GeoJSONSource,
  Layer,
  Map,
  Marker,
} from '@maplibre/maplibre-react-native';
import type {
  CameraRef,
  LngLatBounds,
  PressEvent,
} from '@maplibre/maplibre-react-native';
import type { DeviceFix, Hazard, PeerDevice, Service } from '../types';
import { colors, font, radius, spacing } from '../theme';
import { CITY_CENTER } from '../services/directory';
import { kindColor, KIND_ICON } from './ui/labels';

const STYLE_URLS = [
  'https://tiles.openfreemap.org/styles/liberty',
  'https://tiles.openfreemap.org/styles/positron',
];
const OFFLINE_STYLE: ComponentProps<typeof Map>['mapStyle'] = {
  version: 8,
  sources: {},
  layers: [{ id: 'offline-background', type: 'background', paint: { 'background-color': '#E7EBE8' } }],
};
const DEFAULT_CENTER: [number, number] = [CITY_CENTER.lng, CITY_CENTER.lat];
const DEFAULT_ZOOM = 12;
const ROUTE_COLOR = '#3559E0';

const RECENTER_MS = 600;
const ROUTE_FIT_MS = 700;
const ROUTE_PADDING = { top: 72, right: 48, bottom: 72, left: 48 };
const MAX_MARKERS = 32;

export interface MapCanvasProps {
  fix: DeviceFix | null;
  services: Service[];
  localMap?: boolean;
  sheetHeight?: number;
  hazards: Hazard[];
  peers: PeerDevice[];
  selectedServiceId?: string | null;
  routePoints?: { lat: number; lng: number }[] | null;
  showUser?: boolean; // default true
  style?: StyleProp<ViewStyle>;
  onSelectService?: (s: Service) => void;
  onSelectHazard?: (h: Hazard) => void;
  onMapPress?: () => void;
  onLongPress?: (lat: number, lng: number) => void;
}

class MapErrorBoundary extends Component<
  { children: ReactNode; fallback: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  componentDidCatch(): void {
    // Native MapLibre view is unavailable (e.g. Expo Go). Fall back gracefully.
  }

  render(): ReactNode {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

function MapFallback({ style }: { style?: StyleProp<ViewStyle> }): ReactNode {
  return (
    <View style={[styles.fallback, style]}>
      <Text style={styles.fallbackTitle}>Map preview unavailable</Text>
      <Text style={styles.fallbackBody}>
        MapLibre needs a development build to render the map.
      </Text>
    </View>
  );
}

function MapContent({
  fix,
  services,
  localMap,
  sheetHeight = 0,
  hazards,
  peers,
  selectedServiceId,
  routePoints,
  onSelectService,
  onSelectHazard,
  onMapPress,
  onLongPress,
  style,
  showUser = true,
}: MapCanvasProps): ReactNode {
  const cameraRef = useRef<CameraRef | null>(null);
  const firstFixCentered = useRef(Boolean(fix));
  const userMovedMap = useRef(false);
  const lastRouteKey = useRef<string | null>(null);
  const [styleFails, setStyleFails] = useState(0);
  const [styleReady, setStyleReady] = useState(false);
  const handleStyleFail = useCallback(() => {
    setStyleReady(false);
    setStyleFails((n) => Math.min(n + 1, STYLE_URLS.length));
  }, []);
  const isOffline = localMap || styleFails === STYLE_URLS.length;
  const [viewport, setViewport] = useState<{ bounds: LngLatBounds; zoom: number } | null>(null);
  const roads = useMemo(() => {
    if (!isOffline) return null;
    // Load the city extract only when the street layer is needed.
    const data = require('../assets/csn-roads.json');
    return {
      major: { type: 'MultiLineString', coordinates: data.major } as GeoJSON.MultiLineString,
      minor: { type: 'MultiLineString', coordinates: data.minor } as GeoJSON.MultiLineString,
      water: { type: 'MultiPolygon', coordinates: data.water } as GeoJSON.MultiPolygon,
    };
  }, [isOffline]);
  const styleUrl = isOffline ? OFFLINE_STYLE : STYLE_URLS[styleFails];

  const initialCenter: [number, number] = fix
    ? [fix.lng, fix.lat]
    : DEFAULT_CENTER;

  useEffect(() => {
    if (!styleReady || !fix || firstFixCentered.current || userMovedMap.current) return;
    firstFixCentered.current = true;
    if (selectedServiceId || routePoints?.length) return;
    cameraRef.current?.easeTo({
      center: [fix.lng, fix.lat],
      zoom: 13,
      duration: RECENTER_MS,
    });
  }, [fix, routePoints?.length, selectedServiceId, styleReady]);

  const selectedService = services.find((service) => service.id === selectedServiceId);
  const selectedLat = selectedService?.lat;
  const selectedLng = selectedService?.lng;
  useEffect(() => {
    if (!styleReady || routePoints?.length) return;
    if (selectedLat != null && selectedLng != null) {
      cameraRef.current?.easeTo({
        center: [selectedLng, selectedLat],
        zoom: 14,
        padding: { top: 88, bottom: sheetHeight, left: 0, right: 0 },
        duration: 600,
      });
    }
  }, [selectedLat, selectedLng, routePoints?.length, styleReady, sheetHeight]);

  const routeKey = useMemo(() => {
    if (!routePoints || routePoints.length < 2) return null;
    const first = routePoints[0];
    const last = routePoints[routePoints.length - 1];
    return `${routePoints.length}:${first.lat},${first.lng}:${last.lat},${last.lng}`;
  }, [routePoints]);

  const routeFeature = useMemo<GeoJSON.Feature<GeoJSON.LineString> | null>(
    () => {
      if (!routePoints || routePoints.length < 2) return null;
      return {
        type: 'Feature',
        properties: {},
        geometry: {
          type: 'LineString',
          coordinates: routePoints.map((p) => [p.lng, p.lat]),
        },
      };
    },
    [routePoints]
  );

  const routeBounds = useMemo<LngLatBounds | null>(() => {
    if (!routePoints || routePoints.length === 0) return null;
    let west = routePoints[0].lng;
    let east = routePoints[0].lng;
    let south = routePoints[0].lat;
    let north = routePoints[0].lat;
    for (const p of routePoints) {
      if (p.lng < west) west = p.lng;
      if (p.lng > east) east = p.lng;
      if (p.lat < south) south = p.lat;
      if (p.lat > north) north = p.lat;
    }
    const pad = 0.002;
    return [west - pad, south - pad, east + pad, north + pad];
  }, [routePoints]);

  useEffect(() => {
    if (!styleReady || lastRouteKey.current === routeKey) return;
    lastRouteKey.current = routeKey;
    if (!routeKey || !routeBounds) return;
    cameraRef.current?.fitBounds(routeBounds, {
      padding: { ...ROUTE_PADDING, bottom: sheetHeight + 20 },
      duration: ROUTE_FIT_MS,
    });
  }, [routeKey, routeBounds, styleReady, sheetHeight]);

  const handleMapPress = useCallback(() => {
    onMapPress?.();
  }, [onMapPress]);

  const handleLongPress = useCallback(
    (event: NativeSyntheticEvent<PressEvent>) => {
      const [lng, lat] = event.nativeEvent.lngLat;
      onLongPress?.(lat, lng);
    },
    [onLongPress]
  );

  const visiblePlaces = useMemo(() => {
    const selected = services.find(place => place.id === selectedServiceId);
    const result: Service[] = selected ? [selected] : [];
    const spacing = 38 * 360 / (512 * 2 ** (viewport?.zoom ?? DEFAULT_ZOOM));
    for (const place of services) {
      if (result.length >= MAX_MARKERS) break;
      if (viewport) {
        const [west, south, east, north] = viewport.bounds;
        if (place.lng < west || place.lng > east || place.lat < south || place.lat > north) continue;
      }
      if (!result.some(p => Math.hypot(p.lng - place.lng, p.lat - place.lat) < spacing)) result.push(place);
    }
    return result;
  }, [services, selectedServiceId, viewport]);

  const serviceMarkers = useMemo(
    () =>
      visiblePlaces.map((s) => {
        const selected = s.id === selectedServiceId;
        const pinColor = kindColor(s.kind);
        return (
          <Marker
            key={s.id}
            id={s.id}
            lngLat={[s.lng, s.lat]}
            anchor="bottom"
            onPress={() => onSelectService?.(s)}
          >
            <View style={styles.pinWrap} pointerEvents="none">
              <View
                style={[
                  styles.pinHead,
                  { backgroundColor: pinColor },
                  selected ? styles.pinHeadSelected : null,
                ]}
              >
                <MaterialIcons
                  name={KIND_ICON[s.kind] ?? 'place'}
                  size={selected ? 16 : 13}
                  color="#FFFFFF"
                />
              </View>
              <View style={[styles.pinTail, { borderTopColor: pinColor }]} />
            </View>
          </Marker>
        );
      }),
    [visiblePlaces, selectedServiceId, onSelectService]
  );

  const hazardMarkers = useMemo(
    () =>
      hazards.map((h) => (
        <Marker
          key={h.id}
          id={h.id}
          lngLat={[h.lng, h.lat]}
          anchor="center"
          onPress={() => onSelectHazard?.(h)}
        >
          <MaterialIcons name="warning" size={24} color={colors.warn} />
        </Marker>
      )),
    [hazards, onSelectHazard]
  );

  const peerMarkers = useMemo(
    () =>
      peers
        .filter((p) => p.lastFix)
        .map((p) => {
          const f = p.lastFix as DeviceFix;
          return (
            <Marker
              key={p.endpointId}
              id={p.endpointId}
              lngLat={[f.lng, f.lat]}
              anchor="center"
            >
              <View style={styles.peerDot} />
            </Marker>
          );
        }),
    [peers]
  );

  const routeStart = routeFeature ? routePoints?.[0] ?? null : null;
  const routeEnd =
    routeFeature && routePoints ? routePoints[routePoints.length - 1] : null;

  return (
    <View style={[styles.root, style]}>
      <Map
        style={styles.map}
        mapStyle={styleUrl}
        key={`map-style-${styleFails}-${isOffline}`}
        onDidFailLoadingMap={isOffline ? undefined : handleStyleFail}
        onDidFinishLoadingStyle={() => {
          lastRouteKey.current = null;
          setStyleReady(true);
        }}
        onRegionDidChange={({ nativeEvent }) => setViewport({ bounds: nativeEvent.bounds, zoom: nativeEvent.zoom })}
        onRegionWillChange={(event) => {
          if (event.nativeEvent.userInteraction) userMovedMap.current = true;
        }}
        attribution={false}
        logo={false}
        compass
        onPress={handleMapPress}
        onLongPress={handleLongPress}
      >
        <Camera
          ref={cameraRef}
          initialViewState={{ center: initialCenter, zoom: DEFAULT_ZOOM }}
        />
        {roads && <>
          <GeoJSONSource id="water" data={roads.water}>
            <Layer id="lakes" type="fill" style={{ fillColor: '#AFD5E3' }} />
          </GeoJSONSource>
          <GeoJSONSource id="minor" data={roads.minor}>
            <Layer id="streets" type="line" style={{ lineColor: '#FFFFFF', lineWidth: 1.7 }} />
          </GeoJSONSource>
          <GeoJSONSource id="major" data={roads.major}>
            <Layer id="arteries" type="line" style={{ lineColor: '#D1AE75', lineWidth: 3 }} />
          </GeoJSONSource>
        </>}
        {routeFeature ? (
          <GeoJSONSource id="route-line" data={routeFeature}>
            <Layer
              id="route-line-layer"
              type="line"
              style={{
                lineColor: ROUTE_COLOR,
                lineWidth: 5,
                lineCap: 'round',
                lineJoin: 'round',
              }}
            />
          </GeoJSONSource>
        ) : null}
        {routeStart ? (
          <Marker
            id="route-start"
            lngLat={[routeStart.lng, routeStart.lat]}
            anchor="center"
          >
            <View style={styles.userOuter}>
              <View style={styles.userInner} />
            </View>
          </Marker>
        ) : null}
        {routeEnd ? (
          <Marker
            id="route-end"
            lngLat={[routeEnd.lng, routeEnd.lat]}
            anchor="center"
          >
            <View style={styles.destDot} />
          </Marker>
        ) : null}
        {showUser && fix ? (
          <Marker id="user-fix" lngLat={[fix.lng, fix.lat]} anchor="center">
            <View style={styles.userOuter}>
              <View style={styles.userInner} />
            </View>
          </Marker>
        ) : null}
        {peerMarkers}
        {hazardMarkers}
        {serviceMarkers}
      </Map>
      <View pointerEvents="none" style={styles.attribution}>
        <Text style={styles.attributionText}>© OpenStreetMap</Text>
      </View>
    </View>
  );
}

function MapCanvas(props: MapCanvasProps): ReactNode {
  return (
    <MapErrorBoundary fallback={<MapFallback style={props.style} />}>
      <MapContent {...props} />
    </MapErrorBoundary>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  map: {
    flex: 1,
  },
  pinSelected: {
    zIndex: 10,
    elevation: 4,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.3,
    shadowRadius: 3,
  },
  pinWrap: {
    alignItems: 'center',
  },
  pinHead: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: '#FFFFFF',
  },
  pinHeadSelected: {
    width: 30,
    height: 30,
    borderRadius: 15,
    elevation: 5,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.35,
    shadowRadius: 3,
  },
  pinTail: {
    width: 0,
    height: 0,
    borderLeftWidth: 6,
    borderRightWidth: 6,
    borderTopWidth: 8,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
    marginTop: -2,
  },
  userOuter: {
    width: 24,
    height: 24,
    borderRadius: radius.pill,
    backgroundColor: colors.white,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: colors.white,
  },
  userInner: {
    width: 14,
    height: 14,
    borderRadius: radius.pill,
    backgroundColor: '#1867CE',
  },
  destDot: {
    width: 18,
    height: 18,
    borderRadius: radius.pill,
    backgroundColor: '#1867CE',
    borderWidth: 3,
    borderColor: colors.white,
  },
  peerDot: {
    width: 12,
    height: 12,
    borderRadius: radius.pill,
    backgroundColor: '#1867CE',
    borderWidth: 2,
    borderColor: colors.white,
  },
  attribution: {
    position: 'absolute',
    right: spacing.xs,
    bottom: spacing.xs,
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
    borderRadius: radius.sm,
    backgroundColor: colors.overlay,
  },
  attributionText: {
    color: colors.muted,
    fontSize: font.tiny,
  },
  fallback: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.xl,
    backgroundColor: colors.surface,
  },
  fallbackTitle: {
    color: colors.text,
    fontSize: font.h3,
    marginBottom: spacing.sm,
  },
  fallbackBody: {
    color: colors.muted,
    fontSize: font.small,
    textAlign: 'center',
  },
});

export default memo(MapCanvas);


