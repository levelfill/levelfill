// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Ownable, Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {SignatureChecker} from "@openzeppelin/contracts/utils/cryptography/SignatureChecker.sol";
import {HashChain} from "./HashChain.sol";
import {SlotTree} from "./SlotTree.sol";

/// @title RFQ book where every taker of a minute ends up with the best price anyone was shown on chain for it.
/// @notice A quote is a preimage in a hash chain: the deeper it is, the better the price. Filling reveals it, so a better
/// price given to one taker becomes a rebate for all the others. The worst-case rebate is locked from the maker's bond
/// inside every fill, so an accepted fill is always fully covered.
/// The owner decides which addresses may deal, one per dealer, and nothing else: it cannot touch money, prices or open minutes.
/// What it cannot see: a discount paid outside this contract, or a dealer who got a second address past the owner.
contract MFNBook is ReentrancyGuard, Ownable2Step, EIP712 {
    using SafeERC20 for IERC20;

    enum Side { ASK, BID } // ASK: the taker buys base. BID: the taker sells base.

    uint256 public constant K = 64;
    uint256 public constant SLOT = 60;
    uint256 public constant WINDOW = 10 minutes; // reports are accepted this long after the slot ends
    uint256 public constant GRACE = 1 minutes;   // the maker's own time to disclose before reports earn a bounty
    uint256 public constant LEAD = 2 minutes;    // a reference price can be at most this old when its minute starts
    uint256 public constant FINE_BPS = 2_000;    // of the rebate a late report adds: half to the reporter, half to the takers
    bytes32 public constant QUOTE_TYPEHASH = keccak256("Quote(uint256 slot,uint8 side,uint8 depth,address taker,uint96 size,uint64 nonce)");
    uint256 internal constant BPS = 10_000;
    uint256 internal constant UNIT = 1e18 * BPS; // ref is quote units per 1e18 base units

    struct Maker { uint256 bond; uint256 locked; uint256 base; uint256 quote; }
    struct Slot {
        bytes32 tip;
        uint96 size;      // sum of fill sizes
        uint128 depthSize; // sum of depth * size
        uint8 best;
        uint16 tickBps;
        bool finalized;
        uint256 exposure; // part of maker.locked that belongs to this slot
        uint256 fines;    // the takers' half of the fines, already out of the bond
    }
    struct Position { uint96 size; uint128 depthSize; bool claimed; }
    /// Signed by the maker for one taker, one size, one use. Seeing it in the mempool is of no use to anybody else.
    struct Quote { address maker; Side side; uint8 depth; bytes32 preimage; address taker; uint96 size; uint64 nonce; SlotTree.Leaf leaf; bytes32[11] proof; bytes signature; }

    IERC20 public immutable BASE;
    IERC20 public immutable QUOTE;

    mapping(address maker => bool) public dealers;
    mapping(bytes32 makerAndDigest => bool) public used;
    mapping(address maker => Maker) public makers;
    mapping(address maker => mapping(uint256 day => bytes32)) public roots;
    mapping(address maker => mapping(uint256 slot => uint96)) public refs;
    mapping(address maker => mapping(uint256 slot => mapping(Side => Slot))) public slots;
    mapping(address maker => mapping(uint256 slot => mapping(Side => mapping(address taker => Position)))) public positions;
    mapping(address reporter => uint256) public bounties;

    event DealerSet(address indexed maker, bool allowed);
    event RootPosted(address indexed maker, uint256 indexed day, bytes32 root);
    event RefPosted(address indexed maker, uint256 indexed slot, uint96 ref);
    event Filled(address indexed maker, uint256 indexed slot, address indexed taker, Side side, uint8 depth, bytes32 preimage, uint96 size, uint256 amount);
    event Reported(address indexed maker, uint256 indexed slot, address indexed reporter, Side side, uint8 from, uint8 to, uint256 bounty, uint256 fine);
    event Finalized(address indexed maker, uint256 indexed slot, Side side, uint8 best, uint256 pool);
    event Claimed(address indexed maker, uint256 indexed slot, address indexed taker, Side side, uint256 amount);
    event BountyPaid(address indexed reporter, uint256 amount);
    event MakerBalance(address indexed maker, uint256 bond, uint256 locked, uint256 base, uint256 quote);

    error AlreadySet(); error TooLate(); error TooEarly(); error Zero(); error WrongSlot(); error BadProof(); error BadLeaf();
    error BadPreimage(); error NoRef(); error OverCap(); error PriceLimit(); error BondTooSmall(); error NoInventory();
    error NotDeeper(); error NoFills(); error NotFinal(); error NothingToClaim(); error NotDealer(); error BadSignature(); error QuoteUsed();

    constructor(IERC20 base, IERC20 quote, address owner_) Ownable(owner_) EIP712("Levelfill", "1") { BASE = base; QUOTE = quote; }

    /// One address per dealer. Without this a dealer could sell cheaper from a second address and owe nobody anything.
    /// Removing a dealer stops new fills only: reports, rebates and withdrawals keep working.
    function setDealer(address maker, bool allowed) external onlyOwner { dealers[maker] = allowed; emit DealerSet(maker, allowed); }

    /* ------------------------------ maker ------------------------------ */

    function depositBond(uint256 amount) external nonReentrant { makers[msg.sender].bond += _pull(QUOTE, amount); _log(msg.sender); }

    /// Only the part no accepted fill depends on can leave, so no waiting period is needed.
    function withdrawBond(uint256 amount) external nonReentrant {
        Maker storage m = makers[msg.sender];
        if (m.bond - m.locked < amount) revert BondTooSmall();
        m.bond -= amount;
        QUOTE.safeTransfer(msg.sender, amount);
        _log(msg.sender);
    }

    function depositInventory(uint256 base, uint256 quote) external nonReentrant {
        if (base != 0) makers[msg.sender].base += _pull(BASE, base);
        if (quote != 0) makers[msg.sender].quote += _pull(QUOTE, quote);
        _log(msg.sender);
    }

    function withdrawInventory(uint256 base, uint256 quote) external nonReentrant {
        Maker storage m = makers[msg.sender];
        if (m.base < base || m.quote < quote) revert NoInventory();
        m.base -= base; m.quote -= quote;
        if (base != 0) BASE.safeTransfer(msg.sender, base);
        if (quote != 0) QUOTE.safeTransfer(msg.sender, quote);
        _log(msg.sender);
    }

    /// One root per day, forever.
    function postRoot(uint256 day, bytes32 root) external {
        if (root == 0) revert Zero();
        if (day < block.timestamp / 1 days) revert TooLate();
        if (roots[msg.sender][day] != 0) revert AlreadySet();
        roots[msg.sender][day] = root;
        emit RootPosted(msg.sender, day, root);
    }

    /// Reference prices, set once, before their minute starts and never long before. Every taker of a minute shares the same one.
    function postRefs(uint256 fromSlot, uint96[] calldata values) external {
        if (fromSlot * SLOT <= block.timestamp) revert TooLate();
        if ((fromSlot + values.length) * SLOT > block.timestamp + LEAD + SLOT) revert TooEarly();
        for (uint256 i; i < values.length; ++i) {
            if (values[i] == 0) revert Zero();
            if (refs[msg.sender][fromSlot + i] != 0) revert AlreadySet();
            refs[msg.sender][fromSlot + i] = values[i];
            emit RefPosted(msg.sender, fromSlot + i, values[i]);
        }
    }

    /* ------------------------------ taker ------------------------------ */

    /// The sender pays. Whatever comes out, the rebate included, belongs to q.taker, so a router can buy for somebody else.
    /// @param limit most quote to pay (ASK) or least quote to receive (BID)
    function fill(Quote calldata q, uint256 limit) external nonReentrant returns (uint256 amount) {
        SlotTree.Leaf calldata l = q.leaf;
        uint96 size = q.size;
        if (!dealers[q.maker]) revert NotDealer();
        uint256 s = uint256(l.day) * 1440 + l.minute;
        if (l.minute >= 1440 || s != block.timestamp / SLOT) revert WrongSlot();
        if (size == 0 || q.taker == address(0)) revert Zero();
        bytes32 root = roots[q.maker][l.day];
        if (root == 0 || SlotTree.rootOf(SlotTree.hash(l), l.minute, q.proof) != root) revert BadProof();
        // the deepest ask must stay above zero, and so must the shallowest bid
        if (l.tickBps == 0 || K * l.tickBps >= BPS || l.spreadBidBps >= BPS) revert BadLeaf();

        bytes32 tip = q.side == Side.ASK ? l.tipAsk : l.tipBid;
        if (q.depth > K || HashChain.hashN(q.preimage, q.depth) != tip) revert BadPreimage();
        uint256 ref = refs[q.maker][s];
        if (ref == 0) revert NoRef();
        _use(q, s);

        Slot storage sl = slots[q.maker][s][q.side];
        if (uint256(sl.size) + size > (q.side == Side.ASK ? l.capAsk : l.capBid)) revert OverCap();

        Maker storage m = makers[q.maker];
        uint256 exposure = _ceilDiv((K - q.depth) * l.tickBps * ref * size * (BPS + FINE_BPS), UNIT * BPS);
        if (m.bond - m.locked < exposure) revert BondTooSmall();
        m.locked += exposure;

        if (sl.size == 0) { sl.tip = tip; sl.tickBps = l.tickBps; }
        sl.exposure += exposure;
        sl.size += size;
        sl.depthSize += uint128(uint256(q.depth) * size);
        if (q.depth > sl.best) sl.best = q.depth;
        Position storage p = positions[q.maker][s][q.side][q.taker];
        p.size += size;
        p.depthSize += uint128(uint256(q.depth) * size);

        amount = _amount(q.side, l, ref, q.depth, size);
        if (q.side == Side.ASK) {
            if (amount > limit) revert PriceLimit();
            if (m.base < size) revert NoInventory();
            m.base -= size;
            m.quote += amount;
            emit Filled(q.maker, s, q.taker, q.side, q.depth, q.preimage, size, amount);
            _pullExact(QUOTE, amount);
            BASE.safeTransfer(q.taker, size);
        } else {
            if (amount < limit) revert PriceLimit();
            if (m.quote < amount) revert NoInventory();
            m.quote -= amount;
            m.base += size;
            emit Filled(q.maker, s, q.taker, q.side, q.depth, q.preimage, size, amount);
            _pullExact(BASE, size);
            QUOTE.safeTransfer(q.taker, amount);
        }
    }

    /// Show a deeper quote than the best one known on chain. Open to anyone until WINDOW after the minute.
    /// After GRACE the maker is fined 20% of the rebate that this report adds. Half goes to the reporter and half to the
    /// takers, so a maker who hides a price and then reports it from another address still loses money.
    /// Before GRACE there is no fine: otherwise a taker would fill shallow and report their own quote for it.
    function reportBest(address maker, uint256 s, Side side, uint8 depth, bytes32 preimage) external {
        Slot storage sl = slots[maker][s][side];
        if (sl.size == 0) revert NoFills();
        uint256 end = (s + 1) * SLOT;
        if (block.timestamp >= end + WINDOW) revert TooLate();
        uint8 from = sl.best;
        if (depth <= from) revert NotDeeper();
        if (depth > K || HashChain.hashN(preimage, depth) != sl.tip) revert BadPreimage();
        sl.best = depth;

        uint256 bounty; uint256 fine;
        if (block.timestamp >= end + GRACE) { // fills are over, so the added rebate is already exact
            uint256 added = uint256(sl.tickBps) * refs[maker][s] * (uint256(depth - from) * sl.size);
            fine = added * FINE_BPS / (UNIT * BPS);
            bounty = fine / 2;
            Maker storage m = makers[maker];
            m.bond -= fine; m.locked -= fine; sl.exposure -= fine;
            sl.fines += fine - bounty;
            bounties[msg.sender] += bounty;
        }
        emit Reported(maker, s, msg.sender, side, from, depth, bounty, fine);
    }

    /// Anyone can close a slot once the report window is over.
    function finalize(address maker, uint256 s, Side side) external returns (uint256 pool) {
        Slot storage sl = slots[maker][s][side];
        if (sl.size == 0) revert NoFills();
        if (sl.finalized) revert AlreadySet();
        if (block.timestamp < (s + 1) * SLOT + WINDOW) revert TooEarly();
        pool = _rebate(sl, refs[maker][s], sl.size, sl.depthSize);
        Maker storage m = makers[maker];
        m.bond -= pool;
        m.locked -= sl.exposure;
        sl.exposure = 0;
        sl.finalized = true;
        emit Finalized(maker, s, side, sl.best, pool);
        _log(maker);
    }

    /// Pays `taker`, whoever sends the transaction.
    function claimRebate(address maker, uint256 s, Side side, address taker) external nonReentrant returns (uint256 amount) {
        Slot storage sl = slots[maker][s][side];
        if (!sl.finalized) revert NotFinal();
        Position storage p = positions[maker][s][side][taker];
        if (p.size == 0 || p.claimed) revert NothingToClaim();
        p.claimed = true;
        amount = _rebate(sl, refs[maker][s], p.size, p.depthSize) + sl.fines * p.size / sl.size;
        emit Claimed(maker, s, taker, side, amount);
        if (amount != 0) QUOTE.safeTransfer(taker, amount);
    }

    function claimBounty() external nonReentrant returns (uint256 amount) {
        amount = bounties[msg.sender];
        if (amount == 0) revert NothingToClaim();
        bounties[msg.sender] = 0;
        emit BountyPaid(msg.sender, amount);
        QUOTE.safeTransfer(msg.sender, amount);
    }

    /* ------------------------------ views ------------------------------ */

    function quoteAmount(address maker, Side side, SlotTree.Leaf calldata l, uint8 depth, uint96 size) external view returns (uint256) {
        uint256 ref = refs[maker][uint256(l.day) * 1440 + l.minute];
        if (ref == 0) revert NoRef();
        return _amount(side, l, ref, depth, size);
    }

    /// What the taker would get if the best depth stays where it is now.
    function pendingRebate(address maker, uint256 s, Side side, address taker) external view returns (uint256) {
        Position storage p = positions[maker][s][side][taker];
        if (p.claimed || p.size == 0) return 0;
        Slot storage sl = slots[maker][s][side];
        return _rebate(sl, refs[maker][s], p.size, p.depthSize) + sl.fines * p.size / sl.size;
    }

    /* ----------------------------- internal ---------------------------- */

    function _use(Quote calldata q, uint256 s) internal {
        bytes32 digest = _hashTypedDataV4(keccak256(abi.encode(QUOTE_TYPEHASH, s, q.side, q.depth, q.taker, q.size, q.nonce)));
        if (!SignatureChecker.isValidSignatureNow(q.maker, digest, q.signature)) revert BadSignature();
        bytes32 key = keccak256(abi.encode(q.maker, digest));
        if (used[key]) revert QuoteUsed();
        used[key] = true;
    }

    /// Linear in depth, so two running sums replace a list of fills.
    function _rebate(Slot storage sl, uint256 ref, uint256 size, uint256 depthSize) internal view returns (uint256) {
        return uint256(sl.tickBps) * ref * (uint256(sl.best) * size - depthSize) / UNIT;
    }

    function _amount(Side side, SlotTree.Leaf calldata l, uint256 ref, uint256 depth, uint256 size) internal pure returns (uint256) {
        if (side == Side.ASK) return _ceilDiv(ref * size * (BPS + l.spreadAskBps - depth * l.tickBps), UNIT);
        return ref * size * (BPS - l.spreadBidBps + depth * l.tickBps) / UNIT;
    }

    function _ceilDiv(uint256 a, uint256 b) internal pure returns (uint256) { return a == 0 ? 0 : (a - 1) / b + 1; }

    function _pull(IERC20 token, uint256 amount) internal returns (uint256 got) {
        uint256 before = token.balanceOf(address(this));
        token.safeTransferFrom(msg.sender, address(this), amount);
        got = token.balanceOf(address(this)) - before;
    }

    /// Tokens that take a fee on transfer would break the books, so they are refused.
    function _pullExact(IERC20 token, uint256 amount) internal { if (_pull(token, amount) != amount) revert NoInventory(); }

    function _log(address maker) internal { Maker storage m = makers[maker]; emit MakerBalance(maker, m.bond, m.locked, m.base, m.quote); }
}
