import os,json,urllib.request,urllib.parse,http.cookiejar,html.parser,sys
base=os.environ.get('PWA_TEST_URL','http://localhost:18829'); assert urllib.parse.urlsplit(base).hostname=='localhost'
admin='/wp-admin/admin?page=pursae-web-app'; c=urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
c.open(base+'/wp-login').close();c.open(base+'/wp-login',urllib.parse.urlencode({'log':os.environ['PWA_TEST_USER'],'pwd':os.environ['PWA_TEST_PASSWORD'],'testcookie':1,'redirect_to':admin}).encode()).close()
class Hidden(html.parser.HTMLParser):
 def __init__(self,body): super().__init__(); self.fields={};self.feed(body)
 def handle_starttag(self,name,attrs):
  a=dict(attrs)
  if name=='input' and a.get('name','').startswith(('_wpnonce','pwa_')) and a.get('type')=='hidden':self.fields[a['name']]=a.get('value','')
def load(n):
 with c.open(base+admin+'&step='+str(n)) as r:return Hidden(r.read().decode()).fields

def submit(fields,**data):
 with c.open(base+admin,urllib.parse.urlencode(fields|data).encode()) as r:return r.read().decode()

if sys.argv[1]=='stale':
 a,b=load(1),load(1)
 x=dict(pwa_action='save',pwa_step=1,short_name='Pursae Test',description='Browser-owned install metadata, verified on the test site.',app_id='/',scope='/',start='/',lang='en',dir='auto')
 assert 'Draft saved' in submit(a, name='First editor',**x)
 back=submit(b,name='Second stale editor',**x)
 print('stale save accepted:', 'Draft saved' in back, 'conflict shown:', 'another tab' in back)
 print('public remains:',json.load(urllib.request.urlopen(base+'/wp-json/pursae-web-app/v1/manifest'))['name'])
elif sys.argv[1]=='publish':
 assert 'has been published' in submit(load(5),pwa_action='publish',pwa_step=5)
elif sys.argv[1]=='failed-publication':
 url=base+'/wp-json/pursae-web-app/v1/manifest'
 before=urllib.request.urlopen(url).read()
 html=submit(load(5),pwa_action='publish',pwa_step=5)
 assert 'Settings could not be saved' in html
 assert urllib.request.urlopen(url).read()==before
 print('failed write shown; public manifest byte-identical')
elif sys.argv[1]=='stress':
 from concurrent.futures import ThreadPoolExecutor
 import urllib.error
 url=base+'/wp-json/pursae-web-app/v1/manifest'
 def reader():
  accepted=0
  for _ in range(90):
   try:
    with urllib.request.urlopen(url,timeout=5) as r:
     m=json.load(r);assert m['id']=='/' and len(m['icons'])==2;accepted+=1
   except urllib.error.HTTPError as e:assert e.code==404
  return accepted
 x=dict(pwa_action='save',pwa_step=1,short_name='Pursae Stress',description='Repeatable release test',app_id='/',scope='/',start='/',lang='en',dir='auto')
 with ThreadPoolExecutor(3) as pool:
  reads=[pool.submit(reader) for _ in range(3)]
  for i in range(100):
   assert 'Draft saved' in submit(load(1),name=f'Fixture draft {i}',**x)
   if i%2==0: assert 'has been published' in submit(load(5),pwa_action='publish',pwa_step=5)
  for _ in range(25):
   assert 'Web App unpublished' in submit(load(0),pwa_action='unpublish_confirm',pwa_step=0)
   assert 'has been published' in submit(load(5),pwa_action='publish',pwa_step=5)
  print(json.dumps({'saves':100,'publishes':75,'unpublishes':25,'reader_requests':270,'reader_valid_200':sum(r.result() for r in reads)}))

