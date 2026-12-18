"""Convert selected Material Icons SVG paths into local Android path resources.
Pass the location of @material-design-icons/svg 0.14.15 as the first argument.
"""
import sys
import shutil
import xml.etree.ElementTree as ET
from pathlib import Path

source = Path(sys.argv[1])
main = Path('mobile/app/src/main')
shutil.copyfile(source / 'LICENSE', main / 'assets' / 'material-icons-license.txt')
rounded = """home explore map people settings call play_arrow share near_me my_location emergency
local_hospital local_police local_pharmacy local_fire_department build local_gas_station
directions_car train directions_bus local_atm restaurant local_parking hotel local_drink
storefront wc place keyboard_arrow_up keyboard_arrow_down chevron_right arrow_back
close add person_add person contacts edit delete check search route directions
language lock sms timer camera_alt mic photo_library battery_std wifi_tethering warning notifications
bluetooth info history refresh send stop graphic_eq shield verified_user
check_circle radio_button_unchecked radio_button_checked arrow_forward open_in_new
volume_up content_copy more_horiz navigation tire_repair medical_services
local_shipping phone_android link_off swap_vert speed bolt tune star visibility
access_time cloud_off layers outbound report flag zoom_in zoom_out location_off
groups manage_search car_repair help_outline photo_camera_back""".split()
lines = ['<resources>', '    <!-- Google Material Icons. Apache 2.0. See assets/material-icons-license.txt. -->']
for style, names in [('round', rounded), ('outlined', ['home', 'map', 'people', 'settings', 'explore', 'person', 'shield'])]:
    for name in names:
        f = source / style / (name + '.svg')
        if not f.exists():
            print('Missing', f.name)
            continue
        root = ET.parse(f).getroot()
        path = ''.join(item.get('d', '') for item in root.iter() if item.get('fill') != 'none')
        for circle in root.findall('{*}circle'):
            x, y, r = [int(circle.get(k)) for k in ('cx', 'cy', 'r')]
            path += f'M{x-r} {y}a{r} {r} 0 1 0 {r*2} 0a{r} {r} 0 1 0 {-r*2} 0'
        if not path or any(item.tag.split('}')[-1] not in ('svg', 'path', 'g', 'circle') for item in root.iter()):
            print('Check non-path elements', f.name)
        suffix = '_line' if style == 'outlined' else ''
        lines.append(f'    <string name="ic_{name}{suffix}" translatable="false">{path}</string>')
lines.append('</resources>')
(main / 'res/values/icons.xml').write_text('\n'.join(lines) + '\n', encoding='utf8')
