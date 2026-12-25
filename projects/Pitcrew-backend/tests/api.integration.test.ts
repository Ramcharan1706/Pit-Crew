// Run only against a disposable LOCAL PostgreSQL database named pitcrew_test.
// All Algorand and price endpoints are loopback mocks. No real payments.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { PrismaClient } from '@prisma/client';
import algosdk from 'algosdk';

const url=process.env.TEST_DATABASE_URL;
const sleep=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));
test('authenticated API and reserved payment lifecycle with mock providers', {skip:!url,timeout:60000}, async()=>{
  const u=new URL(url!);
  assert.ok(['127.0.0.1','localhost'].includes(u.hostname)&&u.pathname==='/pitcrew_test','Disallow non-local or non-test database');
  process.env.DATABASE_URL=url;process.env.DIRECT_URL=url;
  const prisma=new PrismaClient();
  await prisma.authChallenge.deleteMany();await prisma.authSession.deleteMany();await prisma.profileSettings.deleteMany();await prisma.intent.deleteMany();
  const genesis=Buffer.alloc(32,7),genesis64=genesis.toString('base64');
  let accepted:algosdk.Transaction|undefined, ledger:'absent'|'mismatch'|'confirmed'='absent',broadcasts=0,unfundedAddress:string|undefined;
  const mock=http.createServer(async(req,res)=>{
    res.setHeader('content-type','application/json');
    const path=new URL(req.url||'/', 'http://localhost').pathname;
    const json=(data:any)=>res.end(JSON.stringify(data));
    if(path==='/v2/transactions/params')return json({'fee':0,'min-fee':1000,'last-round':100,'genesis-id':'testnet-v1.0','genesis-hash':genesis64,'consensus-version':'mock'});
    if(path.startsWith('/v2/accounts/')){
      const address=path.split('/').pop();
      if(address===unfundedAddress){res.statusCode=404;return json({message:'Account not found'});}
      return json({address,amount:10000000,'amount-without-pending-rewards':10000000,'min-balance':100000,'pending-rewards':0,rewards:0,round:100,status:'Offline','total-apps-opted-in':0,'total-assets-opted-in':0,'total-created-apps':0,'total-created-assets':0});
    }
    if(path==='/price')return json({algorand:{usd:0.2,last_updated_at:Math.floor(Date.now()/1000)}});
    if(path==='/v2/transactions'&&req.method==='POST'){
      const chunks:Buffer[]=[];for await(const c of req)chunks.push(Buffer.from(c));
      accepted=algosdk.decodeSignedTransaction(Buffer.concat(chunks)).txn;broadcasts++;return json({txId:accepted.txID()});
    }
    if(path==='/v2/transactions'&&req.method==='GET'){
      const tx=accepted;
      return json({'current-round':101,transactions:tx&&ledger!=='absent'?[{
        id:tx.txID(),sender:tx.sender.toString(),fee:Number(tx.fee),'tx-type':'pay',
        'first-valid':Number(tx.firstValid),'last-valid':Number(tx.lastValid),
        'genesis-id':'testnet-v1.0','genesis-hash':genesis64,'confirmed-round':101,
        note:Buffer.from(tx.note).toString('base64'),
        'payment-transaction':{receiver:tx.payment!.receiver.toString(),amount:Number(tx.payment!.amount)+(ledger==='mismatch'?1:0)}
      }]:[]});
    }
    res.statusCode=404;json({message:'mock endpoint missing'});
  });
  mock.listen(0,'127.0.0.1');await once(mock,'listening');
  const mockUrl='http://127.0.0.1:'+(mock.address() as any).port;
  const port=35543;
  const child=spawn(process.execPath,['dist/server.js'],{env:{...process.env,NODE_ENV:'test',PORT:String(port),DATABASE_URL:url,DIRECT_URL:url,ALLOWED_ORIGINS:'http://localhost:5173',ALGOD_SERVER:mockUrl,TEST_INDEXER_URL:mockUrl,TEST_PRICE_URL:mockUrl+'/price'},stdio:['ignore','pipe','pipe']});
  let log='';child.stdout.on('data',c=>log+=c);child.stderr.on('data',c=>log+=c);
  const base='http://127.0.0.1:'+port;
  const request=async(path:string,method='GET',body?:any,token?:string,origin?:string)=>{
    const headers:Record<string,string>={'content-type':'application/json'};
    if(token)headers.Authorization='Bearer '+token;
    if(origin)headers.Origin=origin;
    const r=await fetch(base+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body)});
    return {status:r.status,data:await r.json()};
  };
  try{
    for(let i=0;i<50;i++){try{if((await request('/health')).status===200)break;}catch{}await sleep(200);}
    assert.equal((await request('/health')).status,200,log);
    const a=algosdk.generateAccount(),b=algosdk.generateAccount();
    const aAddr=a.addr.toString(),bAddr=b.addr.toString();
    unfundedAddress=aAddr;
    async function authenticate(account:typeof a){
      const ch=await request('/auth/challenge','POST',{address:account.addr.toString()});assert.equal(ch.status,200,JSON.stringify(ch.data)+" "+log);
      const txn=algosdk.decodeUnsignedTransaction(Buffer.from(ch.data.unsignedTxn,'base64'));
      assert.equal(txn.fee,0n);assert.equal(txn.payment?.amount,0n);
      const body={challengeId:ch.data.challengeId,signedTxn:Buffer.from(txn.signTxn(account.sk)).toString('base64')};
      const verified=await request('/auth/verify','POST',body);assert.equal(verified.status,200,JSON.stringify(verified.data));
      assert.equal((await request('/auth/verify','POST',body)).status,401);
      return verified.data.token as string;
    }
    assert.equal((await request('/intents/'+aAddr)).status,401);
    assert.equal((await request('/health','GET',undefined,undefined,'https://evil.example')).status,403);
    const at=await authenticate(a),bt=await authenticate(b);
    assert.equal((await request('/intents/'+aAddr,'GET',undefined,bt)).status,403);
    assert.equal(broadcasts,0,'Sign-in must never broadcast');
    const created=await request('/intents','POST',{userAddress:aAddr,recipient:bAddr,condition:'price_drop_pct',targetPrice:0.18,targetValue:10,amountAlgo:'1.123456',expirationMinutes:60},at);
    assert.equal(created.status,201,JSON.stringify(created.data));
    const id=created.data.id;
    assert.equal(created.data.amountMicroAlgo,'1123456');assert.equal(created.data.targetPrice,0.18);
    assert.equal((await request('/intents/'+id+'/status','PATCH',{status:'executed'},at)).status,405);
    assert.equal((await request('/intent/'+id,'GET',undefined,bt)).status,404);
    assert.equal((await request('/intents/'+id+'/prepare-execution','POST',{},at)).status,409);
    // Simulate a trigger produced by the trusted monitor for this lifecycle test.
    await prisma.intent.update({where:{id},data:{status:'triggered',triggeredAt:new Date(),triggerPrice:0.18}});
    const prepared=await request('/intents/'+id+'/prepare-execution','POST',{},at);
    assert.equal(prepared.status,200,JSON.stringify(prepared.data));
    const retry=await request('/intents/'+id+'/prepare-execution','POST',{},at);assert.equal(retry.data.txId,prepared.data.txId);
    assert.equal((await request('/intents/'+id+'/cancel','POST',{},at)).status,409);
    const txn=algosdk.decodeUnsignedTransaction(Buffer.from(prepared.data.unsignedTxn,'base64'));
    assert.equal(txn.payment?.amount,1123456n);
    const signedTxn=Buffer.from(txn.signTxn(a.sk)).toString('base64');
    assert.equal((await request('/intents/'+id+'/submit-execution','POST',{signedTxn:Buffer.from(txn.signTxn(b.sk)).toString('base64')},at)).status,400);
    const submitted=await request('/intents/'+id+'/submit-execution','POST',{signedTxn},at);
    assert.equal(submitted.status,202,JSON.stringify(submitted.data));
    const duplicate=await request('/intents/'+id+'/submit-execution','POST',{signedTxn},at);
    assert.equal(duplicate.status,202);assert.equal(broadcasts,1);
    assert.equal((await request('/intents/'+id+'/confirm-execution','POST',{txnId:'not-match'},at)).status,409);
    ledger='mismatch';
    assert.equal((await request('/intents/'+id+'/confirm-execution','POST',{txnId:prepared.data.txId},at)).status,202);
    ledger='confirmed';
    const confirmed=await request('/intents/'+id+'/confirm-execution','POST',{txnId:prepared.data.txId},at);
    assert.equal(confirmed.status,200,JSON.stringify(confirmed.data)+' '+log);
    assert.equal(confirmed.data.status,'executed');assert.equal(confirmed.data.executionTxId,prepared.data.txId);
    assert.equal(confirmed.data.preparedTxn,undefined);assert.equal(confirmed.data.signedTxn,undefined);
    assert.equal((await request('/auth/logout','POST',{},at)).status,200);
    assert.equal((await request('/intents/'+aAddr,'GET',undefined,at)).status,401);
  } finally{
    child.kill('SIGTERM');await Promise.race([once(child,'exit'),sleep(2000)]);mock.close();await prisma.$disconnect();
  }
});
