// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @notice The part of ERC-4626 the vault uses to park idle USDG (e.g. Morpho Vault V2 "steakUSDG").
/// Morpho Vault V2 returns 0 from maxDeposit/maxWithdraw by design, so the vault never relies on them.
interface IERC4626 {
    function asset() external view returns (address);
    function balanceOf(address account) external view returns (uint256);
    function transfer(address to, uint256 shares) external returns (bool);
    function previewRedeem(uint256 shares) external view returns (uint256 assets);
    function deposit(uint256 assets, address receiver) external returns (uint256 shares);
    function redeem(uint256 shares, address receiver, address owner) external returns (uint256 assets);
}
