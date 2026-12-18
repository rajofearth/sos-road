import { MaterialIcons } from '@expo/vector-icons';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import type { ListRenderItem } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import AlertOverlay from '../components/AlertOverlay';
import DevicesSheet from '../components/DevicesSheet';
import HazardSheet from '../components/HazardSheet';
import MapCanvas from '../components/MapCanvas';
import SettingsSheet from '../components/SettingsSheet';
import SafetyHome from '../components/SafetyHome';
import BottomSheet from '../components/ui/BottomSheet';
import CategoryChips from '../components/ui/CategoryChips';
import ServiceCard from '../components/ui/ServiceCard';
import ServiceDetailPanel from '../components/ui/ServiceDetailPanel';
import SosFab from '../components/ui/SosFab';
import { setLang, t } from '../i18n';
import {
  persistSettings,
  refreshServices,
  startLocation,
} from '../lib/bootstrap';
import {
  importDeviceContacts,
  newId,
  normalizePhone,
  persistContacts,
} from '../services/contacts';
import {
  askForHelp,
  updatePositionSharing,
  requestCall,
  respondCallRequest,
  startMesh,
  stopMesh,
  submitHazard,
} from '../services/mesh';
import { useAppStore, type Settings } from '../store/useAppStore';
import { colors, font, radius, spacing } from '../theme';
import type {
  EmergencyContact,
  Lang,
  Service,
  ServiceKind,
  SosReason,
} from '../types';

type TabKey = 'home' | 'map' | 'people' | 'settings';
type SheetSnap = 'peek' | 'half' | 'tall';

const TAB_BAR_HEIGHT = 66;
const PEEK_RATIO = 0.16;
const HALF_RATIO = 0.52;
const TALL_RATIO = 0.86;
const LOCATE_SIZE = 46;
const FAB_INTERNAL_LIFT = 96;

function ContactRow({
  contact,
  onToggle,
  onDelete,
}: {
  contact: EmergencyContact;
  onToggle: (c: EmergencyContact) => void;
  onDelete: (c: EmergencyContact) => void;
}) {
  return (
    <View style={styles.contactRow}>
      <View style={styles.avatar}>
        <MaterialIcons name="person" size={22} color={colors.primary} />
      </View>
      <View style={styles.contactMiddle}>
        <Text style={styles.contactName} numberOfLines={1}>
          {contact.name}
        </Text>
        <Text style={styles.contactPhone} numberOfLines={1}>
          {contact.phone}
        </Text>
      </View>
      <Switch
        value={contact.isSos}
        onValueChange={() => onToggle(contact)}
        trackColor={{ false: colors.borderLight, true: colors.primary }}
        thumbColor={colors.white}
      />
      <Pressable
        accessibilityRole="button"
        onPress={() => onDelete(contact)}
        hitSlop={8}
        style={styles.deleteBtn}
      >
        <MaterialIcons name="delete-outline" size={20} color={colors.danger} />
      </Pressable>
    </View>
  );
}

export default function RootScreen() {
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const settings = useAppStore((s) => s.settings);
  const fix = useAppStore((s) => s.fix);
  const services = useAppStore((s) => s.services);
  const hazards = useAppStore((s) => s.hazards);
  const peers = useAppStore((s) => s.peers);
  const contacts = useAppStore((s) => s.contacts);
  const alerts = useAppStore((s) => s.alerts);
  const status = useAppStore((s) => s.status);
  const route = useAppStore((s) => s.route);
  const toast = useAppStore((s) => s.toast);

  const [tab, setTab] = useState<TabKey>('home');
  const [search, setSearch] = useState('');
  const [kinds, setKinds] = useState<ServiceKind[]>([]);
  const [localMap, setLocalMap] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [detail, setDetail] = useState<Service | null>(null);
  const [snapRequest, setSnapRequest] = useState<SheetSnap | null>(null);
  const [sheetSnap, setSheetSnap] = useState<SheetSnap>('peek');
  const [locateKey, setLocateKey] = useState(0);

  const [peopleDevicesOpen, setPeopleDevicesOpen] = useState(false);
  const [peopleSettingsOpen, setPeopleSettingsOpen] = useState(false);
  const [hazardsOpen, setHazardsOpen] = useState(false);
  const [hazardBusy, setHazardBusy] = useState(false);
  const [pendingPoint, setPendingPoint] = useState<{
    lat: number;
    lng: number;
  } | null>(null);
  const [newName, setNewName] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newIsSos, setNewIsSos] = useState(true);
  const [importBusy, setImportBusy] = useState(false);

  const navInset = insets.bottom + TAB_BAR_HEIGHT;
  const usableHeight = windowHeight - insets.top - navInset;

  const snappedSheet =
    sheetSnap === 'tall'
      ? TALL_RATIO * usableHeight
      : sheetSnap === 'half'
        ? HALF_RATIO * usableHeight
        : PEEK_RATIO * usableHeight;

  const activeAlert = alerts.length > 0 ? alerts[0] : null;

  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => {
      useAppStore.getState().showToast(null);
    }, 3500);
    return () => clearTimeout(id);
  }, [toast]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (q.length === 0 && kinds.length === 0) return services;
    return services.filter((s) => {
      const kindOk = kinds.length === 0 || kinds.includes(s.kind);
      const textOk =
        q.length === 0 ||
        s.name.toLowerCase().includes(q) ||
        (s.address ?? '').toLowerCase().includes(q);
      return kindOk && textOk;
    });
  }, [services, search, kinds]);

  const openDetail = useCallback((s: Service) => {
    useAppStore.getState().setRoute(null);
    setFiltersOpen(false);
    setDetail(s);
    setSnapRequest('half');
  }, []);

  const closeDetail = useCallback(() => {
    useAppStore.getState().setRoute(null);
    setDetail(null);
  }, []);

  const onSnapHandled = useCallback(() => {
    setSnapRequest(null);
  }, []);

  const renderServiceItem = useCallback<ListRenderItem<Service>>(
    ({ item }) => <ServiceCard service={item} onPress={openDetail} />,
    [openDetail]
  );

  const changeLang = (l: Lang) => {
    setLang(l);
    useAppStore.getState().setLang(l);
    persistSettings({ ...useAppStore.getState().settings, lang: l });
  };

  const changeSettings = (patch: Partial<Settings>) => {
    if (patch.lang) changeLang(patch.lang);
    const store = useAppStore.getState();
    store.setSettings(patch);
    persistSettings({ ...store.settings, ...patch });
    if (patch.sharePosition !== undefined) updatePositionSharing();
    if (patch.relayEnabled !== undefined) {
      if (patch.relayEnabled) void startMesh();
      else stopMesh();
    }
  };

  const onHazardSubmit = async (kind: SosReason, note: string) => {
    setHazardBusy(true);
    try {
      const hazard = await submitHazard(kind, note, pendingPoint);
      if (!hazard) {
        useAppStore.getState().showToast(t('location_off'));
        return;
      }
      useAppStore.getState().showToast(t('hazard_submitted'));
      setHazardsOpen(false);
      setPendingPoint(null);
    } finally {
      setHazardBusy(false);
    }
  };

  const toggleKind = (k: ServiceKind) => {
    setDetail(null);
    setSnapRequest('half');
    setFiltersOpen(false);
    setKinds((prev) =>
      prev.includes(k) ? prev.filter((x) => x !== k) : [...prev, k]
    );
  };

  const closeHazardSheet = () => {
    setHazardsOpen(false);
    setPendingPoint(null);
  };

  const onLocatePress = () => {
    void startLocation();
    setDetail(null);
    useAppStore.getState().setRoute(null);
    setSnapRequest('peek');
    if (useAppStore.getState().fix) {
      setLocateKey((k) => k + 1);
    } else {
      useAppStore.getState().showToast(t('locating'));
    }
  };

  const onImportContacts = async () => {
    if (importBusy) return;
    setImportBusy(true);
    try {
      const result = await importDeviceContacts();
      useAppStore.getState().setContacts(result.contacts);
      useAppStore
        .getState()
        .showToast(t('contacts_imported', { count: result.imported }));
    } finally {
      setImportBusy(false);
    }
  };

  const onAddContact = () => {
    const name = newName.trim();
    const phone = normalizePhone(newPhone);
    if (!name || !phone || contacts.some(c => c.phone === phone)) {
      useAppStore.getState().showToast(t('check_contact'));
      return;
    }
    useAppStore
      .getState()
      .addContact({ id: newId(), name, phone, isSos: newIsSos });
    void persistContacts(useAppStore.getState().contacts);
    setNewName('');
    setNewPhone('');
    setNewIsSos(true);
  };

  const onToggleSosContact = useCallback((contact: EmergencyContact) => {
    useAppStore
      .getState()
      .updateContact({ ...contact, isSos: !contact.isSos });
    void persistContacts(useAppStore.getState().contacts);
  }, []);

  const onDeleteContact = useCallback((contact: EmergencyContact) => {
    useAppStore.getState().removeContact(contact.id);
    void persistContacts(useAppStore.getState().contacts);
  }, []);

  const sosContacts = useMemo(
    () => contacts.filter((c) => c.isSos),
    [contacts]
  );
  const otherContacts = useMemo(
    () => contacts.filter((c) => !c.isSos),
    [contacts]
  );

  const tabs: { key: TabKey; icon: 'home' | 'map' | 'groups' | 'settings'; label: string }[] =
    [
      { key: 'home', icon: 'home', label: t('home') },
      { key: 'map', icon: 'map', label: t('nearby') },
      { key: 'people', icon: 'groups', label: t('contacts') },
      { key: 'settings', icon: 'settings', label: t('settings_title') },
    ];

  const sheetContent = detail ? (
    <ServiceDetailPanel service={detail} onClose={closeDetail} />
  ) : (
    <View style={styles.listArea}>
      <View style={styles.headerRow}>
        <Text style={styles.headerText} numberOfLines={1}>
          {t('results_nearby_template', { count: filtered.length })}
        </Text>
        <Pressable accessibilityRole="button" hitSlop={10} onPress={() => setSnapRequest(sheetSnap === 'tall' ? 'peek' : 'tall')}>
          <Text style={styles.enableText}>{sheetSnap === 'tall' ? t('nearby') : t('expand')}</Text>
        </Pressable>
      </View>
      <Text style={{ paddingHorizontal: 16, marginBottom: 8, fontSize: 11, color: colors.muted }}>
        {localMap ? 'Offline roads' : 'OpenFreeMap'} · © OpenStreetMap contributors
      </Text>
      {filtered.length === 0 ? (
        <View style={styles.emptyWrap}>
          {!status.servicesLoading && <Text style={styles.emptyText}>{t('no_search_match_title')}</Text>}
          {status.servicesLoading ? (
            <>
              <ActivityIndicator color={colors.primary} />
              <Text style={styles.emptyText}>{t('searching_live')}</Text>
            </>
          ) : null}
          {status.location === 'denied' ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => void startLocation()}
              hitSlop={8}
            >
              <Text style={styles.enableText}>{t('enable_location')}</Text>
            </Pressable>
          ) : null}
        </View>
      ) : (
        <FlatList
          data={filtered}
          renderItem={renderServiceItem}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.listContent}
        />
      )}
    </View>
  );

  const settingsSheetProps = {
    settings,
    status: {
      nearbyAvailable: status.nearbyAvailable,
      nearbyRunning: status.nearbyRunning,
      background: status.background,
    },
    onChange: changeSettings,
  };

  return (
    <View style={styles.root}>
      {tab === 'home' && <SafetyHome
        onContacts={() => setTab('people')}
        onDevices={() => setPeopleDevicesOpen(true)}
        onMap={() => setTab('map')}
      />}
      {tab === 'map' ? (
        <View style={styles.tabArea}>
          <MapCanvas
            key={`map-${locateKey}`}
            style={StyleSheet.absoluteFill}
            fix={fix}
            services={filtered}
            localMap={localMap}
            sheetHeight={snappedSheet}
            hazards={hazards}
            peers={peers}
            selectedServiceId={detail?.id ?? null}
            routePoints={route && route.serviceId === detail?.id ? route.points : null}
            onSelectService={openDetail}
            onLongPress={(lat, lng) => {
              setPendingPoint({ lat, lng });
              setHazardsOpen(true);
            }}
          />

          <View style={[styles.topBar, { top: insets.top }]} pointerEvents="box-none">
            <View style={styles.pill}>
              <TextInput
                style={styles.searchInput}
                value={search}
                onChangeText={(value) => { setSearch(value); setDetail(null); setSnapRequest('half'); }}
                placeholder={t('search_real_services')}
                placeholderTextColor={colors.muted}
              />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Filter services"
                onPress={() => setFiltersOpen((v) => !v)}
                hitSlop={6}
                style={[styles.iconBtn, filtersOpen ? styles.iconBtnOn : null]}
              >
                <MaterialIcons name="tune" size={20} color={colors.primary} />
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('refresh')}
                onPress={() => void refreshServices(true)}
                hitSlop={6}
                style={styles.iconBtn}
              >
                <MaterialIcons name="refresh" size={20} color={colors.primary} />
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={localMap ? 'Use online map' : 'Use offline city map'}
                onPress={() => {
                  setLocalMap(value => !value);
                  setFiltersOpen(false);
                }}
                hitSlop={6}
                style={[styles.iconBtn, localMap && styles.iconBtnOn]}
              >
                <MaterialIcons name={localMap ? 'cloud-off' : 'layers'} size={20} color={colors.primary} />
              </Pressable>
            </View>
            {filtersOpen ? (
              <View style={styles.chipCard}>
                <CategoryChips
                  active={kinds}
                  onToggle={toggleKind}
                  onClear={() => setKinds([])}
                />
              </View>
            ) : null}
          </View>

          <BottomSheet
            bottomInset={navInset}
            snapRequest={snapRequest}
            onSnap={(s) => setSheetSnap(s)}
            onSnapHandled={onSnapHandled}
          >
            {sheetContent}
          </BottomSheet>

          <Pressable
            accessibilityRole="button"
            onPress={onLocatePress}
            style={[styles.locateBtn, { bottom: snappedSheet + 20 }]}
            hitSlop={6}
          >
            <MaterialIcons name="my-location" size={22} color={colors.primary} />
          </Pressable>

          <View
            pointerEvents="box-none"
            style={[
              styles.fabAnchor,
              { bottom: Math.max(0, snappedSheet + 12 - FAB_INTERNAL_LIFT) },
            ]}
          >
            <SosFab onPress={() => setTab('home')} />
          </View>



          {hazardsOpen && <HazardSheet
            visible={hazardsOpen}
            onClose={closeHazardSheet}
            onSubmit={onHazardSubmit}
            busy={hazardBusy}
          />}
        </View>
      ) : null}

      {tab === 'people' ? (
        <SafeAreaView edges={['top']} style={styles.tabArea}>
          <View style={styles.peopleHeader}>
            <Text style={styles.peopleTitle}>{t('contacts_title')}</Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => setPeopleDevicesOpen(true)}
              hitSlop={6}
              style={styles.peopleIconBtn}
            >
              <MaterialIcons
                name="devices-other"
                size={22}
                color={colors.primary}
              />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() => setPeopleSettingsOpen(true)}
              hitSlop={6}
              style={styles.peopleIconBtn}
            >
              <MaterialIcons name="settings" size={22} color={colors.primary} />
            </Pressable>
          </View>

          <ScrollView contentContainerStyle={styles.peopleScroll}>
            {contacts.length === 0 ? (
              <Text style={styles.noContacts}>{t('no_contacts')}</Text>
            ) : null}

            <Pressable
              accessibilityRole="button"
              onPress={() => void onImportContacts()}
              disabled={importBusy}
              style={styles.importBtn}
            >
              {importBusy ? (
                <ActivityIndicator size="small" color={colors.white} />
              ) : (
                <MaterialIcons name="group-add" size={20} color={colors.white} />
              )}
              <Text style={styles.importBtnText}>{t('import_contacts')}</Text>
            </Pressable>

            <View style={styles.addCard}>
              <View style={styles.addRow}>
                <TextInput
                  style={styles.addInput}
                  placeholder={t('name')}
                  placeholderTextColor={colors.muted}
                  value={newName}
                  onChangeText={setNewName}
                />
                <TextInput
                  style={styles.addInput}
                  placeholder={t('phone')}
                  placeholderTextColor={colors.muted}
                  value={newPhone}
                  onChangeText={setNewPhone}
                  keyboardType="phone-pad"
                />
              </View>
              <View style={styles.addSwitchRow}>
                <Text style={styles.addSwitchLabel}>{t('use_as_sos')}</Text>
                <Switch
                  value={newIsSos}
                  onValueChange={setNewIsSos}
                  trackColor={{ false: colors.borderLight, true: colors.primary }}
                  thumbColor={colors.white}
                />
              </View>
              <Pressable
                accessibilityRole="button"
                onPress={onAddContact}
                style={styles.saveBtn}
              >
                <Text style={styles.saveBtnText}>{t('save')}</Text>
              </Pressable>
            </View>

            {sosContacts.length > 0 ? (
              <>
                <Text style={styles.sectionTitle}>{t('sos_contacts')}</Text>
                {sosContacts.map((c) => (
                  <ContactRow
                    key={c.id}
                    contact={c}
                    onToggle={onToggleSosContact}
                    onDelete={onDeleteContact}
                  />
                ))}
              </>
            ) : null}

            {otherContacts.length > 0 ? (
              <>
                <Text style={styles.sectionTitle}>{t('other_contacts')}</Text>
                {otherContacts.map((c) => (
                  <ContactRow
                    key={c.id}
                    contact={c}
                    onToggle={onToggleSosContact}
                    onDelete={onDeleteContact}
                  />
                ))}
              </>
            ) : null}

            <View style={styles.devicesCard}>
              <MaterialIcons name="hub" size={20} color={colors.primary} />
              <Text style={styles.devicesText} numberOfLines={1}>
                {t('devices_nearby', { count: peers.length })}
              </Text>
              <Pressable
                accessibilityRole="button"
                onPress={() => setPeopleDevicesOpen(true)}
                hitSlop={8}
              >
                <Text style={styles.devicesOpen}>{t('devices_title')}</Text>
              </Pressable>
            </View>
          </ScrollView>

          <SettingsSheet
            visible={peopleSettingsOpen}
            onClose={() => setPeopleSettingsOpen(false)}
            onOpenSettings={() => void Linking.openSettings()}
            {...settingsSheetProps}
          />
        </SafeAreaView>
      ) : null}

      {tab === 'settings' ? (
        <View style={styles.tabArea}>
          <SettingsSheet
            visible
            onClose={() => setTab('home')}
            onOpenSettings={() => void Linking.openSettings()}
            {...settingsSheetProps}
          />
        </View>
      ) : null}

      <SafeAreaView edges={['bottom']} style={styles.tabBarSafe}>
        <View style={styles.tabBar}>
          {tabs.map((item) => {
            const active = tab === item.key;
            return (
              <Pressable
                key={item.key}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                onPress={() => {
                  if (item.key === 'map') setSnapRequest(detail ? 'half' : 'peek');
                  setTab(item.key);
                }}
                style={styles.tabItem}
              >
                <View
                  style={[styles.tabPill, active ? styles.tabPillActive : null]}
                >
                  <MaterialIcons
                    name={item.icon}
                    size={20}
                    color={active ? colors.primary : colors.muted}
                  />
                  <Text
                    style={[
                      styles.tabLabel,
                      active ? styles.tabLabelActive : null,
                    ]}
                  >
                    {item.label}
                  </Text>
                </View>
              </Pressable>
            );
          })}
        </View>
      </SafeAreaView>

      <View
        pointerEvents="none"
        style={[styles.toastWrap, { bottom: navInset + 8 }]}
      >
        {toast ? (
          <View style={styles.toastPill}>
            <Text style={styles.toastText}>{toast}</Text>
          </View>
        ) : null}
      </View>

          <DevicesSheet
            visible={peopleDevicesOpen}
            peers={peers}
            onClose={() => setPeopleDevicesOpen(false)}
            onRequestCall={(p) => void requestCall(p)}
            onAskHelp={(p) => void askForHelp(p)}
            selfName={settings.relayName}
            nearbyAvailable={status.nearbyAvailable}
          />

      <AlertOverlay
        alert={activeAlert}
        onDismiss={() => {
          if (activeAlert) useAppStore.getState().dismissAlert(activeAlert.id);
        }}
        onHelp={() => {
          if (activeAlert) {
            useAppStore.getState().markAlertSeen(activeAlert.id);
            if (activeAlert.id.includes('-call-')) {
              const number = settings.sosNumber.replace(/\D/g, '') || '112';
              void Linking.openURL('tel:' + number).then(() => respondCallRequest(activeAlert.fromDeviceId))
                .catch(() => useAppStore.getState().showToast(t('dial_failed')));
            } else if (activeAlert.fix) {
              void Linking.openURL(
                `https://maps.google.com/?q=${activeAlert.fix.lat},${activeAlert.fix.lng}`
              );
            }
            useAppStore.getState().dismissAlert(activeAlert.id);
          }
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  tabArea: { flex: 1, backgroundColor: colors.bg },
  topBar: {
    position: 'absolute',
    left: 12,
    right: 12,
    marginTop: 8,
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: colors.white,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.borderLight,
    paddingHorizontal: 14,
    paddingVertical: 10,
    elevation: 4,
    shadowColor: '#000',
    shadowOpacity: 0.12,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
  },
  searchInput: {
    flex: 1,
    padding: 0,
    color: colors.text,
    fontSize: font.body,
  },
  iconBtn: {
    width: 30,
    height: 30,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconBtnOn: {
    backgroundColor: colors.secondaryContainer,
  },
  chipCard: {
    marginTop: 6,
    backgroundColor: colors.white,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.borderLight,
    paddingVertical: 12,
    elevation: 4,
    shadowColor: '#000',
    shadowOpacity: 0.12,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
  },
  locateBtn: {
    position: 'absolute',
    left: 16,
    width: LOCATE_SIZE,
    height: LOCATE_SIZE,
    borderRadius: radius.pill,
    backgroundColor: colors.white,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 4,
    shadowColor: '#000',
    shadowOpacity: 0.12,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
  },
  fabAnchor: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: 0,
  },
  listArea: {
    paddingBottom: spacing.sm,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
  },
  headerText: {
    flex: 1,
    color: colors.text,
    fontSize: font.title,
    fontWeight: '700',
  },
  diagText: {
    color: colors.muted,
    fontSize: font.tiny,
    paddingHorizontal: spacing.md,
    marginBottom: 4,
  },
  emptyWrap: {
    alignItems: 'center',
    gap: spacing.xs,
    padding: spacing.md,
  },
  emptyText: {
    color: colors.muted,
    fontSize: font.small,
  },
  enableText: {
    color: colors.accent,
    fontSize: font.small,
    fontWeight: '700',
  },
  listContent: {
    paddingBottom: spacing.md,
  },
  peopleHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    gap: spacing.xs,
  },
  peopleTitle: {
    flex: 1,
    color: colors.text,
    fontSize: font.h2,
    fontWeight: '800',
  },
  peopleIconBtn: {
    width: 40,
    height: 40,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  peopleScroll: {
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.xl,
    gap: spacing.sm,
  },
  noContacts: {
    color: colors.muted,
    fontSize: font.body,
    textAlign: 'center',
    paddingVertical: spacing.md,
  },
  importBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    backgroundColor: colors.primary,
    borderRadius: radius.pill,
    paddingVertical: 12,
  },
  importBtnText: {
    color: colors.white,
    fontSize: font.bodyLarge,
    fontWeight: '700',
  },
  addCard: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.borderLight,
    padding: spacing.sm,
    gap: spacing.xs,
  },
  addRow: {
    flexDirection: 'row',
    gap: spacing.xs,
  },
  addInput: {
    flex: 1,
    backgroundColor: colors.white,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.borderLight,
    paddingHorizontal: spacing.sm,
    paddingVertical: 8,
    color: colors.text,
    fontSize: font.body,
  },
  addSwitchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  addSwitchLabel: {
    color: colors.muted,
    fontSize: font.body,
  },
  saveBtn: {
    backgroundColor: colors.primary,
    borderRadius: radius.md,
    paddingVertical: 10,
    alignItems: 'center',
  },
  saveBtnText: {
    color: colors.white,
    fontSize: font.bodyLarge,
    fontWeight: '700',
  },
  sectionTitle: {
    color: colors.muted,
    fontSize: font.small,
    fontWeight: '700',
    marginTop: spacing.xxs,
  },
  contactRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.white,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.borderLight,
    padding: spacing.sm,
    gap: spacing.sm,
  },
  avatar: {
    width: 40,
    height: 40,
    borderRadius: radius.pill,
    backgroundColor: colors.tertiaryContainer,
    alignItems: 'center',
    justifyContent: 'center',
  },
  contactMiddle: {
    flex: 1,
    gap: 2,
  },
  contactName: {
    color: colors.text,
    fontSize: font.body,
    fontWeight: '700',
  },
  contactPhone: {
    color: colors.muted,
    fontSize: font.small,
  },
  deleteBtn: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  devicesCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.white,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.borderLight,
    padding: spacing.sm,
    marginTop: spacing.xs,
  },
  devicesText: {
    flex: 1,
    color: colors.text,
    fontSize: font.body,
    fontWeight: '600',
  },
  devicesOpen: {
    color: colors.accent,
    fontSize: font.body,
    fontWeight: '700',
  },
  tabBarSafe: {
    backgroundColor: colors.navBackground,
  },
  tabBar: {
    flexDirection: 'row',
    borderTopWidth: 1,
    borderTopColor: colors.borderLight,
    paddingVertical: 4,
  },
  tabItem: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 4,
  },
  tabPill: {
    alignItems: 'center',
    gap: 3,
    borderRadius: radius.md,
    paddingHorizontal: 8,
    paddingVertical: 6,
  },
  tabPillActive: {
    backgroundColor: 'transparent',
  },
  tabLabel: {
    color: colors.muted,
    fontSize: font.tiny,
    fontWeight: '700',
  },
  tabLabelActive: {
    color: colors.primary,
  },
  toastWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
  },
  toastPill: {
    maxWidth: '80%',
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.borderLight,
    borderRadius: radius.pill,
    paddingHorizontal: 14,
    paddingVertical: 10,
    elevation: 6,
    shadowColor: '#000',
    shadowOpacity: 0.15,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
  },
  toastText: {
    color: colors.text,
    fontSize: font.small,
  },
});
