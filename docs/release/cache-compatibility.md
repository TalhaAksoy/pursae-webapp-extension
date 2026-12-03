# Cache compatibility

> rc.2 update: the live check now performs a second "fresh" pass with `cache: 'no-cache'` for the
> public HTML and the manifest (same URLs, no cache-buster query) and shows the readable cache
> headers of both responses, so a stale *browser* copy is distinguished from a stale *server-side*
> copy, and a normal/fresh disagreement (different caches or servers, or a publication that changed
> during the check) is reported as its own inconclusive state instead of being called stale. The
> statements below describe the rc.1 behaviour that was measured; they were not re-measured for
> rc.2.

- **Pursae Cache:** normal warm-cache behaviour is intentionally exercised. The server-side full page-cache flush command is used only on disposable fixtures to simulate the administrator's documented recovery. On a warm page the live check reports missing link while independently confirming the endpoint; after flush, the identical public URL passes. There is no cache-buster in this test, so it does not falsely prove normal visitors were fixed. See `evidence/final-stock-cache.jsonl`.
- **Reverse proxy:** a loopback HTTPS Python proxy caches `/` and the manifest independently, respects normal browser credentials and can inject controlled stale/malformed/404/500/redirect/oversize/timeout responses. It proves the client can detect each condition and recovers after both caches are purged. It is **not** a test of Fastly, Cloudflare, Varnish, nginx or LiteSpeed semantics.
- **Browser cache:** the check uses the normal browser cache, not a cache bypass. The copy now says responses may come from browser, Pursae or a proxy cache and advises clearing the browser cache if results look stale after a site purge.
- **Retired state:** an unpublished manifest returns 404; cached HTML that still links it is reported separately from the endpoint state. Installed apps and remote caches are never claimed to be removed.
- **CDN compatibility:** not verified. `Pursae CDN` was not tested; no public CDN or production cache was purged.

No automatic cache purge is implemented. The plugin makes no claim that publication alone makes a stale visitor page current.
