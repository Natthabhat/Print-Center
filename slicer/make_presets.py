"""Flatten OrcaSlicer's preset files for the printers Print Center supports into presets.json.gz.

Usage: make_presets.py <OrcaSlicer source>/resources/profiles [output]
       make_presets.py --filaments    only redo the filament lists of the existing presets.json.gz
OrcaSlicer's command line does not follow a preset's "inherits" chain, so each preset is stored complete.
"""
import gzip, json, pathlib, sys

PRINTERS = {
    'qidi-q2': ('Qidi', 'Qidi Q2 0.4 nozzle'),
    'snapmaker-u1': ('Snapmaker', 'Snapmaker U1 (0.4 nozzle)'),
    'bambu-x2d': ('BBL', 'Bambu Lab X2D 0.4 nozzle'),
}
DROP = {'inherits', 'instantiation', 'setting_id', 'compatible_printers', 'compatible_printers_condition', 'compatible_prints', 'compatible_prints_condition', 'description', 'renamed_from', 'include'}

VENDORS = {'Bambu Lab', 'Generic'}  # other filament brands are left out; filaments/*.json adds our own


def own_filaments(output):
    """Keep the brands in VENDORS and add filaments/*.json: {name, printer, base, ...what differs from base}."""
    for entry in output.values(): entry['filament'] = {n: f for n, f in entry['filament'].items() if f.get('filament_vendor', [''])[0] in VENDORS}
    for path in sorted(pathlib.Path(__file__).with_name('filaments').glob('*.json')):
        own = json.loads(path.read_text(encoding='utf-8'))
        rows = output[own.pop('printer')]['filament']
        rows[own['name']] = {**rows[own.pop('base')], **own, 'filament_settings_id': [own['name']]}
    return output


def load(root, vendor):
    presets = {}
    for path in sorted((root / vendor).rglob('*.json')):
        try: data = json.loads(path.read_text(encoding='utf-8-sig'))
        except ValueError: continue
        if data.get('type') in ('machine', 'process', 'filament') and data.get('name'):
            presets[data['type'], data['name']] = data
    return presets


def flatten(scopes, kind, name, trail=()):
    """Follow "inherits" within the preset's own vendor first, then the shared library.

    Vendors reuse the library's base names with other values, so a library preset must never pick up
    a vendor's base: scopes shrinks to the library once the chain enters it."""
    if name in trail: raise ValueError('Preset loop: ' + name)
    at = next((i for i, scope in enumerate(scopes) if (kind, name) in scope), None)
    if at is None: raise ValueError('Missing preset: ' + name)
    scopes = scopes[at:]
    data = scopes[0][kind, name]
    result = flatten(scopes, kind, data['inherits'], trail + (name,)) if data.get('inherits') else {}
    for part in data.get('include') or []: result.update(flatten(scopes, kind, part, trail + (name,)))
    result.update(data)
    return result


def build(root):
    output = {}
    library = load(root, 'OrcaFilamentLibrary')
    for profile, (vendor, machine) in PRINTERS.items():
        presets = load(root, vendor)
        scopes = [presets, library]
        entry = {'machine': flatten(scopes, 'machine', machine), 'process': {}, 'filament': {}}
        for scope in (library, presets):
            for kind, name in sorted(scope):
                if kind == 'machine' or scope[kind, name].get('instantiation') != 'true': continue
                value = flatten([presets, library] if scope is presets else [library], kind, name)
                if machine in (value.get('compatible_printers') or []): entry[kind][name] = value
        entry['machine']['printer_settings_id'] = machine
        for name, value in entry['process'].items(): value['print_settings_id'] = name
        for name, value in entry['filament'].items():
            value['filament_settings_id'] = [name]
            # Some presets leave the textured plate at 0, which would print on a cold bed.
            for suffix in ('', '_initial_layer'):
                hot = value.get('hot_plate_temp' + suffix)
                if hot and (value.get('textured_plate_temp' + suffix) or ['0'])[0] in ('0', ''): value['textured_plate_temp' + suffix] = list(hot)
        for value in [entry['machine'], *entry['process'].values(), *entry['filament'].values()]:
            for key in DROP: value.pop(key, None)
            value['from'] = 'system'
        output[profile] = entry
        print(profile, len(entry['process']), 'process,', len(entry['filament']), 'filament presets')
    return output


if __name__ == '__main__':
    target = pathlib.Path(sys.argv[2] if len(sys.argv) > 2 else pathlib.Path(__file__).with_name('presets.json.gz'))
    result = own_filaments(json.loads(gzip.decompress(target.read_bytes())) if sys.argv[1] == '--filaments' else build(pathlib.Path(sys.argv[1])))
    target.write_bytes(gzip.compress(json.dumps(result, separators=(',', ':'), sort_keys=True).encode(), 9, mtime=0))
    print(target, target.stat().st_size, 'bytes')
