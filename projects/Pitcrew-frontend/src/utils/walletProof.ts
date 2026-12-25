import { decodeUnsignedTransaction } from 'algosdk';
export function fromBase64(value:string) {return Uint8Array.from(atob(value),c=>c.charCodeAt(0));}
export function toBase64(value:Uint8Array) {return btoa(Array.from(value,c=>String.fromCharCode(c)).join(''));}
export function checkedProof(unsigned:string,chId:string,wallet:string) {
  const bytes=fromBase64(unsigned);
  const txn=decodeUnsignedTransaction(bytes);
  const note=new TextDecoder().decode(txn.note);
  if(txn.type!=='pay'||txn.genesisID!=='testnet-v1.0'||txn.sender.toString()!==wallet||
     txn.payment?.receiver.toString()!==wallet||txn.payment?.amount!==0n||txn.fee!==0n||
     txn.rekeyTo||txn.payment.closeRemainderTo||txn.group||!note.startsWith('PITCREW_AUTH_V2|'+chId+'|')) {
    throw new Error('Unsafe sign-in request. No wallet signature requested.');
  }
  return bytes;
}
