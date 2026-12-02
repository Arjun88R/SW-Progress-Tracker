import json, sys
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright
root=Path(sys.argv[1] if len(sys.argv)>1 else Path(__file__).resolve().parents[1])
fixture_path=root/'examples/tracker.json'
if not fixture_path.is_file(): fixture_path=root.parent/'examples/tracker.json'
fixture=json.loads(fixture_path.read_text())
def setup(browser, mobile=False):
    context=browser.new_context(viewport={'width':390 if mobile else 1200,'height':844 if mobile else 800},has_touch=mobile,is_mobile=mobile)
    page=context.new_page()
    errors=[]
    page.on('pageerror',lambda e: errors.append(str(e)))
    def route(r):
        path=urlparse(r.request.url).path
        if path.endswith('/api/tracker'): return r.fulfill(json={'data':fixture,'revision':'test'})
        if path.endswith('/api/revision'): return r.fulfill(json={'revision':'test'})
        file=root/'web'/path.lstrip('/')
        if file.is_file(): return r.fulfill(path=str(file),content_type='text/javascript' if file.suffix in ('.mjs','.js') else None)
        r.fulfill(status=404,body='not found')
    page.route('https://tracker.test/**',route)
    page.goto('https://tracker.test/index.html')
    page.locator('.graph-node').first.wait_for()
    assert page.locator('#save').is_disabled()
    return context,page,errors
def scale(p): return p.locator('#graph').evaluate('(s)=>s.getBoundingClientRect().width/s.viewBox.baseVal.width')
def pos(p): return p.locator('.graph-scroll').evaluate('(s)=>[s.scrollLeft,s.scrollTop]')
def center(p): 
    b=p.locator('.graph-scroll').bounding_box()
    return round(b['x']+b['width']/2),round(b['y']+min(b['height']/2,250))
def zoom_max(p):
    p.locator('#actual-size').click()
    for _ in range(4): p.locator('#zoom-in').click()
    p.locator('.graph-scroll').evaluate('(s)=>{s.scrollLeft=(s.scrollWidth-s.clientWidth)/2;s.scrollTop=(s.scrollHeight-s.clientHeight)/2}')
with sync_playwright() as pw:
    browser=pw.chromium.launch(headless=True)
    ctx,p,errors=setup(browser)
    x,y=center(p)
    p.mouse.move(x,y); old=scale(p); p.mouse.wheel(0,-320);p.wait_for_timeout(150)
    assert scale(p)>old,('wheel in',old,scale(p))
    p.mouse.wheel(0,220);p.wait_for_timeout(150);assert scale(p)<old*1.6
    zoom_max(p);x,y=center(p);old=pos(p)
    p.mouse.move(x,y);p.mouse.down(button='middle');p.mouse.move(x-80,y-55,steps=5);p.mouse.up(button='middle')
    new=pos(p);assert new[0]>old[0] or new[1]>old[1],('middle pan',old,new)
    assert not p.locator('.graph-scroll').evaluate('(s)=>s.classList.contains("panning")')
    assert p.locator('#save').is_disabled() and not errors,errors
    p.locator('#fit-graph').click();p.locator('.graph-node').first.click();assert p.locator('.graph-node.selected').count()==1
    print('PASS desktop wheel, middle drag, release, selection and no dirty layout',flush=True)
    ctx.close()
    ctx,p,errors=setup(browser,True)
    cdp=ctx.new_cdp_session(p)
    def touch(kind,points):
        cdp.send('Input.dispatchTouchEvent',{'type':kind,'touchPoints':[{'x':x,'y':y,'id':i} for i,x,y in points]})
    x,y=center(p);old=scale(p)
    touch('touchStart',[(1,x-35,y),(2,x+35,y)])
    touch('touchMove',[(1,x-80,y),(2,x+80,y)])
    touch('touchEnd',[]);p.wait_for_timeout(150)
    assert scale(p)>old,('pinch out',old,scale(p))
    old=scale(p);touch('touchStart',[(1,x-80,y),(2,x+80,y)])
    touch('touchMove',[(1,x-35,y),(2,x+35,y)])
    touch('touchEnd',[]);p.wait_for_timeout(150);assert scale(p)<old
    zoom_max(p);x,y=center(p);old=pos(p)
    touch('touchStart',[(1,x,y)]);touch('touchMove',[(1,x-70,y-50)]);touch('touchEnd',[]);p.wait_for_timeout(150)
    new=pos(p);assert new[0]>old[0] or new[1]>old[1],('touch pan',old,new)
    assert p.locator('#save').is_disabled() and not errors,errors
    p.locator('#fit-graph').click()
    node=p.locator('.graph-node').first;node.scroll_into_view_if_needed();node.tap()
    assert p.locator('.graph-node.selected').count()==1
    assert p.locator('#save').is_disabled() and not errors,errors
    print('PASS mobile emulation: pinch in/out, one-finger pan, node tap and no dirty layout',flush=True)
    ctx.close();browser.close()

