// SPDX-License-Identifier: MIT
pragma solidity ^0.8.34;

import {Strings} from "@openzeppelin/contracts/utils/Strings.sol";
import {IERC7496} from "./interfaces/IERC7496.sol";
import {ITraitsRegistry} from "./interfaces/ITraitsRegistry.sol";
import {ImmutableCollection} from "./ImmutableCollection.sol";


/**
 * @title MutableCollection
 * @notice ImmutableCollection whose traits live in TraitsRegistry and whose tokenURI is
 *         rendered on-chain (data URI). Implements ERC-7496 by forwarding to the registry.
 *
 * @dev Every trait key written here must be defined in the registry catalogue first,
 *      or the mint reverts with UnknownTrait.
 */
contract MutableCollection is ImmutableCollection, IERC7496 {
    using Strings for uint256;
  

    ITraitsRegistry public immutable traitsRegistry;

    bytes32 private constant RARITY = "rarity";
    bytes32 private constant GENERATION = "generation";
    bytes32 private constant MAX_HEALTH = "max_health";
    uint256 public baseMaxHealth = 10;

    mapping(uint256 tokenId => string) private _tokenModel;   // tokenId → model fileName

    constructor(address owner_, address traitsRegistry_, string memory tokenName, string memory tokenSymbol,
                string memory name_, string memory desc_,
                uint256 maxMints_, uint256 price, string memory logoUrl)
        ImmutableCollection(owner_, tokenName, tokenSymbol, name_, desc_, maxMints_, price, logoUrl)
    {
       
        traitsRegistry = ITraitsRegistry(traitsRegistry_);
    }

    function setBaseMaxHealth(uint256 value) external onlyOwner { baseMaxHealth = value; }

    // ------------------------------------------------------------- mint hook

    /// @dev Replaces the IPFS tokenURI storage of the base: traits go to the registry instead.
    function _initToken(uint256 mintTokenId, ModelMetadata storage m) internal override {
        _tokenModel[mintTokenId] = m.fileName;

        bytes32[] memory keys = new bytes32[](3);
        bytes32[] memory values = new bytes32[](3);
        keys[0] = RARITY; values[0] = bytes32(bytes(m.rarity));
        keys[1] = GENERATION; values[1] = bytes32(uint256(1));
        keys[2] = MAX_HEALTH; values[2] = bytes32(baseMaxHealth);
        traitsRegistry.setTraits(address(this), mintTokenId, keys, values);
    }

    // --------------------------------------------------------------- tokenURI

    function tokenURI(uint256 id) public view override returns (string memory) {
    _requireOwned(id);
    ModelMetadata storage m = modelsMetadata[_tokenModel[id]];
    return traitsRegistry.tokenURI(address(this), id, ITraitsRegistry.TokenMetadata({
        name: string.concat(m.name, " #", id.toString()),
        description: m.description,
        image: string.concat("ipfs://", modelsFolderCID, "/", m.fileName, ".", m.fileExtension),
        metadataURI: string.concat("ipfs://", metadataFolderCID, "/", m.fileName, ".json")
    }));
}

    // ------------------------------------------------------------- ERC-7496

    function getTraitValue(uint256 id, bytes32 traitKey) external view returns (bytes32) {
        return traitsRegistry.getTraitValue(address(this), id, traitKey);
    }

    function getTraitValues(uint256 id, bytes32[] calldata traitKeys) external view returns (bytes32[] memory) {
        return traitsRegistry.getTraitValues(address(this), id, traitKeys);
    }

    function getTraitMetadataURI() external view returns (string memory) {
        return traitsRegistry.getTraitMetadataURI();
    }

    function setTrait(uint256 id, bytes32 traitKey, bytes32 value) external onlyOwner {
        traitsRegistry.setTrait(address(this), id, traitKey, value);
        emit TraitUpdated(traitKey, id, value);
    }

    function supportsInterface(bytes4 interfaceId) public view override returns (bool) {
        return interfaceId == type(IERC7496).interfaceId || super.supportsInterface(interfaceId);
    }
}
