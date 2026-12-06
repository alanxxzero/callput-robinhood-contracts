// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {CycleMath} from "../src/libraries/CycleMath.sol";

/// @dev Same scenarios as packages/sdk/test/cycle.test.ts so the TS planner and the contract agree.
contract CycleMathTest is Test {
    uint256 constant USDG = 1e6;
    uint256 constant TOKEN = 1e18;
    uint256 constant PRICE_100 = 100e6 * 1e18; // 100 USDG per token, Morpho 1e36 scale
    uint256 constant MAX_LTV = 0.45e18;

    function _f(uint256 avail, uint256 debt, uint256 need, uint256 buffer, uint256 col, uint256 liq, uint256 maxDebt)
        internal
        pure
        returns (CycleMath.FundingInput memory)
    {
        return CycleMath.FundingInput({
            availableUsdg: avail,
            debt: debt,
            nextCycleNeed: need,
            minBuffer: buffer,
            collateralTokens: col,
            price: PRICE_100,
            maxLtv: MAX_LTV,
            marketAvailable: liq,
            userMaxDebt: maxDebt
        });
    }

    /// Plan §4.3
    function test_plan_4_3_reinvestThenBorrowShortfall() public pure {
        int256 profit = CycleMath.realizedNetProfit(75 * USDG, 1000 * USDG, 1000 * USDG, 15 * USDG, 0);
        assertEq(profit, int256(60 * USDG));
        uint256 budget = CycleMath.reinvestBudget(profit, 1175 * USDG, 0, 100 * USDG, 10_000 * USDG, 5 * USDG);
        assertEq(budget, 60 * USDG);
        uint256 bought = budget * 1e36 / PRICE_100;
        assertEq(bought, 0.6e18);

        (CycleMath.FundingAction a, uint256 amt, uint256 newDebt,) = CycleMath.planFunding(
            _f(1115 * USDG, 1015 * USDG, 1025 * USDG, 100 * USDG, 40.6e18, 25_000 * USDG, 2_000 * USDG)
        );
        assertEq(uint8(a), uint8(CycleMath.FundingAction.Borrow));
        assertEq(amt, 10 * USDG);
        assertEq(newDebt, 1025 * USDG);
    }

    /// Plan §4.4
    function test_plan_4_4_borrowOrRepay() public pure {
        (CycleMath.FundingAction a, uint256 amt, uint256 d,) =
            CycleMath.planFunding(_f(1900 * USDG, 2000 * USDG, 2000 * USDG, 100 * USDG, 100 * TOKEN, 25_000 * USDG, 5_000 * USDG));
        assertEq(uint8(a), uint8(CycleMath.FundingAction.Borrow));
        assertEq(amt, 200 * USDG);
        assertEq(d, 2200 * USDG);

        (a, amt, d,) =
            CycleMath.planFunding(_f(2300 * USDG, 2000 * USDG, 2000 * USDG, 100 * USDG, 100 * TOKEN, 25_000 * USDG, 5_000 * USDG));
        assertEq(uint8(a), uint8(CycleMath.FundingAction.Repay));
        assertEq(amt, 200 * USDG);
        assertEq(d, 1800 * USDG);
    }

    /// Plan §7.2
    function test_plan_7_2_boostHeadroom() public pure {
        assertEq(CycleMath.boostHeadroom(10_000 * USDG, 3_000 * USDG, 0.5e18, 0.625e18, 0.8e18, type(uint256).max), 2_000 * USDG);
        assertEq(CycleMath.boostHeadroom(10_000 * USDG, 5_000 * USDG, 0.5e18, 0.625e18, 0.8e18, type(uint256).max), 0);
        assertEq(CycleMath.boostHeadroom(10_000 * USDG, 3_000 * USDG, 0.5e18, 0.625e18, 0.8e18, 500 * USDG), 500 * USDG);
    }

    function test_blockedFlags() public pure {
        // Live TSLA-shaped liquidity: 46.87 USDG available, need 420.
        (CycleMath.FundingAction a,,, uint8 flags) =
            CycleMath.planFunding(_f(0, 0, 400 * USDG, 20 * USDG, 10 * TOKEN, 46.87e6, 10_000 * USDG));
        assertEq(uint8(a), uint8(CycleMath.FundingAction.Blocked));
        assertEq(flags, CycleMath.BLOCK_MARKET_LIQUIDITY);

        // 10 tokens @100 = 1,000 value; 400 + 100 = 500 debt => 50% > 45%.
        (a,,, flags) = CycleMath.planFunding(_f(0, 400 * USDG, 100 * USDG, 0, 10 * TOKEN, 10_000 * USDG, 450 * USDG));
        assertEq(uint8(a), uint8(CycleMath.FundingAction.Blocked));
        assertEq(flags, CycleMath.BLOCK_MAX_LTV | CycleMath.BLOCK_USER_MAX_DEBT);
    }

    function test_noReinvestOnLossOrDust() public pure {
        int256 loss = CycleMath.realizedNetProfit(30 * USDG, 200 * USDG, 150 * USDG, 1 * USDG, 0);
        assertEq(loss, -21 * int256(USDG));
        assertEq(CycleMath.reinvestBudget(loss, 500 * USDG, 0, 50 * USDG, 1000 * USDG, 5 * USDG), 0);
        assertEq(CycleMath.reinvestBudget(3 * int256(USDG), 500 * USDG, 0, 50 * USDG, 1000 * USDG, 5 * USDG), 0);
    }

    /// Property: a Borrow decision never exceeds the product LTV cap, liquidity or user debt cap.
    function testFuzz_borrowRespectsLimits(uint96 avail, uint96 debt, uint96 need, uint96 col, uint96 liq) public pure {
        CycleMath.FundingInput memory f =
            _f(avail, debt, need, 10 * USDG, uint256(col) + 1, liq, 1_000_000 * USDG);
        (CycleMath.FundingAction a, uint256 amt, uint256 newDebt,) = CycleMath.planFunding(f);
        if (a == CycleMath.FundingAction.Borrow) {
            assertLe(CycleMath.ltv(newDebt, f.collateralTokens, PRICE_100), MAX_LTV);
            assertLe(amt, liq);
            assertLe(newDebt, f.userMaxDebt);
        }
        if (a == CycleMath.FundingAction.Repay) assertLe(amt, debt);
    }
}
