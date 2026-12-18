// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;
import {Base} from "./Base.sol";
import {MFNBook} from "../contracts/MFNBook.sol";

/// Random fills, whispered quotes, reports, forgeries, bond moves and time. Ghosts follow the truth independently.
abstract contract InvariantBase is Base {
    uint256 constant N = 8; uint256 constant T = 6;
    struct Ghost { uint8 best; uint256 size; uint256 bountyDue; bool done; uint256 fines; }
    mapping(uint256 => mapping(uint256 => Ghost)) ghost; mapping(uint256 => mapping(uint256 => mapping(address => uint256))) sizeOf; mapping(uint256 => mapping(uint256 => mapping(address => uint256))) cash; mapping(uint256 => mapping(uint256 => mapping(address => uint256))) nFills; mapping(uint256 => mapping(uint256 => mapping(address => uint256))) whispered;
    uint256 fills; uint256 reports; uint256 refused; uint256 paidOut;
    function tickOf(uint256 i) internal pure override returns (uint16) { return uint16(1 + i * 19); }

    function setUp() public override { super.setUp(); at(0, 0); for (uint256 i; i < T; ++i) rich(who(i)); bytes4[] memory s = new bytes4[](8); s[0] = this.hFill.selector; s[1] = this.hFill.selector; s[2] = this.hWhisper.selector; s[3] = this.hReport.selector; s[4] = this.hForge.selector; s[5] = this.hWarp.selector; s[6] = this.hBond.selector; s[7] = this.hFinalize.selector; targetSelector(FuzzSelector(address(this), s)); targetContract(address(this)); }
    function who(uint256 i) internal pure returns (address) { return address(uint160(0x7000 + i % T)); }
    function now_() internal view returns (uint256) { return block.timestamp / 60 - slotOf(0); }

    function hFill(uint256 w, uint256 sd, uint256 d, uint256 size) external {
        uint256 i = now_(); if (i >= N) return; MFNBook.Side side = MFNBook.Side(sd % 2); Ghost storage g = ghost[i][sd % 2]; uint256 room = cap() - g.size; if (room == 0) return;
        d = bound(d, 0, 64); if (w % 3 != 0) d = d / 4; size = bound(size, 1, w % 5 == 0 ? room : room / 20 + 1); address t = who(w); MFNBook.Quote memory q = signed(quote(i, side, uint8(d)), t, uint96(size)); vm.prank(t);
        try book.fill(q, side == MFNBook.Side.ASK ? type(uint256).max : 0) returns (uint256 amt) { ++fills; g.size += size; if (d > g.best) g.best = uint8(d); sizeOf[i][sd % 2][t] += size; cash[i][sd % 2][t] += amt; ++nFills[i][sd % 2][t]; covered(i, sd % 2); }
        catch (bytes memory e) { require(bytes4(e) == MFNBook.BondTooSmall.selector, "unexpected refusal"); ++refused; }
    }
    function hWhisper(uint256 w, uint256 i, uint256 sd, uint256 d) external { i = bound(i, 0, N - 1); d = bound(d, 1, 64); if (d > whispered[i][sd % 2][who(w)]) whispered[i][sd % 2][who(w)] = d; }
    function hReport(uint256 w, uint256 i, uint256 sd, uint256 d) external {
        i = bound(i, 0, N - 1); uint256 k = whispered[i][sd % 2][who(w)]; if (k == 0) return; d = bound(d, 1, k); Ghost storage g = ghost[i][sd % 2]; MFNBook.Side side = MFNBook.Side(sd % 2); bytes32 x = pre(M0 + i, side, d); uint256 s = slotOf(i);
        bool ok = g.size != 0 && d > g.best && block.timestamp < (s + 1) * 60 + 600; uint256 had = book.bounties(who(w)); vm.prank(who(w));
        try book.reportBest(maker, s, side, uint8(d), x) { assertTrue(ok, "report should have failed"); ++reports; g.best = uint8(d); uint256 b = book.bounties(who(w)) - had; (,,,,,,, uint256 f) = book.slots(maker, s, side); if (block.timestamp < (s + 1) * 60 + 60) { assertEq(b, 0); assertEq(f, g.fines); } else { assertGe(f - g.fines, b); assertLe(f - g.fines, b + 1); } g.fines = f; g.bountyDue += b; covered(i, sd % 2); } catch { assertFalse(ok, "good report refused"); }
    }
    function hForge(uint256 i, uint256 sd, uint256 d, bytes32 x) external { i = bound(i, 0, N - 1); d = bound(d, 1, 64); if (x == pre(M0 + i, MFNBook.Side(sd % 2), d)) return; try book.reportBest(maker, slotOf(i), MFNBook.Side(sd % 2), uint8(d), x) { revert("forgery accepted"); } catch {} }
    function hWarp(uint256 s) external { vm.warp(block.timestamp + bound(s, 1, s % 7 == 0 ? 90 : 12)); }
    function hBond(uint256 a, bool out) external { uint256 free = bond() - locked(); vm.startPrank(maker); if (out) book.withdrawBond(bound(a, 0, free)); else book.depositBond(bound(a, 0, 3_000e6)); vm.stopPrank(); }
    function hFinalize(uint256 i, uint256 sd) external { close(bound(i, 0, N - 1), sd % 2); }

    function close(uint256 i, uint256 sd) internal {
        Ghost storage g = ghost[i][sd]; if (g.done || g.size == 0 || block.timestamp < (slotOf(i) + 1) * 60 + 600) return; MFNBook.Side side = MFNBook.Side(sd);
        uint256 pool = book.finalize(maker, slotOf(i), side); g.done = true; uint256 sum; uint256 ref = REF + i * 13_777; uint256 tick = tickOf(i);
        for (uint256 k; k < T; ++k) { address t = who(k); uint256 z = sizeOf[i][sd][t]; if (z == 0) continue; uint256 r = book.claimRebate(maker, slotOf(i), side, t); sum += r;
            // the guarantee: everyone nets the price of the true best depth, give or take the rounding of their own transactions
            uint256 bps = sd == 0 ? 10_040 - g.best * tick : 10_000 - 45 + g.best * tick; uint256 fair = ref * z * bps / 1e22; r -= g.fines * z / g.size; assertApproxEqAbs(sd == 0 ? cash[i][sd][t] - r : cash[i][sd][t] + r, fair, nFills[i][sd][t] + 1, "not the best price"); }
        assertLe(sum, pool + g.fines, "paid more than the pool"); assertLe(pool + g.fines - sum, 2 * T, "more than dust left"); paidOut += sum;
    }
    /// Whatever happens next (a depth 64 report after GRACE), the bond locked for this slot must be enough.
    function covered(uint256 i, uint256 sd) internal view {
        (, uint96 size, uint128 ds, uint8 b, uint16 tick,, uint256 exposure,) = book.slots(maker, slotOf(i), MFNBook.Side(sd)); uint256 unit = tick * uint256(REF + i * 13_777);
        assertGe(exposure, unit * (64 * uint256(size) - ds) / 1e22 + unit * (64 - uint256(b)) * size / 5e22, "worst case not covered");
    }
    function solvent() internal view { (uint256 b, uint256 l, uint256 ba, uint256 qu) = book.makers(maker); uint256 owed; for (uint256 k; k < T; ++k) owed += book.bounties(who(k)); assertLe(l, b, "locked above bond"); assertGe(usdg.balanceOf(address(book)), b + qu + owed, "dollars missing"); assertEq(aapl.balanceOf(address(book)), ba, "stock missing"); }
    function invariant_solvent_and_best_price() public view { solvent(); }
    function afterInvariant() public { vm.warp(slotOf(N) * 60 + 1 hours); for (uint256 i; i < N; ++i) for (uint256 sd; sd < 2; ++sd) close(i, sd); assertEq(locked(), 0, "bond stuck"); solvent(); for (uint256 k; k < T; ++k) if (book.bounties(who(k)) != 0) { vm.prank(who(k)); book.claimBounty(); } solvent(); }
}
contract QuickInvariant is InvariantBase {}
// five copies run side by side with their own seeds: 5 x 2000 = 10,000 runs of 500 calls
/// forge-config: default.invariant.runs = 2000
contract DeepA is InvariantBase { function salt() external pure returns (uint256) { return 1; } }
/// forge-config: default.invariant.runs = 2000
contract DeepB is InvariantBase { function salt() external pure returns (uint256) { return 2; } }
/// forge-config: default.invariant.runs = 2000
contract DeepC is InvariantBase { function salt() external pure returns (uint256) { return 3; } }
/// forge-config: default.invariant.runs = 2000
contract DeepD is InvariantBase { function salt() external pure returns (uint256) { return 4; } }
/// forge-config: default.invariant.runs = 2000
contract DeepE is InvariantBase { function salt() external pure returns (uint256) { return 5; } }
