// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {Vm} from "forge-std/Vm.sol";

import {EntryPoint} from "account-abstraction/core/EntryPoint.sol";
import {IEntryPoint} from "account-abstraction/interfaces/IEntryPoint.sol";
import {PackedUserOperation} from "account-abstraction/interfaces/PackedUserOperation.sol";
import {IPaymaster} from "account-abstraction/interfaces/IPaymaster.sol";
import {_parseValidationData} from "account-abstraction/core/Helpers.sol";

import {KeelTokenPaymaster} from "../src/KeelTokenPaymaster.sol";

/// @dev Minimal ERC-20 with configurable decimals (6 for USDC, 18 for BSC USDT).
contract MockERC20 {
    string public name;
    string public symbol;
    uint8 public immutable decimals;
    uint256 public totalSupply;

    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    constructor(string memory n, string memory s, uint8 d) {
        name = n;
        symbol = s;
        decimals = d;
    }

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
        totalSupply += amount;
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        return true;
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        _move(msg.sender, to, amount);
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        uint256 allowed = allowance[from][msg.sender];
        require(allowed >= amount, "allowance");
        if (allowed != type(uint256).max) allowance[from][msg.sender] = allowed - amount;
        _move(from, to, amount);
        return true;
    }

    function _move(address from, address to, uint256 amount) internal {
        require(balanceOf[from] >= amount, "balance");
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
    }
}

/// @dev Minimal ERC-4337 account: validates everything, executes one call.
///      Exists only so the paymaster can be exercised through a real EntryPoint.
contract TestAccount {
    address public immutable entryPoint;

    constructor(address entryPoint_) {
        entryPoint = entryPoint_;
    }

    function validateUserOp(PackedUserOperation calldata, bytes32, uint256) external view returns (uint256) {
        require(msg.sender == entryPoint, "not EntryPoint");
        return 0;
    }

    function execute(address target, bytes calldata data) external {
        require(msg.sender == entryPoint, "not EntryPoint");
        (bool ok,) = target.call(data);
        require(ok, "call failed");
    }
}

contract Counter {
    uint256 public hits;

    function hit() external {
        ++hits;
    }
}

/// @title KeelTokenPaymaster suite
/// @notice Covers the USDC (6 decimals) / USDT (18 decimals) charging math, the
///         pre-charge + postOp settlement, and every validation guard.
contract KeelTokenPaymasterTest is Test {
    EntryPoint internal entryPoint;
    KeelTokenPaymaster internal paymaster;

    MockERC20 internal usdc; // 6 decimals
    MockERC20 internal usdt; // 18 decimals (BSC-style)

    address internal constant SENDER = address(0xBEEF);
    address internal constant OTHER = address(0xCAFE);
    address internal constant KEEPER = address(0x4BEEF);
    /// @dev Platform treasury receiving the flat per-op service fee.
    address internal constant COLLECTOR = address(0xFEE);

    /// @dev 0.01 USD expressed in each token's base units.
    uint128 internal constant SERVICE_FEE_USDC = 10_000; // 6 decimals
    uint128 internal constant SERVICE_FEE_USDT = 10e15; // 18 decimals

    uint256 internal constant VOUCHER_PK = 0xA11CE;
    address internal voucherSignerAddr;

    uint128 internal constant MARKUP = 1.1e26; // 10% spread
    uint48 internal constant PRICE_MAX_AGE = 300;
    /// @dev Calibrated by test_postOpGasRefundCoversTransfer: a cold-holder
    ///      ERC-20 transfer costs ~26.8k on Foundry 1.7.x but ~52.9k on 1.10.x
    ///      (different gas metering), plus the sponsor event / postOp overhead.
    ///      70k covers the worst case with a ~7k buffer.
    uint48 internal constant REFUND_POSTOP_GAS = 70_000;
    uint128 internal constant MAX_GAS_PRICE = 10 gwei;

    /// @dev 1 token == 0.002 native (native priced at 500 tokens).
    uint128 internal constant TOKEN_PRICE = 2e15;

    uint256 internal constant MAX_COST = 0.001 ether;
    uint256 internal constant MAX_FEE_PER_GAS = 1 gwei;

    function setUp() public {
        vm.warp(1_700_000_000);
        entryPoint = new EntryPoint();
        paymaster = new KeelTokenPaymaster(IEntryPoint(address(entryPoint)), address(this));

        usdc = new MockERC20("USD Coin", "USDC", 6);
        usdt = new MockERC20("Tether USD", "USDT", 18);

        paymaster.configureToken(
            address(usdc), MARKUP, PRICE_MAX_AGE, REFUND_POSTOP_GAS, 100e6, MAX_GAS_PRICE
        );
        paymaster.configureToken(
            address(usdt), MARKUP, PRICE_MAX_AGE, REFUND_POSTOP_GAS, 100e18, MAX_GAS_PRICE
        );
        paymaster.setPrice(address(usdc), TOKEN_PRICE);
        paymaster.setPrice(address(usdt), TOKEN_PRICE);

        voucherSignerAddr = vm.addr(VOUCHER_PK);
        paymaster.setVoucherSigner(voucherSignerAddr);

        usdc.mint(SENDER, 10_000e6);
        usdt.mint(SENDER, 10_000e18);
        vm.startPrank(SENDER);
        usdc.approve(address(paymaster), type(uint256).max);
        usdt.approve(address(paymaster), type(uint256).max);
        vm.stopPrank();
    }

    // ===================== helpers =====================

    function _op(address token, uint128 postOpGasLimit, bytes32 clientPrice)
        internal
        view
        returns (PackedUserOperation memory op)
    {
        op.sender = SENDER;
        op.nonce = 0;
        op.accountGasLimits = bytes32((uint256(200_000) << 128) | uint256(100_000));
        op.preVerificationGas = 50_000;
        op.gasFees = bytes32(uint256(MAX_FEE_PER_GAS));
        op.paymasterAndData = abi.encodePacked(address(paymaster), uint128(100_000), postOpGasLimit, token);
        if (clientPrice != bytes32(0)) {
            op.paymasterAndData = abi.encodePacked(op.paymasterAndData, clientPrice);
        }
    }

    function _validate(PackedUserOperation memory op, uint256 maxCost)
        internal
        returns (bytes memory context, uint256 validationData)
    {
        vm.prank(address(entryPoint));
        return paymaster.validatePaymasterUserOp(op, bytes32(uint256(1)), maxCost);
    }

    function _postOp(bytes memory context, uint256 actualGasCost) internal {
        vm.prank(address(entryPoint));
        paymaster.postOp(IPaymaster.PostOpMode.opSucceeded, context, actualGasCost, MAX_FEE_PER_GAS);
    }

    /// @dev Cached price after the markup is applied (native wei per whole token).
    function _priceWithMarkup() internal pure returns (uint256) {
        return uint256(TOKEN_PRICE) * 1e26 / MARKUP;
    }

    function _ceilDiv(uint256 a, uint256 b) internal pure returns (uint256) {
        return (a + b - 1) / b;
    }

    function _preChargeNative() internal pure returns (uint256) {
        return MAX_COST + uint256(REFUND_POSTOP_GAS) * MAX_FEE_PER_GAS;
    }

    function _amountFor(uint256 nativeAmount, uint8 decimals) internal pure returns (uint256) {
        return _ceilDiv(nativeAmount * (10 ** decimals), _priceWithMarkup());
    }

    function _expectedAmount(uint8 decimals) internal pure returns (uint256) {
        return _amountFor(_preChargeNative(), decimals);
    }

    function _prechargedFromContext(bytes memory context) internal pure returns (uint256) {
        (,, uint256 preCharge,,) = abi.decode(context, (address, uint256, uint256, uint256, address));
        return preCharge;
    }

    /// @dev Voucher-mode paymasterAndData: token field == address(0).
    function _voucherOp(
        address sender,
        bytes32 callDataHash,
        uint48 validUntil,
        uint256 nonce,
        uint256 maxCost
    ) internal returns (PackedUserOperation memory) {
        return _voucherOpSignedBy(VOUCHER_PK, sender, callDataHash, validUntil, nonce, maxCost);
    }

    function _voucherOpSignedBy(
        uint256 signerPk,
        address sender,
        bytes32 callDataHash,
        uint48 validUntil,
        uint256 nonce,
        uint256 maxCost
    ) internal returns (PackedUserOperation memory op) {
        op = _op(address(0), REFUND_POSTOP_GAS, bytes32(0));
        op.sender = sender;

        bytes32 digest = paymaster.voucherDigest(sender, nonce, callDataHash, validUntil, maxCost);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(signerPk, digest);

        op.paymasterAndData = abi.encodePacked(
            address(paymaster),
            uint128(100_000),
            uint128(REFUND_POSTOP_GAS),
            address(0),
            bytes32(uint256(validUntil)),
            bytes32(nonce),
            bytes32(maxCost),
            callDataHash,
            r,
            s,
            v
        );
    }

    // ===================== configuration =====================

    function test_configureTokenCachesDecimals() public view {
        assertEq(uint256(paymaster.getTokenConfig(address(usdc)).decimals), 6);
        assertEq(uint256(paymaster.getTokenConfig(address(usdt)).decimals), 18);
        assertTrue(paymaster.getTokenConfig(address(usdc)).enabled);
    }

    function test_configureTokenRejectsOutOfRangeMarkup() public {
        vm.expectRevert(KeelTokenPaymaster.InvalidConfig.selector);
        paymaster.configureToken(
            address(usdc), 0.5e26, PRICE_MAX_AGE, REFUND_POSTOP_GAS, 100e6, MAX_GAS_PRICE
        );
    }

    function test_configureTokenOnlyOwner() public {
        vm.prank(OTHER);
        vm.expectRevert();
        paymaster.configureToken(
            address(usdc), MARKUP, PRICE_MAX_AGE, REFUND_POSTOP_GAS, 100e6, MAX_GAS_PRICE
        );
    }

    function test_previewChargeMatchesValidation() public {
        uint256 preview = paymaster.previewCharge(address(usdc), _preChargeNative());
        (bytes memory context,) = _validate(_op(address(usdc), REFUND_POSTOP_GAS, bytes32(0)), MAX_COST);
        assertEq(_prechargedFromContext(context), preview);
        assertEq(preview, _expectedAmount(6));
    }

    // ===================== charging =====================

    function test_validateChargesUsdcSixDecimals() public {
        uint256 before = usdc.balanceOf(SENDER);
        (bytes memory context, uint256 validationData) =
            _validate(_op(address(usdc), REFUND_POSTOP_GAS, bytes32(0)), MAX_COST);

        uint256 charged = before - usdc.balanceOf(SENDER);
        assertEq(charged, _expectedAmount(6));
        assertEq(charged, _prechargedFromContext(context));
        // ~0.5885 USDC for 0.00107 native at 0.002 native/USDC.
        assertApproxEqRel(charged, 0.5885e6, 0.01e18);
        assertEq(usdc.balanceOf(address(paymaster)), charged);
        assertEq(uint256(_parseValidationData(validationData).validUntil), block.timestamp + PRICE_MAX_AGE);
    }

    function test_validateChargesUsdtEighteenDecimals() public {
        uint256 before = usdt.balanceOf(SENDER);
        _validate(_op(address(usdt), REFUND_POSTOP_GAS, bytes32(0)), MAX_COST);

        uint256 charged = before - usdt.balanceOf(SENDER);
        // Same native cost, 12 extra decimals: 1e6 units of USDC == 1e18 units of USDT.
        assertApproxEqAbs(charged, _expectedAmount(18), 1e12);
        assertApproxEqAbs(charged, _expectedAmount(6) * 1e12, 1e12);
    }

    function test_validateClientPriceLowersCharge() public {
        uint256 before = usdc.balanceOf(SENDER);
        // Client declares a worse (lower) price => charged more tokens.
        uint256 clientPrice = uint256(TOKEN_PRICE) / 2;
        _validate(_op(address(usdc), REFUND_POSTOP_GAS, bytes32(clientPrice)), MAX_COST);

        uint256 charged = before - usdc.balanceOf(SENDER);
        assertEq(charged, _ceilDiv(_preChargeNative() * 1e6, clientPrice));
        assertGt(charged, _expectedAmount(6));
    }

    function test_validateIgnoresBetterClientPrice() public {
        bytes32 clientPrice = bytes32(uint256(TOKEN_PRICE) * 2);
        (bytes memory context,) = _validate(_op(address(usdc), REFUND_POSTOP_GAS, clientPrice), MAX_COST);
        assertEq(_prechargedFromContext(context), _expectedAmount(6));
    }

    // ===================== platform service fee =====================

    function test_serviceFeeDefaultsToZero() public view {
        assertEq(uint256(paymaster.getTokenConfig(address(usdc)).serviceFee), 0);
        assertEq(uint256(paymaster.getTokenConfig(address(usdt)).serviceFee), 0);
        assertEq(paymaster.feeCollector(), address(0));
    }

    function test_setServiceFeeRequiresCollector() public {
        vm.expectRevert(KeelTokenPaymaster.InvalidConfig.selector);
        paymaster.setServiceFee(address(usdc), SERVICE_FEE_USDC);
    }

    function test_setServiceFeeRequiresConfiguredToken() public {
        MockERC20 dai = new MockERC20("Dai", "DAI", 18);
        paymaster.setFeeCollector(COLLECTOR);
        vm.expectRevert(abi.encodeWithSelector(KeelTokenPaymaster.TokenNotConfigured.selector, address(dai)));
        paymaster.setServiceFee(address(dai), 1e18);
    }

    function test_validateChargesServiceFeeToCollector() public {
        paymaster.setFeeCollector(COLLECTOR);
        paymaster.setServiceFee(address(usdc), SERVICE_FEE_USDC);
        assertEq(uint256(paymaster.getTokenConfig(address(usdc)).serviceFee), SERVICE_FEE_USDC);

        uint256 start = usdc.balanceOf(SENDER);
        (bytes memory context,) = _validate(_op(address(usdc), REFUND_POSTOP_GAS, bytes32(0)), MAX_COST);

        assertEq(start - usdc.balanceOf(SENDER), _expectedAmount(6) + SERVICE_FEE_USDC);
        assertEq(usdc.balanceOf(address(paymaster)), _expectedAmount(6), "fee must not be held");
        assertEq(usdc.balanceOf(COLLECTOR), SERVICE_FEE_USDC);
        // Context still only carries the gas pre-charge => postOp math unchanged.
        assertEq(_prechargedFromContext(context), _expectedAmount(6));
    }

    function test_serviceFeeAppliesToUsdtEighteenDecimals() public {
        paymaster.setFeeCollector(COLLECTOR);
        paymaster.setServiceFee(address(usdt), SERVICE_FEE_USDT);

        uint256 start = usdt.balanceOf(SENDER);
        _validate(_op(address(usdt), REFUND_POSTOP_GAS, bytes32(0)), MAX_COST);

        assertEq(start - usdt.balanceOf(SENDER), _expectedAmount(18) + SERVICE_FEE_USDT);
        assertEq(usdt.balanceOf(COLLECTOR), SERVICE_FEE_USDT);
        assertEq(usdt.balanceOf(address(paymaster)), _expectedAmount(18));
    }

    function test_serviceFeeIsNotRefundedByPostOp() public {
        paymaster.setFeeCollector(COLLECTOR);
        paymaster.setServiceFee(address(usdc), SERVICE_FEE_USDC);

        uint256 start = usdc.balanceOf(SENDER);
        (bytes memory context,) = _validate(_op(address(usdc), REFUND_POSTOP_GAS, bytes32(0)), MAX_COST);
        _postOp(context, MAX_COST / 2);

        uint256 actualNative = MAX_COST / 2 + uint256(REFUND_POSTOP_GAS) * MAX_FEE_PER_GAS;
        assertEq(start - usdc.balanceOf(SENDER), _amountFor(actualNative, 6) + SERVICE_FEE_USDC);
        assertEq(usdc.balanceOf(COLLECTOR), SERVICE_FEE_USDC);
    }

    function test_voucherDoesNotChargeServiceFee() public {
        paymaster.setFeeCollector(COLLECTOR);
        paymaster.setServiceFee(address(usdc), SERVICE_FEE_USDC);

        bytes memory callData = _approveCall();
        uint48 validUntil = uint48(block.timestamp + 600);
        PackedUserOperation memory op = _voucherOp(SENDER, keccak256(callData), validUntil, 2, MAX_COST);
        op.callData = callData;

        uint256 before = usdc.balanceOf(SENDER);
        _validate(op, MAX_COST);
        assertEq(usdc.balanceOf(SENDER), before);
        assertEq(usdc.balanceOf(COLLECTOR), 0);
    }

    function test_serviceFeeRevertsWhenCollectorCleared() public {
        paymaster.setFeeCollector(COLLECTOR);
        paymaster.setServiceFee(address(usdc), SERVICE_FEE_USDC);
        paymaster.setFeeCollector(address(0));

        vm.expectRevert(KeelTokenPaymaster.InvalidConfig.selector);
        _validate(_op(address(usdc), REFUND_POSTOP_GAS, bytes32(0)), MAX_COST);
    }

    // ===================== validation guards =====================

    function test_validateRevertsOnUnknownToken() public {
        MockERC20 dai = new MockERC20("Dai", "DAI", 18);
        vm.expectRevert(abi.encodeWithSelector(KeelTokenPaymaster.TokenNotConfigured.selector, address(dai)));
        _validate(_op(address(dai), REFUND_POSTOP_GAS, bytes32(0)), MAX_COST);
    }

    function test_validateRevertsWhenTokenDisabled() public {
        paymaster.setTokenEnabled(address(usdc), false);
        vm.expectRevert(abi.encodeWithSelector(KeelTokenPaymaster.TokenDisabled.selector, address(usdc)));
        _validate(_op(address(usdc), REFUND_POSTOP_GAS, bytes32(0)), MAX_COST);
    }

    function test_validateRevertsWhenPaused() public {
        paymaster.setPaused(true);
        vm.expectRevert(KeelTokenPaymaster.PaymasterPaused.selector);
        _validate(_op(address(usdc), REFUND_POSTOP_GAS, bytes32(0)), MAX_COST);
    }

    function test_validateRevertsOnGasPriceAboveCap() public {
        PackedUserOperation memory op = _op(address(usdc), REFUND_POSTOP_GAS, bytes32(0));
        op.gasFees = bytes32(uint256(MAX_GAS_PRICE + 1));
        vm.expectRevert(
            abi.encodeWithSelector(
                KeelTokenPaymaster.GasPriceTooHigh.selector, MAX_GAS_PRICE + 1, MAX_GAS_PRICE
            )
        );
        _validate(op, MAX_COST);
    }

    function test_validateRevertsOnLowPostOpGasLimit() public {
        vm.expectRevert(
            abi.encodeWithSelector(
                KeelTokenPaymaster.PostOpGasLimitTooLow.selector, REFUND_POSTOP_GAS, REFUND_POSTOP_GAS - 1
            )
        );
        _validate(_op(address(usdc), REFUND_POSTOP_GAS - 1, bytes32(0)), MAX_COST);
    }

    function test_validateRevertsOnBadPaymasterData() public {
        PackedUserOperation memory op = _op(address(usdc), REFUND_POSTOP_GAS, bytes32(0));
        op.paymasterAndData =
            abi.encodePacked(address(paymaster), uint128(100_000), uint128(REFUND_POSTOP_GAS));
        vm.expectRevert(KeelTokenPaymaster.InvalidPaymasterData.selector);
        _validate(op, MAX_COST);
    }

    function test_validateRevertsOnPerOpCap() public {
        // 0.00103 native at 0.002/token ≈ 0.5665 USDC; cap it at 0.1 USDC.
        paymaster.configureToken(
            address(usdc), MARKUP, PRICE_MAX_AGE, REFUND_POSTOP_GAS, 0.1e6, MAX_GAS_PRICE
        );
        vm.expectRevert(
            abi.encodeWithSelector(KeelTokenPaymaster.TokenAmountTooHigh.selector, _expectedAmount(6), 0.1e6)
        );
        _validate(_op(address(usdc), REFUND_POSTOP_GAS, bytes32(0)), MAX_COST);
    }

    function test_validateOnlyEntryPoint() public {
        vm.expectRevert(bytes("Sender not EntryPoint"));
        paymaster.validatePaymasterUserOp(
            _op(address(usdc), REFUND_POSTOP_GAS, bytes32(0)), bytes32(0), MAX_COST
        );
    }

    // ===================== postOp settlement =====================

    function test_postOpRefundsOvercharge() public {
        uint256 start = usdc.balanceOf(SENDER);
        (bytes memory context,) = _validate(_op(address(usdc), REFUND_POSTOP_GAS, bytes32(0)), MAX_COST);

        uint256 actualGasCost = MAX_COST / 2;
        _postOp(context, actualGasCost);

        uint256 actualNative = actualGasCost + uint256(REFUND_POSTOP_GAS) * MAX_FEE_PER_GAS;
        uint256 netCharged = start - usdc.balanceOf(SENDER);
        assertEq(netCharged, _amountFor(actualNative, 6));
        assertLt(netCharged, _expectedAmount(6));
        assertEq(usdc.balanceOf(address(paymaster)), netCharged);
    }

    function test_postOpCollectsUndercharge() public {
        uint256 start = usdc.balanceOf(SENDER);
        (bytes memory context,) = _validate(_op(address(usdc), REFUND_POSTOP_GAS, bytes32(0)), MAX_COST);

        uint256 actualGasCost = MAX_COST * 2;
        _postOp(context, actualGasCost);

        uint256 actualNative = actualGasCost + uint256(REFUND_POSTOP_GAS) * MAX_FEE_PER_GAS;
        uint256 netCharged = start - usdc.balanceOf(SENDER);
        assertEq(netCharged, _amountFor(actualNative, 6));
        assertGt(netCharged, _expectedAmount(6));
    }

    function test_postOpWithExactChargeIsNoOp() public {
        (bytes memory context,) = _validate(_op(address(usdc), REFUND_POSTOP_GAS, bytes32(0)), MAX_COST);
        uint256 before = usdc.balanceOf(SENDER);
        // actualNative == pre-charge native, so the recomputed charge matches.
        _postOp(context, MAX_COST);
        assertEq(usdc.balanceOf(SENDER), before);
    }

    function test_postOpEmitsDepositLow() public {
        paymaster.setMinEntryPointBalance(1 ether);
        (bytes memory context,) = _validate(_op(address(usdc), REFUND_POSTOP_GAS, bytes32(0)), MAX_COST);

        vm.recordLogs();
        _postOp(context, MAX_COST);

        bytes32 topic = keccak256("DepositLow(uint256,uint256)");
        Vm.Log[] memory logs = vm.getRecordedLogs();
        bool found;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].topics[0] != topic) continue;
            (uint256 balance, uint256 threshold) = abi.decode(logs[i].data, (uint256, uint256));
            assertEq(balance, 0);
            assertEq(threshold, 1 ether);
            found = true;
        }
        assertTrue(found, "DepositLow not emitted");
    }

    function test_postOpOnlyEntryPoint() public {
        vm.expectRevert(bytes("Sender not EntryPoint"));
        paymaster.postOp(
            IPaymaster.PostOpMode.opSucceeded,
            abi.encode(address(usdc), _priceWithMarkup(), uint256(1), uint256(0), SENDER),
            0,
            0
        );
    }

    // ===================== admin =====================

    function test_withdrawTokenOnlyOwner() public {
        _validate(_op(address(usdc), REFUND_POSTOP_GAS, bytes32(0)), MAX_COST);
        uint256 collected = usdc.balanceOf(address(paymaster));

        vm.prank(OTHER);
        vm.expectRevert();
        paymaster.withdrawToken(address(usdc), OTHER, collected);

        paymaster.withdrawToken(address(usdc), address(this), collected);
        assertEq(usdc.balanceOf(address(this)), collected);
    }

    function test_setPriceRejectsUnconfiguredToken() public {
        vm.expectRevert(KeelTokenPaymaster.InvalidConfig.selector);
        paymaster.setPrice(OTHER, TOKEN_PRICE);
    }

    // ===================== price updater role =====================

    function test_priceUpdaterCanPublishPrice() public {
        paymaster.setPriceUpdater(KEEPER, true);
        vm.prank(KEEPER);
        paymaster.setPrice(address(usdc), 1.5e15);
        assertEq(uint256(paymaster.getTokenConfig(address(usdc)).price), 1.5e15);
    }

    function test_nonUpdaterCannotPublishPrice() public {
        vm.prank(OTHER);
        vm.expectRevert(KeelTokenPaymaster.NotPriceUpdater.selector);
        paymaster.setPrice(address(usdc), 1.5e15);
    }

    function test_revokedUpdaterCannotPublishPrice() public {
        paymaster.setPriceUpdater(KEEPER, true);
        paymaster.setPriceUpdater(KEEPER, false);
        vm.prank(KEEPER);
        vm.expectRevert(KeelTokenPaymaster.NotPriceUpdater.selector);
        paymaster.setPrice(address(usdc), 1.5e15);
    }

    function test_priceUpdaterCannotWithdrawOrConfigure() public {
        paymaster.setPriceUpdater(KEEPER, true);
        vm.startPrank(KEEPER);
        vm.expectRevert();
        paymaster.withdrawToken(address(usdc), KEEPER, 1);
        vm.expectRevert();
        paymaster.configureToken(
            address(usdc), MARKUP, PRICE_MAX_AGE, REFUND_POSTOP_GAS, 100e6, MAX_GAS_PRICE
        );
        vm.stopPrank();
    }

    // ===================== voucher (first approve) =====================

    function _approveCall() internal view returns (bytes memory) {
        return abi.encodeCall(MockERC20.approve, (address(paymaster), type(uint256).max));
    }

    function test_voucherSponsorsWithoutChargingTokens() public {
        bytes memory callData = _approveCall();
        uint48 validUntil = uint48(block.timestamp + 600);
        PackedUserOperation memory op = _voucherOp(SENDER, keccak256(callData), validUntil, 1, MAX_COST);
        op.callData = callData;

        uint256 before = usdc.balanceOf(SENDER);
        (bytes memory context, uint256 validationData) = _validate(op, MAX_COST);

        assertEq(context.length, 0, "voucher ops must not schedule postOp");
        assertEq(usdc.balanceOf(SENDER), before, "voucher must not charge tokens");
        assertEq(uint256(_parseValidationData(validationData).validUntil), validUntil);
        assertFalse(_parseValidationData(validationData).aggregator == address(1));
        assertTrue(
            paymaster.voucherUsed(
                paymaster.voucherDigest(SENDER, 1, keccak256(callData), validUntil, MAX_COST)
            )
        );
    }

    function test_voucherRejectsReplay() public {
        bytes memory callData = _approveCall();
        uint48 validUntil = uint48(block.timestamp + 600);
        PackedUserOperation memory op = _voucherOp(SENDER, keccak256(callData), validUntil, 7, MAX_COST);
        op.callData = callData;
        _validate(op, MAX_COST);

        vm.expectRevert(KeelTokenPaymaster.VoucherAlreadyUsed.selector);
        _validate(op, MAX_COST);
    }

    function test_voucherRejectsWrongSigner() public {
        bytes memory callData = _approveCall();
        uint48 validUntil = uint48(block.timestamp + 600);
        PackedUserOperation memory op =
            _voucherOpSignedBy(0xB0B, SENDER, keccak256(callData), validUntil, 2, MAX_COST);
        op.callData = callData;

        vm.expectRevert(KeelTokenPaymaster.InvalidVoucherSignature.selector);
        _validate(op, MAX_COST);
    }

    function test_voucherRejectsCallDataMismatch() public {
        bytes memory signedCall = _approveCall();
        uint48 validUntil = uint48(block.timestamp + 600);
        PackedUserOperation memory op = _voucherOp(SENDER, keccak256(signedCall), validUntil, 3, MAX_COST);
        op.callData = abi.encodeWithSelector(bytes4(0xdeadbeef));

        vm.expectRevert(KeelTokenPaymaster.VoucherCallDataMismatch.selector);
        _validate(op, MAX_COST);
    }

    function test_voucherRejectsCostOverCap() public {
        bytes memory callData = _approveCall();
        uint48 validUntil = uint48(block.timestamp + 600);
        PackedUserOperation memory op = _voucherOp(SENDER, keccak256(callData), validUntil, 4, MAX_COST - 1);
        op.callData = callData;

        vm.expectRevert(
            abi.encodeWithSelector(KeelTokenPaymaster.VoucherCostTooHigh.selector, MAX_COST, MAX_COST - 1)
        );
        _validate(op, MAX_COST);
    }

    function test_voucherDisabledWhenSignerUnset() public {
        paymaster.setVoucherSigner(address(0));
        bytes memory callData = _approveCall();
        PackedUserOperation memory op =
            _voucherOp(SENDER, keccak256(callData), uint48(block.timestamp + 600), 5, MAX_COST);
        op.callData = callData;

        vm.expectRevert(KeelTokenPaymaster.VoucherDisabled.selector);
        _validate(op, MAX_COST);
    }

    function test_voucherRejectsBadLength() public {
        PackedUserOperation memory op =
            _voucherOp(SENDER, keccak256(""), uint48(block.timestamp + 600), 6, MAX_COST);
        bytes memory trimmed = new bytes(op.paymasterAndData.length - 1);
        for (uint256 i; i < trimmed.length; ++i) {
            trimmed[i] = op.paymasterAndData[i];
        }
        op.paymasterAndData = trimmed;

        vm.expectRevert(KeelTokenPaymaster.InvalidPaymasterData.selector);
        _validate(op, MAX_COST);
    }

    function test_voucherExpiryIsReportedToEntryPoint() public {
        bytes memory callData = _approveCall();
        uint48 validUntil = uint48(block.timestamp - 1);
        PackedUserOperation memory op = _voucherOp(SENDER, keccak256(callData), validUntil, 8, MAX_COST);
        op.callData = callData;

        (, uint256 validationData) = _validate(op, MAX_COST);
        assertEq(uint256(_parseValidationData(validationData).validUntil), validUntil);
        assertLt(uint256(_parseValidationData(validationData).validUntil), block.timestamp);
    }

    // ===================== end-to-end through EntryPoint =====================

    function test_handleOpsPaysGasInUsdc() public {
        vm.fee(1 gwei);

        TestAccount account = new TestAccount(address(entryPoint));
        Counter counter = new Counter();
        usdc.mint(address(account), 100e6);
        vm.prank(address(account));
        usdc.approve(address(paymaster), type(uint256).max);

        paymaster.deposit{value: 10 ether}();

        PackedUserOperation[] memory ops = new PackedUserOperation[](1);
        ops[0] = _op(address(usdc), REFUND_POSTOP_GAS, bytes32(0));
        ops[0].sender = address(account);
        ops[0].callData =
            abi.encodeCall(TestAccount.execute, (address(counter), abi.encodeCall(Counter.hit, ())));

        uint256 tokenBefore = usdc.balanceOf(address(account));
        uint256 depositBefore = entryPoint.balanceOf(address(paymaster));

        entryPoint.handleOps(ops, payable(address(0xFEE)));

        uint256 charged = tokenBefore - usdc.balanceOf(address(account));
        assertEq(counter.hits(), 1, "account call did not execute");
        assertGt(charged, 0, "no USDC charged");
        assertEq(usdc.balanceOf(address(paymaster)), charged);
        assertLt(entryPoint.balanceOf(address(paymaster)), depositBefore, "deposit did not pay the gas");
    }

    /// @dev The full onboarding path: a fresh account with USDC but no allowance
    ///      and no native gets its first `approve` sponsored by a voucher, then
    ///      pays for the next op in USDC.
    function test_handleOpsVoucherBootstrapsFirstApprove() public {
        vm.fee(1 gwei);

        TestAccount account = new TestAccount(address(entryPoint));
        Counter counter = new Counter();
        usdc.mint(address(account), 100e6);
        paymaster.deposit{value: 10 ether}();

        bytes memory approveCall = abi.encodeCall(TestAccount.execute, (address(usdc), _approveCall()));
        PackedUserOperation[] memory ops = new PackedUserOperation[](1);
        ops[0] = _voucherOp(
            address(account), keccak256(approveCall), uint48(block.timestamp + 600), 42, 0.01 ether
        );
        ops[0].callData = approveCall;

        entryPoint.handleOps(ops, payable(address(0xFEE)));
        assertEq(usdc.allowance(address(account), address(paymaster)), type(uint256).max);
        assertEq(usdc.balanceOf(address(account)), 100e6, "approve must be sponsored");

        bytes memory hitCall =
            abi.encodeCall(TestAccount.execute, (address(counter), abi.encodeCall(Counter.hit, ())));
        ops[0] = _op(address(usdc), REFUND_POSTOP_GAS, bytes32(0));
        ops[0].sender = address(account);
        ops[0].nonce = 1; // the sponsored approve consumed nonce 0
        ops[0].callData = hitCall;

        entryPoint.handleOps(ops, payable(address(0xFEE)));
        assertEq(counter.hits(), 1);
        assertLt(usdc.balanceOf(address(account)), 100e6, "second op must be paid in USDC");
    }

    /// @dev Calibrates REFUND_POSTOP_GAS. postOp does one ERC-20 transfer to a
    ///      cold holder plus the sponsor event; the refund must cover it with a
    ///      buffer, otherwise the paymaster silently subsidises gas.
    function test_postOpGasRefundCoversTransfer() public {
        usdc.mint(address(paymaster), 1e6);
        address cold = address(0xC01D);

        uint256 gasBefore = gasleft();
        vm.prank(address(paymaster));
        usdc.transfer(cold, 1_000);
        uint256 transferGas = gasBefore - gasleft();

        emit log_named_uint("postOp transfer gas (cold)", transferGas);
        assertGe(REFUND_POSTOP_GAS, transferGas + 10_000, "REFUND_POSTOP_GAS too low for postOp");
    }
}
