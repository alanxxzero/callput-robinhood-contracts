// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IERC20, IStockToken} from "./interfaces/IERC20.sol";
import {IMorpho, IMorphoOracle, Id, MarketParams, Market, Position} from "./interfaces/IMorpho.sol";
import {IUniswapV3Pool, IUniswapV3SwapCallback} from "./interfaces/IUniswapV3.sol";
import {
    ICallPutPositionManager,
    ICallPutSettleManager,
    ICallPutController,
    IERC1155Minimal
} from "./interfaces/ICallPut.sol";
import {IERC4626} from "./interfaces/IERC4626.sol";
import {CycleMath} from "./libraries/CycleMath.sol";

/// @title StockIncomeVault (pilot scaffold — NOT AUDITED, NOT FOR FUNDS)
/// @notice One vault per user and per collateral asset (a Robinhood Stock Token such as NVDA, or WETH).
///         It holds the user's Morpho position and CallPut
///         option tokens so every balance is attributable without pooled accounting.
///
///   enter:   USDG --(Uniswap v3 pool)--> stock token --> Morpho supplyCollateral
///   cycle:   Morpho borrow shortfall --> CallPut Sell Call Spread request --> keeper fill (async)
///            --> expiry --> settle --> realized profit --> buy same stock --> add collateral --> next cycle
///   exit:    stop cycling --> close/settle options --> repay all Morpho debt --> withdraw collateral
///   idle:    USDG the vault holds between steps (borrow buffer, refunds, close proceeds, settlement) is parked
///            in an ERC-4626 vault (steakUSDG) and taken back out whenever a step needs it. Morpho Blue pays
///            nothing on collateral, so this is the only place the vault's idle balance earns.
///
/// The keeper can only call cycle functions and only inside the owner's Policy. It can never
/// withdraw collateral or USDG to any address.
contract StockIncomeVault is IUniswapV3SwapCallback {
    // ------------------------------------------------------------------ constants
    uint8 internal constant STRATEGY_SELL_CALL_SPREAD = 6;
    uint160 internal constant MIN_SQRT_RATIO_PLUS_ONE = 4295128740;
    uint160 internal constant MAX_SQRT_RATIO_MINUS_ONE = 1461446703485210103287273052203988822378723970341;
    uint256 internal constant BPS = 10_000;
    /// @dev Idle USDG below this stays as cash (0.01 USDG): not worth a deposit, and tiny deposits can mint 0 shares.
    uint256 internal constant MIN_PARK = 10_000;
    /// @dev Gas a park/unpark needs on hand before it starts (a Morpho Vault V2 deposit costs ~0.55M). Without this
    ///      floor, gas estimation settles on a limit where the ERC-4626 call runs out of gas inside try/catch,
    ///      and the real transaction then reverts for lack of gas to finish.
    uint256 internal constant EARN_GAS = 1_200_000;
    uint8 internal constant REQUEST_CANCELLED = 1;
    uint8 internal constant REQUEST_EXECUTED = 2;

    // ------------------------------------------------------------------ immutables
    address public immutable owner;
    IMorpho public immutable morpho;
    Id public immutable marketId;
    IERC20 public immutable usdg;
    /// @dev Collateral asset. Robinhood Stock Tokens expose ERC-8056 uiMultiplier()/oraclePaused(); WETH does not.
    IStockToken public immutable stock;
    bool public immutable scaledToken;
    address public immutable oracle;
    address public immutable irm;
    uint256 public immutable lltv;
    IUniswapV3Pool public immutable pool;
    bool public immutable stockIsToken0;
    ICallPutPositionManager public immutable positionManager;
    ICallPutSettleManager public immutable settleManager;
    ICallPutController public immutable controller;
    IERC1155Minimal public immutable optionsToken;
    uint16 public immutable underlyingIndex;
    /// @notice ERC-4626 vault for idle USDG; address(0) turns parking off for good.
    IERC4626 public immutable earn;

    // ------------------------------------------------------------------ config & state
    struct Config {
        IMorpho morpho;
        Id marketId;
        IUniswapV3Pool pool;
        ICallPutPositionManager positionManager;
        ICallPutSettleManager settleManager;
        ICallPutController controller;
        IERC1155Minimal optionsToken;
        uint16 underlyingIndex;
        IERC4626 earn; // address(0) = never park idle USDG
    }

    /// @notice Owner-approved limits. All amounts USDG 6dp; ratios WAD; bps for slippage/OTM.
    struct Policy {
        address keeper; // address(0) => owner signs every cycle
        uint64 validUntil;
        uint32 maxCycles;
        uint16 maxSlippageBps; // vs Morpho oracle on reinvest swaps
        uint16 minLeg1OtmBps; // Leg 1 strike >= share price * (1 + bps): "normal"/"high" policy floor
        bool autoReinvest;
        uint256 maxLtv; // product cap on total debt / collateral value, must be < LLTV
        uint256 maxDebt;
        uint256 minBuffer;
        uint256 reinvestCap; // per cycle
        uint256 minTrade;
        uint256 maxCollateralPerCycle;
    }

    enum Stage {
        Idle,
        OpenRequested,
        Active,
        CloseRequested
    }

    struct Cycle {
        uint256 optionTokenId;
        uint40 expiry;
        uint256 collateralPosted;
        bytes32 requestKey; // CallPut open (or, after closeEarly, close) request — the source of truth for fills
        uint256 premiumReceived;
        uint256 size; // option token balance (18dp of the underlying)
        uint256 debtAtOpen;
    }

    Policy public policy;
    Stage public stage;
    Cycle public cycle;
    bool public exiting;
    /// @notice Owner switch for parking idle USDG in `earn` (on at deploy when `earn` is set).
    bool public parking;
    uint32 public cyclesCompleted;
    uint256 private _locked = 1;

    // ------------------------------------------------------------------ events
    event PolicySet(Policy policy);
    event CollateralAdded(uint256 tokens, uint256 usdgSpent);
    event Funded(CycleMath.FundingAction action, uint256 amount, uint256 newDebt);
    event OpenRequested(bytes32 requestKey, uint256 optionTokenId, uint40 expiry, uint256 collateralPosted);
    event OpenSynced(bool filled, uint256 size, uint256 premiumReceived);
    /// @param pnl premium + close proceeds - collateral posted (USDG, before interest)
    event CloseSynced(bool closed, uint256 proceeds, int256 pnl);
    event CycleSettled(
        uint32 indexed cycleNo,
        uint256 collateralReturned,
        uint256 interest,
        int256 realizedProfit,
        uint256 reinvestedUsdg,
        uint256 tokensAdded
    );
    event ExitRequested();
    event Exited(uint256 debtRepaid, uint256 collateralReturned, uint256 usdgReturned);
    event Parked(uint256 usdgIn, uint256 shares);
    event Unparked(uint256 usdgOut);
    event ParkingSet(bool on);

    // ------------------------------------------------------------------ errors
    error NotOwner();
    error NotAuthorized();
    error WrongStage(Stage expected, Stage actual);
    error PolicyExpired();
    error InvalidConfig();
    error InvalidSpread();
    error Leg1TooClose(uint256 shortStrikeUsdg, uint256 minStrikeUsdg);
    error OverCoverage(uint256 shares, uint256 collateralShares);
    error OverCycleCap(uint256 amountIn, uint256 cap);
    error FundingBlocked(uint8 flags, uint256 shortfall);
    error OpenPending();
    error NotExpired();
    error OraclePaused();
    error Slippage(uint256 out, uint256 minOut);
    error Shortfall(uint256 needed);
    error Reentrancy();
    error EarnNeedsGas();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    modifier onlyOperator() {
        if (msg.sender != owner) {
            if (msg.sender != policy.keeper || policy.keeper == address(0)) revert NotAuthorized();
            if (block.timestamp > policy.validUntil) revert PolicyExpired();
        }
        _;
    }

    modifier nonReentrant() {
        if (_locked != 1) revert Reentrancy();
        _locked = 2;
        _;
        _locked = 1;
    }

    constructor(address owner_, Config memory c) {
        MarketParams memory mp = c.morpho.idToMarketParams(c.marketId);
        address t0 = c.pool.token0();
        address t1 = c.pool.token1();
        bool s0 = t0 == mp.collateralToken;
        if (mp.loanToken == address(0) || !(s0 ? t1 == mp.loanToken : (t1 == mp.collateralToken && t0 == mp.loanToken))) {
            revert InvalidConfig();
        }
        owner = owner_;
        morpho = c.morpho;
        marketId = c.marketId;
        usdg = IERC20(mp.loanToken);
        stock = IStockToken(mp.collateralToken);
        (bool ok, bytes memory ret) = mp.collateralToken.staticcall(abi.encodeWithSelector(IStockToken.uiMultiplier.selector));
        scaledToken = ok && ret.length == 32;
        oracle = mp.oracle;
        irm = mp.irm;
        lltv = mp.lltv;
        pool = c.pool;
        stockIsToken0 = s0;
        positionManager = c.positionManager;
        settleManager = c.settleManager;
        controller = c.controller;
        optionsToken = c.optionsToken;
        underlyingIndex = c.underlyingIndex;
        earn = c.earn;
        if (address(c.earn) != address(0)) {
            if (c.earn.asset() != mp.loanToken) revert InvalidConfig();
            parking = true;
        }

        IERC20(mp.collateralToken).approve(address(c.morpho), type(uint256).max);
        IERC20(mp.loanToken).approve(address(c.morpho), type(uint256).max);
        // Controller moves option tokens on settle/close (pluginERC1155Transfer).
        c.optionsToken.setApprovalForAll(address(c.controller), true);
    }

    receive() external payable {} // ETH for CallPut execution fees

    // ================================================================== owner setup
    function setPolicy(Policy calldata p) external onlyOwner {
        if (p.maxLtv >= lltv || p.maxSlippageBps > 500) revert InvalidConfig();
        policy = p;
        emit PolicySet(p);
    }

    function depositStock(uint256 amount) external onlyOwner nonReentrant {
        _pull(stock, amount);
        morpho.supplyCollateral(_params(), amount, address(this), "");
        emit CollateralAdded(amount, 0);
    }

    /// @notice Buy the stock on Uniswap with the owner's USDG and add it as collateral.
    function buyAndDeposit(uint256 usdgIn, uint256 minTokensOut) external onlyOwner nonReentrant {
        _pull(usdg, usdgIn);
        uint256 out = _swapUsdgForStock(usdgIn, minTokensOut); // owner sets the bound from a fresh quote
        morpho.supplyCollateral(_params(), out, address(this), "");
        emit CollateralAdded(out, usdgIn);
    }

    function topUpUsdg(uint256 amount) external onlyOwner nonReentrant {
        _pull(usdg, amount);
        _park();
    }

    /// @notice Turn parking of idle USDG on or off. Off takes everything back out of `earn` as USDG.
    function setParking(bool on) external onlyOwner nonReentrant {
        if (on && (address(earn) == address(0) || exiting)) revert InvalidConfig();
        parking = on;
        emit ParkingSet(on);
        if (on) _park();
        else if (!_unparkAll()) revert Shortfall(parkedUsdg());
    }

    /// @notice After a full exit, send whatever is still parked to `to` (only needed if `earn` couldn't pay
    ///         out during finalizeExit). Redeems as USDG, or hands over the shares if redeeming fails.
    function rescueParked(address to) external onlyOwner nonReentrant {
        (uint256 debt,) = _debtAndCollateral();
        if (!exiting || debt > 0 || address(earn) == address(0)) revert NotAuthorized();
        uint256 s = earn.balanceOf(address(this));
        if (s == 0) return;
        try earn.redeem(s, to, address(this)) returns (uint256 assets) {
            emit Unparked(assets);
        } catch {
            require(earn.transfer(to, s), "shares");
        }
    }

    // ================================================================== cycle
    struct OpenParams {
        bytes32 shortCallId; // Leg 1: sell call (lower strike)
        bytes32 longCallId; // Leg 2: buy protective call (higher strike)
        uint256 collateralUsdg; // amountIn = spread width * size
        uint256 minSize; // min option tokens out (18dp)
    }

    /// @notice Borrow only the shortfall (or repay the excess) and queue a Sell Call Spread request.
    /// A queued request is not a fill: call syncOpen() after the keeper executes or cancels it.
    function openCycle(OpenParams calldata p) external payable onlyOperator nonReentrant returns (bytes32 requestKey) {
        if (stage != Stage.Idle) revert WrongStage(Stage.Idle, stage);
        if (exiting) revert NotAuthorized();
        Policy memory pol = policy;
        if (cyclesCompleted >= pol.maxCycles) revert PolicyExpired();
        if (p.collateralUsdg > pol.maxCollateralPerCycle) revert OverCycleCap(p.collateralUsdg, pol.maxCollateralPerCycle);

        (bool[4] memory isBuys, bytes32[4] memory ids, bool[4] memory isCalls) = _legs(p);
        (uint40 expiry, uint256 tokenId,) = controller.validateOpenPosition(underlyingIndex, 2, isBuys, ids, isCalls);
        uint256 price = _checkedOraclePrice();
        _checkSpread(tokenId, p.collateralUsdg, price, pol.minLeg1OtmBps);

        _unparkAll(); // parked USDG counts as cash, so the vault borrows only what is really missing
        uint256 newDebt = _fund(p.collateralUsdg, price, pol);

        requestKey = _submitOpen(p);
        _park(); // the buffer left after posting collateral

        cycle = Cycle({
            optionTokenId: tokenId,
            expiry: expiry,
            collateralPosted: p.collateralUsdg,
            requestKey: requestKey,
            premiumReceived: 0,
            size: 0,
            debtAtOpen: newDebt
        });
        stage = Stage.OpenRequested;
        emit OpenRequested(requestKey, tokenId, expiry, p.collateralUsdg);
    }

    /// @notice Reconcile the async CallPut request from CallPut's own request record (not from balances,
    ///         so USDG or option-token donations cannot fake a fill or a refund).
    function syncOpen() external nonReentrant {
        if (stage != Stage.OpenRequested) revert WrongStage(Stage.OpenRequested, stage);
        Cycle storage c = cycle;
        OpenRequest memory r = _openRequest(c.requestKey);
        if (r.account != address(this)) revert InvalidConfig();
        if (r.status == REQUEST_EXECUTED && r.sizeOut > 0) {
            // Tokens are transferred in the same keeper transaction; check they actually arrived.
            if (optionsToken.balanceOf(address(this), c.optionTokenId) < r.sizeOut) revert OpenPending();
            c.size = r.sizeOut;
            c.premiumReceived = r.amountOut; // USDG premium CallPut paid to this vault
            stage = Stage.Active;
            emit OpenSynced(true, r.sizeOut, r.amountOut);
            _park(); // the premium
        } else if (r.status == REQUEST_CANCELLED || r.status == REQUEST_EXECUTED) {
            // Cancelled/recovered: collateral refunded. Borrowed USDG stays as vault cash for the next try.
            stage = Stage.Idle;
            delete cycle;
            emit OpenSynced(false, 0, 0);
            _park(); // the refunded collateral
        } else {
            revert OpenPending();
        }
    }

    /// @notice After expiry: settle, compute realized profit, reinvest it into the same stock.
    function settleCycle() external onlyOperator nonReentrant {
        if (stage != Stage.Active) revert WrongStage(Stage.Active, stage);
        Cycle memory c = cycle;
        if (block.timestamp < c.expiry) revert NotExpired();

        _unparkAll();
        uint256 before = usdg.balanceOf(address(this));
        address[] memory path = new address[](1);
        path[0] = address(usdg);
        settleManager.settlePosition(path, underlyingIndex, c.optionTokenId, 0, false);
        uint256 returned = usdg.balanceOf(address(this)) - before;

        morpho.accrueInterest(_params());
        (uint256 debt,) = _debtAndCollateral();
        uint256 interest = debt > c.debtAtOpen ? debt - c.debtAtOpen : 0;
        // Execution fee is paid in ETH and tracked off-chain; it is not deducted here (counted once, in the report).
        int256 profit = CycleMath.realizedNetProfit(c.premiumReceived, c.collateralPosted, returned, interest, 0);

        (uint256 spent, uint256 added) = (0, 0);
        Policy memory pol = policy;
        if (pol.autoReinvest && !exiting) {
            spent = CycleMath.reinvestBudget(
                profit, usdg.balanceOf(address(this)), 0, pol.minBuffer, pol.reinvestCap, pol.minTrade
            );
            if (spent > 0) {
                added = _swapUsdgForStock(spent, _oracleMinOut(spent, pol.maxSlippageBps));
                morpho.supplyCollateral(_params(), added, address(this), "");
            }
        }
        unchecked {
            cyclesCompleted++;
        }
        stage = Stage.Idle;
        delete cycle;
        emit CycleSettled(cyclesCompleted, returned, interest, profit, spent, added);
        _park();
    }

    // ================================================================== exit
    function requestExit() external onlyOwner {
        exiting = true;
        emit ExitRequested();
    }

    /// @notice Optional early close of the active spread when CallPut quotes it. Async like opening.
    function closeEarly(uint256 minAmountOut) external payable onlyOwner nonReentrant returns (bytes32 requestKey) {
        if (stage != Stage.Active) revert WrongStage(Stage.Active, stage);
        address[] memory path = new address[](1);
        path[0] = address(usdg);
        requestKey = positionManager.createClosePosition{value: positionManager.executionFee()}(
            underlyingIndex, cycle.optionTokenId, cycle.size, path, minAmountOut, 0, false
        );
        cycle.requestKey = requestKey;
        stage = Stage.CloseRequested;
    }

    /// @notice Reconcile an early-close request from CallPut's request record.
    function syncClose() external nonReentrant {
        if (stage != Stage.CloseRequested) revert WrongStage(Stage.CloseRequested, stage);
        (address account, uint8 status, uint256 proceeds) = _closeRequest(cycle.requestKey);
        if (account != address(this)) revert InvalidConfig();
        if (status == REQUEST_EXECUTED) {
            // Closed. Proceeds may be zero when a sold spread is bought back at full width.
            Cycle memory c = cycle;
            int256 pnl = int256(c.premiumReceived) + int256(proceeds) - int256(c.collateralPosted);
            stage = Stage.Idle;
            delete cycle;
            unchecked {
                cyclesCompleted++;
            }
            emit CloseSynced(true, proceeds, pnl);
            _park();
        } else if (status == REQUEST_CANCELLED) {
            stage = Stage.Active; // request expired/recovered, position returned
            emit CloseSynced(false, 0, 0);
        } else {
            revert OpenPending();
        }
    }

    /// @notice Repay all Morpho debt (by shares, no dust), return collateral and USDG to the owner.
    /// @param maxTopUp USDG the owner allows the vault to pull to cover accrued interest and share rounding
    ///        (debt is rounded up, so repaying exactly the borrowed amount always leaves >= 1 unit short).
    function finalizeExit(uint256 maxTopUp) external onlyOwner nonReentrant {
        if (stage != Stage.Idle) revert WrongStage(Stage.Idle, stage);
        parking = false;
        _unparkAll(); // if `earn` can't pay out now, the owner tops up instead and rescueParked() recovers it later
        morpho.accrueInterest(_params());
        Position memory pos = morpho.position(marketId, address(this));
        (uint256 debt,) = _debtAndCollateral();
        uint256 bal = usdg.balanceOf(address(this));
        if (bal < debt) {
            uint256 need = debt - bal;
            if (need > maxTopUp) revert Shortfall(need);
            _pull(usdg, need);
        }
        if (pos.borrowShares > 0) morpho.repay(_params(), 0, pos.borrowShares, address(this), "");
        if (pos.collateral > 0) morpho.withdrawCollateral(_params(), pos.collateral, address(this), owner);
        uint256 left = usdg.balanceOf(address(this));
        if (left > 0) require(usdg.transfer(owner, left), "transfer");
        // Return leftover execution-fee ETH with a full-gas call (owners may be smart wallets / EIP-7702
        // accounts where transfer()'s 2300 gas fails). A failed ETH refund must never block the exit.
        if (address(this).balance > 0) {
            (bool sent,) = payable(owner).call{value: address(this).balance}("");
            sent; // if it failed, ETH stays in the vault and withdrawEth() can send it elsewhere
        }
        exiting = true;
        emit Exited(debt, pos.collateral, left);
    }

    /// @notice Recover ETH held for CallPut execution fees.
    function withdrawEth(address payable to) external onlyOwner nonReentrant {
        (bool ok,) = to.call{value: address(this).balance}("");
        require(ok, "eth");
    }

    // ================================================================== views
    function debtAndCollateral() external view returns (uint256 debt, uint256 collateralTokens) {
        return _debtAndCollateral();
    }

    /// @notice USDG value of the vault's shares in `earn` (what redeeming them now would pay).
    function parkedUsdg() public view returns (uint256) {
        if (address(earn) == address(0)) return 0;
        uint256 s = earn.balanceOf(address(this));
        return s == 0 ? 0 : earn.previewRedeem(s);
    }

    /// @notice USDG the vault can use: cash plus parked.
    function usdgOnHand() external view returns (uint256) {
        return usdg.balanceOf(address(this)) + parkedUsdg();
    }

    function currentLtv() external view returns (uint256) {
        (uint256 debt, uint256 col) = _debtAndCollateral();
        return CycleMath.ltv(debt, col, IMorphoOracle(oracle).price());
    }

    // ================================================================== Uniswap callback
    function uniswapV3SwapCallback(int256 amount0Delta, int256 amount1Delta, bytes calldata) external override {
        if (msg.sender != address(pool)) revert NotAuthorized();
        uint256 owed = uint256(amount0Delta > 0 ? amount0Delta : amount1Delta);
        require(usdg.transfer(msg.sender, owed), "transfer");
    }

    // ================================================================== ERC-1155 receiver
    function onERC1155Received(address, address, uint256, uint256, bytes calldata) external pure returns (bytes4) {
        return this.onERC1155Received.selector;
    }

    function onERC1155BatchReceived(address, address, uint256[] calldata, uint256[] calldata, bytes calldata)
        external
        pure
        returns (bytes4)
    {
        return this.onERC1155BatchReceived.selector;
    }

    function supportsInterface(bytes4 id) external pure returns (bool) {
        return id == 0x4e2312e0 || id == 0x01ffc9a7; // IERC1155Receiver, IERC165
    }

    // ================================================================== internals
    /// @dev Subset of PositionManager.openPositionRequests, ABI-decoded from a static tuple (avoids stack-too-deep).
    struct OpenRequest {
        address account;
        uint16 underlyingAssetIndex;
        uint40 expiry;
        uint256 optionTokenId;
        uint256 minSize;
        uint256 amountIn;
        uint256 minOutWhenSwap;
        bool isDepositedInNAT;
        uint40 blockTime;
        uint8 status;
        uint256 sizeOut;
        uint256 executionPrice;
        uint40 processBlockTime;
        uint256 amountOut;
    }

    function _openRequest(bytes32 key) internal view returns (OpenRequest memory r) {
        (bool ok, bytes memory ret) =
            address(positionManager).staticcall(abi.encodeCall(ICallPutPositionManager.openPositionRequests, (key)));
        require(ok && ret.length >= 14 * 32, "request");
        r = abi.decode(ret, (OpenRequest));
    }

    function _closeRequest(bytes32 key) internal view returns (address account, uint8 status, uint256 proceeds) {
        (bool ok, bytes memory ret) =
            address(positionManager).staticcall(abi.encodeCall(ICallPutPositionManager.closePositionRequests, (key)));
        require(ok && ret.length >= 13 * 32, "request");
        assembly {
            account := mload(add(ret, 0x20)) // word 0
            status := mload(add(ret, 0x140)) // word 9
            proceeds := mload(add(ret, 0x160)) // word 10
        }
    }

    function _params() internal view returns (MarketParams memory) {
        return MarketParams(address(usdg), address(stock), oracle, irm, lltv);
    }

    function _pull(IERC20 token, uint256 amount) internal {
        require(token.transferFrom(msg.sender, address(this), amount), "transferFrom");
    }

    function _debtAndCollateral() internal view returns (uint256 debt, uint256 collateralTokens) {
        Position memory pos = morpho.position(marketId, address(this));
        Market memory m = morpho.market(marketId);
        debt = CycleMath.borrowSharesToAssetsUp(pos.borrowShares, m.totalBorrowAssets, m.totalBorrowShares);
        collateralTokens = pos.collateral;
    }

    /// @dev Shares per token unit (WAD). 1.0 for plain ERC-20 collateral such as WETH.
    function _multiplier() internal view returns (uint256) {
        return scaledToken ? stock.uiMultiplier() : 1e18;
    }

    function _checkedOraclePrice() internal view returns (uint256 price) {
        if (scaledToken && stock.oraclePaused()) revert OraclePaused();
        price = IMorphoOracle(oracle).price();
        // TODO(pilot): add Chainlink staleness + L2 sequencer uptime checks on the underlying feeds.
    }

    function _legs(OpenParams calldata p)
        internal
        pure
        returns (bool[4] memory isBuys, bytes32[4] memory ids, bool[4] memory isCalls)
    {
        isBuys[0] = false; // sell lower-strike call
        isBuys[1] = true; // buy higher-strike call
        ids[0] = p.shortCallId;
        ids[1] = p.longCallId;
        isCalls[0] = true;
        isCalls[1] = true;
    }

    /// @dev Decodes the CallPut token id (Utils.formatOptionTokenId) and enforces product rules.
    function _checkSpread(uint256 tokenId, uint256 collateralUsdg, uint256 price, uint16 minOtmBps) internal view {
        uint8 strategy = uint8((tokenId >> 196) & 0xF);
        uint8 legs = uint8((tokenId >> 194) & 0x3) + 1;
        if (strategy != STRATEGY_SELL_CALL_SPREAD || legs != 2) revert InvalidSpread();
        uint256 k1 = (tokenId >> 147) & ((1 << 46) - 1); // whole USD
        uint256 k2 = (tokenId >> 99) & ((1 << 46) - 1);
        if (k2 <= k1) revert InvalidSpread();
        uint256 widthUsdg = (k2 - k1) * 1e6;

        // Leg 1 must be at least minOtmBps above the current SHARE price (token price / multiplier).
        uint256 mult = _multiplier();
        uint256 tokenPriceUsdg = price / 1e18; // USDG units per 1e18 token units
        uint256 sharePriceUsdg = tokenPriceUsdg * 1e18 / mult;
        uint256 minStrike = sharePriceUsdg * (BPS + minOtmBps) / BPS;
        if (k1 * 1e6 < minStrike) revert Leg1TooClose(k1 * 1e6, minStrike);

        // Never sell more call exposure than the share-equivalent collateral.
        (, uint256 col) = _debtAndCollateral();
        uint256 shares = collateralUsdg * 1e18 / widthUsdg;
        uint256 colShares = col * mult / 1e18;
        if (shares > colShares) revert OverCoverage(shares, colShares);
    }

    /// @dev Queue the CallPut request. Approval is exact and reset to zero afterwards.
    function _submitOpen(OpenParams calldata p) internal returns (bytes32 requestKey) {
        (bool[4] memory isBuys, bytes32[4] memory ids, bool[4] memory isCalls) = _legs(p);
        address[] memory path = new address[](1);
        path[0] = address(usdg);
        usdg.approve(address(controller), p.collateralUsdg);
        requestKey = positionManager.createOpenPosition{value: positionManager.executionFee()}(
            underlyingIndex, 2, isBuys, ids, isCalls, p.minSize, path, p.collateralUsdg, 0, address(0)
        );
        usdg.approve(address(controller), 0);
    }

    /// @dev Borrow only the shortfall for `need` (+ buffer) or repay the excess, inside Policy limits.
    function _fund(uint256 need, uint256 price, Policy memory pol) internal returns (uint256) {
        morpho.accrueInterest(_params());
        (uint256 debt, uint256 collateralTokens) = _debtAndCollateral();
        Market memory m = morpho.market(marketId);
        CycleMath.FundingInput memory f = CycleMath.FundingInput({
            availableUsdg: usdg.balanceOf(address(this)),
            debt: debt,
            nextCycleNeed: need,
            minBuffer: pol.minBuffer,
            collateralTokens: collateralTokens,
            price: price,
            maxLtv: pol.maxLtv,
            marketAvailable: m.totalSupplyAssets - m.totalBorrowAssets,
            userMaxDebt: pol.maxDebt
        });
        (CycleMath.FundingAction action, uint256 amount, uint256 newDebt, uint8 flags) = CycleMath.planFunding(f);
        if (action == CycleMath.FundingAction.Blocked) revert FundingBlocked(flags, amount);
        if (action == CycleMath.FundingAction.Borrow) {
            morpho.borrow(_params(), amount, 0, address(this), address(this));
        } else if (action == CycleMath.FundingAction.Repay) {
            morpho.repay(_params(), amount, 0, address(this), "");
        }
        emit Funded(action, amount, newDebt);
        return newDebt;
    }

    /// @dev Park idle USDG in `earn`. Never blocks the caller: if the deposit fails, the USDG stays as cash.
    function _park() internal {
        if (!parking) return;
        uint256 bal = usdg.balanceOf(address(this));
        if (bal < MIN_PARK) return;
        if (gasleft() < EARN_GAS) revert EarnNeedsGas();
        usdg.approve(address(earn), bal);
        try earn.deposit(bal, address(this)) returns (uint256 shares) {
            emit Parked(bal, shares);
        } catch {}
        usdg.approve(address(earn), 0);
    }

    /// @dev Take everything parked back out as USDG. Returns false (and keeps the shares) if `earn` can't pay now.
    function _unparkAll() internal returns (bool) {
        if (address(earn) == address(0)) return true;
        uint256 s = earn.balanceOf(address(this));
        if (s == 0) return true;
        if (gasleft() < EARN_GAS) revert EarnNeedsGas();
        try earn.redeem(s, address(this), address(this)) returns (uint256 assets) {
            emit Unparked(assets);
            return true;
        } catch {
            return false;
        }
    }

    /// @dev Keeper-path bound: oracle-implied tokens minus the owner's max slippage.
    function _oracleMinOut(uint256 usdgIn, uint16 maxSlippageBps) internal view returns (uint256) {
        return usdgIn * 1e36 / _checkedOraclePrice() * (BPS - maxSlippageBps) / BPS;
    }

    function _swapUsdgForStock(uint256 usdgIn, uint256 minOut) internal returns (uint256 out) {
        bool zeroForOne = !stockIsToken0; // USDG is token0 when stock is token1
        (int256 a0, int256 a1) = pool.swap(
            address(this),
            zeroForOne,
            int256(usdgIn),
            zeroForOne ? MIN_SQRT_RATIO_PLUS_ONE : MAX_SQRT_RATIO_MINUS_ONE,
            ""
        );
        out = uint256(-(stockIsToken0 ? a0 : a1));
        if (out < minOut) revert Slippage(out, minOut);
    }
}
