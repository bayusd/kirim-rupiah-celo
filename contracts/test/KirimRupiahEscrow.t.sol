// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {KirimRupiahEscrow} from "../src/KirimRupiahEscrow.sol";

contract MockERC20 {
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        return true;
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        require(balanceOf[msg.sender] >= amount, "insufficient");
        balanceOf[msg.sender] -= amount;
        balanceOf[to] += amount;
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        require(balanceOf[from] >= amount, "insufficient");
        require(allowance[from][msg.sender] >= amount, "allowance");
        allowance[from][msg.sender] -= amount;
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
        return true;
    }
}

contract KirimRupiahEscrowTest is Test {
    MockERC20 usdt;
    MockERC20 idrx;
    KirimRupiahEscrow escrow;

    address agent = address(0xA6E17);
    address payee = address(0xFEE1); // freelancer
    address payer = address(0xC11E47); // client

    uint256 constant USDT_AMT = 2_000_000; // 2 USDt (6 decimals)
    uint256 constant IDRX_MIN = 36_000_000_000_000_000_000; // 36,000 IDRX floor (18 decimals assumed)
    uint256 constant IDRX_OUT = 36_773_580_000_000_000_000; // settled amount above floor

    function setUp() public {
        usdt = new MockERC20();
        idrx = new MockERC20();
        escrow = new KirimRupiahEscrow(address(usdt), address(idrx), agent);
        usdt.mint(payer, 100_000_000);
        idrx.mint(agent, 1_000_000_000_000_000_000_000_000);
        vm.prank(payer);
        usdt.approve(address(escrow), type(uint256).max);
        vm.prank(agent);
        idrx.approve(address(escrow), type(uint256).max);
        vm.prank(agent);
        usdt.approve(address(escrow), type(uint256).max);
    }

    function _createAndPay() internal returns (uint256 id) {
        id = escrow.createInvoice(payee, USDT_AMT, IDRX_MIN, keccak256("logo job"), 1 days);
        vm.prank(payer);
        escrow.payInvoice(id);
    }

    function test_HappyPath_CreatePayConvertSettle() public {
        uint256 id = _createAndPay();
        assertEq(usdt.balanceOf(address(escrow)), USDT_AMT);

        vm.prank(agent);
        escrow.withdrawForConversion(id);
        assertEq(usdt.balanceOf(agent), USDT_AMT);

        bytes32 txh = keccak256("textile-settlement");
        vm.prank(agent);
        escrow.settleAndRelease(id, IDRX_OUT, txh);

        assertEq(idrx.balanceOf(payee), IDRX_OUT);
        KirimRupiahEscrow.Invoice memory inv = escrow.getInvoice(id);
        assertEq(uint8(inv.status), uint8(KirimRupiahEscrow.Status.Settled));
        assertEq(inv.idrxPaid, IDRX_OUT);
        assertEq(inv.textileTxHash, txh);
        assertEq(inv.payer, payer);
    }

    function test_SettleBelowFloorReverts() public {
        uint256 id = _createAndPay();
        vm.prank(agent);
        escrow.withdrawForConversion(id);
        vm.prank(agent);
        vm.expectRevert(
            abi.encodeWithSelector(KirimRupiahEscrow.BelowFloor.selector, IDRX_MIN - 1, IDRX_MIN)
        );
        escrow.settleAndRelease(id, IDRX_MIN - 1, keccak256("x"));
    }

    function test_OnlyAgentCanSettle() public {
        uint256 id = _createAndPay();
        vm.prank(payer);
        vm.expectRevert(KirimRupiahEscrow.NotAgent.selector);
        escrow.settleAndRelease(id, IDRX_OUT, keccak256("x"));
    }

    function test_RefundAfterWindow() public {
        uint256 id = _createAndPay();
        // Too early
        vm.prank(payer);
        vm.expectRevert();
        escrow.refundInvoice(id);
        // After window, escrow still holds funds (agent never withdrew)
        vm.warp(block.timestamp + 1 days + 1);
        uint256 before = usdt.balanceOf(payer);
        vm.prank(payer);
        escrow.refundInvoice(id);
        assertEq(usdt.balanceOf(payer), before + USDT_AMT);
        assertEq(
            uint8(escrow.getInvoice(id).status), uint8(KirimRupiahEscrow.Status.Refunded)
        );
    }

    function test_FailedConversion_RedepositThenRefund() public {
        uint256 id = _createAndPay();
        vm.prank(agent);
        escrow.withdrawForConversion(id);
        // Conversion failed: agent re-deposits, payer refunds after window
        vm.prank(agent);
        escrow.redepositForRefund(id);
        vm.warp(block.timestamp + 1 days + 1);
        vm.prank(payer);
        escrow.refundInvoice(id);
        assertEq(usdt.balanceOf(address(escrow)), 0);
    }

    function test_CancelOnlyByPayeeBeforePayment() public {
        uint256 id = escrow.createInvoice(payee, USDT_AMT, IDRX_MIN, keccak256("m"), 1 days);
        vm.prank(payer);
        vm.expectRevert(KirimRupiahEscrow.NotPayee.selector);
        escrow.cancelInvoice(id);
        vm.prank(payee);
        escrow.cancelInvoice(id);
        vm.prank(payer);
        vm.expectRevert(KirimRupiahEscrow.BadStatus.selector);
        escrow.payInvoice(id);
    }

    function test_DoublePayReverts() public {
        uint256 id = _createAndPay();
        vm.prank(payer);
        vm.expectRevert(KirimRupiahEscrow.BadStatus.selector);
        escrow.payInvoice(id);
    }

    function test_CreateZeroReverts() public {
        vm.expectRevert(KirimRupiahEscrow.ZeroAmount.selector);
        escrow.createInvoice(payee, 0, IDRX_MIN, bytes32(0), 1 days);
        vm.expectRevert(KirimRupiahEscrow.ZeroAddress.selector);
        escrow.createInvoice(address(0), USDT_AMT, IDRX_MIN, bytes32(0), 1 days);
    }
}
