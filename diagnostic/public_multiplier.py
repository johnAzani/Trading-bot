import json
import websocket
ws=websocket.create_connection('wss://api.derivws.com/trading/v1/options/ws/public',timeout=15,redirect_limit=0)
def request(payload):
    ws.send(json.dumps(payload))
    return json.loads(ws.recv())
try:
    info=request({'contracts_for':'R_100','req_id':1})
    available=info.get('contracts_for',{}).get('available',[])
    out={'requests':'public only; no account credentials, buy, sell, or contract updates','contracts':[],'quotes':[]}
    for item in available:
        if item.get('contract_type') in ('MULTUP','MULTDOWN'):
            out['contracts'].append({'type':item.get('contract_type'),'symbol':item.get('underlying_symbol'),'multipliers':item.get('multiplier_range')})
    for d in ('MULTUP','MULTDOWN'):
        response=request({'proposal':1,'amount':1,'basis':'stake','contract_type':d,'currency':'USD','multiplier':40,'limit_order':{'stop_loss':0.5},'underlying_symbol':'R_100','req_id':2 if d=='MULTUP' else 3})
        prop=response.get('proposal') or {}; error=response.get('error') or {}
        out['quotes'].append({'type':d,'success':response.get('msg_type')=='proposal' and not error and bool(prop),'error_code':error.get('code'),'ask_price':prop.get('ask_price'),'commission':prop.get('commission'),'spot_time':prop.get('spot_time'),'stop_loss_amount':(prop.get('limit_order') or {}).get('stop_loss',{}).get('order_amount')})
    with open('diagnostic/public-result.json','w') as f: json.dump(out,f,indent=2)
finally: ws.close()
