// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {console2} from "forge-std/Test.sol";
import {ForkHelpers} from "./ForkHelpers.sol";
import {StockIncomeVault} from "../../src/StockIncomeVault.sol";
import {IERC20} from "../../src/interfaces/IERC20.sol";
import {IERC4626} from "../../src/interfaces/IERC4626.sol";
import {IMorpho, IMorphoOracle, Id, Position} from "../../src/interfaces/IMorpho.sol";
import {IUniswapV3Pool} from "../../src/interfaces/IUniswapV3.sol";
import {
    ICallPutPositionManager,
    ICallPutSettleManager,
    ICallPutController,
    ICallPutOptionsMarket,
    IERC1155Minimal
} from "../../src/interfaces/ICallPut.sol";

interface IOptionsAuthority {
    function owner() external view returns (address);
    function setKeeper(address, bool) external;
    function setPositionKeeper(address, bool) external;
}

interface IFastPriceFeed {
    function setPricesAndRiskPremiums(
        uint256[] memory markPrices,
        uint256[] memory riskPremiums,
        uint256[] memory optionTokenIds,
        uint256[] memory requestIndexes,
        uint256 timestamp
    ) external;
}

interface ISettlePriceFeed {
    function feedSettlePrices(address[] memory tokens, uint256[] memory prices, uint256 expiry) external;
}

interface ISpotPriceFeed {
    function spotPrices(address) external view returns (uint256);
    function feedSpotPrices(address[] memory tokens, uint256[] memory prices, uint256 deadline) external;
}

interface IPMQueue {
    function getRequestQueueLengths() external view returns (uint256, uint256, uint256);
    function executePositions(uint256 endIndex, address payable feeReceiver) external;
}

/// @notice Full two-cycle lifecycle on a local fork of Robinhood mainnet. CallPut's off-chain keeper is
/// SIMULATED: the test grants a demo keeper CallPut roles via the protocol admin (fork-only), posts a
/// mark price + risk premium for the vault's request, executes the queue, and later posts the settle price.
/// Everything else (Uniswap, Morpho, CallPut contracts, the vault) is the deployed mainnet code.
/// Expiries and strikes are discovered from CallPut's live listings (ForkHelpers); override with
/// CALLPUT_NVDA_C1_EXPIRY / _SHORT_STRIKE / _LONG_STRIKE and CALLPUT_NVDA_C2_* if needed.
contract RobinhoodForkFullCycleTest is ForkHelpers {
    IMorpho constant MORPHO = IMorpho(0x9D53d5E3bd5E8d4Cbfa6DB1ca238AEA02E651010);
    Id constant NVDA_MARKET = Id.wrap(0xf5ff7d546af5e72f3912d2aa723088fd0bf66fddc158714995637714d9db6e4c);
    IERC20 constant NVDA = IERC20(0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC);
    IERC20 constant USDG = IERC20(0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168);
    IUniswapV3Pool constant POOL = IUniswapV3Pool(0xd4EB21209C4D6093f80B5b84f5C45cc093EA14a3);
    address constant NVDA_ORACLE = 0x37CF511fA79B8446f1C23D6a81Df117F28240bE0;
    address constant PM = 0x426a6b482893557E58cF38de635fEbB30Fd6a3C3;
    address constant SM = 0xd328D581f3Fb1Ca86D28D573bA1f17409e5112EF;
    address constant CTRL = 0x0D240c1EbEeE7F74B40d6611326f5df98AB00e1B;
    address constant NVDA_OPTIONS = 0xcA2bc103CD18EC0b7646969dcB383D64037cb5bB;
    address constant NVDA_ID = 0x894AB41c5353eB9795FFC44B412628eE1b2197FB; // CallPut underlying identifier
    address constant AUTHORITY = 0x85e00a193d5E340339484336dd9EA09f942A0b7B;
    address constant FAST_PRICE_FEED = 0xA936FCaD3C5CDda9106F72499729877E9dF5918a;
    address constant SETTLE_PRICE_FEED = 0xB51EC03d51e8880FDc2A24f918072694516FB626;
    address constant SPOT_PRICE_FEED = 0x2318040e26791777d675cFeF87FE25BDcE36439A;
    uint16 constant IDX = 7;
    address constant STEAK_USDG = 0xBeEff033F34C046626B8D0A041844C5d1A5409dd; // Morpho Vault V2, asset USDG
    uint256 constant OTM_BPS = 500; // "normal" policy floor (vault minLeg1OtmBps)

    address owner = makeAddr("owner");
    address keeper = makeAddr("simulatedCallPutKeeper");
    StockIncomeVault vault;
    bool live;

    function setUp() public {
        string memory rpc = vm.envOr("RH_RPC_URL", string(""));
        if (bytes(rpc).length == 0) return; // no RPC configured: fork suite skipped by design
        _selectStableFork(rpc);
        live = true;
        vault = new StockIncomeVault(
            owner,
            StockIncomeVault.Config(
                MORPHO,
                NVDA_MARKET,
                POOL,
                ICallPutPositionManager(PM),
                ICallPutSettleManager(SM),
                ICallPutController(CTRL),
                IERC1155Minimal(NVDA_OPTIONS),
                IDX,
                IERC4626(STEAK_USDG)
            )
        );
        vm.startPrank(address(POOL));
        NVDA.transfer(owner, 10e18);
        USDG.transfer(owner, 1_000e6);
        vm.stopPrank();
        vm.startPrank(owner);
        NVDA.approve(address(vault), type(uint256).max);
        USDG.approve(address(vault), type(uint256).max);
        vault.depositStock(10e18);
        vault.setPolicy(
            StockIncomeVault.Policy({
                keeper: address(0),
                validUntil: uint64(block.timestamp + 60 days),
                maxCycles: 12,
                maxSlippageBps: 300,
                minLeg1OtmBps: uint16(OTM_BPS),
                autoReinvest: true,
                maxLtv: 0.40e18,
                maxDebt: 5_000e6,
                minBuffer: 10e6,
                reinvestCap: 1_000e6,
                minTrade: 1e6,
                maxCollateralPerCycle: 1_000e6
            })
        );
        vm.stopPrank();
        vm.deal(address(vault), 0.01 ether);
        // Fork-only: give a demo keeper the roles CallPut's production keeper holds.
        // The authority owner is an admin (read live). The deployed authority grants keeper + position-keeper
        // together ("use setKeeper").
        vm.startPrank(IOptionsAuthority(AUTHORITY).owner());
        IOptionsAuthority(AUTHORITY).setKeeper(keeper, true);
        vm.stopPrank();
    }

    modifier onlyLive() {
        if (!live) vm.skip(true);
        // Market-hours gate is the only legitimate reason to skip once an RPC is configured.
        if (!OPTIONS_MARKET.isTradingAllowedNow(IDX, true)) {
            console2.log("SKIP: CallPut NVDA market closed at fork time");
            vm.skip(true);
        }
        _;
    }

    /// Cycle-1 spread: first listed expiry >= 1h ahead (env CALLPUT_NVDA_C1_*); cycle 2: a later one.
    function _cycleSpread(string memory prefix, uint40 after_) internal view returns (Spread memory) {
        return _spreadFor(prefix, IDX, 17, _spot(NVDA_ORACLE), 5, OTM_BPS + 100, 10, 30, 1 hours, after_);
    }

    function _collateralFor(uint256 tokens18, Spread memory s) internal pure returns (uint256) {
        // 98% of share-equivalent collateral, rounded to 0.01 share, times width (USDG 6dp). The vault rejects > 100%.
        uint256 shares = (tokens18 * 98 / 100) / 1e16 * 1e16;
        return shares * (s.upper - s.lower) / 1e12;
    }

    /// Simulated CallPut keeper: post mark (30dp USD per unit) and risk premium for the newest request, execute.
    function _keeperFill(uint256 markUsd30, uint256 rpUsd30) internal {
        _keeperRefreshSpot();
        (, uint256 len,) = IPMQueue(PM).getRequestQueueLengths();
        (uint256 tokenId,,,,,,) = vault.cycle();
        uint256[] memory m = new uint256[](1);
        uint256[] memory r = new uint256[](1);
        uint256[] memory t = new uint256[](1);
        uint256[] memory i = new uint256[](1);
        m[0] = markUsd30;
        r[0] = rpUsd30;
        t[0] = tokenId;
        i[0] = len - 1;
        vm.prank(keeper);
        IFastPriceFeed(FAST_PRICE_FEED).setPricesAndRiskPremiums(m, r, t, i, block.timestamp);
        vm.prank(FAST_PRICE_FEED);
        IPMQueue(PM).executePositions(len, payable(keeper));
    }

    /// Simulated keeper heartbeat: re-post the last spot prices so CallPut's freshness check passes after warps.
    function _keeperRefreshSpot() internal {
        address[] memory a = new address[](2);
        uint256[] memory p = new uint256[](2);
        a[0] = address(USDG);
        a[1] = NVDA_ID;
        p[0] = ISpotPriceFeed(SPOT_PRICE_FEED).spotPrices(a[0]);
        p[1] = ISpotPriceFeed(SPOT_PRICE_FEED).spotPrices(a[1]);
        vm.prank(keeper);
        ISpotPriceFeed(SPOT_PRICE_FEED).feedSpotPrices(a, p, block.timestamp + 60);
    }

    function _keeperSettle(uint40 expiry, uint256 settleUsd30) internal {
        _keeperRefreshSpot();
        address[] memory a = new address[](1);
        uint256[] memory p = new uint256[](1);
        a[0] = NVDA_ID;
        p[0] = settleUsd30;
        vm.prank(keeper);
        ISettlePriceFeed(SETTLE_PRICE_FEED).feedSettlePrices(a, p, expiry);
    }

    /// sizeOut (word 10) and amountOut (word 13) of PositionManager.openPositionRequests(key).
    function _requestFill(bytes32 key) internal view returns (uint256 sizeOut, uint256 amountOut) {
        (bool ok, bytes memory ret) = PM.staticcall(abi.encodeCall(ICallPutPositionManager.openPositionRequests, (key)));
        require(ok, "openPositionRequests");
        assembly {
            sizeOut := mload(add(ret, 0x160))
            amountOut := mload(add(ret, 0x1c0))
        }
    }

    function _open(Spread memory s, uint256 collateral) internal {
        vm.prank(owner);
        vault.openCycle(
            StockIncomeVault.OpenParams(_optionId(IDX, s.expiry, s.lower), _optionId(IDX, s.expiry, s.upper), collateral, 0)
        );
    }

    function test_twoCyclesWithReinvestmentAndExit() public onlyLive {
        // ---------------- cycle 1: nearest listed expiry, Leg 1 >= spot + 6%, 10–30 wide, ~98% coverage
        Spread memory s1 = _cycleSpread("CALLPUT_NVDA_C1", 0);
        (, uint256 col0) = vault.debtAndCollateral();
        _open(s1, _collateralFor(col0, s1));
        _keeperFill(1.2e30, 0.012e30); // illustrative spread mark 1.20 USD, 1% risk premium
        vault.syncOpen();
        assertEq(uint8(vault.stage()), uint8(StockIncomeVault.Stage.Active), "filled");
        (,,,, uint256 premium1, uint256 size1,) = vault.cycle();
        assertGt(premium1, 0);
        // The borrow buffer and the premium are idle now: parked in steakUSDG, not sitting as cash.
        assertLt(USDG.balanceOf(address(vault)), 10_000, "idle USDG parked");
        assertGt(vault.parkedUsdg(), premium1, "buffer + premium parked");
        console2.log("parked after fill (6dp)", vault.parkedUsdg());
        // CallPut deducts its open fee from amountIn, so size = (amountIn - fee) / width (MCP: amount_in = width + fee).
        assertApproxEqRel(size1, 9.8e18, 0.01e18);
        console2.log("cycle1 expiry", uint256(s1.expiry));
        console2.log("cycle1 strikes", uint256(s1.lower), uint256(s1.upper));
        console2.log("cycle1 premium (USDG 6dp)", premium1);

        // Expiry below Leg 1 -> spread expires worthless, full collateral returned.
        vm.warp(s1.expiry + 60);
        _keeperSettle(s1.expiry, uint256(s1.lower - 10) * 1e30);
        vm.prank(owner);
        vault.settleCycle();
        (uint256 debt1, uint256 colAfter) = vault.debtAndCollateral();
        assertEq(uint8(vault.stage()), uint8(StockIncomeVault.Stage.Idle));
        assertEq(vault.cyclesCompleted(), 1);
        assertGt(colAfter, col0, "realized profit bought more NVDA and added it as collateral");
        assertLt(USDG.balanceOf(address(vault)), 10_000, "settlement cash parked again");
        console2.log("collateral after cycle1 (1e18)", colAfter);
        console2.log("debt after cycle1 (6dp)", debt1);

        // ---------------- cycle 2: a later listed expiry, re-sized on the larger collateral
        Spread memory s2 = _cycleSpread("CALLPUT_NVDA_C2", s1.expiry);
        _open(s2, _collateralFor(colAfter, s2));
        _keeperFill(2.5e30, 0.025e30);
        vault.syncOpen();
        (,,,, uint256 premium2, uint256 size2,) = vault.cycle();
        assertGt(size2, size1, "cycle 2 sells calls on the reinvested position");
        console2.log("cycle2 expiry", uint256(s2.expiry));
        console2.log("cycle2 size (1e18)", size2);
        console2.log("cycle2 premium (6dp)", premium2);

        // Expiry inside the spread -> partial loss on the overlay; no reinvest if profit <= 0.
        vm.warp(s2.expiry + 60);
        _keeperSettle(s2.expiry, uint256(s2.lower + 5) * 1e30);
        vm.prank(owner);
        vault.settleCycle();
        assertEq(vault.cyclesCompleted(), 2);

        // ---------------- exit: repay everything (parked USDG first), return collateral
        vm.prank(owner);
        vault.requestExit();
        uint256 before = NVDA.balanceOf(owner);
        (uint256 debtNow, uint256 colNow) = vault.debtAndCollateral();
        uint256 onHand = vault.usdgOnHand();
        uint256 debtBefore = debtNow;
        uint256 usdgBefore = USDG.balanceOf(owner);
        vm.prank(owner);
        vault.finalizeExit(debtNow); // allow topping up the full debt if needed
        assertEq(NVDA.balanceOf(owner) - before, colNow);
        (debtNow,) = vault.debtAndCollateral();
        assertEq(debtNow, 0);
        assertEq(IERC4626(STEAK_USDG).balanceOf(address(vault)), 0, "nothing left parked");
        assertEq(vault.parking(), false);
        // Parked USDG paid the debt first; the owner only topped up any shortfall, and got any surplus back.
        if (onHand >= debtBefore) assertGe(USDG.balanceOf(owner) + 1, usdgBefore, "no top-up when parked USDG covers the debt");
    }

    /// B8 regression: a USDG donation while the request is pending must neither fake a refund nor inflate
    /// the recorded premium. The vault reads CallPut's request record, not balance deltas.
    function test_donationCannotFakeRefundOrPremium() public onlyLive {
        Spread memory s1 = _cycleSpread("CALLPUT_NVDA_C1", 0);
        (, uint256 col0) = vault.debtAndCollateral();
        uint256 collateral = _collateralFor(col0, s1);
        _open(s1, collateral);

        // Grief attempt: send more than the posted collateral to the vault while the request is pending.
        vm.prank(address(POOL));
        USDG.transfer(address(vault), collateral + 1e6);
        vm.expectRevert(StockIncomeVault.OpenPending.selector);
        vault.syncOpen();
        assertEq(uint8(vault.stage()), uint8(StockIncomeVault.Stage.OpenRequested), "still pending, not 'refunded'");

        _keeperFill(1.2e30, 0.012e30);
        vault.syncOpen();
        assertEq(uint8(vault.stage()), uint8(StockIncomeVault.Stage.Active));
        (,,, bytes32 key, uint256 premium,,) = vault.cycle();
        (uint256 sizeOut, uint256 amountOut) = _requestFill(key);
        assertEq(premium, amountOut, "premium comes from CallPut's request record");
        assertLt(premium, collateral, "donation not counted as premium");
        assertGt(sizeOut, 0);

        // And the position still settles normally.
        vm.warp(s1.expiry + 60);
        _keeperSettle(s1.expiry, uint256(s1.lower - 10) * 1e30);
        vm.prank(owner);
        vault.settleCycle();
        assertEq(vault.cyclesCompleted(), 1);
    }
}
