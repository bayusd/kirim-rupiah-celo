// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Script} from "forge-std/Script.sol";
import {KirimRupiahEscrow} from "../src/KirimRupiahEscrow.sol";

/// Deploy KirimRupiahEscrow on Celo mainnet (42220).
/// Env: USDT_ADDRESS, IDRX_ADDRESS, AGENT_ADDRESS (defaults are mainnet values).
contract Deploy is Script {
    function run() external returns (KirimRupiahEscrow escrow) {
        address usdt = vm.envOr("USDT_ADDRESS", address(0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e));
        address idrx = vm.envOr("IDRX_ADDRESS", address(0x18Bc5bcC660cf2B9cE3cd51a404aFe1a0cBD3C22));
        address agent = vm.envOr("AGENT_ADDRESS", address(0xbcFe81358b53f7d9Bf2A5eF6c0D03B7f447651A1));
        vm.startBroadcast();
        escrow = new KirimRupiahEscrow(usdt, idrx, agent);
        vm.stopBroadcast();
    }
}
