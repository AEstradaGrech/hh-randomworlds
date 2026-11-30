// SPDX-License-Identifier: MIT
pragma solidity ^0.8.34;
import "./MutableCollection.sol";

contract MutableFactory  {
    constructor(address traitsRegistry){ owner = msg.sender; _traitsRegistry = traitsRegistry; }
    
    address public owner;
    address[] private _catalogue;
    address private _traitsRegistry;

    function getCatalogue() external view returns(address[] memory){
        return _catalogue;
    }
    function deployCollection(string memory tokenName, string memory tokenSymbol, string memory logoEndpoint, string memory collectionName, string memory collectionDesc, uint256 maxMints, uint256 defaultPrice) 
        external {
        require(msg.sender == owner);
        require(_traitsRegistry != address(0));
        address collection = address(new MutableCollection(msg.sender, _traitsRegistry, tokenName, tokenSymbol, collectionName, collectionDesc, maxMints, defaultPrice, logoEndpoint));
        _catalogue.push(collection);
    }
}