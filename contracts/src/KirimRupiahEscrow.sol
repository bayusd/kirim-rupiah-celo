// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

interface IERC20 {
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
    function transfer(address to, uint256 amount) external returns (bool);
    function balanceOf(address account) external view returns (uint256);
}

/// @title KirimRupiahEscrow
/// @notice Invoice escrow for USD₮ -> IDRX freelancer payouts on Celo.
/// @dev Flow: freelancer creates an invoice with a rate-locked IDRX floor (`idrxMin`).
///      A client pays USD₮ into escrow. The KirimRupiah agent converts USD₮ to IDRX
///      on Textile FX off-contract (RFQ), deposits the settled IDRX, and releases it
///      to the freelancer. If conversion fails or settles below the floor, the payer
///      can refund after the deadline. Every state change emits a receipt event.
contract KirimRupiahEscrow {
    enum Status {
        Open, // created, awaiting payment
        Paid, // USD₮ in escrow, awaiting conversion + release
        Settled, // IDRX released to payee
        Refunded, // USD₮ returned to payer
        Cancelled // cancelled by payee before payment
    }

    struct Invoice {
        address payee; // freelancer wallet that receives IDRX
        address payer; // client wallet that paid USD₮ (zero until paid)
        uint256 usdtAmount; // invoice amount in USD₮ base units (6 decimals)
        uint256 idrxMin; // rate-locked IDRX floor (base units)
        uint256 idrxPaid; // IDRX actually released (zero until settled)
        uint64 createdAt;
        uint64 paidAt;
        uint64 refundAfter; // payer may refund USD₮ after this time if not settled
        bytes32 memoHash; // hash of the offchain memo / job description
        bytes32 textileTxHash; // Textile FX settlement tx hash (zero until settled)
        Status status;
    }

    IERC20 public immutable usdt;
    IERC20 public immutable idrx;
    address public immutable agent; // KirimRupiah agent wallet (only settler)

    uint256 public nextInvoiceId = 1;
    mapping(uint256 => Invoice) public invoices;

    uint256 private _lock = 1;

    event InvoiceCreated(
        uint256 indexed id, address indexed payee, uint256 usdtAmount, uint256 idrxMin, bytes32 memoHash
    );
    event InvoicePaid(uint256 indexed id, address indexed payer, uint256 usdtAmount);
    event InvoiceSettled(
        uint256 indexed id, address indexed payee, uint256 usdtAmount, uint256 idrxPaid, bytes32 textileTxHash
    );
    event InvoiceRefunded(uint256 indexed id, address indexed payer, uint256 usdtAmount);
    event InvoiceCancelled(uint256 indexed id);

    error NotAgent();
    error NotPayee();
    error NotPayer();
    error BadStatus();
    error ZeroAmount();
    error ZeroAddress();
    error BelowFloor(uint256 got, uint256 floor);
    error RefundTooEarly(uint64 refundAfter);
    error TransferFailed();
    error Reentrant();

    modifier onlyAgent() {
        if (msg.sender != agent) revert NotAgent();
        _;
    }

    modifier nonReentrant() {
        if (_lock != 1) revert Reentrant();
        _lock = 2;
        _;
        _lock = 1;
    }

    constructor(address usdt_, address idrx_, address agent_) {
        if (usdt_ == address(0) || idrx_ == address(0) || agent_ == address(0)) revert ZeroAddress();
        usdt = IERC20(usdt_);
        idrx = IERC20(idrx_);
        agent = agent_;
    }

    /// @notice Create an invoice. Anyone may create one for a payee; only the payee can cancel it.
    /// @param payee Freelancer wallet that will receive IDRX.
    /// @param usdtAmount Invoice amount in USD₮ base units.
    /// @param idrxMin Minimum IDRX (base units) the payee accepts — the rate lock floor.
    /// @param memoHash Hash of the offchain job memo.
    /// @param refundWindow Seconds after payment before the payer may refund if unsettled.
    function createInvoice(address payee, uint256 usdtAmount, uint256 idrxMin, bytes32 memoHash, uint64 refundWindow)
        external
        returns (uint256 id)
    {
        if (payee == address(0)) revert ZeroAddress();
        if (usdtAmount == 0 || idrxMin == 0) revert ZeroAmount();
        id = nextInvoiceId++;
        invoices[id] = Invoice({
            payee: payee,
            payer: address(0),
            usdtAmount: usdtAmount,
            idrxMin: idrxMin,
            idrxPaid: 0,
            createdAt: uint64(block.timestamp),
            paidAt: 0,
            refundAfter: refundWindow, // window length; converted to absolute time on payment
            memoHash: memoHash,
            textileTxHash: bytes32(0),
            status: Status.Open
        });
        emit InvoiceCreated(id, payee, usdtAmount, idrxMin, memoHash);
    }

    /// @notice Pay an open invoice in USD₮. Funds sit in escrow until settlement or refund.
    function payInvoice(uint256 id) external nonReentrant {
        Invoice storage inv = invoices[id];
        if (inv.status != Status.Open) revert BadStatus();
        inv.payer = msg.sender;
        inv.paidAt = uint64(block.timestamp);
        inv.refundAfter = uint64(block.timestamp) + inv.refundAfter;
        inv.status = Status.Paid;
        if (!usdt.transferFrom(msg.sender, address(this), inv.usdtAmount)) revert TransferFailed();
        emit InvoicePaid(id, msg.sender, inv.usdtAmount);
    }

    /// @notice Agent withdraws escrowed USD₮ to execute the Textile FX conversion.
    /// @dev Only the agent, only for a Paid invoice. The conversion itself happens
    ///      on Textile's reactor; settlement is proven by `settleAndRelease`.
    function withdrawForConversion(uint256 id) external onlyAgent nonReentrant {
        Invoice storage inv = invoices[id];
        if (inv.status != Status.Paid) revert BadStatus();
        // Keep status Paid; the agent must settle or the payer refunds after refundAfter.
        // Mark withdrawal by zeroing paidAt is avoided; instead track via event only.
        if (!usdt.transfer(agent, inv.usdtAmount)) revert TransferFailed();
        emit ConversionWithdrawn(id, inv.usdtAmount);
    }

    event ConversionWithdrawn(uint256 indexed id, uint256 usdtAmount);

    /// @notice Agent deposits settled IDRX and releases it to the payee.
    /// @param idrxAmount IDRX base units to release; must be >= the invoice floor.
    /// @param textileTxHash Hash of the Textile FX settlement transaction (receipt anchor).
    function settleAndRelease(uint256 id, uint256 idrxAmount, bytes32 textileTxHash)
        external
        onlyAgent
        nonReentrant
    {
        Invoice storage inv = invoices[id];
        if (inv.status != Status.Paid) revert BadStatus();
        if (idrxAmount < inv.idrxMin) revert BelowFloor(idrxAmount, inv.idrxMin);
        inv.idrxPaid = idrxAmount;
        inv.textileTxHash = textileTxHash;
        inv.status = Status.Settled;
        if (!idrx.transferFrom(agent, inv.payee, idrxAmount)) revert TransferFailed();
        emit InvoiceSettled(id, inv.payee, inv.usdtAmount, idrxAmount, textileTxHash);
    }

    /// @notice Payer refunds escrowed USD₮ if the invoice was never settled in time.
    /// @dev If the agent already withdrew for conversion, the agent must re-deposit
    ///      USD₮ before refund can succeed; the transfer reverts otherwise.
    function refundInvoice(uint256 id) external nonReentrant {
        Invoice storage inv = invoices[id];
        if (inv.status != Status.Paid) revert BadStatus();
        if (msg.sender != inv.payer) revert NotPayer();
        if (block.timestamp < inv.refundAfter) revert RefundTooEarly(inv.refundAfter);
        inv.status = Status.Refunded;
        if (!usdt.transfer(inv.payer, inv.usdtAmount)) revert TransferFailed();
        emit InvoiceRefunded(id, inv.payer, inv.usdtAmount);
    }

    /// @notice Agent re-deposits USD₮ after a failed conversion so the payer can refund.
    function redepositForRefund(uint256 id) external onlyAgent nonReentrant {
        Invoice storage inv = invoices[id];
        if (inv.status != Status.Paid) revert BadStatus();
        if (!usdt.transferFrom(agent, address(this), inv.usdtAmount)) revert TransferFailed();
        emit ConversionRedeposited(id, inv.usdtAmount);
    }

    event ConversionRedeposited(uint256 indexed id, uint256 usdtAmount);

    /// @notice Payee cancels an unpaid invoice.
    function cancelInvoice(uint256 id) external {
        Invoice storage inv = invoices[id];
        if (inv.status != Status.Open) revert BadStatus();
        if (msg.sender != inv.payee) revert NotPayee();
        inv.status = Status.Cancelled;
        emit InvoiceCancelled(id);
    }

    function getInvoice(uint256 id) external view returns (Invoice memory) {
        return invoices[id];
    }
}
