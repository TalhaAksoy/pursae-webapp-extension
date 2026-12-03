#!/usr/bin/env python3
"""Loopback-only TLS proxy. Faults are injected only into disposable public responses."""
import argparse, http.client, http.server, json, ssl, time
from pathlib import Path

cli = argparse.ArgumentParser()
cli.add_argument('--listen', type=int, default=18443)
cli.add_argument('--upstream', type=int, default=18833)
for arg in ('mode','cert','key'):
    cli.add_argument('--'+arg, type=Path, required=True)
a = cli.parse_args()
manifest = '/wp-json/pursae-web-app/v1/manifest'
cache = {}
upload_attempts = {}

class Handler(http.server.BaseHTTPRequestHandler):
    def handle_request(self):
        try:
            opts = json.loads(a.mode.read_text())
        except (OSError, ValueError):
            opts = {}
        mode = opts.get('mode', '')
        path = self.path.split('?', 1)[0]
        length = int(self.headers.get('Content-Length', 0))
        if length > 10 * 1024 * 1024: self.send_error(413); return
        body = self.rfile.read(length) if length else None
        if self.command=='POST' and path=='/wp-json/wp/v2/media' and mode in ('upload-denied','second-upload-denied'):
            key = str(opts.get('epoch','0'))
            upload_attempts[key] = upload_attempts.get(key, 0) + 1
            if mode == 'upload-denied' or upload_attempts[key] == 2:
                self.send_error(403,'Fixture upload denied'); return
        headers = {k:v for k,v in self.headers.items() if k.lower() not in ('connection','transfer-encoding','accept-encoding','x-forwarded-proto','host')}
        headers.update({'Host': f'localhost:{a.listen}', 'X-Forwarded-Proto':'https'})
        public = not ('Cookie' in self.headers or 'Authorization' in self.headers)
        if public and self.command == 'GET':
            print(f'public {path}', flush=True)
        cached = public and self.command == 'GET' and self.path in opts.get('cache', [])
        if cached:
            key = (self.path, str(opts.get('epoch', '0')))
        if cached and key in cache:
            status, hdr, data = cache[key]
            hdr = hdr + [('X-Fixture-Proxy-Cache','hit')]
        else:
            origin = http.client.HTTPConnection('127.0.0.1', a.upstream, timeout=8)
            try:
                origin.request(self.command, self.path, body=body, headers=headers)
                res = origin.getresponse()
                status, hdr, data = res.status, res.getheaders(), res.read(14*1024*1024)
            finally:
                origin.close()
            if cached and status == 200:
                if len(cache)>32: cache.clear()
                cache[key] = (status,hdr,data)
        if self.command == 'GET' and public:
            if path == '/':
                if mode == 'missing': data = b'<!doctype html><head><title>fixture</title></head>'
                if mode == 'duplicate': data = data.replace(b'</head>',b'<link REL="alternate MANIFEST" href="/another.json"></head>',1)
                if mode == 'foreign': status = 302; hdr += [('Location','https://unexpected.invalid/')]; data = b''
                if mode == 'too-large': data = b'<!doctype html>' + b'a'*(5*1024*1024)
                if mode == 'timeout': time.sleep(16)
            if path == manifest:
                if mode == 'manifest404': status=404
                if mode == 'manifest500': status=500
                if mode == 'malformed': data = b'{broken json'
                if mode in ('stale','scope','bad-dims'):
                    m = json.loads(data)
                    if mode == 'stale': m['name'] = 'Older configuration'
                    if mode == 'scope': m['scope'] = '/elsewhere/'
                    if mode == 'bad-dims': m['icons'][0]['sizes'] = '64x64'
                    data=json.dumps(m).encode()
            if path.startswith('/wp-content/uploads/'):
                if mode in ('icon404','shot404') and path == opts.get('asset'): status=404
                if mode == 'broken-image' and path == opts.get('asset'): data=b'invalid image'; status=200
                if mode == 'wrong-file-size' and path == opts.get('asset'): data=Path(opts['bytes']).read_bytes(); status=200
        self.send_response(status)
        for k,v in hdr:
            if k.lower() not in ('content-length','transfer-encoding','connection','server','date'):
                self.send_header(k,v)
        self.send_header('Content-Length',str(len(data) if self.command!='HEAD' else 0))
        self.end_headers()
        if self.command!='HEAD':
            try: self.wfile.write(data)
            except (BrokenPipeError,ConnectionResetError): pass
    do_GET=do_POST=do_HEAD=handle_request
    def log_message(self, fmt, *args): pass

s=http.server.ThreadingHTTPServer(('127.0.0.1',a.listen),Handler)
context=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
context.load_cert_chain(a.cert,a.key)
s.socket=context.wrap_socket(s.socket,server_side=True)
s.serve_forever()
