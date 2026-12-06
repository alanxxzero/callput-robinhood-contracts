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

/// @notice ETH variant: WETH collateral on Morpho (LLTV 86%), Uniswap WETH/USDG 0.01% pool, CallPut ETH options.
contract RobinhoodForkEthTest is ForkHelpers {
    IMorpho constant MORPHO = IMorpho(0x9D53d5E3bd5E8d4Cbfa6DB1ca238AEA02E651010);
    Id constant WETH_MARKET = Id.wrap(0x127353ba63e08f74d8e9ce8a1c2b41b5f89c7167135b1c09fbed34a71b4cb06b);
    IERC20 constant WETH = IERC20(0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73);
    IERC20 constant USDG = IERC20(0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168);
    IUniswapV3Pool constant WETH_USDG_100 = IUniswapV3Pool(0x52e65B17fB6E5BA00Ed806f37Afcd2DaA50271Ca);
    address constant WETH_ORACLE = 0x5E3645eD6ace5b212Ad7CF51c75154897e2f80AD;
    ICallPutPositionManager constant PM = ICallPutPositionManager(0x426a6b482893557E58cF38de635fEbB30Fd6a3C3);
    ICallPutSettleManager constant SM = ICallPutSettleManager(0xd328D581f3Fb1Ca86D28D573bA1f17409e5112EF);
    ICallPutController constant CTRL = ICallPutController(0x0D240c1EbEeE7F74B40d6611326f5df98AB00e1B);
    ICallPutOptionsMarket constant OM = ICallPutOptionsMarket(0x3271d35afAc70C0D4989F984Abb2d918bf672C7e);
    IERC1155Minimal constant ETH_OPTIONS = IERC1155Minimal(0x84D4ef4062E00F78B0Ea5aaC06D7D08Ab1258B02);
    uint16 constant ETH_INDEX = 2;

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
                marketId: WETH_MARKET,
                pool: WETH_USDG_100,
                positionManager: PM,
                settleManager: SM,
                controller: CTRL,
                optionsToken: ETH_OPTIONS,
                underlyingIndex: ETH_INDEX,
                earn: IERC4626(address(0))
            })
        );
        vm.startPrank(address(WETH_USDG_100));
        WETH.transfer(owner, 2e18);
        USDG.transfer(owner, 5_000e6);
        vm.stopPrank();
        vm.startPrank(owner);
        WETH.approve(address(vault), type(uint256).max);
        USDG.approve(address(vault), type(uint256).max);
        vm.stopPrank();
    }

    modifier onlyLive() {
        if (!live) vm.skip(true);
        _;
    }

    function _id(uint40 expiry, uint48 strike) internal pure returns (bytes32) {
        return _optionId(ETH_INDEX, expiry, strike);
    }

    function test_wethIsNotScaledToken() public onlyLive {
        assertFalse(vault.scaledToken());
    }

    function test_ethBuyBorrowAndQueueSellCallSpread() public onlyLive {
        if (!OM.isTradingAllowedNow(ETH_INDEX, true)) vm.skip(true); // CallPut ETH market closed at fork time
        // Listed ETH spread (env CALLPUT_ETH_EXPIRY / _SHORT_STRIKE / _LONG_STRIKE overrides discovery):
        // Leg 1 >= spot + 7%, width 100–300, nearest listed 08:00 UTC expiry at least 1h away.
        Spread memory s = _spreadFor("CALLPUT_ETH", ETH_INDEX, 8, _spot(WETH_ORACLE), 50, 700, 100, 300, 1 hours, 0);
        uint40 expiry = s.expiry;
        uint48 shortK = s.lower;
        uint48 longK = s.upper;

        vm.startPrank(owner);
        vault.depositStock(1e18);
        uint256 expected = uint256(1_000e6) * 1e36 / IMorphoOracle(WETH_ORACLE).price();
        vault.buyAndDeposit(1_000e6, expected * 99 / 100);
        vault.setPolicy(
            StockIncomeVault.Policy({
                keeper: address(0),
                validUntil: uint64(block.timestamp + 30 days),
                maxCycles: 12,
                maxSlippageBps: 100,
                minLeg1OtmBps: 500,
                autoReinvest: true,
                maxLtv: 0.40e18,
                maxDebt: 5_000e6,
                minBuffer: 10e6,
                reinvestCap: 1_000e6,
                minTrade: 5e6,
                maxCollateralPerCycle: 1_000e6
            })
        );
        vm.stopPrank();
        vm.deal(address(vault), 0.01 ether);

        uint256 collateral = uint256(longK - shortK) * 1e6; // 1 ETH of call exposure
        vm.prank(owner);
        vault.openCycle(StockIncomeVault.OpenParams(_id(expiry, shortK), _id(expiry, longK), collateral, 0));
        assertEq(uint8(vault.stage()), uint8(StockIncomeVault.Stage.OpenRequested));
        (uint256 debt, uint256 col) = vault.debtAndCollateral();
        assertGt(col, 1e18 + expected * 99 / 100 - 1);
        assertApproxEqAbs(debt, collateral + 10e6, 2);
        assertLt(vault.currentLtv(), 0.15e18);
    }
}
