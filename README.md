# Forex paper-trading starter

An offline EUR/USD simulator plus optional Deriv demo-only GitHub Actions workflows. The simulator reads bid/ask quotes from a CSV; the separate experimental demo workflow can submit a virtual-funds options contract only after explicit manual opt-in. There is **no live-trading mode**. Forex-based fixed-duration options are not the same as forex CFD positions, and demo results do not predict profits or live performance.

## New: trailing-stop paper lab and Deriv research

Open the [phone-friendly paper lab](https://johnazani.github.io/Trading-bot/trailing.html) to experiment with an initial stop, break-even trigger and trailing stop. The built-in quotes are **invented**, not Deriv history. Or choose a local CSV with exact header `timestamp,bid,ask`, ordered UTC timestamps ending in `Z`, and observed bid/ask prices; your file is read only in the browser. Pick a maximum gap and cost assumptions. It is an illustrative linear-price model, **not** a CFD, multiplier, actual trade, broker simulation or profitability forecast. It has no broker connection and sends no orders. It does not change the existing options bot. See [detailed Deriv research, caveats and demo validation plan](research/deriv-cfd-research.md).

The replay uses midpoint 5/20 averages of **quote rows**, not five-minute candles; a crossover enters at the next quote, one position at a time. Longs enter at ask/exit at bid; shorts do the reverse. Adverse slippage applies to both sides; round-trip commission is deducted. The initial stop is relative to entry and entries whose stop is already crossed are skipped. Break-even and trailing adjustments affect the next observation, can only tighten, and fill at the next observed executable side plus slippage. Gaps can exceed risk and costs can turn break-even negative. An open position at the last quote is hypothetically closed there. Realized-only drawdown ignores floating losses. Size/currency conversion, margin, minimum volume, financing, partial/rejected fills, missing ticks and broker execution aren't modeled. Avoid repeatedly tuning the same data and calling it out-of-sample.

## Phone-friendly GitHub Pages dashboard

The static dashboard in `docs/` gives you links to run the existing manual GitHub Actions workflows, view the journal, and review recent **public** workflow-run status. It also connects your browser directly to Deriv's public WebSocket for a read-only EUR/USD tick chart: no account or credential is used. The chart shows up to 200 recent ticks, collapses ticks in the same second, and may join points across market closures. It is not a five-minute candle chart or a trading signal; quotes are indicative and may differ from executable prices. The connection status shows when ticks are stale or unavailable, and reconnecting does not place trades. Availability depends on Deriv, the market, your browser and internet connection. A GitHub-hosted Chromium test loaded the published page and public Deriv data; results on other browsers and networks may differ.

The **main five-minute chart and historical signal replay** requests up to 220 public five-minute EUR/USD candles every 30 seconds while the page is open. It displays 30, 60 or 120 completed OHLC candlesticks, 5/20 SMA lines, and hypothetical CALL/PUT buys at a 5/20 SMA crossover (21 consecutive closed candles required). Off-grid partial candles, such as at market reopening, are skipped and break continuity. The table compares the signal candle close with the next completed five-minute close, only when there is no intervening gap. Counts are directional close comparisons, **not option wins, profits, a full backtest, or actual trades**. The bot runs only when manually dispatched and also checks account, portfolio, proposal, journal and other limits; those are not simulated in this visualization. Candle-close entry is a simplifying assumption and is not an executable price or the option's actual strike; expiry settlement and payout may differ. Past patterns do not predict performance. Actual trades are not plotted; use the journal and reconciliation report. The replay indicates when candle data is stale or unavailable. Gaps are compressed on the horizontal axis and marked by dashed lines; moving averages do not cross gaps. Candles refresh approximately every 30 seconds and do not include the current unfinished candle. The quote above the chart is a separate live tick, and the tick chart can be expanded below. Market data is public and no credentials are needed. Browser-to-Deriv candle data was verified in GitHub-hosted Chromium on the published site; it can still fail on other devices or networks. If the replay says candles are unavailable, use **Retry candles** and consult the visible diagnostic code (C1–C7); share the code, not credentials, when asking for help. The chart version number helps identify an outdated cached page.

The optional **price-action overlay** is a descriptive chart aid, not a trading rule. A strict swing high/low has two lower/higher candles on both sides; it is confirmed only when the second later candle closes. Diamonds are positioned at that confirmation candle, at the earlier swing price; dashed lines start no earlier than confirmation and mark the latest confirmed high and low. The structure label compares the latest two highs and lows in the current contiguous data segment. Equal extrema do not qualify, gaps reset the analysis, and insufficient or stale data is labelled. Levels can fall outside the chart range and are not guarantees of support, resistance, or profitability. This overlay does not change demo order logic.

The **Research history** link opens a client-side read-only study for the last 7, 14, 30 or 90 calendar days. After you tap Run, the browser requests public five-minute candles for the chosen market (EUR/USD or Volatility 100 `R_100`) plus 25 warm-up candles, using up to 16 bounded requests to retrieve older history when available. It applies the same 5/20 SMA crossover calculation to contiguous completed candles, compares each signal's close with a close 15 minutes later (default) or 5 minutes later, reports results by UTC day, and separates an earlier 70% and later 30% of the calendar window. A 15-minute comparison requires all three subsequent five-minute candles to be completed, contiguous and on-grid; a gap, off-grid bar, incomplete candle, or target beyond the study end makes it unavailable. An earlier signal whose target close would fall after the split is marked unavailable in that section (a target exactly at the boundary is included). The downloadable CSV identifies the horizon and target time; the study does not fetch future data beyond the requested end. This is a chronological descriptive review, not model training or a guarantee of out-of-sample performance; repeating it to select rules introduces selection bias. The user's device clock determines the UTC window. Longer windows may take longer; use Cancel to stop, and the request times out after two minutes. A downloadable CSV stays on the device; no data is stored by the site. Data coverage may be partial and unobserved slots include market closures, weekends, provider limitations or missing data. No complete coverage is inferred.

The study is **not an options backtest**: it does not know historical contract strikes, executable entry/exit ticks, payouts, spreads, fees, latency, or whether account, journal, time-of-run, overlapping-position and risk gates would allow a trade. A directional match is not an option win, return, or live performance. No profitability or statistically meaningful sample is implied. The bot is not modified. Secure historical option quote and settlement records would be required for an options-specific backtest.

### Volatility 100: separate read-only research

The study's **Market** selector also offers **Volatility 100 (R_100)**, a simulated synthetic index—not EUR/USD and not a real forex rate. Choose **5 minutes** to review five-minute directional comparisons. This does not change the dashboard chart, the demo trading strategy, or its EUR/USD contract requests. Each CSV includes the selected market and horizon. Synthetic availability is generally around the clock, but never assume complete data: inspect coverage and gaps. Prices and signals from different instruments are not interchangeable; no historical comparison establishes an option win rate or trading edge.

For separate demo account quote samples, open [Volatility 100 demo quote check](https://github.com/johnAzani/Trading-bot/actions/workflows/deriv-synthetic-quote.yml), tap **Run workflow**, choose **main**, and confirm. Open **Inspect synthetic demo quotes without buying** in the completed run. It uses the existing GitHub Secrets and requires one active USD demo Options account with at least 100 virtual dollars. It requests sample five-minute CALL and PUT proposals with a $1 virtual stake regardless of signals; it never buys or sells, and prints no proposal IDs or credentials. A quote may fail if the product isn't available to the account, is stale, or other restrictions apply. Prices are snapshots, not settlements or proof of profit. Do not share credentials. The demo buy and reconciliation flows remain unverified and unchanged.

### Volatility 100 manual demo trading — experimental

**Not yet verified end to end with a real demo purchase or settlement. No live mode.** The public historical replay is not a contract win rate and the observed results do not establish profitability. The following steps can use virtual funds only; a $1 virtual stake may be lost. Results from a demo cannot prove live performance. Never interpret a successful readiness check, quote or workflow as proof of a purchase.

1. On your phone, open [Volatility 100 demo readiness](https://github.com/johnAzani/Trading-bot/actions/workflows/deriv-synthetic-readiness.yml), tap **Run workflow**, select **main**, then open the run. It checks the shared issue journal for open entries, demo account, empty portfolio, current five-minute candles and 5/20 crossover, without buying or writing a journal entry. It does **not** guarantee a later trade will pass, that the day's limit is available, or that a contract can be purchased. The separate read-only quote workflow checks example availability.
2. In repository **Settings → Secrets and variables → Actions → Variables**, `DEMO_TRADING_ENABLED` must be `true` to permit a manual demo trade; set it to `false` to stop future buys. Existing `DERIV_APP_ID` and `DERIV_API_TOKEN` must be GitHub Secrets. GitHub Issues must be enabled and Actions must have `issues: write` permission. Treat the repository and collaborators as trusted; a trade-scoped token could be misused. Never share credentials.
3. Only when you intend a virtual trade, open [Volatility 100 demo trade (manual)](https://github.com/johnAzani/Trading-bot/actions/workflows/deriv-synthetic-trade.yml), tap **Run workflow**, select **main**, choose **PLACE_ONE_SYNTHETIC_DEMO_TRADE** rather than the default **NO**, and confirm. This can place **at most one** five-minute CALL or PUT with a maximum $1 virtual cost, only on a fresh 5/20 SMA crossover and after all account, portfolio, proposal and journal checks. If no crossover is present, no trade is sent. Runs are manual, not continuous or scheduled.
4. Open the run log. If it says a demo contract was purchased, wait at least five minutes and run [Deriv demo trade reconciliation](https://github.com/johnAzani/Trading-bot/actions/workflows/deriv-demo-reconcile.yml) on **main**. The journal stays open if Deriv has not confirmed closure, or cannot confirm the contract, market and direction. Run [Deriv demo trading report](https://github.com/johnAzani/Trading-bot/actions/workflows/deriv-demo-report.yml) to see separate market totals. A contract closed early is still recorded as closed, not assumed to have expired normally.
5. If the outcome is unclear, a run fails, or an issue remains `reserved`, **do not rerun the order or blindly close the issue**. Inspect the [demo issue journal](https://github.com/johnAzani/Trading-bot/issues) and Deriv demo portfolio/transaction history; contact Deriv support if uncertain. An unresolved reservation blocks both synthetic and EUR/USD orders. Manual issue closure is only appropriate after independently verifying what happened. The journal is visible to repository viewers and contains demo contract metadata and account-ID hashes, not tokens.

**Shared safeguards:** The workflows use the exact verified Deriv demo WebSocket and exactly one active USD demo Options account with at least $100 virtual balance, not a live endpoint. A current price proposal, max $1 ask and buy price, no open portfolio contracts, and fresh current completed candle are checked; the portfolio and balance are checked again before buying. The GitHub issue reservation is created *before* the single buy request; a missing buy response or failed journal update leaves the reservation open and blocks further runs. Duplicate candle reservations and more than three reservations per UTC day are rejected across both markets. Trade/readiness/reconcile workflows share one repository concurrency group. Other repositories, apps, manual trades, administrators or changed issues are outside these safeguards. A reservation may remain locked even when no order was sent (for example, a candle closes between reservation and purchase); investigate manually, never retry blindly. No automatic buy retries or martingale.

**Research warning:** Public testing on 2026-11-30 found that Deriv rejected the bot's five-minute EUR/USD CALL/PUT duration and listed 15 minutes as the minimum for intraday contracts at that moment. The EUR/USD order and readiness code still requests five-minute contracts; it has not been changed to 15 minutes. Avoid EUR/USD demo trades until that mismatch is separately reviewed. The separate synthetic workflow is for R_100 and remains experimental. Availability may vary by account and time. See [the detailed research and evidence](research/eurusd-options-findings.md).

### Check demo quotes without trading

On your phone, open the dashboard and tap **Check demo quotes**, or open [Deriv demo quote check](https://github.com/johnAzani/Trading-bot/actions/workflows/deriv-demo-quote.yml). Sign in to GitHub, tap **Run workflow**, choose **main**, and tap **Run workflow** again. Open the new run, then **Inspect demo quotes without buying** to read its log. The existing `DERIV_APP_ID` and `DERIV_API_TOKEN` GitHub Secrets are used; never paste them into logs or Pages. This workflow needs exactly one active USD demo Options account with at least $100 virtual balance. A closed market, unavailable product, permissions or an expired/stale quote may cause it to fail. The fixed Q1–Q13 diagnostic code identifies the failing stage. Quote failures also report a fixed category when recognized, without showing broker responses or credentials; share the code when asking for help, never your credentials. After an update, start a new workflow run on `main` rather than re-running an old run, which uses the old code.

The check requests separate example CALL and PUT **15-minute** EUR/USD options quotes with a $1 virtual stake, regardless of whether the strategy has a signal. These examples are not the existing five-minute demo trading strategy. It displays their quoted cost, potential payout and market timestamp, not proposal IDs. Quotes are snapshots that can change or expire; a payout is conditional on contract terms and is not a profit or a settlement. This read-only check sends no buy or sell request. It does not verify execution or settlement; checking an actual settlement requires an independently authorized demo purchase and reconciliation. Never infer live profitability from these examples.

The dashboard does not run Python, place trades, store credentials, or control the account. Workflow status is not a live account or position display; open a run's log to see what actually happened. The dashboard requires internet access to load GitHub activity, and links continue to work if that request is unavailable. The dashboard and anything published through GitHub Pages are public: never put tokens or account information in `docs/`.

To publish on GitHub Pages, open repository **Settings → Pages**. Under **Build and deployment**, choose **Deploy from a branch**, select `main` and `/docs`, then save. After GitHub completes the Pages deployment, the expected address is `https://johnazani.github.io/Trading-bot/` (the actual address appears in Settings → Pages). Open the dashboard on your phone. To use any workflow link, sign in to GitHub; click **Run workflow**, select `main`, and explicitly confirm the demo trade if you intend to place one. A run with no crossover sends no order. A successful status does not prove an order was placed or settled. If an order outcome is unclear, do not retry blindly; inspect the journal and Deriv transaction history first. Nothing on Pages runs continuously or on a schedule. See the detailed demo workflow and safety section below.

For local preview, run `python -m http.server 8000 --directory docs` and visit `http://localhost:8000/` on the same computer.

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

The experimental manual demo-order workflows below use a separate code path. A passing readiness check does not guarantee that a demo order will succeed or that any strategy is profitable.

### Check a Deriv demo account

The `python -m forex_bot.deriv_account` command performs an authenticated **GET** to list Options accounts, displaying only active demo accounts. It does not place orders or start a bot. It requires a Deriv PAT application, app ID and personal access token, entered privately at hidden prompts on your own trusted computer; it does not save them. The endpoint's [documentation](https://developers.deriv.com/docs/options/get-accounts/) specifies `trade` scope even for account discovery. **A trade-scoped token may be able to place real trades if misused**, even though this check cannot; do not share it, store it in the repository, or enter it on an untrusted device. Revoke it if exposed. Deriv eligibility and permissions may vary. The account discovery check has succeeded against a Deriv demo account. The separate demo-order workflow described below has only been tested with mocks and requires explicit authorization before it can submit a virtual-funds contract.

### Run the demo account check with GitHub Actions

A manual workflow, `.github/workflows/deriv-demo-check.yml`, performs only the account discovery check; it never places orders and does not run on a schedule or on pushes. It only prints success or failure, not account details or API responses. It must first be committed and pushed and the workflow file must exist on the repository's default branch for GitHub's **Run workflow** button to appear. In GitHub repository Settings → Secrets and variables → Actions, create the repository secrets `DERIV_APP_ID` and `DERIV_API_TOKEN` yourself. Do not paste the values in chat. After reviewing the trusted code, go to Actions → Deriv demo account check → Run workflow, and choose a trusted branch. A successful check does not start demo trading.

**Security:** Deriv documents the account-list endpoint as requiring the `trade` scope. Such a token may be able to trade real accounts if misused. Only store it in a repository where you trust everyone who can modify and run workflows; a malicious workflow can exfiltrate secrets despite GitHub's masking. Review code and workflow changes before executing, use the least privileges Deriv provides, restrict access, and revoke the token if exposed. This workflow has unit tests but has not been tested with real credentials or against Deriv from GitHub Actions.

## Experimental demo contract execution (disabled by default)

**This is not live trading and has not been tested end to end against Deriv or GitHub Actions.** The manual workflow can buy fixed-duration EUR/USD CALL or PUT options with virtual funds; these are not ordinary forex positions or multipliers. The entire $1 virtual stake can be lost. There is no promise of profits and no live switch. Check that these products are offered for your demo account and jurisdiction before using the workflow.

### How it works

- Only a manual run on `main` can attempt a contract; there is no schedule. Both the `DEMO_TRADING_ENABLED` repository variable set to `true` and the explicit `PLACE_ONE_DEMO_TRADE` choice are required. Without both, no order is sent.
- The account list must contain exactly one active USD demo Options account with at least 100 virtual USD. The authenticated URL must be Deriv's exact demo WebSocket endpoint. The current balance and account identity are checked, and the portfolio must be empty before and after reserving a trade.
- On a fresh five-minute 5/20 SMA crossover, the workflow requests a five-minute fixed-duration CALL or PUT proposal. It accepts only a fresh quote costing at most 1 virtual USD; no crossover means no order. There is no martingale or automatic retry. A run can send at most one buy request.
- Before buying, the workflow creates a durable reservation in GitHub Issues. Any open journal entry blocks further trades; the same candle is never retried and a maximum of three reservations per UTC day are allowed, including failed or skipped reservations. Workflow concurrency serializes this project's trade and reconciliation runs. These limits do not control manual trades or other applications.
- After a confirmed buy, run **Deriv demo trade reconciliation** manually after expiry. It checks the recorded contract, and closes the issue only after Deriv confirms it is closed and returns profit; contracts closed early can also be recorded as closed. **Deriv demo trading report** summarizes recorded wins, losses, virtual P&L and unresolved entries. The report is not an audited statement or a measure of live performance.
- If a buy response is lost or a reservation remains `reserved`, its outcome is unknown. The bot intentionally stays locked. Check Deriv's demo portfolio and transaction history manually; seek Deriv support if uncertain. Close the journal issue manually only after verifying what happened. Do not blindly retry or delete journal issues. Re-run the reconciliation workflow for a known purchased contract; never rerun an old order job.

### Before opting in

1. Confirm the **Deriv demo strategy check** works, review code and safety rules, and understand that the order/reconciliation endpoints have only mock tests. The account list and public signal were tested separately, not the order lifecycle.
2. The journal uses GitHub Issues and needs Issues enabled and GitHub Actions permission to write issues. **Issue contents are visible to everyone who can view the repository**: they contain demo trade timestamps, direction, contract ID, account-ID hash and virtual results, but never the token. Use a private trusted repository if that visibility is inappropriate. Anyone able to edit workflow code or issues could compromise the safeguards or exfiltrate secrets. Do not use untrusted branches, forks, runners or collaborators.
3. In Settings → Secrets and variables → Actions → **Variables**, optionally create `DEMO_TRADING_ENABLED` with value `true`. Leave it unset or change it to `false` to stop future purchases. This does not close an existing demo contract. Keep `DERIV_APP_ID` and `DERIV_API_TOKEN` as Actions **secrets**; a trade-scoped token could access real accounts if misused.
4. Only when ready, open Actions → **Deriv demo trade (manual)** → Run workflow, choose `main` and explicitly select `PLACE_ONE_DEMO_TRADE`. The default is `NO`. A successful run may still report no crossover and place nothing.
5. Review the run and the journal issue. After the contract expires, run **Deriv demo trade reconciliation** on `main`; then run **Deriv demo trading report** as desired. GitHub Actions is not a reliable real-time trading or monitoring service; the five-minute contract relies on Deriv settlement, and reconciliation runs only when requested.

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
