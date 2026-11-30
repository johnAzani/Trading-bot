"""Temporary unauthenticated, order-free public API investigation."""
import json
import time
import websocket

url = 'wss://api.derivws.com/trading/v1/options/ws/public'
ws = websocket.create_connection(url, timeout=20, redirect_limit=0)
requests = [
    ('contracts_for_eurusd', {'contracts_for':'frxEURUSD'}),
    ('proposal_eurusd_call_1usd_5m', {'proposal':1,'amount':1,'basis':'stake','contract_type':'CALL','currency':'USD','duration':5,'duration_unit':'m','underlying_symbol':'frxEURUSD'}),
    ('proposal_eurusd_put_1usd_5m', {'proposal':1,'amount':1,'basis':'stake','contract_type':'PUT','currency':'USD','duration':5,'duration_unit':'m','underlying_symbol':'frxEURUSD'}),
    ('proposal_eurusd_call_10usd_5m', {'proposal':1,'amount':10,'basis':'stake','contract_type':'CALL','currency':'USD','duration':5,'duration_unit':'m','underlying_symbol':'frxEURUSD'}),
    ('proposal_eurusd_call_1usd_14m', {'proposal':1,'amount':1,'basis':'stake','contract_type':'CALL','currency':'USD','duration':14,'duration_unit':'m','underlying_symbol':'frxEURUSD'}),
    ('proposal_eurusd_call_1usd_15m', {'proposal':1,'amount':1,'basis':'stake','contract_type':'CALL','currency':'USD','duration':15,'duration_unit':'m','underlying_symbol':'frxEURUSD'}),
    ('proposal_eurusd_put_1usd_15m', {'proposal':1,'amount':1,'basis':'stake','contract_type':'PUT','currency':'USD','duration':15,'duration_unit':'m','underlying_symbol':'frxEURUSD'}),
    ('proposal_eurusd_call_1usd_1h', {'proposal':1,'amount':1,'basis':'stake','contract_type':'CALL','currency':'USD','duration':1,'duration_unit':'h','underlying_symbol':'frxEURUSD'}),
    ('proposal_volatility_call_1usd_5m', {'proposal':1,'amount':1,'basis':'stake','contract_type':'CALL','currency':'USD','duration':5,'duration_unit':'m','underlying_symbol':'R_100'}),
]
results = {'public_only': True, 'orders_sent': False, 'utc_epoch': int(time.time())}
for i, (name, payload) in enumerate(requests, 1):
    ws.send(json.dumps({**payload, 'req_id': i}))
    try:
        for _ in range(20):
            response = json.loads(ws.recv())
            if response.get('req_id') == i:
                break
        else:
            results[name] = {'error':'no matching response'}
            continue
        if response.get('error'):
            results[name] = {'error':response['error']}
        elif 'proposal' in response:
            p=response['proposal']
            results[name] = {'status':'quoted','ask_price':p.get('ask_price'),'payout':p.get('payout'), 'spot_time_present':'spot_time' in p, 'longcode':p.get('longcode')}
        elif 'contracts_for' in response:
            contracts=response['contracts_for'].get('available',[])
            fields=('contract_type','contract_category','expiry_type','min_contract_duration','max_contract_duration','barriers')
            results[name]={'available_call_put':[ {k:c.get(k) for k in fields} for c in contracts if c.get('contract_type') in ('CALL','PUT')], 'count':len(contracts)}
        else:
            results[name]={'error':'unexpected response'}
    except Exception as e:
        results[name]={'error':'connection or parsing failed','type':type(e).__name__}
        break
ws.close()
with open('research_tmp/results.json','w') as f:
    json.dump(results,f,indent=2)
print(json.dumps(results,indent=2))
