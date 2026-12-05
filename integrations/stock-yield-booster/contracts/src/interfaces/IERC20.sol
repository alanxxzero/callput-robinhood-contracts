// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

interface IERC20 {
    function balanceOf(address) external view returns (uint256);
    function transfer(address to, uint256 amount) external returns (bool);
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
    function approve(address spender, uint256 amount) external returns (bool);
    function allowance(address owner, address spender) external view returns (uint256);
    function decimals() external view returns (uint8);
}

/// @notice ERC-8056 Scaled UI Amount extension + Robinhood oracle pause flag.
interface IStockToken is IERC20 {
    function uiMultiplier() external view returns (uint256);
    function oraclePaused() external view returns (bool);
}
