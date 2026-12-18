// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;
import {Test} from "forge-std/Test.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {MFNBook} from "../contracts/MFNBook.sol";
import {HashChain} from "../contracts/HashChain.sol";
import {SlotTree} from "../contracts/SlotTree.sol";

contract MockToken is ERC20 {
    uint8 immutable D; bool public paused;
    constructor(string memory n, uint8 d) ERC20(n, n) { D = d; }
    function decimals() public view override returns (uint8) { return D; }
    function mint(address to, uint256 v) external { _mint(to, v); }
    function pause(bool p) external { paused = p; }
    function _update(address a, address b, uint256 v) internal override { require(!paused, "paused"); super._update(a, b, v); }
}

/// A maker with a handful of live minutes. Uses a sparse tree: only the first 8 leaves from `m0` are filled in.
abstract contract Base is Test {
    uint256 constant DAY = 20_500; uint16 constant M0 = 600; uint96 constant REF = 231_470_000; // $231.47, 6 decimals
    MFNBook book; MockToken aapl; MockToken usdg; address maker; uint256 makerKey; uint64 nonce; address boss = address(0xB055);
    SlotTree.Leaf[8] leaves; bytes32[8] hashes; bytes32 root;

    function seed(uint256 minute, uint256 side) internal pure returns (bytes32) { return keccak256(abi.encode("secret", minute, side)); }
    function pre(uint256 minute, MFNBook.Side side, uint256 d) internal pure returns (bytes32) { return HashChain.hashN(seed(minute, uint256(side)), 64 - d); }
    function slotOf(uint256 i) internal pure returns (uint256) { return DAY * 1440 + M0 + i; }
    function tickOf(uint256) internal pure virtual returns (uint16) { return 1; }
    function cap() internal pure virtual returns (uint96) { return 100e18; }

    function setUp() public virtual {
        vm.warp(DAY * 1 days + 1 hours); (maker, makerKey) = makeAddrAndKey("maker");
        aapl = new MockToken("AAPL", 18); usdg = new MockToken("USDG", 6); book = new MFNBook(aapl, usdg, boss); vm.prank(boss); book.setDealer(maker, true);
        for (uint16 i; i < 8; ++i) {
            leaves[i] = SlotTree.Leaf(uint32(DAY), M0 + i, pre(M0 + i, MFNBook.Side.ASK, 0), pre(M0 + i, MFNBook.Side.BID, 0), 40, 45, tickOf(i), cap(), cap());
            hashes[i] = SlotTree.hash(leaves[i]);
        }
        bytes32[11] memory p = proofOf(0); root = SlotTree.rootOf(hashes[0], M0, p);
        aapl.mint(maker, 1e30); usdg.mint(maker, 1e30);
        vm.startPrank(maker); aapl.approve(address(book), type(uint256).max); usdg.approve(address(book), type(uint256).max);
        book.postRoot(DAY, root); book.depositBond(5_000e6); book.depositInventory(10_000e18, 10_000_000e6);
        for (uint256 i; i < 8; ++i) { vm.warp(slotOf(i) * 60 - 30); book.postRefs(slotOf(i), one(REF + uint96(i * 13_777))); } vm.stopPrank(); vm.warp(DAY * 1 days + 1 hours);
    }
    function one(uint96 v) internal pure returns (uint96[] memory r) { r = new uint96[](1); r[0] = v; }
    /// M0 is a multiple of 8, so the 8 minutes share one subtree.
    function proofOf(uint256 i) internal view returns (bytes32[11] memory p) {
        bytes32[8] memory n = hashes; uint256 len = 8; uint256 k = i;
        for (uint256 l; l < 3; ++l) { p[l] = n[k ^ 1]; len /= 2; for (uint256 j; j < len; ++j) n[j] = keccak256(abi.encode(n[2 * j], n[2 * j + 1])); k /= 2; }
        for (uint256 l = 3; l < 11; ++l) p[l] = keccak256(abi.encode("empty", l));
    }
    function quote(uint256 i, MFNBook.Side side, uint8 d) internal view returns (MFNBook.Quote memory) { return MFNBook.Quote(maker, side, d, pre(M0 + i, side, d), address(0), 0, 0, leaves[i], proofOf(i), ""); }
    function digest(MFNBook.Quote memory q) internal view returns (bytes32) {
        bytes32 domain = keccak256(abi.encode(keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"), keccak256("Levelfill"), keccak256("1"), block.chainid, address(book)));
        return keccak256(abi.encodePacked("\x19\x01", domain, keccak256(abi.encode(keccak256("Quote(uint256 slot,uint8 side,uint8 depth,address taker,uint96 size,uint64 nonce)"), uint256(q.leaf.day) * 1440 + q.leaf.minute, q.side, q.depth, q.taker, q.size, q.nonce))));
    }
    function signed(MFNBook.Quote memory q, address taker, uint96 size) internal returns (MFNBook.Quote memory) { q.taker = taker; q.size = size; q.nonce = ++nonce; (uint8 v, bytes32 r, bytes32 s) = vm.sign(makerKey, digest(q)); q.signature = abi.encodePacked(r, s, v); return q; }
    /// Signs and sends in one go. Only cheatcodes run before the fill, so an expectRevert set just before still hits it.
    function put(address who, MFNBook.Quote memory q, uint96 size, uint256 limit) internal returns (uint256) { signed(q, who, size); vm.prank(who); return book.fill(q, limit); }
    function rich(address a) internal returns (address) { if (usdg.balanceOf(a) == 0) { usdg.mint(a, 1e24); aapl.mint(a, 1e30); vm.startPrank(a); usdg.approve(address(book), type(uint256).max); aapl.approve(address(book), type(uint256).max); vm.stopPrank(); } return a; }
    function fill(address who, uint256 i, MFNBook.Side side, uint8 d, uint96 size) internal returns (uint256 amt) { rich(who); amt = put(who, quote(i, side, d), size, side == MFNBook.Side.ASK ? type(uint256).max : 0); }
    function at(uint256 i, uint256 sec) internal { vm.warp(slotOf(i) * 60 + sec); }
    function locked() internal view returns (uint256 l) { (, l,,) = book.makers(maker); }
    function bond() internal view returns (uint256 b) { (b,,,) = book.makers(maker); }
    function best(uint256 i, MFNBook.Side side) internal view returns (uint8 b) { (,,, b,,,,) = book.slots(maker, slotOf(i), side); }
}
