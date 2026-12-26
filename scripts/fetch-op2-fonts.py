#!/usr/bin/env python3
"""Fetch the ourplaylist v2 Random font faces (Latin woff2 subsets + licence) from Google Fonts.

Usage: python3 scripts/fetch-op2-fonts.py   (writes public/fonts/<File>.woff2 and <Base>-OFL.txt / -LICENSE.txt)
The list must match OP2_ELEGANT_FONTS in src/utils/op2Fonts.ts (id, file). Existing files are kept.
"""
import json, os, re, sys, urllib.request

UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36'
ROOT = os.path.join(os.path.dirname(__file__), '..', 'public', 'fonts')

# (file stem, Google family, css2 axis spec, google/fonts repo dir)
FONTS = [
    ('AlexBrush-Regular', 'Alex Brush', '', 'alexbrush'),
    ('PinyonScript-Regular', 'Pinyon Script', '', 'pinyonscript'),
    ('Tangerine-Bold', 'Tangerine', ':wght@700', 'tangerine'),
    ('Sacramento-Regular', 'Sacramento', '', 'sacramento'),
    ('DancingScript-SemiBold', 'Dancing Script', ':wght@600', 'dancingscript'),
    ('Satisfy-Regular', 'Satisfy', '', 'satisfy'),
    ('KaushanScript-Regular', 'Kaushan Script', '', 'kaushanscript'),
    ('MrsSaintDelafield-Regular', 'Mrs Saint Delafield', '', 'mrssaintdelafield'),
    ('MonsieurLaDoulaise-Regular', 'Monsieur La Doulaise', '', 'monsieurladoulaise'),
    ('RougeScript-Regular', 'Rouge Script', '', 'rougescript'),
    ('HerrVonMuellerhoff-Regular', 'Herr Von Muellerhoff', '', 'herrvonmuellerhoff'),
    ('PetitFormalScript-Regular', 'Petit Formal Script', '', 'petitformalscript'),
    ('EuphoriaScript-Regular', 'Euphoria Script', '', 'euphoriascript'),
    ('Arizonia-Regular', 'Arizonia', '', 'arizonia'),
    ('Pacifico-Regular', 'Pacifico', '', 'pacifico'),
    ('Yellowtail-Regular', 'Yellowtail', '', 'yellowtail'),
    ('Cookie-Regular', 'Cookie', '', 'cookie'),
    ('HomemadeApple-Regular', 'Homemade Apple', '', 'homemadeapple'),
    ('BodoniModa-MediumItalic', 'Bodoni Moda', ':ital,wght@1,500', 'bodonimoda'),
    ('DMSerifDisplay-Italic', 'DM Serif Display', ':ital@1', 'dmserifdisplay'),
    ('LibreBaskerville-Italic', 'Libre Baskerville', ':ital@1', 'librebaskerville'),
    ('Lora-MediumItalic', 'Lora', ':ital,wght@1,500', 'lora'),
    ('EBGaramond-MediumItalic', 'EB Garamond', ':ital,wght@1,500', 'ebgaramond'),
    ('Fraunces-SemiBoldItalic', 'Fraunces', ':ital,wght@1,600', 'fraunces'),
    ('InstrumentSerif-Italic', 'Instrument Serif', ':ital@1', 'instrumentserif'),
    ('CrimsonPro-MediumItalic', 'Crimson Pro', ':ital,wght@1,500', 'crimsonpro'),
    ('Spectral-MediumItalic', 'Spectral', ':ital,wght@1,500', 'spectral'),
    ('Newsreader-MediumItalic', 'Newsreader', ':ital,wght@1,500', 'newsreader'),
    ('Cardo-Italic', 'Cardo', ':ital@1', 'cardo'),
    ('SortsMillGoudy-Italic', 'Sorts Mill Goudy', ':ital@1', 'sortsmillgoudy'),
    ('Cinzel-SemiBold', 'Cinzel', ':wght@600', 'cinzel'),
    ('CinzelDecorative-Bold', 'Cinzel Decorative', ':wght@700', 'cinzeldecorative'),
    ('Prata-Regular', 'Prata', '', 'prata'),
    ('Marcellus-Regular', 'Marcellus', '', 'marcellus'),
    ('Italiana-Regular', 'Italiana', '', 'italiana'),
    ('Bellefair-Regular', 'Bellefair', '', 'bellefair'),
    ('GildaDisplay-Regular', 'Gilda Display', '', 'gildadisplay'),
    ('AbrilFatface-Regular', 'Abril Fatface', '', 'abrilfatface'),
    ('YesevaOne-Regular', 'Yeseva One', '', 'yesevaone'),
    ('RozhaOne-Regular', 'Rozha One', '', 'rozhaone'),
    ('Gloock-Regular', 'Gloock', '', 'gloock'),
    ('Forum-Regular', 'Forum', '', 'forum'),
    ('PoiretOne-Regular', 'Poiret One', '', 'poiretone'),
    ('Limelight-Regular', 'Limelight', '', 'limelight'),
]


def get(url, ua=True):
    req = urllib.request.Request(url, headers={'User-Agent': UA} if ua else {})
    with urllib.request.urlopen(req, timeout=60) as r:
        return r.read()


def main():
    report = []
    for stem, fam, axis, repo in FONTS:
        out = os.path.join(ROOT, stem + '.woff2')
        base = stem.split('-')[0]
        if not os.path.exists(out):
            css = get('https://fonts.googleapis.com/css2?family=' + fam.replace(' ', '+') + axis + '&display=swap').decode()
            m = re.search(r"/\* latin \*/\s*@font-face\s*\{[^}]*?url\((https://[^)]+\.woff2)\)", css)
            if not m:
                print('NO LATIN', fam, file=sys.stderr)
                continue
            open(out, 'wb').write(get(m.group(1)))
        lic = None
        for kind, name in (('ofl', 'OFL.txt'), ('apache', 'LICENSE.txt')):
            for suffix in ((f'-OFL.txt',) if kind == 'ofl' else ('-LICENSE.txt',)):
                p = os.path.join(ROOT, base + suffix)
                if os.path.exists(p):
                    lic = (kind, p)
                    break
            if lic:
                break
            try:
                txt = get(f'https://raw.githubusercontent.com/google/fonts/main/{kind}/{repo}/{name}', ua=False)
                p = os.path.join(ROOT, base + ('-OFL.txt' if kind == 'ofl' else '-LICENSE.txt'))
                open(p, 'wb').write(txt)
                lic = (kind, p)
                break
            except Exception:
                pass
        report.append({'file': stem + '.woff2', 'bytes': os.path.getsize(out), 'license': lic[0] if lic else None})
    print(json.dumps(report, indent=1))
    print('total bytes', sum(r['bytes'] for r in report))


if __name__ == '__main__':
    main()
