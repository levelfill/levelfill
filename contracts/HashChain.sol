// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

/// @notice A one-way price ladder. tip = H^K(seed); the preimage of depth d is H^(K-d)(seed).
/// Whoever holds depth d can step down to any shallower depth. Nobody can step up without the seed.
library HashChain {
    function hashN(bytes32 x, uint256 n) internal pure returns (bytes32 h) {
        assembly ("memory-safe") {
            mstore(0, x)
            for { } n { n := sub(n, 1) } { mstore(0, keccak256(0, 32)) }
            h := mload(0)
        }
    }
}
