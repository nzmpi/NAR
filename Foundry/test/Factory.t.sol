// SPDX-License-Identifier: MIT
pragma solidity ^0.8.36;

import {Factory} from "../src/Factory.sol";
import {ProxyBase} from "../src/ProxyBase.sol";
import {Vault} from "../src/Vault.sol";
import {IFactory} from "../src/interfaces/IFactory.sol";
import {MockERC20} from "./utils/MockERC20.sol";
import {Test, console2} from "forge-std/Test.sol";

contract FactoryTest is Test {
    IFactory factory;
    bytes32 salt = keccak256("salt");
    bytes32 initHash = keccak256(bytes.concat(type(Vault).creationCode, abi.encode(salt)));
    address expectedAddress;
    address proxyAdmin = vm.addr(42);
    address user1 = vm.addr(1);
    address user2 = vm.addr(2);
    MockERC20 token;
    address[] tokens = new address[](1);
    uint256[] amounts = new uint256[](1);

    function setUp() public {
        Factory impl = new Factory();
        bytes memory initData = abi.encodeCall(Factory.initialize, (user1));
        ProxyBase proxy = new ProxyBase(address(impl), proxyAdmin, initData);
        factory = IFactory(address(proxy));
        expectedAddress = vm.computeCreate2Address(salt, initHash, address(factory));
        token = new MockERC20();
        token.mint(address(this), 100 ether);
        tokens[0] = address(token);
        amounts[0] = 2 ether;
    }

    function test_setUp() public view {
        // Every vault address depends on these bytes. If this fails, undo the change; don't update the hash.
        assertEq(
            keccak256(type(Vault).creationCode),
            0xff9315affcd031a2c113f68aa58b23eb1ef901103ca6b07d4df31b3452385b3e,
            "Vault bytecode changed"
        );
        assertEq(factory.getOwner(), user1, "Wrong factory owner");
        bytes32 slot = keccak256(abi.encode(uint256(keccak256("nar.storage.factory")) - 1)) & ~bytes32(uint256(0xff));
        bytes32 value = vm.load(address(factory), slot);
        assertEq(value, bytes32(abi.encode(user1)), "Wrong factory storage value");
        assertEq(vm.load(address(factory), bytes32(0)), bytes32(0), "Wrong factory storage value at 0");
        assertEq(factory.getPendingOwner(), address(0), "Wrong pending factory owner");
        assertEq(factory.getVersion(), "1.1.0", "Wrong factory version");
    }

    function test_deploy() public {
        vm.expectRevert(IFactory.NotOwner.selector);
        factory.deploy(salt);

        vm.startPrank(user1);
        vm.expectRevert(IFactory.ZeroSalt.selector);
        factory.deploy(bytes32(0));

        assertEq(factory.getVault(salt), address(0), "Wrong initial vault address from salt");
        assertEq(factory.getSalt(expectedAddress), bytes32(0), "Wrong initial salt from vault");
        vm.expectEmit(true, true, true, true);
        emit IFactory.VaultCreated(expectedAddress, salt);
        address vault = factory.deploy(salt);
        assertEq(vault, expectedAddress, "Wrong vault address");
        assertEq(factory.getVault(salt), vault, "Wrong vault address from salt");
        assertEq(factory.getSalt(vault), salt, "Wrong salt from vault");

        vm.expectRevert(IFactory.VaultExists.selector);
        factory.deploy(salt);
        vm.stopPrank();
    }

    function test_deployAndTransfer() public {
        token.transfer(expectedAddress, 5 ether);
        uint256 vaultBalanceBefore = token.balanceOf(expectedAddress);
        uint256 user2BalanceBefore = token.balanceOf(user2);

        vm.expectRevert(IFactory.NotOwner.selector);
        factory.deployAndTransfer(salt, user2, tokens, amounts);

        vm.startPrank(user1);
        // Its own vault is refused too, and the failed call leaves no vault behind.
        vm.expectRevert(abi.encodeWithSelector(IFactory.InvalidRecipient.selector, expectedAddress));
        factory.deployAndTransfer(salt, expectedAddress, tokens, amounts);
        assertEq(factory.getVault(salt), address(0), "Vault left after a revert");

        vm.expectEmit(true, true, true, true, address(factory));
        emit IFactory.TokensTransferred(expectedAddress, user2, tokens, amounts);
        address vault = factory.deployAndTransfer(salt, user2, tokens, amounts);
        assertEq(vault, expectedAddress, "Wrong vault address");
        assertEq(token.balanceOf(vault), vaultBalanceBefore - amounts[0], "Wrong vault balance after");
        assertEq(token.balanceOf(user2), user2BalanceBefore + amounts[0], "Wrong user2 balance after");
        vm.stopPrank();
    }

    function test_transfer() public {
        token.transfer(expectedAddress, 5 ether);
        uint256 vaultBalanceBefore = token.balanceOf(expectedAddress);
        uint256 user2BalanceBefore = token.balanceOf(user2);

        vm.expectRevert(IFactory.NotOwner.selector);
        factory.transfer(expectedAddress, user2, tokens, amounts);

        vm.startPrank(user1);
        vm.expectRevert(IFactory.VaultDoesNotExist.selector);
        factory.transfer(expectedAddress, user2, tokens, amounts);

        address vault = factory.deploy(salt);
        vm.expectEmit(true, true, true, true, address(factory));
        emit IFactory.TokensTransferred(vault, user2, tokens, amounts);
        factory.transfer(vault, user2, tokens, amounts);

        assertEq(token.balanceOf(vault), vaultBalanceBefore - amounts[0], "Wrong vault balance after");
        assertEq(token.balanceOf(user2), user2BalanceBefore + amounts[0], "Wrong user2 balance after");
        vm.stopPrank();
    }

    function test_transferNative() public {
        vm.deal(expectedAddress, 10 ether);

        vm.expectRevert(IFactory.NotOwner.selector);
        factory.transferNative(expectedAddress, user2);

        vm.startPrank(user1);
        vm.expectRevert(IFactory.VaultDoesNotExist.selector);
        factory.transferNative(expectedAddress, user2);

        address vault = factory.deploy(salt);
        vm.expectEmit(true, true, true, true, address(factory));
        emit IFactory.NativeTransferred(vault, user2, 10 ether);
        factory.transferNative(vault, user2);

        assertEq(vault.balance, 0, "Wrong vault balance after");
        assertEq(user2.balance, 10 ether, "Wrong user2 balance after");
        vm.stopPrank();
    }

    function test_badRecipients() public {
        vm.startPrank(user1);
        address vault = factory.deploy(salt);
        address otherVault = factory.deploy(keccak256("other salt"));

        address[4] memory bad = [address(0), address(factory), vault, otherVault];
        for (uint256 i; i < bad.length; ++i) {
            bytes memory err = bad[i] == address(0)
                ? abi.encodeWithSelector(IFactory.ZeroAddress.selector)
                : abi.encodeWithSelector(IFactory.InvalidRecipient.selector, bad[i]);
            vm.expectRevert(err);
            factory.transfer(vault, bad[i], tokens, amounts);
            vm.expectRevert(err);
            factory.transferNative(vault, bad[i]);
            vm.expectRevert(err);
            factory.deployAndTransfer(keccak256("new salt"), bad[i], tokens, amounts);
        }
        vm.stopPrank();
    }

    function test_upgrade() public {
        ProxyBase proxy = ProxyBase(payable(address(factory)));
        vm.prank(user1);
        address vault = factory.deploy(salt);
        token.transfer(vault, 5 ether);
        address newImpl = address(new Factory());

        address[2] memory notAdmin = [user1, user2];
        for (uint256 i; i < notAdmin.length; ++i) {
            vm.startPrank(notAdmin[i]);
            vm.expectRevert(ProxyBase.NotProxyAdmin.selector);
            proxy.changeImplementation(newImpl, "");
            vm.expectRevert(ProxyBase.NotProxyAdmin.selector);
            proxy.changeProxyAdmin(notAdmin[i]);
            vm.stopPrank();
        }

        vm.prank(proxyAdmin);
        proxy.changeImplementation(newImpl, "");
        assertEq(proxy.getImplementation(), newImpl, "Wrong implementation");
        assertEq(proxy.getProxyAdmin(), proxyAdmin, "Wrong proxy admin");
        assertEq(factory.getOwner(), user1, "Wrong owner after upgrade");
        assertEq(factory.getVault(salt), vault, "Wrong vault after upgrade");
        assertEq(factory.getSalt(vault), salt, "Wrong salt after upgrade");
        vm.prank(user1);
        factory.transfer(vault, user2, tokens, amounts);
        assertEq(token.balanceOf(user2), amounts[0], "Sweep failed after upgrade");

        vm.prank(proxyAdmin);
        proxy.changeProxyAdmin(user2);
        assertEq(proxy.getProxyAdmin(), user2, "Wrong new proxy admin");
    }

    function test_refusesNative() public {
        vm.deal(address(this), 1 ether);
        (bool ok,) = address(factory).call{value: 1 ether}("");
        assertFalse(ok, "Factory accepted native tokens");
    }

    function test_transferAndAcceptOwnership() public {
        vm.expectRevert(IFactory.NotOwner.selector);
        factory.transferOwnership(user2);

        vm.startPrank(user1);
        vm.expectEmit(true, true, true, true);
        emit IFactory.OwnershipTransferStarted(user1, user2);
        factory.transferOwnership(user2);

        assertEq(factory.getOwner(), user1, "Wrong factory owner after transfer");
        assertEq(factory.getPendingOwner(), user2, "Wrong pending factory owner after transfer");
        vm.stopPrank();

        vm.expectRevert(abi.encodeWithSelector(IFactory.NotPendingOwner.selector, user2));
        factory.acceptOwnership();

        vm.startPrank(user2);
        vm.expectEmit(true, true, true, true);
        emit IFactory.OwnershipTransferred(user1, user2);
        factory.acceptOwnership();
        assertEq(factory.getOwner(), user2, "Wrong factory owner after accept");
        assertEq(factory.getPendingOwner(), address(0), "Wrong pending factory owner after accept");
        vm.stopPrank();
    }
}
