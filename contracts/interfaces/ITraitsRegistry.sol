// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice What a collection needs from TraitsRegistry.
interface ITraitsRegistry {
    struct TokenMetadata { string name; string description; string image; string metadataURI; }
    
    function setTrait(address collection, uint256 tokenId, bytes32 traitKey, bytes32 value) external;
    function setTraits(address collection, uint256 tokenId, bytes32[] calldata keys, bytes32[] calldata values) external;
    function getTraitValue(address collection, uint256 tokenId, bytes32 traitKey) external view returns (bytes32);
    function getTraitValues(address collection, uint256 tokenId, bytes32[] calldata keys) external view returns (bytes32[] memory);
    function getTraitMetadataURI() external view returns (string memory);
    function tokenAttributesJSON(address collection, uint256 tokenId) external view returns (string memory);
    function tokenURI(address collection, uint256 tokenId, TokenMetadata calldata md) external view returns (string memory);
}