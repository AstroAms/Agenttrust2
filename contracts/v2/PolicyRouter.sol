// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

struct Task {
    bytes32 id; address agent; address token; address recipient; // token 0 = ETH
    uint256 maxPerTx; uint256 budget; uint256 expiry; uint256 epoch;
}
enum Reason { Ok, BadTask, Expired, Recipient, OverTx, OverBudget, OverDaily }

/// Policy layer. State is keyed by the calling vault, so vaults cannot affect each other.
contract PolicyRouter {
    mapping(address => mapping(bytes32 => uint256)) public spent;
    mapping(address => mapping(address => mapping(uint256 => uint256))) public daySpent;

    function consume(Task calldata t, bytes32 h, address to, uint256 amount, uint256 cap)
        external returns (Reason)
    {
        if (block.timestamp >= t.expiry) return Reason.Expired;
        if (to != t.recipient) return Reason.Recipient;
        if (amount > t.maxPerTx) return Reason.OverTx;
        uint256 s = spent[msg.sender][h];
        if (s > t.budget || amount > t.budget - s) return Reason.OverBudget;
        uint256 day = block.timestamp / 1 days;
        uint256 d = daySpent[msg.sender][t.token][day];
        if (d > cap || amount > cap - d) return Reason.OverDaily;
        spent[msg.sender][h] = s + amount;
        daySpent[msg.sender][t.token][day] = d + amount;
        return Reason.Ok;
    }
}
