# EUR/USD option duration and quote investigation

## Summary

The demo quote workflow reported Q7, a generic request/contract validation error on its five-minute EUR/USD CALL. That error did not include an exact reason. A separate, **unauthenticated public** Deriv API investigation, run 2026-11-30 around 12:30–12:31 UTC, strongly suggests that the requested duration was the problem: public EUR/USD five-minute CALL and PUT proposals were rejected with `ContractBuyValidationError`, `details.field: duration`, and “Trading is not offered for this duration.” The public `contracts_for` response listed 15 minutes as the minimum for intraday EUR/USD CALL and PUT contracts at that time.

This is a strong match, **not proof of the exact reason in the user's authenticated demo response**, which was deliberately not recorded. Public offerings are not account-specific; account, region, market conditions, product availability, and Deriv rules may differ or change. The existing demo trade code still requests five-minute contracts. We did not change its duration, the strategy, or any order/reconciliation code. Avoid running demo trades until this mismatch is independently reviewed. The existing quote checker now requests **15-minute samples only**, independently of signals; this is not an instruction or change to the trading strategy.

## Investigation method and observations

The experiments used only `wss://api.derivws.com/trading/v1/options/ws/public`, with no credentials, no authenticated account, and no buy or sell calls. We sent one public `contracts_for` request and separate public `proposal` requests; quote IDs were not recorded. Evidence is captured in the [first public diagnostic run](https://github.com/johnAzani/Trading-bot/actions/runs/46419313427), [boundary diagnostic run](https://github.com/johnAzani/Trading-bot/actions/runs/46419405879), its [public check summary](https://github.com/johnAzani/Trading-bot/runs/141850428452), and a [follow-up including public contract descriptions](https://github.com/johnAzani/Trading-bot/runs/141851769795). Those public snapshots are not equivalent to a private demo quote or a trade.

| Public request | Observation at that time |
| --- | --- |
| EUR/USD `contracts_for` | Intraday CALL and PUT listed minimum `15m` and maximum `1d`; daily entries also listed. |
| EUR/USD CALL, $1 stake, 5 minutes | Duration rejected. |
| EUR/USD PUT, $1 stake, 5 minutes | Duration rejected. |
| EUR/USD CALL, $10 stake, 5 minutes | Duration rejected; merely increasing stake did not resolve this test. |
| EUR/USD CALL, $1 stake, 14 minutes | Duration rejected. |
| EUR/USD CALL, $1 stake, 15 minutes | Public proposal returned, cost $1, potential payout $1.70. |
| EUR/USD PUT, $1 stake, 15 minutes | Public proposal returned, cost $1, potential payout $1.92. |
| EUR/USD CALL, $1 stake, 1 hour | Public proposal returned, cost $1, potential payout $1.79. |
| Volatility 100 index CALL, $1 stake, 5 minutes | Public proposal returned; this is a different synthetic instrument, not EUR/USD, and does not establish availability on the demo account. |

Every quote is an ephemeral example; prices, rules and eligible durations may change. The public `contracts_for` list and successful public proposals do **not** guarantee the user's demo account can obtain or buy the same contract. `contracts_for` lists product metadata rather than promising that a specific quote can be executed; its barrier count should not be used alone to infer a proposal's exact terms. The example requests did not add a barrier. A follow-up public quote described CALL as winning when the exit is strictly higher than the entry spot at 15 minutes, and PUT as strictly lower. Its payouts had already moved to $1.71 and $1.91 respectively, illustrating that snapshots can change. No terms or durations were altered automatically to obtain an order.

## API details and limitations

- Deriv's [current proposal request schema](https://developers.deriv.com/schemas/proposal_request.schema.json) names the field `underlying_symbol` and supports `CALL`, `PUT`, stake basis, and a duration expressed in minutes. The request's syntax being schema-valid does not mean a particular market offers the requested duration. The [API comparison](https://developers.deriv.com/comparison/proposal/) documents the rename from legacy `symbol` to `underlying_symbol`.
- The [contracts-for response schema](https://developers.deriv.com/schemas/contracts_for_response.schema.json) says its list is account-filtered **when authenticated**. The public list is not a personal eligibility check. Ask the broker for account-specific terms if uncertain.
- Deriv's [trading terms](https://smarttrader.deriv.com/en/trading) describe Rise/Fall in terms of entry and exit spots and strict higher/lower conditions, with other rules including possible refunds. Always inspect the **actual contract terms**; the result depends on the product purchased, not merely a candle close. Some legacy documentation describes direction codes inconsistently, so do not rely on that page alone to map a live contract. No purchase or settlement has been verified here.
- The read-only quote check connects to a validated demo endpoint, verifies demo identity and balance, and requests two 15-minute quotes at $1 virtual stake. It never sends a buy/sell request and doesn't print account IDs, session URLs, response bodies or proposal IDs. Its selection is deliberately unrelated to the five-minute strategy signal. It may fail due to availability, permissions, price limits, staleness or network issues.

## Payout arithmetic—not evidence of an edge

For a simplified all-or-nothing option with fixed cost `C`, total winning payout `P`, no refunds, taxes or additional costs, and zero on a loss, expected net outcome is `win_probability × P − C`. The break-even win probability is `C / P`. This is an illustration, not a forecast and not a substitute for contract-specific terms.

Using only the public snapshots above: at $1 cost and $1.70 potential total payout, break-even would be about **58.8%**; at $1 cost and $1.92 payout it would be about **52.1%**. The $1.70 payout includes the original $1 cost, so its net gain on a win would be $0.70, not $1.70. A loss could consume the full cost. The two prices are single quotes at one moment, not average or future prices. Refunds, changes in payout, execution, taxes, account conditions and other costs change the calculation.

## What the historical results do and do not show

The submitted 90-day screenshot showed 1,147 hypothetical signals: 555 next five-minute closes in the signal direction, 549 opposite, 41 unchanged and 2 unavailable. Among the 1,104 non-flat observed comparisons, 555/1,104 is about **50.3%**; this conditional percentage excludes flats and unavailable observations. The screen showed 17,963 of 25,920 calendar slots, 7,957 unobserved slots, and 14 gaps. Weekend closures can explain some missing slots, but the report cannot distinguish closures from missing provider data. A larger sample does not repair missing data, sampling bias, changing market regimes or dependence between signals.

The study compares the signal candle close with the **next five-minute candle close**. It does not test a 15-minute option, whose expiry is a different horizon, nor does it include entry/expiry ticks, latency, payouts, account restrictions, journal limits or actual settlement. Its 50.3% must not be compared directly with the illustrative 15-minute break-even thresholds as though they were the same sample or contract. The earlier/later split is descriptive, not a trained model or proof of generalization. Repeatedly choosing rules after looking at the same data adds selection bias.

## Sensible next steps

1. Run the **read-only 15-minute demo quote** workflow as an account-specific availability check, not a trade. If it fails, share only the fixed diagnostic; never share credentials.
2. Separately design a 15-minute-horizon historical review, using three consecutive five-minute candles where available, clear gaps and boundaries, and no future information. Even that would be a directional proxy rather than an options P&L backtest.
3. Before any optional demo purchase, separately agree on strategy duration and risk, verify current contract terms and account eligibility, and account for entry/settlement ticks, fees and journal controls. A real demo order and its reconciliation remain unverified end to end. Do not infer live profitability or enable live trading from any of these checks.
