// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @notice Holds a user's funds and lets an AI agent spend only within set rules.
contract AgentWallet {
    address public immutable owner;
    address public agent;
    uint256 public perTxLimit;
    uint256 public dailyLimit;
    uint256 public expiry;
    mapping(address => bool) public allowed;
    mapping(uint256 => uint256) public spentOn; // day => wei

    event Paid(address indexed to, uint256 amount, string memo);
    event RecipientSet(address indexed to, bool ok);
    event Revoked();

    error NotOwner();
    error NotAgent();
    error Expired();
    error RecipientNotAllowed();
    error OverTxLimit();
    error OverDailyLimit();
    error TransferFailed();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    constructor(address _agent, uint256 _perTx, uint256 _daily, uint256 _expiry) payable {
        owner = msg.sender;
        agent = _agent;
        perTxLimit = _perTx;
        dailyLimit = _daily;
        expiry = _expiry;
    }

    receive() external payable {}

    function pay(address payable to, uint256 amount, string calldata memo) external {
        if (msg.sender != agent) revert NotAgent();
        if (block.timestamp >= expiry) revert Expired();
        if (!allowed[to]) revert RecipientNotAllowed();
        if (amount > perTxLimit) revert OverTxLimit();
        uint256 day = block.timestamp / 1 days; // resets at 00:00 UTC
        if (spentOn[day] + amount > dailyLimit) revert OverDailyLimit();
        spentOn[day] += amount;
        emit Paid(to, amount, memo);
        (bool ok, ) = to.call{value: amount}("");
        if (!ok) revert TransferFailed();
    }

    function setRecipient(address to, bool ok) external onlyOwner {
        allowed[to] = ok;
        emit RecipientSet(to, ok);
    }

    function revoke() external onlyOwner {
        agent = address(0);
        emit Revoked();
    }

    function withdraw() external onlyOwner {
        (bool ok, ) = owner.call{value: address(this).balance}("");
        if (!ok) revert TransferFailed();
    }
}
