"""Builds src/airports.json from OurAirports (public domain).

Keeps large and medium airports with scheduled flights and an IATA code.
Row: [iata, name, city, country, lat, lng, large]; large airports first.

    curl -so /tmp/airports.csv https://davidmegginson.github.io/ourairports-data/airports.csv
    python3 packages/game/scripts/airports.py /tmp/airports.csv packages/game/src/airports.json
"""
import csv, json, sys
src, out = sys.argv[1], sys.argv[2]
rows = []
for x in csv.DictReader(open(src, encoding='utf-8')):
    if x['scheduled_service'] != 'yes' or not x['iata_code'] or x['type'] not in ('large_airport', 'medium_airport'):
        continue
    fix = lambda s: s.replace('–', '-').replace('—', '-').replace('’', "'").replace('‘', "'").strip()
    iata = {'UAFM': 'FRU'}.get(x['ident'], x['iata_code'])
    rows.append((0 if x['type'] == 'large_airport' else 1, [iata, fix(x['name']), fix(x['municipality']), x['iso_country'], round(float(x['latitude_deg']), 4), round(float(x['longitude_deg']), 4), 1 if x['type'] == 'large_airport' else 0]))
rows.sort(key=lambda r: r[0])
with open(out, 'w', encoding='utf-8') as f:
    f.write('[' + ',\n'.join(json.dumps(r[1], ensure_ascii=False, separators=(',', ':')) for r in rows) + ']\n')
print(len(rows), sum(1 for r in rows if r[0] == 0))
