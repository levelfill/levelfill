// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @notice Play money for the test network. Anyone can make any amount, so it is worth nothing on purpose.
contract PlayToken is ERC20 {
    uint8 private immutable D;
    constructor(string memory n, string memory s, uint8 d) ERC20(n, s) { D = d; }
    function decimals() public view override returns (uint8) { return D; }
    function mint(address to, uint256 amount) external { _mint(to, amount); }
}
