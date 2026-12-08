import json, glob, sys
review = '--public' not in sys.argv
book = json.load(open('recipes.json'))
labels = json.load(open('labels.json'))
videos = {}
videos.update(json.load(open('videos.json')))
for v in videos.values():
    v.setdefault('start', 0); v.setdefault('short', False)
t = open('template.html').read()
j = lambda o: json.dumps(o, ensure_ascii=False).replace('</', '<\\/')
t = (t.replace('/*BOOK*/null', j(book)).replace('/*VIDEOS*/{}', j(videos))
      .replace('/*LABELS*/{}', j(labels)).replace('/*REVIEW*/true', 'true' if review else 'false')
      .replace('<!--ROBOTS-->', '<meta name="robots" content="noindex">' if review else '<link rel="canonical" href="https://webbpageventura.co.uk/neuro-spicy-cookbook/">'))
# Static copy of the cover (title, foreword, recipe list) inside #app, so search
# engines and AI crawlers that don't run JavaScript still see the page's H1, text
# and recipe links. The page script replaces it as soon as it runs, so visitors
# see exactly what they saw before. Keep in step with cover() in template.html.
from html import escape as esc
order = ['Basics', 'Breakfast', 'Sauces', 'Rice & Curries', 'Mince', 'Weekend']
recs = sorted(book['recipes'], key=lambda r: order.index(r['category']) if r['category'] in order else -1)
fw = book.get('foreword')
static = ('<main class="wrap cover">\n    <h1>The Neuro Spicy Cookbook</h1>\n'
          '    <p class="lede">The family recipes, written the way OG actually cooks them. Tap any step number to watch how it\'s done.</p>\n')
if fw:
    static += ('    <section class="foreword" aria-labelledby="fw"><h2 id="fw">%s</h2>%s<p class="sign">%s</p></section>\n'
               % (esc(fw['title']), ''.join('<p>%s</p>' % esc(p) for p in fw['paragraphs']), esc(fw['sign'])))
static += '    <nav class="contents" aria-label="Recipes">'
for c in order:
    rs = [r for r in recs if r['category'] == c]
    if rs:
        static += ('\n      <section><h2>%s</h2><ul>%s</ul></section>' % (esc(c), ''.join(
            '<li><a href="#/%s">%s<small>%s</small></a></li>' % (esc(r['id']), esc(r['name']), esc(r['blurb'])) for r in rs)))
static += ('\n    </nav>\n  </main>\n  <footer class="wrap"><a href="the-neuro-spicy-cookbook.pdf">Download the printable book (PDF)</a>. '
           'Every step has a QR code that opens its video here. Videos belong to their creators and play from YouTube.</footer>')
assert t.count('<div id="app"></div>') == 1
t = t.replace('<div id="app"></div>', '<div id="app">' + static + '</div>')
out = '../index.html'
open(out, 'w').write(t)
missing = sorted({x for r in book['recipes'] for s in r['steps'] for x in s['tech'] if not (videos.get(x) or {}).get('id')})
print(out, '| videos:', len(videos), '| techniques without a video:', len(missing), missing[:10])
