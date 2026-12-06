// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @notice Minimal Morpho Blue interface (matches morpho-org/morpho-blue IMorpho).
/// Robinhood Chain singleton: 0x9D53d5E3bd5E8d4Cbfa6DB1ca238AEA02E651010.
type Id is bytes32;

struct MarketParams {
    address loanToken;
    address collateralToken;
    address oracle;
    address irm;
    uint256 lltv;
}

struct Market {
    uint128 totalSupplyAssets;
    uint128 totalSupplyShares;
    uint128 totalBorrowAssets;
    uint128 totalBorrowShares;
    uint128 lastUpdate;
    uint128 fee;
}

struct Position {
    uint256 supplyShares;
    uint128 borrowShares;
    uint128 collateral;
}

interface IMorpho {
    function supplyCollateral(MarketParams memory marketParams, uint256 assets, address onBehalf, bytes memory data)
        external;

    function withdrawCollateral(MarketParams memory marketParams, uint256 assets, address onBehalf, address receiver)
        external;

    function borrow(MarketParams memory marketParams, uint256 assets, uint256 shares, address onBehalf, address receiver)
        external
        returns (uint256 assetsBorrowed, uint256 sharesBorrowed);

    function repay(MarketParams memory marketParams, uint256 assets, uint256 shares, address onBehalf, bytes memory data)
        external
        returns (uint256 assetsRepaid, uint256 sharesRepaid);

    function accrueInterest(MarketParams memory marketParams) external;

    function position(Id id, address user) external view returns (Position memory p);

    function market(Id id) external view returns (Market memory m);

    function idToMarketParams(Id id) external view returns (MarketParams memory);
}

interface IMorphoOracle {
    /// @notice Price of 1 collateral unit in loan units, scaled by 1e36.
    function price() external view returns (uint256);
}
