# Serials, stock, and reservations

The rule this whole system rests on, written down once so nobody has to ask
again.

---

## 1. The rule

> **One serial is one machine. Six hundred serials means six hundred machines,
> always. The count can never move.**
>
> **Which serial is attached to which commitment does not matter, and changes by
> itself when somebody scans.**

Both halves are load-bearing. The first is why the count can be trusted. The
second is why nobody has to look up a serial before touching a machine.

---

## 2. Why not keep serials and stock separate

It was considered and rejected. Two independent numbers are two numbers that
drift, and the day they disagree there is no way to tell which is right — a
warehouse cannot be run from a figure nobody trusts.

They are one number, read two ways: the count of machines *is* the count of
serials.

---

## 3. What a serial is actually for

**Inside the building:** where a machine came from, who tested it, who cleaned
it, whether it was scrapped and why. That history is real and only we have it.

**Outside the building:** nothing. A serial is not an identity Amazon, eBay or a
client shares. It does not need to survive a sale or come back on a return.

So when something is committed — sold to a client, reserved for an auction — a
serial is named **only so the database can enforce "one machine, one
commitment."** It is a token standing for *one machine of that model*, and any
identical machine will do.

---

## 4. How the swap works

Two commitments can attach to a machine, and both behave identically.

### A client sale

```
You sell 200 to a client   → 200 serials are marked sold
A worker scans one of them → it was NOT the one that left
                           → the sale silently moves to another identical machine
                           → the scanned machine goes back on the shelf
                           → the scan carries on as normal
```

### An eBay auction

```
An auction opens           → one serial is marked reserved
A packer scans that machine→ it is being shipped for something else
                           → the reservation moves to another identical machine
                           → the scan carries on as normal
```

**The worker is told nothing, and scans once.** Which serial is on a client's
invoice is bookkeeping; the person holding the machine is cleaning or packing it
and has nothing to do differently. The correction is written to the scan log,
where the office can read it.

### What makes it safe

- **The count is asserted, not trusted.** Before and after are compared, and if
  the number of sold or reserved machines has moved by even one, the whole scan
  is rolled back and the shelf is exactly as it was.
- **Every update re-asserts what it read**, so two scanners racing cannot move
  the same commitment twice.
- **Nothing is overwritten.** The swap adds rows to the scan log; it never edits
  history.
- **The stand-in must be genuinely free** — not already on an auction, not in
  another building, and off the same shelf. A refurbished machine never quietly
  becomes a sealed one.
- **If there is no stand-in, the scan is refused.** Letting the last machine go
  would leave a client or a bidder with a promise that cannot be kept. The worker
  is told to set it aside and tell the office; nothing is changed.

---

## 5. Reserved means unavailable, not moved

A reserved machine is **still in the building, still in the stock count, still in
whatever condition it was.** Nothing about it changes.

```
on hand 38   reserved 1   free to sell 37
```

`available = on hand − reserved`, computed every time it is asked. It is never
stored, because two stored numbers disagree eventually.

**Never change a machine's condition to hide it.** The machine really is cleaned
and really is on the shelf; a condition that lies to hide a reservation corrupts
the record and breaks the shelf count. The *quantity offered* is what changes.

### What must respect a reservation

| Where | What it does |
|---|---|
| The relister | will not put a reserved machine on a second auction |
| Client pallet sales | skip reserved machines and take the next one, and say so |
| The client-sale swap | will not promote a reserved machine into a sale |
| Inventory | shows on hand, on auction, and free to sell |
| Inventory → Reserved | lists what is held, by model and condition |
| The scanner | moves the reservation aside rather than blocking the worker |
| **Goflow** | publishes `available`, never on hand — built 17 Aug, switched off |

### When a reservation ends

- **Auction ends unsold** → released, machine free again
- **Auction sells** → stays reserved until the packer scans it out
- **Buyer cancels** → released, machine free again, same condition as before
- **Machine ships** → the packer's scan is the only thing that takes it out of
  stock

---

## 6. This applies to every building

Groveland and New York run the same rules. A reservation in one is invisible to
the other, and a swap never reaches across — the stand-in must be in the same
building, or a machine would move between warehouses by bookkeeping alone.

**And the swap applies to the buildings themselves.** Owner, 15 Sep 2026: *"If
someone in Florida scans an Airwrap and it is in Florida, obviously it is not in
New York."* A pallet went south and the records were re-tagged by script, but
a script cannot know which serials were on the truck. So when a building scans
a machine the records put in the other one, and there is an identical free
machine here on the same shelf, the two records trade buildings and the scan
carries on. Each building keeps exactly the count it had for that model on that
shelf; only which serial is where changes, and that is what the scan proved.

It trades, it never moves: with nothing here to send the other way, the scan is
refused as it always was. Stock shelves only — a sold, reserved or scrapped
machine is somebody's, and its building is not the scanner's to change.

---

## 7. The invariant, in one line

**Machines in the building = serials in the building. Always. Every commitment
moves which serial it points at; none of them ever changes the count.**

If that is ever untrue, something is broken and the count is the thing to
believe, not the serial.
