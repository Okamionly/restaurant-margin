# -*- coding: utf-8 -*-
"""Convertit recettes.txt (rédigé par RestauMargin) en recettes.json, en alignant chaque ingrédient sur ingredients.json.
Usage : python -I build_recettes.py recettes.txt ingredients.json recettes.json"""
import sys, re, json, unicodedata
SRC, ING, OUT = sys.argv[1:4]
def norm(s):
    s = s.lower().replace('œ', 'oe').replace('æ', 'ae')
    s = ''.join(c for c in unicodedata.normalize('NFD', s) if unicodedata.category(c) != 'Mn')
    s = re.sub(r"[^a-z0-9%]+", ' ', s).strip()
    return ' '.join(w[:-1] if len(w) > 3 and w.endswith(('s', 'x')) and not w.endswith('ss') else w for w in s.split())
ings = json.load(open(ING, encoding='utf-8'))['ingredients']
idx = {}
for o in ings:
    idx.setdefault(norm(o['n']), o['n'])
for o in ings:
    for s in o.get('s', []): idx.setdefault(norm(s), o['n'])
CAT = {'E': 'Entrée', 'P': 'Plat', 'D': 'Dessert', 'S': 'Sauce & base'}
UNITS = {'g', 'kg', 'cl', 'ml', 'L', 'pièce', 'botte', 'cs', 'cc', 'pincée'}
SAISONS = {'printemps', 'ete', 'automne', 'hiver'}
out, errs, noms = [], [], set()
for ln, line in enumerate(open(SRC, encoding='utf-8'), 1):
    line = line.strip()
    if not line or line.startswith('#'): continue
    parts = [p.strip() for p in line.split(' @ ')]
    if len(parts) != 7: errs.append(f'L{ln}: {len(parts)} champs'); continue
    nom, cat, por, temps, sais, ingr, etapes = parts
    if norm(nom) in noms: errs.append(f'L{ln}: doublon {nom}')
    noms.add(norm(nom))
    prep, cuis = (int(x) for x in temps.split('/'))
    saisons = sorted(SAISONS) if sais == 'toute' else sais.split(',')
    assert all(s in SAISONS for s in saisons), (ln, sais)
    items = []
    for it in ingr.split(';'):
        it = it.strip()
        m = re.match(r"^(.+):([\d.]+) (\S+)$", it)
        if not m: errs.append(f'L{ln}: ingrédient illisible « {it} »'); continue
        n, q, u = m.group(1).strip(), float(m.group(2)), m.group(3)
        if u not in UNITS: errs.append(f'L{ln}: unité {u}')
        c = idx.get(norm(n))
        if not c: errs.append(f'L{ln} {nom}: inconnu « {n} »'); continue
        items.append({'n': c, 'q': int(q) if q == int(q) else q, 'u': u})
    out.append({'id': re.sub(r'[^a-z0-9]+', '-', norm(nom)).strip('-'), 'nom': nom, 'cat': CAT[cat], 'p': int(por),
                'prep': prep, 'cuis': cuis, 'saisons': saisons, 'ing': items, 'etapes': [e.strip() for e in etapes.split(' / ')]})
print('\n'.join(errs) or 'OK')
import collections
print(len(out), collections.Counter(r['cat'] for r in out))
doc = {'source': 'Recettes rédigées par RestauMargin (listes d’ingrédients factuelles et étapes courtes originales).',
       'cles': {'p': 'portions', 'prep': 'préparation (min)', 'cuis': 'cuisson (min)', 'ing': 'ingrédients {n: nom ingredients.json, q: quantité, u: unité}'},
       'recettes': out}
json.dump(doc, open(OUT, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
