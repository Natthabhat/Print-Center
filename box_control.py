"""Qidi box commands, matched to the printer's installed Fluidd client."""
import configparser, re
import xml.etree.ElementTree as ET

def plate_filaments(xml, plate):
    root = ET.fromstring(xml)
    for item in root.findall('plate'):
        values = {v.get('key'):v.get('value') for v in item.findall('metadata')}
        if values.get('index') != str(plate): continue
        rows = []
        for filament in item.findall('filament'):
            if float(filament.get('used_g','0')) <= 0 and float(filament.get('used_mm','0')) <= 0: continue
            tool = int(filament.get('id','0'))-1
            if not 0 <= tool < 16: raise ValueError('Unsupported filament tool index')
            rows.append({'tool':tool,'type':filament.get('type',''),'color':filament.get('color','#888888'),'grams':float(filament.get('used_g','0'))})
        if rows: return sorted(rows,key=lambda r:r['tool'])
    raise ValueError('Could not identify the selected plate’s filaments. Re-export this sliced plate from Qidi Studio.')

SETTINGS = ('enable_box','auto_read_rfid','auto_init_detect','auto_reload_detect')

def adapt_box(status):
    """Present the box format of newer Qidi firmware the way the rest of Print Center reads it.

    It moved the connection, slot materials and sensors out of multi_color_controller's "hardware" and
    "slots" and into box_extras. Starting a print still uses the same enable_box and value_tN variables.
    """
    box, extras = status.get('multi_color_controller'), status.get('box_extras')
    if not isinstance(box,dict) or not isinstance(extras,dict) or 'hardware' in box or not isinstance(extras.get('boxes'),list): return status
    raw, operation, boxes = box.get('box') or {}, box.get('operation') or {}, extras['boxes']
    count = min(4,int(box.get('box_count') or raw.get('box_count') or 0),len(boxes))
    def material(row):
        colors = row.get('color_rgb_str') or []
        return {'color':colors[0] if colors else None,'vendor':row.get('vendor_str') or '','filament':{'type':row.get('filament_type') or '','filament':row.get('filament_str') or ''}}
    materials = {f'slot{index*4+row["index"]}':material(row) for index,item in enumerate(boxes[:count]) for row in item.get('filament_info') or [] if row.get('index') in range(4)}
    external = (box.get('extra') or {}).get('filament_info')
    if external: materials['slot16'] = material(external)
    in_head = bool(box.get('extruder_limit_state'))
    return {**status,
        'multi_color_controller':{**box,'hardware':{'connected':count>0 and any(item.get('is_online') for item in boxes[:count]),'box_count':count,'view_only':True},
            'slots':{'materials':materials,'last_loaded':extras.get('loaded_slot') or raw.get('loaded_slot')},'extruder':{'loaded':in_head},'config':{key:box.get(key) for key in SETTINGS}},
        'box_extras':{**extras,'b_endstop_state':raw.get('b_endstop_state'),'e_endstop_state':int(in_head),'box_button_state':operation.get('box_button_state',0)}}

def start_options(variables):
    """Choices this printer's PRINT_START reads from its saved variables, with their current values."""
    value = {}
    if 'warrig_once_mesh' in variables: value['bed_leveling'] = variables.get('warrig_skip_mesh') != 1
    if 'enable_polar_cooler' in variables: value['polar_cooler'] = variables['enable_polar_cooler'] == 1
    return value

def start_settings(data, variables):
    """Set those choices just before a print: levelling for that print only, the polar cooler until changed."""
    offered, lines = start_options(variables), []
    for key in ('bed_leveling','polar_cooler'):
        if key not in data: continue
        if type(data[key]) is not bool: raise ValueError('Choose on or off for each print option')
        if key not in offered: raise ValueError('This printer does not offer that print option')
        if key == 'bed_leveling': lines.append('SAVE_VARIABLE VARIABLE=warrig_once_mesh VALUE=%d' % (not data[key]))
        else: lines.append('SAVE_VARIABLE VARIABLE=enable_polar_cooler VALUE=%d' % data[key])
    return '\n'.join(lines)

def right_spool(data, tool, sliced, held):
    """A spool fits when it holds the sliced type, or still what the printer reported when another type was chosen on purpose."""
    seen = data.get('materials')
    seen = seen.get(str(tool)) if isinstance(seen, dict) else None
    held = str(held or '').upper()
    return held not in ('', 'EMPTY') and held in (sliced.upper(), seen.upper() if isinstance(seen, str) else None)

def mapping_script(data, status, filaments):
    box = status.get('multi_color_controller',{})
    if not box.get('hardware',{}).get('connected'): raise ValueError('Multimaterial box is disconnected')
    if status.get('webhooks',{}).get('state') != 'ready': raise ValueError('Klipper is not ready')
    if status.get('print_stats',{}).get('state') in ('printing','paused'): raise ValueError('A print job is already active')
    if status.get('box_extras',{}).get('box_button_state') or box.get('operation',{}).get('operate_state'): raise ValueError('Wait for the box operation to finish')
    if type(data.get('use_box')) is not bool: raise ValueError('Select box or external spool')
    if not data['use_box']:
        if len(filaments) != 1: raise ValueError('A multicolor print requires the box')
        extras = status.get('box_extras',{})
        if extras.get('e_endstop_state') != 1 or extras.get('b_endstop_state') == 0: raise ValueError('Load the external spool before starting')
        return 'SAVE_VARIABLE VARIABLE=enable_box VALUE=0'
    mapping = data.get('mapping')
    if not isinstance(mapping,dict) or set(mapping) != {str(f['tool']) for f in filaments}: raise ValueError('Select a box slot for each print color')
    lines = ['SAVE_VARIABLE VARIABLE=enable_box VALUE=1']
    used = set()
    for f in filaments:
        slot = mapping[str(f['tool'])]
        count = min(4,int(box['hardware'].get('box_count',0)))*4
        if type(slot) is not int or not 0 <= slot < count or slot in used: raise ValueError('Select a different connected slot for each color')
        if status.get(f'box_stepper slot{slot}',{}).get('runout_button') != 0: raise ValueError('Selected box slot is empty')
        material = box.get('slots',{}).get('materials',{}).get(f'slot{slot}',{}).get('filament',{})
        if not right_spool(data, f['tool'], f['type'], material.get('type')): raise ValueError('Selected slot material must match '+f['type'])
        used.add(slot)
        lines.append(f'SAVE_VARIABLE VARIABLE=value_t{f["tool"]} VALUE="\'slot{slot}\'"')
    return '\n'.join(lines)

def parse_catalog(text):
    cfg = configparser.ConfigParser(interpolation=None)
    cfg.read_string(text)
    return {
        'filaments': {s[4:]:dict(cfg[s]) for s in cfg.sections() if re.fullmatch(r'fila\d+',s) and cfg[s].get('filament')},
        'colors':dict(cfg['colordict']), 'vendors':dict(cfg['vendor_list'])
    }

def parse_brands(items):
    """Brands and filaments the newer firmware knows, from its own list: {'QIDI': [{'name': 'PLA Basic', 'type': 'PLA'}]}."""
    brands = {}
    for key, item in items.items():
        brand = str(item.get('filament_vendor') or key.split(' ')[0])
        name = key[len(brand)+1:] if key.startswith(brand+' ') else key
        if all(re.fullmatch(r'[A-Za-z0-9 .+/()_-]{1,60}',text) for text in (brand,name)):
            brands.setdefault(brand,[]).append({'name':name,'type':str(item.get('type') or '')})
    return brands

def holds_filament(slot, status):
    """Whether a spool is in this slot. The external spool has no sensor, so it always counts as there."""
    box = status['multi_color_controller']
    loaded = box.get('slots',{}).get('last_loaded') == f'slot{slot}' and box.get('extruder',{}).get('loaded')
    return slot == 16 or bool(loaded) or status.get(f'box_stepper slot{slot}',{}).get('runout_button') == 0

def box_script(data, status, catalog):
    box = status.get('multi_color_controller')
    if not box or not box.get('hardware',{}).get('connected'):
        raise ValueError('No connected multimaterial box')
    if status.get('webhooks',{}).get('state') != 'ready':
        raise ValueError('Klipper is not ready')
    if status.get('print_stats',{}).get('state') in ('printing','paused'):
        raise ValueError('Box setup is unavailable during an active print')
    if status.get('box_extras',{}).get('box_button_state') or box.get('operation',{}).get('operate_state'):
        raise ValueError('Wait for the current box operation to finish')
    mode = data.get('mode')
    if mode == 'setting':
        key = data.get('parameter')
        if key not in ('enable_box','auto_read_rfid','auto_init_detect','auto_reload_detect') or type(data.get('value')) is not int or data['value'] not in (0,1):
            raise ValueError('Invalid box setting')
        return f'SAVE_VARIABLE VARIABLE={key} VALUE={data["value"]}'
    new = box['hardware'].get('view_only')
    if new and mode != 'material': raise ValueError('This printer’s new firmware uses different box commands. Use the printer screen to load, unload or eject filament.')
    slot = data.get('slot')
    count = min(4,max(0,int(box['hardware'].get('box_count',0)))) * 4
    if type(slot) is not int or not (0 <= slot < count or slot == 16):
        raise ValueError('Select a connected box slot or external spool')
    if mode == 'material' and new:
        brand, name, color = (data.get(key) for key in ('vendor','filament','color'))
        if not isinstance(brand,str) or not any(row['name'] == name for row in catalog.get('brands',{}).get(brand,[])): raise ValueError('Choose a brand and filament this printer knows')
        if not isinstance(color,str) or not re.fullmatch(r'#[0-9A-Fa-f]{6}',color): raise ValueError('Choose a color')
        if not holds_filament(slot,status): raise ValueError('This slot is empty. Put a spool in first.')
        return f"UPDATE_FILAMENT_INFORMATION SLOT={slot} COLOR='{color[1:].upper()}' VENDOR='{brand}' FILAMENT='{name}'"
    if mode == 'material':
        lines = []
        for key,category in [('vendor','vendors'),('filament','filaments'),('color','colors')]:
            value = str(data.get(key,''))
            if not re.fullmatch(r'\d+',value) or value not in catalog[category]:
                raise ValueError('Select a supported '+key)
            lines.append(f'SAVE_VARIABLE VARIABLE={key}_slot{slot} VALUE={value}')
        return '\n'.join(lines)
    if slot == 16:
        raise ValueError('Select a box slot for this operation')
    if mode == 'rfid': return f'RFID_READ SLOT=slot{slot}'
    if mode not in ('load','unload','eject'): raise ValueError('Unknown box operation')
    sensor = status.get(f'box_stepper slot{slot}',{})
    if sensor.get('runout_button') != 0:
        raise ValueError('This slot has no filament')
    extras = status.get('box_extras',{})
    loaded = box.get('slots',{}).get('last_loaded') == f'slot{slot}'
    if mode in ('unload','eject') and not (loaded and extras.get('b_endstop_state') == 0):
        raise ValueError('This slot is not loaded')
    if mode == 'load' and loaded and extras.get('b_endstop_state') == 0:
        raise ValueError('This slot is already loaded')
    return {'load':'E_LOAD','unload':'E_UNLOAD','eject':'E_BOX'}[mode]+f' slot={slot}'
