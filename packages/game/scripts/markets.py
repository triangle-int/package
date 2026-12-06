"""Builds src/markets.json: where the game's markets stand, at real places.

Markets go where people really trade: OpenStreetMap marketplaces
(amenity=marketplace) and shopping malls (shop=mall), picked near each city's
centre. A city gets about one market per 300k people (1 to 6); a city with no
fitting place in OSM gets one at its centre. Data (c) OpenStreetMap
contributors, ODbL.

Row: [name, lat, lng, cityId], cityId is the row index in cities.json.

    python3 packages/game/scripts/markets.py packages/game/src/cities.json packages/game/src/markets.json
    (fetches from the Overpass API; pass --osm FILE.csv to reuse a download)

    Only some cities (a small, fast download around them), with more markets each:
    python3 packages/game/scripts/markets.py --only 20 --max 12 packages/game/src/cities.json packages/game/src/markets.json
"""
import csv, io, json, math, sys, time, urllib.parse, urllib.request

MIRRORS = [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.private.coffee/api/interpreter',
    'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
]
# Russian-speaking countries keep the local name; elsewhere the English one is preferred.
LOCAL_NAMES = {'RU', 'BY', 'KZ', 'KG', 'UA', 'UZ', 'TJ', 'TM', 'AM', 'AZ', 'GE', 'MD'}
FIELDS = ['::type', '::id', '::lat', '::lon', 'name', 'name:en', 'name:ru', 'amenity', 'shop']


def overpass(selector):
    fields = ','.join(f if f.startswith('::') else '"%s"' % f for f in FIELDS)
    q = '[out:csv(%s;true;"\\t")][timeout:900][maxsize:1073741824];%s;out center;' % (fields, selector)
    body = urllib.parse.urlencode({'data': q}).encode()
    for attempt in range(12):
        url = MIRRORS[attempt % len(MIRRORS)]
        try:
            req = urllib.request.Request(url, data=body, headers={'User-Agent': 'package-game-markets/1.0'})
            with urllib.request.urlopen(req, timeout=2000) as r:
                text = r.read().decode('utf-8')
            if text.startswith('@type') or text.startswith('::type') or '\t' in text.split('\n', 1)[0]:
                print(selector, 'from', url, text.count('\n'), 'rows', file=sys.stderr)
                return text
            print('bad answer from', url, text[:200], file=sys.stderr)
        except Exception as e:
            print('failed', url, e, file=sys.stderr)
        time.sleep(min(300, 15 * 2 ** attempt))
    sys.exit('Overpass did not answer')


def rows(text):
    for x in csv.DictReader(io.StringIO(text), delimiter='\t'):
        try:
            yield {**x, 'lat': float(x['@lat']), 'lng': float(x['@lon'])}
        except (KeyError, ValueError):
            continue


def dist(a, b):
    p1, p2 = math.radians(a[0]), math.radians(b[0])
    dp, dl = p2 - p1, math.radians(b[1] - a[1])
    h = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * 6371000 * math.asin(math.sqrt(h))


def city_radius(pop):
    return min(40, max(10, 5 + 3 * math.sqrt(pop / 100000))) * 1000


def clean(s):
    for a, b in (('–', '-'), ('—', '-'), ('’', "'"), ('‘', "'"), ('«', '"'), ('»', '"'), ('“', '"'), ('”', '"'), ('№', 'No')):
        s = s.replace(a, b)
    return ' '.join(s.split())[:40]


def main():
    args = sys.argv[1:]
    osm = None
    if '--osm' in args:
        i = args.index('--osm')
        osm = open(args[i + 1], encoding='utf-8').read()
        del args[i:i + 2]
    only = None
    if '--only' in args:
        i = args.index('--only')
        only = {int(x) for x in args[i + 1].split(',')}
        del args[i:i + 2]
    most = 6
    if '--max' in args:
        i = args.index('--max')
        most = int(args[i + 1])
        del args[i:i + 2]
    cities_path, out = args
    cities = json.load(open(cities_path, encoding='utf-8'))
    area = ''
    if only:
        pts = [cities[c] for c in only]
        area = '(%f,%f,%f,%f)' % (min(p[2] for p in pts) - 0.6, min(p[3] for p in pts) - 0.9, max(p[2] for p in pts) + 0.6, max(p[3] for p in pts) + 0.9)
    if osm is None:
        osm = overpass('nwr["amenity"="marketplace"]["name"]' + area) + overpass('nwr["shop"="mall"]["name"]' + area).split('\n', 1)[1]
        open('/tmp/markets-osm.tsv', 'w', encoding='utf-8').write(osm)

    # Grid index (0.5 degree cells) so each city only looks at places near it.
    grid = {}
    for p in rows(osm):
        grid.setdefault((int(p['lat'] * 2), int(p['lng'] * 2)), []).append(p)

    taken = []  # (lat, lng) of every market so far, to keep neighbouring cities apart
    result = []
    for cid, (name, country, lat, lng, pop) in enumerate(cities):
        if only and cid not in only:
            continue
        want = max(1, min(most, round(pop / 300000)))
        reach = city_radius(pop) * 0.6
        spacing = max(1500, reach / 4)
        cands = []
        gy, gx = int(lat * 2), int(lng * 2)
        for dy in (-1, 0, 1):
            for dx in (-1, 0, 1):
                for p in grid.get((gy + dy, gx + dx), []):
                    d = dist((lat, lng), (p['lat'], p['lng']))
                    if d > reach:
                        continue
                    local = p.get('name', '').strip()
                    label = local if country in LOCAL_NAMES else (p.get('name:en') or '').strip() or local
                    if not label:
                        continue
                    weight = 1.0 if p.get('amenity') == 'marketplace' else 0.8
                    cands.append((weight * (1 - d / reach * 0.7), clean(label), p['lat'], p['lng']))
        cands.sort(key=lambda c: -c[0])
        picked = []
        for _, label, plat, plng in cands:
            if len(picked) >= want:
                break
            if any(dist((plat, plng), t) < spacing for t in [(m[1], m[2]) for m in picked]):
                continue
            if any(dist((plat, plng), t) < 800 for t in taken):
                continue
            picked.append([label, round(plat, 5), round(plng, 5), cid])
        if not picked and not any(dist((lat, lng), t) < 800 for t in taken):
            picked.append([clean('%s Central Market' % name), round(lat, 5), round(lng, 5), cid])
        taken += [(m[1], m[2]) for m in picked]
        result += picked

    with open(out, 'w', encoding='utf-8') as f:
        f.write('[' + ',\n'.join(json.dumps(r, ensure_ascii=False, separators=(',', ':')) for r in result) + ']\n')
    print(len(result), 'markets in', len(only or cities), 'cities', file=sys.stderr)


main()
