// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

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

/// @notice Runs against live Robinhood Chain state. Skipped unless RH_RPC_URL is set:
///   RH_RPC_URL=https://rpc.mainnet.chain.robinhood.com forge test --match-path test/fork/*
/// Covers everything up to the async CallPut fill; keeper execution and settlement need
/// CallPut's keeper (or a coordinated test on mainnet with small size).
contract RobinhoodForkTest is ForkHelpers {
    // config/robinhood-mainnet.json
    IMorpho constant MORPHO = IMorpho(0x9D53d5E3bd5E8d4Cbfa6DB1ca238AEA02E651010);
    Id constant NVDA_MARKET = Id.wrap(0xf5ff7d546af5e72f3912d2aa723088fd0bf66fddc158714995637714d9db6e4c);
    IERC20 constant NVDA = IERC20(0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC);
    IERC20 constant USDG = IERC20(0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168);
    IUniswapV3Pool constant NVDA_USDG_500 = IUniswapV3Pool(0xd4EB21209C4D6093f80B5b84f5C45cc093EA14a3);
    address constant NVDA_ORACLE = 0x37CF511fA79B8446f1C23D6a81Df117F28240bE0;
    ICallPutPositionManager constant PM = ICallPutPositionManager(0x426a6b482893557E58cF38de635fEbB30Fd6a3C3);
    ICallPutSettleManager constant SM = ICallPutSettleManager(0xd328D581f3Fb1Ca86D28D573bA1f17409e5112EF);
    ICallPutController constant CTRL = ICallPutController(0x0D240c1EbEeE7F74B40d6611326f5df98AB00e1B);
    ICallPutOptionsMarket constant OM = ICallPutOptionsMarket(0x3271d35afAc70C0D4989F984Abb2d918bf672C7e);
    IERC1155Minimal constant NVDA_OPTIONS = IERC1155Minimal(0xcA2bc103CD18EC0b7646969dcB383D64037cb5bB);
    uint16 constant NVDA_INDEX = 7;
    address constant FAST_PRICE_FEED = 0xA936FCaD3C5CDda9106F72499729877E9dF5918a;

    address owner = makeAddr("owner");
    StockIncomeVault vault;
    bool live;

    function setUp() public {
        string memory rpc = vm.envOr("RH_RPC_URL", string(""));
        if (bytes(rpc).length == 0) return;
        _selectStableFork(rpc);
        live = true;
        vault = new StockIncomeVault(
            owner,
            StockIncomeVault.Config({
                morpho: MORPHO,
                marketId: NVDA_MARKET,
                pool: NVDA_USDG_500,
                positionManager: PM,
                settleManager: SM,
                controller: CTRL,
                optionsToken: NVDA_OPTIONS,
                underlyingIndex: NVDA_INDEX,
                earn: IERC4626(address(0))
            })
        );
        // Fund the test owner from the Uniswap pool's balances (no storage hacks on proxy tokens).
        vm.startPrank(address(NVDA_USDG_500));
        NVDA.transfer(owner, 10e18);
        USDG.transfer(owner, 2_000e6);
        vm.stopPrank();
        vm.startPrank(owner);
        NVDA.approve(address(vault), type(uint256).max);
        USDG.approve(address(vault), type(uint256).max);
        vm.stopPrank();
    }

    modifier onlyLive() {
        if (!live) vm.skip(true);
        _;
    }

    function _policy() internal view returns (StockIncomeVault.Policy memory) {
        return StockIncomeVault.Policy({
            keeper: address(0),
            validUntil: uint64(block.timestamp + 30 days),
            maxCycles: 12,
            maxSlippageBps: 100,
            minLeg1OtmBps: 500, // "normal" floor: Leg 1 >= share price + 5%
            autoReinvest: true,
            maxLtv: 0.40e18,
            maxDebt: 5_000e6,
            minBuffer: 10e6,
            reinvestCap: 1_000e6,
            minTrade: 5e6,
            maxCollateralPerCycle: 500e6
        });
    }

    function _id(uint40 expiry, uint48 strike) internal pure returns (bytes32) {
        return _optionId(NVDA_INDEX, expiry, strike);
    }

    /// @dev Listed NVDA spread (env CALLPUT_NVDA_EXPIRY / _SHORT_STRIKE / _LONG_STRIKE overrides discovery).
    /// Leg 1 >= spot*(1+otmBps), width 10–30, nearest listed expiry at least 1h away.
    function _spread(uint256 otmBps) internal view returns (Spread memory) {
        return _spreadFor("CALLPUT_NVDA", NVDA_INDEX, 17, _spot(NVDA_ORACLE), 5, otmBps, 10, 30, 1 hours, 0);
    }

    modifier marketOpen() {
        if (!OM.isTradingAllowedNow(NVDA_INDEX, true)) vm.skip(true); // CallPut NVDA market closed at fork time
        _;
    }

    function test_enterWithUniswapAndExitFully() public onlyLive {
        vm.startPrank(owner);
        vault.depositStock(10e18);
        uint256 expected = uint256(1_000e6) * 1e36 / IMorphoOracle(NVDA_ORACLE).price();
        vault.buyAndDeposit(1_000e6, expected * 98 / 100);
        Position memory p = MORPHO.position(NVDA_MARKET, address(vault));
        assertGt(p.collateral, 10e18 + expected * 98 / 100 - 1);
        assertEq(p.borrowShares, 0);

        uint256 nvdaBefore = NVDA.balanceOf(owner);
        vault.finalizeExit(1e6);
        vm.stopPrank();
        assertEq(NVDA.balanceOf(owner) - nvdaBefore, p.collateral, "all collateral returned");
        p = MORPHO.position(NVDA_MARKET, address(vault));
        assertEq(p.collateral, 0);
    }

    function test_openCycleBorrowsShortfallAndQueuesCallPutRequest() public onlyLive marketOpen {
        Spread memory s = _spread(700);

        vm.prank(owner);
        vault.depositStock(10e18);
        vm.prank(owner);
        vault.setPolicy(_policy());
        vm.deal(address(vault), 0.01 ether);

        uint256 width = uint256(s.upper - s.lower) * 1e6;
        uint256 collateral = width * 10; // 10 shares, fully collateralized spread
        vm.prank(owner);
        bytes32 key = vault.openCycle(
            StockIncomeVault.OpenParams({
                shortCallId: _id(s.expiry, s.lower),
                longCallId: _id(s.expiry, s.upper),
                collateralUsdg: collateral,
                minSize: 0
            })
        );
        assertTrue(key != bytes32(0));
        assertEq(uint8(vault.stage()), uint8(StockIncomeVault.Stage.OpenRequested));

        (uint256 debt,) = vault.debtAndCollateral();
        assertApproxEqAbs(debt, collateral + 10e6, 2, "borrowed exactly collateral + buffer");
        assertEq(USDG.balanceOf(address(vault)), 10e6, "only the buffer stays in the vault");
        assertLt(vault.currentLtv(), 0.40e18);

        (uint256 tokenId,,,,,,) = vault.cycle();
        assertEq((tokenId >> 196) & 0xF, 6, "Sell Call Spread");

        // No keeper on a fork: the request is pending, not filled.
        vm.expectRevert(StockIncomeVault.OpenPending.selector);
        vault.syncOpen();
    }

    /// Without CallPut's keeper posting a per-request mark price, executeOpenPosition reverts and the
    /// queue cancels the request: collateral is refunded and the vault must return to Idle cleanly.
    function test_keeperCancelRefundsCollateralAndVaultReturnsToIdle() public onlyLive marketOpen {
        Spread memory s = _spread(700);
        uint256 collateral = uint256(s.upper - s.lower) * 1e6 * 10;
        vm.startPrank(owner);
        vault.depositStock(10e18);
        vault.setPolicy(_policy());
        vm.stopPrank();
        vm.deal(address(vault), 0.01 ether);
        vm.prank(owner);
        vault.openCycle(StockIncomeVault.OpenParams(_id(s.expiry, s.lower), _id(s.expiry, s.upper), collateral, 0));
        assertEq(USDG.balanceOf(address(vault)), 10e6);

        vm.prank(FAST_PRICE_FEED);
        (bool ok,) = address(PM).call(abi.encodeWithSignature("executePositions(uint256,address)", type(uint256).max, address(0xBEEF)));
        assertTrue(ok, "executePositions call");

        vault.syncOpen();
        assertEq(uint8(vault.stage()), uint8(StockIncomeVault.Stage.Idle), "cancelled -> Idle");
        assertEq(USDG.balanceOf(address(vault)), collateral + 10e6, "collateral refunded to the vault");
        (uint256 debt,) = vault.debtAndCollateral();
        assertApproxEqAbs(debt, collateral + 10e6, 2, "debt remains until the next cycle or exit");

        // Repaying exactly the borrowed USDG is 1 unit short (Morpho rounds debt up): exit must
        // report it, then succeed when the owner allows a small top-up.
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(StockIncomeVault.Shortfall.selector, 1));
        vault.finalizeExit(0);
        vm.prank(owner);
        vault.finalizeExit(1e6);
        (debt,) = vault.debtAndCollateral();
        assertEq(debt, 0);
    }

    function test_guardsRejectUnsafeOrders() public onlyLive marketOpen {
        Spread memory s = _spread(700);
        uint256 width = uint256(s.upper - s.lower) * 1e6;
        vm.startPrank(owner);
        vault.depositStock(10e18);
        vault.setPolicy(_policy());
        vm.deal(address(vault), 0.01 ether);

        // Leg 1 just above spot (< +5%) violates the "normal" floor (same expiry, listed strikes).
        Spread memory near = _pickSpread(NVDA_INDEX, s.expiry, _spot(NVDA_ORACLE), 5, 0, 10, 30);
        require(near.lower != 0, "no listed near-the-money spread");
        vm.expectPartialRevert(StockIncomeVault.Leg1TooClose.selector);
        vault.openCycle(
            StockIncomeVault.OpenParams(_id(s.expiry, near.lower), _id(s.expiry, near.upper), uint256(near.upper - near.lower) * 1e6 * 10, 0)
        );
        // 20 shares of call exposure > 10 collateral shares.
        vm.expectPartialRevert(StockIncomeVault.OverCoverage.selector);
        vault.openCycle(StockIncomeVault.OpenParams(_id(s.expiry, s.lower), _id(s.expiry, s.upper), width * 20, 0));
        vm.stopPrank();
        // Keeper is not set: a third party cannot open.
        vm.expectRevert(StockIncomeVault.NotAuthorized.selector);
        vault.openCycle(StockIncomeVault.OpenParams(_id(s.expiry, s.lower), _id(s.expiry, s.upper), width * 10, 0));
    }
}
