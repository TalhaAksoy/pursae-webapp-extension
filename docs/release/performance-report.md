# Performance measurements

Environment: same local machine, official Pursae v0.6.6, PostgreSQL 17, loopback HTTP, warm Pursae page cache, sequential requests. 46 requests per URL; first 6 discarded; 40 samples. This measures server/cache overhead, not real network latency.

| Build | `/` TTFB median / p95 | Manifest median / p95 | Cache result |
| --- | --- | --- | --- |
| alpha.5 baseline | 0.063 / 0.072 ms | 3.096 / 4.188 ms | 40/40 hit |
| rc.1 final | 0.165 / 0.232 ms | 4.025 / 5.204 ms | 40/40 hit |

Sub-millisecond differences are within local scheduling noise and are not presented as a proven regression. No disabled-plugin baseline, cold-cache run, Core Web Vitals, CLS, main-thread profile or large-gallery benchmark was performed.

Transfer sizes, gzip of served files: public controller CSS+JS **2,309 bytes** (unchanged); admin CSS+JS including the live checker **25,499 bytes** (alpha.5: 14,294). No framework, external request or polling. Admin assets are global because Pursae loads `admin:scripts` assets on every admin screen; both scripts return immediately outside the Web App page. Public images are lazy-loaded in previews; the live check only runs on button press with count/byte/time caps.

No material public-site runtime regression was observed, but the admin bundle increase and the absence of full browser performance traces are listed as limitations.
