// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;
import {Base, MockToken} from "./Base.sol";
import {MFNBook} from "../contracts/MFNBook.sol";
import {SlotTree} from "../contracts/SlotTree.sol";
import {HashChain} from "../contracts/HashChain.sol";
import {stdJson} from "forge-std/StdJson.sol";

contract BookTest is Base {
    using stdJson for string;
    MFNBook.Side constant ASK = MFNBook.Side.ASK; MFNBook.Side constant BID = MFNBook.Side.BID;
    address vip = makeAddr("vip"); address retail = makeAddr("retail");
    function finish(uint256 i, MFNBook.Side s) internal { at(i, 660); book.finalize(maker, slotOf(i), s); }

    /* ---- same hashing in JS and Solidity ---- */
    function test_vectors_from_js() public view {
        string memory j = vm.readFile("vectors/day.json"); bytes32 r = j.readBytes32(".root");
        for (uint256 i; i < j.readUint(".count"); ++i) {
            string memory c = string.concat(".cases[", vm.toString(i), "]"); string memory l = string.concat(c, ".leaf.");
            SlotTree.Leaf memory leaf = SlotTree.Leaf(uint32(j.readUint(string.concat(l, "day"))), uint16(j.readUint(string.concat(l, "minute"))), j.readBytes32(string.concat(l, "tipAsk")), j.readBytes32(string.concat(l, "tipBid")), uint16(j.readUint(string.concat(l, "spreadAskBps"))), uint16(j.readUint(string.concat(l, "spreadBidBps"))), uint16(j.readUint(string.concat(l, "tickBps"))), uint96(j.readUint(string.concat(l, "capAsk"))), uint96(j.readUint(string.concat(l, "capBid"))));
            bytes32[] memory p = j.readBytes32Array(string.concat(c, ".proof")); bytes32[11] memory f; for (uint256 k; k < 11; ++k) f[k] = p[k];
            assertEq(SlotTree.rootOf(SlotTree.hash(leaf), leaf.minute, f), r);
            assertEq(HashChain.hashN(j.readBytes32(string.concat(c, ".preimage")), j.readUint(string.concat(c, ".depth"))), j.readUint(string.concat(c, ".side")) == 0 ? leaf.tipAsk : leaf.tipBid);
        }
    }

    /* ---- the demo from the plan ---- */
    function test_demo_vip_fill_lifts_everyone() public {
        at(0, 5); uint256[5] memory paid; for (uint256 i; i < 5; ++i) paid[i] = fill(address(uint160(100 + i)), 0, ASK, 10, 2e18);
        uint256 vipPaid = fill(vip, 0, ASK, 40, 2e18); assertEq(best(0, ASK), 40); finish(0, ASK);
        for (uint256 i; i < 5; ++i) { uint256 r = book.claimRebate(maker, slotOf(0), ASK, address(uint160(100 + i))); assertApproxEqAbs(r, uint256(REF) * 2 * 30 / 10_000, 1); assertApproxEqAbs(paid[i] - r, vipPaid, 2); }
        assertEq(locked(), 0);
    }
    function test_demo_vip_only_reports_and_earns_bounty() public {
        at(0, 5); uint256 paid = fill(retail, 0, ASK, 10, 10e18); at(0, 60 + 60);
        vm.prank(vip); book.reportBest(maker, slotOf(0), ASK, 40, pre(M0, ASK, 40)); finish(0, ASK);
        uint256 r = book.claimRebate(maker, slotOf(0), ASK, retail); vm.prank(vip); uint256 b = book.claimBounty();
        assertApproxEqAbs(b, r / 11, 1); assertApproxEqAbs(paid - r, book.quoteAmount(maker, ASK, leaves[0], 40, 10e18) - b, 2); // 10% for the reporter, and the same for the taker on top of the best price
    }
    function test_bid_side_pays_the_seller_more() public {
        at(1, 0); uint256 got = fill(retail, 1, BID, 5, 3e18); fill(vip, 1, BID, 64, 1e18); finish(1, BID);
        assertApproxEqAbs(got + book.claimRebate(maker, slotOf(1), BID, retail), book.quoteAmount(maker, BID, leaves[1], 64, 3e18), 2);
    }

    /* ---- attacks on the original plan ---- */
    function test_attack_second_leaf_for_the_same_minute_is_useless() public {
        // the maker hides a cheaper leaf for minute M0 at position M0+1 and shows it only to the vip
        SlotTree.Leaf memory cheap = leaves[0]; cheap.spreadAskBps = 1; address bad = makeAddr("bad maker");
        vm.prank(boss); book.setDealer(bad, true); hashes[1] = SlotTree.hash(cheap); bytes32[11] memory p = proofOf(1); bytes32 r = SlotTree.rootOf(hashes[1], M0 + 1, p); vm.prank(bad); book.postRoot(DAY, r);
        at(0, 1); rich(vip); MFNBook.Quote memory q = quote(0, ASK, 0); q.maker = bad; q.leaf = cheap; q.proof = p; vm.expectRevert(MFNBook.BadProof.selector); put(vip, q, 1e18, type(uint256).max);
    }
    function test_attack_fill_shallow_then_report_yourself() public {
        at(0, 5); fill(vip, 0, ASK, 0, 10e18);
        vm.prank(vip); book.reportBest(maker, slotOf(0), ASK, 40, pre(M0, ASK, 40)); assertEq(book.bounties(vip), 0); // same minute: no bonus
        at(1, 5); fill(vip, 1, ASK, 0, 10e18); at(1, 61); vm.prank(maker); book.reportBest(maker, slotOf(1), ASK, 40, pre(M0 + 1, ASK, 40)); // honest maker discloses in time
        at(1, 125); bytes32 x = pre(M0 + 1, ASK, 40); vm.prank(vip); vm.expectRevert(MFNBook.NotDeeper.selector); book.reportBest(maker, slotOf(1), ASK, 40, x);
    }
    function test_attack_one_tick_report_does_not_take_the_whole_bounty() public {
        at(0, 5); fill(retail, 0, ASK, 0, 10e18); at(0, 130);
        vm.prank(vip); book.reportBest(maker, slotOf(0), ASK, 40, pre(M0, ASK, 40)); vm.prank(retail); book.reportBest(maker, slotOf(0), ASK, 41, pre(M0, ASK, 41));
        assertApproxEqAbs(book.bounties(vip), book.bounties(retail) * 40, 40);
    }
    function test_attack_withdraw_locked_bond() public {
        at(0, 5); fill(retail, 0, ASK, 0, 50e18); uint256 free = bond() - locked(); vm.startPrank(maker);
        vm.expectRevert(MFNBook.BondTooSmall.selector); book.withdrawBond(free + 1); book.withdrawBond(free); vm.stopPrank();
        at(0, 200); vm.prank(vip); book.reportBest(maker, slotOf(0), ASK, 64, pre(M0, ASK, 64)); finish(0, ASK); // worst case, zero spare bond
        assertApproxEqAbs(book.claimRebate(maker, slotOf(0), ASK, retail), uint256(REF) * 50 * 64 * 11 / 100_000, 1); vm.prank(vip); book.claimBounty();
    }
    function test_thin_bond_refuses_new_fills_and_still_pays_old_ones() public {
        at(0, 5); fill(retail, 0, ASK, 0, 1e18); uint256 free = bond() - locked(); vm.prank(maker); book.withdrawBond(free);
        rich(vip); MFNBook.Quote memory q = quote(0, ASK, 0); vm.expectRevert(MFNBook.BondTooSmall.selector); put(vip, q, 1e18, type(uint256).max);
        fill(vip, 0, ASK, 64, 1e18); finish(0, ASK); assertGt(book.claimRebate(maker, slotOf(0), ASK, retail), 0); // depth 64 needs no bond
    }
    function test_paused_stock_token_does_not_trap_dollars() public {
        at(0, 5); fill(retail, 0, ASK, 0, 1e18); fill(vip, 0, ASK, 20, 1e18); aapl.pause(true); finish(0, ASK);
        assertGt(book.claimRebate(maker, slotOf(0), ASK, retail), 0); uint256 free = bond() - locked(); vm.prank(maker); book.withdrawBond(free);
    }

    /* ---- holes found in the first review, one test each ---- */
    function test_review_second_address_cannot_deal_until_the_owner_allows_it() public {
        address twin = makeAddr("twin"); at(0, 1); rich(vip); MFNBook.Quote memory q = quote(0, ASK, 64); q.maker = twin; vm.expectRevert(MFNBook.NotDealer.selector); put(vip, q, 1e18, type(uint256).max);
        vm.prank(maker); vm.expectRevert(abi.encodeWithSignature("OwnableUnauthorizedAccount(address)", maker)); book.setDealer(twin, true);
        // a removed dealer sells nothing more, and everything already sold is still settled in full
        fill(retail, 0, ASK, 0, 1e18); fill(vip, 0, ASK, 20, 1e18); vm.prank(boss); book.setDealer(maker, false); q = quote(0, ASK, 1); vm.expectRevert(MFNBook.NotDealer.selector); put(vip, q, 1e18, type(uint256).max);
        finish(0, ASK); assertGt(book.claimRebate(maker, slotOf(0), ASK, retail), 0); uint256 b = bond(); vm.prank(maker); book.withdrawBond(b); assertEq(bond(), 0);
    }
    function test_review_a_quote_works_for_one_taker_one_size_one_time() public {
        at(0, 1); rich(retail); rich(vip); fill(retail, 0, ASK, 10, 90e18); MFNBook.Quote memory q = signed(quote(0, ASK, 40), vip, 5e18);
        q.size = 1; vm.prank(vip); vm.expectRevert(MFNBook.BadSignature.selector); book.fill(q, type(uint256).max); // the one-wei trick
        q.size = 5e18; q.taker = retail; vm.prank(retail); vm.expectRevert(MFNBook.BadSignature.selector); book.fill(q, type(uint256).max); // somebody else's quote
        q.taker = vip; q.nonce++; vm.prank(vip); vm.expectRevert(MFNBook.BadSignature.selector); book.fill(q, type(uint256).max); q.nonce--;
        assertEq(best(0, ASK), 10); vm.prank(vip); book.fill(q, type(uint256).max); vm.prank(vip); vm.expectRevert(MFNBook.QuoteUsed.selector); book.fill(q, type(uint256).max);
    }
    function test_review_signature_is_for_this_minute_side_depth_and_contract() public {
        at(0, 1); rich(vip); MFNBook.Quote memory q = signed(quote(0, ASK, 40), vip, 1e18); bytes memory sig = q.signature;
        q = quote(0, ASK, 39); q.taker = vip; q.size = 1e18; q.nonce = nonce; q.signature = sig; vm.prank(vip); vm.expectRevert(MFNBook.BadSignature.selector); book.fill(q, type(uint256).max);
        q = quote(0, BID, 40); q.taker = vip; q.size = 1e18; q.nonce = nonce; q.signature = sig; vm.prank(vip); vm.expectRevert(MFNBook.BadSignature.selector); book.fill(q, 0);
        at(1, 1); q = quote(1, ASK, 40); q.taker = vip; q.size = 1e18; q.nonce = nonce; q.signature = sig; vm.prank(vip); vm.expectRevert(MFNBook.BadSignature.selector); book.fill(q, type(uint256).max);
    }
    function test_review_refs_cannot_be_posted_long_before() public {
        uint256 s = slotOf(20); vm.startPrank(maker); vm.warp(s * 60 - 121); vm.expectRevert(MFNBook.TooEarly.selector); book.postRefs(s, one(REF)); vm.warp(s * 60 - 120); book.postRefs(s, one(REF));
        uint96[] memory two = new uint96[](2); two[0] = two[1] = REF; vm.warp((s + 1) * 60 - 61); vm.expectRevert(MFNBook.TooEarly.selector); book.postRefs(s + 1, two); vm.warp((s + 1) * 60 - 60); book.postRefs(s + 1, two); vm.stopPrank();
    }
    function test_review_a_maker_that_hides_a_price_loses_money_even_if_it_reports_itself() public {
        at(0, 5); fill(retail, 0, ASK, 0, 10e18); fill(vip, 0, ASK, 0, 30e18); uint256 had = bond(); address twin = makeAddr("twin"); at(0, 130);
        vm.prank(twin); book.reportBest(maker, slotOf(0), ASK, 40, pre(M0, ASK, 40)); finish(0, ASK); uint256 back = book.bounties(twin);
        uint256 a = book.claimRebate(maker, slotOf(0), ASK, retail); uint256 b = book.claimRebate(maker, slotOf(0), ASK, vip); uint256 honest = uint256(REF) * 40 * 40 / 10_000; // what disclosing in time costs
        assertApproxEqAbs(had - bond() - back, honest * 11 / 10, 3); assertApproxEqAbs(a + b, honest * 11 / 10, 3); assertApproxEqAbs(b, a * 3, 4); assertEq(locked(), 0);
    }
    function test_review_stock_and_rebate_go_to_the_named_taker() public {
        address router = makeAddr("router"); address user = makeAddr("user"); at(0, 5); rich(router); rich(vip); MFNBook.Quote memory q = signed(quote(0, ASK, 10), user, 2e18); vm.prank(router); book.fill(q, type(uint256).max);
        assertEq(aapl.balanceOf(user), 2e18); fill(vip, 0, ASK, 40, 1e18); finish(0, ASK); uint256 r = book.claimRebate(maker, slotOf(0), ASK, user); assertGt(r, 0); assertEq(usdg.balanceOf(user), r);
        vm.expectRevert(MFNBook.NothingToClaim.selector); book.claimRebate(maker, slotOf(0), ASK, router);
        at(1, 5); q = signed(quote(1, BID, 10), user, 2e18); vm.prank(router); uint256 got = book.fill(q, 0); assertEq(usdg.balanceOf(user), r + got);
    }

    /* ---- edges ---- */
    function test_edges_depth_size_time() public {
        at(0, 0); fill(retail, 0, ASK, 0, 60e18); at(0, 59); fill(retail, 0, ASK, 64, 40e18); // depth 0 and 64, first and last second, exactly the cap
        MFNBook.Quote memory q = quote(0, ASK, 64); vm.expectRevert(MFNBook.OverCap.selector); put(retail, q, 1, type(uint256).max);
        at(1, 0); vm.expectRevert(MFNBook.WrongSlot.selector); put(retail, q, 1, type(uint256).max);
        fill(retail, 1, ASK, 3, 1e18); bytes32 x = pre(M0 + 1, ASK, 9); bytes32 y = pre(M0 + 1, ASK, 10);
        at(1, 659); vm.expectRevert(MFNBook.TooEarly.selector); book.finalize(maker, slotOf(1), ASK); book.reportBest(maker, slotOf(1), ASK, 9, x);
        at(1, 660); vm.expectRevert(MFNBook.TooLate.selector); book.reportBest(maker, slotOf(1), ASK, 10, y); book.finalize(maker, slotOf(1), ASK);
        vm.expectRevert(MFNBook.AlreadySet.selector); book.finalize(maker, slotOf(1), ASK);
    }
    function test_empty_slot_and_missing_ref() public {
        bytes32 x = pre(M0 + 2, ASK, 9); vm.expectRevert(MFNBook.NoFills.selector); book.reportBest(maker, slotOf(2), ASK, 9, x);
        address fresh = makeAddr("no refs"); vm.prank(boss); book.setDealer(fresh, true); vm.prank(fresh); book.postRoot(DAY, root); at(0, 1); MFNBook.Quote memory q = quote(0, ASK, 0); q.maker = fresh; rich(retail); uint256 had = usdg.balanceOf(retail);
        vm.expectRevert(MFNBook.NoRef.selector); put(retail, q, 1e18, type(uint256).max); assertEq(usdg.balanceOf(retail), had);
    }
    function test_refs_and_roots_are_set_once_and_ahead_of_time() public {
        uint96[] memory r = one(1); vm.warp(slotOf(0) * 60 - 30); vm.startPrank(maker); vm.expectRevert(MFNBook.AlreadySet.selector); book.postRefs(slotOf(0), r); vm.expectRevert(MFNBook.AlreadySet.selector); book.postRoot(DAY, root);
        vm.expectRevert(MFNBook.TooLate.selector); book.postRoot(DAY - 1, root); at(10, 0); vm.expectRevert(MFNBook.TooLate.selector); book.postRefs(slotOf(10), r); vm.stopPrank();
    }
    function test_claims_pay_once_and_only_the_taker() public {
        at(0, 5); fill(retail, 0, ASK, 0, 1e18); fill(vip, 0, ASK, 9, 1e18); vm.expectRevert(MFNBook.NotFinal.selector); book.claimRebate(maker, slotOf(0), ASK, retail); finish(0, ASK);
        uint256 had = usdg.balanceOf(retail); vm.prank(vip); uint256 r = book.claimRebate(maker, slotOf(0), ASK, retail); assertEq(usdg.balanceOf(retail) - had, r);
        vm.expectRevert(MFNBook.NothingToClaim.selector); book.claimRebate(maker, slotOf(0), ASK, retail);
    }
    function test_price_limits() public {
        at(0, 5); rich(retail); MFNBook.Quote memory a = quote(0, ASK, 10); uint256 p = book.quoteAmount(maker, ASK, leaves[0], 10, 1e18); vm.expectRevert(MFNBook.PriceLimit.selector); put(retail, a, 1e18, p - 1); assertEq(put(retail, a, 1e18, p), p);
        MFNBook.Quote memory b = quote(0, BID, 10); p = book.quoteAmount(maker, BID, leaves[0], 10, 1e18); vm.expectRevert(MFNBook.PriceLimit.selector); put(retail, b, 1e18, p + 1); assertEq(put(retail, b, 1e18, p), p);
    }

    /* ---- forgeries ---- */
    function testFuzz_random_preimage_never_passes(bytes32 x, uint8 d) public {
        at(0, 5); fill(retail, 0, ASK, 0, 1e18); d = uint8(bound(d, 1, 64)); vm.assume(x != pre(M0, ASK, d));
        vm.expectRevert(MFNBook.BadPreimage.selector); book.reportBest(maker, slotOf(0), ASK, d, x);
        MFNBook.Quote memory q = quote(0, ASK, d); q.preimage = x; vm.expectRevert(MFNBook.BadPreimage.selector); put(retail, q, 1, type(uint256).max);
    }
    function testFuzz_knowing_one_depth_does_not_give_a_deeper_one(uint8 d, uint8 up, uint8 steps) public {
        at(0, 5); fill(retail, 0, ASK, 0, 1e18); d = uint8(bound(d, 0, 63)); up = uint8(bound(up, d + 1, 64)); bytes32 x = HashChain.hashN(pre(M0, ASK, d), bound(steps, 0, 70));
        vm.expectRevert(MFNBook.BadPreimage.selector); book.reportBest(maker, slotOf(0), ASK, up, x);
    }
    function testFuzz_changed_leaf_or_proof_never_passes(uint8 field, uint256 noise, uint8 at_) public {
        at(0, 5); rich(retail); MFNBook.Quote memory q = quote(0, ASK, 7); noise = bound(noise, 1, 5000); field = field % 6;
        if (field == 0) q.leaf.spreadAskBps ^= uint16(noise); else if (field == 1) q.leaf.tickBps ^= uint16(noise); else if (field == 2) q.leaf.capAsk ^= uint96(noise); else if (field == 3) q.leaf.tipBid ^= bytes32(noise); else if (field == 4) q.leaf.spreadBidBps ^= uint16(noise); else q.proof[at_ % 11] ^= bytes32(noise);
        vm.expectRevert(MFNBook.BadProof.selector); put(retail, q, 1e18, type(uint256).max);
    }

    /* ---- gas ---- */
    function cost() internal returns (uint256 g) { MFNBook.Quote memory q = signed(quote(0, ASK, 0), retail, 1e15); vm.prank(retail); book.fill(q, type(uint256).max); g = vm.lastCallGas().gasTotalUsed; }
    function test_gas_stays_flat_after_1000_fills() public {
        at(0, 5); rich(retail); rich(vip); uint256 second = cost(); second = cost();
        for (uint256 i; i < 1000; ++i) put(retail, quote(0, ASK, 0), 1e15, type(uint256).max); uint256 last = cost(); assertApproxEqRel(last, second, 0.02e18); emit log_named_uint("fill no. 2", second); emit log_named_uint("fill no. 1003", last);
    }
    function test_gas_table() public {
        at(0, 5); rich(retail); bytes32 x = pre(M0, ASK, 30); rich(vip);
        put(retail, quote(0, ASK, 0), 1e18, type(uint256).max); vm.snapshotGasLastCall("fill, first of a slot, depth 0"); put(vip, quote(0, ASK, 0), 1e18, type(uint256).max); vm.snapshotGasLastCall("fill, new taker, depth 0");
        at(0, 130); vm.prank(vip); book.reportBest(maker, slotOf(0), ASK, 30, x); vm.snapshotGasLastCall("report, depth 30, with bounty"); at(0, 660); book.finalize(maker, slotOf(0), ASK); vm.snapshotGasLastCall("finalize"); book.claimRebate(maker, slotOf(0), ASK, retail); vm.snapshotGasLastCall("claim rebate");
    }
}
