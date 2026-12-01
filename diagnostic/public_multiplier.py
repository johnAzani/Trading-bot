"""Exercise production parser against public data, with a synthetic mock balance."""
import json
import time
import websocket
from forex_bot.deriv_multiplier_check import inspect

class Socket:
    def __init__(self):
        self.ws=websocket.create_connection('wss://api.derivws.com/trading/v1/options/ws/public',timeout=15,redirect_limit=0)
        self.mock=False
    def send(self, data):
        obj=json.loads(data);self.mock='balance' in obj
        if not self.mock:
            # Defense in depth; never send any account or order operation.
            assert set(obj).isdisjoint({'buy','sell','cancel','contract_update','authorize','balance'})
            self.ws.send(data)
    def recv(self):
        if self.mock:
            return json.dumps({'req_id':1,'msg_type':'balance','balance':{'loginid':'PUBLIC-MOCK','currency':'USD','balance':1000}})
        return self.ws.recv()

ws=Socket()
try:
    result=inspect(ws,'PUBLIC-MOCK',time.time)
    with open('diagnostic/public-result.json','w') as f:
        json.dump({'public_only':True,'balance_is_mock':True,'no_orders':True,'production_parser_results':result},f,indent=2)
finally:
    ws.ws.close()
