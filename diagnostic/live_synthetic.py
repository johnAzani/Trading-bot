"""No credentials or trading: compare public candles and signal logic."""
import json
import time
import websocket
from forex_bot.deriv_signal import compute_signal, request_candles

now=int(time.time())
ws=websocket.create_connection('wss://api.derivws.com/trading/v1/options/ws/public', timeout=15, redirect_limit=0)
try:
    candles=request_candles(ws, symbol='R_100')
finally:
    ws.close()
with open('diagnostic/candles.json','w') as f:
    json.dump({'now':now,'candles':candles,'python_signal':compute_signal(candles,now,symbol='R_100')},f)
