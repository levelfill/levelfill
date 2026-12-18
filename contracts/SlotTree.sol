// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

/// @notice One day of quotes: a plain Merkle commitment with one leaf per minute.
library SlotTree {
    uint256 internal constant LEVELS = 11; // 2048 places for 1440 minutes

    struct Leaf {
        uint32 day;
        uint16 minute;
        bytes32 tipAsk;
        bytes32 tipBid;
        uint16 spreadAskBps;
        uint16 spreadBidBps;
        uint16 tickBps;
        uint96 capAsk;
        uint96 capBid;
    }

    /// Hashed twice, so an inner node can never pass as a leaf.
    function hash(Leaf memory l) internal pure returns (bytes32) {
        return keccak256(bytes.concat(keccak256(abi.encode(l))));
    }

    /// The path is fixed by the minute itself. A maker therefore cannot hide a second leaf for the same minute
    /// somewhere else in the tree and show it only to a favourite.
    function rootOf(bytes32 node, uint256 index, bytes32[LEVELS] memory proof) internal pure returns (bytes32) {
        for (uint256 i; i < LEVELS; ++i) {
            node = (index >> i) & 1 == 1 ? keccak256(abi.encode(proof[i], node)) : keccak256(abi.encode(node, proof[i]));
        }
        return node;
    }
}
