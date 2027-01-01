"""Read OrcaSlicer's own settings pages into settings.json.gz: tabs, groups, labels, tooltips, units, limits and choices.

Usage: make_settings.py <OrcaSlicer source> <folder with one <profile>.json per printer> [output]
Each <profile>.json comes from OrcaSlicer's --export-settings with an empty process and filament preset. It
supplies the default for every setting a preset leaves out.
"""
import gzip, json, pathlib, re, sys

# Not offered: scripts and G-code (they would run on the server or printer unchecked), plugins, naming, notes, and
# choices this page makes elsewhere (spool slots, the prime tower's position).
SKIP = re.compile(r'gcode|post_process|plugin|filename|notes|_filament_id$|^(support|support_interface|wipe_tower)_filament$|^filament_(type|vendor|colour|multi_colour)|default_filament_colour|compatible|'
                  r'adaptive_pressure_advance_model|pellet|enable_wrapping_detection|small_area_infill_flow_compensation_model|enable_mixed_color_sublayer|^single_extruder_multi_material$|^timelapse_type$|belt|^inherits')
TYPES = {'coFloat': 'float', 'coFloats': 'float', 'coInt': 'int', 'coInts': 'int', 'coBool': 'bool', 'coBools': 'bool', 'coPercent': 'percent', 'coPercents': 'percent',
         'coFloatOrPercent': 'float_percent', 'coFloatsOrPercents': 'float_percent', 'coEnum': 'enum', 'coEnums': 'enum', 'coString': 'text'}
STRING = r'(?:u8)?"((?:[^"\\]|\\.)*)"'
LITERAL = r'(?:u8)?"(?:[^"\\]|\\.)*"'
MODES = {'comSimple': 0, 'comAdvanced': 1, 'comExpert': 2, 'comDevelop': 3}


def text(code):
    """Join the C++ string literals in an expression."""
    value = ''.join(re.findall(STRING, code)[:1 if 'CONTEXT' in code else None])
    return re.sub(r'\\(u[0-9a-fA-F]{4}|(?:x[0-9a-fA-F]{2}\\?)+|.)', lambda m: chr(int(m[1][1:], 16)) if m[1][0] == 'u' and len(m[1]) == 5 else {'n': '\n', 't': ' '}.get(m[1], m[1]), value)


def strip_comments(code):
    return re.sub(r'(' + STRING + r')|//[^\n]*|/\*.*?\*/', lambda m: m[1] or '', code, flags=re.S)


def definitions(code):
    """Every def = this->add("key", type) block of PrintConfig.cpp."""
    found, names = {}, {}
    starts = list(re.finditer(r'(?:(\w+)\s*=\s*)?(\w+)\s*=\s*(?:this->)?add(?:_nullable)?\(\s*"(\w+)"\s*,\s*(co\w+)\s*\)\s*;', code))
    for at, match in enumerate(starts):
        alias, name, key, kind = match.groups()
        body = code[match.end():starts[at + 1].start() if at + 1 < len(starts) else match.end() + 6000]
        fields = {}
        for var, field, value in re.findall(r'(\w+)->(\w+)\s*=\s*((?:' + LITERAL + r'|[^;"])*);', body):
            if var == name or var.startswith('def'): fields.setdefault(field, value.strip())
        option = {'type': TYPES.get(kind), 'vector': kind.endswith('s') and kind != 'coStrings', 'label': text(fields.get('label', '')), 'full': text(fields.get('full_label', '')),
                  'tip': text(fields.get('tooltip', '')), 'unit': text(fields.get('sidetext', '')), 'mode': MODES.get(fields.get('mode'), 0)}
        for limit in ('min', 'max'):
            try: option[limit] = float(re.sub(r'f$', '', fields[limit]))
            except (KeyError, ValueError): pass
        values = [text(v) for v in re.findall(r'enum_values\.(?:push_back|emplace_back)\(((?:' + LITERAL + r'|[^()"]|\((?:' + LITERAL + r'|[^()"])*\))*)\)', body)]
        labels = [text(v) for v in re.findall(r'enum_labels\.(?:push_back|emplace_back)\(((?:' + LITERAL + r'|[^()"]|\((?:' + LITERAL + r'|[^()"])*\))*)\)', body)]
        if not values and (m := re.search(r'enum_values\s*=\s*\{(.*?)\};', body, re.S)): values = [text(v) for v in re.findall(LITERAL, m[1])]
        if not labels and (m := re.search(r'enum_labels\s*=\s*\{(.*?)\};', body, re.S)): labels = [text(v) for v in re.findall(LITERAL, m[1])]
        for kept, field in ((values, 'enum_values'), (labels, 'enum_labels')):
            source = re.search(r'%s\s*=\s*(\w+)->%s' % (field, field), body)
            if not kept and source and source[1] in names: kept.extend(names[source[1]][field])
        names[name] = {'enum_values': values, 'enum_labels': labels}
        if alias: names[alias] = names[name]
        if option['type'] == 'enum': option['choices'] = [[v, l] for v, l in zip(values, labels or values)] if len(labels or values) == len(values) else None  # build() refuses a list it cannot read
        found[key] = option
    return found


def function(code, name):
    start = code.index(name)
    begin = code.index('{', start)
    depth = 0
    for i in re.finditer(r'"(?:[^"\\]|\\.)*"|\'(?:[^\'\\]|\\.)\'|[{}]', code[begin:]):
        if i[0] == '{': depth += 1
        elif i[0] == '}':
            depth -= 1
            if not depth: return code[begin:begin + i.end()]
    raise ValueError(name)


def pages(code, options):
    """The tab's pages as [{title, groups: [{title, lines: [{label, tip, keys}]}]}]."""
    result, page, group, line = [], None, None, None
    token = re.compile(r'add_options_page\(L\("(?P<page>[^"]*)"\)|new_optgroup\(L\("(?P<group>[^"]*)"\)|append_single_option_line\(\s*"(?P<single>\w+)"|(?:Line\s+)?\bline\s*=\s*\{(?P<line>.*?)\};|'
                       r'line\.append_option\((?P<add>[^;]*)\);|append_line\(\s*line\s*\)(?P<done>)|optgroup->get_option\("(?P<get>\w+)"|(?P<opt>\w+)\.opt\.label\s*=\s*L\("(?P<optlabel>[^"]*)"\)|for \(const std::string opt_key : \{(?P<list>[^}]*)\}', re.S)
    held = None
    for m in token.finditer(code):
        if m['page'] is not None: page = {'title': m['page'], 'groups': []}; result.append(page)
        elif m['group'] is not None: group = {'title': m['group'], 'lines': []}; page['groups'].append(group)
        elif m['single']: group['lines'].append({'keys': [m['single']]})
        elif m['line'] is not None:
            parts = re.findall(r'L\(((?:\s*' + LITERAL + r')+)\s*\)', m['line'])
            parts = [text(p) for p in parts]
            line = {'label': parts[0] if parts else '', 'tip': parts[1] if len(parts) > 1 else '', 'keys': []}
        elif m['add'] is not None:
            key = re.search(r'"(\w+)"', m['add'])
            line['keys'].append(key[1] if key else held)
        elif m['done'] is not None:
            if line: group['lines'].append(line)
            line = None
        elif m['get']: held = m['get']
        elif m['list'] is not None: group['lines'] += [{'keys': [k], 'optional': True} for k in re.findall(r'"(\w+)"', m['list'])]
    for page in result:
        for group in page['groups']:
            for row in group['lines']: row['keys'] = [k for k in row['keys'] if k in options and options[k]['type'] and not SKIP.search(k) and options[k]['mode'] < 3]
            group['lines'] = [row for row in group['lines'] if row['keys']]
        page['groups'] = [g for g in page['groups'] if g['lines']]
    return [p for p in result if p['groups']]


def keys_of(tree): return {k for p in tree for g in p['groups'] for row in g['lines'] for k in row['keys']}


def build(source, defaults):
    read = lambda path: strip_comments((source / path).read_text(encoding='utf-8'))
    options, tab, header = definitions(read('src/libslic3r/PrintConfig.cpp')), read('src/slic3r/GUI/Tab.cpp'), read('src/libslic3r/PrintConfig.hpp')
    for key in re.findall(r'"(filament_\w+)"', re.search(r'filament_extruder_override_keys\s*=\s*\{(.*?)\};', read('src/libslic3r/PrintConfig.cpp'), re.S)[1]):
        # Empty means "use the printer's or process's own value".
        options[key] = {**options[key[9:]], 'from': key[9:], 'mode': 0 if key in ('filament_retraction_length', 'filament_z_hop') else 1}
    process = pages(function(tab, 'void TabPrint::build()'), options)
    body = function(tab, 'void TabFilament::build()')
    filament = pages(body.replace('add_filament_overrides_page();', function(tab, 'void TabFilament::add_filament_overrides_page()')), options)
    per_object, per_part = set(), set()
    for name in ('PrintObjectConfig', 'PrintRegionConfig'):
        block = re.search(r'PRINT_CONFIG_CLASS_DEFINE\(\s*%s,(.*?)\n\)' % name, header, re.S)[1]
        found = set(re.findall(r'\(\(\s*ConfigOption[\w<>:\s]*,\s*(\w+)\s*\)\)', block))
        per_object |= found
        if name == 'PrintRegionConfig': per_part = found
    used = keys_of(process) | keys_of(filament)
    base = {options[k]['from'] for k in used if options[k].get('from')}
    rows = {}
    for key in sorted(used):
        option = {k: v for k, v in options[key].items() if v not in ('', None, False)}
        if key in per_object and key in keys_of(process):
            option['object'] = True
            if key in per_part: option['part'] = True  # also works for one part of an object
        if option['type'] == 'enum' and not option.get('choices'): raise ValueError('No choices found for ' + key)
        rows[key] = option
    values = {}
    for path in sorted(defaults.glob('*.json')):
        full = json.loads(path.read_text())
        values[path.stem] = {k: full[k] for k in sorted(used | base) if k in full}
    return {'process': process, 'filament': filament, 'options': rows, 'defaults': values}


if __name__ == '__main__':
    result = build(pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2]))
    target = pathlib.Path(sys.argv[3] if len(sys.argv) > 3 else pathlib.Path(__file__).with_name('settings.json.gz'))
    target.write_bytes(gzip.compress(json.dumps(result, separators=(',', ':'), ensure_ascii=False).encode(), 9, mtime=0))
    for name in ('process', 'filament'): print(name, [(p['title'], sum(len(g['lines']) for g in p['groups'])) for p in result[name]], len(keys_of(result[name])))
    print(len(result['options']), 'settings,', target.stat().st_size, 'bytes')
