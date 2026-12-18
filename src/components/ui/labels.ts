import { MaterialIcons } from '@expo/vector-icons';

import { t } from '../../i18n';
import { colors, SERVICE_COLORS } from '../../theme';
import type { ServiceKind } from '../../types';

export const KIND_ORDER: ServiceKind[] = [
  'police',
  'hospital',
  'ambulance',
  'fire',
  'garage',
  'fuel',
  'puncture',
  'tow',
  'railway',
  'bus',
];

export const KIND_ICON: Record<ServiceKind, keyof typeof MaterialIcons.glyphMap> = {
  police: 'local-police',
  hospital: 'local-hospital',
  ambulance: 'emergency',
  fire: 'local-fire-department',
  garage: 'build',
  fuel: 'local-gas-station',
  puncture: 'car-repair',
  tow: 'support',
  railway: 'train',
  bus: 'directions-bus',
  other: 'place',
};

const KIND_LABEL_KEY: Record<ServiceKind, string> = {
  police: 'police_label',
  hospital: 'hospital_label',
  ambulance: 'ambulance_label',
  fire: 'fire_label',
  garage: 'garage_label',
  fuel: 'fuel_label',
  puncture: 'puncture_label',
  tow: 'towing_label',
  railway: 'railway_label',
  bus: 'bus_label',
  other: 'place_label',
};

export function kindLabel(k: ServiceKind): string {
  const key = KIND_LABEL_KEY[k];
  return key ? t(key) : t('place_label');
}

export function kindColor(k: ServiceKind): string {
  return SERVICE_COLORS[k] ?? colors.primary;
}
