import json
import re
import sys
import traceback
from datetime import datetime
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

if not __debug__:
    raise RuntimeError('Browser assertions must remain enabled')

def launch_chromium(playwright):
    # Block speculative non-local DNS lookups, including font preconnects.
    return playwright.chromium.launch(channel='chrome', headless=True, chromium_sandbox=True,
        args=['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost'])

def check_sandbox(browser):
    with browser.new_context(service_workers='block') as context:
        page = context.new_page()
        page.goto('chrome://sandbox')
        proof = page.locator('body').inner_text()
        assert re.search(r'Seccomp-BPF sandbox\s+Yes', proof, re.IGNORECASE), 'Chromium renderer seccomp sandbox unavailable'
        assert re.search(r'(?:PID namespaces|SUID sandbox|Namespace sandbox)\s+Yes', proof, re.IGNORECASE), 'Chromium renderer isolation unavailable'

if sys.argv[1:] == ['--preflight']:
    with sync_playwright() as playwright, launch_chromium(playwright) as browser:
        check_sandbox(browser)
        print(json.dumps({'sandbox': True, 'version': browser.version, 'appRun': False}))
    sys.exit(0)

config = json.load(sys.stdin)
origin = config['origin']
assert re.fullmatch(r'http://127\.0\.0\.1:\d+', origin), 'loopback fixture only'
assert all(email.endswith('@example.invalid') for email in config['owners'].values())

def wait_for_owner(page, owner):
    page.wait_for_function(
        """id => JSON.parse(localStorage.getItem('crewcheck_auth_user') || 'null')?.id === id""",
        arg=config['publicIds'][owner],
    )

def login(page, owner):
    page.goto(origin + '/login')
    page.get_by_placeholder('seu.email@exemplo.com').fill(config['owners'][owner])
    page.locator('input[autocomplete="current-password"]').fill(config['passwords'][owner])
    with page.expect_response(lambda resp: resp.url == origin + '/api/auth/login' and resp.request.method == 'POST') as pending:
        page.get_by_role('button', name=re.compile(r'^Entrar no CrewCheck(?:\s*→)?$')).click()
    assert pending.value.status == 200
    page.wait_for_url(re.compile(re.escape(origin) + r'/(?!login(?:$|\?)).*'))
    wait_for_owner(page, owner)
    assert page.evaluate('window.__CREWCHECK_BUILD__?.commit') == config['commit']

PDF = Path(__file__).resolve().parent / 'pdf'
CYCLE = '26/08/2026 a 01/09/2026'
AUG = '01/08/2026 a 31/08/2026'
SEP = '01/09/2026 a 30/09/2026'
FEB = '01/02/2026 a 28/02/2026'
ROSTER_POST = ('/api/rosters', '/api/platform/rosters/sync')
WRITES = {owner: {} for owner in config['owners']}
# Only the generated test roster fields pass back on the private child pipe.
# Do not forward requests, credentials, headers or file attachments to the log.
SUBMITTED = {owner: {} for owner in config['owners']}
CASES = {}
stage = 'init'
expect.set_options(timeout=18000)


def move(label):
    global stage
    stage = label


def passed(label):
    # Only locally defined case names reach the workflow log.
    assert re.fullmatch(r'[A-D]_[a-z_]+',label)
    print('BROWSER_PASS',label,file=sys.stderr,flush=True)


def contains(widget, *parts):
    expect(widget).to_be_visible()
    for part in parts:
        expect(widget).to_contain_text(part, use_inner_text=True)
    return ' '.join(widget.inner_text().split())


def money(widget, amount, *parts):
    text = contains(widget, 'R$ ' + amount, *parts)
    assert re.findall(r'R\$\s*([\d.]+,\d{2})', text) == [amount], 'unexpected subtotal or second money value'
    return text


def show_values(page):
    hidden = page.locator('.cc-financial-privacy-toggle[aria-pressed=true]:visible')
    if hidden.count():
        hidden.first.click()
        expect(hidden).to_have_count(0)


def open_page(context, owner, missing_rate=False):
    # Only local presentation settings and a fictitious rate input. No prepared
    # session, ledger, estimate or roster in localStorage or intercepted response.
    context.route('**/*', lambda route: route.continue_() if
                  route.request.url.startswith(origin + '/') else route.abort())
    context.add_init_script(script="""(() => {
      const owner = %s;
      localStorage.setItem('crewcheck_language','pt');
      localStorage.setItem('crewcheck:first-access-tour:v1434:disabled','1');
      sessionStorage.setItem('crewcheck:first-access-tour:v1434:session-seen','1');
      localStorage.setItem('crewcheck_demo_mode_seen','1');
      const order = ['summary','finance','next','limits','smart'];
      localStorage.setItem('crewcheck:home-layout:v1:'+owner,
        JSON.stringify({version:1,mode:'standard',order,visible:order}));
      if (%s) localStorage.setItem('crewcheck_financial_settings_v1:'+owner+':crewcheck_perdiem_rate_domestic','75');
    })()""" % (json.dumps(config['publicIds'][owner]), json.dumps(owner != 'C' and not missing_rate)))
    page = context.new_page()
    page.set_default_timeout(22000)
    date = '2026-02-25' if owner == 'C' else ('2027-06-17' if missing_rate else '2026-09-03')
    page.clock.set_fixed_time(datetime.fromisoformat(date+'T15:00:00+00:00'))
    reads, posts = [], []

    def observe(request):
        path = urlsplit(request.url).path
        if not path.startswith(('/api/rosters','/api/platform/rosters/sync')):
            return
        response = request.response()
        assert response
        if response.request.method == 'POST' and path in ROSTER_POST:
            posts.append(path)
        if response.status == 200 and response.request.method == 'GET' and path.startswith('/api/rosters'):
            # Store only the minimum witness before the next full navigation.
            # CDP cannot reliably return a response body after its document closed.
            data = response.json()
            if path == '/api/rosters':
                reads.append((path, [(r['id'], r['checksum']) for r in data['rosters']]))
            elif data.get('roster'):
                row = data['roster']
                reads.append((path, (row['id'],row['checksum'],bool(data['data']['roster']['days']))))

    page.on('requestfinished', observe)
    login(page, owner)
    page.locator('.cz-app:visible').wait_for()
    # This local schema has no published terms. Unexpected consent is a stop.
    expect(page.locator('.cc-terms-gate')).to_have_count(0)
    return page, reads, posts


def import_pdf(page, owner, number, period):
    move(owner+'_import_'+number)
    page.goto(origin+'/app?view=import')
    pdf = page.locator('.cz-app > input[type=file][accept="application/pdf,.pdf"]')
    expect(pdf).to_have_count(1)
    filename = 'fixture-'+number+'.pdf'
    pdf.set_input_files(PDF / filename)
    expect(page.locator('#cc-import-confirm-summary')).to_be_visible()
    activate = page.locator('.cc-import-confirm-activate')
    expect(activate).to_have_text('Ativar escala')
    def match(resp, path):
        return (resp.url == origin + path and resp.request.method == 'POST'
                and (resp.request.post_data_json.get('sourceFileName') or
                     resp.request.post_data_json.get('sourceName')) == filename)
    with page.expect_response(lambda resp: match(resp, ROSTER_POST[0])) as first, \
         page.expect_response(lambda resp: match(resp, ROSTER_POST[1])) as second:
        activate.click()
    for resp in [first.value, second.value]:
        assert resp.status == 200
        data = resp.json()
        assert data['ok'] is True and data['databasePrimary'] is True
        r = data['roster']
        assert '%04d-%02d' % (r['year'],r['month']) == period
        assert r['isActive'] and r['id'] and r['checksum']
        saved = {'id': r['id'], 'checksum': r['checksum']}
        assert WRITES[owner].setdefault(period, saved) == saved
        posted = resp.request.post_data_json['roster']
        fields = {k: posted[k] for k in ('year','month','crewId','days') if k in posted}
        assert json.dumps(SUBMITTED[owner].setdefault(period, fields)) == json.dumps(fields)
    page.wait_for_url(re.compile(re.escape(origin)+r'/result(?:[?#].*)?$'))
    page.locator('.cz-app[data-view=roster]').wait_for()
    expect(page.locator('.cc-import-confirm-activate')).to_have_count(0)


def utc_denied(page, posts):
    move('A_utc')
    page.goto(origin+'/app?view=import')
    before = len(posts)
    page.locator('.cz-app > input[type=file][accept="application/pdf,.pdf"]').set_input_files(PDF / 'fixture-04.pdf')
    page.get_by_text(re.compile('O relatório está em UTC.*Exporte novamente em LT')).first.wait_for()
    expect(page.locator('.cc-import-confirm-activate')).to_have_count(0)
    assert len(posts) == before  # late writes also fail the final server-side count
    passed('A_utc_rejected')


def home(page, owner, missing_rate=False):
    page.goto(origin+'/app?view=cockpit')
    card = page.locator('.cc-home-brl-estimate:visible')
    expect(card).to_have_count(1)
    expect(card).to_have_attribute('data-estimate-state',re.compile('.+'))
    show_values(page)
    if missing_rate:
        contains(card, 'Não calculável')
        assert 'R$' not in card.inner_text()
    elif owner=='A':
        text = money(card, '150,00', CYCLE, 'recebimento não confirmado')
        assert 'pendentes' not in text
    elif owner=='B':
        money(card, '75,00', CYCLE, 'Subtotal conhecido', 'Há dados pendentes')
    name = 'Salário' if owner=='C' else 'Diárias'
    page.locator('.cc-home-finance:visible button').filter(has_text=re.compile('^'+name)).first.click()
    page.locator('.cc-payment-overview[data-financial-screen="overview"]:visible').wait_for()
    show_values(page)


def payment(page, owner):
    hero = page.locator('.cc-payment-hero:visible')
    amount = '150,00' if owner=='A' else '75,00'
    text = money(hero, amount, CYCLE, 'Crédito previsto', '03/09/2026', 'recebimento não confirmado')
    assert ('parcial' in text.lower()) == (owner=='B')


def statement(page):
    page.locator('.cc-payment-overview:visible').get_by_role('button',name='Extrato',exact=True).click()
    page.locator('.cc-payment-overview[data-financial-screen=statement]:visible').wait_for()


def ready(page, dates):
    page.locator('.cc-payment-overview[data-financial-screen=statement]:visible').wait_for()
    show_values(page)
    contains(page.locator('.cc-financial-range[data-financial-content-ready=true]:visible [role=status]'),dates)
    expect(page.locator('.cc-financial-retry:visible')).to_have_count(0)


def subtotal(page, dates, amount, partial):
    ready(page, dates)
    row = page.locator('.cc-statement-summary:visible')
    text = money(row, amount, dates, 'recebimento não confirmado')
    assert ('parcial' in text.lower())==partial
    assert 'Crédito previsto' not in text


def run_allowance(page, owner, reload_check):
    incomplete = owner=='B'
    move(owner+'_home')
    home(page, owner)
    payment(page, owner)
    statement(page)
    move(owner+'_month')
    subtotal(page, SEP,'318,75',incomplete)
    if not incomplete:
        page.locator('[aria-label="Competência de referência"]:visible').select_option('2026-08')
        subtotal(page, AUG,'300,00',True)
    if reload_check:
        passed(owner+'_monthly')
    move(owner+'_week')
    page.locator('[aria-label="Filtro financeiro"]:visible').select_option('week')
    day = '2026-09-01' if incomplete else '2026-08-29'
    chosen = page.locator('[aria-label="Dia da semana de trabalho"]:visible')
    chosen.fill(day)
    amount = '75,00' if incomplete else '150,00'
    subtotal(page,CYCLE,amount,incomplete)
    if reload_check:
        passed(owner+'_week')
        move(owner+'_reload')
        page.reload()
        expect(chosen).to_have_value(day)
        subtotal(page,CYCLE,amount,incomplete)
        passed(owner+'_reload')
    if not incomplete:
        move(owner+'_other_week')
        chosen.fill('2026-08-08')
        subtotal(page,'05/08/2026 a 11/08/2026','75,00',False)
    page.locator('.cc-payment-overview:visible').get_by_role('button',name=re.compile('Voltar')).click()
    payment(page,owner)
    if reload_check:
        passed(owner+'_operating_cycle')


def km_detail(page):
    ready(page,FEB)
    panel=page.locator('[data-salary-km-estimate]:visible')
    money(panel,'301,29','2.673 km em linha reta','1 de 1 trecho','previsão parcial')
    rows=page.locator('[data-salary-items]:visible .cz-finance-row')
    expect(rows).to_have_count(1)
    money(rows.locator('b'),'301,29')
    details=rows.locator('details')
    if details.get_attribute('open') is None:
        details.locator('summary').click()
    text=contains(rows.locator('[data-estimated-km-bands]'),'Rateio estimado por duração')
    total,*bands=map(int,re.findall(r'(\d+) km',text))
    assert total==2673 and bands==[200,669,134,1670] and sum(bands)==total


def run_km(page, reload_check):
    move('C_km')
    home(page,'C')
    money(page.locator('[data-salary-km-estimate]:visible'),'301,29','1 de 1 trecho')
    statement(page)
    km_detail(page)
    if reload_check:
        passed('C_one_leg_four_bands')
        move('C_km_reload')
        page.reload()
        km_detail(page)
        passed('C_km_reload')


def verify_remote_reads(owner, reads):
    move(owner+'_server_restore')
    summaries = [rows for path, rows in reads if path=='/api/rosters']
    expected = {item['id']:item['checksum'] for item in WRITES[owner].values()}
    assert summaries
    for rows in summaries:
        assert len(rows)==len(expected)
        assert dict(rows)==expected
    detail = set()
    for path, witness in reads:
        if path=='/api/rosters':
            continue
        roster_id, checksum, nonempty = witness
        assert nonempty and expected[roster_id]==checksum
        if path=='/api/rosters/active':
            assert roster_id==list(expected)[-1]
        elif path=='/api/rosters/'+roster_id:
            detail.add(roster_id)
    assert detail == set(expected)


def run(browser):
    for owner,pdfs in {'A':[('01','2026-08'),('02','2026-09')],
                       'B':[('02','2026-09')], 'C':[('03','2026-02')]}.items():
        for fresh in (False,True):
            move(owner+('_second_login' if fresh else '_first_login'))
            with browser.new_context(locale='pt-BR',timezone_id='America/Sao_Paulo',service_workers='block') as ctx:
                page,reads,posts=open_page(ctx,owner)
                if not fresh:
                    for number,key in pdfs:
                        import_pdf(page,owner,number,key)
                    passed(owner+'_lt_writes')
                    if owner=='A':
                        utc_denied(page,posts)
                if owner=='C':
                    run_km(page,not fresh)
                else:
                    run_allowance(page,owner,not fresh)
                if fresh:
                    assert not posts
                    verify_remote_reads(owner,reads)
                    passed(owner+'_fresh_login')
                else:
                    assert len(posts)==2*len(pdfs)
        CASES[owner]=dict(reload=True,cleanLogin=True,verifiedMonths=len(pdfs))
    move('D_no_tariff')
    with browser.new_context(locale='pt-BR',timezone_id='America/Sao_Paulo',service_workers='block') as ctx:
        page,reads,posts=open_page(ctx,'D',missing_rate=True)
        import_pdf(page,'D','05','2027-06')
        home(page,'D',missing_rate=True)
        hero=page.locator('.cc-payment-hero:visible')
        text=contains(hero,'Tarifa nacional pendente','Previsão incompleta')
        assert 'R$' not in text and len(posts)==2
        statement(page)
        ready(page,'01/06/2027 a 30/06/2027')
        text=contains(page.locator('.cc-statement-summary:visible'),'Tarifa nacional pendente','Previsão incompleta')
        assert 'R$' not in text
        CASES['D']=dict(ratePending=True)
        passed('D_tariff_pending')


try:
    with sync_playwright() as pw, launch_chromium(pw) as browser:
        check_sandbox(browser)
        run(browser)
        print(json.dumps(dict(sandbox=True,browser=browser.version,writes=WRITES,submitted=SUBMITTED,cases=CASES,completed=True)))
except Exception as error:
    print('CHECK_FAILED',stage,type(error).__name__,next((f.lineno for f in reversed(traceback.extract_tb(error.__traceback__)) if f.filename==__file__),0),file=sys.stderr)
    sys.exit(1)
