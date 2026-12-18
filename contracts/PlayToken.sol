// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @notice Play money for the test network, worth nothing on purpose. Only the deployer (the site's server) mints:
/// the page relays visitors' transactions, and an open mint would let anyone push the supply to the uint256 limit,
/// after which no visitor could be given play money again.
contract PlayToken is ERC20 {
    uint8 private immutable D;
    address public immutable minter;
    error NotMinter();
    constructor(string memory n, string memory s, uint8 d) ERC20(n, s) { D = d; minter = msg.sender; }
    function decimals() public view override returns (uint8) { return D; }
    function mint(address to, uint256 amount) external {
        if (msg.sender != minter) revert NotMinter();
        _mint(to, amount);
    }
}
