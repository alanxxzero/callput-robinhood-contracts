// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {IMorphoOracle} from "../../src/interfaces/IMorpho.sol";

interface IOptionsMarketListing {
    function isOptionAvailable(bytes32 id) external view returns (bool);
    function isTradingAllowedNow(uint16 underlyingAssetIndex, bool isOpen) external view returns (bool);
}

/// @notice Shared helpers for Robinhood mainnet-fork tests. Expiries and strikes are discovered from the
/// live CallPut OptionsMarket instead of being hardcoded, so the suite keeps working as listings roll.
/// Override with env vars when needed (see README "포크 테스트 환경 변수").
abstract contract ForkHelpers is Test {
    IOptionsMarketListing internal constant OPTIONS_MARKET =
        IOptionsMarketListing(0x3271d35afAc70C0D4989F984Abb2d918bf672C7e);
    uint256 internal constant POSITION_DEADLINE_BUFFER = 1800; // CallPut blocks opens within 30 min of expiry

    struct Spread {
        uint40 expiry;
        uint48 lower; // Leg 1: sold call
        uint48 upper; // Leg 2: protective call
    }

    /// @dev The public RPC load-balances across nodes; the newest block is not on all of them yet.
    function _selectStableFork(string memory rpc) internal {
        vm.createSelectFork(rpc);
        vm.createSelectFork(rpc, block.number - 30);
    }

    function _optionId(uint16 index, uint40 expiry, uint48 strike) internal pure returns (bytes32) {
        // OptionsMarket.getOptionId = abi.encodePacked(uint16 index, uint40 expiry, uint48 strike), left-aligned.
        return bytes32((uint256(index) << 240) | (uint256(expiry) << 200) | (uint256(strike) << 152));
    }

    function _listed(uint16 index, uint40 expiry, uint48 strike) internal view returns (bool) {
        return OPTIONS_MARKET.isOptionAvailable(_optionId(index, expiry, strike));
    }

    /// @dev Whole-USDG spot from a Morpho oracle (1e36 scale, 6dp loan, 18dp collateral).
    function _spot(address morphoOracle) internal view returns (uint256) {
        return IMorphoOracle(morphoOracle).price() / 1e24;
    }

    /// @notice Find a listed sell-call-spread: Leg 1 = first listed strike >= spot*(1+otmBps),
    ///         Leg 2 = first listed strike in [Leg 1 + minWidth, Leg 1 + maxWidth]. Returns lower == 0 if none.
    function _pickSpread(
        uint16 index,
        uint40 expiry,
        uint256 spot,
        uint256 step,
        uint256 otmBps,
        uint256 minWidth,
        uint256 maxWidth
    ) internal view returns (Spread memory s) {
        s.expiry = expiry;
        uint256 start = (spot * (10_000 + otmBps) / 10_000 / step + 1) * step;
        for (uint256 k = start; k <= spot * 135 / 100; k += step) {
            if (!_listed(index, expiry, uint48(k))) continue;
            for (uint256 u = k + minWidth; u <= k + maxWidth; u += step) {
                if (_listed(index, expiry, uint48(u))) {
                    s.lower = uint48(k);
                    s.upper = uint48(u);
                    return s;
                }
            }
        }
    }

    /// @notice Listed expiries (probing one strike near spot) from `minLeadSec` ahead, up to `maxDays`.
    /// CallPut lists NVDA at 17:00 UTC and ETH at 08:00 UTC.
    function _listedExpiries(uint16 index, uint256 hourUtc, uint256 spot, uint256 step, uint256 minLeadSec, uint256 maxDays)
        internal
        view
        returns (uint40[] memory out)
    {
        uint40[] memory tmp = new uint40[](maxDays + 1);
        uint256 n;
        uint256 atm = (spot / step) * step;
        for (uint256 d = 0; d <= maxDays; d++) {
            uint256 ts = (block.timestamp / 1 days + d) * 1 days + hourUtc * 1 hours;
            if (ts < block.timestamp + minLeadSec) continue;
            if (_listed(index, uint40(ts), uint48(atm)) || _listed(index, uint40(ts), uint48(atm + step))) {
                tmp[n++] = uint40(ts);
            }
        }
        out = new uint40[](n);
        for (uint256 i; i < n; i++) out[i] = tmp[i];
    }

    /// @notice First listed expiry (>= minLeadSec away) that has a valid spread for the policy, or env override.
    function _spreadFor(
        string memory envPrefix,
        uint16 index,
        uint256 hourUtc,
        uint256 spot,
        uint256 step,
        uint256 otmBps,
        uint256 minWidth,
        uint256 maxWidth,
        uint256 minLeadSec,
        uint40 after_
    ) internal view returns (Spread memory s) {
        uint256 envExpiry = vm.envOr(string.concat(envPrefix, "_EXPIRY"), uint256(0));
        if (envExpiry != 0) {
            s.expiry = uint40(envExpiry);
            s.lower = uint48(vm.envOr(string.concat(envPrefix, "_SHORT_STRIKE"), uint256(0)));
            s.upper = uint48(vm.envOr(string.concat(envPrefix, "_LONG_STRIKE"), uint256(0)));
            if (s.lower == 0) s = _pickSpread(index, s.expiry, spot, step, otmBps, minWidth, maxWidth);
            require(s.lower != 0, string.concat(envPrefix, ": no listed spread for the given expiry"));
            return s;
        }
        uint40[] memory exps = _listedExpiries(index, hourUtc, spot, step, minLeadSec, 45);
        for (uint256 i; i < exps.length; i++) {
            if (exps[i] <= after_) continue;
            s = _pickSpread(index, exps[i], spot, step, otmBps, minWidth, maxWidth);
            if (s.lower != 0) return s;
        }
        revert(string.concat(envPrefix, ": no listed expiry with a valid sell call spread"));
    }
}
