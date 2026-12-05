// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @title CycleMath
/// @notice On-chain mirror of packages/sdk/src/cycle.ts. Units:
///         USDG 6dp, stock 18dp, oracle price 1e36 (Morpho), ratios WAD.
///         Plan reference: 01-final-product-plan.ko.md sections 4.2 and 7.1.
library CycleMath {
    uint256 internal constant WAD = 1e18;
    uint256 internal constant ORACLE_PRICE_SCALE = 1e36;

    enum FundingAction {
        Hold,
        Borrow,
        Repay,
        Blocked
    }

    // Bit flags for FundingAction.Blocked
    uint8 internal constant BLOCK_MAX_LTV = 1;
    uint8 internal constant BLOCK_MARKET_LIQUIDITY = 2;
    uint8 internal constant BLOCK_USER_MAX_DEBT = 4;

    struct FundingInput {
        uint256 availableUsdg;
        uint256 debt;
        uint256 nextCycleNeed;
        uint256 minBuffer;
        uint256 collateralTokens;
        uint256 price;
        uint256 maxLtv;
        uint256 marketAvailable;
        uint256 userMaxDebt;
    }

    function collateralValue(uint256 collateralTokens, uint256 price) internal pure returns (uint256) {
        return collateralTokens * price / ORACLE_PRICE_SCALE;
    }

    function ltv(uint256 debt, uint256 collateralTokens, uint256 price) internal pure returns (uint256) {
        uint256 cv = collateralValue(collateralTokens, price);
        if (cv == 0) return debt == 0 ? 0 : type(uint256).max;
        return (debt * WAD + cv - 1) / cv;
    }

    /// @notice profit = premium + (returned - posted) - interest - extraCosts (signed).
    function realizedNetProfit(
        uint256 premiumReceived,
        uint256 collateralPosted,
        uint256 collateralReturned,
        uint256 interestAttributed,
        uint256 extraCosts
    ) internal pure returns (int256) {
        return int256(premiumReceived) + int256(collateralReturned) - int256(collateralPosted)
            - int256(interestAttributed) - int256(extraCosts);
    }

    /// @notice min(profit, available - mandatoryRepay - buffer, userCap); 0 when below minTrade.
    function reinvestBudget(
        int256 realizedProfit,
        uint256 availableUsdg,
        uint256 mandatoryRepay,
        uint256 minBuffer,
        uint256 userCap,
        uint256 minTrade
    ) internal pure returns (uint256 budget) {
        if (realizedProfit <= 0) return 0;
        uint256 reserved = mandatoryRepay + minBuffer;
        if (availableUsdg <= reserved) return 0;
        budget = _min(_min(uint256(realizedProfit), availableUsdg - reserved), userCap);
        if (budget < minTrade) return 0;
    }

    function planFunding(FundingInput memory f)
        internal
        pure
        returns (FundingAction action, uint256 amount, uint256 newDebt, uint8 blockFlags)
    {
        uint256 required = f.nextCycleNeed + f.minBuffer;
        if (f.availableUsdg < required) {
            amount = required - f.availableUsdg;
            newDebt = f.debt + amount;
            if (ltv(newDebt, f.collateralTokens, f.price) > f.maxLtv) blockFlags |= BLOCK_MAX_LTV;
            if (amount > f.marketAvailable) blockFlags |= BLOCK_MARKET_LIQUIDITY;
            if (newDebt > f.userMaxDebt) blockFlags |= BLOCK_USER_MAX_DEBT;
            if (blockFlags != 0) return (FundingAction.Blocked, amount, f.debt, blockFlags);
            return (FundingAction.Borrow, amount, newDebt, 0);
        }
        uint256 excess = f.availableUsdg - required;
        if (excess > 0 && f.debt > 0) {
            amount = _min(excess, f.debt);
            return (FundingAction.Repay, amount, f.debt - amount, 0);
        }
        return (FundingAction.Hold, 0, f.debt, 0);
    }

    /// @notice Max extra borrow so TOTAL debt / collateral value <= min(maxTotalLtv, lltv * lltvSafety).
    function boostHeadroom(
        uint256 collateralValueUsdg,
        uint256 debtUsdg,
        uint256 maxTotalLtv,
        uint256 lltv,
        uint256 lltvSafety,
        uint256 marketAvailable
    ) internal pure returns (uint256) {
        uint256 capLtv = _min(maxTotalLtv, lltv * lltvSafety / WAD);
        uint256 debtCap = collateralValueUsdg * capLtv / WAD;
        if (debtCap <= debtUsdg) return 0;
        return _min(debtCap - debtUsdg, marketAvailable);
    }

    /// @notice Morpho SharesMathLib.toAssetsUp with virtual shares (1e6) / assets (1).
    function borrowSharesToAssetsUp(uint256 shares, uint256 totalAssets, uint256 totalShares)
        internal
        pure
        returns (uint256)
    {
        uint256 a = totalAssets + 1;
        uint256 s = totalShares + 1e6;
        return (shares * a + (s - 1)) / s;
    }

    function _min(uint256 a, uint256 b) private pure returns (uint256) {
        return a < b ? a : b;
    }
}
