// SPDX-License-Identifier: MIT
pragma solidity ^0.8.34;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {Strings} from "@openzeppelin/contracts/utils/Strings.sol";
import {Base64} from "@openzeppelin/contracts/utils/Base64.sol";
import {ITraitsRegistry} from "./interfaces/ITraitsRegistry.sol";
/**
 * @title TraitsRegistry
 * @notice Single on-chain registry of dynamic traits for ANY ERC-721 (legacy or new),
 *         keyed by (collection, tokenId). Everything — catalogue, values and JSON — lives
 *         and is rendered on-chain.
 *
 *  Value encoding (bytes32), decided by the trait's valueType:
 *    String                          left-aligned ASCII, e.g. bytes32("epic")   (max 32 chars)
 *    Number / Boost* (unsigned)      bytes32(uint256(n))
 *    Number / Boost* (signed)        bytes32(uint256(int256(n)))  (two's complement)
 *    Date / Epoch                    bytes32(uint256(unixSeconds))
 *  Numbers with `decimals > 0` are stored scaled: 12.5 with decimals = 1 → 125.
 *
 *  Not ERC-7496 itself (every call needs the collection). New collections implement
 *  IERC7496 by forwarding to this contract with address(this).
 */
contract TraitsRegistry is AccessControl, ITraitsRegistry {
    using Strings for uint256;

    // ------------------------------------------------------------------ types

    enum TraitValueType { String, Number, Date, Epoch, BoostNumber, BoostPercentage }

    struct TraitDefinition {
        string displayName;
        TraitValueType valueType;
        // numeric only
        bool signed;
        uint8 decimals;
        uint256 minValue;   // unsigned numerics; checked only when maxValue > 0
        uint256 maxValue;   // 0 = no range
        // string only (0 = no limit)
        uint8 minLength;
        uint8 maxLength;
    }

    // ---------------------------------------------------------------- storage
    // Namespaced layout (ERC-7201 style) so the contract can later sit behind a proxy.

    struct Layout {
        bytes32[] traitKeys;                                            // enumerable catalogue
        mapping(bytes32 traitKey => bool) defined;
        mapping(bytes32 traitKey => TraitDefinition) catalogue;
        mapping(bytes32 tokenKey => mapping(bytes32 traitKey => bytes32)) values;
        mapping(bytes32 tokenKey => mapping(bytes32 traitKey => bool)) isSet;  // 0 is a valid value
    }

    bytes32 private constant STORAGE_SLOT = keccak256("randomworlds.storage.traits-registry");

    function _layout() private pure returns (Layout storage l) {
        bytes32 slot = STORAGE_SLOT;
        assembly { l.slot := slot }
    }

    // ------------------------------------------------------------------ roles

    bytes32 public constant CATALOGUE_ADMIN = keccak256("CATALOGUE_ADMIN");
    bytes32 public constant TRAIT_WRITER    = keccak256("TRAIT_WRITER");   // game sessions, backfill admin

    // ----------------------------------------------------------------- events

    event TraitDefined(bytes32 indexed traitKey);
    event TraitUpdated(bytes32 indexed traitKey, address indexed collection, uint256 indexed tokenId, bytes32 traitValue);
    event TraitCleared(bytes32 indexed traitKey, address indexed collection, uint256 indexed tokenId);
    /// @dev Same name as ERC-7496's event, so indexers know the catalogue changed.
    event TraitMetadataURIUpdated();

    // ----------------------------------------------------------------- errors

    error NotAuthorized();
    error UnknownTrait(bytes32 traitKey);
    error EmptyDisplayName();
    error LengthMismatch();
    error ValueOutOfRange(bytes32 traitKey, uint256 value);
    error InvalidStringLength(bytes32 traitKey, uint256 length);

    constructor(address admin) {
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(CATALOGUE_ADMIN, admin);
    }

    // ============================================================== catalogue

    /// @notice Add a trait to the catalogue or update its definition.
    function defineTrait(bytes32 traitKey, TraitDefinition calldata def) external onlyRole(CATALOGUE_ADMIN) {
        if (bytes(def.displayName).length == 0) revert EmptyDisplayName();
        Layout storage l = _layout();
        if (!l.defined[traitKey]) {
            l.defined[traitKey] = true;
            l.traitKeys.push(traitKey);
        }
        l.catalogue[traitKey] = def;
        emit TraitDefined(traitKey);
        emit TraitMetadataURIUpdated();
    }

    function traitKeys() external view returns (bytes32[] memory) {
        return _layout().traitKeys;
    }

    function isDefined(bytes32 traitKey) external view returns (bool) {
        return _layout().defined[traitKey];
    }

    function traitDefinition(bytes32 traitKey) external view returns (TraitDefinition memory) {
        return _layout().catalogue[traitKey];
    }

    // ================================================================= values

    function tokenKey(address collection, uint256 tokenId) public pure returns (bytes32) {
        return keccak256(abi.encode(collection, tokenId));
    }

    function hasTrait(address collection, uint256 tokenId, bytes32 traitKey) public view returns (bool) {
        return _layout().isSet[tokenKey(collection, tokenId)][traitKey];
    }

    /// @notice Raw stored value (bytes32(0) when not set — use hasTrait to tell them apart).
    function getTraitValue(address collection, uint256 tokenId, bytes32 traitKey) public view returns (bytes32) {
        return _layout().values[tokenKey(collection, tokenId)][traitKey];
    }

    function getTraitValues(address collection, uint256 tokenId, bytes32[] calldata keys)
        external view returns (bytes32[] memory out)
    {
        bytes32 tk = tokenKey(collection, tokenId);
        Layout storage l = _layout();
        out = new bytes32[](keys.length);
        for (uint256 i; i < keys.length; ++i) out[i] = l.values[tk][keys[i]];
    }

    /// @notice A collection may write its own tokens; anyone else needs TRAIT_WRITER.
    function setTrait(address collection, uint256 tokenId, bytes32 traitKey, bytes32 value) external {
        _authorize(collection);
        _setTrait(collection, tokenId, traitKey, value);
    }

    function setTraits(address collection, uint256 tokenId, bytes32[] calldata keys, bytes32[] calldata values) external {
        if (keys.length != values.length) revert LengthMismatch();
        _authorize(collection);
        for (uint256 i; i < keys.length; ++i) _setTrait(collection, tokenId, keys[i], values[i]);
    }

    /// @notice Same trait/value for many tokens (e.g. backfilling rarity on a legacy collection).
    function setTraitBatch(address collection, uint256[] calldata tokenIds, bytes32 traitKey, bytes32 value) external {
        _authorize(collection);
        for (uint256 i; i < tokenIds.length; ++i) _setTrait(collection, tokenIds[i], traitKey, value);
    }

    function clearTrait(address collection, uint256 tokenId, bytes32 traitKey) external {
        _authorize(collection);
        bytes32 tk = tokenKey(collection, tokenId);
        Layout storage l = _layout();
        if (!l.isSet[tk][traitKey]) return;
        delete l.values[tk][traitKey];
        delete l.isSet[tk][traitKey];
        emit TraitCleared(traitKey, collection, tokenId);
    }

    // =================================================================== JSON

    /// @notice ERC-7496 trait metadata, on-chain, as a data URI.
    function getTraitMetadataURI() external view returns (string memory) {
        return string.concat("data:application/json;base64,", Base64.encode(bytes(traitsMetadataJSON())));
    }

    /**
     * @notice ERC-7496 trait metadata JSON (indexed by trait key):
     *   {"traits":{"health":{"displayName":"Health","dataType":{"type":"decimal",...}}, ...}}
     */
    function traitsMetadataJSON() public view returns (string memory) {
        Layout storage l = _layout();
        string[] memory entries = new string[](l.traitKeys.length);
        for (uint256 i; i < l.traitKeys.length; ++i) {
            bytes32 key = l.traitKeys[i];
            TraitDefinition storage def = l.catalogue[key];
            entries[i] = string.concat(
                _quote(_bytes32ToString(key)), ":{",
                '"displayName":', _quote(def.displayName), ",",
                '"dataType":', _dataTypeJSON(def),
                "}"
            );
        }
        return string.concat('{"traits":{', _join(entries), "}}");
    }

    /**
     * @notice Current values of a token, indexed by trait key; only the traits it has:
     *   {"health":12,"rarity":"epic","born":1767225600}
     */
    function tokenTraitsJSON(address collection, uint256 tokenId) external view returns (string memory) {
        Layout storage l = _layout();
        bytes32 tk = tokenKey(collection, tokenId);
        string[] memory entries = new string[](l.traitKeys.length);
        for (uint256 i; i < l.traitKeys.length; ++i) {
            bytes32 key = l.traitKeys[i];
            if (!l.isSet[tk][key]) continue;     // hole → skipped by _join
            entries[i] = string.concat(_quote(_bytes32ToString(key)), ":", _valueJSON(l.catalogue[key], l.values[tk][key]));
        }
        return string.concat("{", _join(entries), "}");
    }

    /**
     * @notice OpenSea-style attributes array, to embed in a tokenURI:
     *   [{"trait_type":"Health","value":12,"display_type":"number"}, {"trait_type":"Rarity","value":"epic"}]
     */
    function tokenAttributesJSON(address collection, uint256 tokenId) external view returns (string memory) {
        return _attributesJSON(collection, tokenId);
    }

    function tokenURI(address collection, uint256 tokenId, TokenMetadata calldata md)
        external view returns (string memory)
    {
        string memory json = string.concat(
            '{"name":', _quote(md.name),
            ',"description":', _quote(md.description),
            ',"image":', _quote(md.image),
            ',"metadata_uri":', _quote(md.metadataURI),
            ',"attributes":', _attributesJSON(collection, tokenId),   // internal, not this.tokenAttributesJSON
            "}"
        );
        return string.concat("data:application/json;base64,", Base64.encode(bytes(json)));
    }
    // ============================================================== internals

    function _attributesJSON(address collection, uint256 tokenId) internal view returns (string memory){
        Layout storage l = _layout();
        bytes32 tk = tokenKey(collection, tokenId);
        string[] memory entries = new string[](l.traitKeys.length);
        for (uint256 i; i < l.traitKeys.length; ++i) {
            bytes32 key = l.traitKeys[i];
            if (!l.isSet[tk][key]) continue;
            TraitDefinition storage def = l.catalogue[key];
            string memory displayType = _openSeaDisplayType(def.valueType);
            entries[i] = string.concat(
                '{"trait_type":', _quote(def.displayName),
                ',"value":', _valueJSON(def, l.values[tk][key]),
                bytes(displayType).length > 0 ? string.concat(',"display_type":', _quote(displayType)) : "",
                "}"
            );
        }
        return string.concat("[", _join(entries), "]");
    }
    function _authorize(address collection) private view {
        if (msg.sender != collection && !hasRole(TRAIT_WRITER, msg.sender)) revert NotAuthorized();
    }

    function _setTrait(address collection, uint256 tokenId, bytes32 traitKey, bytes32 value) private {
        Layout storage l = _layout();
        if (!l.defined[traitKey]) revert UnknownTrait(traitKey);
        _validate(traitKey, l.catalogue[traitKey], value);

        bytes32 tk = tokenKey(collection, tokenId);
        if (l.isSet[tk][traitKey] && l.values[tk][traitKey] == value) return;   // unchanged → no-op
        l.values[tk][traitKey] = value;
        l.isSet[tk][traitKey] = true;
        emit TraitUpdated(traitKey, collection, tokenId, value);
    }

    function _validate(bytes32 traitKey, TraitDefinition storage def, bytes32 value) private view {
        if (def.valueType == TraitValueType.String) {
            uint256 len = _bytes32Length(value);
            if ((def.minLength > 0 && len < def.minLength) || (def.maxLength > 0 && len > def.maxLength)) {
                revert InvalidStringLength(traitKey, len);
            }
        } else if (_isNumeric(def.valueType) && !def.signed && def.maxValue > 0) {
            uint256 v = uint256(value);
            if (v < def.minValue || v > def.maxValue) revert ValueOutOfRange(traitKey, v);
        }
    }

    function _isNumeric(TraitValueType t) private pure returns (bool) {
        return t == TraitValueType.Number || t == TraitValueType.BoostNumber || t == TraitValueType.BoostPercentage;
    }

    /// @dev ERC-7496 dataType object for a definition.
    function _dataTypeJSON(TraitDefinition storage def) private view returns (string memory) {
        if (def.valueType == TraitValueType.String) {
            return string.concat(
                '{"type":"string"',
                def.minLength > 0 ? string.concat(',"minLength":', uint256(def.minLength).toString()) : "",
                def.maxLength > 0 ? string.concat(',"maxLength":', uint256(def.maxLength).toString()) : "",
                "}"
            );
        }
        if (def.valueType == TraitValueType.Date || def.valueType == TraitValueType.Epoch) {
            return '{"type":"epochSeconds"}';
        }
        return string.concat(
            '{"type":"decimal","signed":', def.signed ? "true" : "false",
            ',"decimals":', uint256(def.decimals).toString(),
            !def.signed && def.maxValue > 0
                ? string.concat(',"minValue":', _formatUnsigned(def.minValue, def.decimals),
                                ',"maxValue":', _formatUnsigned(def.maxValue, def.decimals))
                : "",
            "}"
        );
    }

    /// @dev A stored value rendered as a JSON value: quoted for strings, bare for numbers.
    function _valueJSON(TraitDefinition storage def, bytes32 value) private view returns (string memory) {
        if (def.valueType == TraitValueType.String) return _quote(_bytes32ToString(value));
        if (def.valueType == TraitValueType.Date || def.valueType == TraitValueType.Epoch) {
            return uint256(value).toString();
        }
        if (def.signed) {
            int256 v = int256(uint256(value));
            if (v < 0) return string.concat("-", _formatUnsigned(uint256(-v), def.decimals));
            return _formatUnsigned(uint256(v), def.decimals);
        }
        return _formatUnsigned(uint256(value), def.decimals);
    }

    /// @dev 125 with 1 decimal → "12.5"; 5 with 2 decimals → "0.05".
    function _formatUnsigned(uint256 v, uint8 decimals) private pure returns (string memory) {
        if (decimals == 0) return v.toString();
        uint256 unit = 10 ** decimals;
        string memory frac = (v % unit).toString();
        while (bytes(frac).length < decimals) frac = string.concat("0", frac);
        return string.concat((v / unit).toString(), ".", frac);
    }

    function _openSeaDisplayType(TraitValueType t) private pure returns (string memory) {
        if (t == TraitValueType.Number) return "number";
        if (t == TraitValueType.BoostNumber) return "boost_number";
        if (t == TraitValueType.BoostPercentage) return "boost_percentage";
        if (t == TraitValueType.Date || t == TraitValueType.Epoch) return "date";
        return "";
    }

    function _bytes32Length(bytes32 b) private pure returns (uint256 len) {
        while (len < 32 && b[len] != 0) ++len;
    }

    function _bytes32ToString(bytes32 b) private pure returns (string memory) {
        uint256 len = _bytes32Length(b);
        bytes memory out = new bytes(len);
        for (uint256 i; i < len; ++i) out[i] = b[i];
        return string(out);
    }

    /// @dev Wraps in quotes, escaping `"` and `\` so the JSON stays valid.
    function _quote(string memory s) private pure returns (string memory) {
        bytes memory b = bytes(s);
        uint256 extra;
        for (uint256 i; i < b.length; ++i) if (b[i] == '"' || b[i] == "\\") ++extra;
        bytes memory out = new bytes(b.length + extra + 2);
        uint256 j;
        out[j++] = '"';
        for (uint256 i; i < b.length; ++i) {
            if (b[i] == '"' || b[i] == "\\") out[j++] = "\\";
            out[j++] = b[i];
        }
        out[j] = '"';
        return string(out);
    }

    /// @dev Comma-join, skipping empty entries (tokens that lack a trait).
    function _join(string[] memory parts) private pure returns (string memory out) {
        for (uint256 i; i < parts.length; ++i) {
            if (bytes(parts[i]).length == 0) continue;
            out = bytes(out).length == 0 ? parts[i] : string.concat(out, ",", parts[i]);
        }
    }
}