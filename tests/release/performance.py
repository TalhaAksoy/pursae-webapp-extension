import http.client,json,statistics,time,sys
from urllib.parse import urlsplit
u=urlsplit(sys.argv[1]); assert u.hostname in ('localhost','127.0.0.1')
for path in ('/','/wp-json/pursae-web-app/v1/manifest'):
 con=http.client.HTTPConnection(u.hostname,u.port,timeout=4); data=[]; codes={}; alltt=[]
 for i in range(46):
  a=time.perf_counter();con.request('GET',path);r=con.getresponse();dt=(time.perf_counter()-a)*1000;r.read();end=(time.perf_counter()-a)*1000
  if i>=6:
   data.append(dt);alltt.append(end);tag=f'{r.status}/{r.headers.get("x-wpgo-cache", "none")}';codes[tag]=codes.get(tag,0)+1
 con.close()
 print(json.dumps({'url':path,'n':len(data),'ttfb_ms_median':round(statistics.median(data),3),'ttfb_ms_p95':round(sorted(data)[37],3),'total_ms_median':round(statistics.median(alltt),3),'statuses':codes}))
