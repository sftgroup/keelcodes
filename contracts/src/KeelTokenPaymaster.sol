// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";

import {BasePaymaster} from "account-abstraction/core/BasePaymaster.sol";
import {IEntryPoint} from "account-abstraction/interfaces/IEntryPoint.sol";
import {IStakeManager} from "account-abstraction/interfaces/IStakeManager.sol";
import {PackedUserOperation} from "account-abstraction/interfaces/PackedUserOperation.sol";
import {UserOperationLib} from "account-abstraction/core/UserOperationLib.sol";
import {_packValidationData} from "account-abstraction/core/Helpers.sol";

// ============================================================================
// KeelTokenPaymaster — ERC-4337 paymaster that accepts stablecoins for gas.
//
// The account never needs a native balance: it pre-approves this contract for
// USDC / USDT, and the paymaster pays the EntryPoint from its own deposit.
//
// Flow:
//   validate  — read the token from `paymasterAndData`, price it against the
//               owner-published cached rate, pre-charge the user's token
//               balance (in validation, so no unpaid work is possible), and
//               stamp a `validUntil` derived from the price freshness.
//   postOp    — settle to the *actual* gas cost: refund the over-charge, or
//               pull the (rare) under-charge.
//
// Design notes:
//   * Prices are cached in storage because ERC-4337 validation may not read
//     external state (no oracle call, no `decimals()` call). `decimals()` is
//     captured once in `configureToken`, so 6-decimal USDC and 18-decimal USDT
//     (BSC) are handled by the same math.
//   * `price` is denominated in wei per *whole* token (1e{decimals} units),
//     i.e. "how much native does one USDC cost".
//   * `priceMarkup` (1e26 = 100%) is the paymaster's spread; a higher markup
//     charges more tokens. Clients may pass their own, more conservative
//     (lower) price in `paymasterAndData` to avoid postOp top-ups.
//   * There is no on-chain swap: collected tokens are withdrawn by the owner,
//     who tops the EntryPoint deposit back up (see `DepositLow`).
//   * A flat per-op service fee (`serviceFee`, token base units) is pulled from
//     the same account in the same validation pass and forwarded directly to
//     `feeCollector` — the platform never has to invoice in native coin, and the
//     account still needs no native balance. The fee is not refunded by postOp.
//   * Voucher mode (`token == address(0)`) sponsors exactly one UserOp — the
//     first `approve` — so a fresh account with no allowance (and no native)
//     can bootstrap. The voucher is signed by `voucherSigner` over the exact
//     `callData`, a spend cap and a nonce, and is consumed on first use.
//     Prices are NOT involved: the backend cannot know the token before the
//     allowance exists, so it underwrites the (tiny) approve op instead.
// ============================================================================
contract KeelTokenPaymaster is BasePaymaster {
    using UserOperationLib for PackedUserOperation;

    /// @notice All price variables are scaled by this value (1e26 = 100%).
    uint256 public constant PRICE_DENOMINATOR = 1e26;

    /// @notice `paymasterAndData[52:72]` — the ERC-20 the user pays with.
    uint256 internal constant TOKEN_OFFSET = 52;
    /// @notice Length of the mandatory token field, appended after the 52-byte header.
    uint256 internal constant TOKEN_FIELD_LEN = 20;
    /// @notice Optional 32-byte client-supplied price follows the token address.
    uint256 internal constant CLIENT_PRICE_LEN = 32;

    // Voucher mode layout (token field == address(0)):
    //   [52:72]   token == 0 (voucher mode marker)
    //   [72:104]  validUntil (uint48, left-padded)
    //   [104:136] nonce (opaque, signer-chosen; makes each voucher unique)
    //   [136:168] maxCost (native wei this voucher may spend)
    //   [168:200] callDataHash (the exact UserOp.callData being sponsored)
    //   [200:265] signature (65 bytes)
    uint256 internal constant VOUCHER_VALID_UNTIL_OFFSET = 72;
    uint256 internal constant VOUCHER_NONCE_OFFSET = 104;
    uint256 internal constant VOUCHER_MAX_COST_OFFSET = 136;
    uint256 internal constant VOUCHER_CALLDATA_HASH_OFFSET = 168;
    uint256 internal constant VOUCHER_SIG_OFFSET = 200;
    uint256 internal constant VOUCHER_SIG_LEN = 65;
    uint256 internal constant VOUCHER_FIELDS_LEN = 32 * 4 + VOUCHER_SIG_LEN;

    struct TokenConfig {
        bool enabled;
        /// @dev Cached `IERC20Metadata.decimals()`; never read on-chain in validation.
        uint8 decimals;
        uint48 priceUpdatedAt;
        uint48 priceMaxAge;
        /// @dev Gas reserved for the postOp token transfer, charged to the user.
        uint48 refundPostopCost;
        /// @dev Spread over the cached price, 1e26 = 100%. Range [1e26, 2e26].
        uint128 priceMarkup;
        /// @dev Native wei per whole token.
        uint128 price;
        /// @dev Per-op cap on the pre-charged token amount (precision-safe bound).
        uint128 maxTokenAmountPerOp;
        /// @dev Per-op cap on `maxFeePerGas`, protects users from bundler overpricing.
        uint128 maxGasPrice;
        /// @dev Flat platform service fee per UserOp, in token base units
        ///      (e.g. 10_000 = 0.01 USDC). Charged in the same validate pass
        ///      and forwarded straight to `feeCollector`; never refunded.
        uint128 serviceFee;
    }

    /// @notice Per-token configuration, keyed by the ERC-20 address.
    mapping(address token => TokenConfig) internal _tokenConfig;

    /// @notice Keeper addresses allowed to publish prices besides the owner.
    mapping(address updater => bool) public isPriceUpdater;

    /// @notice Backend signer for first-approve vouchers; address(0) disables the mode.
    address public voucherSigner;

    /// @notice Recipient of the flat per-op service fee (platform treasury).
    address public feeCollector;

    /// @notice Consumed voucher digests, so a signed voucher is redeemable exactly once.
    mapping(bytes32 voucherId => bool) public voucherUsed;

    /// @notice Stop serving new UserOps; already validated ops still settle.
    bool public paused;

    /// @notice Emit `DepositLow` once the EntryPoint deposit drops below this.
    uint128 public minEntryPointBalance;

    event TokenConfigured(
        address indexed token,
        uint8 decimals,
        uint128 priceMarkup,
        uint48 priceMaxAge,
        uint48 refundPostopCost,
        uint128 maxTokenAmountPerOp,
        uint128 maxGasPrice
    );
    event TokenEnabled(address indexed token, bool enabled);
    event PriceUpdated(address indexed token, uint128 price, uint48 updatedAt);
    event PriceUpdaterSet(address indexed updater, bool allowed);
    event VoucherSignerSet(address indexed signer);
    event FeeCollectorSet(address indexed collector);
    event ServiceFeeSet(address indexed token, uint128 serviceFee);
    event ServiceFeeCharged(address indexed sender, address indexed token, uint256 fee, address indexed collector);
    event VoucherRedeemed(address indexed sender, bytes32 indexed voucherId, uint256 maxCost);
    event PausedSet(bool paused);
    event MinEntryPointBalanceSet(uint128 minBalance);
    event UserOperationSponsored(
        address indexed sender,
        address indexed token,
        uint256 tokenCharged,
        uint256 actualGasCost,
        uint256 priceWithMarkup
    );
    event DepositLow(uint256 balance, uint256 threshold);
    event TokenWithdrawn(address indexed token, address indexed to, uint256 amount);

    error InvalidPaymasterData();
    error TokenNotConfigured(address token);
    error TokenDisabled(address token);
    error PostOpGasLimitTooLow(uint48 required, uint256 supplied);
    error GasPriceTooHigh(uint256 maxFeePerGas, uint256 cap);
    error TokenAmountTooHigh(uint256 amount, uint256 cap);
    error InvalidConfig();
    error PaymasterPaused();
    error ZeroAddress();
    error NotPriceUpdater();
    error VoucherDisabled();
    error VoucherAlreadyUsed();
    error InvalidVoucherSignature();
    error VoucherCallDataMismatch();
    error VoucherCostTooHigh(uint256 maxCost, uint256 voucherMaxCost);

    constructor(IEntryPoint entryPoint_, address owner_) BasePaymaster(entryPoint_) {
        if (owner_ != address(0) && owner_ != msg.sender) {
            _transferOwnership(owner_);
        }
    }

    /// @dev Upstream `BasePaymaster` validates ERC-165 against the *v0.8*
    /// `IEntryPoint` interface id, which includes `senderCreator()`. The
    /// canonical v0.7 EntryPoint (0x0000000071727De22E5E9d8BAf0edAc6f37da032)
    /// does not expose that method, so the upstream check always fails on
    /// production chains. Probe a StakeManager method shared by v0.7 / v0.8
    /// instead: it proves the address is an EntryPoint with the same deposit
    /// ABI this paymaster relies on.
    function _validateEntryPointInterface(IEntryPoint entryPoint_) internal view virtual override {
        require(address(entryPoint_).code.length > 0, "IEntryPoint has no code");
        (bool ok, bytes memory ret) = address(entryPoint_).staticcall(
            abi.encodeWithSelector(IStakeManager.getDepositInfo.selector, address(this))
        );
        require(ok && ret.length >= 32, "IEntryPoint interface mismatch");
    }

    // ===================== admin =====================

    /// @notice Register or update the ERC-20 accepted for gas payment.
    /// @param token            ERC-20 address (USDC / USDT).
    /// @param priceMarkup      Spread over the cached price, 1e26 = 100%, max 2e26.
    /// @param priceMaxAge      Seconds a cached price stays valid.
    /// @param refundPostopCost Gas reserved for the postOp transfer.
    /// @param maxTokenAmountPerOp Per-op token charge cap, in token units.
    /// @param maxGasPrice      Per-op `maxFeePerGas` cap, in wei.
    function configureToken(
        address token,
        uint128 priceMarkup,
        uint48 priceMaxAge,
        uint48 refundPostopCost,
        uint128 maxTokenAmountPerOp,
        uint128 maxGasPrice
    ) external onlyOwner {
        if (token == address(0)) revert ZeroAddress();
        if (
            priceMarkup < PRICE_DENOMINATOR || priceMarkup > 2 * PRICE_DENOMINATOR || priceMaxAge == 0
                || refundPostopCost == 0 || maxTokenAmountPerOp == 0 || maxGasPrice == 0
        ) revert InvalidConfig();

        uint8 decimals = IERC20Metadata(token).decimals();
        TokenConfig storage cfg = _tokenConfig[token];
        cfg.enabled = true;
        cfg.decimals = decimals;
        cfg.priceMarkup = priceMarkup;
        cfg.priceMaxAge = priceMaxAge;
        cfg.refundPostopCost = refundPostopCost;
        cfg.maxTokenAmountPerOp = maxTokenAmountPerOp;
        cfg.maxGasPrice = maxGasPrice;

        emit TokenConfigured(
            token, decimals, priceMarkup, priceMaxAge, refundPostopCost, maxTokenAmountPerOp, maxGasPrice
        );
        emit TokenEnabled(token, true);
    }

    /// @notice Publish the token price, in native wei per whole token.
    /// @dev Called by the ops keeper when `priceMaxAge` is about to lapse.
    function setPrice(address token, uint128 price) external {
        if (msg.sender != owner() && !isPriceUpdater[msg.sender]) revert NotPriceUpdater();
        TokenConfig storage cfg = _tokenConfig[token];
        if (cfg.decimals == 0 || price == 0) revert InvalidConfig();
        cfg.price = price;
        cfg.priceUpdatedAt = uint48(block.timestamp);
        emit PriceUpdated(token, price, cfg.priceUpdatedAt);
    }

    /// @notice Grant/revoke the keeper role. Keepers can only publish prices.
    function setPriceUpdater(address updater, bool allowed) external onlyOwner {
        if (updater == address(0)) revert ZeroAddress();
        isPriceUpdater[updater] = allowed;
        emit PriceUpdaterSet(updater, allowed);
    }

    /// @notice Set the first-approve voucher signer (backend key). Zero disables vouchers.
    function setVoucherSigner(address signer) external onlyOwner {
        voucherSigner = signer;
        emit VoucherSignerSet(signer);
    }

    /// @notice Recipient of the per-op service fee. Zero disables fee collection.
    function setFeeCollector(address collector) external onlyOwner {
        feeCollector = collector;
        emit FeeCollectorSet(collector);
    }

    /// @notice Flat platform fee per UserOp, in token base units (0 disables).
    /// @dev Requires a collector when enabling, so a configured fee can never be
    ///      unpayable at validation time.
    function setServiceFee(address token, uint128 fee) external onlyOwner {
        TokenConfig storage cfg = _tokenConfig[token];
        if (cfg.decimals == 0) revert TokenNotConfigured(token);
        if (fee > 0 && feeCollector == address(0)) revert InvalidConfig();
        cfg.serviceFee = fee;
        emit ServiceFeeSet(token, fee);
    }

    function setTokenEnabled(address token, bool enabled) external onlyOwner {
        TokenConfig storage cfg = _tokenConfig[token];
        if (cfg.decimals == 0) revert TokenNotConfigured(token);
        cfg.enabled = enabled;
        emit TokenEnabled(token, enabled);
    }

    function setPaused(bool paused_) external onlyOwner {
        paused = paused_;
        emit PausedSet(paused_);
    }

    function setMinEntryPointBalance(uint128 minBalance) external onlyOwner {
        minEntryPointBalance = minBalance;
        emit MinEntryPointBalanceSet(minBalance);
    }

    /// @notice Withdraw collected gas tokens. The EntryPoint deposit is topped up
    ///         separately, off-chain, through `deposit()`.
    function withdrawToken(address token, address to, uint256 amount) external onlyOwner {
        if (to == address(0)) revert ZeroAddress();
        SafeERC20.safeTransfer(IERC20(token), to, amount);
        emit TokenWithdrawn(token, to, amount);
    }

    // ===================== views =====================

    function getTokenConfig(address token) external view returns (TokenConfig memory) {
        return _tokenConfig[token];
    }

    /// @notice Token amount this paymaster would pre-charge for `nativeAmount` wei.
    function previewCharge(address token, uint256 nativeAmount) external view returns (uint256) {
        TokenConfig storage cfg = _tokenConfig[token];
        if (cfg.decimals == 0 || cfg.price == 0) revert TokenNotConfigured(token);
        uint256 priceWithMarkup = uint256(cfg.price) * PRICE_DENOMINATOR / cfg.priceMarkup;
        return _toTokenAmount(nativeAmount, priceWithMarkup, cfg.decimals);
    }

    // ===================== ERC-4337 =====================

    /// @inheritdoc BasePaymaster
    function _validatePaymasterUserOp(PackedUserOperation calldata userOp, bytes32, uint256 maxCost)
        internal
        override
        returns (bytes memory context, uint256 validationData)
    {
        if (paused) revert PaymasterPaused();

        bytes calldata data = userOp.paymasterAndData;
        if (data.length < PAYMASTER_DATA_OFFSET + TOKEN_FIELD_LEN) revert InvalidPaymasterData();
        uint256 extra = data.length - PAYMASTER_DATA_OFFSET;

        address token = address(bytes20(data[TOKEN_OFFSET:TOKEN_OFFSET + TOKEN_FIELD_LEN]));
        // token == 0 selects the voucher path: sponsored first `approve`, no token charge.
        if (token == address(0)) return _validateVoucher(userOp, maxCost, data, extra);

        if (extra != TOKEN_FIELD_LEN && extra != TOKEN_FIELD_LEN + CLIENT_PRICE_LEN) revert InvalidPaymasterData();

        TokenConfig storage cfg = _tokenConfig[token];
        if (cfg.decimals == 0) revert TokenNotConfigured(token);
        if (!cfg.enabled) revert TokenDisabled(token);

        uint256 maxFeePerGas = userOp.unpackMaxFeePerGas();
        if (maxFeePerGas > cfg.maxGasPrice) revert GasPriceTooHigh(maxFeePerGas, cfg.maxGasPrice);

        uint256 refundPostopCost = cfg.refundPostopCost;
        uint256 postOpGasLimit = userOp.unpackPostOpGasLimit();
        if (postOpGasLimit < refundPostopCost) revert PostOpGasLimitTooLow(cfg.refundPostopCost, postOpGasLimit);

        // Charge the worst case now; postOp refunds the difference.
        uint256 preChargeNative = maxCost + refundPostopCost * maxFeePerGas;

        // Smaller price == more tokens charged, so the min() keeps the charge safe.
        uint256 priceWithMarkup = uint256(cfg.price) * PRICE_DENOMINATOR / cfg.priceMarkup;
        if (extra == TOKEN_FIELD_LEN + CLIENT_PRICE_LEN) {
            uint256 clientPrice = uint256(bytes32(data[TOKEN_OFFSET + TOKEN_FIELD_LEN:TOKEN_OFFSET + TOKEN_FIELD_LEN + CLIENT_PRICE_LEN]));
            if (clientPrice < priceWithMarkup) priceWithMarkup = clientPrice;
        }

        uint256 tokenAmount = _toTokenAmount(preChargeNative, priceWithMarkup, cfg.decimals);
        if (tokenAmount > cfg.maxTokenAmountPerOp) revert TokenAmountTooHigh(tokenAmount, cfg.maxTokenAmountPerOp);

        SafeERC20.safeTransferFrom(IERC20(token), userOp.sender, address(this), tokenAmount);

        // Flat platform service fee: pulled in the same validation pass and sent
        // straight to the treasury, so it stays out of the postOp refund math.
        uint256 serviceFee = cfg.serviceFee;
        if (serviceFee > 0) {
            address collector = feeCollector;
            if (collector == address(0)) revert InvalidConfig();
            SafeERC20.safeTransferFrom(IERC20(token), userOp.sender, collector, serviceFee);
            emit ServiceFeeCharged(userOp.sender, token, serviceFee, collector);
        }

        context = abi.encode(token, priceWithMarkup, tokenAmount, refundPostopCost, userOp.sender);
        validationData = _packValidationData(false, uint48(uint256(cfg.priceUpdatedAt) + cfg.priceMaxAge), 0);
    }

    /// @notice Digest the voucher signer must sign before an op can be sponsored.
    /// @dev Binds chain, paymaster, sender, the exact `callData`, the spend cap and
    ///      an opaque nonce (so each voucher is unique and single-use).
    function voucherDigest(
        address sender,
        uint256 nonce,
        bytes32 callDataHash,
        uint48 validUntil,
        uint256 maxCost
    ) public view returns (bytes32) {
        return keccak256(
            abi.encode(
                keccak256("KeelTokenPaymaster.voucher"),
                block.chainid,
                address(this),
                sender,
                nonce,
                callDataHash,
                validUntil,
                maxCost
            )
        );
    }

    /// @dev Sponsors one exact UserOp (the first `approve`) from the paymaster deposit.
    ///      No token is charged and no postOp is scheduled: the account has no
    ///      allowance yet, so there is nothing to pull.
    function _validateVoucher(PackedUserOperation calldata userOp, uint256 maxCost, bytes calldata data, uint256 extra)
        internal
        returns (bytes memory, uint256 validationData)
    {
        if (extra != TOKEN_FIELD_LEN + VOUCHER_FIELDS_LEN) revert InvalidPaymasterData();
        address signer = voucherSigner;
        if (signer == address(0)) revert VoucherDisabled();

        uint256 validUntilRaw = uint256(bytes32(data[VOUCHER_VALID_UNTIL_OFFSET:VOUCHER_VALID_UNTIL_OFFSET + 32]));
        if (validUntilRaw > type(uint48).max) revert InvalidPaymasterData();
        uint48 validUntil = uint48(validUntilRaw);

        uint256 nonce = uint256(bytes32(data[VOUCHER_NONCE_OFFSET:VOUCHER_NONCE_OFFSET + 32]));
        uint256 voucherMaxCost = uint256(bytes32(data[VOUCHER_MAX_COST_OFFSET:VOUCHER_MAX_COST_OFFSET + 32]));
        bytes32 callDataHash = bytes32(data[VOUCHER_CALLDATA_HASH_OFFSET:VOUCHER_CALLDATA_HASH_OFFSET + 32]);

        if (maxCost > voucherMaxCost) revert VoucherCostTooHigh(maxCost, voucherMaxCost);
        if (keccak256(userOp.callData) != callDataHash) revert VoucherCallDataMismatch();

        bytes32 digest = voucherDigest(userOp.sender, nonce, callDataHash, validUntil, voucherMaxCost);
        if (voucherUsed[digest]) revert VoucherAlreadyUsed();
        if (ECDSA.recover(digest, data[VOUCHER_SIG_OFFSET:VOUCHER_SIG_OFFSET + VOUCHER_SIG_LEN]) != signer) {
            revert InvalidVoucherSignature();
        }
        voucherUsed[digest] = true;
        emit VoucherRedeemed(userOp.sender, digest, voucherMaxCost);

        // Expiry is enforced by the EntryPoint through validUntil, not by reading
        // block.timestamp in validation. Empty context => no postOp.
        validationData = _packValidationData(false, validUntil, 0);
    }

    /// @inheritdoc BasePaymaster
    function _postOp(PostOpMode, bytes calldata context, uint256 actualGasCost, uint256 actualUserOpFeePerGas)
        internal
        override
    {
        (address token, uint256 priceWithMarkup, uint256 preCharge, uint256 refundPostopCost, address sender) =
            abi.decode(context, (address, uint256, uint256, uint256, address));

        uint256 actualNative = actualGasCost + refundPostopCost * actualUserOpFeePerGas;
        uint256 actualTokenNeeded = _toTokenAmount(actualNative, priceWithMarkup, _tokenConfig[token].decimals);

        if (preCharge > actualTokenNeeded) {
            SafeERC20.safeTransfer(IERC20(token), sender, preCharge - actualTokenNeeded);
        } else if (preCharge < actualTokenNeeded) {
            // Under-charged: pull the difference. A revert here reverts the whole op,
            // which removes any incentive to under-declare the price.
            SafeERC20.safeTransferFrom(IERC20(token), sender, address(this), actualTokenNeeded - preCharge);
        }

        emit UserOperationSponsored(sender, token, actualTokenNeeded, actualGasCost, priceWithMarkup);

        uint256 balance = entryPoint.balanceOf(address(this));
        if (balance < minEntryPointBalance) emit DepositLow(balance, minEntryPointBalance);
    }

    /// @dev Cost in token base units. `priceWithMarkup` is already native wei
    ///      per whole token, so the decimals factor is all that is needed; the
    ///      division rounds up so the paymaster never eats a rounding loss.
    function _toTokenAmount(uint256 nativeAmount, uint256 priceWithMarkup, uint8 decimals)
        internal
        pure
        returns (uint256)
    {
        if (priceWithMarkup == 0) revert InvalidConfig();
        uint256 numerator = nativeAmount * (10 ** decimals);
        return (numerator + priceWithMarkup - 1) / priceWithMarkup;
    }
}
