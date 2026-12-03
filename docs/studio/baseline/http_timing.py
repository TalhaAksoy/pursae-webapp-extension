#!/usr/bin/env python3
"""HTTP-level timing for the Phase 0 baseline (page cache warm and cold).

Usage: http_timing.py <base-url> [n]
Prints one JSON line per path. Cold numbers must be taken by flushing the core page
cache (pursae cache flush) between the warm run and the cold run; this script only
reports what it measured and always names the observed X-Wpgo-Cache state.
"""
import http.client
import json
import statistics
import sys
import time
from urllib.parse import urlsplit

base = sys.argv[1].rstrip('/')
n = int(sys.argv[2]) if len(sys.argv) > 2 else 21
u = urlsplit(base)
assert u.hostname in ('localhost', '127.0.0.1'), 'local fixture only'

for path in ('/', '/plain-page/', '/wp-json/pursae-web-app/v1/manifest'):
    conn = http.client.HTTPConnection(u.hostname, u.port, timeout=5)
    ttfb, total, sizes, states = [], [], [], {}
    for i in range(n):
        a = time.perf_counter()
        conn.request('GET', path)
        r = conn.getresponse()
        first = (time.perf_counter() - a) * 1000
        body = r.read()
        end = (time.perf_counter() - a) * 1000
        state = f'{r.status}/{r.headers.get("X-Wpgo-Cache", "none")}'
        states[state] = states.get(state, 0) + 1
        if i >= 1:  # drop the first (connection setup) sample
            ttfb.append(first)
            total.append(end)
            sizes.append(len(body))
    conn.close()
    print(json.dumps({
        'path': path,
        'n': len(ttfb),
        'ttfb_ms_median': round(statistics.median(ttfb), 3),
        'ttfb_ms_p95': round(sorted(ttfb)[max(0, int(len(ttfb) * 0.95) - 1)], 3),
        'total_ms_median': round(statistics.median(total), 3),
        'body_bytes_median': statistics.median(sizes),
        'states': states,
    }))
