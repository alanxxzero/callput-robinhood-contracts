# Stock Token Yield Booster

> **Demo.** This vault and console are a demonstration. The contracts are not audited. Use only small amounts you can afford to lose.

A per-user vault on Robinhood Chain that sells CallPut call spreads against
stock collateral. The vault puts a Robinhood Stock Token (NVDA) or WETH into
Morpho Blue as collateral and borrows the USDG that a Sell Call Spread needs.
It then opens the spread through this repository's `PositionManager`, parks
idle USDG in steakUSDG, and can buy more of the same stock with realized profit.

> **Status: unaudited pilot.** It has only run on mainnet with very small
> amounts from a test wallet (see [Mainnet runs](#mainnet-runs)). Options can
> lose money, Morpho debt accrues interest and can be liquidated, and CallPut
> fills are asynchronous. Robinhood Stock Tokens are not legal ownership of the
> underlying shares and are not offered to US persons.

This folder is a separate feature and is self-contained. It does not change
anything under `contracts/`, `deployments/` or the root Hardhat and Foundry
builds. It has its own Foundry project (Solidity 0.8.28, Cancun) and a static
wallet console.

| Path | What it is |
| --- | --- |
| [`contracts/`](contracts) | `StockIncomeVault`, `CycleMath`, interfaces, unit and mainnet-fork tests (Foundry) |
| [`wallet/`](wallet) | Single-page wallet console that deploys and runs vaults from a browser wallet. No backend |

Public console: <https://structured-robin.callput.app> (also served at
<https://callput-yield-booster-arbitrum.vercel.app>)

## How it works

One vault serves one owner and one collateral asset. Every balance sits in
the vault, so nothing is pooled and every amount can be traced to the owner.

```text
enter   USDG --(Uniswap v3 pool)--> stock token --> Morpho supplyCollateral
cycle   borrow the USDG shortfall --> CallPut Sell Call Spread request --> keeper fill (async)
        --> expiry --> settle --> realized profit --> buy the same stock --> add collateral
exit    close or settle options --> repay all Morpho debt --> return collateral and USDG
idle    USDG between steps sits in steakUSDG and comes back out when a step needs it
```

Stages: `Idle -> OpenRequested -> Active -> (CloseRequested) -> Idle`.

### CallPut calls

The vault is an ordinary contract and holds the option position itself. It
does not use a CallPut trading account. The interfaces in
[`contracts/src/interfaces/ICallPut.sol`](contracts/src/interfaces/ICallPut.sol)
are derived from this repository at commit `4461623`.

| Step | Call |
| --- | --- |
| Validate legs | `Controller.validateOpenPosition` (strategy 6, two legs) |
| Open | `PositionManager.createOpenPosition{value: executionFee}` with `path = [USDG]`. The USDG approval to the `Controller` is the exact collateral amount and is reset to zero in the same call |
| Fill check | `syncOpen` reads `PositionManager.openPositionRequests(key)` (status, `sizeOut`, `amountOut`) and checks the ERC-1155 balance. USDG or option-token donations cannot fake a fill or refund |
| Early close | `PositionManager.createClosePosition`, then `syncClose` reads `closePositionRequests(key)` |
| Expiry | `SettleManager.settlePosition(path, index, tokenId, 0, false)` |
| Option tokens | `OptionsToken.setApprovalForAll(Controller)` at deploy, for close and settle transfers |

### Roles and limits

- **Owner:** deposits, sets the policy, closes early, exits. Only the owner
  can take anything out of the vault. `finalizeExit` returns collateral, USDG
  and leftover execution-fee ETH to the owner. `rescueParked` (after an exit)
  and `withdrawEth` send to an address the owner names.
- **Keeper (optional):** may call `openCycle` and `settleCycle` only while the
  owner's `Policy` is valid. It can never withdraw. With no keeper set, the
  owner signs every cycle.
- **Policy:** `validUntil`, `maxCycles`, `maxLtv` (must stay below the market
  LLTV), `maxDebt`, `minBuffer`, `maxCollateralPerCycle`, `minLeg1OtmBps`
  (the Sell Call strike must sit this far above the share price),
  `maxSlippageBps` (at most 5%; reinvest swaps are checked against the Morpho
  oracle), `reinvestCap`, `minTrade`, `autoReinvest`.
- **Spread checks:** only strategy 6 with two legs and an upper strike above
  the lower one. The size sold can never exceed the share-equivalent collateral
  (`OverCoverage`). A paused stock-token oracle blocks new cycles.
- After `finalizeExit` the vault is closed for good. A new position deploys a
  new vault.

### Idle USDG parking

Morpho Blue pays nothing on collateral. The vault therefore deposits idle USDG
into steakUSDG (`0xBeEff033F34C046626B8D0A041844C5d1A5409dd`, a Morpho
Vault V2 whose asset is USDG). Idle USDG includes the borrow buffer, the
premium, refunds and close proceeds. The vault withdraws it whenever a step
needs cash.

- Amounts under 0.01 USDG stay as cash.
- A failed deposit never blocks the caller; the USDG stays as cash.
- Park and unpark revert with `EarnNeedsGas` unless 1.2M gas is left. Without
  this floor, gas estimation can settle on a limit where the ERC-4626 call runs
  out of gas inside `try/catch` and the real transaction then fails.
- The owner can turn parking off (`setParking`). If steakUSDG cannot pay out
  during an exit, the owner can top up the vault and recover the shares later
  with `rescueParked`.
- Deploying with `earn = address(0)` turns parking off permanently.

## Addresses (Robinhood Chain 4663)

CallPut addresses are in [`deployments/robinhood-mainnet.json`](../../deployments/robinhood-mainnet.json).
The vault also uses:

| Contract | Address |
| --- | --- |
| Morpho Blue | `0x9D53d5E3bd5E8d4Cbfa6DB1ca238AEA02E651010` |
| steakUSDG (Morpho Vault V2) | `0xBeEff033F34C046626B8D0A041844C5d1A5409dd` |
| USDG | `0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168` |
| NVDA Stock Token | `0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC` |
| WETH | `0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73` |
| Uniswap v3 NVDA/USDG 0.05% | `0xd4EB21209C4D6093f80B5b84f5C45cc093EA14a3` |
| Uniswap v3 WETH/USDG 0.01% | `0x52e65B17fB6E5BA00Ed806f37Afcd2DaA50271Ca` |

The Morpho market (`marketId`) is chosen per vault at deploy. The console
picks the qualifying market with the lowest USDG borrow rate.

## Build and test

### Contracts

```sh
cd integrations/stock-yield-booster/contracts
git clone --depth 1 --branch v1.9.7 https://github.com/foundry-rs/forge-std lib/forge-std
forge build
forge test
```

Fork tests run against Robinhood mainnet and are skipped when `RH_RPC_URL` is
unset. The public RPC rate-limits parallel suites, so run one suite at a time
or use a dedicated endpoint:

```sh
RH_RPC_URL=https://rpc.mainnet.chain.robinhood.com forge test --match-path "test/fork/*" -vv
```

The default option expiry in the fork tests is 2026-12-18
(`CALLPUT_EXPIRY=1797613200`). After that date, pass a listed expiry and strikes
with `CALLPUT_EXPIRY`, `CALLPUT_SHORT_STRIKE` and `CALLPUT_LONG_STRIKE`. The
full-cycle tests skip when `OptionsMarket.isTradingAllowedNow` reports the NVDA
market closed at the fork block.

| Suite | Covers |
| --- | --- |
| `CycleMath.t.sol` | Borrow, repay and reinvest math, blocked flags, fuzzed borrow-limit invariant (256 runs) |
| `RobinhoodFork.t.sol` | NVDA entry through Uniswap, borrow, CallPut request, keeper cancel refund, guards |
| `RobinhoodForkEth.t.sol` | WETH entry and request; WETH is not a scaled token |
| `RobinhoodForkFullCycle.t.sol` | Two NVDA cycles with fill, settlement, reinvest and exit (keeper simulated, parking on); donations cannot fake a refund or premium |
| `RobinhoodForkPark.t.sol` | Parking on at deploy, top-up parks and exit returns everything, on/off switch, cash under 0.01 USDG, 30-day interest, gas floor, owner-only control |

### Wallet console

```sh
cd integrations/stock-yield-booster/wallet
npm ci
NODE_USE_ENV_PROXY=1 node build.mjs   # NODE_USE_ENV_PROXY only behind a proxy
python3 -m http.server -d dist 8090   # open http://127.0.0.1:8090/standalone.html
```

`build.mjs` bundles the page into one HTML file and embeds a snapshot of
CallPut call implied volatility from the public market-data endpoint. If the
fetch fails, the saved `iv-snapshot.json` is used. The page needs no other
network access than the wallet's RPC.

`vault-artifact.json` is the compiled `StockIncomeVault` that the console
deploys. Its bytecode and ABI are identical to `forge build` output of
`contracts/` (checked for this PR). To refresh it after a contract change:

```sh
node -e 'const o=require("../contracts/out/StockIncomeVault.sol/StockIncomeVault.json");require("fs").writeFileSync("vault-artifact.json",JSON.stringify({contractName:"StockIncomeVault",abi:o.abi,bytecode:o.bytecode.object}))'
```

The console:

- deploys a vault for the chosen asset, buys any missing stock on Uniswap,
  supplies it to Morpho, saves the policy and opens the spread;
- auto-picks strike pairs from listed CallPut strikes (Conservative, Balanced,
  High yield);
- shows Est. max APR next to max loss and the chance of finishing above the
  Sell Call, as estimates even before a wallet connects;
- shows, before signing, where the assets go in four steps (deposit to Morpho,
  borrow USDG, sell the spread on CallPut, settle and repay at expiry);
- flags a closed US stock market in the header, since CallPut quotes for stock
  tokens can be wider then;
- tracks positions, rolls, settles, closes early and exits.

With an EIP-5792 wallet that supports atomic batches (for example an EIP-7702
smart account), buy, approve, deposit, policy and order go out as one approval.
Other wallets get one approval per step.

End-to-end tests drive the built page with Playwright against an Anvil fork,
with a simulated CallPut keeper:

```sh
npm run test:fork          # orders, asset flow, new vault, roll, settle, exits, guide, 390px layout
npm run test:fork:batch    # same flow with one-approval batching
npm run test:recover       # load existing mainnet vaults
```

## Mainnet runs

All runs used real funds in tiny amounts from a test wallet
(`0xA0a42cd41f3a36A31F19C0299d19F7a868188947`), and the production CallPut
keeper filled every request. No fork or simulation was involved.

| Date (UTC) | Vault | Path | Result |
| --- | --- | --- | --- |
| 2026-11-26 – 27 | [`0x3dee9ad9…13ceee`](https://robinhoodchain.blockscout.com/address/0x3dee9ad97a22f03f492087cbe669fff5c713ceee) | ETH, direct contract calls | Two cycles filled about 1 s after the request; early close; first vault-held `SettleManager.settlePosition` at expiry; full exit |
| 2026-12-02 | [`0x5F039716…0E8F38`](https://robinhoodchain.blockscout.com/address/0x5F0397163F86F1965a8F150AF5Ef5F8E5b0E8F38) | NVDA, through the wallet console | Morpho market auto-pick (0.03% borrow APR); fill about 9 s after the order; early close; full exit |
| 2026-12-03 – 04 | [`0xdBD43707…7BBCD2`](https://robinhoodchain.blockscout.com/address/0xdBD43707e7953a1A19bcF854fe5B6db4Da7BBCD2) | NVDA, through the console, parking on | Buffer parked in steakUSDG; fill after about 6 s; early close; `finalizeExit` redeemed every steakUSDG share |

Transactions of the 2026-12-03 – 04 run (NVDA 11DEC26 160/165 call spread):

| Time (UTC) | Call | Result | Transaction |
| --- | --- | --- | --- |
| 12-03 16:53:43 | Deploy vault | `parking() = true`, `earn() = steakUSDG` | `0x3b980524c74c410da2cdf1986cb7d214bb307c59173c00b636fb5f8824301827` |
| 12-03 16:54:36 | `depositStock` | 0.0016 NVDA into Morpho | `0xc2fe52a790daf0b321ae131331f706ec624fabe9a8bcd684a05fc978c884b6c0` |
| 12-03 16:54:37 | `setPolicy` | | `0x5c59511ca3871095cb6926b75a158b7aaefaf01815eae5dc87741136886a359b` |
| 12-03 16:54:39 | `openCycle` | Borrowed 0.018 USDG, parked the 0.01 USDG buffer | `0x290b711c87cc7556ef474e9c0915cf38441d0e472b09909d9b9b6eadd2d3d2d5` |
| 12-03 16:54:45 | `syncOpen` | Size 0.0015856, premium 0.001642 USDG | `0x4ce59ca22660cd3d5faa6e364ee5e52254704cd4fe4118c79670766ae01d44e3` |
| 12-04 14:51:04 | `closeEarly` | | `0x788b6329053a468f2ce3811b094b79df38f14a19db7ade1d42a2a509d4c6a362` |
| 12-04 14:51:09 | `syncClose` | Proceeds 0.007489 USDG, P&L +0.001131 USDG | `0x39cb283de7b238f8be6096c64c7228d8c8f04084b87b9e140c8400684c997c51` |
| 12-04 14:51:11 | `finalizeExit` | Redeemed 0.01 USDG of steakUSDG, repaid 0.018001 USDG, returned 0.0016 NVDA and 0.00113 USDG | `0xd3958592a2effaa4661636b41747c42b0502670e4eabd2067b31333e733e78f6` |

After the exit the vault reads stage 0, zero Morpho debt and collateral, zero
steakUSDG shares and `parking() = false`. The whole run cost 0.000295 ETH: gas
plus two CallPut execution fees of 0.00006 ETH each. Interest on 0.01 USDG over
22 hours was below one USDG unit. `RobinhoodForkPark.t.sol` shows interest
accruing at size: 1,000 USDG parked for 30 days earned 2.88 USDG.

## Not included or not yet verified

- No audit. No production keeper service and no vault factory.
- The oracle check reads the Morpho oracle and the stock-token pause flag only.
  Chainlink staleness and L2 sequencer uptime checks are still a TODO.
- On mainnet, unparking during `settleCycle` and one-approval batching
  (EIP-5792) have not run yet. Both pass in the fork tests.
- Single-leg strategies are disabled on CallPut, and the vault only sells
  two-leg call spreads.
