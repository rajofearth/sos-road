import { t } from '../i18n';
import { fetchRoute } from '../lib/routing';
import { useAppStore } from '../store/useAppStore';
import type { Service } from '../types';

export async function planRouteTo(service: Service): Promise<void> {
  const fix = useAppStore.getState().fix;
  if (!fix) {
    useAppStore.getState().showToast(t('location_off'));
    return;
  }
  useAppStore.getState().showToast(t('refreshing_live'));
  const result = await fetchRoute(
    { lat: fix.lat, lng: fix.lng },
    { lat: service.lat, lng: service.lng }
  );
  if (!result || result.points.length === 0) {
    useAppStore.getState().showToast(t('route_unavailable'));
    return;
  }
  useAppStore.getState().setRoute({
    serviceId: service.id,
    points: result.points,
    distanceM: result.distanceM,
    durationS: result.seconds,
  });
  useAppStore.getState().showToast(null);
}

export function clearRoutePlan(): void {
  useAppStore.getState().setRoute(null);
}
