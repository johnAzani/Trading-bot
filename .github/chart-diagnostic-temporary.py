import json
import re
import subprocess
import time
from decimal import Decimal
import websocket

ws = websocket.create_connection('wss://api.derivws.com/trading/v1/options/ws/public', timeout=20)
ws.send(json.dumps({'ticks_history': 'frxEURUSD', 'end': 'latest', 'count': 200, 'style': 'ticks', 'req_id': 1}))
ws.send(json.dumps({'ticks': 'frxEURUSD', 'subscribe': 1, 'req_id': 2}))
ws.send(json.dumps({'ticks_history': 'frxEURUSD', 'end': 'latest', 'count': 220, 'style': 'candles', 'granularity': 300, 'req_id': 3}))
for _ in range(100):
    obj = json.loads(ws.recv())
    if obj.get('req_id') != 3:
        continue
    if 'error' in obj:
        code = obj['error'].get('code', 'unknown')
        print('::notice title=Chart diagnostic::error_code=' + re.sub(r'[^A-Za-z0-9_]', '', str(code)))
        break
    c = obj.get('candles')
    print('::notice title=Chart diagnostic::msg_type=%s count=%s' % (obj.get('msg_type'), len(c) if isinstance(c,list) else 'not_array'))
    if isinstance(c, list) and c:
        invalid = []
        prev = -1
        for row in c:
            epoch, close = row.get('epoch'), row.get('close')
            if not isinstance(epoch, int) or epoch % 300 or epoch <= prev:
                invalid.append('epoch')
                print('::notice title=Bad candle::epoch=%s previous=%s remainder=%s' % (epoch, prev, epoch % 300 if isinstance(epoch, int) else 'na'))
            prev = epoch if isinstance(epoch, int) else prev
            s = str(close)
            # Mirror the browser scaledPrice acceptance check.
            m = re.match(r'^(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$', s)
            if not m or 12 + int(m[3] or 0) - len(m[2] or '') < 0: invalid.append('price_precision')
        print('::notice title=Chart data shape::invalid=%s close_type=%s first_close=%s last_close=%s' % (','.join(sorted(set(invalid))) or 'none', type(c[0].get('close')).__name__, c[0].get('close'), c[-1].get('close')))
    if isinstance(c, list):
        js = "const s=require('./docs/strategy.js');let d='';process.stdin.on('data',c=>d+=c);process.stdin.on('end',()=>{const c=s.completedCandles(JSON.parse(d),Math.floor(Date.now()/1000)); console.log('completed='+c.length+' signals='+s.findSignals(c).length)})"
        r = subprocess.run(['node', '-e', js], input=json.dumps(c), text=True, capture_output=True)
        print('::notice title=Browser replay calculation::result=%s %s' % (r.returncode, r.stdout.strip()))
    break
else:
    print('::notice title=Chart diagnostic::no candle response')
ws.close()
