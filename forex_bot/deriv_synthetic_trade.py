"""Manual Volatility 100 demo-only order cycle; never a live endpoint."""
from .deriv_trade import main

if __name__ == '__main__':
    raise SystemExit(main(symbol='R_100'))
