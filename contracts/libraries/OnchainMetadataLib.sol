// SPDX-License-Identifier: MIT
import {Strings} from "@openzeppelin/contracts/utils/Strings.sol";

library OnchainMetadataLib {
    
    /**
     * @notice Set the OnchainTraitsStorage.layout()._traitLabelStorage for a traitKey. Packs SSTORE2 value along with allowedEditors, required?, and
     *         valuesRequireValidation? into a single storage slot for more efficient validation when setting trait values.
     */
    
    function existsTrait(bytes32 traitKey, bytes32[] calldata traitKeys) public pure returns (bool){
        for(uint i = 0; i < traitKeys.length; i++){
            if(traitKey == traitKeys[i]){
                return true;
            }
        }
        return false;
    }
    
    function getStringTraitDataType(uint256 minLen, uint maxLen) public pure returns(string memory){
        string[] memory properties = new string[](3);
        properties[0] = property("type", "string");
        if(minLen > 0){
            properties[1] = rawProperty("minLength", Strings.toString(minLen));
        }
        if(maxLen > 0){
            properties[2] = rawProperty("maxLength", Strings.toString(maxLen));
        }
        return objectOf(properties);
    }
 
    function getNumericTraitDataType(bool isUnsigned, uint256 decimals, uint256 minVal, uint256 maxVal) public pure returns(string memory){
        string[] memory properties = new string[](5);
        properties[0] = property("type", "decimal");
        properties[1] = rawProperty("signed", boolToString(isUnsigned));
        if(decimals > 0){
            properties[2] = rawProperty("decimals", Strings.toString(decimals));
        }
        else {
            properties[2] = rawProperty("decimals", "0");
        }
        if(minVal > 0){
            properties[3] = rawProperty("minValue", Strings.toString(minVal));
        }
         if(maxVal > 0){
            properties[4] = rawProperty("maxValue", Strings.toString(maxVal));
        }
        return objectOf(properties);
    }
    //https://ethereum.stackexchange.com/questions/2519/how-to-convert-a-bytes32-to-string
    function bytes32ToString(bytes32 _bytes32) public pure returns (string memory) {
        uint8 i = 0;
        while(i < 32 && _bytes32[i] != 0) {
            i++;
        }
        bytes memory bytesArray = new bytes(i);
        for (i = 0; i < 32 && _bytes32[i] != 0; i++) {
            bytesArray[i] = _bytes32[i];
        }
        return string(bytesArray);
    }
    
    function boolToString(bool value) public pure returns(string memory){
        if(value){
            return "true";
        }
        return "false";
    }
    //https://github.com/ProjectOpenSea/shipyard-core/blob/5bc2d6710909903a937ba261c7d553252623e67b/src/onchain/json.sol
     /**
     * @notice enclose name and value with quotes, and place a colon "between":"them".
     *         Note: escapes quotes in name and value
     * @param name name of property
     * @param value value of property
     * @return string of "name":"value"
     */
    function property(string memory name, string memory value) public pure returns (string memory) {
        return string.concat('"', name, '":"', value, '"');
    }
    function objectProperty(string memory name, string memory value) public pure returns (string memory) {
        return string.concat('"', name, '":', value);
    }
    /**
     * @notice enclose name with quotes, but not rawValue, and place a colon "between":them
     *         Note: escapes quotes in name, but not value (which may itself be a JSON object, array, etc)
     * @param name name of property
     * @param rawValue raw value of property, which will not be enclosed in quotes
     * @return string of "name":value
     */
    function rawProperty(string memory name, string memory rawValue) public pure returns (string memory) {
        return string.concat('"', name, '":', rawValue);
    }
    /**
     * @notice enclose a string in {braces}
     *         Note: does not escape quotes in value
     * @param  value string to enclose in braces
     * @return string of {value}
     */
    function object(string memory value) public pure returns (string memory) {
        return string.concat("{", value, "}");
    }

    /**
     * @notice enclose a string in [brackets]
     *         Note: does not escape quotes in value
     * @param value string to enclose in brackets
     * @return string of [value]
     */
    function array(string memory value) public pure returns (string memory) {
        return string.concat("[", value, "]");
    }

    /**
     * @notice comma-join an array of properties and {"enclose":"them","in":"braces"}
     *         Note: does not escape quotes in properties, as it assumes they are already escaped
     * @param properties array of '"name":"value"' properties to join
     * @return string of {"name":"value","name":"value",...}
     */
    function objectOf(string[] memory properties) public pure returns (string memory) {
        return object(_commaJoin(properties));
    }

    /**
     * @notice comma-join an array of values and enclose them [in,brackets]
     *         Note: does not escape quotes in values, as it assumes they are already escaped
     * @param values array of values to join
     * @return string of [value,value,...]
     */
    function arrayOf(string[] memory values) public pure returns (string memory) {
        return array(_commaJoin(values));
    }

    /**
     * @notice comma-join two arrays of values and [enclose,them,in,brackets]
     *         Note: does not escape quotes in values, as it assumes they are already escaped
     * @param values1 first array of values to join
     * @param values2 second array of values to join
     * @return string of [values1_0,values1_1,values2_0,values2_1...]
     */
    function arrayOf(string[] memory values1, string[] memory values2) public pure returns (string memory) {
        if (values1.length == 0) {
            return arrayOf(values2);
        } else if (values2.length == 0) {
            return arrayOf(values1);
        }
        return array(string.concat(_commaJoin(values1), ",", _commaJoin(values2)));
    }

    /**
     * @notice enclose a string in double "quotes", escaping any existing quotes
     * @param str string to enclose in quotes
     * @return string of "value"
     */
    function _quote(string memory str) internal pure returns (string memory) {
        return string.concat('"', str, '"');
    }

    /**
     * @notice enclose each string in an array in double "quotes", escaping any existing quotes
     * @param strs array of strings, each to escape and enclose in quotes
     */
    function _quote(string[] memory strs) internal pure returns (string[] memory) {
        string[] memory result = new string[](strs.length);
        for (uint256 i = 0; i < strs.length;) {
            result[i] = _quote(strs[i]);
            unchecked {
                ++i;
            }
        }
        return result;
    }
    /**
     * @notice comma-join an array of strings
     * @param values array of strings to join
     * @return string of value,value,...
     */
    function _commaJoin(string[] memory values) internal pure returns (string memory) {
        return _join(values, ",");
    }

    /**
     * @notice join two strings with a comma
     * @param value1 first string
     * @param value2 second string
     * @return string of value1,value2
     */
    function _commaJoin(string memory value1, string memory value2) internal pure returns (string memory) {
        // concat val1 + , + val2 OR val1 + ,
        if(bytes(value1).length > 0){
            return string.concat(value1, ",", value2);
        }
        return "";
    }

    /**
     * @notice join an array of strings with a specified separator
     * @param values array of strings to join
     * @param separator separator to join with
     * @return result of value<separator>value<separator>...
     */
    function _join(string[] memory values, string memory separator) internal pure returns (string memory result) {
        for (uint256 i; i < values.length; ++i) {
            if (bytes(values[i]).length == 0) continue;
            result = bytes(result).length == 0 ? values[i] : string.concat(result, separator, values[i]);
        }
    }
}