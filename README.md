# Forex paper-trading starter

A free, broker-independent **offline simulator** for EUR/USD. It reads bid/ask quotes from a CSV, applies an illustrative moving-average crossover strategy, and reports simulated trades in USD. It does not connect to a broker, stream live prices, or place real orders. A broker and its API must be selected and implemented before live or broker-demo trading is possible. There is no promise of profits; even practice-account results differ from live trading.

## Get started

Requires Python 3.10 or newer; no packages or paid services are needed for the offline simulator. The optional cTrader connection check has a separate free dependency.

```sh
python -m forex_bot --csv examples/synthetic_eurusd.csv
python -m forex_bot --csv examples/synthetic_eurusd.csv --trades-out trades.csv
python -m forex_bot --help
python -m unittest discover -s tests -v
```

The included data is **synthetic**, not actual market prices. For your own data use EUR/USD quotes in chronological order, with strictly increasing ISO 8601 timestamps and positive bid/ask prices (ask must be at least bid):

```csv
timestamp,bid,ask
2025-01-01T00:00:00+00:00,1.07990,1.08010
2025-01-01T01:00:00+00:00,1.08020,1.08040
```

All timestamps must use a consistent timezone format. The CSV should contain enough quotes to generate moving-average crossovers. Output files are created only if they do not already exist.

## How the simulation works

The fast and slow simple moving averages (defaults: 5 and 20 quotes) use mid prices. A crossover enters long or short; an opposite crossover closes or reverses the position. Longs buy at ask and exit at bid; shorts sell at bid and exit at ask. A stop uses subsequent observed quotes and may fill beyond its level if prices gap. Any remaining position is closed at the last quote. A signal on the last quote cannot open a trade.

Position size targets at most 1% of current balance at the configured stop, including the entry spread, and is additionally limited to 1× account balance in notional exposure. Risk can be configured up to 2%, and leverage up to 1×. Actual losses can exceed the target when prices gap. This simplified simulation assumes EUR/USD, a USD account, whole units, and no commissions, financing, slippage beyond observed quote gaps, margin calls, or liquidity constraints. It is not a complete risk-management system or a reliable prediction of live performance.

## Deriv direct API: public market-data check

The preferred next integration is Deriv's direct API. It supports forex-based contracts, which are different from the ordinary forex CFD positions modeled by the offline simulator. Demo results cannot guarantee profit. Availability of EUR/USD and specific contracts depends on the account and jurisdiction.

You can try the public EUR/USD tick endpoint without registering an app or entering credentials. On your own computer with Python 3.10+ and access to Deriv:

```sh
python -m venv .venv
source .venv/bin/activate  # Windows: .venv\Scripts\activate
python -m pip install -r requirements-deriv.txt
python -m forex_bot.deriv
```

This is a **public-data-only connectivity check**, not an account connection or a trading bot. It sends no orders and does not connect a demo account. Sandbox network restrictions prevent a live endpoint test; unit tests use mock responses.

### Preview the strategy on public market data

The manually started **Deriv strategy preview** GitHub Actions workflow fetches recent EUR/USD five-minute candles from Deriv's public API and reports an illustrative 5/20 simple moving-average crossover (up, down, or none). It skips incomplete candles, missing/gapped data, and stale data; markets may close over weekends. No token or account is used and no orders or contracts are created. A crossover is not a recommendation or a prediction of profit. This is a signal preview only—not a Deriv demo trade, contract simulation, performance test, or an automated trading bot. It must not be used as proof the strategy is profitable.

Run it from GitHub Actions → **Deriv strategy preview** → **Run workflow** → select `main` → **Run workflow**. Once complete, open the run and expand **Preview strategy** to see the result. The workflow runs once per click; it is not scheduled. Public market-data connectivity has not been tested from GitHub Actions yet. For local use: `python -m pip install -r requirements-deriv.txt` followed by `python -m forex_bot.deriv_signal`.

### Demo strategy readiness check

The manually triggered **Deriv demo strategy check** authenticates to exactly one active USD demo Options account, verifies its balance is at least 100 virtual USD and that its portfolio has no open contracts, and checks the strategy against recent candles. On an up or down crossover it requests—but never buys—a five-minute EUR/USD CALL or PUT proposal for a stake of at most 1 virtual USD (at most 1% of the minimum required balance). These are fixed-duration options, not ordinary forex positions; the full stake could be lost if purchased. Missing, stale, invalid or unaffordable data fails closed. It does not send buy or sell requests, place orders, monitor trades, maintain a trade journal, or establish profitability. A passing readiness check is not evidence that these features exist or that a real-money strategy is safe.

Run GitHub Actions → **Deriv demo strategy check** → **Run workflow** → select `main`. The existing `DERIV_APP_ID` and `DERIV_API_TOKEN` secrets are required. The app asks Deriv for a demo WebSocket session and rejects URLs outside its documented demo endpoint; redirects are disabled. It does not expose the session URL, account details, or API response bodies in logs. The authenticated demo session, portfolio and conditional proposal calls have been tested only with mocks, not the real Deriv API. The credential remains trade-capable if misused; never share it and review workflows before running.

Before enabling any future demo orders, implement durable duplicate-order prevention, reconciliation of uncertain outcomes, position monitoring and a trade journal; explicitly authorize a run. Do not infer live-trading readiness from this check.

### Check a Deriv demo account

The `python -m forex_bot.deriv_account` command performs an authenticated **GET** to list Options accounts, displaying only active demo accounts. It does not place orders or start a bot. It requires a Deriv PAT application, app ID and personal access token, entered privately at hidden prompts on your own trusted computer; it does not save them. The endpoint's [documentation](https://developers.deriv.com/docs/options/get-accounts/) specifies `trade` scope even for account discovery. **A trade-scoped token may be able to place real trades if misused**, even though this check cannot; do not share it, store it in the repository, or enter it on an untrusted device. Revoke it if exposed. Deriv eligibility and permissions may vary. This check has only been tested with mock responses, not a real Deriv account. No demo-order handling has been implemented; explicit user authorization is required before any simulated trades are sent to a broker.

### Run the demo account check with GitHub Actions

A manual workflow, `.github/workflows/deriv-demo-check.yml`, performs only the account discovery check; it never places orders and does not run on a schedule or on pushes. It only prints success or failure, not account details or API responses. It must first be committed and pushed and the workflow file must exist on the repository's default branch for GitHub's **Run workflow** button to appear. In GitHub repository Settings → Secrets and variables → Actions, create the repository secrets `DERIV_APP_ID` and `DERIV_API_TOKEN` yourself. Do not paste the values in chat. After reviewing the trusted code, go to Actions → Deriv demo account check → Run workflow, and choose a trusted branch. A successful check does not start demo trading.

**Security:** Deriv documents the account-list endpoint as requiring the `trade` scope. Such a token may be able to trade real accounts if misused. Only store it in a repository where you trust everyone who can modify and run workflows; a malicious workflow can exfiltrate secrets despite GitHub's masking. Review code and workflow changes before executing, use the least privileges Deriv provides, restrict access, and revoke the token if exposed. This workflow has unit tests but has not been tested with real credentials or against Deriv from GitHub Actions.

## Alternative: connect a Deriv cTrader demo account (read-only)

This optional check connects directly to the **cTrader demo endpoint**, authenticates the app and explicitly marked demo accounts, and displays their account IDs and broker names. It cannot place orders, stream prices, run the strategy, or connect to a live endpoint. It is not yet verified with a real Deriv account. The separate offline simulator above does not use this connection.

1. Open a Deriv **cTrader demo** account and confirm that EUR/USD is available. Deriv lists Nigeria in its [API country list](https://legacy-docs.deriv.com/docs/country-list), but product availability and individual approval can vary. This check is for cTrader's API, not Deriv's options-contract API.
2. Sign in to the [cTrader Open API portal](https://openapi.ctrader.com/) with the cTrader ID associated with the account. [Register an application](https://help.ctrader.com/open-api/api-application/) and wait for Spotware's approval.
3. In the portal's Applications page, open **Playground**, choose **view** scope, and use **Get token**. Grant access to the Deriv demo account. The [authentication documentation](https://help.ctrader.com/open-api/account-authentication/) describes this flow. Never share the client secret or token in chat, screenshots, files, or shell history.
4. On your own computer with Python installed, in this project directory run:

   Create a virtual environment and install the optional dependency (on Windows, activate it with `.venv\Scripts\activate` instead):

   ```sh
   python -m venv .venv
   source .venv/bin/activate
   python -m pip install -r requirements-ctrader.txt
   python -m forex_bot.ctrader
   ```

   Enter the app's client ID, client secret and view access token at the hidden prompts. They are used only in memory and are not stored by the program. A token grants account access: safeguard it and revoke it if exposed.
5. Check that the displayed broker is Deriv. If no demo account is returned, check that the correct account was authorized and contact Deriv/cTrader support if necessary. The check deliberately skips live accounts and accounts whose demo status is not explicitly returned, so it may fail closed even when an account is actually demo.

The sandbox used for development cannot reach the cTrader service, so only mocked protocol tests have been run. The check requires outbound access to `demo.ctraderapi.com` on port 5036 on the machine running it. A future adapter needs reconciliation and safeguards before any separately authorized live mode. Never put API keys in the repository. There is **no live-trading switch**.
