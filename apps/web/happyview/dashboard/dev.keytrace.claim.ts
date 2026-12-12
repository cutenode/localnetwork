// Every account's Keytrace proofs, as written: whoever claims an unclaimed DJ may have no profile here yet, and the app
// checks each proof's signature and CID, so a forged one counts for nothing.
export default function handle() {
	return true;
}
