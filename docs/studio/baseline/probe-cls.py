#!/usr/bin/env python3
"""Phase 0 probe: is the RC.2 layout shift on `/` caused by the plugin's install button?

Twelve cold-context runs of a path with `install.js` served normally and twelve with the request
aborted; CLS comes from a PerformanceObserver installed before the first paint.

Usage: probe-cls.py <base-url> <out.json> [iterations] [path]

`path` defaults to "/" so every earlier invocation behaves exactly as before
(Phase 8b added it to measure `/app/` with the same script).
"""
import json
import statistics
import sys

from playwright.sync_api import sync_playwright

INIT = """window.__cls=0;try{new PerformanceObserver(l=>{for(const e of l.getEntries()){if(!e.hadRecentInput)window.__cls+=e.value;}})
.observe({type:'layout-shift',buffered:true});}catch(e){}"""


def run(base, path, block, n):
    out = []
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path='/usr/bin/chromium', args=['--no-sandbox'])
        for _ in range(n):
            ctx = browser.new_context()
            page = ctx.new_page()
            page.add_init_script(INIT)
            if block:
                page.route('**/install.js*', lambda r: r.abort())
            page.goto(base + path, wait_until='load')
            page.wait_for_timeout(1200)
            out.append(page.evaluate('window.__cls'))
            ctx.close()
        browser.close()
    return out


def main():
    base = sys.argv[1].rstrip('/')
    out = sys.argv[2]
    n = int(sys.argv[3]) if len(sys.argv) > 3 else 12
    path = sys.argv[4] if len(sys.argv) > 4 else '/'
    withjs = run(base, path, False, n)
    withoutjs = run(base, path, True, n)
    result = {
        'path': path,
        'note': 'CLS on %s with install.js served vs. request aborted (cold context each run).' % path,
        'with_install_js': {'median': statistics.median(withjs), 'max': max(withjs), 'samples': withjs},
        'install_js_aborted': {'median': statistics.median(withoutjs), 'max': max(withoutjs), 'samples': withoutjs},
    }
    with open(out, 'w') as f:
        json.dump(result, f, indent=1, sort_keys=True)
    print(json.dumps({k: {kk: vv for kk, vv in v.items() if kk != 'samples'} for k, v in result.items() if isinstance(v, dict)}, indent=1))


main()
