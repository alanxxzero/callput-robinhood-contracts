// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {ForkHelpers} from "./ForkHelpers.sol";
import {StockIncomeVault} from "../../src/StockIncomeVault.sol";
import {IERC20} from "../../src/interfaces/IERC20.sol";
import {IERC4626} from "../../src/interfaces/IERC4626.sol";
import {IMorpho, Id} from "../../src/interfaces/IMorpho.sol";
import {IUniswapV3Pool} from "../../src/interfaces/IUniswapV3.sol";
import {ICallPutPositionManager, ICallPutSettleManager, ICallPutController, IERC1155Minimal} from "../../src/interfaces/ICallPut.sol";

/// @notice Idle-USDG parking in steakUSDG (Morpho Vault V2) against live Robinhood Chain state.
///   RH_RPC_URL=https://rpc.mainnet.chain.robinhood.com forge test --match-path test/fork/RobinhoodForkPark.t.sol
/// The full option cycle with parking on is in RobinhoodForkFullCycle.t.sol.
contract RobinhoodForkParkTest is ForkHelpers {
    IMorpho constant MORPHO = IMorpho(0x9D53d5E3bd5E8d4Cbfa6DB1ca238AEA02E651010);
    Id constant NVDA_MARKET = Id.wrap(0xf5ff7d546af5e72f3912d2aa723088fd0bf66fddc158714995637714d9db6e4c);
    IERC20 constant USDG = IERC20(0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168);
    IUniswapV3Pool constant NVDA_USDG_500 = IUniswapV3Pool(0xd4EB21209C4D6093f80B5b84f5C45cc093EA14a3);
    ICallPutPositionManager constant PM = ICallPutPositionManager(0x426a6b482893557E58cF38de635fEbB30Fd6a3C3);
    ICallPutSettleManager constant SM = ICallPutSettleManager(0xd328D581f3Fb1Ca86D28D573bA1f17409e5112EF);
    ICallPutController constant CTRL = ICallPutController(0x0D240c1EbEeE7F74B40d6611326f5df98AB00e1B);
    IERC1155Minimal constant NVDA_OPTIONS = IERC1155Minimal(0xcA2bc103CD18EC0b7646969dcB383D64037cb5bB);
    IERC4626 constant STEAK_USDG = IERC4626(0xBeEff033F34C046626B8D0A041844C5d1A5409dd);
    IERC4626 constant SC_WETH = IERC4626(0xd94b10E899B277a9C1e9E48C2a91E1a32eC57e2E); // Vault V2 whose asset is WETH

    address owner = makeAddr("owner");
    StockIncomeVault vault;
    bool live;

    function _config(IERC4626 earn) internal pure returns (StockIncomeVault.Config memory) {
        return StockIncomeVault.Config({
            morpho: MORPHO,
            marketId: NVDA_MARKET,
            pool: NVDA_USDG_500,
            positionManager: PM,
            settleManager: SM,
            controller: CTRL,
            optionsToken: NVDA_OPTIONS,
            underlyingIndex: 7,
            earn: earn
        });
    }

    function setUp() public {
        string memory rpc = vm.envOr("RH_RPC_URL", string(""));
        if (bytes(rpc).length == 0) return;
        _selectStableFork(rpc);
        live = true;
        vault = new StockIncomeVault(owner, _config(STEAK_USDG));
        vm.prank(address(NVDA_USDG_500));
        USDG.transfer(owner, 2_000e6);
        vm.prank(owner);
        USDG.approve(address(vault), type(uint256).max);
    }

    modifier onlyLive() {
        if (!live) vm.skip(true);
        _;
    }

    function test_parkingStartsOnAndEarnMustHoldUsdg() public onlyLive {
        assertTrue(vault.parking());
        assertEq(address(vault.earn()), address(STEAK_USDG));
        vm.expectRevert(StockIncomeVault.InvalidConfig.selector);
        new StockIncomeVault(owner, _config(SC_WETH));
        StockIncomeVault off = new StockIncomeVault(owner, _config(IERC4626(address(0))));
        assertFalse(off.parking());
        assertEq(off.parkedUsdg(), 0);
    }

    function test_topUpParksAndExitReturnsEverything() public onlyLive {
        vm.prank(owner);
        vault.topUpUsdg(100e6);
        assertEq(USDG.balanceOf(address(vault)), 0, "no idle cash");
        assertGt(STEAK_USDG.balanceOf(address(vault)), 0, "holds steakUSDG shares");
        assertApproxEqAbs(vault.parkedUsdg(), 100e6, 2, "parked value ~ deposit (rounding only)");
        assertApproxEqAbs(vault.usdgOnHand(), 100e6, 2);

        uint256 before = USDG.balanceOf(owner);
        vm.prank(owner);
        vault.finalizeExit(0); // no debt: everything parked comes back to the owner
        assertApproxEqAbs(USDG.balanceOf(owner) - before, 100e6, 2);
        assertEq(STEAK_USDG.balanceOf(address(vault)), 0);
        assertFalse(vault.parking());
    }

    function test_parkingSwitch() public onlyLive {
        vm.prank(owner);
        vault.topUpUsdg(50e6);
        vm.prank(owner);
        vault.setParking(false);
        assertApproxEqAbs(USDG.balanceOf(address(vault)), 50e6, 2, "off: all back as cash");
        assertEq(vault.parkedUsdg(), 0);
        vm.prank(owner);
        vault.topUpUsdg(5e6);
        assertApproxEqAbs(USDG.balanceOf(address(vault)), 55e6, 2, "off: top-ups stay cash");
        vm.prank(owner);
        vault.setParking(true);
        assertEq(USDG.balanceOf(address(vault)), 0, "on: parked again");
        assertApproxEqAbs(vault.parkedUsdg(), 55e6, 3);
    }

    function test_dustStaysCash() public onlyLive {
        vm.prank(owner);
        vault.topUpUsdg(9_999); // just under 0.01 USDG
        assertEq(USDG.balanceOf(address(vault)), 9_999);
        assertEq(vault.parkedUsdg(), 0);
    }

    /// Isolated: Vault V2 computes totalAssets once per transaction (cached in transient storage), so the
    /// deposit and the later read must be separate transactions, as they are on chain.
    /// forge-config: default.isolate = true
    function test_parkedUsdgEarns() public onlyLive {
        vm.prank(owner);
        vault.topUpUsdg(1_000e6);
        uint256 v0 = vault.parkedUsdg();
        vm.warp(block.timestamp + 30 days);
        uint256 v1 = vault.parkedUsdg();
        assertGt(v1, v0, "steakUSDG pays interest on parked USDG");
        emit log_named_decimal_uint("30-day yield on 1,000 USDG", v1 - v0, 6);
    }

    /// Gas estimation must not be able to skip parking: too little gas reverts instead of silently not parking.
    function test_parkingNeedsGasUpFront() public onlyLive {
        vm.prank(owner);
        vm.expectRevert(StockIncomeVault.EarnNeedsGas.selector);
        vault.topUpUsdg{gas: 600_000}(10e6);
        vm.prank(owner);
        vault.topUpUsdg{gas: 2_000_000}(10e6);
        assertApproxEqAbs(vault.parkedUsdg(), 10e6, 2);
    }

    function test_onlyOwnerControlsParking() public onlyLive {
        vm.expectRevert(StockIncomeVault.NotOwner.selector);
        vault.setParking(false);
        vm.expectRevert(StockIncomeVault.NotOwner.selector);
        vault.rescueParked(address(this));
        vm.prank(owner);
        vm.expectRevert(StockIncomeVault.NotAuthorized.selector);
        vault.rescueParked(owner); // only after a full exit
    }
}
