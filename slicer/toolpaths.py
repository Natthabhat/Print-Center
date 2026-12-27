"""Turn sliced G-code into compact line segments for the browser's layer preview."""
import array, json, math, re

LIMIT = 2_500_000
OFFSET = 50.0  # keeps small negative coordinates positive
FEATURES = ['Outer wall', 'Inner wall', 'Overhang wall', 'Sparse infill', 'Internal solid infill', 'Top surface', 'Bottom surface',
            'Bridge', 'Gap infill', 'Skirt', 'Brim', 'Support', 'Support interface', 'Prime tower', 'Ironing', 'Other']
ALIASES = {'internal bridge': 'Bridge', 'support transition': 'Support', 'floating vertical shell': 'Internal solid infill', 'custom': 'Other',
           'undefined': 'Other', 'wipe tower': 'Prime tower', 'multiple': 'Other'}
INNER = {FEATURES.index(n) for n in ('Sparse infill', 'Internal solid infill', 'Gap infill', 'Inner wall')}
WORD = re.compile(r'([XYZEFIJ])(-?\d*\.?\d+)')


def feature_id(name):
    name = name.strip()
    name = ALIASES.get(name.lower(), name)
    return FEATURES.index(name) if name in FEATURES else len(FEATURES) - 1


def extent(blob, feature):
    """[x0, y0, x1, y1] of one line type in mm, or None."""
    import numpy as np
    rows = np.frombuffer(blob, np.uint16).reshape(-1, 8)
    rows = rows[(rows[:, 7] & 255) == feature]
    if not len(rows): return None
    points = rows[:, :4].reshape(-1, 2)
    return [round(float(v) / 100 - OFFSET, 2) for v in (*points.min(0), *points.max(0))]


def write_preview(gcode, target):
    """Write header length, JSON header, then 16 bytes per segment: x0 y0 x1 y1 z width height feature|tool."""
    data = array.array('H')
    layers, x, y, z, e = [], 0.0, 0.0, 0.0, 0.0
    width, height, feature, tool = 42, 20, len(FEATURES) - 1, 0
    absolute_e, recording, tag, count = False, False, (len(FEATURES) - 1), 0
    clip = lambda v: 0 if v < 0 else 65535 if v > 65535 else v
    with open(gcode, 'r', encoding='utf-8', errors='replace') as source:
        for line in source:
            head = line[0] if line else ''
            if head == 'G':
                command = line[1:3]
                if command in ('1 ', '0 ', '2 ', '3 '):
                    nx, ny, extrude, i, j = x, y, 0.0, 0.0, 0.0
                    for letter, value in WORD.findall(line.partition(';')[0]):
                        if letter == 'X': nx = float(value)
                        elif letter == 'Y': ny = float(value)
                        elif letter == 'Z': z = float(value)
                        elif letter == 'E':
                            value = float(value)
                            extrude = value - e if absolute_e else value
                            if absolute_e: e = value
                        elif letter == 'I': i = float(value)
                        elif letter == 'J': j = float(value)
                    if extrude > 0 and recording and (nx != x or ny != y):
                        level = clip(round(z * 100))
                        points = [(nx, ny)]
                        if command in ('2 ', '3 '):
                            cx, cy, radius = x + i, y + j, math.hypot(i, j)
                            begin, finish = math.atan2(y - cy, x - cx), math.atan2(ny - cy, nx - cx)
                            sweep = finish - begin
                            if command == '3 ' and sweep <= 1e-9: sweep += 2 * math.pi
                            if command == '2 ' and sweep >= -1e-9: sweep -= 2 * math.pi
                            steps = max(1, min(90, int(abs(sweep) * math.sqrt(max(radius, 0.1)) * 3)))
                            points = [(cx + radius * math.cos(begin + sweep * k / steps), cy + radius * math.sin(begin + sweep * k / steps)) for k in range(1, steps)] + points
                        ax, ay = clip(round((x + OFFSET) * 100)), clip(round((y + OFFSET) * 100))
                        for px, py in points:
                            bx, by = clip(round((px + OFFSET) * 100)), clip(round((py + OFFSET) * 100))
                            data.extend((ax, ay, bx, by, level, width, height, tag))
                            ax, ay = bx, by
                    x, y = nx, ny
                elif line.startswith('G92'):
                    for letter, value in WORD.findall(line):
                        if letter == 'E': e = float(value)
            elif head == ';':
                text = line[1:].strip()
                if text in ('LAYER_CHANGE', 'CHANGE_LAYER'):
                    recording = True
                    layers.append([0.0, len(data) // 8])
                elif text.startswith(('TYPE:', 'FEATURE:')):
                    feature = feature_id(text.partition(':')[2])
                    tag = feature | tool << 8
                elif text.startswith(('WIDTH:', 'LINE_WIDTH:')): width = clip(round(float(text.partition(':')[2]) * 100))
                elif text.startswith(('HEIGHT:', 'LAYER_HEIGHT:')): height = clip(round(float(text.partition(':')[2]) * 100))
                elif text.startswith(('Z:', 'Z_HEIGHT:')) and layers: layers[-1][0] = round(float(text.partition(':')[2]), 3)
                elif text == 'EXECUTABLE_BLOCK_END': break
            elif head == 'T' and line[1:3].strip().isdigit() and not line[3:4].isdigit():
                tool = min(int(line[1:3]), 31)
                tag = feature | tool << 8
            elif head == 'M':
                if line.startswith('M82'): absolute_e = True
                elif line.startswith('M83'): absolute_e = False
    count = len(data) // 8
    reduced = count > LIMIT
    if reduced:  # keep what is visible from outside
        import numpy as np
        rows = np.frombuffer(data, np.uint16).reshape(-1, 8)
        keep = ~np.isin(rows[:, 7] & 255, list(INNER))
        total = np.concatenate([[0], np.cumsum(keep)])
        layers = [[level, int(total[min(start, count)])] for level, start in layers]
        rows = rows[keep]
        if len(rows) > LIMIT * 2:
            cut = next((k for k, row in enumerate(layers) if row[1] > LIMIT * 2), len(layers))
            rows, layers = rows[:layers[cut - 1][1]], layers[:cut - 1]
        blob, count = rows.tobytes(), len(rows)
    else: blob = data.tobytes()
    header = json.dumps({'count': count, 'layers': layers, 'features': FEATURES, 'offset': OFFSET, 'reduced': reduced}).encode()
    header += b' ' * (-(len(header) + 4) % 4)
    with open(target, 'wb') as out:
        out.write(len(header).to_bytes(4, 'little') + header + blob)
    tower = extent(blob, FEATURES.index('Prime tower'))
    return {**({'tower': tower} if tower else {}), 'segments': count, 'layers': len(layers), 'height': layers[-1][0] if layers else 0}
