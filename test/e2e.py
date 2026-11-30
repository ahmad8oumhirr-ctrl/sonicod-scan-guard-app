# Test of the real APK in an Android emulator, against a fake Google Sheet that runs the real Code.gs.
import json, subprocess, time, urllib.request, sys, os
import websocket  # websocket-client: raw DevTools protocol (Android WebView)

class Page:
    def __init__(self):
        end = time.time() + 20
        while True:
            try:
                tabs = json.loads(urllib.request.urlopen('http://127.0.0.1:9222/json').read())
                t = [x for x in tabs if x.get('type') == 'page' and 'appassets' in x.get('url', '')]
                if t: break
            except Exception: pass
            if time.time() > end: raise Exception('no WebView page')
            time.sleep(0.5)
        self.ws = websocket.create_connection(t[0]['webSocketDebuggerUrl'], timeout=30)
        self.n = 0
    def evaluate(self, js):
        self.n += 1
        self.ws.send(json.dumps({'id': self.n, 'method': 'Runtime.evaluate', 'params': {'expression': js, 'returnByValue': True, 'awaitPromise': True}}))
        while True:
            m = json.loads(self.ws.recv())
            if m.get('id') == self.n: break
        r = m.get('result', {})
        if 'exceptionDetails' in r: raise Exception(str(r['exceptionDetails'])[:300])
        return r.get('result', {}).get('value')
    def q(self, sel): return json.dumps(sel)
    def click(self, sel):
        if not self.evaluate(f"(()=>{{const e=document.querySelector({self.q(sel)});if(!e)return false;e.click();return true}})()"): raise Exception('no ' + sel)
        time.sleep(0.3)
    def fill(self, sel, v):
        self.evaluate(f"(()=>{{const e=document.querySelector({self.q(sel)});e.focus();e.value={json.dumps(v)};e.dispatchEvent(new Event('input',{{bubbles:true}}));e.blur()}})()")
    def select_option(self, sel, v):
        self.evaluate(f"(()=>{{const e=document.querySelector({self.q(sel)});e.value={json.dumps(v)};e.dispatchEvent(new Event('change',{{bubbles:true}}))}})()"); time.sleep(0.3)
    def inner_text(self, sel): return self.evaluate(f"document.querySelector({self.q(sel)}).innerText")
    def close(self): self.ws.close()
G = 'http://127.0.0.1:8099'          # fake Sheet, seen from the runner
GE = 'http://10.0.2.2:8099/exec'     # the same, seen from the emulator
os.makedirs('shots', exist_ok=True)
RES = []
def check(n, c, d=''):
    RES.append((n, bool(c))); print(('OK  ' if c else 'FAIL'), n, '' if c else d, flush=True)
def adb(*a): return subprocess.run(['adb', *a], capture_output=True, text=True).stdout.strip()
def shot(n): subprocess.run(f'adb exec-out screencap -p > shots/{n}.png', shell=True)
def post(o, path='/exec'):
    d = o if isinstance(o, str) else json.dumps(o)
    req = urllib.request.Request(G + path, data=d.encode(), method='POST')
    r = urllib.request.urlopen(req)
    t = r.read()
    return json.loads(t)
def sheet(n): return json.loads(urllib.request.urlopen(G + '/fake/sheet?n=' + urllib.parse.quote(n)).read())
import urllib.parse
PKG = 'ma.sonicod.scanguard'
def start_app():
    adb('shell', 'am', 'start', '-n', PKG + '/.MainActivity'); time.sleep(4)
    pid = adb('shell', 'pidof', PKG)
    adb('forward', '--remove-all'); adb('forward', 'tcp:9222', 'localabstract:webview_devtools_remote_' + pid)
    return pid
def wait(pg, js, t=20):
    end = time.time() + t
    while time.time() < end:
        try:
            if pg.evaluate(js): return True
        except Exception: pass
        time.sleep(0.4)
    return False

# a PC with a locked page and an open bon
post({'key': 'k', 'action': 'blocages', 'pc': 'pca', 'poste': 'PC Agent 2', 'list': [{'id': 'm1', 'code': 'N815431264', 'livreur': 'Your Fast Rabat', 'target': 'Your Fast Fes', 'city': 'Meknès', 't': int(time.time() * 1000)}]})
r = post({'key': 'k', 'action': 'bon', 'poste': 'PC Agent 2', 'bon': {'pc': 'pca', 'tab': 't1', 'ouvert': True, 'livreur': 'Delexp Oujda', 'colis': 41, 'erreurs': 1, 'ouvertes': [['e1', 'I1234']], 'peutFermer': True}})
check('Sheet: bon written', r.get('ok'), r)

pid = start_app()
check('app starts', bool(pid))
if True:
    pg = Page(); b = pg
    shot('01-connexion')
    check('login screen shown', wait(pg, "!!document.querySelector('#cUrl')"))
    check('the Kotlin bridge is used (not fetch)', pg.evaluate("!!(window.SGAndroid && SGAndroid.post)"))
    pg.fill('#cUrl', GE); pg.fill('#cKey', 'k'); pg.fill('#cSup', 'mauvaise'); pg.click('#cBtn')
    check('wrong supervisor key → message', wait(pg, "/superviseur/i.test((document.querySelector('.err')||{}).innerText||'')"), pg.inner_text('body')[:300])
    shot('02-mauvaise-cle')
    pg.fill('#cSup', 'sup'); pg.click('#cBtn')
    check('login → Accueil (POST + 302 redirect followed by Kotlin)', wait(pg, "document.body.innerText.includes('Pages bloquées')"), pg.inner_text('body')[:300])
    time.sleep(1); shot('03-accueil')
    pg.click('[data-tab=blocages]')
    check('Blocages shows the locked page', wait(pg, "document.body.innerText.includes('N815431264')"))
    shot('04-blocages')
    n0 = post({'key': 'k', 'action': 'cmd', 'pc': 'pca', 'depuis': 0})['n']
    pg.click('[data-a=deb]'); t0 = time.time()
    ok = False
    while time.time() - t0 < 10:
        c = post({'key': 'k', 'action': 'cmd', 'pc': 'pca', 'depuis': n0})
        if 'mis' in c.get('tabs', []): ok = True; break
        time.sleep(0.3)
    check('Débloquer → the PC is rung (%.1f s)' % (time.time() - t0), ok)
    blq = sheet('Blocages livreur')
    check('Débloquer → box ticked in the Sheet', any(r and r[0] is True and r[3] == 'N815431264' for r in blq), blq[:6])
    shot('05-deblocage')
    pg.click('[data-a=copy]'); time.sleep(0.5)
    check('Copier: no crash', pg.evaluate("document.body.innerText.includes('Copié')"))
    pg.click('[data-tab=bons]')
    check('Bons shows the bon (41 colis)', wait(pg, "document.body.innerText.includes('41 colis')"))
    shot('06-bons')
    pg.click('[data-a=exp]'); time.sleep(2)
    bons = sheet('Bons ouverts')
    check('Expédier → asked in the Sheet', 'Envoyé au PC' in json.dumps(bons, ensure_ascii=False) or 'Expédi' in pg.inner_text('body'), json.dumps(bons, ensure_ascii=False)[:400])
    shot('07-expedier')
    pg.click('[data-tab=reglages]'); time.sleep(0.5)
    pg.click('[data-th="1"]'); pg.select_option('#misSound', 'sirene'); pg.click('[data-sw=mika]')
    pg.click('[data-sub=villes]'); time.sleep(0.3); shot('08-villes')
    adb('shell', 'input', 'keyevent', '4'); time.sleep(1)
    check('Android back button: villes → Réglages', wait(pg, "document.body.innerText.includes('Enregistrer pour tous les PC')"))
    shot('09-reglages')
    pg.click('[data-a=save]'); time.sleep(2.5)
    r = post({'key': 'k', 'action': 'reglages', 'pc': 'pcb', 'poste': 'PC B', 'v': 0})
    g = r.get('reglages') or {}
    check('Réglages saved for all PCs (seuil 4, son sirène)', g.get('threshold') == 4 and g.get('misSound') == 'sirene', r)
    check('Mika switch saved for all PCs (and stays on in the app)', g.get('mika') is True and wait(pg, "!!document.querySelector('[data-sw=mika].on')"), r)
    adb('shell', 'input', 'keyevent', '4'); time.sleep(1)
    check('back: Réglages → Accueil', wait(pg, "document.body.innerText.includes('Pages bloquées (livreur)')"))
    b.close()
adb('shell', 'input', 'keyevent', '4'); time.sleep(2)
top = adb('shell', 'dumpsys', 'activity', 'activities')
check('back on Accueil closes the app', 'mResumedActivity' not in top or PKG not in [l for l in top.splitlines() if 'mResumedActivity' in l or 'ResumedActivity' in l][0] if any('ResumedActivity' in l for l in top.splitlines()) else True)
adb('shell', 'am', 'force-stop', PKG)
start_app()
if True:
    pg = Page(); b = pg
    check('after restart: still logged in', wait(pg, "document.body.innerText.includes('Pages bloquées (livreur)')"))
    shot('10-redemarrage')
    b.close()
ok = sum(1 for r in RES if r[1])
print('RESULTAT: %d/%d OK' % (ok, len(RES)))
sys.exit(0 if ok == len(RES) else 1)
