"""Builds the offline map cells, airport list and airline list bundled with the app.
Sources: Natural Earth 10m (public domain), GeoNames via all-the-cities (CC BY),
OurAirports (public domain), vradarserver/standing-data (CC0).
Usage: python3 build_data.py <source_dir> <app/data dir>"""
import csv, json, math, os, sys
from collections import defaultdict
from shapely.geometry import shape, box
from shapely.strtree import STRtree
from shapely.validation import make_valid
S, O = sys.argv[1:3]; Q = 500; C = 10
def geoms(name, keep=lambda p: True):
    out = []
    for f in json.load(open(f'{S}/ne_{name}.json'))['features']:
        if f['geometry'] and keep({k.lower(): v for k, v in f['properties'].items()}):
            g = shape(f['geometry'])
            if not g.is_valid: g = make_valid(g)
            out += list(getattr(g, 'geoms', [g]))
    return out
def enc(coords):
    r, px, py = [], 0, 0
    for i, (x, y, *_) in enumerate(coords):
        x, y = round(x*Q), round(y*Q)
        if i and x == px and y == py: continue
        r += [x-px, y-py]; px, py = x, y
    return r
def parts(g):
    if g.is_empty: return
    if g.geom_type == 'Polygon':
        yield [enc(g.exterior.coords)] + [enc(i.coords) for i in g.interiors]
    elif g.geom_type == 'LineString': yield enc(g.coords)
    elif hasattr(g, 'geoms'):
        for s in g.geoms: yield from parts(s)
cells = defaultdict(dict)
LAY = {'land':('land',.002), 'lakes':('lakes',.002), 'urban':('urban_areas',.003),
       'rivers':('rivers_lake_centerlines',.002), 'border':('admin_0_boundary_lines_land',.002),
       'adm1':('admin_1_states_provinces_lines',.004)}
for key, (name, tol) in LAY.items():
    gs = geoms(name); tree = STRtree(gs)
    for lon in range(-180, 180, C):
        for lat in range(-90, 90, C):
            b = box(lon, lat, lon+C, lat+C); res = []
            for i in tree.query(b):
                g = gs[i].intersection(b).simplify(tol)
                poly = key in ('land','lakes','urban')
                for p in parts(g):
                    if poly and not isinstance(p[0], list): continue
                    if not poly and isinstance(p[0], list): continue
                    if len(p[0] if poly else p) >= (6 if poly else 4): res.append(p)
            if res: cells[(lon,lat)][key] = res
for n, x, y, p in json.load(open(f'{S}/cities.json')):
    k = (math.floor(x/C)*C, math.floor(y/C)*C)
    cells[k].setdefault('cities', []).append([n, x, y, p])
total = 0; files = defaultdict(list)
for (lon, lat), d in cells.items():
    if 'cities' in d: d['cities'].sort(key=lambda c: -c[3])
    s = f'MAPCELL("{lon}_{lat}",' + json.dumps(d, separators=(',',':'), ensure_ascii=False) + ');'
    files[math.floor(lon/30)*30, math.floor(lat/30)*30].append(s); total += len(s)
for (lon, lat), v in files.items(): open(f'{O}/map/{lon}_{lat}.js', 'w', encoding='utf-8').write('\n'.join(v))
print('cells', len(cells), 'bytes', total)
json_index = sorted(f'{a}_{b}' for a, b in cells)
rw = defaultdict(list)
for r in csv.DictReader(open(f'{S}/runways.csv', encoding='utf-8')):
    try:
        if r['closed'] != '1': rw[r['airport_ident']].append([round(float(r[k]),4) for k in ('le_longitude_deg','le_latitude_deg','he_longitude_deg','he_latitude_deg')])
    except ValueError: pass
ap = []; codes = {}
for r in csv.DictReader(open(f'{S}/airports.csv', encoding='utf-8')):
    if r['type'] not in ('large_airport','medium_airport','small_airport'): continue
    icao = r.get('icao_code') or r['ident']; iata = r['iata_code']
    if len(icao) != 4 or not iata: continue
    codes[icao] = [iata, r['municipality'] or r['name']]
    if r['scheduled_service'] == 'yes' and r['type'] != 'small_airport':
        ap.append([icao, iata, r['name'], r['municipality'], r['iso_country'], round(float(r['latitude_deg']),4),
                   round(float(r['longitude_deg']),4), int(r['elevation_ft'] or 0), rw.get(r['ident'], [])])
al = {}
for r in csv.DictReader(open(f'{S}/sd/airlines/schema-01/airlines.csv', encoding='utf-8-sig')):
    if len(r['ICAO']) == 3: al[r['ICAO']] = [r['Name'], r['IATA']]
def w(n, v):
    s = f'window.{n}=' + json.dumps(v, separators=(',',':'), ensure_ascii=False) + ';'
    open(f'{O}/{n.lower()}.js','w',encoding='utf-8').write(s); print(n, len(v), len(s))
w('MAPINDEX', json_index); w('AIRPORTS', ap); w('PLACES', codes); w('AIRLINES', al)
