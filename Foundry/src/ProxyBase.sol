//SPDX-License-Identifier: MIT
pragma solidity 0.8.36;

import {ERC1967Proxy, ERC1967Utils} from "@openzeppelin/contracts/proxy/ERC1967/ERC1967Proxy.sol";

/**
 * @title ProxyBase
 * @author https://github.com/nzmpi
 * @notice A simple proxy contract
 * @dev Make sure the implementation doesn't have one of the 4 function selectors.
 * @dev No receive function on purpose: plain native transfers reach the implementation, and the Factory refuses them.
 */
contract ProxyBase is ERC1967Proxy {
    error NotProxyAdmin();

    modifier onlyProxyAdmin() {
        require(ERC1967Utils.getAdmin() == msg.sender, NotProxyAdmin());
        _;
    }

    /**
     * Constructor
     * @notice Initializes the contract
     * @param _impl - The implementation address
     * @param _admin - The proxy admin address
     * @param _initData - The initialization data
     */
    constructor(address _impl, address _admin, bytes memory _initData) payable ERC1967Proxy(_impl, _initData) {
        ERC1967Utils.changeAdmin(_admin);
    }

    /**
     * Change the proxy admin
     * @notice Only callable by the proxy admin
     * @dev Selector - 0x9f712f2f
     * @param newAdmin - The new proxy admin.
     */
    function changeProxyAdmin(address newAdmin) external onlyProxyAdmin {
        ERC1967Utils.changeAdmin(newAdmin);
    }

    /**
     * Change the proxy implementation
     * @notice Only callable by the proxy admin
     * @dev Selector - 0x31124171
     * @param newImpl - The new implementation.
     * @param data - The initialization data.
     */
    function changeImplementation(address newImpl, bytes calldata data) external onlyProxyAdmin {
        ERC1967Utils.upgradeToAndCall(newImpl, data);
    }

    /**
     * Returns the proxy admin address
     * @notice Can be called by anyone
     * @dev Selector - 0x8b3240a0
     * @return The proxy admin address
     */
    function getProxyAdmin() external view returns (address) {
        return ERC1967Utils.getAdmin();
    }

    /**
     * Returns the proxy implementation address
     * @notice Can be called by anyone
     * @dev Selector - 0xaaf10f42
     * @return The proxy implementation address
     */
    function getImplementation() external view returns (address) {
        return ERC1967Utils.getImplementation();
    }
}
