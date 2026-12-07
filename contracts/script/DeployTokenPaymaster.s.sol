// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

import {Script} from "forge-std/Script.sol";
import {console2} from "forge-std/console2.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";

import {IEntryPoint} from "account-abstraction/interfaces/IEntryPoint.sol";

import {KeelTokenPaymaster} from "../src/KeelTokenPaymaster.sol";

// ============================================================================
// DeployTokenPaymaster.s.sol — deploys KeelTokenPaymaster and configures the
// stablecoins it accepts (USDC + USDT).
//
// Chain-agnostic: point `--rpc-url` at any chain and provide the chain-specific
// env vars. Token prices are native wei per *whole* token, so they differ per
// chain (BSC USDT also has 18 decimals, Ethereum USDT/USDC have 6 — the
// paymaster reads `decimals()` itself).
//
//   ENTRY_POINT        ERC-4337 EntryPoint (required, v0.7/v0.8)
//   USDC / USDT        token addresses (optional, skipped when unset)
//   PRICE_USDC         native wei per whole USDC, e.g. 2000000000000000
//   PRICE_USDT         native wei per whole USDT
//   PRICE_MARKUP       spread, 1e26 = 100% (default 1.1e26 = 10%)
//   PRICE_MAX_AGE      seconds a cached price stays valid (default 300)
//   REFUND_POSTOP_GAS  gas reserved for the postOp transfer (default 70000)
//   MAX_GAS_PRICE      per-op maxFeePerGas cap in wei (default 20 gwei)
//   DEPOSIT_NATIVE     native wei to deposit into the EntryPoint (optional)
//   STAKE_NATIVE       native wei to stake on the EntryPoint (optional, needed so
//                      bundlers allow the token storage access during validation)
//   UNSTAKE_DELAY_SEC  unstake delay for the stake (default 86400)
//   MIN_ENTRYPOINT_BALANCE  emit DepositLow below this deposit (optional)
//   OWNER              paymaster owner (defaults to the deployer)
//   PRICE_UPDATER      keeper address allowed to call setPrice (optional)
//   VOUCHER_SIGNER     backend key that signs first-approve vouchers (optional)
//   FEE_COLLECTOR      platform treasury receiving the per-op service fee
//                      (required when SERVICE_FEE_USD_6DP > 0)
//   SERVICE_FEE_USD_6DP  flat service fee per UserOp, in 0.01-USD units
//                      (10000 = 0.01 USD); scaled per token decimals below.
//                      BSC's 18-decimal stables become 1e16 automatically.
//   PRIVATE_KEY        signer (defaults to anvil account #0)
//
// Deployment mode:
//   * default — CREATE2 through the canonical Arachnid factory, so the new
//     paymaster lands at the **same address on every chain** (needed because
//     the contract is immutable and clients must re-approve one address only).
//   * `USE_CREATE2=false` — legacy nonce-based `new` (local anvil / forks).
//   * `PREVIEW_ONLY=1` — print the CREATE2 address, deploy nothing.
//
//   CREATE2_FACTORY    override (default: the Arachnid proxy)
//   DEPLOY_SALT        salt, default "keel.token-paymaster.v2"
//   LEDGER_TAG         suffix for the ledger file (e.g. "-v2" keeps the old
//                      <chainId>-paymaster.json intact)
//
// Token addresses default to a per-chain preset (BSC / Ethereum / Base) when
// `USDC` / `USDT` are unset; the on-chain symbol/decimals are always logged so a
// wrong preset is visible in the broadcast output.
// ============================================================================
contract DeployTokenPaymaster is Script {
    // Anvil account #0 (well-known, pre-funded on every local anvil).
    uint256 internal constant ANVIL_PK0 = 0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80;

    /// @dev Canonical deterministic deployment proxy ("Arachnid"), live on BSC,
    ///      Base and Ethereum mainnet at the same address.
    address internal constant DEFAULT_FACTORY = 0x4e59b44847b379578588920cA78FbF26c0B4956C;

    /// @dev Bump the suffix to force a fresh CREATE2 deployment.
    string internal constant DEFAULT_SALT = "keel.token-paymaster.v2";

    error FactoryMissing(address factory);
    error FactoryCallFailed(bytes reason);
    error FeeCollectorRequired();

    function run() external {
        uint256 pk = vm.envOr("PRIVATE_KEY", ANVIL_PK0);
        address deployer = vm.addr(pk);
        uint256 chainId = block.chainid;

        address entryPoint = vm.envAddress("ENTRY_POINT");
        address owner = vm.envOr("OWNER", deployer);

        uint128 markup = uint128(vm.envOr("PRICE_MARKUP", uint256(1.1e26)));
        uint48 maxAge = uint48(vm.envOr("PRICE_MAX_AGE", uint256(14_400)));
        uint48 refundGas = uint48(vm.envOr("REFUND_POSTOP_GAS", uint256(70_000)));
        uint128 maxGasPrice = uint128(vm.envOr("MAX_GAS_PRICE", uint256(20 gwei)));

        address usdc = vm.envOr("USDC", _presetUsdc(chainId));
        address usdt = vm.envOr("USDT", _presetUsdt(chainId));
        uint256 priceUsdc = vm.envOr("PRICE_USDC", uint256(0));
        uint256 priceUsdt = vm.envOr("PRICE_USDT", uint256(0));
        uint256 depositNative = vm.envOr("DEPOSIT_NATIVE", uint256(0));
        uint256 stakeNative = vm.envOr("STAKE_NATIVE", uint256(0));
        uint32 unstakeDelay = uint32(vm.envOr("UNSTAKE_DELAY_SEC", uint256(86_400)));
        uint128 minBalance = uint128(vm.envOr("MIN_ENTRYPOINT_BALANCE", uint256(0)));
        address priceUpdater = vm.envOr("PRICE_UPDATER", address(0));
        address voucherSigner = vm.envOr("VOUCHER_SIGNER", address(0));
        address feeCollector = vm.envOr("FEE_COLLECTOR", address(0));
        uint256 serviceFeeUsd6 = vm.envOr("SERVICE_FEE_USD_6DP", uint256(0));

        if (serviceFeeUsd6 > 0 && feeCollector == address(0)) revert FeeCollectorRequired();

        bool previewOnly = vm.envOr("PREVIEW_ONLY", false);
        bool useCreate2 = vm.envOr("USE_CREATE2", true);
        address factory = vm.envOr("CREATE2_FACTORY", DEFAULT_FACTORY);
        bytes32 salt = keccak256(bytes(vm.envOr("DEPLOY_SALT", DEFAULT_SALT)));
        bytes memory initCode =
            abi.encodePacked(type(KeelTokenPaymaster).creationCode, abi.encode(entryPoint, deployer));

        if (previewOnly) {
            if (!useCreate2) revert("preview requires CREATE2");
            _logPreview(chainId, factory, salt, computeAddress(factory, salt, keccak256(initCode)));
            return;
        }

        KeelTokenPaymaster paymaster;
        if (useCreate2) {
            address predicted = computeAddress(factory, salt, keccak256(initCode));
            if (predicted.code.length == 0) {
                if (factory.code.length == 0) revert FactoryMissing(factory);
                vm.startBroadcast(pk);
                (bool ok, bytes memory ret) = factory.call(abi.encodePacked(salt, initCode));
                vm.stopBroadcast();
                if (!ok) revert FactoryCallFailed(ret);
            }
            paymaster = KeelTokenPaymaster(predicted);
        } else {
            vm.startBroadcast(pk);
            // Deploy with the broadcaster as owner so the setup calls below are
            // authorized; hand ownership over to `owner` at the very end.
            paymaster = new KeelTokenPaymaster(IEntryPoint(entryPoint), deployer);
            vm.stopBroadcast();
        }

        vm.startBroadcast(pk);
        // Collector first: `setServiceFee` refuses to enable a fee that could
        // not be paid out.
        if (feeCollector != address(0)) paymaster.setFeeCollector(feeCollector);
        _configure(paymaster, usdc, priceUsdc, markup, maxAge, refundGas, maxGasPrice, serviceFeeUsd6);
        _configure(paymaster, usdt, priceUsdt, markup, maxAge, refundGas, maxGasPrice, serviceFeeUsd6);
        if (priceUpdater != address(0)) paymaster.setPriceUpdater(priceUpdater, true);
        if (voucherSigner != address(0)) paymaster.setVoucherSigner(voucherSigner);
        if (minBalance > 0) paymaster.setMinEntryPointBalance(minBalance);
        if (stakeNative > 0) paymaster.addStake{value: stakeNative}(unstakeDelay);
        if (depositNative > 0) paymaster.deposit{value: depositNative}();
        if (owner != deployer) paymaster.transferOwnership(owner);
        vm.stopBroadcast();

        // Hand-built JSON, same reason as Deploy.s.sol: vm.writeJson trips the
        // via-ir stack limits when combined with a broadcast deployment.
        string memory j = "{";
        j = string.concat(j, _fd("chainId", vm.toString(chainId)));
        j = string.concat(j, _fd("entryPoint", vm.toString(entryPoint)));
        j = string.concat(j, _fd("keelTokenPaymaster", vm.toString(address(paymaster))));
        j = string.concat(j, _fd("owner", vm.toString(owner)));
        j = string.concat(j, _fd("usdc", vm.toString(usdc)));
        j = string.concat(j, _fd("usdt", vm.toString(usdt)));
        j = string.concat(j, _fd("priceUpdater", vm.toString(priceUpdater)));
        j = string.concat(j, _fd("voucherSigner", vm.toString(voucherSigner)));
        j = string.concat(j, _fd("feeCollector", vm.toString(feeCollector)));
        j = string.concat(j, _fd("serviceFeeUsd6Dp", vm.toString(serviceFeeUsd6)));
        j = string.concat(j, _fd("minEntryPointBalance", vm.toString(minBalance)));
        j = string.concat(j, _fd("stakeNative", vm.toString(stakeNative)));
        j = string.concat(j, _fd("unstakeDelaySec", vm.toString(uint256(unstakeDelay))));
        j = string.concat(j, _fd("deployer", vm.toString(deployer)));
        j = string.concat(j, _fd("salt", vm.toString(salt)));
        j = string.concat(j, _fdLast("timestamp", vm.toString(block.timestamp)));
        j = string.concat(j, "}");

        string memory ledgerTag = vm.envOr("LEDGER_TAG", string(""));
        string memory path =
            string.concat("deployments/", vm.toString(chainId), "-paymaster", ledgerTag, ".json");
        vm.writeFile(path, j);

        console2.log("chainId            :", chainId);
        console2.log("deployer           :", deployer);
        console2.log("entryPoint         :", entryPoint);
        console2.log("KeelTokenPaymaster :", address(paymaster));
        console2.log("create2            :", useCreate2);
        console2.log("USDC               :", usdc);
        console2.log("USDT               :", usdt);
        console2.log("priceUpdater       :", priceUpdater);
        console2.log("voucherSigner      :", voucherSigner);
        console2.log("feeCollector       :", feeCollector);
        console2.log("serviceFeeUsd6Dp   :", serviceFeeUsd6);
        console2.log("minEntryPointBal   :", minBalance);
        console2.log("stakeNative        :", stakeNative);
        console2.log("ledger             :", path);
    }

    /// @dev EIP-1014 CREATE2 address: depends only on factory, salt and init
    ///      code, so it is identical on every chain holding the same factory.
    function computeAddress(address factory, bytes32 salt, bytes32 initCodeHash)
        public
        pure
        returns (address)
    {
        return address(
            uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), factory, salt, initCodeHash))))
        );
    }

    /// @dev Prints the address `run()` would land on, without broadcasting.
    ///      `DEPLOYER` lets an offline preview reproduce a broadcast key that is
    ///      not available locally (the address, not the key, enters the init code).
    function preview() external {
        address deployer = vm.envOr("DEPLOYER", vm.addr(vm.envOr("PRIVATE_KEY", ANVIL_PK0)));
        address factory = vm.envOr("CREATE2_FACTORY", DEFAULT_FACTORY);
        bytes32 salt = keccak256(bytes(vm.envOr("DEPLOY_SALT", DEFAULT_SALT)));
        bytes memory initCode = abi.encodePacked(
            type(KeelTokenPaymaster).creationCode,
            abi.encode(vm.envAddress("ENTRY_POINT"), vm.envOr("OWNER", deployer))
        );
        _logPreview(block.chainid, factory, salt, computeAddress(factory, salt, keccak256(initCode)));
    }

    function _logPreview(uint256 chainId, address factory, bytes32 salt, address predicted) internal view {
        console2.log("chainId            :", chainId);
        console2.log("factory            :", factory);
        console2.log("salt               :", vm.toString(salt));
        console2.log("KeelTokenPaymaster :", predicted);
    }

    /// @dev Well-known USDC per chain (0 when the chain has no preset).
    function _presetUsdc(uint256 chainId) internal pure returns (address) {
        if (chainId == 56) return 0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d; // BSC, 18 decimals
        if (chainId == 1) return 0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48; // Ethereum, 6
        if (chainId == 8453) return 0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913; // Base, 6
        return address(0);
    }

    /// @dev Well-known USDT per chain (0 when absent — override with `USDT`).
    function _presetUsdt(uint256 chainId) internal pure returns (address) {
        if (chainId == 56) return 0x55d398326f99059fF775485246999027B3197955; // BSC, 18 decimals
        if (chainId == 1) return 0xdAC17F958D2ee523a2206206994597C13D831ec7; // Ethereum, 6
        if (chainId == 8453) return 0xfde4C96c8593536E31F229EA8f37b2ADa2699bb2; // Base bridged, 6
        return address(0);
    }

    /// @dev Skips silently when the token is not configured for this chain.
    function _configure(
        KeelTokenPaymaster paymaster,
        address token,
        uint256 price,
        uint128 markup,
        uint48 maxAge,
        uint48 refundGas,
        uint128 maxGasPrice,
        uint256 serviceFeeUsd6
    ) internal {
        if (token == address(0)) return;
        require(price > 0, "PRICE_<TOKEN> must be set");

        uint8 decimals = IERC20Metadata(token).decimals();
        uint128 maxPerOp = uint128(100 * 10 ** decimals);

        paymaster.configureToken(token, markup, maxAge, refundGas, maxPerOp, maxGasPrice);
        paymaster.setPrice(token, uint128(price));

        uint256 fee = _scaleFee(serviceFeeUsd6, decimals);
        if (fee > 0) paymaster.setServiceFee(token, uint128(fee));

        string memory symbol = "?";
        try IERC20Metadata(token).symbol() returns (string memory s) {
            symbol = s;
        } catch {}
        console2.log("configured token   :", token);
        console2.log("  symbol/decimals  :", symbol);
        console2.log("  decimals         :", decimals);
        console2.log("  serviceFee       :", fee);
    }

    /// @dev Scales the 0.01-USD-unit fee to the token's decimals (BSC stables
    ///      have 18, Ethereum/Base have 6).
    function _scaleFee(uint256 usd6, uint8 decimals) internal pure returns (uint256) {
        if (usd6 == 0) return 0;
        if (decimals >= 6) return usd6 * 10 ** (decimals - 6);
        uint256 divisor = 10 ** (6 - decimals);
        require(usd6 % divisor == 0, "SERVICE_FEE_USD_6DP not representable");
        return usd6 / divisor;
    }

    /// @dev JSON field `"key":"value",` (trailing comma).
    function _fd(string memory k, string memory v) internal pure returns (string memory) {
        return string.concat('"', k, '":"', v, '",');
    }

    /// @dev JSON field `"key":"value"` (no trailing comma).
    function _fdLast(string memory k, string memory v) internal pure returns (string memory) {
        return string.concat('"', k, '":"', v, '"');
    }
}
