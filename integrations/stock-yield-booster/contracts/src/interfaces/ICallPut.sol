// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @notice Interfaces for CallPut on Robinhood Chain, derived from
/// github.com/alanxxzero/callput-robinhood-contracts (commit 4461623).
///
/// Flow used by the vault (Sell Call Spread = strategy 6):
///   1. approve Controller for USDG (Controller.pluginERC20Transfer pulls amountIn from the account)
///   2. PositionManager.createOpenPosition{value: executionFee}(...)   -> request queued (NOT a fill)
///   3. keeper executes within maxTimeDelay (180s at check) -> OptionsToken (ERC-1155) + premium USDG
///      are transferred to the account; or the request is cancelled/recovered and USDG is refunded.
///   4. after expiry: OptionsToken.setApprovalForAll(Controller) then SettleManager.settlePosition(...)
///      -> remaining spread collateral returned in USDG.
interface ICallPutPositionManager {
    /// @dev RequestStatus in CallPut: 0 Pending, 1 Cancelled, 2 Executed.
    /// The public getters omit the struct's array members (optionIds, path); see IPositionManager.sol.
    function openPositionRequests(bytes32 key)
        external
        view
        returns (
            address account,
            uint16 underlyingAssetIndex,
            uint40 expiry,
            uint256 optionTokenId,
            uint256 minSize,
            uint256 amountIn,
            uint256 minOutWhenSwap,
            bool isDepositedInNAT,
            uint40 blockTime,
            uint8 status,
            uint256 sizeOut,
            uint256 executionPrice,
            uint40 processBlockTime,
            uint256 amountOut
        );

    function closePositionRequests(bytes32 key)
        external
        view
        returns (
            address account,
            uint16 underlyingAssetIndex,
            uint40 expiry,
            uint256 optionTokenId,
            uint256 size,
            uint256 minAmountOut,
            uint256 minOutWhenSwap,
            bool withdrawNAT,
            uint40 blockTime,
            uint8 status,
            uint256 amountOut,
            uint256 executionPrice,
            uint40 processBlockTime
        );

    function executionFee() external view returns (uint256);
    function maxTimeDelay() external view returns (uint40);
    function positionDeadlineBuffer() external view returns (uint40);

    /// @param path [USDG] for Sell Call Spread (pay collateral in the main stable asset).
    function createOpenPosition(
        uint16 underlyingAssetIndex,
        uint8 length,
        bool[4] memory isBuys,
        bytes32[4] memory optionIds,
        bool[4] memory isCalls,
        uint256 minSize,
        address[] memory path,
        uint256 amountIn,
        uint256 minOutWhenSwap,
        address leadTrader
    ) external payable returns (bytes32 requestKey);

    /// @param path [USDG] to receive collateral minus buy-back cost when closing a sold spread.
    function createClosePosition(
        uint16 underlyingAssetIndex,
        uint256 optionTokenId,
        uint256 size,
        address[] memory path,
        uint256 minAmountOut,
        uint256 minOutWhenSwap,
        bool withdrawNAT
    ) external payable returns (bytes32 requestKey);
}

interface ICallPutSettleManager {
    function settlePosition(
        address[] memory path,
        uint16 underlyingAssetIndex,
        uint256 optionTokenId,
        uint256 minOutWhenSwap,
        bool withdrawNAT
    ) external returns (uint256 amountOut);
}

interface ICallPutController {
    /// @return expiry, optionTokenId (the id the account will receive), sortedOptionIds
    function validateOpenPosition(
        uint16 underlyingAssetIndex,
        uint8 length,
        bool[4] memory isBuys,
        bytes32[4] memory optionIds,
        bool[4] memory isCalls
    ) external view returns (uint40, uint256, bytes32[4] memory);
}

interface ICallPutOptionsMarket {
    function isTradingAllowedNow(uint16 underlyingAssetIndex, bool isOpen) external view returns (bool);
    function getOptionsTokenByIndex(uint16 underlyingAssetIndex) external view returns (address);
}

interface IERC1155Minimal {
    function balanceOf(address account, uint256 id) external view returns (uint256);
    function setApprovalForAll(address operator, bool approved) external;
}
