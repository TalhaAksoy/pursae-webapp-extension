#!/usr/bin/env python3
"""Phase 0 performance baseline for the RC.2 public frontend.

Runs N cold-cache navigations per URL in headless Chromium (Playwright), records
per-request transfer sizes, the plugin's own requests, TTFB and load time from the
Navigation Timing API, main-thread script/task time from CDP Performance metrics and
cumulative layout shift from a PerformanceObserver installed before first paint.

Usage: measure.py <base-url> <out.json> [iterations]
Writes raw samples plus medians; prints a JSON summary on stdout.
"""
import json
import statistics
import sys
import time

from playwright.sync_api import sync_playwright

CHROMIUM = '/usr/bin/chromium'

# Installed before any page script: CLS observer and long-task/handler bookkeeping.
INIT_JS = """
window.__cls = 0;
try {
  new PerformanceObserver((l) => {
    for (const e of l.getEntries()) { if (!e.hadRecentInput) window.__cls += e.value; }
  }).observe({type: 'layout-shift', buffered: true});
} catch (e) {}
window.__long = [];
try {
  new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__long.push(e.duration); })
    .observe({type: 'longtask', buffered: true});
} catch (e) {}
"""


def measure(url, iterations):
    samples = []
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=CHROMIUM, args=['--no-sandbox'])
        for i in range(iterations):
            ctx = browser.new_context()          # fresh context: empty HTTP cache
            page = ctx.new_page()
            page.add_init_script(INIT_JS)
            console = []
            page.on('console', lambda m: console.append({'type': m.type, 'text': m.text}))
            cdp = ctx.new_cdp_session(page)
            cdp.send('Network.enable')
            cdp.send('Network.clearBrowserCache')
            cdp.send('Performance.enable')
            reqs = []
            page.on('response', lambda r: reqs.append(r.request.url))

            started = time.time()
            resp = page.goto(url, wait_until='load', timeout=30000)
            page.wait_for_timeout(1500)          # let the manifest fetch and idle tasks finish
            nav = page.evaluate("""() => {
                const n = performance.getEntriesByType('navigation')[0];
                const res = performance.getEntriesByType('resource').map(r => ({
                    name: r.name, type: r.initiatorType,
                    transferSize: r.transferSize, encodedBodySize: r.encodedBodySize,
                    decodedBodySize: r.decodedBodySize, duration: r.duration }));
                return {
                    ttfb: n.responseStart - n.startTime,
                    domcontentloaded: n.domContentLoadedEventEnd - n.startTime,
                    load: n.loadEventEnd - n.startTime,
                    cls: window.__cls,
                    longTasks: window.__long,
                    resources: res,
                };
            }""")
            metrics = {m['name']: m['value'] for m in cdp.send('Performance.getMetrics')['metrics']}
            sample = {
                'iteration': i,
                'status': resp.status if resp else None,
                'server_timing_headers': {k: v for k, v in (resp.headers if resp else {}).items()
                                          if k.lower() in ('x-wpgo-cache', 'content-encoding', 'content-length', 'age')},
                'wall_ms': round((time.time() - started) * 1000, 1),
                'nav': nav,
                'cls': nav['cls'],
                'script_ms': round(metrics.get('ScriptDuration', 0) * 1000, 1),
                'task_ms': round(metrics.get('TaskDuration', 0) * 1000, 1),
                'layout_ms': round(metrics.get('LayoutDuration', 0) * 1000, 1),
                'requests': sorted(set(reqs)),
                'plugin_requests': sorted({u for u in reqs if '/pursae-web-app/' in u}),
                'console': console,
            }
            samples.append(sample)
            ctx.close()
        browser.close()
    return samples


def summarise(url, samples):
    def med(key):
        return round(statistics.median([s[key] for s in samples]), 2)

    def mednav(key):
        return round(statistics.median([s['nav'][key] for s in samples]), 2)

    plugin_bytes = {}
    for s in samples:
        for r in s['nav']['resources']:
            if '/pursae-web-app/' in r['name']:
                plugin_bytes[r['name'].split('?')[0]] = {
                    'transferSize': r['transferSize'], 'encodedBodySize': r['encodedBodySize'],
                    'decodedBodySize': r['decodedBodySize']}
    return {
        'url': url,
        'n': len(samples),
        'ttfb_ms_median': mednav('ttfb'),
        'domcontentloaded_ms_median': mednav('domcontentloaded'),
        'load_ms_median': mednav('load'),
        'load_ms_p95': round(sorted(s['nav']['load'] for s in samples)[max(0, int(len(samples) * 0.95) - 1)], 2),
        'script_ms_median': med('script_ms'),
        'task_ms_median': med('task_ms'),
        'cls_median': round(statistics.median([s['cls'] for s in samples]), 4),
        'cls_max': round(max(s['cls'] for s in samples), 4),
        'request_count_median': statistics.median([len(s['requests']) for s in samples]),
        'plugin_request_count_median': statistics.median([len(s['plugin_requests']) for s in samples]),
        'plugin_requests': sorted(samples[0]['plugin_requests']),
        'plugin_resource_bytes': plugin_bytes,
        'console_messages': samples[0]['console'],
        'cache_headers': samples[0]['server_timing_headers'],
    }


def main():
    base = sys.argv[1].rstrip('/')
    out = sys.argv[2]
    iterations = int(sys.argv[3]) if len(sys.argv) > 3 else 12
    result = {'base': base, 'iterations': iterations, 'chromium': CHROMIUM, 'pages': {}}
    for path in ('/', '/plain-page/'):
        url = base + path
        samples = measure(url, iterations)
        result['pages'][path] = {'summary': summarise(url, samples), 'samples': samples}
    with open(out, 'w') as f:
        json.dump(result, f, indent=1, sort_keys=True)
    print(json.dumps({p: v['summary'] for p, v in result['pages'].items()}, indent=1, sort_keys=True))


if __name__ == '__main__':
    main()
