# Operator runbook

Daily work in the Admin dashboard. Server setup, deploys, migrations and backups are in [`RUNBOOK.md`](RUNBOOK.md).

## Three rules

1. **Never reject a withdrawal after sending its payment.** Rejecting gives the money back to the user's balance, so they are paid twice.
2. **A settlement cannot be undone.** Activating a deposit and locking a withdrawal also record one. Check the total every time.
3. **Check every Safe transaction before signing:** network, destination address, token and amount.

If something looks wrong, stop. Record nothing else, and tell the owner.

## The fund total

Settlement, deposit activation and withdrawal locking all ask for the total value of managed funds in USD. 1 USDC, USDT or DAI counts as 1 USD.

| Include | Leave out |
|---|---|
| All funds in use, at today's value | Deposits still in user vaults |
| Free money in the treasury | Swept deposits that are not active yet |
| The manager's money and collected early fees | Locked withdrawals that are not paid yet |
| | Money to return to users: rejected deposits, recovered tokens |
| | Swept money that is not matched to a deposit |

- Admin shows a "Leave out if still in the treasury" note with swept deposits that are waiting and locked payouts only. It does **not** show unrecorded sweeps, money to return, or unmatched swept money. Keep a list of those and leave them out too.
- A paid withdrawal has already left the treasury, so don't subtract it again.
- Over 10% change from the last total, Admin asks you to confirm. Work out the total again from the start before you tick the box.

## Every day

1. Open **Overview** and look at "Needs attention".
2. **Deposits → Check vaults.** Chains are not scanned on a timer. An error next to a chain means it was not checked; try again later.
3. **Run settlement.**
   1. Work out the fund total and enter it.
   2. Press **Review**. Check the profit or loss, each pool, ended locks and relocks.
   3. Press **Confirm**. This also moves ended locks to Liquid, tells their users in Telegram, and applies queued relocks.
4. Work through **Withdrawals**, then **Deposits**, then **Transfers** (below). If the fund's value has not changed since the settlement, keep the prefilled total.
   - If another action changed the recorded total after you entered yours, Admin says so and does not submit. If you had not edited the prefilled total and the fund's value has not changed, press **Use $…** to take the new one. Otherwise work out the total again, correct it if needed, then press **My number is correct**.
   - With an unchanged value, **Change** must show $0. If it doesn't, reload the page and open the panel again.
5. Answer **Support chats** and **Access requests**. Approve only people you know. A rejected person can ask again after 30 days.

If you miss a day, run one settlement the next day. It covers the whole time since the last one; it cannot be backdated.

**Bonuses** are optional. They come out of the manager's gain in that settlement, so they need a profit and cannot be more than that gain.

## Deposits

The user creates a request (valid for 24 hours), sends the token to their vault, and Admin shows "Transfer detected".

**Less than 50 USD arrived** (1 USD for a manager-only deposit)? Don't sweep: it cannot be recorded. Ask the user to send the rest to the same vault, then match that transfer to the same request in **Transfers**. Otherwise reject it and return the money.

1. **Safe batch.** Enter the treasury address and press **Build batch**. Check the amount and address, then download the JSON. It sweeps the vault's whole balance of that token, and deploys the vault first if needed.
2. In the Factory owner's Safe, on the same network, import the JSON into Transaction Builder. Check it, sign and execute.
3. **Record sweep.** Paste the executed transaction's hash, not the Safe's own transaction hash. Leave the amount empty: Admin then uses the deposit's own transfers. Fill it in only if the treasury received a different amount.
4. If the amount differs from the request, the deposit waits until the user approves it in the Mini App. The bot tells them.
5. **Activate.** Enter the total **without** this deposit. Earning and the lock start now. If Admin asks for a settlement first, run it, then activate.

One sweep can cover several deposits of the same token in the same vault. Record the same hash on each.

**Reject** closes a deposit for good, and the bot does not tell the user, so write to them in Support chats. Rejecting does not send any money back: return it by hand from the vault or the treasury. Ask the user for an address first. The sender's address may be an exchange's shared wallet, where a return can be lost.

## Withdrawals

There is no promised payment time. Pay as soon as the money is available, and tell the user in Support chats if it will take long.

1. Make sure the treasury has enough of the right token on the right network. Do this **before** locking.
2. **Lock for payout.** Enter the total **including** this payout. This fixes the amount, and the user can no longer cancel.
3. If the payout is now more than 1% lower than requested, it moves to "Waiting for the user". Don't pay until they accept.
4. Press **Mark paid**. Copy the exact amount and the address from there, and send in **one** transaction on the network shown.
5. Paste the transaction hash and press **Confirm paid**. The server checks the token, address and amount onchain, and the bot tells the user.

**Never send a second payment until the explorer shows that the first one failed.**

| Message | What to do |
|---|---|
| "Payout transaction not found onchain" | This does not mean the payment failed. Wait a minute and try again. Check that you pasted the executed transaction's hash. |
| "Payout transaction failed onchain" | Nothing was sent. Confirm that on the explorer, then pay again and use the new hash. |
| "That transaction sends less than the payout" | Don't reject and don't send the rest: only one full payment is accepted. Tell the owner. |
| "That transaction does not send this withdrawal's token to its address" | Wrong hash, token, network or address. Check the transaction on the explorer. If the money went to the wrong place, tell the owner. |
| "That transaction is already recorded for another withdrawal" | Every withdrawal needs its own payment. Find the right hash. |

To refuse a withdrawal, reject it **before** paying. The user sees your reason. If it is locked, Admin asks you to confirm that no payment was sent: check the treasury's transactions first. If another admin locked it meanwhile, the reject is refused and the list refreshes: check for a payment before you try again.

## Unmatched transfers

A transfer lands in **Transfers** when it fits no open request, or more than one.

- **One request fits:** choose it and press **Match**.
- **No open request** (it expired, or was never made): ask the user in Support chats to create a new deposit for the same vault, token, network and amount, and **not** to send money again. Then match it. Under 50 USD they cannot create one, so return the money by hand. The transfer stays in the list after that, so write down its hash to avoid returning it twice.
- **The user paid but nothing shows:** press **Check vaults**. If it is still missing, get the transaction hash and use "Add a transfer by transaction hash".

## Wrong token or network

Admin credits only tokens listed in **Setup**. Anything else sent to a vault is not credited. The owner decides each case.

1. Ask the user for the transaction hash. On the explorer, check the network, token, amount and that it went to their vault address.
2. Tell them the money is not credited and that a return is not guaranteed. Pass the details to the owner.
3. If the owner wants to recover it:
   - **The Factory is deployed on that network:** its owner Safe can move any token out of the vault with `transfer`, or the native coin with `transferNative`. The vault must be deployed first, which needs its salt: read it with `getSalt(vault)` on the Factory of a network where that vault is deployed, or ask a developer. `transferNative` always sends the vault's whole balance, so send it to the Safe first, and test and return from there. Admin does not build this batch for unlisted tokens, so prepare it by hand and have a second signer check it.
   - **There is no Factory on that network:** the money cannot be moved unless the same Factory is deployed there at the same address.
4. Before any return, get the user's address in Support chats, and send a small test amount first.

Never add a token in **Setup** just to recover it: users could then deposit it.

## Incidents

| What happened | What to do |
|---|---|
| **Wrong total recorded** | Stop: no locks, activations, settlements **or payments**. Tell the owner. Don't pay or reject a withdrawal locked with or after the wrong total until the owner decides. Entering the right total next does not fully reverse it, because profits and losses are shared out differently. Restoring a backup loses everything recorded after it. |
| **Payment sent to the wrong address** | Don't reject the withdrawal. Save the hash and tell the owner. |
| **A user's Telegram account was taken over** | Block them in **Users**. Reject their withdrawals that are not paid yet. Unblock only after you have confirmed who they are outside Telegram. The attacker's payout address stays in their saved addresses: tell them not to use addresses they don't recognise, and confirm the address with them before you pay their next withdrawal. |
| **An admin's Telegram account or device was compromised** | Secure the Telegram account first, then press **Sign out** in Admin on a safe device: it ends every session of that admin. If the Telegram account is not safe yet, stop everything (below). Check **Audit** for actions you did not take. |
| **A Safe signer's key may have leaked** | The other signers replace it at once in **every** Safe where it is a signer, on every network: Factory owner, proxy admin and treasury. Sign nothing prepared by the old signer. |
| **A stablecoin loses its 1 USD value** | **Setup → Disable** stops new deposits and withdrawals in it. It also stops detection and sweeps of that token, so sweep the vaults first if you can. After enabling it again, transfers that arrived meanwhile may have to be added by hash. Requests that already exist are not stopped, and deposits are still credited at 1 USD per token. Don't settle, activate, lock or pay until the owner decides. |
| **App or Admin is down** | See Monitoring in [`RUNBOOK.md`](RUNBOOK.md). Balances and requests are safe in the database. |

**Stop everything.** In `deploy/` on the server:

```bash
docker compose stop backend
```

The Mini App, Admin and bot stop working. Money in vaults and the treasury is not affected, and transfers sent meanwhile are picked up later by **Check vaults**. Deposit requests keep expiring during the stop, so late transfers may land in **Transfers**. Start again with `docker compose up -d`.

After an incident, write down what happened, when, the transaction hashes and what you changed. **Audit** shows only the latest 200 admin actions and no sign-ins.
