import test from 'node:test';
import assert from 'node:assert/strict';
import algosdk from 'algosdk';
import { evaluateTarget, isFresh, isTriggered, parseAmount, verifyExactSignedTxn, hashToken } from '../src/lib/security';

test('exact microALGO amounts: rejects excessive precision and invalid values',()=>{
  assert.equal(parseAmount('0.000001'),1n);
  assert.equal(parseAmount('123.456789'),123456789n);
  for(const v of ['0','-1','1e4','0.0000001','1000000001',Infinity,NaN,null]) assert.throws(()=>parseAmount(v));
});
test('absolute target is retained, and wrong trigger direction is rejected',()=>{
  assert.equal(evaluateTarget('price_drop_pct',0.2,0.15,'price').targetPrice,0.15);
  assert.equal(evaluateTarget('price_breakout_pct',0.2,10,'percent').targetValue,10);
  assert.throws(()=>evaluateTarget('price_drop_pct',0.2,0.25,'price'));
  assert.throws(()=>evaluateTarget('price_drop_pct',0.2,100,'percent'));
  assert.equal(isTriggered('price_drop_pct',0.15,0.15),true);
  assert.equal(isTriggered('price_breakout_pct',0.25,0.24),false);
});
test('stale or artificial price cannot trigger',()=>{
  const now=Date.now();
  assert.equal(isFresh(0.2,now-1000,now),true);
  assert.equal(isFresh(0.2,now-301000,now),false);
  assert.equal(isFresh(null,now,now),false);
  assert.equal(isFresh(0.2,now+60000,now),false);
});
test('wallet signature is exact, valid, independently verified, and not replaceable',()=>{
  const a=algosdk.generateAccount(), b=algosdk.generateAccount();
  const ps={fee:0n,minFee:1000n,flatFee:true,firstValid:10n,lastValid:30n,genesisID:'testnet-v1.0',genesisHash:new Uint8Array(32).fill(1)};
  const txn=algosdk.makePaymentTxnWithSuggestedParamsFromObject({sender:a.addr,receiver:a.addr,amount:0n,suggestedParams:ps,note:new TextEncoder().encode('PITCREW_AUTH_V2|mock')});
  const expected=Buffer.from(txn.toByte()).toString('base64');
  assert.equal(txn.fee,0n);
  assert.equal(verifyExactSignedTxn(Buffer.from(txn.signTxn(a.sk)).toString('base64'),expected,a.addr.toString()).txId,txn.txID());
  const changed=algosdk.makePaymentTxnWithSuggestedParamsFromObject({sender:a.addr,receiver:b.addr,amount:0n,suggestedParams:ps,note:txn.note});
  assert.throws(()=>verifyExactSignedTxn(Buffer.from(changed.signTxn(a.sk)).toString('base64'),expected,a.addr.toString()));
  assert.throws(()=>verifyExactSignedTxn(Buffer.from(txn.signTxn(b.sk)).toString('base64'),expected,a.addr.toString()));
  assert.throws(()=>verifyExactSignedTxn('invalid',expected,a.addr.toString()));
  assert.notEqual(hashToken('test'),'test');
  assert.equal(hashToken('test').length,64);
});
