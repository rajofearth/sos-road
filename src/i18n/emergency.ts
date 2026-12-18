// Strings for the live SOS panel, hold button and evidence archive. Kept apart
// from the shared locale files so this flow can change without touching them.
// Hindi and Marathi fall back to English until translated.
import type { Lang } from '../types';
import { currentLang } from './index';

const en = {
  hold_keep: 'Keep holding · {n}',
  hold_cancelled: 'Cancelled. Nothing was sent.',
  hold_hint_a11y: 'Press and hold to send an SOS. Release early to cancel.',
  test_hold: 'Hold to run a test. Nothing is sent.',
  test_arm: 'Test SOS',
  test_arm_desc: 'Nothing is sent',
  test_cancel: 'Leave test',
  test_label: 'TEST',

  hint_direct: 'Alerts nearby phones and texts your {count} SOS contacts straight away.',
  hint_tap: 'Alerts nearby phones. You then tap once to text your {count} SOS contacts.',
  hint_peers: 'Alerts nearby SOS Road phones. Add a contact so SOS can text someone you trust.',
  hint_nobody: 'No one is connected yet. You can still call for help, or add an SOS contact.',

  live_title: 'SOS active',
  live_test_title: 'Test SOS',
  live_test_note: 'Test only. No alert or text went to anyone.',
  live_close: 'Close SOS',
  live_close_capture: 'Stop recording and close SOS',

  location_ready_acc: 'Location ready · within {m} m',
  location_ready: 'Location ready',
  location_age: 'Updated {age} ago',

  radio_title: 'Nearby phones',
  radio_sending: 'Sending to SOS Road phones in range…',
  radio_sent: 'Reached {count} phones nearby. No read receipt.',
  radio_none: 'No SOS Road phones in range.',
  radio_off: 'Nearby alerts are off in Settings.',
  radio_failed: 'Could not send over the radio.',
  radio_test: 'Skipped in test. {count} phones in range would get it.',
  radio_resend: 'Send again',

  texts_title: 'SOS contacts',
  texts_none: 'No SOS contact chosen. Add one so SOS can text them.',
  texts_tap: 'Not texted yet. Tap Text contacts to open Messages.',
  texts_opened: 'Messages opened. Check the text went to {count}.',
  texts_sent_composer: 'Sent from Messages to {count}. No delivery receipt.',
  texts_cancelled: 'Text not sent. Tap Text contacts to try again.',
  texts_unavailable: 'This phone cannot send texts.',
  texts_direct: 'Texting {count} contacts directly',
  texts_direct_denied: 'SMS permission is off, so nothing was texted. Tap Text contacts to send from Messages.',
  texts_direct_unsupported: 'Direct texts do not work on this phone. Tap Text contacts to send from Messages.',
  texts_direct_error: 'Direct texts could not start. Tap Text contacts to send from Messages.',
  texts_test: 'Skipped in test. Would text {count} contacts directly.',
  texts_test_tap: 'Test: Messages opens with a TEST text. Nothing sends unless you tap Send.',
  texts_button: 'Text contacts',
  texts_add: 'Add contact',

  rcpt_waiting: 'Waiting',
  rcpt_sending: 'Sending…',
  rcpt_sent: 'Sent',
  rcpt_delivered: 'Delivered',
  rcpt_failed: 'Failed',
  rcpt_unknown: 'Not confirmed',

  loc_title: 'Location',
  loc_included: 'Included in alerts, within {m} m.',
  loc_included_plain: 'Included in alerts.',
  loc_missing: 'No recent location. Alerts say location unavailable.',
  loc_late: 'Location found after sending. Send again so helpers get it.',
  loc_share: 'Share location',

  ev_title: 'Evidence',
  ev_off: 'Capture is off. You can still take a photo.',
  ev_starting: 'Starting camera and microphone…',
  ev_recording: 'Recording sound {time} · {photos} photos',
  ev_saved: 'Saved on this phone: {photos} photos, {time} of sound.',
  ev_saved_photos: 'Saved on this phone: {photos} photos.',
  ev_nothing: 'Nothing was captured.',
  ev_cam_denied: 'Camera permission is off.',
  ev_mic_denied: 'Microphone permission is off.',
  ev_cam_error: 'Camera failed.',
  ev_mic_error: 'Microphone failed.',
  ev_save_error: 'Could not save to this phone.',
  ev_private: 'Kept on this phone only. Never sent automatically.',
  ev_stop: 'Stop recording',
  ev_photo: 'Take photo',
  ev_review: 'Saved incidents',

  call_test: 'Calling is off in test',

  arc_title: 'Saved incidents',
  arc_empty: 'No saved incidents. When evidence capture is on, each SOS saves photos and sound here.',
  arc_private: 'Stored only on this phone. Sharing happens only when you tap Share.',
  arc_photos: '{count} photos',
  arc_audio: 'Sound {time}',
  arc_no_audio: 'No sound',
  arc_battery: 'Battery {pct}%',
  arc_loc: 'Location saved, within {m} m',
  arc_loc_plain: 'Location saved',
  arc_no_loc: 'No location',
  arc_open_map: 'Open map',
  arc_play: 'Play sound',
  arc_pause: 'Pause',
  arc_share: 'Share',
  arc_delete: 'Delete',
  arc_delete_title: 'Delete this incident?',
  arc_delete_body: 'Photos, sound and details are removed from this phone. This cannot be undone.',
  arc_cancel: 'Cancel',
  arc_test_tag: 'Test',
  arc_errors: 'Problems: {list}',
  arc_load_error: 'Could not read saved incidents.',
  arc_share_files_note: 'Shares the summary and map link. Photos and sound stay on this phone.',

  cam_denied: 'Camera permission is needed to take a photo.',
  cam_allow: 'Allow camera',
  cam_failed: 'Photo failed. Try again.',
  cam_saved: 'Photo saved to the incident.',
} as const;

export type EmergencyKey = keyof typeof en;

const tables: Partial<Record<Lang, Partial<Record<EmergencyKey, string>>>> = {
  hi: {},
  mr: {},
};

export function et(key: EmergencyKey, vars?: Record<string, string | number>): string {
  let lang: Lang = 'en';
  try {
    lang = currentLang();
  } catch {
    // locale not ready; English is fine
  }
  const text = tables[lang]?.[key] ?? en[key];
  return text.replace(/\{(\w+)\}/g, (_, name: string) => String(vars?.[name] ?? ''));
}

export function clock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

export function ago(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.round(s / 60);
  return m < 60 ? `${m} min` : `${Math.round(m / 60)} h`;
}
