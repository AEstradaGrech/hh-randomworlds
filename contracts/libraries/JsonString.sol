// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice JSON string helpers. All functions are `internal`: the compiler copies them into
///         each contract that uses them, so there is nothing to deploy or link.
library JsonString {
    bytes16 private constant HEX = "0123456789abcdef";

    /// @dev `"` and `\` are backslash-escaped; \n \r \t get their short forms;
    ///      any other control char (< 0x20) becomes \u00XX. Everything else is copied as-is.
    function escape(string memory s) internal pure returns (string memory) {
        bytes memory b = bytes(s);
        uint256 extra;
        for (uint256 i; i < b.length; ++i) {
            bytes1 c = b[i];
            if (c == '"' || c == "\\" || c == "\n" || c == "\r" || c == "\t") extra += 1;
            else if (uint8(c) < 0x20) extra += 5;
        }
        if (extra == 0) return s;

        bytes memory out = new bytes(b.length + extra);
        uint256 j;
        for (uint256 i; i < b.length; ++i) {
            bytes1 c = b[i];
            if (c == '"' || c == "\\") { out[j++] = "\\"; out[j++] = c; }
            else if (c == "\n") { out[j++] = "\\"; out[j++] = "n"; }
            else if (c == "\r") { out[j++] = "\\"; out[j++] = "r"; }
            else if (c == "\t") { out[j++] = "\\"; out[j++] = "t"; }
            else if (uint8(c) < 0x20) {
                out[j++] = "\\"; out[j++] = "u"; out[j++] = "0"; out[j++] = "0";
                out[j++] = HEX[uint8(c) >> 4]; out[j++] = HEX[uint8(c) & 0x0f];
            } else out[j++] = c;
        }
        return string(out);
    }

    /// @dev "escaped"
    function quote(string memory s) internal pure returns (string memory) {
        return string.concat('"', escape(s), '"');
    }
}
